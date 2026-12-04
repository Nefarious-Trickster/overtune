// Terrain rendering: the map is split into chunks that stream in and out around
// the camera, each built at a level of detail that drops with distance.
import * as THREE from '../../vendor/three.module.min.js';
import { GLSL_COMMON, GLSL_LIGHT, sharedUniforms } from './shaders.js';
import { srgbToLinear } from './palette.js';
import { buildFlora, disposeFlora } from './flora.js';

export const CHUNK = 32;
const LOD_STEPS = [1, 2, 4, 8];

// sRGB → linear lookup, quantised to 1/1023.
const LIN = new Float32Array(1024);
for (let i = 0; i < 1024; i++) LIN[i] = srgbToLinear(i / 1023);
const toLin = (c) => LIN[Math.max(0, Math.min(1023, Math.round(c * 1023)))];

const vertexShader = /* glsl */ `
  attribute float glow;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying float vGlow;
  void main() {
    vColor = color;
    vNormal = normal;
    vGlow = glow;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uOverlay;
  uniform float uOverlayMix;
  uniform vec2 uWorldSize;
  uniform vec3 uLavaA;
  uniform vec3 uLavaB;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying float vGlow;
  ${GLSL_COMMON}
  ${GLSL_LIGHT}
  void main() {
    vec3 n = normalize(vNormal);
    float brush = fbm3(vWorld.xz * 0.45);
    // Fine painterly grain on the albedo.
    float grain = vnoise(vWorld.xz * 1.7 + vec2(vWorld.y * 0.3)) - 0.5;
    vec3 albedo = vColor * (1.0 + grain * 0.07 + (brush - 0.5) * 0.12);
    vec3 c = toonLight(albedo, n, brush);

    if (vGlow > 0.01) {
      float flow = fbm3(vWorld.xz * 0.6 + vec2(uTime * 0.08, -uTime * 0.05));
      float pulse = 0.85 + 0.15 * sin(uTime * 1.7 + vWorld.x * 0.2);
      vec3 lava = mix(uLavaA, uLavaB, smoothstep(0.45, 0.8, flow)) * (1.3 * pulse);
      c = mix(c, lava, smoothstep(0.15, 0.9, vGlow));
    }

    if (uOverlayMix > 0.0) {
      vec4 o = texture2D(uOverlay, (vWorld.xz + 0.5) / uWorldSize);
      float ndl = clamp(dot(n, uSunDir), 0.0, 1.0);
      vec3 oc = o.rgb * (0.62 + 0.38 * ndl);
      c = mix(c, oc, uOverlayMix * o.a);
    }

    c = applyFog(c, vWorld);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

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
    this.overlayEnabled = false;
    /** Multiplies LOD distances; lower is faster. */
    this.quality = 1;
    this.stats = { chunks: 0, flora: 0, builds: 0 };

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      vertexColors: true,
      side: THREE.DoubleSide,
      uniforms: {
        ...sharedUniforms,
        uOverlay: { value: null },
        uOverlayMix: { value: 0 },
        uWorldSize: { value: new THREE.Vector2(world.width, world.depth) },
        uLavaA: { value: new THREE.Color('#ff4a12') },
        uLavaB: { value: new THREE.Color('#ffc35a') },
      },
    });
  }

  setOverlay(texture, amount = 0.82) {
    this.material.uniforms.uOverlay.value = texture;
    this.material.uniforms.uOverlayMix.value = texture ? amount : 0;
  }

  /** Choose and build chunk detail for the current camera. */
  update(camPos, viewDistance, budget = 6) {
    const want = [];
    const q = this.quality;
    for (let cz = 0; cz < this.rows; cz++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const mx = Math.min(cx * CHUNK + CHUNK / 2, this.world.width - 1);
        const mz = Math.min(cz * CHUNK + CHUNK / 2, this.world.depth - 1);
        const my = Math.max(0, this.world.heightAt(mx, mz));
        // Distance to the chunk's nearest edge, not its centre.
        const dx = Math.max(0, Math.abs(camPos.x - mx) - CHUNK / 2);
        const dz = Math.max(0, Math.abs(camPos.z - mz) - CHUNK / 2);
        const d = Math.hypot(dx, dz, camPos.y - my);
        const key = cz * this.cols + cx;
        if (d > viewDistance) {
          const c = this.chunks.get(key);
          if (c && d > viewDistance * 1.15) this.unload(key);
          continue;
        }
        let lod = 3;
        if (d < 95 * q) lod = 0;
        else if (d < 210 * q) lod = 1;
        else if (d < 460 * q) lod = 2;
        const flora = d < 125 * q;
        want.push({ key, cx, cz, lod, flora, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    let builds = 0;
    for (const w of want) {
      let c = this.chunks.get(w.key);
      if (!c) {
        if (builds >= budget) continue;
        c = { cx: w.cx, cz: w.cz, lod: -1, mesh: null, flora: null, dirty: false };
        this.chunks.set(w.key, c);
      }
      if (c.lod !== w.lod || c.dirty) {
        if (builds >= budget) continue;
        this.buildChunk(c, w.lod);
        builds++;
      }
      if (w.flora && !c.flora) {
        if (builds >= budget) continue;
        c.flora = buildFlora(this.world, c.cx * CHUNK, c.cz * CHUNK, CHUNK);
        if (c.flora) this.group.add(c.flora);
        builds++;
      } else if (!w.flora && c.flora && w.d > 140 * q) {
        this.group.remove(c.flora);
        disposeFlora(c.flora);
        c.flora = null;
      }
    }
    this.stats.chunks = this.chunks.size;
    this.stats.builds = builds;
    return builds;
  }

  unload(key) {
    const c = this.chunks.get(key);
    if (!c) return;
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
    }
    if (c.flora) {
      this.group.remove(c.flora);
      disposeFlora(c.flora);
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
      if (c.flora) {
        this.group.remove(c.flora);
        disposeFlora(c.flora);
        c.flora = null;
      }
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
    for (let x = x0; x < x1; x += step) xs.push(x);
    xs.push(x1);
    const zs = [];
    for (let z = z0; z < z1; z += step) zs.push(z);
    zs.push(z1);
    const nx = xs.length;
    const nz = zs.length;
    const skirtVerts = (nx + nz) * 4;
    const total = nx * nz + skirtVerts;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const colr = new Float32Array(total * 3);
    const glow = new Float32Array(total);
    let v = 0;
    const put = (x, z, y) => {
      const i = z * W + x;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      nor[v * 3] = data.normal[i * 3];
      nor[v * 3 + 1] = data.normal[i * 3 + 1];
      nor[v * 3 + 2] = data.normal[i * 3 + 2];
      colr[v * 3] = toLin(data.color[i * 3]);
      colr[v * 3 + 1] = toLin(data.color[i * 3 + 1]);
      colr[v * 3 + 2] = toLin(data.color[i * 3 + 2]);
      glow[v] = data.glow[i];
      return v++;
    };
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) put(xs[i], zs[j], H[zs[j] * W + xs[i]]);
    }
    const indices = [];
    for (let j = 0; j < nz - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        // Split along the diagonal that best follows the ground.
        const ha = pos[a * 3 + 1];
        const hb = pos[b * 3 + 1];
        const hc = pos[c * 3 + 1];
        const hd = pos[d * 3 + 1];
        if (Math.abs(ha - hd) < Math.abs(hb - hc)) {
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
      for (const [x, z] of list) put(x, z, H[z * W + x]);
      for (const [x, z] of list) put(x, z, H[z * W + x] - drop);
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
