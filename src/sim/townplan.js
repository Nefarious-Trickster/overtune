// Town planning: how a settlement lays itself out once it is more than a camp.
//
// - A square at the heart, and main streets running out from it toward the
//   neighbours, the water and the open land, bending round steep ground. As
//   the place grows its streets lengthen and lanes branch off them.
// - Buildings stand on plots along the streets, their doors on the street.
//   What stands where follows sense: the hall, chapel and market on the
//   square, workshops along the main streets, homes behind, farmsteads at the
//   edge with their fields around them, and camps for timber, stone and fish
//   out where those are found.
// - Each settlement has its own ground: nothing it builds, walls included,
//   crosses into a neighbour's.
// - Walls follow the edge of the built-up land, leave gaps where cliffs and
//   water already guard it, and open in gates where the streets leave.
// - Roads join neighbouring settlements, found over the easiest ground.
// - People walk along the streets to get about.
import { Surface } from './world.js';

/** Half widths of streets, in cells. */
export const STREET_HALF = { main: 0.95, lane: 0.6, track: 0.5 };

const dist = (ax, az, bx, bz) => Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
const cell = (world, x, z) => Math.round(z) * world.width + Math.round(x);

/** How steep the ground is at a point: the largest rise to a neighbour, per cell. */
export function slopeAt(world, x, z) {
  const W = world.width;
  const cx = Math.round(x);
  const cz = Math.round(z);
  if (cx < 1 || cz < 1 || cx >= W - 1 || cz >= world.depth - 1) return 99;
  const h = world.height[cz * W + cx];
  let m = 0;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) m = Math.max(m, Math.abs(world.height[(cz + dz) * W + cx + dx] - h));
  return m;
}

/** Can a street or building go here at all? Dry, not too steep, not lava. */
export function buildable(world, x, z, maxSlope = 0.9) {
  if (x < 2 || z < 2 || x > world.width - 3 || z > world.depth - 3) return false;
  const i = cell(world, x, z);
  const h = world.height[i];
  if (h < 0.3 || h > 30) return false;
  if (world.surface[i] & (Surface.LAVA | Surface.LAKE)) return false;
  return slopeAt(world, x, z) <= maxSlope;
}

/** How much a settlement's claim weighs against its neighbours': bigger places reach further. */
export function weight(s) {
  const rank = { camp: 0, hamlet: 1, village: 2, town: 3, city: 4, kingdom: 5 }[s.tier] ?? 0;
  return 1 + rank * 0.3 + Math.sqrt(Math.max(1, s.pop ?? 1)) * 0.06;
}

/**
 * Is a point on this settlement's own ground: nearer to it (allowing for
 * size) than to any neighbour, by a margin?
 */
export function inTerritory(world, s, x, z, margin = 2.5) {
  const ws = weight(s);
  const ds = dist(x, z, s.x, s.z) / ws;
  for (const o of world.settlements) {
    if (o === s || o.tier === 'ruin') continue;
    if (Math.abs(o.x - s.x) > 260 || Math.abs(o.z - s.z) > 260) continue;
    const wo = weight(o);
    if (ds + margin * 0.5 * (1 / ws + 1 / wo) > dist(x, z, o.x, o.z) / wo) return false;
  }
  return true;
}

/**
 * Builders level a plot: the ground under a building is made flat at its
 * average height, blending back into the slope around it, as a terrace.
 */
export function levelGround(world, x, z, r, sim) {
  const W = world.width;
  let sum = 0;
  let n = 0;
  for (let cz = Math.ceil(z - r); cz <= Math.floor(z + r); cz++) {
    for (let cx = Math.ceil(x - r); cx <= Math.floor(x + r); cx++) {
      if (!world.inBounds(cx, cz) || dist(cx, cz, x, z) > r) continue;
      sum += world.height[cz * W + cx];
      n++;
    }
  }
  if (!n) return;
  const target = Math.max(0.35, sum / n);
  const inner = r + 0.6;
  const outer = r + 2.2;
  for (let cz = Math.floor(z - outer); cz <= Math.ceil(z + outer); cz++) {
    for (let cx = Math.floor(x - outer); cx <= Math.ceil(x + outer); cx++) {
      if (!world.inBounds(cx, cz)) continue;
      const d = dist(cx, cz, x, z);
      if (d > outer) continue;
      const i = cz * W + cx;
      // Leave water, and the plots of other buildings, as they are.
      if (world.height[i] < 0.3) continue;
      if (d > inner && world.surface[i] & Surface.BUILT) continue;
      const t = d <= inner ? 1 : 1 - (d - inner) / (outer - inner);
      const k = t * t * (3 - 2 * t);
      world.height[i] += (target - world.height[i]) * k;
    }
  }
  sim?.changed(Math.floor(x - outer), Math.floor(z - outer), Math.ceil(x + outer) + 1, Math.ceil(z + outer) + 1);
}

// ---------------------------------------------------------------- streets

/**
 * Lay out a street from a point, heading a (radians, 0 = +x), for up to len
 * cells. It bends to keep to gentle ground and stops at water, cliffs, fields,
 * buildings or the edge of the settlement's ground.
 */
export function traceStreet(world, s, x, z, a, len, { taken = null, fields = false, built = true, straight = false } = {}) {
  const block = (fields ? 0 : Surface.FIELD) | (built ? Surface.BUILT : 0);
  const pts = [[+x.toFixed(2), +z.toFixed(2)]];
  let px = x;
  let pz = z;
  let heading = a;
  // A straight street (the dwarves') may only jog a little, and stops rather than bend.
  const turns = straight ? [0, 0.1, -0.1] : [0, 0.22, -0.22, 0.45, -0.45, 0.7, -0.7];
  for (let k = 0; k < len; k++) {
    let ok = false;
    for (const t of turns) {
      const h2 = heading + t;
      const nx = px + Math.cos(h2) * 1.2;
      const nz = pz + Math.sin(h2) * 1.2;
      if (!buildable(world, nx, nz, 0.75)) continue;
      const i = cell(world, nx, nz);
      if (world.surface[i] & block) continue;
      if (taken?.(nx, nz)) continue;
      if (world.wallMask?.[i]) continue;
      if (!inTerritory(world, s, nx, nz, 1.5)) continue;
      // Do not double back on the street itself.
      if (pts.length > 3 && pts.slice(0, -3).some(([qx, qz]) => dist(qx, qz, nx, nz) < 1.6)) continue;
      // Ease back toward the way it was meant to go.
      heading = straight ? a : h2 + (a - h2) * 0.15;
      px = nx;
      pz = nz;
      pts.push([+px.toFixed(2), +pz.toFixed(2)]);
      ok = true;
      break;
    }
    if (!ok) break;
  }
  return pts;
}

/** Mark the cells of a street as road (paved once the town can afford it). */
export function paveStreet(world, street, sim, paved = false) {
  const half = STREET_HALF[street.kind] ?? 0.6;
  const W = world.width;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  const pts = street.pts;
  for (let k = 0; k < pts.length; k++) {
    const [ax, az] = pts[k];
    const [bx, bz] = pts[Math.min(k + 1, pts.length - 1)];
    const n = Math.max(1, Math.ceil(dist(ax, az, bx, bz) * 2));
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      const r = Math.ceil(half);
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = Math.round(cx + dx);
          const z = Math.round(cz + dz);
          if (!world.inBounds(x, z) || dist(x, z, cx, cz) > half + 0.1) continue;
          const i = z * W + x;
          if (world.height[i] <= 0.1 || world.surface[i] & (Surface.BUILT | Surface.FIELD | Surface.LAVA)) continue;
          world.surface[i] |= Surface.ROAD;
          if (paved) world.surface[i] |= Surface.PAVED;
          world.flora[i] = Math.min(world.flora[i], 12);
          world.regrow.delete(i);
          x0 = Math.min(x0, x);
          z0 = Math.min(z0, z);
          x1 = Math.max(x1, x);
          z1 = Math.max(z1, z);
        }
      }
    }
  }
  if (x1 >= x0) sim?.changed(x0, z0, x1 + 1, z1 + 1);
}

/** Nearest point on any street to a point: { x, z, d, street, k, tx, tz } (tx, tz: the street's direction there). */
export function nearestOnStreets(streets, x, z) {
  let best = null;
  for (const st of streets) {
    const p = st.pts;
    for (let k = 0; k < p.length - 1; k++) {
      const [ax, az] = p[k];
      const [bx, bz] = p[k + 1];
      const vx = bx - ax;
      const vz = bz - az;
      const l2 = vx * vx + vz * vz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
      const qx = ax + vx * t;
      const qz = az + vz * t;
      const d = dist(x, z, qx, qz);
      if (!best || d < best.d) {
        const l = Math.sqrt(l2);
        best = { x: qx, z: qz, d, street: st, k, tx: vx / l, tz: vz / l };
      }
    }
  }
  return best;
}

/**
 * Plots along the streets for a building of radius r: { x, z, rot, along, street }.
 * rot turns the building's door (+z in the model) to face the street.
 */
export function plotsAlong(s, r, { kinds = null } = {}) {
  const out = [];
  for (const st of s.streets ?? []) {
    if (kinds && !kinds.includes(st.kind)) continue;
    const half = STREET_HALF[st.kind] ?? 0.6;
    const off = half + r + 0.3;
    const p = st.pts;
    let along = 0;
    const step = Math.max(1.2, r * 1.1);
    let next = 1.2;
    for (let k = 0; k < p.length - 1; k++) {
      const [ax, az] = p[k];
      const [bx, bz] = p[k + 1];
      const l = dist(ax, az, bx, bz) || 1;
      const tx = (bx - ax) / l;
      const tz = (bz - az) / l;
      while (next <= along + l) {
        const t = (next - along) / l;
        const cx = ax + (bx - ax) * t;
        const cz = az + (bz - az) * t;
        for (const side of [1, -1]) {
          // Normal to the street, on this side.
          const nx = -tz * side;
          const nz = tx * side;
          out.push({ x: cx + nx * off, z: cz + nz * off, rot: Math.atan2(-nx, -nz), along: next, street: st });
        }
        next += step;
      }
      along += l;
    }
  }
  return out;
}

// ---------------------------------------------------------------- getting about

const graphs = new WeakMap();

/** The street network as a graph of points, cached until the streets change. */
function streetGraph(s) {
  const key = s.streets?.length ? s.streets.reduce((n, st) => n + st.pts.length, 0) * 31 + s.streets.length : 0;
  const hit = graphs.get(s);
  if (hit && hit.key === key) return hit;
  const nodes = [];
  const adj = [];
  const add = (x, z) => {
    nodes.push([x, z]);
    adj.push([]);
    return nodes.length - 1;
  };
  const link = (a, b) => {
    const l = dist(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1]);
    adj[a].push([b, l]);
    adj[b].push([a, l]);
  };
  const starts = [];
  for (const st of s.streets ?? []) {
    let prev = -1;
    for (const [x, z] of st.pts) {
      const n = add(x, z);
      if (prev >= 0) link(prev, n);
      else starts.push(n);
      prev = n;
    }
  }
  // Streets join where one starts beside another.
  for (const a of starts) {
    let best = -1;
    let bd = 2.6;
    for (let b = 0; b < nodes.length; b++) {
      if (b === a || adj[a].some(([c]) => c === b)) continue;
      const d = dist(nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1]);
      if (d < bd && !sameStreet(s, a, b, nodes)) {
        bd = d;
        best = b;
      }
    }
    if (best >= 0) link(a, best);
  }
  const g = { key, nodes, adj };
  graphs.set(s, g);
  return g;
}

function sameStreet(s, a, b, nodes) {
  // Nodes are numbered street by street: find which street each falls in.
  let n = 0;
  for (const st of s.streets) {
    const end = n + st.pts.length;
    if (a >= n && a < end) return b >= n && b < end;
    n = end;
  }
  return false;
}

/**
 * A way through the streets from one point to another, as waypoints ending
 * at the destination, or null when it is quicker to walk straight there.
 */
export function routeThrough(s, x0, z0, x1, z1) {
  if (!s.streets?.length) return null;
  const direct = dist(x0, z0, x1, z1);
  if (direct < 5) return null;
  const g = streetGraph(s);
  const near = (x, z) => {
    let best = -1;
    let bd = Infinity;
    for (let k = 0; k < g.nodes.length; k++) {
      const d = dist(x, z, g.nodes[k][0], g.nodes[k][1]);
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return [best, bd];
  };
  const [a, da] = near(x0, z0);
  const [b, db] = near(x1, z1);
  if (a < 0 || b < 0 || a === b || da + db > direct * 0.8) return null;
  // Dijkstra over a small graph.
  const n = g.nodes.length;
  const cost = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const heap = new Heap();
  cost[a] = 0;
  heap.push(a, 0);
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue;
    if (u === b) break;
    done[u] = 1;
    for (const [v, l] of g.adj[u]) {
      if (cost[u] + l < cost[v]) {
        cost[v] = cost[u] + l;
        from[v] = u;
        heap.push(v, cost[v]);
      }
    }
  }
  // Streets are worth a short detour, not a long one.
  if (!Number.isFinite(cost[b]) || da + cost[b] + db > direct * 1.3 + 2) return null;
  const path = [];
  for (let v = b; v >= 0; v = from[v]) path.push(g.nodes[v]);
  path.reverse();
  // Keep every other point: the walk is smooth enough.
  const out = path.filter((_, k) => k % 2 === 0 || k === path.length - 1).map(([x, z]) => [x, z]);
  out.push([x1, z1]);
  return out;
}

// ---------------------------------------------------------------- walls

/**
 * The line of a wall around everything built: a closed loop of points that
 * keeps a little outside the outermost buildings, stays on the settlement's
 * own ground, and steps around steep ground. skip[k] marks a stretch from
 * point k to k + 1 left open because a cliff or water guards it already.
 */
export function wallLine(world, s, { margin = 1.6, min = 6, radius = (b) => b.r ?? 1, within = () => true, avoid = () => false, solids = [] } = {}) {
  const N = 40;
  const reach = new Array(N).fill(min);
  for (const b of s.buildings) {
    if (b.line || b.type === 'campfire' || !within(b)) continue;
    const r = radius(b);
    const d = dist(b.x, b.z, s.x, s.z);
    const a = Math.atan2(b.z - s.z, b.x - s.x);
    // A building pushes the wall out over the angles it covers.
    const spread = Math.atan2(r + margin, Math.max(1, d)) + Math.PI / N;
    for (let k = 0; k < N; k++) {
      const ak = (k / N) * Math.PI * 2;
      const diff = Math.abs(Math.atan2(Math.sin(ak - a), Math.cos(ak - a)));
      if (diff <= spread) reach[k] = Math.max(reach[k], (d + r + margin) * Math.cos(Math.min(diff, 1.2)) + 0.5);
    }
  }
  // Smooth: a wall does not dart in and out.
  let r = reach;
  for (let pass = 0; pass < 2; pass++) r = r.map((v, k) => Math.max(v, (r[(k + N - 1) % N] + r[(k + 1) % N]) * 0.5 - 0.6, v));
  const pts = [];
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    let R = r[k];
    // Stay on our own ground, and clear of a neighbour's wall.
    while (R > min * 0.6 && (!inTerritory(world, s, s.x + ux * R, s.z + uz * R, 1.2) || avoid(s.x + ux * R, s.z + uz * R))) R -= 0.5;
    // Find a footing that is not on a steep face: try a little in or out.
    let best = R;
    let bs = Infinity;
    for (const dr of [0, 0.6, -0.6, 1.2, -1.2, 1.8]) {
      const rr = R + dr;
      if (dr > 0 && (!inTerritory(world, s, s.x + ux * rr, s.z + uz * rr, 1.2) || avoid(s.x + ux * rr, s.z + uz * rr))) continue;
      const sl = slopeAt(world, s.x + ux * rr, s.z + uz * rr);
      if (sl < bs - 0.05) {
        bs = sl;
        best = rr;
      }
    }
    pts.push([+(s.x + ux * best).toFixed(2), +(s.z + uz * best).toFixed(2)]);
  }
  // Nothing built stands in the wall's way: bend it out round buildings
  // inside, and in past those outside. What still stands across it after
  // that becomes part of the wall, and the stretch is left open there.
  const clash = (k) => {
    const [ax, az] = pts[k];
    const [bx, bz] = pts[(k + 1) % N];
    return solids.find((o) => Math.abs(o.x - ax) < 30 && Math.abs(o.z - az) < 30 && segDist(o.x, o.z, ax, az, bx, bz) < o.r + 0.6);
  };
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let k = 0; k < N; k++) {
      const o = clash(k);
      if (!o) continue;
      const pr = (dist(pts[k][0], pts[k][1], s.x, s.z) + dist(pts[(k + 1) % N][0], pts[(k + 1) % N][1], s.x, s.z)) / 2;
      const out = dist(o.x, o.z, s.x, s.z) <= pr + 0.3 ? 1 : -1;
      for (const j of [k, (k + 1) % N]) {
        const [px, pz] = pts[j];
        const R = dist(px, pz, s.x, s.z) || 1;
        const nR = R + out * 0.8;
        const nx = s.x + ((px - s.x) / R) * nR;
        const nz = s.z + ((pz - s.z) / R) * nR;
        if (out > 0 && (!inTerritory(world, s, nx, nz, 1.2) || avoid(nx, nz))) continue;
        if (out < 0 && nR < min * 0.5) continue;
        pts[j] = [+nx.toFixed(2), +nz.toFixed(2)];
        moved = true;
      }
    }
    if (!moved) break;
  }
  // Leave stretches open where the ground itself is a wall: water, cliffs, the map's edge.
  const skip = pts.map(([ax, az], k) => {
    if (clash(k)) return true;
    const [bx, bz] = pts[(k + 1) % N];
    for (let t = 0; t <= 1.001; t += 0.25) {
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      if (!world.inBounds(Math.round(x), Math.round(z))) return true;
      const i = cell(world, x, z);
      if (world.height[i] <= 0.15 || world.surface[i] & Surface.LAKE) return true;
      if (slopeAt(world, x, z) > 1.6) return true;
    }
    return false;
  });
  return { pts, skip };
}

/** Where streets cross a wall line: the stretch index and the crossing point. */
export function gatesOn(line, streets) {
  const gates = [];
  const N = line.pts.length;
  // Only main streets and the roads out get a gate, and gates stand well apart:
  // lanes end at the wall.
  const ranked = streets.filter((st) => st.kind === 'main' || st.kind === 'track').sort((p, q) => (p.kind === 'main' ? 0 : 1) - (q.kind === 'main' ? 0 : 1));
  for (const st of ranked) {
    const p = st.pts;
    for (let k = 0; k < p.length - 1; k++) {
      let hit = null;
      for (let j = 0; j < N && !hit; j++) {
        const q0 = line.pts[j];
        const q1 = line.pts[(j + 1) % N];
        const x = segX(p[k], p[k + 1], q0, q1);
        if (x) hit = { k: j, x: +x[0].toFixed(2), z: +x[1].toFixed(2) };
      }
      if (hit) {
        if (!gates.some((g) => dist(g.x, g.z, hit.x, hit.z) < 10)) gates.push(hit);
        break;
      }
    }
  }
  return gates;
}

/** Distance from a point to a segment. */
function segDist(x, z, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
  return dist(x, z, ax + vx * t, az + vz * t);
}

/** Where two segments cross, if they do. */
function segX([ax, az], [bx, bz], [cx, cz], [dx, dz]) {
  const r1 = bx - ax;
  const r2 = bz - az;
  const s1 = dx - cx;
  const s2 = dz - cz;
  const den = r1 * s2 - r2 * s1;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * s2 - (cz - az) * s1) / den;
  const u = ((cx - ax) * r2 - (cz - az) * r1) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [ax + r1 * t, az + r2 * t];
}

/** Distance from a point to a closed wall line, ignoring open stretches. */
export function distToWall(b, x, z) {
  const pts = b.line;
  if (!pts) return Infinity;
  let best = Infinity;
  for (let k = 0; k < pts.length; k++) {
    if (b.skip?.[k]) continue;
    const [ax, az] = pts[k];
    const [bx, bz] = pts[(k + 1) % pts.length];
    const vx = bx - ax;
    const vz = bz - az;
    const l2 = vx * vx + vz * vz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2));
    best = Math.min(best, dist(x, z, ax + vx * t, az + vz * t));
  }
  return best;
}

// ---------------------------------------------------------------- roads between places

/**
 * The easiest way over the land between two points, as cells, avoiding
 * water, cliffs and buildings: A* with a cost for climbing. null if none is
 * found within a sensible search.
 */
export function findRoad(world, x0, z0, x1, z1, maxNodes = 60000) {
  const W = world.width;
  const D = world.depth;
  const sx = Math.round(x0);
  const sz = Math.round(z0);
  const gx = Math.round(x1);
  const gz = Math.round(z1);
  const start = sz * W + sx;
  const goal = gz * W + gx;
  const mask = world.wallMask;
  const height = world.height;
  const surface = world.surface;
  // Flat arrays reused between searches; a cell's entries count only if stamped by this search.
  const sc = scratchFor(W * D);
  const { g, from, stamp, heap } = sc;
  const gen = ++sc.gen;
  heap.clear();
  stamp[start] = gen;
  g[start] = 0;
  from[start] = -1;
  heap.push(start, dist(sx, sz, gx, gz));
  const blocked = Surface.LAVA | Surface.LAKE;
  let seen = 0;
  let found = false;
  while (heap.size) {
    const cur = heap.pop();
    if (cur === goal) {
      found = true;
      break;
    }
    if (++seen > maxNodes) return null;
    const cx = cur % W;
    const cz = (cur - cx) / W;
    const gc = g[cur];
    const hc = height[cur];
    for (let k = 0; k < 8; k++) {
      const nx = cx + STEP_X[k];
      const nz = cz + STEP_Z[k];
      if (nx < 2 || nz < 2 || nx >= W - 2 || nz >= D - 2) continue;
      const j = nz * W + nx;
      const h = height[j];
      const sf = surface[j];
      if (h <= 0.25 || sf & blocked || (j !== goal && sf & Surface.BUILT)) continue;
      if (mask && mask[j]) continue;
      const l = STEP_L[k];
      const climb = Math.abs(h - hc) / l;
      if (climb > 1.1) continue;
      // Old roads are cheap to follow; fields are skirted.
      const c = l * (sf & Surface.ROAD ? 0.55 : 1) * (sf & Surface.FIELD ? 2.5 : 1) * (1 + climb * climb * 9 + (h > 22 ? 2 : 0));
      const ng = gc + c;
      if (stamp[j] !== gen || ng < g[j]) {
        stamp[j] = gen;
        g[j] = ng;
        from[j] = cur;
        heap.push(j, ng + dist(nx, nz, gx, gz) * 0.9);
      }
    }
  }
  if (!found) return null;
  const cells = [];
  for (let v = goal; v !== -1; v = from[v]) cells.push(v);
  return cells.reverse();
}

const STEP_X = [1, -1, 0, 0, 1, -1, 1, -1];
const STEP_Z = [0, 0, 1, -1, 1, 1, -1, -1];
const STEP_L = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

let scratch = null;
function scratchFor(n) {
  if (!scratch || scratch.n !== n) scratch = { n, g: new Float64Array(n), from: new Int32Array(n), stamp: new Uint32Array(n), gen: 0, heap: new Heap() };
  // The stamp would wrap after four billion searches; start afresh long before.
  if (scratch.gen > 4e9) {
    scratch.stamp.fill(0);
    scratch.gen = 0;
  }
  return scratch;
}

/** A binary heap of (item, priority) in flat arrays that grow as needed. */
class Heap {
  constructor(cap = 1024) {
    this.items = new Int32Array(cap);
    this.pri = new Float64Array(cap);
    this.size = 0;
  }

  clear() {
    this.size = 0;
  }

  push(item, p) {
    if (this.size === this.items.length) {
      const items = new Int32Array(this.size * 2);
      const pri = new Float64Array(this.size * 2);
      items.set(this.items);
      pri.set(this.pri);
      this.items = items;
      this.pri = pri;
    }
    const a = this.items;
    const q = this.pri;
    let k = this.size++;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (q[up] <= p) break;
      a[k] = a[up];
      q[k] = q[up];
      k = up;
    }
    a[k] = item;
    q[k] = p;
  }

  pop() {
    const a = this.items;
    const q = this.pri;
    const top = a[0];
    const n = --this.size;
    if (n > 0) {
      const item = a[n];
      const p = q[n];
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const m = r < n && q[r] < q[l] ? r : l;
        if (q[m] >= p) break;
        a[k] = a[m];
        q[k] = q[m];
        k = m;
      }
      a[k] = item;
      q[k] = p;
    }
    return top;
  }
}

// ---------------------------------------------------------------- walls stop people

/** Half the width of a gateway, in cells. */
const GATE_HALF = 1.5;

/**
 * Mark the cells finished walls stand on, gates left open, in world.wallMask:
 * nobody walks through them. Derived from the settlements, so it is rebuilt
 * rather than saved. Anyone caught on a new wall steps off it.
 */
export function rebuildWallMask(world) {
  const W = world.width;
  const D = world.depth;
  // Walls change seldom: only redraw the mask when one is finished, opened or lost.
  let key = '';
  for (const st of world.settlements) {
    if (st.tier === 'ruin') continue;
    for (const b of st.buildings) if (b.line && b.built >= 1) key += `${st.id}:${b.x.toFixed(1)},${b.z.toFixed(1)},${b.line.length},${b.gates?.length ?? 0},${b.skip?.filter(Boolean).length ?? 0};`;
  }
  if (world.wallMask && world.wallMask.length === W * D && world.wallKey === key) return;
  Object.defineProperty(world, 'wallKey', { value: key, writable: true, configurable: true, enumerable: false });
  if (!world.wallMask || world.wallMask.length !== W * D) {
    world.wallMask = new Uint8Array(W * D);
    world.wallCells = [];
  }
  const mask = world.wallMask;
  for (const i of world.wallCells) mask[i] = 0;
  const cells = [];
  // Each wall's centre and reach, so a walk far from every wall need not look closer.
  const rings = [];
  const mark = (x, z, gates) => {
    if (x < 0 || z < 0 || x >= W || z >= D) return;
    if (gates.some((g) => dist(g.x, g.z, x, z) < GATE_HALF + 0.2)) return;
    const i = z * W + x;
    if (!mask[i]) {
      mask[i] = 1;
      cells.push(i);
    }
  };
  for (const st of world.settlements) {
    if (st.tier === 'ruin') continue;
    for (const b of st.buildings) {
      if (!b.line || b.built < 1) continue;
      const pts = b.line;
      const gates = b.gates ?? [];
      rings.push({ b, x: b.x, z: b.z, r: Math.max(...pts.map(([x, z]) => dist(x, z, b.x, b.z))) + 1.5 });
      for (let k = 0; k < pts.length; k++) {
        if (b.skip?.[k]) continue;
        const [ax, az] = pts[k];
        const [bx, bz] = pts[(k + 1) % pts.length];
        const n = Math.max(1, Math.ceil(dist(ax, az, bx, bz) / 0.3));
        let px = Math.round(ax);
        let pz = Math.round(az);
        mark(px, pz, gates);
        for (let j = 1; j <= n; j++) {
          const x = Math.round(ax + ((bx - ax) * j) / n);
          const z = Math.round(az + ((bz - az) * j) / n);
          if (x === px && z === pz) continue;
          // No diagonal chinks: a step that moves both ways fills the corner too.
          if (x !== px && z !== pz) mark(x, pz, gates);
          mark(x, z, gates);
          px = x;
          pz = z;
        }
      }
    }
  }
  world.wallCells = cells;
  world.wallRings = rings;
  if (!cells.length) return;
  for (const c of world.creatures) {
    const i = cell(world, c.x, c.z);
    if (!mask[i]) continue;
    // Step to the nearest open ground.
    let best = null;
    for (let r = 1; r <= 3 && !best; r++) {
      for (let dz = -r; dz <= r && !best; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = Math.round(c.x) + dx;
          const z = Math.round(c.z) + dz;
          if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1 || mask[z * W + x] || world.height[z * W + x] <= 0.12) continue;
          best = [x, z];
          break;
        }
      }
    }
    if (best) {
      [c.x, c.z] = best;
      c.tx = c.x;
      c.tz = c.z;
      c.route = null;
    }
  }
}

const sides = new WeakMap();

/** Rings of points just outside a wall and just inside it, to walk round by. */
function wallSides(b) {
  let c = sides.get(b);
  if (c?.line === b.line) return c;
  const ring = (off) =>
    b.line.map(([x, z]) => {
      const d = dist(x, z, b.x, b.z) || 1;
      return [x + ((x - b.x) / d) * off, z + ((z - b.z) / d) * off];
    });
  c = { line: b.line, outer: ring(2.2), inner: ring(-2.2) };
  sides.set(b, c);
  return c;
}

/** Does a straight walk from one point to another run into a wall? */
export function crossesWall(world, x0, z0, x1, z1) {
  const mask = world.wallMask;
  if (!mask || !world.wallCells?.length) return false;
  if (world.wallRings && !world.wallRings.some((g) => segDist(g.x, g.z, x0, z0, x1, z1) < g.r)) return false;
  const W = world.width;
  const n = Math.ceil(dist(x0, z0, x1, z1) / 0.35);
  const first = cell(world, x0, z0);
  for (let k = 1; k <= n; k++) {
    const i = Math.round(z0 + ((z1 - z0) * k) / n) * W + Math.round(x0 + ((x1 - x0) * k) / n);
    if (mask[i] && i !== first) return true;
  }
  return false;
}

/**
 * A way between two points through a gate, for a walk a wall stands across:
 * the points to walk, start excluded, or null if no single gate serves.
 */
export function gateRoute(world, x0, z0, x1, z1) {
  let best = null;
  let bd = Infinity;
  for (const wr of world.wallRings ?? []) {
    {
      const b = wr.b;
      if (!b.gates?.length || segDist(wr.x, wr.z, x0, z0, x1, z1) >= wr.r) continue;
      const N = b.line.length;
      const { outer, inner } = wallSides(b);
      const inside = (x, z) => {
        // Inside the wall: nearer the centre than the wall at that angle.
        const a = Math.atan2(z - b.z, x - b.x);
        const k = Math.round((((a / (Math.PI * 2)) * N) % N + N) % N) % N;
        return dist(x, z, b.x, b.z) < dist(b.line[k][0], b.line[k][1], b.x, b.z);
      };
      for (const g of b.gates) {
        const [ax, az] = b.line[g.k];
        const [bx, bz] = b.line[(g.k + 1) % N];
        const l = dist(ax, az, bx, bz) || 1;
        // Either side of the gateway, square to the wall.
        const nx = -(bz - az) / l;
        const nz = (bx - ax) / l;
        const p = [g.x + nx * 1.6, g.z + nz * 1.6];
        const q = [g.x - nx * 1.6, g.z - nz * 1.6];
        const [a, c] = dist(p[0], p[1], x0, z0) < dist(q[0], q[1], x0, z0) ? [p, q] : [q, p];
        const startIn = inside(x0, z0);
        // From each side of the gate, follow the wall round until the way is clear.
        const walk = (from, to, pts, k0) => {
          if (!crossesWall(world, from[0], from[1], to[0], to[1])) return [];
          let bestWay = null;
          for (const dir of [1, -1]) {
            const way = [];
            let k = dir > 0 ? (k0 + 1) % N : k0;
            for (let n = 0; n < N; n++) {
              const pt = pts[k];
              const prev = way.length ? way[way.length - 1] : from;
              if (crossesWall(world, prev[0], prev[1], pt[0], pt[1])) break;
              way.push(pt);
              if (!crossesWall(world, pt[0], pt[1], to[0], to[1])) {
                if (!bestWay || way.length < bestWay.length) bestWay = way.slice();
                break;
              }
              k = (k + dir + N) % N;
            }
          }
          return bestWay;
        };
        const nearSide = startIn ? inner : outer;
        const farSide = startIn ? outer : inner;
        const before = walk([x0, z0], a, nearSide, g.k);
        const after = walk(c, [x1, z1], farSide, g.k);
        if (!before || !after) continue;
        const route = [...before, a, [g.x, g.z], c, ...after, [x1, z1]];
        let d = 0;
        let px = x0;
        let pz = z0;
        for (const [x, z] of route) {
          d += dist(px, pz, x, z);
          px = x;
          pz = z;
        }
        if (d < bd) {
          bd = d;
          best = route;
        }
      }
    }
  }
  return best;
}

/** Can one walk straight from one point to another without wading or climbing a cliff? */
export function clearLine(world, x0, z0, x1, z1) {
  const n = Math.ceil(dist(x0, z0, x1, z1));
  const W = world.width;
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    const x = Math.round(x0 + (x1 - x0) * t);
    const z = Math.round(z0 + (z1 - z0) * t);
    const h = world.height[z * W + x];
    if (h <= 0.12 || h >= 34 || world.surface[z * W + x] & Surface.LAVA) return false;
  }
  return true;
}

/** Simplify a run of cells into a street of points about every two cells. */
export function cellsToPoints(world, cells) {
  const W = world.width;
  const pts = [];
  for (let k = 0; k < cells.length; k += 2) {
    const x = cells[k] % W;
    const z = (cells[k] - x) / W;
    pts.push([x, z]);
  }
  const last = cells[cells.length - 1];
  const lx = last % W;
  pts.push([lx, (last - lx) / W]);
  return pts;
}
