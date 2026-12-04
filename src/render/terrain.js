// Terrain rendering: the map is split into chunks that stream in and out around
// the camera, each built at a level of detail that drops with distance. Close
// chunks are subdivided with smooth (bicubic) heights; lighting comes from a
// per-pixel normal texture so every detail level shades the same.
import * as THREE from 'three';
import { srgbToLinear } from './palette.js';
import { toonMaterial } from './materials.js';
import { sharedUniforms } from './shaders.js';

export const CHUNK = 32;
/** Grid spacing per level of detail, in cells. */
const LOD_STEPS = [0.5, 1, 2, 4, 8];

// sRGB → linear lookup, quantised to 1/1023.
const LIN = new Float32Array(1024);
for (let i = 0; i < 1024; i++) LIN[i] = srgbToLinear(i / 1023);
const toLin = (c) => LIN[Math.max(0, Math.min(1023, Math.round(c * 1023)))];

export class Terrain {
  /**
   * @param {import('../sim/world.js').World} world
   * @param {import('./terrainData.js').TerrainData} data
   * @param {THREE.Scene} scene
   */
  constructor(world, data, scene) {
    this.world = world;
    this.data = data;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.cols = Math.ceil((world.width - 1) / CHUNK);
    this.rows = Math.ceil((world.depth - 1) / CHUNK);
    this.chunks = new Map();
    /** Multiplies LOD distances; lower is faster. */
    this.quality = 1;
    this.castShadows = true;
    this.stats = { chunks: 0, builds: 0 };

    this.uniforms = {
      uNormalTex: { value: data.normalTexture },
      uWorldSize: { value: new THREE.Vector2(world.width, world.depth) },
      uOverlay: { value: null },
      uOverlayMix: { value: 0 },
      uLavaA: { value: new THREE.Color('#ff4a12') },
      uLavaB: { value: new THREE.Color('#ffc35a') },
    };
    const u = this.uniforms;
    this.material = toonMaterial(
      { vertexColors: true, side: THREE.DoubleSide },
      {
        key: 'terrain',
        brushScale: 0.42,
        grain: 0.07,
        extra: (shader) => {
          Object.assign(shader.uniforms, u, { uTime: sharedUniforms.uTime });
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
              attribute float glow;
              varying float vGlow;`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
              vGlow = glow;`);
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
              uniform sampler2D uNormalTex;
              uniform vec2 uWorldSize;
              uniform sampler2D uOverlay;
              uniform float uOverlayMix;
              uniform vec3 uLavaA;
              uniform vec3 uLavaB;
              varying float vGlow;`)
            .replace('#include <normal_fragment_begin>', `
              float faceDirection = 1.0;
              vec2 gUv = (vGWorld.xz + 0.5) / uWorldSize;
              vec3 gN = texture2D(uNormalTex, clamp(gUv, 0.0, 1.0)).xyz * 2.0 - 1.0;
              // A faint ripple of brush texture in the light.
              gN.xz += (vec2(gNoise(vGWorld.xz * 1.3), gNoise(vGWorld.zx * 1.3 + 7.0)) - 0.5) * 0.12;
              vec3 normal = normalize((viewMatrix * vec4(normalize(gN), 0.0)).xyz);
              vec3 nonPerturbedNormal = normal;`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
              if (uOverlayMix > 0.0) {
                vec4 gO = texture2D(uOverlay, gUv);
                diffuseColor.rgb = mix(diffuseColor.rgb, gO.rgb, uOverlayMix * gO.a);
              }
              if (vGlow > 0.01) {
                float gFlow = gFbm(vGWorld.xz * 0.6 + vec2(uTime * 0.08, -uTime * 0.05));
                float gPulse = 0.85 + 0.15 * sin(uTime * 1.7 + vGWorld.x * 0.2);
                vec3 gLava = mix(uLavaA, uLavaB, smoothstep(0.45, 0.8, gFlow)) * (2.2 * gPulse);
                float gk = smoothstep(0.15, 0.9, vGlow);
                diffuseColor.rgb *= 1.0 - gk;
                totalEmissiveRadiance += gLava * gk;
              }`);
        },
      },
    );
  }

  setOverlay(texture, amount = 0.85) {
    this.uniforms.uOverlay.value = texture;
    this.uniforms.uOverlayMix.value = texture ? amount : 0;
  }

  setShadows(on) {
    this.castShadows = on;
    for (const c of this.chunks.values()) if (c.mesh) c.mesh.castShadow = on;
  }

  /** Choose and build chunk detail for the current camera. */
  update(camPos, viewDistance, budget = 6) {
    const want = [];
    const q = this.quality;
    for (let cz = 0; cz < this.rows; cz++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const d = this.chunkDistance(cx, cz, camPos);
        const key = cz * this.cols + cx;
        if (d > viewDistance) {
          if (this.chunks.has(key) && d > viewDistance * 1.15) this.unload(key);
          continue;
        }
        let lod = 4;
        if (d < 55 * q) lod = 0;
        else if (d < 120 * q) lod = 1;
        else if (d < 240 * q) lod = 2;
        else if (d < 480 * q) lod = 3;
        want.push({ key, cx, cz, lod, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    let builds = 0;
    for (const w of want) {
      let c = this.chunks.get(w.key);
      if (!c) {
        if (builds >= budget) continue;
        c = { cx: w.cx, cz: w.cz, lod: -1, mesh: null, dirty: false };
        this.chunks.set(w.key, c);
      }
      if (c.lod !== w.lod || c.dirty) {
        if (builds >= budget) continue;
        this.buildChunk(c, w.lod);
        builds++;
      }
    }
    this.stats.chunks = this.chunks.size;
    this.stats.builds = builds;
    return builds;
  }

  /** Distance from the camera to a chunk's nearest edge. */
  chunkDistance(cx, cz, camPos) {
    const mx = Math.min(cx * CHUNK + CHUNK / 2, this.world.width - 1);
    const mz = Math.min(cz * CHUNK + CHUNK / 2, this.world.depth - 1);
    const my = Math.max(0, this.world.heightAt(mx, mz));
    const dx = Math.max(0, Math.abs(camPos.x - mx) - CHUNK / 2);
    const dz = Math.max(0, Math.abs(camPos.z - mz) - CHUNK / 2);
    return Math.hypot(dx, dz, camPos.y - my);
  }

  unload(key) {
    const c = this.chunks.get(key);
    if (!c) return;
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
    }
    this.chunks.delete(key);
  }

  /** Mark chunks overlapping a cell rectangle for rebuild (terrain edits). */
  invalidate(x0, z0, x1, z1) {
    for (const c of this.chunks.values()) {
      const cx0 = c.cx * CHUNK;
      const cz0 = c.cz * CHUNK;
      if (x1 < cx0 - 1 || x0 > cx0 + CHUNK + 1 || z1 < cz0 - 1 || z0 > cz0 + CHUNK + 1) continue;
      c.dirty = true;
    }
  }

  buildChunk(c, lod) {
    const geo = this.buildGeometry(c.cx, c.cz, LOD_STEPS[lod]);
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, this.material);
      c.mesh.matrixAutoUpdate = false;
      c.mesh.receiveShadow = true;
      c.mesh.castShadow = this.castShadows;
      this.group.add(c.mesh);
    }
    c.lod = lod;
    c.dirty = false;
  }

  buildGeometry(cx, cz, step) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    const H = w.height;
    const data = this.data;
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    const x1 = Math.min(x0 + CHUNK, W - 1);
    const z1 = Math.min(z0 + CHUNK, D - 1);
    const xs = [];
    for (let x = x0; x < x1 - 1e-6; x += step) xs.push(x);
    xs.push(x1);
    const zs = [];
    for (let z = z0; z < z1 - 1e-6; z += step) zs.push(z);
    zs.push(z1);
    const nx = xs.length;
    const nz = zs.length;
    const total = nx * nz + (nx + nz) * 4;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const colr = new Float32Array(total * 3);
    const glow = new Float32Array(total);
    const smooth = step < 1;
    const rgb = [0, 0, 0];
    let v = 0;
    const heightOf = smooth ? (x, z) => data.heightAt(x, z) : (x, z) => H[z * W + x];
    const put = (x, z, y) => {
      const ix = Math.min(W - 1, Math.round(x));
      const iz = Math.min(D - 1, Math.round(z));
      const i = iz * W + ix;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      nor[v * 3] = data.normal[i * 3];
      nor[v * 3 + 1] = data.normal[i * 3 + 1];
      nor[v * 3 + 2] = data.normal[i * 3 + 2];
      if (smooth) data.colorAt(x, z, rgb);
      else {
        rgb[0] = data.color[i * 3];
        rgb[1] = data.color[i * 3 + 1];
        rgb[2] = data.color[i * 3 + 2];
      }
      colr[v * 3] = toLin(rgb[0]);
      colr[v * 3 + 1] = toLin(rgb[1]);
      colr[v * 3 + 2] = toLin(rgb[2]);
      glow[v] = data.glow[i];
      return v++;
    };
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) put(xs[i], zs[j], heightOf(xs[i], zs[j]));
    }
    const indices = [];
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        // Split along the diagonal that best follows the ground.
        if (Math.abs(pos[a * 3 + 1] - pos[d * 3 + 1]) < Math.abs(pos[b * 3 + 1] - pos[c * 3 + 1])) {
          indices.push(a, c, d, a, d, b);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    // Skirts hide cracks where neighbouring chunks use a different detail level.
    const drop = 2 + step * 1.5;
    const skirt = (list) => {
      const start = v;
      for (const [x, z] of list) put(x, z, heightOf(x, z));
      for (const [x, z] of list) put(x, z, heightOf(x, z) - drop);
      const n = list.length;
      for (let k = 0; k < n - 1; k++) {
        const top0 = start + k;
        const top1 = start + k + 1;
        const bot0 = start + n + k;
        const bot1 = start + n + k + 1;
        indices.push(top0, bot0, top1, top1, bot0, bot1);
      }
    };
    skirt(xs.map((x) => [x, z0]));
    skirt(xs.map((x) => [x, z1]));
    skirt(zs.map((z) => [x0, z]));
    skirt(zs.map((z) => [x1, z]));

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, v * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor.subarray(0, v * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colr.subarray(0, v * 3), 3));
    geo.setAttribute('glow', new THREE.BufferAttribute(glow.subarray(0, v), 1));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }

  dispose() {
    for (const key of [...this.chunks.keys()]) this.unload(key);
    this.scene.remove(this.group);
    this.material.dispose();
  }
}
