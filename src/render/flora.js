// Plants and rocks, scattered from the world's flora density and built per
// terrain chunk as instanced meshes, in three tiers by distance:
//   near  - the downloaded models (see assets.js)
//   far   - light procedural stand-ins generated here
//   cover - grass, flowers and ferns right around the camera
import * as THREE from 'three';
import { DAYS_PER_YEAR } from '../sim/simulation.js';
import { Biome, SNOWLINE_HEIGHT } from '../sim/biomes.js';
import { Surface } from '../sim/world.js';
import { hash2, seedFrom } from '../sim/rng.js';
import { litMaterial, depthMaterialFor } from './materials.js';
import { CHUNK } from './terrain.js';

// ---------------------------------------------------------------- geometry helpers

function paint(geo, colorFn) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(c, pos.getX(i), pos.getY(i), pos.getZ(i));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function solid(geo, hex) {
  const base = new THREE.Color(hex);
  return paint(geo, (c) => c.copy(base));
}

/** Vertical gradient: darker underneath, lighter on top. */
function shaded(geo, hex, topHex, y0, y1) {
  const a = new THREE.Color(hex);
  const b = new THREE.Color(topHex);
  return paint(geo, (c, x, y) => c.copy(a).lerp(b, Math.min(1, Math.max(0, (y - y0) / (y1 - y0)))));
}

function merge(parts) {
  let count = 0;
  for (const g of parts) count += g.index ? g.index.count : g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (let g of parts) {
    if (g.index) g = g.toNonIndexed();
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const c = g.attributes.color.array;
    pos.set(p, o * 3);
    nor.set(n, o * 3);
    col.set(c, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

function at(geo, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) {
  geo.scale(sx, sy, sz);
  if (rx) geo.rotateX(rx);
  if (rz) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

function blob(radius, detail = 1) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  // Lumpy, hand-made silhouettes.
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.12 * Math.sin(x * 9.1 + y * 5.3) * Math.cos(z * 7.7);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

const TRUNK = '#5a4636';
const TRUNK_DARK = '#43362b';

function makeTypes() {
  const T = {};
  T.broadleaf = merge([
    solid(at(new THREE.CylinderGeometry(0.08, 0.13, 0.8, 6), 0, 0.4, 0), TRUNK),
    shaded(at(blob(0.62), 0, 1.12, 0, 1, 0.86, 1), '#2b4420', '#47612e', 0.6, 1.6),
    shaded(at(blob(0.42, 0), 0.28, 1.42, 0.12), '#304a22', '#4f6a32', 1.1, 1.85),
  ]);
  const pineCones = (snow) => {
    const parts = [solid(at(new THREE.CylinderGeometry(0.06, 0.1, 0.6, 5), 0, 0.3, 0), TRUNK_DARK)];
    const tiers = [
      [0.62, 0.95, 0.78],
      [0.47, 0.82, 1.22],
      [0.31, 0.72, 1.62],
    ];
    for (const [r, h, y] of tiers) {
      const g = at(new THREE.ConeGeometry(r, h, 7), 0, y, 0);
      if (snow) {
        const dark = new THREE.Color('#24382a');
        const white = new THREE.Color('#eef4f7');
        paint(g, (c, x, yy) => c.copy(dark).lerp(white, yy > y + h * 0.05 ? 0.85 : 0.08));
      } else {
        shaded(g, '#22392a', '#36553a', y - h / 2, y + h / 2);
      }
      parts.push(g);
    }
    return merge(parts);
  };
  T.pine = pineCones(false);
  T.snowpine = pineCones(true);
  T.swamptree = merge([
    solid(at(new THREE.CylinderGeometry(0.07, 0.16, 1.2, 6), 0, 0.6, 0), '#4a4236'),
    shaded(at(blob(0.7), 0, 1.25, 0, 1.15, 0.5, 1.15), '#353f26', '#56623a', 1.0, 1.5),
  ]);
  T.deadtree = merge([
    solid(at(new THREE.CylinderGeometry(0.04, 0.09, 1.2, 5), 0, 0.6, 0), '#5d5249'),
    solid(at(new THREE.CylinderGeometry(0.02, 0.04, 0.55, 4), 0.18, 0.95, 0, 1, 1, 1, 0, -0.9), '#5d5249'),
    solid(at(new THREE.CylinderGeometry(0.02, 0.035, 0.45, 4), -0.15, 0.75, 0.05, 1, 1, 1, 0.3, 0.8), '#5d5249'),
  ]);
  T.cactus = merge([
    shaded(at(new THREE.CylinderGeometry(0.12, 0.13, 1.0, 7), 0, 0.5, 0), '#4d7a3c', '#7fa85a', 0, 1),
    shaded(at(new THREE.CylinderGeometry(0.07, 0.07, 0.4, 6), 0.2, 0.62, 0, 1, 1, 1, 0, 0), '#4d7a3c', '#7fa85a', 0.4, 0.8),
    shaded(at(new THREE.CylinderGeometry(0.06, 0.06, 0.32, 6), -0.18, 0.48, 0), '#4d7a3c', '#7fa85a', 0.3, 0.64),
    solid(at(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 4), 0.12, 0.44, 0, 1, 1, 1, 0, Math.PI / 2), '#4d7a3c'),
    solid(at(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 4), -0.11, 0.34, 0, 1, 1, 1, 0, Math.PI / 2), '#4d7a3c'),
  ]);
  const rock = new THREE.DodecahedronGeometry(0.38, 0);
  rock.scale(1.1, 0.62, 0.95);
  rock.translate(0, 0.12, 0);
  const rockFlat = rock; // already non-indexed, so normals come out flat
  rockFlat.computeVertexNormals();
  T.rock = merge([shaded(rockFlat, '#5d5852', '#8a847b', -0.1, 0.35)]);
  T.bush = merge([shaded(at(blob(0.3), 0, 0.22, 0, 1.2, 0.8, 1.2), '#34502a', '#5a7a3a', 0, 0.45)]);
  return T;
}

// ---------------------------------------------------------------- placement

/** Pick a plant (or rock) for a cell. r is a 0..1 roll. */
function choose(biome, t, h, r) {
  switch (biome) {
    case Biome.FOREST:
      if (t < 0.36) return 'pine';
      if (t > 0.62) return r < 0.85 ? 'broadleaf' : 'bush';
      return r < 0.45 ? 'pine' : 'broadleaf';
    case Biome.GRASSLAND:
      return r < 0.55 ? 'broadleaf' : 'bush';
    case Biome.HILLS:
      return r < 0.5 ? 'pine' : r < 0.7 ? 'broadleaf' : 'rock';
    case Biome.MOUNTAIN:
      return h < SNOWLINE_HEIGHT - 8 && r < 0.6 ? 'pine' : 'rock';
    case Biome.TUNDRA:
      return r < 0.55 ? 'snowpine' : r < 0.8 ? 'bush' : 'rock';
    case Biome.SNOW:
      return r < 0.7 ? 'snowpine' : 'rock';
    case Biome.SWAMP:
      return r < 0.6 ? 'swamptree' : 'bush';
    case Biome.DESERT:
      return r < 0.7 ? 'cactus' : 'rock';
    case Biome.BADLANDS:
      return r < 0.35 ? 'deadtree' : r < 0.5 ? 'cactus' : 'rock';
    case Biome.VOLCANO:
      return r < 0.3 ? 'deadtree' : 'rock';
    case Biome.BEACH:
      return 'rock';
    default:
      return null;
  }
}

const SCALE = { broadleaf: [0.8, 1.25], pine: [0.8, 1.3], snowpine: [0.75, 1.2], swamptree: [0.85, 1.2],
  deadtree: [0.7, 1.1], cactus: [0.7, 1.15], rock: [0.5, 1.6], bush: [0.7, 1.3], snag: [0.75, 1.1] };

/** Kinds that grow from seedlings, and that a fire leaves standing dead. */
const TREES = new Set(['broadleaf', 'pine', 'snowpine', 'swamptree']);

/** How big a tree of this maturity (0..255) stands, as a share of full size. */
export function growthScale(maturity) {
  return 0.1 + 0.9 * (maturity / 255) ** 0.85;
}

/** Downloaded models for each kind. */
const MODELS = {
  broadleaf: ['CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'CommonTree_4', 'CommonTree_5'],
  pine: ['Pine_1', 'Pine_2', 'Pine_3', 'Pine_4', 'Pine_5'],
  snowpine: ['Pine_1', 'Pine_2', 'Pine_3', 'Pine_5'],
  swamptree: ['TwistedTree_1', 'TwistedTree_3'],
  deadtree: ['DeadTree_1', 'DeadTree_2', 'DeadTree_3'],
  snag: ['DeadTree_1', 'DeadTree_2', 'DeadTree_3'],
  rock: ['Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3'],
  bush: ['Bush_Common', 'Bush_Common', 'Bush_Common_Flowers'],
};

/** Leaf colours (sRGB) per kind: [base, variant]. */
const LEAF = {
  broadleaf: ['#4f6c2b', '#647f37'],
  broadleafWarm: ['#5b6f2a', '#728537'],
  pine: ['#2e4a2b', '#3d5934'],
  snowpine: ['#c9d6da', '#aebfc4'],
  swamptree: ['#535e2b', '#666f38'],
  bush: ['#4b672c', '#5d7a36'],
};

const seedCache = new WeakMap();
function worldSeed(world) {
  let seed = seedCache.get(world);
  if (seed === undefined) {
    seed = seedFrom(String(world.params.seed ?? 'genesis')) ^ 0x5eed;
    seedCache.set(world, seed);
  }
  return seed;
}

/**
 * The plants of one cell, deterministic for the cell's state. At most one
 * living plant, plus a standing dead tree where a fire has been.
 */
function cellPlants(world, data, x, z, seed, items) {
  const W = world.width;
  const i = z * W + x;
  // Nothing wild grows on lava, in fields or under a building.
  if (world.surface[i] & (Surface.LAVA | Surface.FIELD | Surface.BUILT | Surface.ROAD)) return;
  const h = world.height[i];
  if (h <= 0.2) return;
  const b = world.biome[i];
  const t = world.temperature[i] / 255;
  const add = (kind, k, extra) => {
    const r1 = hash2(x * 7 + k, z * 13 - k, seed + 11);
    const r2 = hash2(x * 3 - k, z * 5 + k, seed + 23);
    const r3 = hash2(x + k * 17, z - k * 29, seed + 37);
    const px = x + (r1 - 0.5) * 0.9;
    const pz = z + (r2 - 0.5) * 0.9;
    const py = data.heightAt(px, pz);
    if (py < 0.15) return;
    const [s0, s1] = SCALE[kind];
    items.push({ kind, x: px, y: py - 0.05, z: pz, s: s0 + (s1 - s0) * r3, rot: r1 * Math.PI * 2, r: r2, v: r3, biome: b, t, cell: i, char: 0, ...extra });
  };
  const kind = choose(b, t, h, hash2(x, z, seed + 5));
  const burning = world.fires.get(i);
  // A living plant, if the cell grows enough.
  const roll = hash2(x, z, seed);
  if (kind && roll < (world.flora[i] / 255) * 0.95) {
    const tree = TREES.has(kind);
    let char = 0;
    if (burning !== undefined) {
      const start = world.regrow.get(i) ?? world.flora[i];
      // Leaves brown and blacken as soon as the crown catches, and more as it burns.
      char = Math.min(1, Math.max(0, 1 - world.flora[i] / Math.max(1, start)) * 2.2 + burning * 0.3);
    }
    add(kind, 0, { grow: tree ? growthScale(world.maturity[i]) : 1, char });
  }
  // A dead tree left by fire, close by where the living one stood.
  if (world.snags[i] && TREES.has(kind) && hash2(x, z, seed + 3) < (world.snags[i] / 255) * 0.95) {
    add('snag', 0, { grow: 1, dx: 0.28, burning: burning !== undefined });
  }
  if ((b === Biome.MOUNTAIN || b === Biome.HILLS || b === Biome.BADLANDS) && hash2(x, z, seed + 77) < 0.03) {
    add('rock', 9, { grow: 1 });
  }
}

/** Deterministic plant positions for one chunk. */
function placePlants(world, data, x0, z0, size) {
  const seed = worldSeed(world);
  const items = [];
  const x1 = Math.min(x0 + size, world.width - 1);
  const z1 = Math.min(z0 + size, world.depth - 1);
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) cellPlants(world, data, x, z, seed, items);
  }
  for (const it of items) {
    if (it.dx) {
      // Nudge dead trees off the spot where new growth comes up.
      it.x += Math.cos(it.rot) * it.dx;
      it.z += Math.sin(it.rot) * it.dx;
      it.y = data.heightAt(it.x, it.z) - 0.05;
    }
  }
  return items;
}

/** The plants standing in one cell (for flames to climb). */
export function plantsInCell(world, data, x, z) {
  const items = [];
  cellPlants(world, data, x, z, worldSeed(world), items);
  return items;
}

/** Ground cover kinds per biome: [model, weight]. Density is per cell. */
const COVER = {
  [Biome.GRASSLAND]: { density: 1.1, list: [['Grass_Common_Short', 4], ['Grass_Common_Tall', 2], ['Grass_Wispy_Short', 2], ['Flower_3_Group', 0.7], ['Flower_4_Group', 0.5], ['Clover_1', 1]] },
  [Biome.FOREST]: { density: 0.7, list: [['Fern_1', 3], ['Grass_Common_Short', 2], ['Clover_1', 1.5], ['Mushroom_Common', 0.3], ['Plant_1_Big', 1]] },
  [Biome.HILLS]: { density: 0.6, list: [['Grass_Common_Short', 3], ['Grass_Wispy_Short', 2], ['Flower_3_Group', 0.4]] },
  [Biome.SWAMP]: { density: 0.9, list: [['Grass_Common_Tall', 3], ['Fern_1', 1.5], ['Plant_1_Big', 1.5]] },
  [Biome.TUNDRA]: { density: 0.35, list: [['Grass_Wispy_Short', 1]] },
  [Biome.BEACH]: { density: 0.08, list: [['Grass_Wispy_Short', 1]] },
};

function placeCover(world, data, x0, z0, size, densityScale) {
  const seed = worldSeed(world) + 999;
  const W = world.width;
  const items = [];
  const x1 = Math.min(x0 + size, W - 1);
  const z1 = Math.min(z0 + size, world.depth - 1);
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const i = z * W + x;
      const h = world.height[i];
      if (h <= 0.25 || world.surface[i] & (Surface.LAVA | Surface.BUILT | Surface.ROAD)) continue;
      if (world.surface[i] & Surface.FIELD) {
        crops(world, data, x, z, seed, items);
        continue;
      }
      const c = COVER[world.biome[i]];
      if (!c) continue;
      // Grass is the first thing back after a fire, but not while the ash is fresh.
      if (world.fires.has(i) || world.scorch[i] > 30 + hash2(x, z, seed + 9) * 140) continue;
      const want = c.density * densityScale * (1 - Math.max(0, 1 - h) * 0.6);
      const count = Math.floor(want) + (hash2(x, z, seed) < want % 1 ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const r1 = hash2(x * 5 + k, z * 9 - k, seed + 1);
        const r2 = hash2(x * 11 - k, z * 3 + k, seed + 2);
        const r3 = hash2(x - k * 7, z + k * 13, seed + 3);
        let pick = r3 * c.list.reduce((a, [, w]) => a + w, 0);
        let model = c.list[0][0];
        for (const [m, w] of c.list) {
          if ((pick -= w) <= 0) {
            model = m;
            break;
          }
        }
        const px = x + r1 - 0.5;
        const pz = z + r2 - 0.5;
        items.push({ model, x: px, y: data.heightAt(px, pz) - 0.02, z: pz, s: 0.7 + r2 * 0.6, rot: r1 * 6.283, r: r3 });
      }
    }
  }
  return items;
}

/**
 * Crops in rows: shoots in spring, tall green in summer, golden at harvest,
 * stubble in winter. They take their colour from the painted field.
 */
function crops(world, data, x, z, seed, items) {
  const season = Math.floor((world.day % DAYS_PER_YEAR) / (DAYS_PER_YEAR / 4));
  const [model, rows, per, size] = [
    ['Grass_Common_Short', 3, 3, 0.75],
    ['Grass_Common_Tall', 3, 4, 1.05],
    ['Grass_Common_Tall', 3, 4, 1.2],
    ['Grass_Wispy_Short', 2, 2, 0.5],
  ][season];
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < per; k++) {
      const j = hash2(x * 13 + r * 5 + k, z * 7 - k, seed + 41);
      const px = x - 0.5 + (k + 0.5) / per + (j - 0.5) * 0.12;
      const pz = z - 0.5 + (r + 0.5) / rows;
      items.push({ model, x: px, y: data.heightAt(px, pz) - 0.02, z: pz, s: size * (0.85 + j * 0.3), rot: j * 6.283, r: j * 0.5 });
    }
  }
}

// ---------------------------------------------------------------- building

let FAR = null;
function farTypes() {
  if (!FAR) {
    const geos = makeTypes();
    const material = litMaterial({ vertexColors: true }, { key: 'far-plants', wind: 0.035, windBase: 0.5, brushScale: 1.2 });
    material.userData.depth = depthMaterialFor(material);
    FAR = { geos, material };
  }
  return FAR;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

function compose(it, scale, tiltAmount) {
  scale *= it.grow ?? 1;
  const tilt = (it.r - 0.5) * tiltAmount;
  _e.set(tilt, it.rot, tilt * 0.5);
  _q.setFromEuler(_e);
  _s.set(scale, scale * (0.92 + it.r * 0.18), scale);
  _p.set(it.x, it.y, it.z);
  return _m.compose(_p, _q, _s);
}

const CHAR_LEAF = new THREE.Color('#3b2a1d');
const SNAG = new THREE.Color('#38302b');

/** Bark and wood: a little variety, blackened by fire. */
function woodTint(it, out) {
  if (it.kind === 'snag') return out.copy(SNAG).multiplyScalar(0.85 + it.r * 0.3);
  const v = (0.9 + it.r * 0.2) * (1 - 0.72 * it.char);
  return out.setRGB(v, v, v);
}

function leafTint(it, out) {
  let key = it.kind;
  if (key === 'broadleaf' && it.t > 0.62) key = 'broadleafWarm';
  const pair = LEAF[key] ?? LEAF.bush;
  out.set(pair[0]).lerp(_c2.set(pair[1]), it.v);
  const k = 0.9 + it.r * 0.2;
  out.multiplyScalar(k);
  if (it.char) out.lerp(CHAR_LEAF, Math.min(1, it.char * 1.3));
  return out;
}

const _rgb = [0, 0, 0];
/** Rocks take some colour from the ground they sit in. */
function rockTint(it, data, out) {
  data.colorAt(it.x, it.z, _rgb);
  out.setRGB(_rgb[0], _rgb[1], _rgb[2], THREE.SRGBColorSpace);
  const v = 0.9 + it.r * 0.2;
  return out.lerp(_c2.setRGB(v, v, v), 0.8);
}

/** Middle-distance trees: cards drawn from the close-up models (impostors.js). */
function buildCards(byKind, imp, shadows, group) {
  for (const [kind, list] of Object.entries(byKind)) {
    const geos = imp.kinds[kind === 'snag' ? 'deadtree' : kind];
    if (!geos) continue;
    delete byKind[kind];
    const split = geos.map(() => []);
    for (const it of list) split[Math.floor(it.v * geos.length) % geos.length].push(it);
    split.forEach((sub, n) => {
      if (!sub.length) return;
      const mesh = new THREE.InstancedMesh(geos[n], imp.material, sub.length);
      sub.forEach((it, k) => {
        compose(it, it.s, 0);
        mesh.setMatrixAt(k, _m);
        // The card already has the leaf colour; vary it as leafTint does, and char it.
        if (kind === 'snag') _c.copy(SNAG).multiplyScalar(2.2 + it.r * 0.6);
        else if (kind === 'deadtree') _c.setRGB(1, 1, 1).multiplyScalar(0.9 + it.r * 0.2);
        else {
          leafTint({ ...it, char: 0 }, _c);
          const base = _c2.set(LEAF[kind === 'broadleaf' && it.t > 0.62 ? 'broadleafWarm' : kind]?.[0] ?? LEAF.bush[0]);
          _c.setRGB(_c.r / base.r, _c.g / base.g, _c.b / base.b);
        }
        if (it.char) _c.lerp(_c2.setRGB(0.25, 0.18, 0.12), Math.min(1, it.char * 1.3));
        mesh.setColorAt(k, _c);
      });
      finish(mesh, imp.material, shadows);
      group.add(mesh);
    });
  }
}

/** Stand-in plants for the middle distance. */
function buildFar(items, shadows, data, impostors) {
  const { geos, material } = farTypes();
  const byKind = {};
  for (const it of items) (byKind[it.kind] ??= []).push(it);
  const group = new THREE.Group();
  if (impostors) buildCards(byKind, impostors, shadows, group);
  for (const [kind, list] of Object.entries(byKind)) {
    const mesh = new THREE.InstancedMesh(geos[kind === 'snag' ? 'deadtree' : kind], material, list.length);
    const scale = kind === 'rock' || kind === 'bush' || kind === 'cactus' ? 1 : 1.3;
    list.forEach((it, k) => {
      mesh.setMatrixAt(k, compose(it, it.s * scale, kind === 'deadtree' || kind === 'snag' || kind === 'rock' ? 0.3 : 0.08));
      if (kind === 'rock') rockTint(it, data, _c);
      else if (kind === 'snag') _c.copy(SNAG).multiplyScalar(0.8 + it.r * 0.3);
      else {
        const v = (0.88 + it.r * 0.24) * (1 - 0.7 * it.char);
        _c.setRGB(v, v * (1 - 0.1 * it.char), v * 1.02 * (1 - 0.2 * it.char));
      }
      mesh.setColorAt(k, _c);
    });
    finish(mesh, material, shadows);
    group.add(mesh);
  }
  return group;
}

/** The downloaded models, close up. */
function buildNear(items, assets, shadows, data) {
  const byModel = {};
  const farLeft = [];
  for (const it of items) {
    const names = MODELS[it.kind];
    if (!names) {
      farLeft.push(it); // no model for this kind (cacti)
      continue;
    }
    const name = names[Math.floor(it.v * names.length) % names.length];
    if (!assets.models[name]) {
      farLeft.push(it);
      continue;
    }
    (byModel[name] ??= []).push(it);
  }
  const group = new THREE.Group();
  for (const [name, list] of Object.entries(byModel)) {
    const model = assets.models[name];
    for (const part of model.parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      const tinted = part.material.userData.tinted;
      list.forEach((it, k) => {
        mesh.setMatrixAt(k, compose(it, it.s, it.kind === 'rock' ? 0.3 : it.kind === 'snag' ? 0.2 : 0.06));
        if (tinted) leafTint(it, _c);
        else if (it.kind === 'rock') rockTint(it, data, _c);
        else woodTint(it, _c);
        mesh.setColorAt(k, _c);
      });
      finish(mesh, part.material, shadows);
      // Canopies shade as one soft mass from their rounded normals; shadows
      // from neighbouring trees would turn a dense forest black.
      if (part.material.userData.leafy) mesh.receiveShadow = false;
      group.add(mesh);
    }
  }
  if (farLeft.length) group.add(buildFar(farLeft, shadows, data, assets.impostors));
  return group;
}

function buildCover(items, assets, data) {
  const byModel = {};
  for (const it of items) if (assets.models[it.model]) (byModel[it.model] ??= []).push(it);
  const group = new THREE.Group();
  const rgb = [0, 0, 0];
  for (const [name, list] of Object.entries(byModel)) {
    for (const part of assets.models[name].parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      const tinted = part.material.userData.tinted;
      list.forEach((it, k) => {
        _e.set(0, it.rot, 0);
        _q.setFromEuler(_e);
        _s.setScalar(it.s);
        _p.set(it.x, it.y, it.z);
        mesh.setMatrixAt(k, _m.compose(_p, _q, _s));
        if (tinted) {
          // Grass takes the colour of the painted ground beneath it, a touch brighter.
          data.colorAt(it.x, it.z, rgb);
          _c.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace).multiplyScalar(1.18 + it.r * 0.2);
        } else _c.setRGB(1, 1, 1);
        mesh.setColorAt(k, _c);
      });
      finish(mesh, part.material, false);
      group.add(mesh);
    }
  }
  return group;
}

function finish(mesh, material, shadows) {
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  mesh.customDepthMaterial = material.userData.depth;
  mesh.matrixAutoUpdate = false;
}

function disposeGroup(g) {
  if (!g) return;
  g.traverse((o) => o.isInstancedMesh && o.dispose());
  g.removeFromParent();
}

// ---------------------------------------------------------------- manager

/** Distances (3D, from the camera) for each tier, by quality. */
export const FLORA_TIERS = {
  low: { near: 0, far: 130, cover: 0, coverDensity: 0 },
  medium: { near: 40, far: 150, cover: 30, coverDensity: 0.4 },
  high: { near: 56, far: 170, cover: 42, coverDensity: 0.65 },
};

export class Flora {
  constructor(world, data, scene, terrain) {
    this.world = world;
    this.data = data;
    this.terrain = terrain;
    this.group = new THREE.Group();
    this.group.name = 'flora';
    scene.add(this.group);
    this.scene = scene;
    this.assets = null;
    this.tiers = FLORA_TIERS.high;
    this.shadows = true;
    /** key -> { items, cover, tier, plants, coverGroup } */
    this.chunks = new Map();
    this.stats = { plants: 0 };
  }

  setAssets(assets) {
    this.assets = assets;
    // Rebuild with the real models, and the far cards drawn from them.
    for (const c of this.chunks.values()) {
      c.tier = 'stale';
      disposeGroup(c.coverGroup);
      c.coverGroup = null;
    }
  }

  setQuality(key, shadows) {
    this.tiers = FLORA_TIERS[key] ?? FLORA_TIERS.high;
    this.shadows = shadows;
    for (const key2 of [...this.chunks.keys()]) this.drop(key2);
  }

  invalidate(x0, z0, x1, z1) {
    for (const [key, c] of this.chunks) {
      const cx0 = c.cx * CHUNK;
      const cz0 = c.cz * CHUNK;
      if (x1 < cx0 - 1 || x0 > cx0 + CHUNK + 1 || z1 < cz0 - 1 || z0 > cz0 + CHUNK + 1) continue;
      // Keep showing the old plants until the new ones are built.
      c.items = null;
      if (c.tier) c.tier = 'stale';
      c.coverStale = true;
    }
  }

  drop(key) {
    const c = this.chunks.get(key);
    if (!c) return;
    disposeGroup(c.plants);
    disposeGroup(c.coverGroup);
    this.chunks.delete(key);
  }

  update(camPos, budget = 3) {
    const t = this.tiers;
    const want = [];
    const cols = this.terrain.cols;
    const rows = this.terrain.rows;
    for (let cz = 0; cz < rows; cz++) {
      for (let cx = 0; cx < cols; cx++) {
        const d = this.terrain.chunkDistance(cx, cz, camPos);
        const key = cz * cols + cx;
        if (d > t.far * 1.1) {
          if (this.chunks.has(key)) this.drop(key);
          continue;
        }
        if (d > t.far) continue;
        const tier = this.assets && d < t.near ? 'near' : 'far';
        want.push({ key, cx, cz, d, tier, cover: !!this.assets && d < t.cover });
      }
    }
    want.sort((a, b) => a.d - b.d);
    let builds = 0;
    for (const w of want) {
      let c = this.chunks.get(w.key);
      if (!c) c = { cx: w.cx, cz: w.cz, items: null, tier: null, plants: null, coverGroup: null };
      this.chunks.set(w.key, c);
      if (c.tier !== w.tier && builds < budget) {
        if (c.coverStale) {
          disposeGroup(c.coverGroup);
          c.coverGroup = null;
          c.coverStale = false;
        }
        c.items ??= placePlants(this.world, this.data, w.cx * CHUNK, w.cz * CHUNK, CHUNK);
        disposeGroup(c.plants);
        c.plants = w.tier === 'near' ? buildNear(c.items, this.assets, this.shadows, this.data) : buildFar(c.items, this.shadows, this.data, this.assets?.impostors);
        this.group.add(c.plants);
        c.tier = w.tier;
        builds++;
      }
      if (w.cover && !c.coverGroup && builds < budget) {
        const items = placeCover(this.world, this.data, w.cx * CHUNK, w.cz * CHUNK, CHUNK, t.coverDensity);
        c.coverGroup = buildCover(items, this.assets, this.data);
        this.group.add(c.coverGroup);
        builds++;
      } else if (!w.cover && c.coverGroup && w.d > t.cover * 1.15) {
        disposeGroup(c.coverGroup);
        c.coverGroup = null;
      }
    }
    return builds;
  }

  dispose() {
    for (const key of [...this.chunks.keys()]) this.drop(key);
    this.scene.remove(this.group);
  }
}
