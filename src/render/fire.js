// Wildfire, drawn: animated flames that climb into the crowns of the trees a
// fire is eating, smaller fires running through the undergrowth, sparks
// carried off on the wind, thick smoke that thins as a blaze dies down, and a
// flickering orange glow on the land around the nearest fires. Everything is
// worked out each frame from the world's fire map; nothing is stored.
import * as THREE from 'three';
import { hash2 } from '../sim/rng.js';
import { WIND } from '../sim/nature.js';
import { plantsInCell } from './flora.js';
import { sharedUniforms } from './shaders.js';

/** Height of each kind of plant at scale 1 (see assets.js and flora.js). */
const HEIGHT = { broadleaf: 2.5, pine: 2.7, snowpine: 2.7, swamptree: 2.9, snag: 2.3, deadtree: 2.3, bush: 0.55, cactus: 1 };

const NOISE = /* glsl */ `
  float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float fNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(fHash(i), fHash(i + vec2(1, 0)), u.x), mix(fHash(i + vec2(0, 1)), fHash(i + vec2(1, 1)), u.x), u.y);
  }
`;

// Camera-facing quads. Flames stay upright; smoke turns fully to the camera.
const VERT = /* glsl */ `
  attribute vec4 aFx;
  uniform float uUpright;
  varying vec2 vUv;
  varying vec4 vFx;
  void main() {
    vUv = uv;
    vFx = aFx;
    vec3 centre = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    float sx = length(instanceMatrix[0].xyz);
    float sy = length(instanceMatrix[1].xyz);
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 up = mix(camUp, vec3(0.0, 1.0, 0.0), uUpright);
    if (uUpright > 0.5) right = normalize(vec3(right.x, 0.0, right.z));
    vec3 p = centre + right * position.x * sx + up * position.y * sy;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

// aFx: (seed, heat, kind: 0 flame / 1 spark, alpha)
const FLAME_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vFx;
  ${NOISE}
  void main() {
    vec2 uv = vUv;
    float seed = vFx.x;
    if (vFx.z > 0.5) {
      // A spark: a hot little dot.
      float d = length(uv - vec2(0.5, 0.5)) * 2.0;
      float a = (1.0 - smoothstep(0.15, 1.0, d)) * vFx.w;
      if (a < 0.01) discard;
      gl_FragColor = vec4(vec3(4.5, 1.7, 0.35) * (1.0 - d * 0.6), a);
      return;
    }
    float t = uTime * (1.5 + fract(seed * 7.13) * 0.9);
    float n = fNoise(vec2(uv.x * 3.0 + seed * 17.0, uv.y * 2.4 - t * 2.6)) * 0.62
            + fNoise(vec2(uv.x * 6.5 - seed * 5.0, uv.y * 5.0 - t * 4.1)) * 0.38;
    float x = (uv.x - 0.5) * 2.0;
    // Tongues of flame sway more toward the tips.
    x += (n - 0.5) * 0.7 * uv.y + sin(t * 1.7 + seed * 9.0) * 0.12 * uv.y * uv.y;
    float y = uv.y;
    float width = sin(clamp(y, 0.0, 1.0) * 2.7 + 0.35) * (1.0 - y * 0.5);
    float body = 1.0 - smoothstep(width * 0.45, width, abs(x));
    float top = 0.55 + n * 0.5;
    body *= smoothstep(0.0, 0.1, y) * (1.0 - smoothstep(top - 0.25, top, y));
    float core = (1.0 - smoothstep(0.0, width * 0.55, abs(x))) * (1.0 - smoothstep(0.05, 0.55, y));
    vec3 deep = vec3(1.4, 0.18, 0.03);
    vec3 orange = vec3(3.4, 1.05, 0.16);
    vec3 yellow = vec3(4.2, 2.9, 1.1);
    vec3 col = mix(deep, orange, smoothstep(0.0, 0.6, body * (1.0 - y * 0.7)));
    col = mix(col, yellow, core);
    float a = body * vFx.w;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col * (0.55 + vFx.y * 0.6), a);
  }
`;

// aFx: (seed, darkness 0 black .. 1 pale, unused, alpha)
const SMOKE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uLight;
  varying vec2 vUv;
  varying vec4 vFx;
  ${NOISE}
  void main() {
    vec2 c = vUv - 0.5;
    float r = length(c) * 2.0;
    float n = fNoise(vUv * 3.2 + vFx.x * 13.0 + uTime * 0.12) * 0.6 + fNoise(vUv * 7.0 - vFx.x * 5.0 - uTime * 0.2) * 0.4;
    float a = (1.0 - smoothstep(0.3 + n * 0.35, 1.0, r)) * vFx.w;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(0.05, 0.045, 0.045), vec3(0.42, 0.40, 0.38), vFx.y);
    // Lit from above, a little warm from the fire below.
    col *= 0.75 + 0.45 * vUv.y + (n - 0.5) * 0.25;
    col += uLight * (1.0 - vUv.y) * 0.15 * (1.0 - vFx.y);
    gl_FragColor = vec4(col, a);
  }
`;

function quads(count, material) {
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const fx = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFx', fx);
  const mesh = new THREE.InstancedMesh(geo, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  return { mesh, fx, n: 0, cap: count };
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function put(batch, x, y, z, w, h, seed, heat, kind, alpha) {
  if (batch.n >= batch.cap) return;
  const k = batch.n++;
  _p.set(x, y, z);
  _s.set(w, h, 1);
  batch.mesh.setMatrixAt(k, _m.compose(_p, _q, _s));
  batch.fx.array[k * 4] = seed;
  batch.fx.array[k * 4 + 1] = heat;
  batch.fx.array[k * 4 + 2] = kind;
  batch.fx.array[k * 4 + 3] = alpha;
}

export class FireView {
  constructor(view) {
    this.view = view;
    const flameMat = new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime, uUpright: { value: 1 } },
      vertexShader: VERT,
      fragmentShader: FLAME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const smokeMat = new THREE.ShaderMaterial({
      uniforms: { uTime: sharedUniforms.uTime, uUpright: { value: 0 }, uLight: { value: new THREE.Color(1.0, 0.45, 0.15) } },
      vertexShader: VERT,
      fragmentShader: SMOKE_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.flames = quads(6000, flameMat);
    this.smoke = quads(2500, smokeMat);
    this.flames.mesh.renderOrder = 3;
    this.smoke.mesh.renderOrder = 2;
    // The glow of the nearest blaze on the land around it.
    this.light = new THREE.PointLight(0xff8a3c, 0, 30, 1.6);
    this.light.castShadow = false;
    view.scene.add(this.flames.mesh, this.smoke.mesh, this.light);
    /** Campfires { x, y, z } and chimney tops { x, y, z, seed }, set by the settlement view. */
    this.hearths = [];
    this.chimneys = [];
    /** Plants of burning cells, looked up once per fire. */
    this.plants = new Map();
    this.prune = 0;
  }

  plantsAt(world, i) {
    let list = this.plants.get(i);
    if (!list) {
      const x = i % world.width;
      const z = (i - x) / world.width;
      list = plantsInCell(world, this.view.data, x, z);
      this.plants.set(i, list);
    }
    return list;
  }

  /** The cell's plants changed (it burnt down a stage): look again. */
  forget(i) {
    this.plants.delete(i);
  }

  update(world, time, dt) {
    const flames = this.flames;
    const smoke = this.smoke;
    flames.n = 0;
    smoke.n = 0;
    const W = world.width;
    const data = this.view.data;
    const cam = this.view.camera.position;
    let lx = 0;
    let lz = 0;
    let ly = 0;
    let lw = 0;
    this.prune -= dt;
    if (this.prune <= 0) {
      // Drop plants of cells that are no longer burning, and refresh the rest
      // now and then as trees char and fall.
      this.plants.clear();
      this.prune = 1.5;
    }
    for (const [i, heat] of world.fires) {
      const x = i % W;
      const z = (i - x) / W;
      const d2 = (x - cam.x) ** 2 + (z - cam.z) ** 2;
      if (d2 > 280 * 280) continue;
      const near = d2 < 110 * 110;
      const fuel = world.flora[i];
      const start = Math.max(fuel, world.regrow.get(i) ?? fuel, 1);
      const left = fuel / start; // how much is still to burn
      const ground = data.heightAt(x, z);
      const h1 = hash2(x, z, 301);
      const h2 = hash2(x, z, 302);
      let top = ground + 0.4;

      // Crown fire: flames all through the canopy of a burning tree.
      for (const it of this.plantsAt(world, i)) {
        const H = (HEIGHT[it.kind] ?? 0) * it.s * (it.grow ?? 1);
        if (H < 0.4) continue;
        const live = it.kind !== 'snag';
        const crown = live ? heat * Math.min(1, left * 1.5) : heat * 0.45;
        if (crown < 0.08) continue;
        const count = near ? (live ? 5 : 2) : 1;
        for (let k = 0; k < count; k++) {
          const a = hash2(x * 7 + k, z * 3, 303) * Math.PI * 2;
          const r = H * (live ? 0.2 : 0.05) * hash2(x + k, z * 5, 304);
          const y = it.y + H * (live ? 0.3 + 0.55 * hash2(x * 3, z + k, 305) : 0.1 + 0.3 * k);
          const size = H * (live ? 0.34 : 0.22) * (0.55 + crown * 0.6) * (0.75 + 0.5 * hash2(x, z + k * 9, 306));
          put(flames, it.x + Math.cos(a) * r, y - size * 0.25, it.z + Math.sin(a) * r, size * 0.8, size * 1.5, h1 * 10 + k, crown, 0, 0.9);
        }
        top = Math.max(top, it.y + H);
        if (near && crown > 0.3) {
          // Sparks, carried off downwind.
          for (let k = 0; k < 3; k++) {
            const seed = hash2(x * 11 + k, z * 13, 307);
            const t = (time * (0.35 + seed * 0.3) + seed * 7) % 1;
            const sx = it.x + WIND.x * t * (1 + WIND.speed * 5) + Math.sin(t * 9 + seed * 20) * 0.35;
            const sz = it.z + WIND.z * t * (1 + WIND.speed * 5) + Math.cos(t * 7 + seed * 30) * 0.35;
            put(flames, sx, it.y + H * 0.7 + t * 5, sz, 0.09, 0.09, seed, 1, 1, (1 - t) * crown);
          }
        }
        lx += it.x * crown;
        lz += it.z * crown;
        ly += (it.y + H * 0.5) * crown;
        lw += near ? crown : 0;
      }

      // The ground fire through grass and undergrowth.
      const low = heat * (0.35 + 0.65 * Math.min(1, fuel / 120));
      const n = near ? 3 : 1;
      for (let k = 0; k < n; k++) {
        const fx = x + (hash2(x * 5 + k, z, 308) - 0.5) * 0.9;
        const fz = z + (hash2(x, z * 5 + k, 309) - 0.5) * 0.9;
        const size = (heat < 0.25 ? 0.18 : 0.3 + low * 0.55) * (0.7 + 0.6 * hash2(x + k, z + k, 310));
        put(flames, fx, data.heightAt(fx, fz) - 0.03, fz, size * 1.1, size * 1.4, h2 * 10 + k * 3, heat, 0, 0.85);
      }
      if (heat < 0.3 && near) {
        // Embers glowing in the ash.
        for (let k = 0; k < 2; k++) {
          const fx = x + (hash2(x * 9 + k, z, 311) - 0.5) * 0.8;
          const fz = z + (hash2(x, z * 9 + k, 312) - 0.5) * 0.8;
          const glow = 0.5 + 0.5 * Math.sin(time * 3 + k * 2 + h1 * 9);
          put(flames, fx, data.heightAt(fx, fz) + 0.02, fz, 0.12, 0.12, h1, 1, 1, 0.4 + glow * 0.5);
        }
      }

      // Smoke: thick and black over a crown fire, thin and pale as it dies.
      if (hash2(x, z, 313) < (near ? 0.75 : 0.35)) {
        const puffs = heat > 0.5 ? 2 : 1;
        for (let k = 0; k < puffs; k++) {
          const seed = hash2(x * 3 + k, z * 7, 314);
          const period = 7 + seed * 4;
          const t = ((time + seed * period) % period) / period;
          const rise = t * (10 + heat * 10);
          const px = x + WIND.x * rise * (0.25 + WIND.speed * 1.2) + (seed - 0.5);
          const pz = z + WIND.z * rise * (0.25 + WIND.speed * 1.2) + (hash2(x, z, 315) - 0.5);
          const size = (1.2 + heat * 2) * (0.5 + t * 2.6);
          const alpha = Math.sin(t * Math.PI) ** 1.2 * (0.4 + heat * 0.45);
          const dark = Math.min(1, 0.12 + (1 - heat) * 0.75 + t * 0.35);
          put(smoke, px, top + rise - size * 0.5, pz, size, size, seed, dark, 0, alpha);
        }
      }
    }
    // Hearths in camps and villages: a small steady fire with the odd spark.
    for (const h of this.hearths) {
      const d2 = (h.x - cam.x) ** 2 + (h.z - cam.z) ** 2;
      if (d2 > 200 * 200) continue;
      for (let k = 0; k < 3; k++) {
        const seed = hash2(Math.round(h.x * 9) + k, Math.round(h.z * 9), 401);
        const a = (k / 3) * Math.PI * 2 + seed;
        const size = 0.16 + seed * 0.08;
        put(flames, h.x + Math.cos(a) * 0.05, h.y + 0.02, h.z + Math.sin(a) * 0.05, size * 0.8, size * 1.6, seed * 10 + k, 0.65, 0, 0.9);
      }
      if (d2 < 90 * 90) {
        const seed = hash2(Math.round(h.x * 5), Math.round(h.z * 5), 402);
        const t = (time * 0.5 + seed) % 1;
        put(flames, h.x + Math.sin(t * 8 + seed * 20) * 0.08, h.y + 0.3 + t * 1.4, h.z, 0.05, 0.05, seed, 1, 1, (1 - t) * 0.8);
        // A wisp of smoke.
        const p = (time * 0.12 + seed) % 1;
        const sz = 0.3 + p * 1.1;
        put(smoke, h.x + WIND.x * p * 1.2, h.y + 0.5 + p * 2.6, h.z + WIND.z * p * 1.2, sz, sz, seed, 0.85, 0, Math.sin(p * Math.PI) * 0.22);
      }
    }
    // Chimney smoke: thin and pale, drifting downwind.
    for (const c of this.chimneys) {
      for (let k = 0; k < 2; k++) {
        const period = 6 + c.seed * 3;
        const t = ((time + (c.seed + k * 0.5) * period) % period) / period;
        const size = 0.22 + t * 1.1;
        const rise = t * 2.8;
        put(smoke, c.x + WIND.x * rise * 0.6, c.y + rise, c.z + WIND.z * rise * 0.6 + Math.sin(t * 5 + c.seed * 9) * 0.1, size, size, c.seed + k, 0.95, 0, Math.sin(t * Math.PI) ** 1.3 * 0.3);
      }
    }
    for (const b of [flames, smoke]) {
      b.mesh.count = b.n;
      b.mesh.instanceMatrix.needsUpdate = true;
      b.fx.needsUpdate = true;
    }
    // The glow follows the weight of the nearest flames, and flickers.
    if (lw > 0.01) {
      this.light.position.set(lx / lw, ly / lw + 1.5, lz / lw);
      const flicker = 0.8 + 0.2 * Math.sin(time * 11) * Math.sin(time * 7.3 + 1);
      this.light.intensity = Math.min(14, 2 + lw * 1.4) * flicker;
      this.light.distance = 14 + Math.min(30, lw * 2);
    } else {
      this.light.intensity = 0;
    }
  }

  clear() {
    this.flames.mesh.count = 0;
    this.smoke.mesh.count = 0;
    this.light.intensity = 0;
    this.plants.clear();
  }
}
