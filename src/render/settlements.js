// Settlements on the land, from camps to cities: tents, roundhouses, granaries,
// standing stones, wells, workshops, palisades and stone walls made in code
// (structures.js), and timber and stone houses from the Medieval Village kit
// (see CREDITS.md). Buildings rise wall by wall as they are built; abandoned
// ones stand roofless and broken. Far away, simple blocks stand in for the
// kit houses. Names float over each settlement, chimneys smoke and windmill
// sails turn.
import * as THREE from 'three';
import { assetUrl } from '../build.js';
import { loadEmbeddedGltf } from './embedded.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { litMaterial } from './materials.js';
import { BUILDINGS, Tier, TIERS, bannerOf, rankOf, radiusOf, benchesOf } from '../sim/settlements.js';
import { buildStructures, loadStructureTextures, MILL_HUB } from './structures.js';
import { sharedUniforms } from './shaders.js';
import { hash2 } from '../sim/rng.js';

/** Kit metres to world units: people are 0.62 tall, about 1.8 m. */
const KIT_SCALE = 0.345;
/** Chimney tops in kit metres, for smoke. */
const CHIMNEYS = { cottage: [1.05, 6.1, -0.9], longhouse: [-1.05, 6.0, -1.6], townhouse: [1.05, 8.9, 1.6], hall: [1.6, 6.6, -2.2], roundhouse: [0, 5.2, 0], smithy: [1.2, 6.5, -1.65], tallhouse: [1.05, 12.3, -0.9], guildhall: [2.2, 9.7, -2.6], farmhouse: [1.4, 4.9, -1.9], bakery: [1.0, 5.7, -2.0], tavern: [-1.9, 9.7, -2.7] };
/** Footprints in kit metres [width, depth, wall height, roof height] for far stand-ins. */
const BLOCKS = {
  cottage: [4, 4, 3.1, 3.7, 0],
  stonecot: [4, 4, 3.1, 3.7, 1],
  longhouse: [4, 6, 3.1, 3.7, 0],
  townhouse: [4, 6, 6.2, 3.7, 1],
  hall: [6, 8, 3.1, 4.9, 1],
  tallhouse: [4, 4, 9.3, 3.7, 0],
  guildhall: [6, 8, 6.2, 4.9, 1],
  farmhouse: [4.6, 7.4, 2.9, 2.6, 0],
  barn: [5.8, 8.6, 3.6, 3.8, 0],
  tavern: [6, 7, 5.4, 3, 1],
  stable: [4, 7.6, 2.2, 1.6, 0],
  bakery: [4.2, 4.6, 2.8, 1.9, 1],
};
/** Small things not worth drawing from far away. */
const NEAR_ONLY = new Set(['rack', 'well', 'pen', 'tent', 'graveyard', 'fountain', 'fishery', 'lumbercamp']);
/** Metres of wall a piece covers along the ring. */
const RUN = 2.9;
const NEAR = 150;
const FAR = 520;

let pending = null;

/** Load the packed buildings once: { name: { parts: [{ geometry, material }], height } }. */
export function loadBuildingModels(url = assetUrl('assets/buildings.gltf.json')) {
  pending ??= loadEmbeddedGltf(url)
    .then((gltf) => {
      const mats = new Map();
      const out = {};
      gltf.scene.updateMatrixWorld(true);
      for (const root of gltf.scene.children) {
        const parts = [];
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        const box = new THREE.Box3();
        root.traverse((o) => {
          if (!o.isMesh) return;
          const g = plain(o.geometry);
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
          g.computeBoundingBox();
          box.union(g.boundingBox);
          let m = mats.get(o.material.name);
          if (!m) {
            m = materialsFor(o.material);
            mats.set(o.material.name, m);
          }
          parts.push({ geometry: g, ...m });
        });
        out[root.name] = { parts, height: box.max.y };
      }
      return out;
    })
    .catch((err) => {
      console.warn('Buildings could not be loaded', err);
      return null;
    });
  return pending;
}

/** Dequantised, non-interleaved copy that is simple to transform. */
function plain(src) {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.attributes[name];
    if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  g.setIndex(src.index ? Array.from(src.index.array) : null);
  return g;
}

/** Clip shader: hide everything above a per-instance height, with a ragged edge. */
function clipPatch(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec2 aClip;
      varying vec3 vKit;
      varying vec2 vClip;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vKit = position;
      vClip = aClip;`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vKit;
      varying vec2 vClip;`)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      {
        float edge = vClip.x + (gHash(floor(vKit.xz * 2.2 + floor(vKit.y * 0.6) * 3.1)) - 0.5) * vClip.y;
        if (vKit.y > edge) discard;
      }`);
}

/** A finished and a clipped (being built, or ruined) material from a kit material. */
function materialsFor(src) {
  const glass = /Glass/i.test(src.name);
  const params = {
    map: glass ? null : src.map ?? null,
    normalMap: glass ? null : src.normalMap ?? null,
    roughness: glass ? 0.15 : 0.85,
    metalness: glass ? 0.3 : 0,
    color: glass ? new THREE.Color(0.13, 0.16, 0.22) : src.color.clone().multiplyScalar(1.08),
    side: THREE.DoubleSide,
  };
  const opts = { brushScale: 1.4, grain: 0.03 };
  const material = litMaterial(params, { ...opts, key: `bld:${src.name}` });
  const clipped = litMaterial(params, { ...opts, key: `bld-clip:${src.name}`, extra: clipPatch });
  return { material, clipped };
}

// ---------------------------------------------------------------- simple shapes

function coloured(geo, hex, jitter = 0) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = 1 + (hash2(i, n, 7) - 0.5) * jitter;
    col[i * 3] = c.r * v;
    col[i * 3 + 1] = c.g * v;
    col[i * 3 + 2] = c.b * v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo.index ? geo.toNonIndexed() : geo;
}

/** A hide tent on three poles, about twice a person's height. */
function tentGeometry() {
  const parts = [];
  const cover = new THREE.ConeGeometry(0.56, 1.0, 9, 3, true);
  cover.translate(0, 0.5, 0);
  // Painted band and a darker hem.
  const p = cover.attributes.position;
  const col = new Float32Array(p.count * 3);
  const hide = new THREE.Color('#c8ab82');
  const band = new THREE.Color('#9b4a2f');
  const hem = new THREE.Color('#6e5238');
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    c.copy(y < 0.12 ? hem : y > 0.42 && y < 0.6 ? band : hide).multiplyScalar(0.92 + hash2(i, 3, 5) * 0.16);
    col.set([c.r, c.g, c.b], i * 3);
  }
  cover.setAttribute('color', new THREE.BufferAttribute(col, 3));
  parts.push(cover.toNonIndexed());
  // The door: a dark flap on the front.
  const doorG = new THREE.PlaneGeometry(0.28, 0.46);
  doorG.translate(0, 0.23, 0.5);
  doorG.rotateX(-0.48);
  parts.push(coloured(doorG, '#3a2a1e'));
  for (let k = 0; k < 3; k++) {
    const pole = new THREE.CylinderGeometry(0.018, 0.022, 0.5, 4);
    pole.translate(0, 0.25, 0);
    pole.rotateZ(0.32);
    pole.rotateY((k / 3) * Math.PI * 2 + 0.3);
    pole.translate(0, 0.86, 0);
    parts.push(coloured(pole, '#5d4630'));
  }
  return mergeGeometries(parts);
}

/** Stones in a ring around a few logs. */
function hearthGeometry() {
  const parts = [];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const s = new THREE.DodecahedronGeometry(0.075, 0);
    s.scale(1, 0.65, 1);
    s.translate(Math.cos(a) * 0.22, 0.03, Math.sin(a) * 0.22);
    parts.push(coloured(s, '#8b857c', 0.25));
  }
  for (let k = 0; k < 3; k++) {
    const log = new THREE.CylinderGeometry(0.025, 0.03, 0.3, 5);
    log.rotateZ(Math.PI / 2 - 0.35);
    log.rotateY((k / 3) * Math.PI * 2);
    log.translate(0, 0.06, 0);
    parts.push(coloured(log, '#4a3526', 0.2));
  }
  return mergeGeometries(parts);
}

/** Stacked timber and crates beside a building going up. */
function lumberGeometry() {
  const parts = [];
  for (let row = 0; row < 3; row++) {
    for (let k = 0; k < 4 - row; k++) {
      const log = new THREE.CylinderGeometry(0.045, 0.045, 0.62, 6);
      log.rotateX(Math.PI / 2);
      log.translate((k - (3 - row) / 2) * 0.095, 0.045 + row * 0.08, 0);
      parts.push(coloured(log, '#8a6a46', 0.2));
    }
  }
  const crate = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  crate.translate(0.32, 0.1, 0.12);
  parts.push(coloured(crate, '#a07a4c', 0.1));
  return mergeGeometries(parts);
}

/** A plain block with a pitched roof, for buildings far away. */
function blockGeometry([w, d, wall, roof, stone]) {
  const parts = [];
  const body = new THREE.BoxGeometry(w, wall, d);
  body.translate(0, wall / 2, 0);
  parts.push(coloured(body, stone ? '#9a9184' : '#d9c8a6', 0.12));
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2 - 0.5, 0), new THREE.Vector2(w / 2 + 0.5, 0), new THREE.Vector2(0, roof)]);
  const r = new THREE.ExtrudeGeometry(shape, { depth: d + 0.6, bevelEnabled: false });
  r.translate(0, wall - 0.3, -d / 2 - 0.3);
  parts.push(coloured(r, '#b4553b', 0.12));
  return mergeGeometries(parts);
}

/** Seat height, and how far behind the sitter's feet the seat is, in world units. */
export const SEAT_H = 0.155;
export const SEAT_BACK = 0.06;

/** A plank bench for two, its sitters looking along +z. */
function benchGeometry() {
  const parts = [];
  const seat = new THREE.BoxGeometry(0.5, 0.025, 0.12);
  seat.translate(0, SEAT_H - 0.0125, -SEAT_BACK);
  parts.push(coloured(seat, '#8c6a46', 0.15));
  for (const x of [-0.2, 0.2]) {
    const leg = new THREE.BoxGeometry(0.03, SEAT_H - 0.025, 0.1);
    leg.translate(x, (SEAT_H - 0.025) / 2, -SEAT_BACK);
    parts.push(coloured(leg, '#6a4e34', 0.15));
  }
  return mergeGeometries(parts);
}

/** A log rolled up to the fire to sit on. */
function logGeometry() {
  const log = new THREE.CylinderGeometry(0.075, 0.085, 0.56, 7);
  log.rotateZ(Math.PI / 2);
  log.translate(0, SEAT_H - 0.075, -SEAT_BACK);
  return coloured(log, '#6b4c33', 0.25);
}

// ---------------------------------------------------------------- batches

/** One instanced mesh that grows as needed. */
class Batch {
  constructor(geometry, material, { shadows = true, clip = false } = {}) {
    this.geometry = geometry;
    this.material = material;
    this.shadows = shadows;
    this.clip = clip;
    this.mesh = null;
    this.cap = 0;
    this.n = 0;
  }

  ensure(scene, n) {
    if (n <= this.cap && this.mesh) return;
    this.cap = Math.max(8, Math.ceil(n * 1.5));
    this.mesh?.removeFromParent();
    this.mesh?.dispose();
    let g = this.geometry;
    if (this.clip) {
      // Share the vertex buffers, but carry our own clip heights.
      g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(this.geometry.attributes)) g.setAttribute(k, a);
      g.setIndex(this.geometry.index);
      this.aClip = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 2), 2);
      g.setAttribute('aClip', this.aClip);
    }
    const mesh = new THREE.InstancedMesh(g, this.material, this.cap);
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.mesh = mesh;
    scene.add(mesh);
  }

  begin() {
    this.n = 0;
  }

  push(matrix, clip = null, colour = null) {
    const k = this.n++;
    this.mesh.setMatrixAt(k, matrix);
    if (clip && this.aClip) this.aClip.setXY(k, clip[0], clip[1]);
    if (colour) this.mesh.setColorAt(k, colour);
  }

  end() {
    if (!this.mesh) return;
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (this.aClip) this.aClip.needsUpdate = true;
  }

  dispose() {
    this.mesh?.removeFromParent();
    this.mesh?.dispose();
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const WHITE = new THREE.Color(1, 1, 1);
const RUIN = new THREE.Color(0.62, 0.58, 0.54);
const _c = new THREE.Color();

export class SettlementView {
  constructor(view) {
    this.view = view;
    this.scene = view.scene;
    this.models = null;
    this.dirty = true;
    this.timer = 0;
    this.shadows = true;
    const simple = litMaterial({ vertexColors: true }, { key: 'settle-simple', brushScale: 1.2, grain: 0.06 });
    this.simple = simple;
    this.tents = new Batch(tentGeometry(), simple);
    this.hearths = new Batch(hearthGeometry(), simple);
    this.lumber = new Batch(lumberGeometry(), simple);
    this.benches = new Batch(benchGeometry(), simple);
    this.logs = new Batch(logGeometry(), simple);
    this.blocks = {};
    for (const [k, b] of Object.entries(BLOCKS)) this.blocks[k] = new Batch(blockGeometry(b), simple);
    /** Per model (kit house or one made in code): { height, full: [Batch], clipped: [Batch] }. */
    this.kit = {};
    this.mills = [];
    this.labels = new Map();
    this.labelRoot = document.createElement('div');
    this.labelRoot.id = 'labels';
    view.canvas.after(this.labelRoot);
    const adopt = (models) => {
      for (const [name, model] of Object.entries(models)) {
        this.kit[name] = {
          height: model.height,
          full: model.parts.map((p) => new Batch(p.geometry, p.material)),
          clipped: model.parts.map((p) => new Batch(p.geometry, p.clipped, { shadows: false, clip: true })),
        };
      }
      this.dirty = true;
    };
    loadBuildingModels().then((m) => {
      if (!m) return;
      this.models = m;
      adopt(m);
    });
    // Models made in code work without their textures too, in plain colours.
    loadStructureTextures().then((tex) => adopt(buildStructures(tex, clipPatch)));
  }

  setShadows(on) {
    this.shadows = on;
    this.dirty = true;
  }

  get world() {
    return this.view.world;
  }

  /** Lowest ground under a footprint, so no corner floats. */
  groundUnder(x, z, r) {
    const d = this.view.data;
    let lo = d.heightAt(x, z);
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, -r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, r * 0.7]]) {
      lo = Math.min(lo, d.heightAt(x + dx, z + dz));
    }
    return lo;
  }

  allBatches() {
    const all = [this.tents, this.hearths, this.lumber, this.benches, this.logs, ...Object.values(this.blocks)];
    for (const k of Object.values(this.kit)) all.push(...k.full, ...k.clipped);
    return all;
  }

  /** A people's own model of a kind of building, or the common one. */
  raceKit(race, key) {
    return (race && race !== 'human' && this.kit[`${race}:${key}`]) || this.kit[key];
  }

  /** Jobs for one model: whole, or clipped while building or in ruins. */
  modelJobs(jobs, kit, b, y, ruin, extra = {}) {
    if (b.built >= 1 && !ruin) {
      for (const p of kit.full) jobs.push([p, b, y, KIT_SCALE, false, null, extra.matrix]);
      return;
    }
    const clip = ruin
      ? [kit.height * (0.38 + hash2(Math.round(b.x * 7), Math.round(b.z * 7), 9) * 0.2), 2.6]
      : [Math.max(0.05, b.built) * (kit.height + 0.5), b.built < 0.98 ? 0.35 : 0];
    for (const p of kit.clipped) jobs.push([p, b, y, KIT_SCALE, ruin, clip, extra.matrix]);
  }

  /** A wall along its line: runs of palisade or stone between towers, open where cliffs or water guard it, with gates where the streets pass. */
  lineJobs(jobs, b, ruin, cam, race = null) {
    const stone = b.type === 'walls';
    const run = this.raceKit(race, stone ? 'wallRun' : 'palisadeRun');
    const gate = this.raceKit(race, stone ? 'gatehouse' : 'palisadeGate');
    const tower = stone ? this.raceKit(race, 'wallTower') : null;
    if (!run || !gate) return;
    const world = this.world;
    const pts = b.line;
    const N = pts.length;
    const unit = RUN * KIT_SCALE;
    const gates = b.gates ?? [];
    const gateHalf = stone ? 2.4 : 1.5;
    const place = (kit, x, z, tx, tz, scaleX = 1) => {
      if (!world.inBounds(Math.round(x), Math.round(z)) || world.height[Math.round(z) * world.width + Math.round(x)] <= 0.05) return;
      if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > FAR * FAR) return;
      const y = this.groundUnder(x, z, 0.4) - 0.05;
      // The model runs along x with its outside to +z: x against the way the line goes, z outward.
      const m = new THREE.Matrix4().makeBasis(_v.set(-tx, 0, -tz), _up, new THREE.Vector3(tz, 0, -tx));
      m.scale(_s.set(KIT_SCALE * scaleX, KIT_SCALE, KIT_SCALE));
      m.setPosition(x, y, z);
      this.modelJobs(jobs, kit, { x, z, built: b.built }, y, ruin, { matrix: m });
    };
    const towerAt = new Set();
    for (let k = 0; k < N; k++) {
      const [ax, az] = pts[k];
      const [bx, bz] = pts[(k + 1) % N];
      const L = Math.hypot(bx - ax, bz - az);
      if (b.skip?.[k] || L < 0.01) continue;
      const tx = (bx - ax) / L;
      const tz = (bz - az) / L;
      const n = Math.max(1, Math.round(L / unit));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        if (gates.some((g) => Math.hypot(g.x - x, g.z - z) < gateHalf)) continue;
        place(run, x, z, tx, tz, L / n / unit * 1.04);
      }
      // Towers at every few corners, and where the wall ends against a cliff or water.
      const end = b.skip?.[(k + 1) % N] || b.skip?.[(k + N - 1) % N];
      if (tower && (k % 4 === 0 || end) && !gates.some((g) => Math.hypot(g.x - ax, g.z - az) < gateHalf + 1.2)) towerAt.add(k);
      if (!tower && end) towerAt.add(k);
    }
    for (const k of towerAt) {
      const [x, z] = pts[k];
      if (tower) place(tower, x, z, 1, 0);
    }
    for (const g of gates) {
      const [ax, az] = pts[g.k];
      const [bx, bz] = pts[(g.k + 1) % N];
      const L = Math.hypot(bx - ax, bz - az) || 1;
      place(gate, g.x, g.z, (bx - ax) / L, (bz - az) / L);
    }
  }

  /** A wall around a settlement: runs of palisade or stone, gates, and towers. */
  ringJobs(jobs, b, ruin, cam, race = null) {
    if (b.line) return this.lineJobs(jobs, b, ruin, cam, race);
    const stone = b.type === 'walls';
    const run = this.raceKit(race, stone ? 'wallRun' : 'palisadeRun');
    const gate = this.raceKit(race, stone ? 'gatehouse' : 'palisadeGate');
    const tower = stone ? this.raceKit(race, 'wallTower') : null;
    if (!run || !gate) return;
    const world = this.world;
    const R = b.ring;
    const unit = RUN * KIT_SCALE;
    const n = Math.max(8, Math.round((Math.PI * 2 * R) / unit));
    const chord = 2 * R * Math.sin(Math.PI / n);
    const gates = b.gates ?? [];
    const gateHalf = (stone ? 2.3 : 1.4) / R;
    const towerHalf = 0.9 / R;
    const angDiff = (a, c) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c)));
    // Towers spaced round the ring, away from the gates.
    const towers = [];
    if (tower) {
      const every = Math.max(5, Math.round(n / Math.max(4, Math.round(n / 9))));
      for (let k = 0; k < n; k += every) {
        const a = ((k + 0.5) / n) * Math.PI * 2;
        if (gates.every((g) => angDiff(a, g) > gateHalf + towerHalf * 2)) towers.push(a);
      }
    }
    const place = (kit, a, scaleX = 1) => {
      const x = b.x + Math.cos(a) * R;
      const z = b.z + Math.sin(a) * R;
      if (!world.inBounds(Math.round(x), Math.round(z)) || world.height[Math.round(z) * world.width + Math.round(x)] <= 0.05) return;
      if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > FAR * FAR) return;
      const y = this.groundUnder(x, z, 0.4) - 0.05;
      const m = new THREE.Matrix4().makeBasis(
        _v.set(Math.sin(a), 0, -Math.cos(a)),
        _up,
        new THREE.Vector3(Math.cos(a), 0, Math.sin(a)),
      );
      m.scale(_s.set(KIT_SCALE * scaleX, KIT_SCALE, KIT_SCALE));
      m.setPosition(x, y, z);
      this.modelJobs(jobs, kit, { x, z, built: b.built }, y, ruin, { matrix: m });
    };
    for (let k = 0; k < n; k++) {
      const a = ((k + 0.5) / n) * Math.PI * 2;
      if (gates.some((g) => angDiff(a, g) < gateHalf)) continue;
      if (towers.some((t) => angDiff(a, t) < towerHalf)) continue;
      place(run, a, chord / unit);
    }
    for (const g of gates) place(gate, g);
    for (const t of towers) place(tower, t);
  }

  rebuild() {
    const world = this.world;
    const cam = this.view.camera.position;
    const all = this.allBatches();
    // Count first, so each batch is large enough.
    const want = new Map(all.map((b) => [b, 0]));
    const jobs = [];
    const hearthFires = [];
    const chimneys = [];
    this.mills = [];
    for (const s of world.settlements) {
      const ruin = s.tier === Tier.RUIN;
      const race = s.race && s.race !== 'human' ? s.race : null;
      for (const b of s.buildings) {
        const def = BUILDINGS[b.type];
        if (!def) continue;
        if (def.ring) {
          this.ringJobs(jobs, b, ruin, cam, race);
          continue;
        }
        const d2 = (b.x - cam.x) ** 2 + (b.z - cam.z) ** 2;
        if (d2 > FAR * FAR) continue;
        const near = d2 < NEAR * NEAR;
        const y = this.groundUnder(b.x, b.z, radiusOf(b) * 0.75) - 0.04;
        if (!ruin && b.built >= 1 && d2 < NEAR * NEAR) {
          // Logs round the fire, benches by the well, the fountain and the tavern door.
          const seats = b.type === 'campfire' ? this.logs : this.benches;
          for (const [x, z, rot] of benchesOf(b)) jobs.push([seats, { x, z, rot }, this.view.data.heightAt(x, z), 1]);
        }
        if (b.type === 'campfire') {
          jobs.push([this.hearths, b, y, 1]);
          if (!ruin && d2 < NEAR * NEAR * 2) hearthFires.push({ x: b.x, y: y + 0.05, z: b.z, size: 1 });
          continue;
        }
        const key = b.type === 'castle' ? `castle${b.level ?? 1}` : b.type;
        // Elves, dwarves and orcs build in their own way; the far stand-ins are human houses, so not for them.
        const own = race ? this.kit[`${race}:${key}`] : null;
        const kit = own || this.kit[key];
        if (b.type === 'tent' && !kit) {
          if (b.built >= 1 || b.built > 0.3) jobs.push([this.tents, b, y, Math.min(1, 0.4 + b.built * 0.6)]);
          if (b.built < 1) jobs.push([this.lumber, { ...b, x: b.x + 0.55, rot: b.rot + 1 }, y, 1]);
          continue;
        }
        if (!near && NEAR_ONLY.has(b.type)) continue;
        if (!kit || (!near && !own && this.blocks[b.type])) {
          if ((b.built >= 1 || ruin) && this.blocks[b.type]) jobs.push([this.blocks[b.type], b, y, KIT_SCALE, ruin]);
          continue;
        }
        this.modelJobs(jobs, kit, b, y, ruin);
        if (b.built >= 1 && !ruin && !own) {
          const top = CHIMNEYS[b.type];
          if (top && d2 < 120 * 120) {
            _v.set(top[0], top[1], top[2]).multiplyScalar(KIT_SCALE).applyAxisAngle(_up, b.rot);
            chimneys.push({ x: b.x + _v.x, y: y + _v.y, z: b.z + _v.z, seed: hash2(Math.round(b.x * 10), Math.round(b.z * 10), 5) });
          }
          if (b.type === 'smithy' && d2 < NEAR * NEAR && this.isWorked(b)) {
            _v.set(1.0, 1.0, -0.8).multiplyScalar(KIT_SCALE).applyAxisAngle(_up, b.rot);
            hearthFires.push({ x: b.x + _v.x, y: y + _v.y, z: b.z + _v.z, size: 0.45 });
          }
          if (b.type === 'mill' && this.kit.millSails) this.mills.push({ x: b.x, y, z: b.z, rot: b.rot, seed: hash2(Math.round(b.x), Math.round(b.z), 3) });
        } else if (!ruin && b.built < 1 && near) {
          const r = radiusOf(b) + 0.45;
          jobs.push([this.lumber, { x: b.x + Math.cos(b.rot + 2.2) * r, z: b.z + Math.sin(b.rot + 2.2) * r, rot: b.rot }, y, 1]);
        }
      }
    }
    if (this.kit.millSails) for (const p of this.kit.millSails.full) want.set(p, this.mills.length);
    for (const [batch] of jobs) want.set(batch, want.get(batch) + 1);
    for (const [batch, n] of want) {
      if (n) batch.ensure(this.scene, n);
      batch.begin();
    }
    for (const [batch, b, y, scale, ruin, clip, matrix] of jobs) {
      if (matrix) _m.copy(matrix);
      else {
        _q.setFromAxisAngle(_up, b.rot ?? 0);
        _p.set(b.x, y, b.z);
        _s.setScalar(scale);
        _m.compose(_p, _q, _s);
      }
      _c.copy(ruin ? RUIN : WHITE);
      if (ruin) _c.multiplyScalar(0.85 + hash2(Math.round(b.x * 3), Math.round(b.z * 3), 2) * 0.2);
      batch.push(_m, clip, _c);
    }
    for (const b of all) {
      b.end();
      if (b.mesh) b.mesh.castShadow = this.shadows && b.shadows;
    }
    this.turnSails();
    this.view.effects.fire.hearths = hearthFires;
    this.view.effects.fire.chimneys = chimneys;
  }

  /** Is a workshop in use? */
  isWorked(b) {
    return b.tended !== undefined && this.world.day - b.tended < 16;
  }

  /** Windmill sails turn with the wind. */
  turnSails() {
    const sails = this.kit.millSails;
    if (!sails || !this.mills.length) {
      if (sails) for (const p of sails.full) p.mesh && (p.mesh.count = 0);
      return;
    }
    const t = sharedUniforms.uTime.value;
    for (const p of sails.full) {
      if (!p.mesh) p.ensure(this.scene, this.mills.length);
      p.begin();
    }
    for (const m of this.mills) {
      _q.setFromAxisAngle(_up, m.rot);
      _m.compose(_p.set(m.x, m.y, m.z), _q, _s.setScalar(KIT_SCALE));
      const hub = new THREE.Matrix4().makeTranslation(MILL_HUB[0], MILL_HUB[1], MILL_HUB[2]);
      const spin = new THREE.Matrix4().makeRotationZ(t * 0.6 + m.seed * 6.28);
      _m.multiply(hub).multiply(spin);
      for (const p of sails.full) p.push(_m, null, WHITE);
    }
    for (const p of sails.full) {
      p.end();
      if (p.mesh) p.mesh.castShadow = this.shadows;
    }
  }

  update(dt) {
    const world = this.world;
    if (!world) return;
    this.timer -= dt;
    // The camera moving changes what is near; rebuild now and then.
    const cam = this.view.camera.position;
    const moved = !this.lastCam || Math.hypot(cam.x - this.lastCam.x, cam.z - this.lastCam.z) > 12;
    if ((this.dirty || moved) && this.timer <= 0) {
      this.dirty = false;
      this.timer = 0.25;
      this.lastCam = { x: cam.x, z: cam.z };
      this.rebuild();
    } else if (this.mills.length) this.turnSails();
    this.updateLabels();
  }

  updateLabels() {
    const world = this.world;
    const cam = this.view.camera;
    const rect = this.view.canvas.getBoundingClientRect();
    const seen = new Set();
    for (const s of world.settlements) {
      if (!s.settled) continue;
      seen.add(s.id);
      let el = this.labels.get(s.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'place';
        el.innerHTML = '<b></b><small></small>';
        el.addEventListener('click', () => this.view.controls.lookAt(s.x, s.z));
        this.labelRoot.append(el);
        this.labels.set(s.id, el);
      }
      const ruin = s.tier === Tier.RUIN;
      const text = s.name;
      const sub = ruin ? 'Ruins' : `${TIERS[s.tier]?.name ?? 'Camp'} · ${s.pop}`;
      if (el.dataset.t !== text + sub) {
        el.dataset.t = text + sub;
        el.firstChild.textContent = text;
        el.lastChild.textContent = sub;
        el.style.setProperty('--banner', bannerOf(s));
        el.classList.toggle('ruin', ruin);
      }
      const y = this.view.data.heightAt(s.x, s.z) + [2.6, 3.2, 4.2, 5.2, 6.4][Math.max(0, rankOf(s))];
      _v.set(s.x, y, s.z);
      const dist = _v.distanceTo(cam.position);
      _v.project(cam);
      const show = _v.z < 1 && dist < 700 && dist > 6 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
      el.hidden = !show;
      if (!show) continue;
      const px = (_v.x * 0.5 + 0.5) * rect.width;
      const py = (-_v.y * 0.5 + 0.5) * rect.height;
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.opacity = (dist > 450 ? Math.max(0, 1 - (dist - 450) / 250) : 1).toFixed(2);
    }
    // Armies in the field: who, how many, and what they are about.
    const PHASES = { muster: 'Mustering', march: 'On the march', meet: 'Marching to battle', battle: 'In battle', siege: 'Besieging', home: 'Going home' };
    for (const a of world.armies ?? []) {
      const key = `army${a.id}`;
      seen.add(key);
      let el = this.labels.get(key);
      const side = world.settlements.find((o) => o.id === a.side);
      if (!el) {
        el = document.createElement('div');
        el.className = 'place army';
        el.innerHTML = '<b></b><small></small>';
        el.addEventListener('click', () => this.view.controls.lookAt(a.x, a.z));
        this.labelRoot.append(el);
        this.labels.set(key, el);
      }
      const target = a.phase === 'siege' ? world.settlements.find((o) => o.id === a.target) : null;
      const text = `Army of ${side ? (rankOf(side) >= 5 ? `the ${side.realm ?? side.name}` : side.name) : 'the fallen'}`;
      const sub = `${a.members.length} · ${target ? `Besieging ${target.name}` : PHASES[a.phase] ?? ''}`;
      if (el.dataset.t !== text + sub) {
        el.dataset.t = text + sub;
        el.firstChild.textContent = text;
        el.lastChild.textContent = sub;
        if (side) el.style.setProperty('--banner', bannerOf(side));
        el.classList.toggle('fighting', a.phase === 'battle');
      }
      _v.set(a.x, this.view.data.heightAt(a.x, a.z) + 2.4, a.z);
      const dist = _v.distanceTo(cam.position);
      _v.project(cam);
      const show = _v.z < 1 && dist < 600 && dist > 4 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
      el.hidden = !show;
      if (!show) continue;
      const px = (_v.x * 0.5 + 0.5) * rect.width;
      const py = (-_v.y * 0.5 + 0.5) * rect.height;
      el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.opacity = (dist > 400 ? Math.max(0, 1 - (dist - 400) / 200) : 1).toFixed(2);
    }
    for (const [id, el] of this.labels) {
      if (!seen.has(id)) {
        el.remove();
        this.labels.delete(id);
      }
    }
  }

  dispose() {
    for (const b of this.allBatches()) b.dispose();
    this.labelRoot.remove();
    this.labels.clear();
  }
}
