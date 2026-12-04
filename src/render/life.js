// Draws the world's creatures as instanced, painted little figures. Each
// species is one instanced mesh; walking is a bob and sway on the instance.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMaterial, depthMaterialFor } from './materials.js';

/** Colour a primitive; tint = 1 lets the instance colour show through. */
function part(geo, hex, tint = 0, tx = 0, ty = 0, tz = 0, sx = 1, sy = 1, sz = 1) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  g.scale(sx, sy, sz);
  g.translate(tx, ty, tz);
  const n = g.attributes.position.count;
  const c = new THREE.Color(hex);
  const col = new Float32Array(n * 3);
  const tin = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    tin[i] = tint;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('tint', new THREE.BufferAttribute(tin, 1));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = (r, detail = 1) => new THREE.IcosahedronGeometry(r, detail);
const cyl = (rt, rb, h, s = 8) => new THREE.CylinderGeometry(rt, rb, h, s);
const cone = (r, h, s = 6) => new THREE.ConeGeometry(r, h, s);

function humanGeometry() {
  const skin = '#e0b48c';
  return mergeGeometries([
    part(box(0.065, 0.2, 0.075), '#4a3a2c', 0, -0.045, 0.1, 0),
    part(box(0.065, 0.2, 0.075), '#4a3a2c', 0, 0.045, 0.1, 0),
    part(cyl(0.075, 0.115, 0.24, 8), '#ffffff', 1, 0, 0.31, 0),
    part(cyl(0.118, 0.118, 0.035, 8), '#5b4330', 0, 0, 0.23, 0),
    part(box(0.05, 0.19, 0.06), '#ffffff', 1, -0.115, 0.32, 0, 1, 1, 1),
    part(box(0.05, 0.19, 0.06), '#ffffff', 1, 0.115, 0.32, 0, 1, 1, 1),
    part(ball(0.082, 1), skin, 0, 0, 0.5, 0),
    part(ball(0.088, 1), '#4b3424', 0, 0, 0.53, -0.012, 1, 0.75, 1),
  ]);
}

function sheepGeometry() {
  const dark = '#2f2a28';
  return mergeGeometries([
    part(ball(0.17, 1), '#ffffff', 1, 0, 0.25, 0, 1.05, 0.85, 1.4),
    part(ball(0.09, 1), '#ffffff', 1, 0, 0.33, 0.12, 1, 0.8, 1),
    part(box(0.1, 0.11, 0.14), dark, 0, 0, 0.29, 0.27),
    part(box(0.12, 0.03, 0.05), dark, 0, 0, 0.32, 0.23),
    part(box(0.04, 0.15, 0.04), dark, 0, -0.08, 0.075, 0.13),
    part(box(0.04, 0.15, 0.04), dark, 0, 0.08, 0.075, 0.13),
    part(box(0.04, 0.15, 0.04), dark, 0, -0.08, 0.075, -0.13),
    part(box(0.04, 0.15, 0.04), dark, 0, 0.08, 0.075, -0.13),
  ]);
}

function deerGeometry() {
  const leg = '#6a4a30';
  const antler = '#d8c7a4';
  return mergeGeometries([
    part(ball(0.15, 1), '#ffffff', 1, 0, 0.42, 0, 0.75, 0.72, 1.6),
    part(box(0.07, 0.22, 0.08), '#ffffff', 1, 0, 0.57, 0.2, 1, 1, 1),
    part(box(0.09, 0.09, 0.17), '#ffffff', 1, 0, 0.68, 0.26),
    part(box(0.05, 0.04, 0.05), '#2a2020', 0, 0, 0.67, 0.36),
    part(cone(0.03, 0.07, 4), '#f3ece0', 0, 0, 0.46, -0.24, 1, 1, 1),
    part(box(0.035, 0.3, 0.035), leg, 0, -0.06, 0.15, 0.15),
    part(box(0.035, 0.3, 0.035), leg, 0, 0.06, 0.15, 0.15),
    part(box(0.035, 0.3, 0.035), leg, 0, -0.06, 0.15, -0.15),
    part(box(0.035, 0.3, 0.035), leg, 0, 0.06, 0.15, -0.15),
    part(box(0.02, 0.16, 0.02), antler, 0, -0.04, 0.8, 0.24, 1, 1, 1),
    part(box(0.02, 0.16, 0.02), antler, 0, 0.04, 0.8, 0.24, 1, 1, 1),
    part(box(0.1, 0.02, 0.02), antler, 0, 0, 0.84, 0.25),
  ]);
}

function wolfGeometry() {
  const dark = '#3a3a3e';
  return mergeGeometries([
    part(ball(0.13, 1), '#ffffff', 1, 0, 0.3, 0, 0.85, 0.85, 1.75),
    part(box(0.13, 0.13, 0.15), '#ffffff', 1, 0, 0.37, 0.24),
    part(box(0.07, 0.06, 0.11), '#ffffff', 1, 0, 0.34, 0.35),
    part(box(0.03, 0.03, 0.03), '#151515', 0, 0, 0.36, 0.41),
    part(cone(0.03, 0.07, 4), dark, 0, -0.04, 0.47, 0.22),
    part(cone(0.03, 0.07, 4), dark, 0, 0.04, 0.47, 0.22),
    part(box(0.04, 0.04, 0.2), '#ffffff', 1, 0, 0.33, -0.3),
    part(box(0.04, 0.2, 0.04), dark, 0, -0.06, 0.1, 0.15),
    part(box(0.04, 0.2, 0.04), dark, 0, 0.06, 0.1, 0.15),
    part(box(0.04, 0.2, 0.04), dark, 0, -0.06, 0.1, -0.15),
    part(box(0.04, 0.2, 0.04), dark, 0, 0.06, 0.1, -0.15),
  ]);
}

/** Instance colours: tunics for people, coats for animals (sRGB). */
const PALETTES = {
  human: ['#a8433a', '#3f6a9c', '#c9a13f', '#5b7f3a', '#7d4f8a', '#b8763a', '#d9d2c0', '#405c5e'],
  sheep: ['#f4efe4', '#ece6d8', '#e2dccd', '#f8f5ee', '#5a504a'],
  deer: ['#a86d3e', '#9a6136', '#b57a48'],
  wolf: ['#8d8f96', '#7a7c82', '#a3a3a6', '#5d5f66'],
};

const GEOMETRY = { human: humanGeometry, sheep: sheepGeometry, deer: deerGeometry, wolf: wolfGeometry };

/** Each creature's species walks at its own pace and stride. */
const GAIT = { human: [14, 0.035], sheep: [10, 0.025], deer: [12, 0.04], wolf: [13, 0.035] };

export class CreatureView {
  constructor(world, data, scene) {
    this.world = world;
    this.data = data;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'creatures';
    scene.add(this.group);
    this.material = toonMaterial(
      { vertexColors: true },
      {
        key: 'creatures',
        brushScale: 3,
        grain: 0.04,
        extra: (shader) => {
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
              attribute float tint;`)
            .replace('#include <color_vertex>', `
              vColor.xyz = color.xyz;
              #ifdef USE_INSTANCING_COLOR
                vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, tint);
              #endif`);
        },
      },
    );
    this.depth = depthMaterialFor(this.material);
    this.meshes = {};
    this.track = new Map();
    this.shadows = true;
  }

  setShadows(on) {
    this.shadows = on;
    for (const m of Object.values(this.meshes)) m.castShadow = on;
  }

  meshFor(species, count) {
    let mesh = this.meshes[species];
    if (mesh && mesh.instanceMatrix.count >= count) return mesh;
    const cap = Math.max(64, 2 ** Math.ceil(Math.log2(count + 1)));
    const geo = mesh?.geometry ?? GEOMETRY[species]();
    if (mesh) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    mesh = new THREE.InstancedMesh(geo, this.material, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color());
    mesh.frustumCulled = false;
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = this.depth;
    mesh.count = 0;
    this.meshes[species] = mesh;
    this.group.add(mesh);
    return mesh;
  }

  update(dt) {
    const bySpecies = {};
    for (const c of this.world.creatures) (bySpecies[c.species] ??= []).push(c);
    const seen = new Set();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const col = new THREE.Color();
    for (const species of Object.keys(GEOMETRY)) {
      const list = bySpecies[species] ?? [];
      const mesh = list.length ? this.meshFor(species, list.length) : this.meshes[species];
      if (!mesh) continue;
      const [rate, bob] = GAIT[species];
      const pal = PALETTES[species];
      list.forEach((c, k) => {
        seen.add(c.id);
        let t = this.track.get(c.id);
        if (!t) {
          t = { x: c.x, z: c.z, phase: Math.random() * 6, moving: 0, born: 0 };
          this.track.set(c.id, t);
        }
        const moved = Math.hypot(c.x - t.x, c.z - t.z);
        t.x = c.x;
        t.z = c.z;
        t.moving += ((moved > 1e-4 ? 1 : 0) - t.moving) * Math.min(1, dt * 8);
        t.phase += dt * rate * t.moving;
        t.born = Math.min(1, t.born + dt * 3);
        const y = this.data.heightAt(c.x, c.z);
        const hop = Math.abs(Math.sin(t.phase)) * bob * t.moving;
        e.set(0, c.dir, Math.sin(t.phase) * 0.08 * t.moving);
        q.setFromEuler(e);
        const young = c.age < 360 ? 0.6 + (c.age / 360) * 0.4 : 1;
        const k2 = young * (0.95 + (c.seed % 100) / 1000) * t.born;
        p.set(c.x, y + hop, c.z);
        s.setScalar(k2);
        m.compose(p, q, s);
        mesh.setMatrixAt(k, m);
        col.set(pal[c.seed % pal.length]);
        mesh.setColorAt(k, col);
      });
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if (this.track.size > seen.size + 64) {
      for (const id of this.track.keys()) if (!seen.has(id)) this.track.delete(id);
    }
  }

  dispose() {
    for (const m of Object.values(this.meshes)) {
      m.geometry.dispose();
      m.dispose();
    }
    this.scene.remove(this.group);
    this.material.dispose();
  }
}
