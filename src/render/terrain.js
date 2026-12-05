// Terrain rendering: the map is split into chunks that stream in and out around
// the camera, each built at a level of detail that drops with distance. Close
// chunks are subdivided with smooth (bicubic) heights; lighting comes from a
// per-pixel normal texture so every detail level shades the same.
import * as THREE from 'three';
import { srgbToLinear } from './palette.js';
import { litMaterial } from './materials.js';
import { sharedUniforms } from './shaders.js';
import { loadGroundTextures } from './ground.js';

export const CHUNK = 32;
/** Far away, chunks are drawn in blocks of TILE × TILE to save draw calls. */
const TILE = 4;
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
    /** Far blocks of TILE × TILE chunks, drawn as one coarse mesh. */
    this.tiles = new Map();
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
      uSplat: { value: data.splatTexture },
      uGroundOn: { value: 0 },
      uGroundDiff: { value: null },
      uGroundNor: { value: null },
      uGroundMean: { value: [1, 2, 3, 4, 5].map(() => new THREE.Vector3(0.5, 0.5, 0.5)) },
    };
    loadGroundTextures().then((g) => {
      if (!g) return;
      u.uGroundDiff.value = g.diff;
      u.uGroundNor.value = g.nor;
      u.uGroundMean.value = g.means;
      u.uGroundOn.value = 1;
    });
    const u = this.uniforms;
    this.material = litMaterial(
      { vertexColors: true, side: THREE.DoubleSide },
      {
        key: 'terrain',
        brushScale: 0.42,
        grain: 0,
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
              uniform sampler2D uSplat;
              uniform float uGroundOn;
              uniform highp sampler2DArray uGroundDiff;
              uniform highp sampler2DArray uGroundNor;
              uniform vec3 uGroundMean[5];
              varying float vGlow;

              // Scale of each ground layer: world units per repeat.
              const float G_TILE[5] = float[5](4.5, 7.0, 3.5, 6.0, 3.0);

              vec3 gDetail(int k, vec3 c) {
                vec3 m = uGroundMean[k];
                float lc = dot(c, vec3(0.2126, 0.7152, 0.0722));
                float lm = dot(m, vec3(0.2126, 0.7152, 0.0722));
                // Mostly the photo's light and shade, a little of its hue.
                vec3 d = mix(vec3(lc / lm), c / m, 0.6);
                return pow(d, vec3(1.25));
              }

              vec2 gRot(vec2 p, float a) {
                float c = cos(a), s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
              }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
              vec2 gUv = (vGWorld.xz + 0.5) / uWorldSize;
              vec3 gN = texture2D(uNormalTex, clamp(gUv, 0.0, 1.0)).xyz * 2.0 - 1.0;
              gN = normalize(gN);
              vec4 gW = vec4(0.0);
              float gGrass = 0.0;
              vec2 gDN = vec2(0.0);
              float gRough = 0.95;
              if (uGroundOn > 0.5) {
                gW = texture2D(uSplat, clamp(gUv, 0.0, 1.0));
                // Break up the edges between layers.
                float gBreak = gFbm(vGWorld.xz * 0.35);
                gW = clamp(gW + (gBreak - 0.5) * 0.35 * gW * (1.0 - gW) * 4.0, 0.0, 1.0);
                gGrass = max(0.0, 1.0 - gW.x - gW.y - gW.z - gW.w);
                float gSum = gGrass + gW.x + gW.y + gW.z + gW.w + 1e-4;
                gW /= gSum;
                gGrass /= gSum;
                vec2 p = vGWorld.xz;
                // Two scales of the same photo, faded by a slow noise, hide the repeat.
                float gMac = smoothstep(0.3, 0.7, gNoise(p * 0.025 + 3.0));
                vec3 gCol = vec3(0.0);
                if (gGrass > 0.01) {
                  vec2 q = p / G_TILE[0];
                  vec3 a = texture(uGroundDiff, vec3(q, 0.0)).rgb;
                  vec3 b = texture(uGroundDiff, vec3(gRot(q, 1.1) * 0.43 + 0.3, 0.0)).rgb;
                  gCol += gDetail(0, mix(a, b, gMac)) * gGrass;
                  gDN += (texture(uGroundNor, vec3(q, 0.0)).xy * 2.0 - 1.0) * gGrass;
                }
                if (gW.x > 0.01) {
                  // Rock is mapped from three sides so cliffs do not smear.
                  vec3 bw = pow(abs(gN), vec3(4.0));
                  bw /= bw.x + bw.y + bw.z;
                  vec3 P = vGWorld / G_TILE[1];
                  vec3 r = texture(uGroundDiff, vec3(P.zy, 1.0)).rgb * bw.x
                         + texture(uGroundDiff, vec3(P.xz, 1.0)).rgb * bw.y
                         + texture(uGroundDiff, vec3(P.xy, 1.0)).rgb * bw.z;
                  gCol += gDetail(1, r) * gW.x;
                  gDN += (texture(uGroundNor, vec3(P.xz, 1.0)).xy * 2.0 - 1.0) * gW.x * bw.y * 1.6;
                }
                if (gW.y > 0.01) {
                  vec2 q = p / G_TILE[2];
                  gCol += gDetail(2, texture(uGroundDiff, vec3(q, 2.0)).rgb) * gW.y;
                  gDN += (texture(uGroundNor, vec3(q, 2.0)).xy * 2.0 - 1.0) * gW.y;
                }
                if (gW.z > 0.01) {
                  vec2 q = p / G_TILE[3];
                  gCol += gDetail(3, texture(uGroundDiff, vec3(q, 3.0)).rgb) * gW.z;
                  gDN += (texture(uGroundNor, vec3(q, 3.0)).xy * 2.0 - 1.0) * gW.z * 0.6;
                }
                if (gW.w > 0.01) {
                  vec2 q = p / G_TILE[4];
                  vec3 a = texture(uGroundDiff, vec3(q, 4.0)).rgb;
                  vec3 b = texture(uGroundDiff, vec3(gRot(q, 2.3) * 0.5 + 0.7, 4.0)).rgb;
                  gCol += gDetail(4, mix(a, b, gMac)) * gW.w;
                  gDN += (texture(uGroundNor, vec3(q, 4.0)).xy * 2.0 - 1.0) * gW.w;
                }
                diffuseColor.rgb *= clamp(gCol, 0.0, 3.0);
                // Meadows are never one green: drier, yellower patches and lusher, darker ones.
                float gDry = gFbm(p * 0.018 + 11.0);
                float gLush = gFbm(p * 0.07 - 4.0);
                vec3 gVar = mix(vec3(0.82, 0.9, 0.78), vec3(1.12, 1.04, 0.84), smoothstep(0.3, 0.75, gDry));
                gVar *= 0.9 + gLush * 0.2;
                diffuseColor.rgb *= mix(vec3(1.0), gVar, gGrass + gW.w * 0.5);
                gRough = 0.96 * gGrass + 0.82 * gW.x + 0.9 * gW.y + 0.6 * gW.z + 0.95 * gW.w;
              }`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
              roughnessFactor = gRough;`)
            .replace('#include <normal_fragment_begin>', `
              float faceDirection = 1.0;
              // Small bumps from the ground photos' normal maps.
              vec3 gNd = normalize(vec3(gN.x + gDN.x * 0.55, gN.y, gN.z - gDN.y * 0.55));
              vec3 normal = normalize((viewMatrix * vec4(gNd, 0.0)).xyz);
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
    const farLod = 480 * q;
    const tcols = Math.ceil(this.cols / TILE);
    const trows = Math.ceil(this.rows / TILE);
    for (let tz = 0; tz < trows; tz++) {
      for (let tx = 0; tx < tcols; tx++) {
        const tkey = tz * tcols + tx;
        const td = this.boxDistance(tx * TILE * CHUNK, tz * TILE * CHUNK, TILE * CHUNK, camPos);
        if (td > farLod) {
          // The whole block is far: one coarse mesh, and no chunks.
          for (let cz = tz * TILE; cz < Math.min(this.rows, tz * TILE + TILE); cz++) {
            for (let cx = tx * TILE; cx < Math.min(this.cols, tx * TILE + TILE); cx++) {
              const key = cz * this.cols + cx;
              if (this.chunks.has(key) && this.tiles.get(tkey)?.mesh) this.unload(key);
            }
          }
          if (td > viewDistance) {
            if (this.tiles.has(tkey) && td > viewDistance * 1.15) this.unloadTile(tkey);
            continue;
          }
          const t = this.tiles.get(tkey);
          if (t) t.retiring = false;
          want.push({ tile: true, key: tkey, tx, tz, d: td });
          continue;
        }
        // Close: its chunks take over, and the coarse block goes once they are all up.
        const tile = this.tiles.get(tkey);
        if (tile) tile.retiring = true;
        for (let cz = tz * TILE; cz < Math.min(this.rows, tz * TILE + TILE); cz++) {
          for (let cx = tx * TILE; cx < Math.min(this.cols, tx * TILE + TILE); cx++) {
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
            else if (d < farLod) lod = 3;
            want.push({ key, cx, cz, lod, d });
          }
        }
      }
    }
    want.sort((a, b) => a.d - b.d);
    let builds = 0;
    for (const w of want) {
      if (w.tile) {
        let t = this.tiles.get(w.key);
        if (!t) {
          if (builds >= budget) continue;
          t = { tx: w.tx, tz: w.tz, mesh: null, dirty: false };
          this.tiles.set(w.key, t);
        }
        if (!t.mesh || t.dirty) {
          if (builds >= budget) continue;
          this.buildTile(t);
          builds++;
        }
        continue;
      }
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
    // A block's chunks go only once its coarse mesh is up, and a block only
    // once all its chunks are up, so no holes show.
    for (const [tkey, t] of [...this.tiles]) {
      if (t.retiring) {
        let ready = true;
        for (let cz = t.tz * TILE; cz < Math.min(this.rows, t.tz * TILE + TILE) && ready; cz++) {
          for (let cx = t.tx * TILE; cx < Math.min(this.cols, t.tx * TILE + TILE); cx++) {
            const c = this.chunks.get(cz * this.cols + cx);
            if (!c?.mesh && this.chunkDistance(cx, cz, camPos) <= viewDistance) {
              ready = false;
              break;
            }
          }
        }
        if (ready) this.unloadTile(tkey);
        continue;
      }
      if (!t.mesh) continue;
      for (let cz = t.tz * TILE; cz < Math.min(this.rows, t.tz * TILE + TILE); cz++) {
        for (let cx = t.tx * TILE; cx < Math.min(this.cols, t.tx * TILE + TILE); cx++) {
          const key = cz * this.cols + cx;
          if (this.chunks.has(key)) this.unload(key);
        }
      }
      void tkey;
    }
    this.stats.chunks = this.chunks.size + this.tiles.size;
    this.stats.builds = builds;
    return builds;
  }

  buildTile(t) {
    const size = TILE * CHUNK;
    const geo = this.buildGeometry(t.tx * size, t.tz * size, LOD_STEPS[4], size);
    if (t.mesh) {
      t.mesh.geometry.dispose();
      t.mesh.geometry = geo;
    } else {
      t.mesh = new THREE.Mesh(geo, this.material);
      t.mesh.matrixAutoUpdate = false;
      t.mesh.receiveShadow = true;
      t.mesh.castShadow = false;
      this.group.add(t.mesh);
    }
    t.dirty = false;
  }

  unloadTile(key) {
    const t = this.tiles.get(key);
    if (!t) return;
    if (t.mesh) {
      this.group.remove(t.mesh);
      t.mesh.geometry.dispose();
    }
    this.tiles.delete(key);
  }

  /** Distance from the camera to the nearest edge of a square of cells. */
  boxDistance(x0, z0, size, camPos) {
    const W = this.world.width;
    const D = this.world.depth;
    const x1 = Math.min(x0 + size, W - 1);
    const z1 = Math.min(z0 + size, D - 1);
    const dx = Math.max(0, x0 - camPos.x, camPos.x - x1);
    const dz = Math.max(0, z0 - camPos.z, camPos.z - z1);
    const my = Math.max(0, this.world.heightAt(Math.min(Math.max(camPos.x, x0), x1), Math.min(Math.max(camPos.z, z0), z1)));
    return Math.hypot(dx, dz, camPos.y - my);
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
    const size = TILE * CHUNK;
    for (const t of this.tiles.values()) {
      const tx0 = t.tx * size;
      const tz0 = t.tz * size;
      if (x1 < tx0 - 1 || x0 > tx0 + size + 1 || z1 < tz0 - 1 || z0 > tz0 + size + 1) continue;
      t.dirty = true;
    }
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

  buildGeometry(cx, cz, step, size = CHUNK) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    const H = w.height;
    const data = this.data;
    const x0 = size === CHUNK ? cx * CHUNK : cx;
    const z0 = size === CHUNK ? cz * CHUNK : cz;
    const x1 = Math.min(x0 + size, W - 1);
    const z1 = Math.min(z0 + size, D - 1);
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
    for (const key of [...this.tiles.keys()]) this.unloadTile(key);
    this.scene.remove(this.group);
    this.material.dispose();
  }
}
