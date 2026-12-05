// The buildings of the elves, dwarves and orcs, made in code like the human
// ones in structures.js and in the same units: metres, door toward +z.
//
// Elves build round white houses with curved, leaf-green spires, raise their
// larger homes in the trees, and live without walls. Dwarves build squat and
// square in dressed stone under low slate roofs, with stepped temples, great
// forges and thick square towers. Orcs live in hide yurts and long halls on
// ribs of bone, gather round totems and war fires, and ring their camps with
// crooked spiked stakes.
//
// Each model is keyed `race:type` (and `race:castle1` to 5, and wall pieces);
// the renderer falls back to the human model for anything not listed.
import * as THREE from 'three';

const TAU = Math.PI * 2;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A flat shape facing +z, turned by ry about y, at a point. */
function flat(m, mat, geo, at, ry = 0, tint = null) {
  m.add(mat, geo, { at, rot: [0, ry, 0], tint });
}

/** Where a point on a circle of radius r at angle a lies, from (x, z). */
const around = (x, z, r, a) => [x + Math.sin(a) * r, z + Math.cos(a) * r];

// ================================================================ elves

const ELF = { roof: '#86b894', roof2: '#a9cf9a', stone: '#ece6da', wood: '#e0cfac', bark: '#c2b090' };

/** A curved spire: wide at the eaves, sweeping in to a needle, with a turned-up lip. */
function elfRoof(m, r, h, y, { x = 0, z = 0, tint = ELF.roof, seg = 18 } = {}) {
  const prof = [[r * 0.84, -0.3]];
  for (let k = 0; k <= 9; k++) {
    const t = k / 9;
    prof.push([Math.max(0.04, r * Math.pow(1 - t, 1.8)), t * h]);
  }
  m.lathe('slate', prof, [x, y, z], { seg, tint });
  m.cyl('gold', 0.02, 0.08, h * 0.28, [x, y + h * 0.9, z], { seg: 6 });
  m.add('gold', new THREE.SphereGeometry(0.12, 8, 6), { at: [x, y + h * 0.9, z] });
}

/** An arched door and frame in a wall facing angle a. */
function elfDoor(m, x, z, r, a, y = 0, w = 0.9, h = 1.6) {
  const [dx, dz] = around(x, z, r + 0.04, a);
  const door = new THREE.PlaneGeometry(w, h);
  door.translate(0, h / 2, 0);
  flat(m, 'dark', door, [dx, y, dz], a);
  flat(m, 'dark', new THREE.CircleGeometry(w / 2, 12, 0, Math.PI), [dx, y + h, dz], a);
  flat(m, 'gold', new THREE.RingGeometry(w / 2, w / 2 + 0.12, 12, 1, 0, Math.PI), [dx, y + h, dz + 0.001], a);
}

/** A round white house under a curved spire. */
function elfPod(m, { r = 2.2, h = 2.4, roof = 4.2, x = 0, z = 0, y = 0, door = 0, windows = 3, base = true, tint = ELF.roof } = {}) {
  if (base) m.cyl('stone', r + 0.18, r + 0.3, 0.3, [x, y, z], { seg: 18, tint: ELF.stone });
  m.cyl('lime', r, r * 1.03, h, [x, y + 0.25, z], { seg: 18, open: true });
  m.cyl('gold', r + 0.04, r + 0.04, 0.12, [x, y + 0.25 + h - 0.2, z], { seg: 18, open: true });
  elfRoof(m, r + 0.65, roof, y + 0.25 + h, { x, z, tint });
  if (door !== null) elfDoor(m, x, z, r, door, y + 0.25, Math.min(1, r * 0.45), Math.min(1.7, h * 0.7));
  for (let k = 0; k < windows; k++) {
    const a = door + 1.1 + (k * (TAU - 2.2)) / Math.max(1, windows - 1);
    const [wx, wz] = around(x, z, r + 0.04, a);
    flat(m, 'dark', new THREE.CircleGeometry(0.22, 10), [wx, y + 0.25 + h * 0.62, wz], a);
    flat(m, 'gold', new THREE.RingGeometry(0.22, 0.3, 10), [wx, y + 0.25 + h * 0.62, wz], a);
  }
}

/** A slender round tower under a spire. */
function elfTower(m, x, z, r, h, roof, { tint = ELF.roof } = {}) {
  m.cyl('stone', r + 0.25, r + 0.4, 0.5, [x, -0.2, z], { seg: 14, tint: ELF.stone });
  m.cyl('lime', r * 0.92, r, h, [x, 0.3, z], { seg: 14, open: true });
  m.cyl('gold', r * 0.95, r * 0.95, 0.15, [x, 0.3 + h * 0.55, z], { seg: 14, open: true });
  m.cyl('lime', r + 0.3, r * 0.92, 0.5, [x, 0.3 + h - 0.5, z], { seg: 14 });
  elfRoof(m, r + 0.55, roof, 0.3 + h, { x, z, tint, seg: 14 });
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + 0.4;
    const [wx, wz] = around(x, z, r * 0.95 + 0.04, a);
    const win = new THREE.PlaneGeometry(0.3, 0.9);
    flat(m, 'dark', win, [wx, 0.3 + h * (0.3 + k * 0.18), wz], a);
  }
}

/** A tree with a broad crown, for groves around the larger buildings. */
function elfTree(m, x, z, h = 6, r = 2.2, rand = Math.random) {
  m.cyl('bark', 0.22, 0.4, h, [x, 0, z], { seg: 8, tint: ELF.bark });
  for (let k = 0; k < 4; k++) {
    const a = k * 1.7 + rand();
    const [cx, cz] = around(x, z, r * 0.45, a);
    m.add('leaf', new THREE.IcosahedronGeometry(r * (0.6 + rand() * 0.25), 1), { at: [cx, h - 0.4 + rand() * 0.8, cz], tint: k % 2 ? '#9fc48a' : '#c8e0a0' });
  }
  m.add('leaf', new THREE.IcosahedronGeometry(r * 0.75, 1), { at: [x, h + 0.6, z], tint: '#b0d090' });
}

/** Slender columns in a ring with a gold band on top. */
function elfColonnade(m, x, z, R, n, h, y = 0) {
  for (let k = 0; k < n; k++) {
    const [cx, cz] = around(x, z, R, (k / n) * TAU);
    m.cyl('lime', 0.16, 0.2, h, [cx, y, cz], { seg: 8 });
    m.cyl('gold', 0.26, 0.18, 0.25, [cx, y + h, cz], { seg: 8 });
  }
  const t = new THREE.TorusGeometry(R, 0.14, 6, Math.max(16, n * 4));
  t.rotateX(Math.PI / 2);
  m.add('gold', t, { at: [x, y + h + 0.25, z] });
}

/** An open pavilion: columns and a little spire. */
function elfPavilion(m, x, z, r, h = 2.6, roof = 2.6) {
  m.cyl('stone', r + 0.2, r + 0.3, 0.25, [x, 0, z], { seg: 12, tint: ELF.stone });
  for (let k = 0; k < 4; k++) {
    const [cx, cz] = around(x, z, r * 0.85, (k / 4) * TAU + TAU / 8);
    m.cyl('lime', 0.12, 0.15, h, [cx, 0.25, cz], { seg: 8 });
  }
  elfRoof(m, r + 0.4, roof, h + 0.25, { x, z, tint: ELF.roof2, seg: 12 });
}

/** A house up a great tree, reached by a stair round the trunk. */
function elfTreehouse(m, { plat = 4.2, podR = 1.9, seed = 1 } = {}) {
  const rand = seeded(seed);
  m.cyl('bark', 0.75, 1.15, plat + 6.5, [0, -0.3, 0], { seg: 12, tint: ELF.bark });
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + 0.3;
    const [rx, rz] = around(0, 0, 1.1, a);
    m.cyl('bark', 0.12, 0.3, 1.7, [rx, -0.3, rz], { seg: 6, rot: [Math.cos(a) * 0.9, 0, -Math.sin(a) * 0.9], tint: ELF.bark });
  }
  // A stair winding up the trunk.
  for (let k = 0; k < 14; k++) {
    const a = k * 0.55 + 0.6;
    const [sx, sz] = around(0, 0, 1.45, a);
    m.box('planks', 0.75, 0.08, 0.35, [sx, (k / 14) * plat, sz], { rot: [0, a + Math.PI / 2, 0], tint: ELF.wood });
  }
  m.cyl('planks', 3.0, 2.9, 0.25, [0, plat - 0.25, 0], { seg: 18, tint: ELF.wood });
  for (let k = 0; k < 12; k++) {
    const [px, pz] = around(0, 0, 2.9, (k / 12) * TAU);
    m.cyl('gold', 0.04, 0.04, 0.9, [px, plat, pz], { seg: 5 });
  }
  m.cyl('gold', 2.92, 2.92, 0.06, [0, plat + 0.9, 0], { seg: 24, open: true });
  elfPod(m, { r: podR, h: 2.2, roof: 3.6, y: plat, base: false, windows: 2 });
  // The crown, with the spire through it.
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + rand();
    const [cx, cz] = around(0, 0, 2.6, a);
    m.add('leaf', new THREE.IcosahedronGeometry(1.7 + rand() * 0.6, 1), { at: [cx, plat + 4.4 + rand() * 1.2, cz], tint: k % 2 ? '#9fc48a' : '#c0dc98' });
  }
}

function elfTent(m) {
  m.cyl('gold', 0.04, 0.05, 2.9, [0, 0, 0], { seg: 6 });
  m.cone('cloth', 1.7, 2.6, [0, 0.15, 0], { seg: 10, thick: 0.03, tint: '#d8e6c8' });
  m.cone('cloth', 0.6, 0.6, [0, 2.2, 0], { seg: 10, thick: 0.02, tint: '#9cc08c' });
  const door = new THREE.PlaneGeometry(0.8, 1.2);
  door.translate(0, 0.6, 0);
  m.add('dark', door, { at: [0, 0.1, 1.25], rot: [-0.5, 0, 0] });
}

function elfStones(m) {
  // A moon-pool ringed by slim white stones.
  m.cyl('stone', 1.4, 1.5, 0.3, [0, 0, 0], { seg: 16, tint: ELF.stone });
  m.cyl('water', 1.15, 1.15, 0.05, [0, 0.28, 0], { seg: 16 });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    const [x, z] = around(0, 0, 2.6, a);
    m.cyl('stone', 0.06, 0.28, 3.2 + (k % 2) * 0.6, [x, 0, z], { seg: 5, tint: '#f4f0e8', rot: [-Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12] });
  }
}

function elfWell(m) {
  // A spring in a carved basin, under an arch of gold and leaves.
  m.cyl('stone', 0.75, 0.85, 0.55, [0, 0, 0], { seg: 14, open: true, tint: ELF.stone });
  m.cyl('water', 0.68, 0.68, 0.04, [0, 0.45, 0], { seg: 14 });
  const arch = new THREE.TorusGeometry(0.85, 0.06, 6, 16, Math.PI);
  m.add('gold', arch, { at: [0, 0.5, 0] });
  for (const x of [-0.6, 0, 0.6]) m.add('leaf', new THREE.IcosahedronGeometry(0.22, 0), { at: [x, 0.5 + Math.sqrt(Math.max(0, 0.72 - x * x)) + 0.05, 0], tint: '#a8cc90' });
}

function elfSmithy(m) {
  elfPavilion(m, 0, 0, 2.6, 2.6, 2.6);
  m.box('rubble', 1.3, 0.85, 1.0, [0.6, 0.25, -0.8], { tint: '#e0d8cc' });
  m.box('ember', 0.9, 0.1, 0.6, [0.6, 1.1, -0.8]);
  m.box('iron', 0.5, 0.22, 0.2, [-0.6, 0.95, 0.5]);
  m.cyl('bark', 0.22, 0.26, 0.7, [-0.6, 0.25, 0.5], { seg: 8, tint: ELF.bark });
}

function elfStore(big) {
  return (m) => {
    const r = big ? 2.4 : 1.55;
    for (let k = 0; k < 6; k++) {
      const [x, z] = around(0, 0, r * 0.75, (k / 6) * TAU);
      m.cyl('bark', 0.1, 0.13, 1.1, [x, 0, z], { seg: 6, tint: ELF.bark });
    }
    m.cyl('planks', r + 0.2, r + 0.2, 0.15, [0, 1.0, 0], { seg: 14, tint: ELF.wood });
    elfPod(m, { r, h: big ? 2.2 : 1.6, roof: big ? 3.4 : 2.6, y: 0.9, base: false, windows: 0, tint: ELF.roof2 });
  };
}

function elfMarket(m) {
  elfPavilion(m, -2.4, -0.6, 1.4, 2.3, 2);
  elfPavilion(m, 2.4, -0.6, 1.4, 2.3, 2);
  elfPavilion(m, 0, 1.9, 1.4, 2.3, 2);
  for (const [x, z, c] of [[-2.4, -0.6, '#d8e8f0'], [2.4, -0.6, '#f0e0c0'], [0, 1.9, '#e0f0d0']]) m.box('cloth', 1.6, 0.8, 0.7, [x, 0.25, z], { tint: c });
}

function elfHall(scale) {
  return (m) => {
    const s = scale;
    elfPod(m, { r: 3.6 * s, h: 3.2 * s, roof: 6 * s, windows: 4 });
    elfPod(m, { r: 1.9 * s, h: 2.4 * s, roof: 3.8 * s, x: -4.2 * s, z: -1.2 * s, door: 0.8, windows: 1 });
    elfPod(m, { r: 1.9 * s, h: 2.4 * s, roof: 3.8 * s, x: 4.2 * s, z: -1.2 * s, door: -0.8, windows: 1 });
    // A porch of slender columns.
    for (const x of [-1.4, 1.4]) m.cyl('lime', 0.14, 0.18, 2.8 * s, [x * s, 0.25, 4.6 * s], { seg: 8 });
    const arch = new THREE.TorusGeometry(1.4 * s, 0.1, 6, 16, Math.PI);
    m.add('gold', arch, { at: [0, 0.25 + 2.8 * s, 4.6 * s] });
  };
}

function elfTemple(m) {
  m.cyl('stone', 7.2, 7.6, 0.6, [0, -0.1, 0], { seg: 28, tint: ELF.stone });
  elfColonnade(m, 0, 0, 6.3, 12, 6.5, 0.5);
  elfTower(m, 0, 0, 2.4, 9.5, 9, { tint: ELF.roof });
  for (let k = 0; k < 4; k++) {
    const [x, z] = around(0, 0, 4.0, (k / 4) * TAU + TAU / 8);
    m.cyl('water', 1.0, 1.0, 0.05, [x, 0.52, z], { seg: 12 });
    m.cyl('stone', 1.1, 1.1, 0.25, [x, 0.5, z], { seg: 12, open: true, tint: ELF.stone });
  }
  m.box('stone', 2.6, 0.3, 1.2, [0, 0, 7.8], { tint: ELF.stone });
}

function elfChapel(m) {
  elfPod(m, { r: 2.7, h: 3.2, roof: 7.5, windows: 4 });
  elfColonnade(m, 0, 0, 4.4, 8, 3.0, 0.2);
}

function elfTavern(m) {
  elfPod(m, { r: 2.6, h: 2.6, roof: 4.6, windows: 3 });
  elfPod(m, { r: 1.5, h: 2.0, roof: 3.0, x: 2.9, z: -1.2, door: 0.9, windows: 1, tint: ELF.roof2 });
  for (const x of [-1.6, 1.6]) {
    m.cyl('gold', 0.04, 0.05, 2.2, [x, 0, 3.4], { seg: 5 });
    m.box('ember', 0.2, 0.28, 0.2, [x, 2.2, 3.4]);
  }
}

function elfBakery(m) {
  elfPod(m, { r: 2.1, h: 2.4, roof: 3.8, windows: 2 });
  m.add('rubble', new THREE.SphereGeometry(1.0, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [-2.4, 0, -0.6], tint: '#e8dcc8' });
  m.box('ember', 0.4, 0.4, 0.05, [-2.4, 0.15, 0.38]);
}

function elfLonghouse(m) {
  elfPod(m, { r: 2.0, h: 2.4, roof: 4.0, z: 1.4, windows: 2 });
  elfPod(m, { r: 1.7, h: 2.2, roof: 3.6, z: -2.1, door: Math.PI / 2, windows: 1, tint: ELF.roof2 });
  m.box('lime', 1.6, 2.0, 1.6, [0, 0.2, -0.4]);
  m.gable('slate', 1.6, 1.8, 0.8, [0, 2.2, -0.4], { tint: ELF.roof, over: 0.2, thick: 0.1 });
}

function elfFarm(m) {
  elfPod(m, { r: 2.1, h: 2.4, roof: 4.0, windows: 2 });
  // A herb garden and a pergola of vines.
  for (let k = 0; k < 6; k++) m.add('leaf', new THREE.IcosahedronGeometry(0.35, 0), { at: [-2.8 + (k % 3) * 0.7, 0.2, 1.4 + Math.floor(k / 3) * 0.8], tint: k % 2 ? '#a8cc90' : '#d8c070' });
  for (const z of [-1.6, 0.4]) m.cyl('bark', 0.06, 0.07, 2.0, [3.0, 0, z], { seg: 5, tint: ELF.bark });
  m.box('leaf', 0.6, 0.2, 2.4, [3.0, 2.0, -0.6], { tint: '#9cc08c' });
}

function elfKeep(m) {
  elfTower(m, 0, -1.2, 2.0, 12, 7.5);
  elfTower(m, -3.4, 1.4, 1.5, 8, 5.5, { tint: ELF.roof2 });
  elfTower(m, 3.4, 1.4, 1.5, 7, 5, { tint: ELF.roof2 });
  elfPod(m, { r: 2.4, h: 2.8, roof: 4.4, z: 2.2, windows: 2 });
}

function elfCastle(level) {
  return (m) => {
    const rand = seeded(level * 13);
    const half = (2.6 + level * 0.9) * 2.9 * 0.8;
    // A palace of white towers among the trees: no walls.
    elfTower(m, 0, -half * 0.2, 2.6 + level * 0.25, 13 + level * 2, 8 + level);
    const n = 3 + level;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + Math.PI / n;
      const [x, z] = around(0, -half * 0.1, half * 0.72, a);
      elfTower(m, x, z, 1.2 + (k % 2) * 0.3, 6 + level + (k % 3), 4.5 + level * 0.4, { tint: k % 2 ? ELF.roof : ELF.roof2 });
    }
    elfPod(m, { r: 3.2 + level * 0.3, h: 3, roof: 5.5, z: half * 0.25, windows: 3 });
    if (level >= 2) elfPod(m, { r: 2.4, h: 2.6, roof: 4.2, x: -half * 0.42, z: -half * 0.35, door: 0.6, windows: 2 });
    if (level >= 3) elfPod(m, { r: 2.4, h: 2.6, roof: 4.2, x: half * 0.42, z: -half * 0.35, door: -0.6, windows: 2 });
    if (level >= 4) elfColonnade(m, 0, -half * 0.2, 4.6 + level * 0.25, 10, 4, 0);
    // A gate of two columns and an arch, and trees within.
    for (const x of [-2, 2]) m.cyl('lime', 0.25, 0.3, 4.5, [x, 0, half * 0.95], { seg: 10 });
    m.add('gold', new THREE.TorusGeometry(2, 0.15, 6, 18, Math.PI), { at: [0, 4.5, half * 0.95] });
    for (let k = 0; k < 3 + level; k++) {
      const [x, z] = around(0, 0, half * (0.45 + rand() * 0.35), rand() * TAU);
      if (Math.abs(x) < 3 && z > 0) continue;
      elfTree(m, x, z, 5 + rand() * 2, 2, rand);
    }
  };
}

// ================================================================ dwarves

const DW = { wall: '#cfc5b6', base: '#9a9088', trim: '#8a8076', door: '#6a4a30' };

/** A low hipped roof of slate over a w by d block. */
function dwRoof(m, w, d, rise, y, x = 0, z = 0, tint = null) {
  const r = (Math.max(w, d) / 2 + 0.45) * Math.SQRT2;
  m.cone('slate', r, rise, [x, y, z], { seg: 4, thick: 0.25, rot: [0, Math.PI / 4, 0], scale: w >= d ? [1, 1, (d + 0.9) / (w + 0.9)] : [(w + 0.9) / (d + 0.9), 1, 1], tint });
}

/** A heavy door set deep in a stone frame, facing +z at z. */
function dwDoor(m, x, z, w = 1.2, h = 1.9, y = 0.45) {
  m.box('stone', 0.4, h + 0.2, 0.5, [x - w / 2 - 0.2, y, z], { tint: DW.trim });
  m.box('stone', 0.4, h + 0.2, 0.5, [x + w / 2 + 0.2, y, z], { tint: DW.trim });
  m.box('stone', w + 1.2, 0.55, 0.6, [x, y + h + 0.1, z], { tint: DW.trim });
  m.box('planks', w, h, 0.08, [x, y, z], { tint: DW.door });
  for (const k of [0.3, 0.75]) m.box('iron', w + 0.02, 0.1, 0.1, [x, y + h * k, z + 0.04]);
}

/** A dressed-stone house: plinth, walls with heavy corners, a low slate roof and a stone chimney. */
function dwHouse(m, { w = 4.4, d = 4.4, h = 2.6, storeys = 1, x = 0, z = 0, chimney = true, door = true, roof = 1.3 } = {}) {
  m.box('stone', w + 0.5, 0.5, d + 0.5, [x, 0, z], { tint: DW.base });
  let y = 0.5;
  let cw = w;
  let cd = d;
  for (let s = 0; s < storeys; s++) {
    m.box('stone', cw, h, cd, [x, y, z], { tint: DW.wall });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.box('stone', 0.55, h + 0.1, 0.55, [x + (sx * cw) / 2, y, z + (sz * cd) / 2], { tint: DW.trim });
    m.box('stone', cw + 0.3, 0.3, cd + 0.3, [x, y + h, z], { tint: DW.trim });
    // Small deep windows with stone sills.
    for (const sx of [-1, 1]) {
      m.box('dark', 0.5, 0.6, 0.05, [x + sx * cw * 0.28, y + h * 0.5, z + cd / 2 + 0.01]);
      m.box('stone', 0.75, 0.12, 0.25, [x + sx * cw * 0.28, y + h * 0.5 - 0.12, z + cd / 2 + 0.1], { tint: DW.trim });
    }
    y += h + 0.3;
    if (s < storeys - 1) {
      cw -= 0.6;
      cd -= 0.6;
    }
  }
  dwRoof(m, cw, cd, roof, y, x, z);
  if (door) dwDoor(m, x, z + d / 2 + 0.05);
  if (chimney) {
    m.box('stone', 0.9, y + roof * 0.6 + 0.8, 0.9, [x + cw / 2 - 0.7, 0.5, z - cd / 2 + 0.7], { tint: DW.trim });
    m.box('iron', 1.1, 0.12, 1.1, [x + cw / 2 - 0.7, 0.5 + y + roof * 0.6 + 0.8, z - cd / 2 + 0.7]);
  }
  return y;
}

/** A brazier: a gold bowl on a stone post, with fire in it. */
function dwBrazier(m, x, z, h = 1.4) {
  m.box('stone', 0.4, h, 0.4, [x, 0, z], { tint: DW.trim });
  m.cyl('gold', 0.45, 0.25, 0.3, [x, h, z], { seg: 10 });
  m.cyl('ember', 0.35, 0.35, 0.08, [x, h + 0.24, z], { seg: 10 });
}

/** Tiers of stone, each narrower, with a stair up the front. */
function dwZiggurat(m, tiers, { stair = true, z = 0, brazier = true } = {}) {
  let y = 0;
  for (const [w, h] of tiers) {
    m.box('stone', w, h, w, [0, y, z], { tint: DW.wall });
    m.box('stone', w + 0.3, 0.3, w + 0.3, [0, y + h - 0.3, z], { tint: DW.trim });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.box('stone', 0.7, h + 0.2, 0.7, [(sx * w) / 2, y, z + (sz * w) / 2], { tint: DW.trim });
    y += h;
  }
  if (stair) {
    // From the top tier's front down and out past the bottom one.
    const wt = tiers.at(-1)[0];
    const run = (tiers[0][0] - wt) / 2 + y * 0.45;
    const steps = 14;
    const D = run / steps;
    for (let k = 0; k < steps; k++) m.box('stone', 2.2, y * (1 - k / steps), D, [0, 0, z + wt / 2 + (k + 0.5) * D], { tint: DW.base });
  }
  if (brazier) {
    m.cyl('gold', 1.2, 0.7, 0.6, [0, y, z], { seg: 12 });
    m.cyl('ember', 1.0, 1.0, 0.1, [0, y + 0.5, z], { seg: 12 });
  }
  return y;
}

/** A thick square tower with a flat, crenellated top. */
function dwTower(m, x, z, s, h, { base = -2 } = {}) {
  m.box('stone', s, h - base, s, [x, base, z], { tint: DW.wall });
  m.box('stone', s + 0.6, 0.5, s + 0.6, [x, h, z], { tint: DW.trim });
  for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(ry);
    const n = Math.sin(ry);
    m.crenels('stone', s, 0.55, [x + n * (s / 2 + 0.03), h + 0.5, z + c * (s / 2 + 0.03)], { ry, w: 0.9, gap: 0.55, h: 0.9 });
    m.box('dark', 0.25, 1.1, 0.1, [x + n * (s / 2 + 0.01), h * 0.55, z + c * (s / 2 + 0.01)], { rot: [0, ry, 0] });
  }
}

function dwHut(m) {
  // Half sunk in the hillside: low stone walls and a roof of turf.
  m.box('stone', 4.2, 1.7, 3.8, [0, 0, 0], { tint: DW.wall });
  m.cone('leaf', 3.2, 1.3, [0, 1.7, 0], { seg: 4, thick: 0.3, rot: [0, Math.PI / 4, 0], tint: '#8a9a5a' });
  dwDoor(m, 0, 1.95, 1.0, 1.4, 0);
  m.box('stone', 0.7, 3.2, 0.7, [1.4, 0, -1.2], { tint: DW.trim });
}

function dwHall(scale) {
  return (m) => {
    const s = scale;
    const w = 9 * s;
    const d = 8 * s;
    m.box('stone', w + 0.8, 0.6, d + 0.8, [0, 0, 0], { tint: DW.base });
    m.box('stone', w, 4.2 * s, d, [0, 0.6, 0], { tint: DW.wall });
    m.box('stone', w + 0.4, 0.4, d + 0.4, [0, 0.6 + 4.2 * s, 0], { tint: DW.trim });
    m.box('stone', w * 0.6, 1.6 * s, d * 0.6, [0, 1 + 4.2 * s, 0], { tint: DW.wall });
    dwRoof(m, w * 0.6, d * 0.6, 1.2, 1 + 5.8 * s);
    // Pilasters and a great door under glowing runes.
    for (let k = -2; k <= 2; k++) m.box('stone', 0.6, 4.4 * s, 0.4, [k * w * 0.22, 0.6, d / 2 + 0.1], { tint: DW.trim });
    dwDoor(m, 0, d / 2 + 0.25, 2.2 * s, 3.0 * s, 0.6);
    m.box('gold', 3.2 * s, 0.18, 0.1, [0, 0.6 + 3.7 * s, d / 2 + 0.42]);
    for (let k = -2; k <= 2; k++) m.box('ember', 0.12, 0.45, 0.05, [k * 0.5 * s, 0.6 + 3.95 * s, d / 2 + 0.42]);
    dwBrazier(m, -2.4 * s, d / 2 + 1.4);
    dwBrazier(m, 2.4 * s, d / 2 + 1.4);
    m.box('stone', 3.4 * s, 0.3, 1.2, [0, 0.3, d / 2 + 0.9], { tint: DW.base });
  };
}

function dwForge(m) {
  const w = 4.6;
  const d = 4.2;
  const h = 2.8;
  m.box('stone', w + 0.4, 0.4, d + 0.4, [0, 0, 0], { tint: DW.base });
  m.box('stone', w, h, 0.5, [0, 0.4, -d / 2 + 0.25], { tint: DW.wall });
  m.box('stone', 0.5, h, d, [-w / 2 + 0.25, 0.4, 0], { tint: DW.wall });
  m.box('stone', 0.5, h, d, [w / 2 - 0.25, 0.4, 0], { tint: DW.wall });
  m.box('stone', w + 0.6, 0.45, d + 0.6, [0, 0.4 + h, 0], { tint: DW.trim });
  for (const x of [-1.2, 1.2]) {
    m.box('stone', 1.1, h + 3.8, 1.1, [x, 0.4, -d / 2 + 0.6], { tint: DW.trim });
    m.box('iron', 1.3, 0.14, 1.3, [x, 4.6 + h, -d / 2 + 0.6]);
  }
  m.box('stone', 3.2, 1.0, 1.2, [0, 0.4, -d / 2 + 1.2], { tint: DW.base });
  m.box('ember', 2.8, 0.12, 0.9, [0, 1.4, -d / 2 + 1.2]);
  m.box('iron', 0.7, 0.3, 0.28, [0, 1.15, 0.9]);
  m.box('stone', 0.5, 0.75, 0.4, [0, 0.4, 0.9], { tint: DW.trim });
  for (let k = 0; k < 3; k++) m.cyl('planks', 0.3, 0.3, 0.7, [w / 2 + 0.5, 0, -1 + k * 0.7], { seg: 10, tint: '#8a6a4a' });
}

function dwStore(big) {
  return (m) => {
    const w = big ? 5.2 : 3.2;
    const d = big ? 7 : 2.8;
    dwHouse(m, { w, d, h: big ? 2.6 : 1.8, chimney: false, door: false, roof: big ? 1.4 : 0.9 });
    dwDoor(m, 0, d / 2 + 0.05, big ? 2 : 1.1, big ? 2.1 : 1.4);
    for (let k = 0; k < 3; k++) m.cyl('planks', 0.3, 0.3, 0.7, [w / 2 + 0.55, 0, -0.7 + k * 0.7], { seg: 10, tint: '#8a6a4a' });
  };
}

function dwBakery(m) {
  dwHouse(m, { w: 4.2, d: 4.2, h: 2.4 });
  m.add('stone', new THREE.SphereGeometry(1.2, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [-2.8, 0.2, -0.4], tint: DW.trim });
  m.box('ember', 0.5, 0.45, 0.05, [-2.8, 0.3, 0.8]);
}

function dwTavern(m) {
  dwHouse(m, { w: 5.6, d: 6, h: 2.5, storeys: 2 });
  m.box('iron', 0.08, 0.08, 1.2, [2.2, 3.2, 3.5]);
  m.box('planks', 0.08, 0.7, 0.9, [2.2, 2.45, 3.9], { tint: '#a07040' });
  for (let k = 0; k < 4; k++) m.cyl('planks', 0.35, 0.35, 0.8, [-3.4, 0, -1.8 + k * 0.8], { seg: 10, rot: k % 2 ? [Math.PI / 2, 0, 0] : [0, 0, 0], tint: '#8a6a4a' });
}

function dwMarket(m) {
  for (const [x, z, c] of [[-2.6, -0.8, '#8a3a2a'], [2.6, -0.8, '#2a4a6a'], [0, 2, '#6a5a2a']]) {
    m.box('stone', 2.2, 1.0, 1.0, [x, 0, z], { tint: DW.wall });
    for (const sx of [-1, 1]) m.box('stone', 0.25, 2.4, 0.25, [x + sx * 1.0, 0, z - 0.6], { tint: DW.trim });
    m.box('cloth', 2.4, 0.06, 1.6, [x, 2.3, z - 0.2], { rot: [0.2, 0, 0], tint: c });
  }
}

function dwStones(m) {
  // Rune pillars round a carved stone, the runes lit from within.
  m.box('stone', 1.6, 0.9, 1.6, [0, 0, 0], { tint: DW.trim });
  m.box('gold', 0.8, 0.1, 0.8, [0, 0.9, 0]);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU;
    const [x, z] = around(0, 0, 2.6, a);
    m.box('rock', 0.7, 2.6, 0.7, [x, 0, z], { rot: [0, a, 0] });
    m.box('ember', 0.12, 0.9, 0.05, [x + Math.sin(a) * -0.36, 1.2, z + Math.cos(a) * -0.36], { rot: [0, a, 0] });
  }
}

function dwWell(m) {
  m.box('stone', 1.5, 0.8, 1.5, [0, 0, 0], { tint: DW.wall });
  m.box('dark', 1.0, 0.05, 1.0, [0, 0.6, 0]);
  for (const x of [-0.65, 0.65]) m.box('iron', 0.12, 1.8, 0.12, [x, 0.8, 0]);
  m.cyl('iron', 0.06, 0.06, 1.4, [-0.7, 2.4, 0], { seg: 6, rot: [0, 0, -Math.PI / 2] });
  m.box('stone', 1.8, 0.2, 0.4, [0, 2.6, 0], { tint: DW.trim });
}

function dwKeep(m) {
  const s = 8.4;
  const h = 11;
  dwTower(m, 0, 0, s, h, { base: 0 });
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) dwTower(m, (x * s) / 2, (z * s) / 2, 2.4, h + 2.5, { base: 0 });
  dwDoor(m, 0, s / 2 + 0.05, 1.8, 2.6, 0);
  m.box('stone', 3, 0.4, 1.6, [0, 0, s / 2 + 1], { tint: DW.base });
  m.cyl('bark', 0.07, 0.07, 4, [0, h + 0.5, 0], { seg: 6 });
  m.box('cloth', 1.4, 0.9, 0.03, [0.75, h + 3.4, 0], { tint: '#2a4a6a' });
}

function dwCastle(level) {
  return (m) => {
    const half = (2.6 + level * 0.9) * 2.9 * 0.8;
    const wallH = 5.5 + level * 0.9;
    const t = 2.2 + level * 0.15;
    const ts = 3.4 + level * 0.3;
    for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(ry);
      const n = Math.sin(ry);
      const pieces = ry === 0 ? [[-half / 2 - 1.8, half - 3.6], [half / 2 + 1.8, half - 3.6]] : [[0, half * 2]];
      for (const [off, len] of pieces) {
        const at = [n * half + c * off, -2, c * half - n * off];
        m.box('stone', len, wallH + 2, t, at, { rot: [0, ry, 0], tint: DW.wall });
        m.crenels('stone', len, 0.55, [at[0] + n * (t / 2 - 0.25), wallH, at[2] + c * (t / 2 - 0.25)], { ry, w: 0.9, gap: 0.55, h: 0.9 });
      }
    }
    const towers = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    if (level >= 3) towers.push([0, -1], [-1, 0], [1, 0]);
    for (const [x, z] of towers) dwTower(m, x * half, z * half, ts, wallH + 3 + level * 0.4);
    for (const x of [-2.7, 2.7]) dwTower(m, x, half + 0.6, 3, wallH + 2.5);
    m.box('stone', 3.6, 3.4, t + 1.6, [0, wallH - 2.4, half + 0.3], { tint: DW.wall });
    m.box('dark', 2.4, wallH - 2.4, t + 1.7, [0, 0, half + 0.3]);
    // The hold: a stepped mountain of a keep.
    const k0 = 8 + level * 1.1;
    dwZiggurat(m, [[k0, 4 + level * 0.6], [k0 * 0.72, 3.5 + level * 0.5], [k0 * 0.46, 3 + level * 0.4]], { stair: false, z: -half * 0.3 });
    dwDoor(m, 0, -half * 0.3 + k0 / 2 + 0.05, 2, 2.8, 0);
    if (level >= 2) dwHouse(m, { w: 5, d: 6 + level, h: 3, x: half * 0.55, z: -half * 0.1, chimney: true, door: true });
    if (level >= 4) dwForge(m);
    if (level >= 5) dwTower(m, -half * 0.5, -half * 0.45, 4.2, wallH + 12);
  };
}

function dwWallRun(m) {
  const len = 2.95;
  m.box('stone', len, 7.2, 2.2, [0, -2, 0], { tint: DW.wall });
  m.box('stone', len, 0.3, 2.5, [0, 1.6, 0], { tint: DW.trim });
  m.crenels('stone', len, 0.6, [0, 5.2, 0.8], { w: 0.95, gap: 0.5, h: 0.9 });
  m.box('stone', len, 0.6, 0.4, [0, 5.2, -0.9], { tint: DW.trim });
}

function dwWallTower(m) {
  dwTower(m, 0, 0, 4.6, 8.6);
}

function dwGatehouse(m) {
  for (const x of [-3.3, 3.3]) dwTower(m, x, 0, 3.6, 9.2);
  m.box('stone', 3.2, 3.8, 3.4, [0, 4.4, 0], { tint: DW.wall });
  m.crenels('stone', 3.2, 0.55, [0, 8.2, 1.45], { w: 0.9, gap: 0.5, h: 0.9 });
  m.box('dark', 3.0, 4.4, 3.5, [0, 0, 0]);
  m.box('gold', 3.4, 0.2, 0.1, [0, 4.5, 1.76]);
  m.box('iron', 2.9, 1.2, 0.12, [0, 3.2, 1.6]);
}

// ================================================================ orcs

const ORC = { hide: '#a08060', hide2: '#6e5440', wood: '#806650', red: '#8a2420' };

/** A horn or tusk: a curved bone cone from a base, leaning outward by lean toward angle a. */
function tusk(m, x, y, z, len, a, lean = 0.5, r = 0.12) {
  m.cyl('bone', 0.01, r, len * 0.55, [x, y, z], { seg: 6, rot: [Math.cos(a) * lean, 0, -Math.sin(a) * lean] });
  const tipY = y + Math.cos(lean) * len * 0.5;
  const off = Math.sin(lean) * len * 0.5;
  m.cyl('bone', 0.005, r * 0.55, len * 0.5, [x + Math.sin(a) * off, tipY - 0.05, z + Math.cos(a) * off], { seg: 5, rot: [Math.cos(a) * lean * 0.2, 0, -Math.sin(a) * lean * 0.2] });
}

/** A horned skull. */
function skull(m, x, y, z, s = 1, ry = 0) {
  m.add('bone', new THREE.SphereGeometry(0.28 * s, 8, 6), { at: [x, y, z], scale: [1, 0.85, 1.1] });
  m.add('dark', new THREE.CircleGeometry(0.07 * s, 6), { at: [x - Math.cos(ry) * 0.1 * s + Math.sin(ry) * 0.27 * s, y + 0.03 * s, z + Math.sin(ry) * 0.1 * s + Math.cos(ry) * 0.27 * s], rot: [0, ry, 0] });
  m.add('dark', new THREE.CircleGeometry(0.07 * s, 6), { at: [x + Math.cos(ry) * 0.1 * s + Math.sin(ry) * 0.27 * s, y + 0.03 * s, z - Math.sin(ry) * 0.1 * s + Math.cos(ry) * 0.27 * s], rot: [0, ry, 0] });
  for (const side of [-1, 1]) {
    const hx = x + Math.cos(ry) * side * 0.22 * s;
    const hz = z - Math.sin(ry) * side * 0.22 * s;
    m.cyl('bone', 0.01, 0.07 * s, 0.6 * s, [hx, y + 0.1 * s, hz], { seg: 5, rot: [0, 0, -side * 1.0] });
  }
}

/** A round hide tent on a lattice: walls, a domed roof, poles through the top, tusks at the door. */
function yurt(m, { r = 2.6, h = 1.7, dome = 1.8, x = 0, z = 0, door = true, tint = ORC.hide } = {}) {
  m.cyl('hide', r, r * 1.04, h, [x, 0, z], { seg: 12, open: true, tint });
  for (const y of [0.35, h - 0.25]) m.cyl('dark', r + 0.03, r + 0.03, 0.1, [x, y, z], { seg: 12, open: true });
  const prof = [];
  for (let k = 0; k <= 6; k++) {
    const t = k / 6;
    prof.push([Math.max(0.15, (r + 0.25) * Math.pow(Math.cos((t * Math.PI) / 2), 0.7)), dome * Math.sin((t * Math.PI) / 2)]);
  }
  m.lathe('hide', prof, [x, h - 0.05, z], { seg: 12, tint: ORC.hide2 });
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.4;
    m.cyl('bark', 0.05, 0.06, 1.6, [x + Math.sin(a) * 0.1, h + dome - 0.6, z + Math.cos(a) * 0.1], { seg: 5, rot: [Math.cos(a) * 0.35, 0, -Math.sin(a) * 0.35], tint: ORC.wood });
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU + 0.2;
    const [sx, sz] = around(x, z, r + 0.15, a);
    if (Math.cos(a) > 0.9) continue;
    m.box('rubble', 0.3, 0.2, 0.28, [sx, 0, sz], { rot: [0, a, 0] });
  }
  if (door) {
    m.box('dark', 1.0, 1.4, 0.08, [x, 0, z + r + 0.02]);
    m.box('hide', 1.1, 0.9, 0.05, [x + 0.7, 0.6, z + r + 0.15], { rot: [0, 0.6, 0.2], tint: ORC.hide2 });
    tusk(m, x - 0.75, 0, z + r + 0.25, 1.9, -Math.PI / 2, 0.35, 0.13);
    tusk(m, x + 0.75, 0, z + r + 0.25, 1.9, Math.PI / 2, 0.35, 0.13);
    skull(m, x, 1.65, z + r + 0.15, 1);
  }
}

/** A carved, painted pole topped with horns. */
function totem(m, x, z, h, rand) {
  let y = 0;
  const seg = h / 3;
  for (let k = 0; k < 3; k++) {
    m.box('bark', 0.55 - k * 0.05, seg, 0.55 - k * 0.05, [x, y, z], { rot: [0, rand() * 0.4, 0], tint: k === 1 ? '#a08060' : ORC.wood });
    m.box('cloth', 0.6 - k * 0.05, 0.12, 0.6 - k * 0.05, [x, y + seg * 0.55, z], { tint: ORC.red });
    m.box('planks', 0.9, 0.12, 0.25, [x, y + seg * 0.8, z + 0.25], { tint: ORC.wood });
    y += seg;
  }
  skull(m, x, y + 0.2, z, 1.3);
}

/** A war fire in a ring of stones. */
function warFire(m, x, z, r = 1) {
  for (let k = 0; k < 9; k++) {
    const [sx, sz] = around(x, z, r, (k / 9) * TAU);
    m.box('rubble', 0.4 * r, 0.3 * r, 0.35 * r, [sx, 0, sz], { rot: [0, k, 0] });
  }
  m.cyl('ember', r * 0.75, r * 0.8, 0.15, [x, 0, z], { seg: 10 });
  for (let k = 0; k < 4; k++) m.cyl('bark', 0.08 * r, 0.1 * r, 1.4 * r, [x, 0.1, z], { seg: 5, rot: [0.9, (k / 4) * TAU, 0], tint: '#3a2a20' });
}

/** A long hall of hide over ribs of bone, door at the front end. */
function orcHall(m, { r = 3.2, len = 9, x = 0, z = 0 } = {}) {
  const body = new THREE.CylinderGeometry(r, r, len, 12, 1, true, Math.PI / 2, Math.PI);
  m.add('hide', body, { at: [x, 0, z], rot: [Math.PI / 2, 0, 0], uv: 'box', tint: ORC.hide });
  for (let k = 0; k <= 5; k++) {
    const rib = new THREE.TorusGeometry(r + 0.1, 0.09, 5, 12, Math.PI);
    m.add('bone', rib, { at: [x, 0, z - len / 2 + (k / 5) * len] });
  }
  for (const sz of [-1, 1]) m.add('hide', new THREE.CircleGeometry(r, 12, 0, Math.PI), { at: [x, 0, z + (sz * len) / 2], tint: ORC.hide2 });
  m.box('dark', 1.4, 2.0, 0.06, [x, 0, z + len / 2 + 0.02]);
  skull(m, x, r + 0.35, z + len / 2 + 0.1, 1.8);
  m.cyl('bark', 0.1, 0.12, len + 1.2, [x, r + 0.05, z - len / 2 - 0.6], { seg: 6, rot: [Math.PI / 2, 0, 0], tint: ORC.wood });
}

/** Sharpened stakes leaning out, toward +z. */
function stakes(m, len, rand, { h = 3.2, lean = 0.12, skulls = 0.2 } = {}) {
  const n = 9;
  for (let k = 0; k < n; k++) {
    const x = -len / 2 + (k + 0.5) * (len / n);
    const hh = h + rand() * 0.9;
    const rad = 0.13 + rand() * 0.05;
    const l = lean + (rand() - 0.5) * 0.12;
    m.cyl('bark', rad, rad * 1.1, hh + 1.5, [x, -1.5, 0], { seg: 5, rot: [l, rand() * 3, (rand() - 0.5) * 0.1], tint: ORC.wood });
    m.cyl('bark', 0.01, rad, 0.55, [x, hh, Math.sin(l) * (hh + 1.5) * 0.98], { seg: 5, rot: [l, 0, 0], tint: '#b09878' });
    if (rand() < skulls) skull(m, x, hh + 0.4, Math.sin(l) * (hh + 1.5) + 0.05, 0.9);
  }
  m.box('bark', len, 0.16, 0.14, [0, 2.0, -0.25], { tint: '#5a4636' });
  // Cross-spikes at the foot, pointing out.
  for (let k = 0; k < 3; k++) m.cyl('bark', 0.02, 0.1, 1.6, [-len / 3 + k * (len / 3), 0.4, 0.8], { seg: 5, rot: [1.1, 0, 0], tint: '#b09878' });
}

function orcPalisadeRun(m) {
  stakes(m, 2.9, seeded(7));
}

function orcPalisadeGate(m) {
  for (const x of [-2.6, 2.6]) {
    m.cyl('bark', 0.42, 0.5, 7.5, [x, -1.5, 0], { seg: 8, tint: ORC.wood });
    m.cyl('bark', 0.01, 0.42, 0.9, [x, 6, 0], { seg: 8, tint: '#b09878' });
    tusk(m, x + Math.sign(x) * 0.2, 2.6, 0.4, 2.4, Math.sign(x) * Math.PI / 2, 0.6, 0.18);
  }
  m.cyl('bark', 0.3, 0.3, 6.4, [-3.2, 4.4, 0.2], { seg: 7, rot: [0, 0, -Math.PI / 2], tint: '#5a4636' });
  skull(m, 0, 5.0, 0.55, 2.4);
  m.box('cloth', 0.9, 2.0, 0.04, [-1.6, 2.4, 0.42], { tint: ORC.red });
  m.box('cloth', 0.9, 2.0, 0.04, [1.6, 2.4, 0.42], { tint: ORC.red });
}

function orcTent(m) {
  m.cone('hide', 1.6, 2.3, [0, 0, 0], { seg: 7, thick: 0.05, tint: ORC.hide2 });
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + 0.3;
    m.cyl('bark', 0.03, 0.05, 3.0, [Math.sin(a) * 1.5, 0, Math.cos(a) * 1.5], { seg: 5, rot: [-Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5], tint: ORC.wood });
  }
  const door = new THREE.PlaneGeometry(0.8, 1.2);
  door.translate(0, 0.6, 0);
  m.add('dark', door, { at: [0, 0.02, 1.25], rot: [-0.6, 0, 0] });
  skull(m, 0, 1.5, 0.85, 0.7);
}

function orcStones(m) {
  const rand = seeded(3);
  warFire(m, 0, 0, 1.1);
  for (let k = 0; k < 5; k++) {
    const [x, z] = around(0, 0, 2.8, (k / 5) * TAU + 0.3);
    totem(m, x, z, 3.2 + rand() * 0.8, rand);
  }
}

function orcTemple(m) {
  const rand = seeded(11);
  warFire(m, 0, 2.5, 2.0);
  m.cone('rubble', 3.6, 3.2, [0, 0, -3.5], { seg: 9, thick: 0, tint: '#a09080' });
  skull(m, 0, 3.4, -3.3, 4);
  for (const side of [-1, 1]) tusk(m, side * 3.4, 0, -1.5, 7, side * Math.PI / 2 + Math.PI, 0.45, 0.45);
  for (let k = 0; k < 9; k++) {
    const [x, z] = around(0, 0, 7.0, (k / 9) * TAU + 0.2);
    totem(m, x, z, 4 + rand() * 1.6, rand);
  }
}

function orcSmithy(m) {
  m.box('rubble', 1.8, 1.0, 1.4, [0.8, 0, -1.0], { tint: '#908070' });
  m.box('ember', 1.4, 0.12, 1.0, [0.8, 1.0, -1.0]);
  m.cone('rubble', 0.7, 2.2, [0.8, 1.0, -1.4], { seg: 6, thick: 0, tint: '#806e60' });
  for (const [x, z] of [[-2, -2], [2, -2], [-2, 1.8], [2, 1.8]]) m.cyl('bark', 0.1, 0.12, 2.7, [x, 0, z], { seg: 6, tint: ORC.wood });
  m.box('hide', 4.8, 0.08, 4.6, [0, 2.75, -0.1], { rot: [0.12, 0, 0], tint: ORC.hide2 });
  m.box('iron', 0.6, 0.25, 0.25, [-0.8, 0.75, 0.6]);
  m.cyl('bark', 0.26, 0.3, 0.7, [-0.8, 0, 0.6], { seg: 7, tint: '#3a2a20' });
  // A rack of crude blades.
  m.box('bark', 1.6, 0.1, 0.1, [-1.6, 1.3, -1.9], { tint: ORC.wood });
  for (let k = 0; k < 4; k++) m.box('iron', 0.12, 1.2, 0.04, [-2.2 + k * 0.4, 0.2, -1.85], { rot: [0, 0, (k - 1.5) * 0.08] });
}

function orcStore(big, x = 0, z = 0) {
  return (m) => {
    const s = big ? 1.5 : 1;
    m.box('bark', 3.4 * s, 0.4, 3.0 * s, [x, 0, z], { tint: ORC.wood });
    m.add('hide', new THREE.SphereGeometry(1.6 * s, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [x, 0.4, z], scale: [1, 0.9, 0.9], tint: ORC.hide2 });
    for (const dz of [-0.6 * s, 0.6 * s]) {
      const rope = new THREE.TorusGeometry(1.45 * s, 0.05, 4, 12, Math.PI);
      m.add('dark', rope, { at: [x, 0.4, z + dz], scale: [1, 0.9, 1] });
    }
    skull(m, x, 1.9 * s, z + 0.4, 0.9);
  };
}

function orcBakery(m) {
  m.add('rubble', new THREE.SphereGeometry(1.3, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [0, 0, -0.6], tint: '#a08a74' });
  m.box('ember', 0.6, 0.5, 0.05, [0, 0.1, 0.68]);
  for (const x of [-1.6, 1.6]) {
    m.cyl('bark', 0.05, 0.06, 1.9, [x, 0, 1.6], { seg: 5, tint: ORC.wood });
  }
  m.cyl('bark', 0.04, 0.04, 3.2, [-1.6, 1.85, 1.6], { seg: 5, rot: [0, 0, -Math.PI / 2], tint: ORC.wood });
  for (let k = 0; k < 5; k++) m.box('hide', 0.18, 0.5, 0.05, [-1.2 + k * 0.6, 1.4, 1.6], { tint: '#7a3a2a' });
}

function orcTavern(m) {
  yurt(m, { r: 3.3, h: 1.9, dome: 2.2 });
  for (let k = 0; k < 3; k++) m.cyl('planks', 0.38, 0.38, 0.85, [-3.9 + k * 0.1, 0, -1 + k * 0.85], { seg: 9, tint: '#6a5040' });
  for (const x of [-2.6, 2.6]) {
    m.cyl('bark', 0.06, 0.07, 4, [x, 0, 3.6], { seg: 5, tint: ORC.wood });
    m.box('cloth', 0.8, 1.6, 0.03, [x + 0.42, 2.2, 3.6], { tint: ORC.red });
  }
}

function orcMarket(m) {
  for (const [x, z] of [[-2.5, -0.6], [2.5, -0.6], [0, 2]]) {
    for (const [dx, dz] of [[-1, -0.7], [1, -0.7], [-1, 0.7], [1, 0.7]]) m.cyl('bark', 0.06, 0.07, 2.2, [x + dx, 0, z + dz], { seg: 5, tint: ORC.wood });
    m.box('hide', 2.5, 0.06, 1.9, [x, 2.2, z], { rot: [0.15, 0, 0], tint: ORC.hide2 });
    m.box('bark', 1.8, 0.7, 0.8, [x, 0, z], { tint: ORC.wood });
    skull(m, x, 2.4, z + 0.9, 0.7);
  }
}

function orcWell(m) {
  m.cyl('rubble', 0.8, 0.85, 0.75, [0, 0, 0], { seg: 10, open: true, tint: '#a09080' });
  m.cyl('dark', 0.65, 0.65, 0.02, [0, 0.5, 0], { seg: 10 });
  for (const x of [-0.8, 0.8]) m.cyl('bark', 0.07, 0.09, 2.0, [x, 0, 0], { seg: 5, tint: ORC.wood });
  m.cyl('bone', 0.06, 0.06, 1.8, [-0.9, 1.95, 0], { seg: 6, rot: [0, 0, -Math.PI / 2] });
  skull(m, 0, 2.2, 0, 0.8);
}

function orcLookout(m) {
  // A hut on stilts, with a ladder.
  for (const [x, z] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) m.cyl('bark', 0.14, 0.18, 3.2, [x, 0, z], { seg: 6, tint: ORC.wood });
  m.box('planks', 3.6, 0.25, 3.6, [0, 3.0, 0], { tint: ORC.wood });
  m.cyl('hide', 1.6, 1.65, 1.4, [0, 3.25, 0], { seg: 10, open: true, tint: ORC.hide });
  m.cone('hide', 2.0, 1.6, [0, 4.6, 0], { seg: 10, thick: 0.08, tint: ORC.hide2 });
  m.box('dark', 0.8, 1.1, 0.06, [0, 3.25, 1.62]);
  for (const x of [-0.3, 0.3]) m.box('bark', 0.07, 3.3, 0.07, [x, 0, 2.4], { rot: [-0.3, 0, 0], tint: ORC.wood });
  for (let k = 0; k < 6; k++) m.box('bark', 0.6, 0.05, 0.05, [0, 0.3 + k * 0.5, 2.4 - (0.3 + k * 0.5) * Math.tan(0.3)], { tint: ORC.wood });
  skull(m, 0, 6.3, 0, 1);
}

function orcKeep(m) {
  const rand = seeded(17);
  m.box('rubble', 8, 1.6, 8, [0, 0, 0], { tint: '#908070' });
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * TAU;
    const [x, z] = around(0, 0, 3.2, a);
    m.cyl('bark', 0.26, 0.3, 9 + rand() * 0.8, [x, 1.2, z], { seg: 6, tint: ORC.wood });
  }
  m.cyl('planks', 3.9, 3.9, 0.3, [0, 9.6, 0], { seg: 14, tint: ORC.wood });
  m.cone('hide', 4.3, 3.6, [0, 10.3, 0], { seg: 12, thick: 0.12, tint: ORC.hide2 });
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * TAU;
    const [x, z] = around(0, 0, 4.1, a);
    m.cyl('bone', 0.01, 0.12, 1.3, [x, 9.9, z], { seg: 5, rot: [Math.cos(a) * 1.1, 0, -Math.sin(a) * 1.1] });
  }
  m.box('dark', 1.6, 2.4, 0.1, [0, 1.6, 3.3]);
  m.box('rubble', 2, 1.6, 1.6, [0, 0, 4.6], { tint: '#908070' });
  skull(m, 0, 4.8, 3.35, 1.8);
  m.cyl('bark', 0.07, 0.07, 4, [0, 13, 0], { seg: 6 });
  m.box('cloth', 1.4, 0.9, 0.03, [0.75, 15.8, 0], { tint: ORC.red });
}

function orcCastle(level) {
  return (m) => {
    const rand = seeded(level * 7 + 3);
    const half = (2.6 + level * 0.9) * 2.9 * 0.8;
    // Spiked stakes all round, open at the front for the gate.
    const step = 0.6;
    for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(ry);
      const n = Math.sin(ry);
      const cnt = Math.floor((half * 2) / step);
      for (let k = 0; k <= cnt; k++) {
        const off = -half + k * step;
        if (ry === 0 && Math.abs(off) < 3.2) continue;
        const x = n * half + c * off;
        const z = c * half - n * off;
        const h = 4 + level * 0.4 + rand() * 1.2;
        m.cyl('bark', 0.2, 0.24, h + 1.5, [x, -1.5, z], { seg: 5, rot: [c * 0.1, 0, -n * 0.1], tint: ORC.wood });
        m.cyl('bark', 0.01, 0.2, 0.6, [x + n * 0.1 * h, h, z + c * 0.1 * h], { seg: 5, rot: [c * 0.1, 0, -n * 0.1], tint: '#b09878' });
        if (rand() < 0.08) skull(m, x + n * 0.1 * h, h + 0.4, z + c * 0.1 * h, 1);
      }
    }
    // Watchtowers at the corners and the gate.
    const towers = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    if (level >= 3) towers.push([0, -1], [-1, 0], [1, 0]);
    for (const [x, z] of towers) {
      const tx = x * half;
      const tz = z * half;
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) m.cyl('bark', 0.18, 0.22, 7 + level * 0.5, [tx + dx * 1.2, -1, tz + dz * 1.2], { seg: 6, tint: ORC.wood });
      m.box('planks', 3.2, 0.3, 3.2, [tx, 5.6 + level * 0.5, tz], { tint: ORC.wood });
      m.cone('hide', 2.4, 2.2, [tx, 7 + level * 0.5, tz], { seg: 7, thick: 0.08, tint: ORC.hide2 });
      skull(m, tx, 9.4 + level * 0.5, tz, 1.2);
    }
    for (const x of [-3.3, 3.3]) {
      m.cyl('bark', 0.5, 0.6, 9 + level * 0.5, [x, -1.5, half], { seg: 8, tint: ORC.wood });
      tusk(m, x + Math.sign(x) * 0.3, 3, half + 0.4, 3.4, Math.sign(x) * Math.PI / 2, 0.6, 0.25);
    }
    m.cyl('bark', 0.35, 0.35, 7.4, [-3.7, 6, half + 0.2], { seg: 7, rot: [0, 0, -Math.PI / 2], tint: '#5a4636' });
    skull(m, 0, 6.6, half + 0.6, 3);
    // The warlord's hall and war fire.
    orcHall(m, { r: 3.4 + level * 0.3, len: 9 + level * 1.4, z: -half * 0.3 });
    warFire(m, 0, half * 0.35, 1.4);
    if (level >= 2) for (const x of [-half * 0.55, half * 0.55]) yurt(m, { r: 2.4, h: 1.6, dome: 1.8, x, z: half * 0.2 });
    if (level >= 3) for (const x of [-4.5, 4.5]) totem(m, x, half * 0.6, 4.5, rand);
    if (level >= 4) for (const x of [-half * 0.6, half * 0.6]) yurt(m, { r: 2.2, h: 1.5, dome: 1.6, x, z: -half * 0.55 });
    if (level >= 5) {
      for (let k = 0; k < 16; k++) {
        const [x, z] = around(0, -half * 0.3, 5.5 + level, (k / 16) * TAU);
        m.cyl('bark', 0.18, 0.22, 6, [x, 0, z], { seg: 5, tint: ORC.wood });
      }
      m.cyl('planks', 6.2 + level, 6.2 + level, 0.3, [0, 6, -half * 0.3], { seg: 16, open: true, tint: ORC.wood });
    }
  };
}

function orcMill(m) {
  // A great quern under a hide awning, turned by a pole.
  m.cyl('rubble', 1.4, 1.5, 0.6, [0, 0, 0], { seg: 12, tint: '#a09080' });
  m.cyl('rock', 1.2, 1.2, 0.45, [0, 0.6, 0], { seg: 12 });
  m.cyl('bark', 0.1, 0.1, 4.2, [-2.1, 0.85, 0], { seg: 6, rot: [0, 0, -Math.PI / 2], tint: ORC.wood });
  for (const [x, z] of [[-2.2, -2], [2.2, -2], [-2.2, 2], [2.2, 2]]) m.cyl('bark', 0.1, 0.12, 3, [x, 0, z], { seg: 6, tint: ORC.wood });
  m.cone('hide', 3.6, 1.6, [0, 3, 0], { seg: 4, thick: 0.08, rot: [0, Math.PI / 4, 0], tint: ORC.hide2 });
  for (let k = 0; k < 4; k++) m.add('hide', new THREE.SphereGeometry(0.4, 8, 5), { at: [2.6, 0.3, -1.2 + k * 0.8], scale: [1, 0.8, 1], tint: '#c8b080' });
  skull(m, 0, 4.8, 0, 1.1);
}

function orcFountain(m) {
  // A stone trough fed from a hollow log, a skull over the spout.
  m.box('rubble', 2.6, 0.7, 1.3, [0, 0, 0], { tint: '#a09080' });
  m.box('water', 2.3, 0.05, 1.0, [0, 0.6, 0]);
  m.cyl('bark', 0.25, 0.25, 2.4, [-1.2, 1.2, -0.2], { seg: 7, rot: [0, 0, -Math.PI / 2 + 0.2], tint: ORC.wood });
  m.cyl('bark', 0.15, 0.18, 2.0, [-1.6, 0, -0.2], { seg: 6, tint: ORC.wood });
  skull(m, -1.6, 2.2, -0.2, 1.1);
}

function orcGraves(m) {
  // Barrows of earth and stone, each with a spear and a skull.
  const rand = seeded(23);
  for (let k = 0; k < 5; k++) {
    const x = -2.4 + (k % 3) * 2.4 + (rand() - 0.5) * 0.5;
    const z = -1.3 + Math.floor(k / 3) * 2.6;
    m.add('rubble', new THREE.SphereGeometry(0.9, 9, 5, 0, TAU, 0, Math.PI / 2), { at: [x, 0, z], scale: [1, 0.55, 1.5], tint: '#8a7a68' });
    m.cyl('bark', 0.04, 0.05, 2.4, [x, 0.2, z - 1.2], { seg: 5, rot: [0.1, 0, 0.05], tint: ORC.wood });
    m.box('iron', 0.1, 0.4, 0.04, [x, 2.55, z - 1.0]);
  }
}

function elfFountain(m) {
  m.cyl('stone', 1.8, 1.9, 0.5, [0, 0, 0], { seg: 18, open: true, tint: ELF.stone });
  m.cyl('water', 1.7, 1.7, 0.04, [0, 0.42, 0], { seg: 18 });
  m.cyl('lime', 0.18, 0.3, 2.4, [0, 0, 0], { seg: 10 });
  m.lathe('slate', [[0.9, 0], [0.7, 0.15], [0.2, 0.3]], [0, 2.4, 0], { seg: 14, tint: ELF.roof });
  m.add('gold', new THREE.SphereGeometry(0.18, 8, 6), { at: [0, 2.85, 0] });
}

function dwFountain(m) {
  m.box('stone', 2.8, 0.6, 2.8, [0, 0, 0], { tint: DW.wall });
  m.box('water', 2.4, 0.05, 2.4, [0, 0.5, 0]);
  m.box('stone', 0.9, 1.4, 0.9, [0, 0.5, 0], { tint: DW.trim });
  // A stout figure with an axe, cut from the rock.
  m.cyl('rock', 0.35, 0.45, 0.9, [0, 1.9, 0], { seg: 8 });
  m.add('rock', new THREE.SphereGeometry(0.25, 8, 6), { at: [0, 3.0, 0] });
  m.box('iron', 0.08, 1.2, 0.08, [0.45, 1.9, 0.1]);
  m.box('iron', 0.35, 0.3, 0.06, [0.6, 2.9, 0.1]);
}

// ================================================================ all of them

/** Every race model, keyed `race:type`. */
export function raceStructures(make) {
  const out = {};
  const add = (race, map) => {
    for (const [k, fn] of Object.entries(map)) out[`${race}:${k}`] = make(fn);
  };
  const pod = (o) => (m) => elfPod(m, o);
  add('elf', {
    tent: elfTent,
    roundhouse: pod({ r: 2.0, h: 2.0, roof: 3.4, windows: 2, tint: ELF.roof2 }),
    cottage: pod({ r: 2.3, h: 2.4, roof: 4.2 }),
    stonecot: pod({ r: 2.3, h: 2.6, roof: 4.4, windows: 3 }),
    farmhouse: elfFarm,
    longhouse: elfLonghouse,
    townhouse: (m) => elfTreehouse(m, { plat: 4.4, podR: 2.0, seed: 3 }),
    tallhouse: (m) => elfTreehouse(m, { plat: 5.6, podR: 1.7, seed: 8 }),
    hall: elfHall(1),
    guildhall: elfHall(0.95),
    storehouse: elfStore(false),
    barn: elfStore(true),
    stones: elfStones,
    well: elfWell,
    smithy: elfSmithy,
    bakery: elfBakery,
    tavern: elfTavern,
    market: elfMarket,
    chapel: elfChapel,
    temple: elfTemple,
    keep: elfKeep,
    fountain: elfFountain,
    ...Object.fromEntries([1, 2, 3, 4, 5].map((l) => [`castle${l}`, elfCastle(l)])),
  });
  add('dwarf', {
    roundhouse: dwHut,
    cottage: (m) => dwHouse(m, { w: 4.4, d: 4.2 }),
    stonecot: (m) => dwHouse(m, { w: 4.6, d: 4.4, h: 2.8 }),
    farmhouse: (m) => dwHouse(m, { w: 4.2, d: 6.2, h: 2.4 }),
    longhouse: (m) => dwHouse(m, { w: 4.6, d: 6.6 }),
    townhouse: (m) => dwHouse(m, { w: 5.2, d: 6, h: 2.6, storeys: 2 }),
    tallhouse: (m) => dwHouse(m, { w: 4.6, d: 4.6, h: 2.5, storeys: 3 }),
    hall: dwHall(1),
    guildhall: dwHall(0.95),
    storehouse: dwStore(false),
    barn: dwStore(true),
    stones: dwStones,
    well: dwWell,
    smithy: dwForge,
    bakery: dwBakery,
    tavern: dwTavern,
    market: dwMarket,
    chapel: (m) => dwZiggurat(m, [[8.5, 2.4], [6, 2.2], [3.6, 2]]),
    temple: (m) => dwZiggurat(m, [[15, 2.8], [11.5, 2.6], [8, 2.6], [4.6, 2.4]]),
    keep: dwKeep,
    fountain: dwFountain,
    wallRun: dwWallRun,
    wallTower: dwWallTower,
    gatehouse: dwGatehouse,
    ...Object.fromEntries([1, 2, 3, 4, 5].map((l) => [`castle${l}`, dwCastle(l)])),
  });
  add('orc', {
    tent: orcTent,
    roundhouse: (m) => yurt(m, { r: 2.3, h: 1.5, dome: 1.6 }),
    cottage: (m) => yurt(m, { r: 2.6, h: 1.7, dome: 1.9 }),
    stonecot: (m) => yurt(m, { r: 2.7, h: 1.8, dome: 2.0, tint: '#8a7058' }),
    farmhouse: (m) => {
      yurt(m, { r: 2.3, h: 1.6, dome: 1.8, x: -0.8 });
      orcStore(false, 2.6, -1.6)(m);
    },
    longhouse: (m) => orcHall(m, { r: 2.4, len: 6.6 }),
    townhouse: (m) => {
      yurt(m, { r: 2.3, h: 1.7, dome: 1.9, x: -1.6, z: 0.4 });
      yurt(m, { r: 1.9, h: 1.5, dome: 1.6, x: 2.0, z: -0.6, door: false });
    },
    tallhouse: orcLookout,
    hall: (m) => {
      orcHall(m, { r: 3.6, len: 10 });
      const rand = seeded(5);
      for (const x of [-2.6, 2.6]) totem(m, x, 6.6, 4, rand);
      warFire(m, 0, 7.4, 0.8);
    },
    guildhall: (m) => orcHall(m, { r: 3.4, len: 9 }),
    storehouse: orcStore(false),
    barn: orcStore(true),
    stones: orcStones,
    well: orcWell,
    smithy: orcSmithy,
    bakery: orcBakery,
    tavern: orcTavern,
    market: orcMarket,
    chapel: orcStones,
    temple: orcTemple,
    keep: orcKeep,
    mill: orcMill,
    fountain: orcFountain,
    graveyard: orcGraves,
    palisadeRun: orcPalisadeRun,
    palisadeGate: orcPalisadeGate,
    ...Object.fromEntries([1, 2, 3, 4, 5].map((l) => [`castle${l}`, orcCastle(l)])),
  });
  return out;
}
