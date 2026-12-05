// Buildings made in code: everything from hide tents and thatched roundhouses
// to farmsteads, barns, taverns, quarries, palisades, stone walls, windmills,
// a great temple, and castles in five sizes. Each model
// is built in metres with its door facing +z, from a few photo-textured
// materials (assets/structures.json), and comes back in the same shape as the
// kit houses: { parts: [{ geometry, material, clipped }], height }.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl } from '../build.js';
import { dataToBlob } from './embedded.js';
import { litMaterial } from './materials.js';
import { reportProblem } from './report.js';
import { raceStructures } from './raceStructures.js';

/** How each material looks: roughness and a base tint. */
const LOOKS = {
  thatch: { roughness: 0.95, color: '#ffffff' },
  daub: { roughness: 0.92, color: '#ffffff' },
  lime: { roughness: 0.92, color: '#ffffff', tex: 'daub', mult: [1.75, 1.72, 1.66] },
  bark: { roughness: 0.9, color: '#ffffff' },
  planks: { roughness: 0.86, color: '#ffffff' },
  stone: { roughness: 0.86, color: '#ffffff' },
  rubble: { roughness: 0.9, color: '#ffffff' },
  rock: { roughness: 0.88, color: '#ffffff' },
  hide: { roughness: 0.75, color: '#ffffff' },
  slate: { roughness: 0.68, color: '#ffffff' },
  cobble: { roughness: 0.9, color: '#ffffff' },
  dark: { roughness: 0.9, color: '#ffffff', plain: '#1b1612' },
  iron: { roughness: 0.45, metalness: 0.6, color: '#ffffff', plain: '#3a3836' },
  ember: { roughness: 1, color: '#ffffff', plain: '#2a1408', emissive: '#ff7a2a', glow: 2.2 },
  cloth: { roughness: 0.8, color: '#ffffff', plain: '#e8e0d0' },
  leaf: { roughness: 0.95, color: '#ffffff', plain: '#3c5230' },
  water: { roughness: 0.12, metalness: 0.1, color: '#ffffff', plain: '#4d6e7c' },
  hay: { roughness: 1, color: '#ffffff', tex: 'thatch', mult: [1.15, 1.05, 0.8] },
  gold: { roughness: 0.35, metalness: 0.7, color: '#ffffff', plain: '#c9a24a' },
  bone: { roughness: 0.7, color: '#ffffff', plain: '#e6dcc6' },
};

let pending = null;

/** Load the building textures once: { name: { map, normalMap, metres } }, or null. */
export function loadStructureTextures(url = assetUrl('assets/structures.json')) {
  pending ??= (async () => {
    try {
      const pack = await (await fetch(url)).json();
      const out = {};
      await Promise.all(pack.materials.map(async (m) => {
        const [map, normalMap] = await Promise.all([texture(m.diff, true), texture(m.nor, false)]);
        out[m.name] = { map, normalMap, metres: m.metres };
      }));
      return out;
    } catch (e) {
      reportProblem('Building textures could not be loaded', e);
      return null;
    }
  })();
  return pending;
}

async function texture(uri, srgb) {
  let img;
  try {
    img = await createImageBitmap(dataToBlob(uri), { imageOrientation: 'flipY' });
  } catch {
    img = new Image();
    img.src = uri;
    await img.decode();
  }
  const t = new THREE.Texture(img);
  t.flipY = !(img instanceof ImageBitmap);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Materials for each look, with a clipped twin for building sites and ruins. */
function makeMaterials(textures, clipPatch) {
  const out = {};
  for (const [name, look] of Object.entries(LOOKS)) {
    const tex = textures?.[look.tex ?? name];
    const params = {
      color: new THREE.Color(look.plain ?? look.color),
      map: tex?.map ?? null,
      normalMap: tex?.normalMap ?? null,
      roughness: look.roughness,
      ...(look.mult && tex ? { color: new THREE.Color(...look.mult) } : {}),
      metalness: look.metalness ?? 0,
      vertexColors: true,
      side: THREE.DoubleSide,
    };
    if (!tex && !look.plain) params.color = new THREE.Color(FALLBACK[name] ?? '#999');
    if (look.emissive) {
      params.emissive = new THREE.Color(look.emissive);
      params.emissiveIntensity = look.glow;
    }
    const opts = { brushScale: 0.8, grain: 0 };
    out[name] = {
      material: litMaterial(params, { ...opts, key: `st:${name}` }),
      clipped: litMaterial(params, { ...opts, key: `st-clip:${name}`, extra: clipPatch }),
      metres: tex?.metres ?? 2,
    };
  }
  return out;
}

/** Plain colours if the textures never arrive. */
const FALLBACK = { rock: '#8a877f', thatch: '#a8915e', daub: '#a88d68', bark: '#5c4a3a', planks: '#6e5a46', stone: '#8d877c', rubble: '#837a70', hide: '#a68660', slate: '#55585e', cobble: '#7d776e' };

// ---------------------------------------------------------------- builder

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Collects shapes by material, then merges them into one geometry per material. */
class Model {
  constructor(mats) {
    this.mats = mats;
    this.by = new Map();
  }

  /**
   * Add a geometry. at: [x, y, z]; rot: [rx, ry, rz]; uv: 'box' (projected in
   * metres after placing), 'wrap' (its own uvs, scaled to metres), or 'keep'.
   */
  add(mat, geo, { at = [0, 0, 0], rot = [0, 0, 0], scale = null, uv = 'box', tint = null, wrap = [1, 1] } = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    const tile = this.mats[mat]?.metres ?? 2;
    if (uv === 'wrap') {
      const a = g.attributes.uv;
      for (let i = 0; i < a.count; i++) a.setXY(i, (a.getX(i) * wrap[0]) / tile, (a.getY(i) * wrap[1]) / tile);
    }
    _e.set(rot[0], rot[1], rot[2]);
    _q.setFromEuler(_e);
    _m.compose(_v.set(at[0], at[1], at[2]), _q, scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(_m);
    if (uv === 'box') boxMap(g, tile);
    const c = new THREE.Color(tint ?? '#ffffff');
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    let list = this.by.get(mat);
    if (!list) this.by.set(mat, (list = []));
    list.push(g);
    return this;
  }

  box(mat, w, h, d, at, opts = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(0, h / 2, 0);
    return this.add(mat, g, { at, ...opts });
  }

  /** A cylinder or cone standing on its base; its uvs wrap around in metres. */
  cyl(mat, rTop, rBot, h, at, { seg = 12, open = false, ...opts } = {}) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
    g.translate(0, h / 2, 0);
    const r = Math.max(rTop, rBot);
    return this.add(mat, g, { at, uv: 'wrap', wrap: [Math.PI * 2 * r, Math.hypot(h, rBot - rTop)], ...opts });
  }

  /** A thatched or slated cone: the texture runs once from eave to apex. */
  cone(mat, r, h, at, { seg = 18, thick = 0.25, ...opts } = {}) {
    const g = new THREE.ConeGeometry(r, h, seg, 4, true);
    g.translate(0, h / 2, 0);
    const tile = this.mats[mat]?.metres ?? 2;
    const a = g.attributes.uv;
    for (let i = 0; i < a.count; i++) a.setXY(i, (a.getX(i) * Math.PI * 2 * r) / tile, a.getY(i) * (mat === 'thatch' ? 1 : Math.hypot(r, h) / tile));
    this.add(mat, g, { at, uv: 'keep', ...opts });
    // The thick edge at the eaves.
    if (thick > 0) this.cyl(mat, r, r * 1.01, thick, [at[0], at[1] - thick * 0.6, at[2]], { seg, open: true, tint: opts.tint });
    return this;
  }

  /**
   * A pitched roof w wide (across the ridge) and d long, rising by rise, with
   * its eaves at y. Slopes run once eave to ridge in texture.
   */
  gable(mat, w, d, rise, at, { over = 0.35, thick = 0.18, ry = 0, ends = null, tint = null } = {}) {
    const half = w / 2 + over;
    const slope = Math.hypot(half, rise + over * (rise / (w / 2)));
    const drop = over * (rise / (w / 2));
    const tile = this.mats[mat]?.metres ?? 2;
    const len = d + over * 2;
    for (const side of [-1, 1]) {
      const g = new THREE.PlaneGeometry(len, slope, 1, 1);
      const a = g.attributes.uv;
      for (let i = 0; i < a.count; i++) a.setXY(i, (a.getX(i) * len) / tile, mat === 'thatch' ? a.getY(i) : (a.getY(i) * slope) / tile);
      // Plane: x along the ridge, y up the slope.
      g.rotateY(Math.PI / 2);
      g.translate(0, slope / 2, 0);
      const ang = Math.atan2(half, rise + drop);
      const m = new THREE.Matrix4().makeRotationZ(side * ang);
      g.applyMatrix4(m);
      g.translate(side * half, -drop, 0);
      g.rotateY(ry);
      this.add(mat, g, { at, uv: 'keep', tint });
      // Thickness along the eave.
      const e = new THREE.BoxGeometry(thick, thick, len);
      e.translate(side * (half - thick / 2), -drop - thick / 2, 0);
      e.rotateY(ry);
      this.add(mat, e, { at, tint });
    }
    if (ends) {
      // Triangular gable ends in the wall material.
      for (const sz of [-1, 1]) {
        const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
        const g = new THREE.ShapeGeometry(shape);
        g.translate(0, 0, (sz * d) / 2);
        g.rotateY(ry);
        this.add(ends, g, { at });
      }
    }
    return this;
  }

  /** A shape turned about the y axis from [radius, height] points, bottom first. */
  lathe(mat, profile, at, { seg = 16, ...opts } = {}) {
    const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
    const R = Math.max(...profile.map((p) => p[0]));
    const H = Math.max(...profile.map((p) => p[1])) - Math.min(...profile.map((p) => p[1]));
    return this.add(mat, g, { at, uv: 'wrap', wrap: [Math.PI * 2 * R, H], ...opts });
  }

  /** A row of merlons along x, centred, on top of a wall of thickness t. */
  crenels(mat, len, t, at, { ry = 0, h = 0.8, w = 0.7, gap = 0.6 } = {}) {
    const n = Math.max(1, Math.floor((len + gap) / (w + gap)));
    const span = n * w + (n - 1) * gap;
    for (let k = 0; k < n; k++) {
      const x = -span / 2 + w / 2 + k * (w + gap);
      const c = Math.cos(ry);
      const s = Math.sin(ry);
      this.box(mat, w, h, t, [at[0] + x * c, at[1], at[2] - x * s], { rot: [0, ry, 0] });
    }
    return this;
  }

  /** Merlons around a round tower top. */
  ring(mat, r, at, { h = 0.8, n = 10, t = 0.5 } = {}) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      this.box(mat, (Math.PI * 2 * r) / n * 0.55, h, t, [at[0] + Math.sin(a) * r, at[1], at[2] + Math.cos(a) * r], { rot: [0, a, 0] });
    }
    return this;
  }

  build() {
    const parts = [];
    let top = 0;
    for (const [mat, list] of this.by) {
      const geometry = mergeGeometries(list);
      geometry.computeBoundingBox();
      top = Math.max(top, geometry.boundingBox.max.y);
      parts.push({ geometry, material: this.mats[mat].material, clipped: this.mats[mat].clipped, mat });
    }
    return { parts, height: top };
  }
}

/** Planar uvs in metres, from whichever axis each triangle faces along. */
function boxMap(g, tile) {
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = i; k < i + 3; k++) {
      const x = p.getX(k);
      const y = p.getY(k);
      const z = p.getZ(k);
      let u;
      let v;
      if (ay >= ax && ay >= az) [u, v] = [x, z];
      else if (ax >= az) [u, v] = [z, y];
      else [u, v] = [x, y];
      uv[k * 2] = u / tile;
      uv[k * 2 + 1] = v / tile;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** A rough, weathered block of rock: a box with its corners knocked about, narrowing to the top. */
function rockGeometry(w, h, d, rand) {
  let g = new THREE.BoxGeometry(w, h, d, 2, 4, 2);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / h + 0.5;
    const taper = 1 - y * 0.25;
    p.setXYZ(i, p.getX(i) * taper * (0.88 + rand() * 0.24), p.getY(i) + (y > 0.95 ? (rand() - 0.5) * h * 0.12 : 0), p.getZ(i) * taper * (0.85 + rand() * 0.3));
  }
  g.translate(0, h / 2, 0);
  g.computeVertexNormals();
  g = g.toNonIndexed();
  return g;
}

/** A small seeded random, so every model is the same each time. */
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

// ---------------------------------------------------------------- models

const TAU = Math.PI * 2;

function tent(m) {
  // Stitched hides over a ring of poles; the poles cross above the smoke hole.
  m.cone('hide', 1.75, 2.7, [0, 0, 0], { seg: 9, thick: 0.05, tint: '#e8dccc' });
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + 0.2;
    m.cyl('bark', 0.035, 0.05, 3.5, [Math.sin(a) * 1.68, 0, Math.cos(a) * 1.68], { seg: 5, rot: [-Math.cos(a) * 0.56, 0, Math.sin(a) * 0.56] });
  }
  // The door flap, pinned open.
  const door = new THREE.PlaneGeometry(0.85, 1.35);
  door.translate(0, 0.68, 0);
  m.add('dark', door, { at: [0, 0.02, 1.4], rot: [-0.55, 0, 0] });
  const flap = new THREE.PlaneGeometry(0.7, 1.3);
  flap.translate(0.35, 0.65, 0);
  m.add('hide', flap, { at: [0.35, 0.05, 1.32], rot: [-0.5, 0.9, 0], tint: '#d8c8b0' });
  // Stakes and a few stones holding the hem.
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * TAU;
    if (Math.cos(a) > 0.85) continue;
    m.box('rubble', 0.22, 0.14, 0.2, [Math.sin(a) * 1.78, 0, Math.cos(a) * 1.78], { rot: [0, a, 0] });
  }
}

function rack(m) {
  // Two A-frames and a ridge pole hung with fish and strips of meat.
  for (const x of [-1.1, 1.1]) {
    for (const s of [-1, 1]) m.cyl('bark', 0.035, 0.045, 1.9, [x, 0, s * 0.42], { seg: 5, rot: [s * 0.25, 0, 0] });
  }
  m.cyl('bark', 0.035, 0.035, 2.5, [-1.25, 1.78, 0], { seg: 5, rot: [0, 0, -Math.PI / 2] });
  const r = seeded(7);
  for (let k = 0; k < 9; k++) {
    const x = -1 + k * 0.25 + (r() - 0.5) * 0.06;
    const len = 0.35 + r() * 0.3;
    const g = new THREE.PlaneGeometry(0.12, len);
    g.translate(0, -len / 2, 0);
    m.add(k % 3 ? 'hide' : 'planks', g, { at: [x, 1.76, 0], rot: [0, r() * 0.6, 0], tint: k % 3 ? '#8a4a32' : '#b0a080' });
  }
  // A basket and a hide stretched on a frame.
  m.cyl('thatch', 0.28, 0.22, 0.32, [0.6, 0, 0.9], { seg: 9, tint: '#c8b080' });
  m.box('hide', 0.9, 0.9, 0.04, [-0.5, 0.2, 0.95], { rot: [-0.25, 0.2, 0], tint: '#d8c0a0' });
}

function roundhouse(m) {
  const R = 2.55;
  const wallH = 1.55;
  m.cyl('rubble', R + 0.08, R + 0.14, 0.32, [0, 0, 0], { seg: 20, tint: '#d0c8c0' });
  m.cyl('daub', R, R, wallH, [0, 0.3, 0], { seg: 20, open: true });
  // Conical thatch with a deep overhang and a turned-up ridge cap.
  m.cone('thatch', R + 0.85, 3.4, [0, wallH + 0.15, 0], { seg: 22, thick: 0.32 });
  m.cone('thatch', 0.55, 0.45, [0, wallH + 3.0, 0], { seg: 10, thick: 0.08, tint: '#b8b0a0' });
  // Porch: two posts, a lintel and its own little roof.
  for (const x of [-0.55, 0.55]) m.cyl('bark', 0.08, 0.09, 1.9, [x, 0, R + 0.75], { seg: 6 });
  m.box('bark', 1.4, 0.16, 0.16, [0, 1.85, R + 0.75]);
  m.gable('thatch', 1.7, 1.3, 0.7, [0, 1.95, R + 0.4], { over: 0.15, thick: 0.15 });
  m.box('dark', 0.95, 1.65, 0.05, [0, 0.3, R + 0.02]);
  m.box('planks', 0.1, 1.75, 0.12, [-0.52, 0.3, R + 0.06]);
  m.box('planks', 0.1, 1.75, 0.12, [0.52, 0.3, R + 0.06]);
  // A woodpile against the wall and a water butt.
  for (let k = 0; k < 6; k++) m.cyl('bark', 0.09, 0.09, 1.1, [-R - 0.25, 0.1 + (k % 3) * 0.17, -0.6 + Math.floor(k / 3) * 0.18 + (k % 3) * 0.02], { seg: 6, rot: [Math.PI / 2, 0, 0] });
  m.cyl('planks', 0.3, 0.27, 0.75, [R * 0.72, 0, R * 0.72], { seg: 10 });
}

function storehouse(m) {
  // A granary raised on staddle stones, out of reach of rats and damp.
  const w = 2.4;
  const d = 2.0;
  for (const [x, z] of [[-1, -0.8], [1, -0.8], [-1, 0.8], [1, 0.8], [0, -0.8], [0, 0.8]]) {
    m.cyl('rubble', 0.1, 0.16, 0.62, [x, 0, z], { seg: 7 });
    m.cyl('rubble', 0.3, 0.26, 0.12, [x, 0.62, z], { seg: 9 });
  }
  m.box('planks', w + 0.2, 0.15, d + 0.2, [0, 0.74, 0]);
  m.box('planks', w, 1.5, d, [0, 0.89, 0]);
  for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) m.box('bark', 0.16, 1.5, 0.16, [x, 0.89, z]);
  m.gable('thatch', d, w, 1.3, [0, 2.38, 0], { ry: Math.PI / 2, over: 0.45, thick: 0.22, ends: 'planks' });
  m.box('dark', 0.7, 1.0, 0.04, [0, 1.0, d / 2 + 0.01]);
  // A ladder up to the door.
  for (const x of [-0.3, 0.3]) m.box('bark', 0.06, 1.5, 0.06, [x, 0, d / 2 + 0.55], { rot: [-0.42, 0, 0] });
  for (let k = 0; k < 4; k++) m.box('bark', 0.6, 0.05, 0.05, [0, 0.25 + k * 0.3, d / 2 + 0.55 - (0.25 + k * 0.3) * Math.tan(0.42)]);
}

function pen(m) {
  // A ring of stakes and woven rails, with a gate, a trough and hay.
  const R = 3.3;
  const n = 18;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU;
    const a2 = ((k + 1) / n) * TAU;
    const gate = Math.cos(a + Math.PI / n) > 0.97;
    m.cyl('bark', 0.05, 0.06, 1.15, [Math.sin(a) * R, 0, Math.cos(a) * R], { seg: 5 });
    if (gate) continue;
    const len = 2 * R * Math.sin(Math.PI / n);
    const mid = (a + a2) / 2;
    for (const y of [0.45, 0.85]) {
      m.box('planks', len, 0.08, 0.05, [Math.sin(mid) * R * Math.cos(Math.PI / n), y, Math.cos(mid) * R * Math.cos(Math.PI / n)], { rot: [0, mid, 0], tint: '#c8b8a0' });
    }
  }
  m.box('planks', 1.4, 0.35, 0.45, [-1, 0, -1.2], { rot: [0, 0.4, 0] });
  m.add('thatch', new THREE.SphereGeometry(0.75, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [1.2, 0, -0.9], uv: 'wrap', wrap: [4, 1.5], scale: [1, 0.85, 1] });
}

function standingStones(m) {
  // A circle of tall grey stones round a flat altar stone.
  const r = seeded(11);
  const n = 9;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + r() * 0.15;
    const h = 1.6 + r() * 1.0;
    const w = 0.55 + r() * 0.3;
    if (Math.cos(a) > 0.9) continue;
    m.add('rock', rockGeometry(w, h, 0.45 + r() * 0.15, r), { at: [Math.sin(a) * 2.9, -0.15, Math.cos(a) * 2.9], rot: [(r() - 0.5) * 0.12, a + (r() - 0.5) * 0.4, (r() - 0.5) * 0.1] });
  }
  m.add('rock', rockGeometry(1.5, 0.55, 0.85, r), { at: [0, -0.05, 0], rot: [0, 0.3, 0] });
  // A lintel on the two stones facing the way in.
  m.add('rock', rockGeometry(2.0, 0.4, 0.55, r), { at: [0, 2.35, 2.9] });
  for (const x of [-0.65, 0.65]) m.add('rock', rockGeometry(0.6, 2.5, 0.55, r), { at: [x, -0.1, 2.9] });
}

function well(m) {
  m.cyl('rubble', 0.75, 0.8, 0.85, [0, 0, 0], { seg: 14, open: true, tint: '#d8d0c8' });
  m.cyl('rubble', 0.62, 0.62, 0.85, [0, 0, 0], { seg: 14, open: true, tint: '#a8a098' });
  m.cyl('stone', 0.84, 0.84, 0.1, [0, 0.85, 0], { seg: 14, open: true });
  m.cyl('dark', 0.6, 0.6, 0.02, [0, 0.55, 0], { seg: 14 });
  for (const x of [-0.78, 0.78]) m.box('bark', 0.12, 2.1, 0.12, [x, 0, 0]);
  m.cyl('bark', 0.07, 0.07, 1.8, [-0.9, 1.6, 0], { seg: 6, rot: [0, 0, -Math.PI / 2] });
  m.gable('planks', 1.0, 2.1, 0.55, [0, 2.1, 0], { over: 0.15, thick: 0.08, ry: Math.PI / 2, tint: '#a09080' });
  m.cyl('planks', 0.16, 0.13, 0.26, [0.15, 1.1, 0], { seg: 8 });
}

function smithy(m) {
  // Stone walls on three sides, open to the street; a forge, a chimney and an anvil.
  const w = 4.2;
  const d = 4.6;
  const h = 2.6;
  m.box('rubble', w, h, 0.4, [0, 0, -d / 2 + 0.2]);
  m.box('rubble', 0.4, h, d, [-w / 2 + 0.2, 0, 0]);
  m.box('rubble', 0.4, h, d, [w / 2 - 0.2, 0, 0]);
  for (const x of [-w / 2 + 0.2, w / 2 - 0.2]) m.box('bark', 0.25, 0.3, 0.3, [x, h - 0.3, d / 2 - 0.1]);
  m.box('bark', w, 0.3, 0.3, [0, h, d / 2 - 0.1]);
  m.gable('slate', w, d, 1.5, [0, h, 0], { over: 0.4, ends: 'rubble' });
  m.box('stone', 1.2, 6.4, 1.1, [w / 2 - 0.9, 0, -d / 2 + 0.65], { tint: '#c0b8b0' });
  m.box('rubble', 1.4, 0.9, 1.2, [w / 2 - 1.1, 0, -d / 2 + 1.5]);
  m.box('ember', 0.9, 0.12, 0.7, [w / 2 - 1.1, 0.9, -d / 2 + 1.5]);
  m.box('iron', 0.5, 0.25, 0.22, [-0.2, 0.7, 0.6]);
  m.cyl('bark', 0.25, 0.28, 0.7, [-0.2, 0, 0.6], { seg: 9 });
  m.cyl('planks', 0.3, 0.3, 0.6, [-1.3, 0, 1.2], { seg: 10 });
  // Lean-to of firewood out the side.
  for (let k = 0; k < 8; k++) m.cyl('bark', 0.1, 0.1, 1.4, [-w / 2 - 0.35 - (k % 2) * 0.2, 0.1 + Math.floor(k / 2) * 0.19, -0.6], { seg: 6, rot: [Math.PI / 2, 0, 0] });
}

function windmill(m) {
  // A tapering stone tower with a thatched cap. The sails turn separately.
  m.cyl('lime', 1.6, 2.2, 6.2, [0, 0, 0], { seg: 12 });
  m.cyl('rubble', 2.25, 2.3, 0.5, [0, 0, 0], { seg: 12 });
  m.cyl('planks', 1.75, 1.75, 0.35, [0, 6.2, 0], { seg: 12 });
  m.cone('thatch', 1.95, 2.3, [0, 6.5, 0], { seg: 14, thick: 0.25 });
  m.box('dark', 0.9, 1.8, 0.08, [0, 0, 2.17], { rot: [0.09, 0, 0] });
  m.box('dark', 0.5, 0.7, 0.08, [0, 3.4, 1.93], { rot: [0.09, 0, 0] });
  m.cyl('bark', 0.2, 0.2, 1.1, [0, 6.95, 1.2], { seg: 8, rot: [Math.PI / 2, 0, 0] });
  // Sacks by the door.
  for (const [x, z] of [[0.9, 2.3], [1.3, 2.0], [1.05, 2.05]]) m.add('cloth', new THREE.SphereGeometry(0.28, 8, 6), { at: [x, 0.25, z], scale: [1, 1.2, 1], tint: '#d8c8a8' });
}

function sails(m) {
  // Four lattice arms with cloth; the hub is at the origin, turning about z.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU;
    const arm = new THREE.BoxGeometry(0.14, 5.4, 0.12);
    arm.translate(0, 2.7, 0);
    m.add('planks', arm, { rot: [0, 0, a] });
    const cloth = new THREE.PlaneGeometry(1.15, 4.3);
    cloth.translate(0.68, 3.05, 0.08);
    m.add('cloth', cloth, { rot: [0, 0, a], uv: 'box' });
    for (let j = 0; j < 6; j++) {
      const bar = new THREE.BoxGeometry(1.3, 0.05, 0.05);
      bar.translate(0.6, 1.0 + j * 0.85, 0.05);
      m.add('planks', bar, { rot: [0, 0, a] });
    }
  }
  m.cyl('planks', 0.3, 0.3, 0.35, [0, 0, -0.1], { seg: 10, rot: [Math.PI / 2, 0, 0] });
}

function market(m) {
  // A cobbled square with a market cross and stalls under striped awnings.
  m.cyl('cobble', 4.6, 4.7, 0.1, [0, -0.04, 0], { seg: 28, uv: 'box' });
  m.cyl('stone', 0.9, 1.0, 0.3, [0, 0, 0], { seg: 8 });
  m.cyl('stone', 0.6, 0.7, 0.3, [0, 0.3, 0], { seg: 8 });
  m.box('stone', 0.3, 2.6, 0.3, [0, 0.6, 0]);
  m.box('stone', 0.9, 0.22, 0.24, [0, 2.6, 0]);
  const colours = ['#b03a2e', '#2e5a8a', '#c8a030', '#3e7a44', '#8a3e7a', '#c86a2a'];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU + 0.35;
    const x = Math.sin(a) * 3.1;
    const z = Math.cos(a) * 3.1;
    const ry = a + Math.PI;
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const at = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    for (const [lx, lz] of [[-0.9, -0.55], [0.9, -0.55], [-0.9, 0.55], [0.9, 0.55]]) m.box('bark', 0.08, lz < 0 ? 2.1 : 1.7, 0.08, at(lx, 0, lz), { rot: [0, ry, 0] });
    m.box('planks', 1.9, 0.08, 0.8, at(0, 0.85, 0), { rot: [0, ry, 0] });
    m.box('planks', 1.85, 0.75, 0.05, at(0, 0.1, 0.4), { rot: [0, ry, 0] });
    // Striped awning sloping toward the buyer.
    for (let j = 0; j < 4; j++) {
      m.box('cloth', 0.5, 0.03, 1.4, at(-0.75 + j * 0.5, 1.9, 0), { rot: [0.28, ry, 0], tint: j % 2 ? '#f0e8d8' : colours[k] });
    }
    // Goods: crates, a barrel, produce.
    m.box('planks', 0.4, 0.3, 0.3, at(-0.45, 0.93, -0.1), { rot: [0, ry + 0.2, 0] });
    m.cyl('planks', 0.22, 0.2, 0.55, at(1.2, 0, -0.6), { seg: 10 });
    m.add('cloth', new THREE.SphereGeometry(0.2, 8, 5, 0, TAU, 0, Math.PI / 2), { at: at(0.4, 0.93, 0), tint: ['#a8402a', '#c8a040', '#6a8a3a', '#d8c8a0', '#8a5a3a'][k] });
  }
}

function chapel(m) {
  // A stone chapel: nave, slate roof, bell-cote and a round apse.
  const w = 5.2;
  const d = 8.6;
  const h = 4.6;
  m.box('stone', w, h, d, [0, 0, -0.4]);
  m.gable('slate', w, d, 3.2, [0, h, -0.4], { over: 0.45, ends: 'stone' });
  m.cyl('stone', w / 2 - 0.2, w / 2 - 0.2, h - 0.6, [0, 0, -0.4 - d / 2], { seg: 14 });
  m.cone('slate', w / 2 + 0.1, 2.0, [0, h - 0.6, -0.4 - d / 2], { seg: 14, thick: 0.12 });
  m.box('stone', 1.4, 2.6, 1.0, [0, h + 2.5, -0.4 + d / 2 - 0.5]);
  m.box('dark', 0.8, 1.2, 1.05, [0, h + 3.1, -0.4 + d / 2 - 0.5]);
  m.gable('slate', 1.6, 1.2, 0.9, [0, h + 5.1, -0.4 + d / 2 - 0.5], { over: 0.15 });
  m.box('dark', 1.2, 2.3, 0.1, [0, 0, d / 2 - 0.35]);
  m.box('stone', 1.8, 0.35, 0.8, [0, 0, d / 2 + 0.1]);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      m.box('dark', 0.1, 1.7, 0.55, [s * (w / 2 + 0.01), 1.8, -2.8 + k * 2.4]);
      m.box('stone', 0.5, 3.2, 0.5, [s * (w / 2 + 0.2), 0, -3.9 + k * 2.4], { tint: '#d0ccc4' });
    }
  }
}

function temple(m) {
  // A great temple: long nave with buttresses, a crossing, an apse and a tall spire.
  const w = 7.4;
  const d = 14;
  const h = 8.5;
  m.box('stone', w, h, d, [0, 0, 0]);
  m.gable('slate', w, d, 4.6, [0, h, 0], { over: 0.5, ends: 'stone' });
  m.box('stone', d * 0.75, h * 0.9, 5, [0, 0, -2]);
  m.gable('slate', 5, d * 0.75, 4.0, [0, h * 0.9, -2], { ry: Math.PI / 2, over: 0.45, ends: 'stone' });
  m.cyl('stone', w / 2 - 0.3, w / 2 - 0.3, h - 1.2, [0, 0, -d / 2], { seg: 16 });
  m.cone('slate', w / 2 + 0.1, 3.4, [0, h - 1.2, -d / 2], { seg: 16, thick: 0.15 });
  // West tower and spire.
  m.box('stone', 4.6, 15.5, 4.6, [0, 0, d / 2 + 1.6]);
  m.crenels('stone', 4.6, 0.5, [0, 15.5, d / 2 + 1.6 + 2.05]);
  m.crenels('stone', 4.6, 0.5, [0, 15.5, d / 2 + 1.6 - 2.05]);
  m.cone('slate', 2.5, 9.5, [0, 15.5, d / 2 + 1.6], { seg: 8, thick: 0.1 });
  for (const y of [9, 12.5]) for (const s of [-1, 1]) m.box('dark', 0.12, 2.2, 0.9, [s * 2.31, y, d / 2 + 1.6]);
  m.box('dark', 0.9, 2.2, 0.12, [0, 12.5, d / 2 + 3.91]);
  m.box('dark', 2.0, 3.4, 0.12, [0, 0, d / 2 + 3.91]);
  m.box('stone', 3.2, 0.45, 1.4, [0, 0, d / 2 + 4.4]);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const z = -d / 2 + 2.2 + k * 3.4;
      if (Math.abs(z + 2) < 2.8) continue;
      m.box('dark', 0.12, 3.6, 1.0, [s * (w / 2 + 0.01), 2.6, z + 1.7]);
      m.box('stone', 0.8, 6.4, 0.7, [s * (w / 2 + 0.35), 0, z], { tint: '#d0ccc4' });
      m.box('stone', 0.6, 1.4, 0.6, [s * (w / 2 + 0.35), 6.4, z], { rot: [0, 0, s * 0.5], tint: '#d0ccc4' });
    }
  }
}

function keep(m) {
  // A square stone keep with corner turrets, a walkway behind battlements and a stair to the door.
  const s = 8.4;
  const h = 12.5;
  m.box('stone', s, h, s, [0, 0, 0]);
  m.box('stone', s + 0.6, 0.5, s + 0.6, [0, h, 0]);
  for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(ry);
    const n = Math.sin(ry);
    m.crenels('stone', s - 2.4, 0.5, [n * (s / 2 + 0.05), h + 0.5, c * (s / 2 + 0.05)], { ry });
  }
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const tx = (x * s) / 2;
    const tz = (z * s) / 2;
    m.cyl('stone', 1.5, 1.6, h + 3, [tx, 0, tz], { seg: 14 });
    m.cone('slate', 1.95, 3.8, [tx, h + 3, tz], { seg: 14, thick: 0.15 });
  }
  // A flag pole on top.
  m.cyl('bark', 0.07, 0.07, 4, [0, h + 0.5, 0], { seg: 6 });
  m.box('cloth', 1.4, 0.9, 0.03, [0.75, h + 3.4, 0], { tint: '#8a2a2a' });
  for (let k = 0; k < 3; k++) {
    for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(ry);
      const n = Math.sin(ry);
      m.box('dark', 0.5, 1.2, 0.1, [n * (s / 2 + 0.01) + c * (k - 1) * 2, 4 + k * 3, c * (s / 2 + 0.01) - n * (k - 1) * 2], { rot: [0, ry, 0] });
    }
  }
  m.box('dark', 1.6, 2.6, 0.1, [0, 2.2, s / 2 + 0.02]);
  m.box('stone', 2.4, 2.2, 3.4, [0, 0, s / 2 + 1.7]);
  m.box('stone', 2.4, 1.1, 2.0, [0, 0, s / 2 + 4.1]);
  // A low hall against one side.
  m.box('stone', 4.6, 4.2, 6, [s / 2 + 2.3, 0, -0.6]);
  m.gable('slate', 4.6, 6, 2.4, [s / 2 + 2.3, 4.2, -0.6], { over: 0.35, ends: 'stone' });
}

/** One length of palisade: sharpened logs and a rail behind, along x. */
function palisadeRun(m) {
  const r = seeded(5);
  const n = 10;
  const len = 2.9;
  for (let k = 0; k < n; k++) {
    const x = -len / 2 + (k + 0.5) * (len / n);
    const h = 3.0 + r() * 0.5;
    const rad = 0.13 + r() * 0.03;
    m.cyl('bark', rad, rad, h + 1.5, [x, -1.5, 0], { seg: 6, rot: [0, r() * 3, 0] });
    m.cyl('bark', 0.01, rad, 0.4, [x, h, 0], { seg: 6 });
  }
  m.box('bark', len, 0.16, 0.12, [0, 2.2, -0.22], { tint: '#c0b0a0' });
  m.box('planks', len, 0.08, 0.6, [0, 2.0, -0.55]);
}

/** A palisade gate tower: four posts, a platform and a little roof. */
function palisadeGate(m) {
  for (const x of [-2.7, 2.7]) {
    for (const [dx, dz] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) m.cyl('bark', 0.15, 0.17, 6.5, [x + dx, -1.5, dz], { seg: 7 });
    m.box('planks', 1.9, 0.15, 1.9, [x, 3.6, 0]);
    m.box('planks', 1.9, 1.0, 0.08, [x, 3.75, 0.92]);
    m.box('planks', 1.9, 1.0, 0.08, [x, 3.75, -0.92]);
    m.gable('thatch', 2.0, 2.0, 1.1, [x, 5.0, 0], { over: 0.25, thick: 0.15 });
  }
  m.box('bark', 6.6, 0.3, 0.3, [0, 4.0, 0.7]);
  m.box('planks', 1.6, 2.9, 0.12, [-1.0, 0, 0.3], { rot: [0, 0.9, 0], tint: '#b0a090' });
  m.box('planks', 1.6, 2.9, 0.12, [1.0, 0, 0.3], { rot: [0, -0.9, 0], tint: '#b0a090' });
}

/** One length of stone wall with a walkway and battlements, along x. */
function wallRun(m) {
  const len = 2.95;
  m.box('stone', len, 7.2, 1.6, [0, -2, 0]);
  m.crenels('stone', len, 0.5, [0, 5.2, 0.55], { w: 0.75, gap: 0.65 });
  m.box('stone', len, 0.5, 0.35, [0, 5.2, -0.62], { tint: '#d0ccc4' });
}

function wallTower(m) {
  m.cyl('stone', 2.3, 2.5, 10, [0, -2, 0], { seg: 16 });
  m.cyl('stone', 2.55, 2.55, 0.4, [0, 8, 0], { seg: 16 });
  m.ring('stone', 2.35, [0, 8.4, 0], { n: 12, t: 0.5 });
  m.cone('slate', 2.7, 3.6, [0, 9.4, 0], { seg: 16, thick: 0.12 });
  for (let k = 0; k < 3; k++) m.box('dark', 0.25, 0.9, 0.1, [Math.sin(k * 2.1) * 2.42, 3 + k * 1.8, Math.cos(k * 2.1) * 2.42], { rot: [0, k * 2.1, 0] });
}

function gatehouse(m) {
  for (const x of [-3.3, 3.3]) {
    m.cyl('stone', 2.2, 2.4, 11, [x, -2, 0], { seg: 16 });
    m.ring('stone', 2.25, [x, 9, 0], { n: 12, t: 0.5 });
    m.cone('slate', 2.6, 3.4, [x, 9.8, 0], { seg: 16, thick: 0.12 });
  }
  m.box('stone', 4.4, 3.6, 3.2, [0, 4.2, 0]);
  m.crenels('stone', 4.4, 0.5, [0, 7.8, 1.35]);
  m.box('dark', 3.0, 4.2, 3.3, [0, 0, 0]);
  m.box('iron', 2.9, 1.6, 0.12, [0, 2.6, 1.55]);
}

function farmhouse(m) {
  // A long timber-framed farmhouse under thatch, with the byre at one end and a yard in front.
  const w = 4.6;
  const d = 7.4;
  const h = 2.5;
  m.box('rubble', w + 0.2, 0.4, d + 0.2, [0, 0, 0], { tint: '#d0c8c0' });
  m.box('daub', w, h, d, [0, 0.4, 0]);
  for (const x of [-w / 2, w / 2]) for (let k = 0; k <= 4; k++) m.box('bark', 0.18, h, 0.18, [x, 0.4, -d / 2 + (k * d) / 4]);
  for (const x of [-w / 2, w / 2]) m.box('bark', 0.16, 0.16, d, [x, 0.4 + h * 0.55, 0]);
  m.gable('thatch', w, d, 2.6, [0, h + 0.4, 0], { over: 0.55, thick: 0.3, ends: 'daub' });
  m.box('stone', 0.9, 4.4, 0.9, [w / 2 - 0.9, 0.4, -d / 2 + 1.8], { tint: '#c8c0b8' });
  m.box('dark', 0.95, 1.75, 0.06, [-0.8, 0.4, d / 2 + 0.01]);
  m.box('dark', 1.6, 1.9, 0.06, [0, 0.4, -d / 2 - 0.01]);
  for (const x of [0.6, 1.6]) m.box('dark', 0.55, 0.6, 0.06, [x, 1.5, d / 2 + 0.01]);
  // A lean-to on the side, a cart, a haystack and a fenced yard.
  m.box('planks', 1.6, 1.8, 3, [w / 2 + 0.8, 0, 0.8]);
  m.gable('thatch', 1.8, 3.1, 0.5, [w / 2 + 0.8, 1.8, 0.8], { over: 0.2, thick: 0.15, ry: Math.PI / 2 });
  m.add('hay', new THREE.SphereGeometry(1.1, 12, 8, 0, TAU, 0, Math.PI / 2), { at: [-w / 2 - 1.6, 0, -1.6], uv: 'wrap', wrap: [6, 2], scale: [1, 1.5, 1] });
  m.box('planks', 1.1, 0.4, 1.8, [-w / 2 - 1.3, 0.5, 1.8], { rot: [0, 0.3, 0] });
  for (const z of [1.2, 2.4]) m.cyl('planks', 0.42, 0.42, 0.1, [-w / 2 - 0.75 + (z - 1.8) * 0.3, 0.42, 1.8 + (z - 1.8)], { seg: 10, rot: [0, 0, Math.PI / 2] });
  for (let k = 0; k < 9; k++) {
    const x = -3 + k * 0.75;
    m.cyl('bark', 0.05, 0.06, 1.0, [x, 0, d / 2 + 2.2], { seg: 5 });
  }
  for (const y of [0.4, 0.8]) m.box('planks', 6.1, 0.07, 0.05, [0, y, d / 2 + 2.2], { tint: '#c8b8a0' });
}

function barn(m) {
  // A great timber barn: weatherboarded walls, a tall thatched roof and wide doors.
  const w = 5.8;
  const d = 8.6;
  const h = 3.2;
  m.box('rubble', w + 0.2, 0.45, d + 0.2, [0, 0, 0], { tint: '#c8c0b8' });
  m.box('planks', w, h, d, [0, 0.45, 0], { tint: '#9a8470' });
  for (const x of [-w / 2, w / 2]) for (let k = 0; k <= 4; k++) m.box('bark', 0.22, h, 0.22, [x, 0.45, -d / 2 + (k * d) / 4]);
  m.gable('thatch', w, d, 3.8, [0, h + 0.45, 0], { over: 0.6, thick: 0.32, ends: 'planks' });
  // Big double doors, standing open, the dark inside, and hay spilling out.
  m.box('dark', 2.6, 2.8, 0.06, [0, 0.45, d / 2 + 0.01]);
  for (const s of [-1, 1]) m.box('planks', 1.3, 2.8, 0.12, [s * 1.95, 0.45, d / 2 + 0.6], { rot: [0, s * 1.1, 0], tint: '#8a7462' });
  m.add('hay', new THREE.SphereGeometry(0.9, 10, 6, 0, TAU, 0, Math.PI / 2), { at: [0.3, 0.45, d / 2 - 0.2], uv: 'wrap', wrap: [5, 1.5], scale: [1.3, 0.8, 1] });
  m.box('dark', 1.1, 1.0, 0.06, [0, h + 1.3, d / 2 + 0.01]);
  m.add('hay', new THREE.SphereGeometry(1.3, 12, 8, 0, TAU, 0, Math.PI / 2), { at: [w / 2 + 1.8, 0, -1.5], uv: 'wrap', wrap: [7, 2], scale: [1, 1.6, 1] });
  m.cyl('bark', 0.08, 0.08, 4.2, [w / 2 + 1.8, 0, -1.5], { seg: 6 });
}

function bakery(m) {
  // A stone bake-house with a domed oven built out the back and a tall chimney.
  const w = 4.2;
  const d = 4.6;
  const h = 2.8;
  m.box('stone', w, h, d, [0, 0, 0]);
  m.gable('slate', w, d, 1.9, [0, h, 0], { over: 0.4, ends: 'stone' });
  m.add('rubble', new THREE.SphereGeometry(1.5, 14, 8, 0, TAU, 0, Math.PI / 2), { at: [0, 0, -d / 2 - 0.9], uv: 'wrap', wrap: [8, 2.5], scale: [1, 0.9, 1], tint: '#d8c8b8' });
  m.box('stone', 0.8, 5.6, 0.8, [1.0, 0, -d / 2 + 0.3], { tint: '#c8c0b8' });
  m.box('dark', 1.0, 1.9, 0.06, [-0.6, 0, d / 2 + 0.01]);
  m.box('dark', 1.2, 0.8, 0.06, [0.9, 1.0, d / 2 + 0.01]);
  // A counter under the window with loaves, and a log pile for the oven.
  m.box('planks', 1.5, 0.12, 0.6, [0.9, 0.9, d / 2 + 0.3]);
  for (let k = 0; k < 4; k++) m.add('hay', new THREE.SphereGeometry(0.14, 8, 5), { at: [0.4 + k * 0.33, 1.05, d / 2 + 0.3], scale: [1.4, 0.8, 1], tint: '#c08040' });
  for (let k = 0; k < 8; k++) m.cyl('bark', 0.1, 0.1, 1.2, [w / 2 + 0.35 + (k % 2) * 0.2, 0.1 + Math.floor(k / 2) * 0.19, -0.6], { seg: 6, rot: [Math.PI / 2, 0, 0] });
  m.box('cloth', 0.7, 0.5, 0.04, [-1.6, 2.1, d / 2 + 0.6], { tint: '#c89040' });
  m.box('iron', 0.05, 0.05, 0.7, [-1.6, 2.4, d / 2 + 0.3]);
}

function tavern(m) {
  // A two-storey inn: stone below, jettied timber and daub above, a sign and barrels at the door.
  const w = 5.6;
  const d = 6.6;
  m.box('stone', w, 2.8, d, [0, 0, 0]);
  m.box('daub', w + 0.6, 2.6, d + 0.4, [0, 2.8, 0]);
  for (const x of [-(w + 0.6) / 2, (w + 0.6) / 2]) for (let k = 0; k <= 4; k++) m.box('bark', 0.18, 2.6, 0.18, [x, 2.8, -(d + 0.4) / 2 + (k * (d + 0.4)) / 4]);
  for (let k = 0; k <= 4; k++) m.box('bark', 0.18, 2.6, 0.18, [-(w + 0.6) / 2 + (k * (w + 0.6)) / 4, 2.8, (d + 0.4) / 2]);
  m.box('bark', w + 0.7, 0.22, d + 0.5, [0, 2.75, 0]);
  m.gable('slate', w + 0.6, d + 0.4, 3.0, [0, 5.4, 0], { over: 0.45, ends: 'daub' });
  m.box('stone', 1.0, 9.6, 1.0, [-w / 2 + 0.9, 0, -d / 2 + 0.6], { tint: '#c8c0b8' });
  m.box('dark', 1.3, 2.1, 0.06, [0, 0, d / 2 + 0.01]);
  for (const x of [-1.8, 1.8]) m.box('dark', 0.9, 0.9, 0.06, [x, 1.0, d / 2 + 0.01]);
  for (const x of [-2, 0, 2]) m.box('dark', 0.8, 1.0, 0.06, [x, 3.6, d / 2 + 0.21]);
  // The sign on its bracket, and barrels.
  m.box('iron', 0.06, 0.06, 1.3, [w / 2 - 0.5, 3.4, d / 2 + 0.85]);
  m.box('planks', 0.08, 0.8, 0.9, [w / 2 - 0.5, 2.5, d / 2 + 1.1], { tint: '#d0a060' });
  for (const [x, z] of [[-2.2, 0.8], [-1.6, 1.1], [2.4, 0.9]]) m.cyl('planks', 0.38, 0.34, 0.9, [x, 0, d / 2 + z], { seg: 10 });
  m.box('planks', 2.2, 0.1, 0.5, [-0.6, 0.45, d / 2 + 1.6]);
}

function lumbercamp(m) {
  // An open shed over the saw pit, log piles, a chopping block and a sledge.
  for (const [x, z] of [[-2, -1.4], [2, -1.4], [-2, 1.4], [2, 1.4]]) m.cyl('bark', 0.12, 0.14, 2.6, [x, 0, z], { seg: 6 });
  m.gable('planks', 3.2, 4.4, 0.9, [0, 2.6, 0], { over: 0.35, thick: 0.12, ry: Math.PI / 2, tint: '#a08c78' });
  m.box('planks', 3.2, 0.5, 0.25, [0, 0.9, 0], { tint: '#b09878' });
  m.cyl('bark', 0.3, 0.3, 3.4, [0, 1.25, 0], { seg: 8, rot: [0, 0, Math.PI / 2] });
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 4 - row; k++) m.cyl('bark', 0.26, 0.26, 3.6, [-1.8 + (k + row / 2) * 0.52, 0.26 + row * 0.44, -2.8], { seg: 8, rot: [0, 0, Math.PI / 2] });
  }
  for (let k = 0; k < 10; k++) m.cyl('bark', 0.12, 0.12, 0.7, [1.6 + (k % 3) * 0.25, 0.12 + Math.floor(k / 3) * 0.22, 2.3], { seg: 6, rot: [Math.PI / 2, 0, 0] });
  m.cyl('bark', 0.35, 0.38, 0.6, [-1.8, 0, 2.2], { seg: 9 });
  m.box('iron', 0.08, 0.5, 0.25, [-1.8, 0.7, 2.2], { rot: [0, 0.4, 0.4] });
  m.box('planks', 1.0, 0.15, 2.0, [-2.6, 0.15, 0.4], { rot: [0, 0.2, 0] });
}

function quarry(m) {
  // A cut rock face, blocks squared and stacked, and a timber crane to lift them.
  const r = seeded(21);
  for (let k = 0; k < 5; k++) m.add('rock', rockGeometry(2.4 + r() * 1.2, 2.6 + r() * 2.2, 1.6, r), { at: [-3 + k * 1.5, -0.3, -2.8 - r() * 0.6], rot: [0, (r() - 0.5) * 0.3, 0] });
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 3 - row; k++) m.box('stone', 0.9, 0.6, 0.9, [-2 + (k + row / 2) * 0.95, row * 0.6, 1.4], { rot: [0, (r() - 0.5) * 0.15, 0], tint: '#e0dcd4' });
  }
  // Crane: an A-frame mast with a boom, a rope and a block hanging.
  for (const s of [-1, 1]) m.cyl('bark', 0.12, 0.14, 5.4, [1.6 + s * 0.8, 0, 0], { seg: 6, rot: [0, 0, s * 0.15] });
  m.cyl('bark', 0.1, 0.1, 4.2, [1.6, 5.0, 0], { seg: 6, rot: [0.0, 0, -1.05] });
  m.cyl('dark', 0.02, 0.02, 2.4, [-0.05, 3.0, 0], { seg: 4 });
  m.box('stone', 0.8, 0.55, 0.8, [-0.05, 2.45, 0], { tint: '#e0dcd4' });
  m.cyl('planks', 0.7, 0.7, 0.35, [2.6, 0.3, 0.9], { seg: 12, rot: [0, 0, Math.PI / 2] });
  m.box('planks', 1.2, 0.5, 1.8, [3.2, 0.3, -0.6]);
}

function fishery(m) {
  // A fisher's hut, nets drying on poles, and a jetty out over the water with a boat.
  const w = 3.0;
  const d = 3.2;
  m.box('planks', w, 2.1, d, [0, 0, -1.2], { tint: '#a89480' });
  m.gable('thatch', w, d, 1.5, [0, 2.1, -1.2], { over: 0.35, thick: 0.2 });
  m.box('dark', 0.8, 1.6, 0.06, [0, 0, -1.2 + d / 2 + 0.01]);
  for (const x of [-2.4, -2.4 + 1.6]) m.cyl('bark', 0.05, 0.06, 2.0, [x, 0, -0.6], { seg: 5 });
  const net = new THREE.PlaneGeometry(1.5, 1.4, 6, 6);
  net.translate(0, 1.1, 0);
  m.add('dark', net, { at: [-1.6, 0, -0.6], tint: '#605040' });
  // Jetty: planks on piles, out along +z.
  for (let k = 0; k < 4; k++) for (const x of [-0.6, 0.6]) m.cyl('bark', 0.1, 0.1, 2.6, [x, -1.6, 1.2 + k * 1.4], { seg: 6 });
  m.box('planks', 1.6, 0.14, 5.6, [0, 0.4, 3.3], { tint: '#b8a490' });
  m.add('planks', new THREE.CylinderGeometry(0.6, 0.6, 3.0, 10, 1, true, Math.PI / 2, Math.PI), { at: [1.6, 0.25, 4.6], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.5], tint: '#8a6a50' });
  for (let k = 0; k < 3; k++) m.box('planks', 0.4, 0.25, 0.3, [-0.5 + k * 0.3, 0.55, 1.6], { tint: '#c0a888' });
}

function stable(m) {
  // A long low stable with open stalls, hay racks, a cart and a paddock.
  const w = 3.6;
  const d = 7.6;
  m.box('planks', w, 2.2, 0.15, [0, 0, -w / 2], { rot: [0, Math.PI / 2, 0], scale: [d / w, 1, 1], tint: '#9a8470' });
  m.box('planks', 0.15, 2.2, d, [-w / 2, 0, 0], { tint: '#9a8470' });
  m.box('planks', 0.15, 2.2, d, [w / 2, 0, 0], { tint: '#9a8470' });
  m.box('planks', w, 2.2, 0.15, [0, 0, -d / 2], { tint: '#9a8470' });
  for (let k = 1; k < 4; k++) m.box('planks', w - 0.3, 1.4, 0.1, [0, 0, -d / 2 + (k * d) / 4], { tint: '#b09a84' });
  for (let k = 0; k <= 4; k++) m.cyl('bark', 0.1, 0.1, 2.3, [w / 2, 0, -d / 2 + (k * d) / 4], { seg: 6 });
  m.gable('thatch', w + 1.2, d, 1.6, [-0.6, 2.2, 0], { over: 0.4, thick: 0.22, ry: 0 });
  m.add('hay', new THREE.SphereGeometry(0.55, 8, 5, 0, TAU, 0, Math.PI / 2), { at: [-1, 0, -2], uv: 'wrap', wrap: [3, 1], scale: [1.2, 0.6, 1] });
  // Paddock fence in front.
  for (let k = 0; k < 7; k++) m.cyl('bark', 0.05, 0.06, 1.1, [w / 2 + 3.4, 0, -3 + k], { seg: 5 });
  for (let k = 0; k < 5; k++) m.cyl('bark', 0.05, 0.06, 1.1, [w / 2 + 0.2 + k * 0.8, 0, -3.2], { seg: 5 });
  for (const y of [0.45, 0.9]) {
    m.box('planks', 0.05, 0.07, 6.2, [w / 2 + 3.4, y, 0], { tint: '#c8b8a0' });
    m.box('planks', 3.3, 0.07, 0.05, [w / 2 + 1.75, y, -3.2], { tint: '#c8b8a0' });
  }
  m.box('planks', 1.2, 0.45, 2.0, [w / 2 + 1.5, 0.45, 2.6]);
  for (const z of [2.0, 3.2]) m.cyl('planks', 0.45, 0.45, 0.1, [w / 2 + 2.15, 0.45, z], { seg: 10, rot: [0, 0, Math.PI / 2] });
}

function graveyard(m) {
  // A churchyard: a low stone wall, a lych-gate, rows of headstones and a yew.
  const s = 9.4;
  const r = seeded(33);
  for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(ry);
    const n = Math.sin(ry);
    if (ry === 0) {
      for (const sx of [-1, 1]) m.box('rubble', s / 2 - 1.0, 0.9, 0.45, [sx * (s / 4 + 0.5), 0, s / 2], { tint: '#d0c8c0' });
      continue;
    }
    m.box('rubble', s, 0.9, 0.45, [n * (s / 2), 0, c * (s / 2)], { rot: [0, ry, 0], tint: '#d0c8c0' });
  }
  for (const x of [-0.9, 0.9]) m.box('bark', 0.18, 2.4, 0.18, [x, 0, s / 2]);
  m.gable('slate', 2.2, 1.0, 0.8, [0, 2.4, s / 2], { over: 0.15, ry: Math.PI / 2 });
  for (let row = 0; row < 4; row++) {
    for (let k = 0; k < 5; k++) {
      if (r() < 0.2) continue;
      const x = -3.2 + k * 1.6 + (r() - 0.5) * 0.3;
      const z = -3.2 + row * 1.8;
      m.box('stone', 0.6, 0.8 + r() * 0.4, 0.14, [x, 0, z], { rot: [(r() - 0.5) * 0.15, (r() - 0.5) * 0.2, (r() - 0.5) * 0.12], tint: '#c8c4bc' });
    }
  }
  m.cyl('bark', 0.3, 0.4, 2.2, [3.2, 0, -3.4], { seg: 8 });
  m.add('leaf', new THREE.SphereGeometry(2.0, 10, 8), { at: [3.2, 3.4, -3.4], scale: [1, 1.15, 1] });
}

function fountain(m) {
  // An octagonal stone basin, water, and a column with a bowl that spills.
  m.cyl('stone', 2.4, 2.5, 0.75, [0, 0, 0], { seg: 8, open: true });
  m.cyl('stone', 2.15, 2.15, 0.75, [0, 0, 0], { seg: 8, open: true, tint: '#c8c4bc' });
  m.cyl('stone', 2.55, 2.55, 0.14, [0, 0.75, 0], { seg: 8, open: true });
  m.cyl('water', 2.15, 2.15, 0.05, [0, 0.55, 0], { seg: 8 });
  m.cyl('stone', 0.32, 0.4, 2.4, [0, 0, 0], { seg: 10 });
  m.cyl('stone', 0.95, 0.35, 0.4, [0, 2.0, 0], { seg: 12 });
  m.cyl('water', 0.85, 0.85, 0.04, [0, 2.35, 0], { seg: 12 });
  m.cyl('stone', 0.15, 0.2, 0.8, [0, 2.35, 0], { seg: 8 });
  m.cyl('water', 0.9, 0.6, 1.6, [0, 0.6, 0], { seg: 12, open: true });
}

/**
 * A castle of a given level (1 to 5): a curtain wall with corner towers and a
 * gatehouse round a keep. Each level is wider, its walls higher, with more
 * towers, and at the top a great hall, a chapel and a second, taller keep.
 */
function castle(level) {
  return (m) => {
    const R = (2.6 + level * 0.9) * 2.9;
    const half = R * 0.8;
    const wallH = 5.5 + level * 0.9;
    const t = 1.6 + level * 0.15;
    const towerR = 1.6 + level * 0.3;
    const towerH = wallH + 3 + level * 0.4;
    // Curtain walls with a walk and battlements; the front has a gap for the gatehouse.
    for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(ry);
      const n = Math.sin(ry);
      const front = ry === 0;
      const pieces = front ? [[-half / 2 - 1.8, half - 3.6], [half / 2 + 1.8, half - 3.6]] : [[0, half * 2]];
      for (const [off, len] of pieces) {
        const at = [n * half + c * off, -2, c * half - n * off];
        m.box('stone', len, wallH + 2, t, at, { rot: [0, ry, 0] });
        m.crenels('stone', len, 0.5, [at[0] + n * (t / 2 - 0.25), wallH, at[2] + c * (t / 2 - 0.25)], { ry });
      }
    }
    // Towers at the corners and, from level 3, along the sides.
    const towers = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    if (level >= 3) towers.push([0, -1], [-1, 0], [1, 0]);
    for (const [x, z] of towers) {
      const tx = x * half;
      const tz = z * half;
      m.cyl('stone', towerR, towerR + 0.2, towerH + 2, [tx, -2, tz], { seg: 16 });
      m.cyl('stone', towerR + 0.25, towerR + 0.25, 0.4, [tx, towerH, tz], { seg: 16 });
      if (level >= 2) m.cone('slate', towerR + 0.45, 3 + level * 0.4, [tx, towerH + 0.4, tz], { seg: 16, thick: 0.12 });
      else m.ring('stone', towerR + 0.05, [tx, towerH + 0.4, tz], { n: 10, t: 0.45 });
      for (let k = 0; k < 2; k++) m.box('dark', 0.25, 0.9, 0.1, [tx + Math.sin(k * 2.4 + x) * (towerR + 0.11), wallH * 0.5 + k * 2, tz + Math.cos(k * 2.4 + z) * (towerR + 0.11)], { rot: [0, k * 2.4 + x, 0] });
    }
    // Gatehouse with its two drum towers and a portcullis.
    const gz = half;
    for (const x of [-2.6, 2.6]) {
      m.cyl('stone', 1.9 + level * 0.1, 2.1 + level * 0.1, towerH + 3, [x, -2, gz + 0.6], { seg: 14 });
      m.ring('stone', 1.95 + level * 0.1, [x, towerH + 1, gz + 0.6], { n: 10, t: 0.45 });
    }
    m.box('stone', 3.6, 3.4, t + 1.6, [0, wallH - 2.4, gz + 0.3]);
    m.crenels('stone', 3.6, 0.5, [0, wallH + 1, gz + 0.3 + (t + 1.6) / 2 - 0.25]);
    m.box('dark', 2.4, wallH - 2.4, t + 1.7, [0, 0, gz + 0.3]);
    m.box('iron', 2.3, 1.4, 0.12, [0, wallH - 3.8, gz + 0.3 + (t + 1.7) / 2]);
    // The keep, set toward the back, larger with each level.
    const ks = 6.6 + level * 0.9;
    const kh = 10 + level * 1.6;
    const kz = -half * 0.35;
    m.box('stone', ks, kh, ks, [0, -1, kz]);
    m.box('stone', ks + 0.6, 0.5, ks + 0.6, [0, kh - 1, kz]);
    for (const ry of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const c = Math.cos(ry);
      const n = Math.sin(ry);
      m.crenels('stone', ks - 2, 0.5, [n * (ks / 2 + 0.05), kh - 0.5, kz + c * (ks / 2 + 0.05)], { ry });
      for (let k = 0; k < 2; k++) m.box('dark', 0.5, 1.2, 0.1, [n * (ks / 2 + 0.01) + c * (k - 0.5) * 2.4, 4 + k * 3, kz + c * (ks / 2 + 0.01) - n * (k - 0.5) * 2.4], { rot: [0, ry, 0] });
    }
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      m.cyl('stone', 1.2 + level * 0.1, 1.3 + level * 0.1, kh + 2.4, [(x * ks) / 2, -1, kz + (z * ks) / 2], { seg: 12 });
      m.cone('slate', 1.6 + level * 0.1, 3.2, [(x * ks) / 2, kh + 1.4, kz + (z * ks) / 2], { seg: 12, thick: 0.12 });
    }
    m.cyl('bark', 0.08, 0.08, 4.5, [0, kh - 0.5, kz], { seg: 6 });
    m.box('cloth', 1.8, 1.1, 0.03, [0.95, kh + 2.7, kz], { tint: '#8a2a2a' });
    m.box('dark', 1.5, 2.6, 0.1, [0, 0, kz + ks / 2 + 0.02]);
    // A courtyard well, and stores against the wall.
    m.cyl('rubble', 0.7, 0.75, 0.8, [half * 0.5, 0, half * 0.35], { seg: 12, open: true });
    m.box('planks', 4, 2.4, 2.4, [-half * 0.55, 0, half * 0.62]);
    m.gable('slate', 2.4, 4, 1.2, [-half * 0.55, 2.4, half * 0.62], { ry: Math.PI / 2, over: 0.2 });
    if (level >= 2) {
      // A great hall along one side.
      const hl = 6 + level * 1.4;
      m.box('stone', 5, 4.6, hl, [half * 0.55, 0, -half * 0.15]);
      m.gable('slate', 5, hl, 2.8, [half * 0.55, 4.6, -half * 0.15], { over: 0.35, ends: 'stone' });
      for (let k = 0; k < 3; k++) m.box('dark', 0.1, 1.8, 0.6, [half * 0.55 - 2.51, 1.6, -half * 0.15 - hl / 3 + k * (hl / 3)]);
    }
    if (level >= 4) {
      // A chapel and stables in the outer ward.
      m.box('stone', 3.4, 4, 6, [-half * 0.55, 0, -half * 0.2]);
      m.gable('slate', 3.4, 6, 2.4, [-half * 0.55, 4, -half * 0.2], { over: 0.3, ends: 'stone' });
      m.box('stone', 1.2, 2, 1.2, [-half * 0.55, 6, -half * 0.2 + 2.4]);
    }
    if (level >= 5) {
      // A second, taller tower beside the keep: the king's donjon.
      m.cyl('stone', 2.8, 3.1, kh + 9, [ks / 2 + 2.2, -1, kz - 1], { seg: 18 });
      m.ring('stone', 2.9, [ks / 2 + 2.2, kh + 8, kz - 1], { n: 14, t: 0.5 });
      m.cone('slate', 3.3, 6, [ks / 2 + 2.2, kh + 8.4, kz - 1], { seg: 18, thick: 0.15 });
      m.cyl('bark', 0.08, 0.08, 4, [ks / 2 + 2.2, kh + 14, kz - 1], { seg: 6 });
      m.box('cloth', 1.8, 1.1, 0.03, [ks / 2 + 3.15, kh + 16.8, kz - 1], { tint: '#c8a030' });
    }
  };
}

/** Every model made in code, by building type (and a few parts used by the walls). */
export function buildStructures(textures, clipPatch) {
  const mats = makeMaterials(textures, clipPatch);
  const make = (fn) => {
    const m = new Model(mats);
    fn(m);
    return m.build();
  };
  return {
    tent: make(tent),
    rack: make(rack),
    roundhouse: make(roundhouse),
    storehouse: make(storehouse),
    pen: make(pen),
    stones: make(standingStones),
    well: make(well),
    smithy: make(smithy),
    mill: make(windmill),
    millSails: make(sails),
    market: make(market),
    chapel: make(chapel),
    temple: make(temple),
    keep: make(keep),
    palisadeRun: make(palisadeRun),
    palisadeGate: make(palisadeGate),
    wallRun: make(wallRun),
    wallTower: make(wallTower),
    gatehouse: make(gatehouse),
    farmhouse: make(farmhouse),
    barn: make(barn),
    bakery: make(bakery),
    tavern: make(tavern),
    lumbercamp: make(lumbercamp),
    quarry: make(quarry),
    fishery: make(fishery),
    stable: make(stable),
    graveyard: make(graveyard),
    fountain: make(fountain),
    castle1: make(castle(1)),
    castle2: make(castle(2)),
    castle3: make(castle(3)),
    castle4: make(castle(4)),
    castle5: make(castle(5)),
    ...raceStructures(make),
  };
}

/** Where the sails' hub sits on a windmill, in metres. */
export const MILL_HUB = [0, 6.95, 1.85];
