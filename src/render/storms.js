// Rain storms: a towering storm cloud with a dark, flat base and lit tops,
// grey veils of rain hanging from it to the ground and leaning with the wind,
// streaks of rain close to the camera, and the cloud's shadow on the land.
// Lightning lights the cloud from inside.
import * as THREE from 'three';
import { sharedUniforms, GLSL_COMMON } from './shaders.js';
import { hash2 } from '../sim/rng.js';
import { WIND, stormStrength, cellNow } from '../sim/nature.js';

const MAX_PUFFS = 1400;
const MAX_SHAFTS = 96;
const MAX_DROPS = 6000;

const puffVert = /* glsl */ `
  attribute vec4 aPuff; // seed, size, height in the cloud (0 base, 1 top), alpha
  varying vec2 vUv;
  varying float vSeed;
  varying float vTop;
  varying float vAlpha;
  varying vec3 vWorld;
  void main() {
    vec3 centre = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec4 mv = viewMatrix * vec4(centre, 1.0);
    mv.xy += position.xy * aPuff.y;
    vUv = position.xy * 2.0;
    vSeed = aPuff.x;
    vTop = aPuff.z;
    vAlpha = aPuff.w;
    vWorld = centre;
    gl_Position = projectionMatrix * mv;
  }
`;

const puffFrag = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uHemiSky;
  uniform vec3 uCamPos;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uFlash;
  uniform float uTime;
  varying vec2 vUv;
  varying float vSeed;
  varying float vTop;
  varying float vAlpha;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    vec2 q = vUv + vec2(uTime * 0.01, 0.0);
    float n = fbm3(q * 1.6 + vSeed * 11.0) * 0.6 + fbm3(q * 4.2 - vSeed * 5.0) * 0.28 + fbm3(q * 10.0 + vSeed) * 0.12;
    float dens = smoothstep(0.18, 0.66, (1.0 - r * r) * (0.4 + n * 0.95));
    if (dens < 0.01) discard;
    // The billow's own shading: lit above, shadowed below.
    float local = clamp(vUv.y * 0.45 + 0.5 + (n - 0.5) * 0.6, 0.0, 1.0);
    float h = clamp(vTop * 0.8 + local * 0.35 - 0.1, 0.0, 1.0);
    vec3 base = uHemiSky * 0.12 + vec3(0.035, 0.04, 0.05);
    vec3 mid = uHemiSky * 0.3 + uSunColor * 0.1;
    vec3 top = uSunColor * 0.8 + uHemiSky * 0.15;
    vec3 c = mix(base, mid, smoothstep(0.0, 0.45, h));
    c = mix(c, top, smoothstep(0.45, 1.0, h) * (0.55 + 0.45 * local));
    // Lightning glows through the cloud.
    c += vec3(0.75, 0.8, 1.0) * uFlash * (1.0 - vTop * 0.6) * (0.6 + n * 0.8);
    float d = length(uCamPos - vWorld);
    float alpha = dens * vAlpha * smoothstep(6.0, 30.0, d);
    float f = 1.0 - exp(-pow(d * uFogDensity * 0.5, 2.0));
    c = mix(c, uFogColor, clamp(f, 0.0, 1.0) * 0.35);
    gl_FragColor = vec4(c, alpha);
    #include <colorspace_fragment>
  }
`;

// A rain veil: a tall quad that turns about its own upright axis to face the
// camera; its top is carried downwind of its foot.
const shaftVert = /* glsl */ `
  attribute vec4 aShaft; // width, height, seed, alpha
  attribute vec2 aLean;  // how far the top sits from the foot, in x and z
  uniform vec3 uCamPos;
  varying vec2 vUv;
  varying float vSeed;
  varying float vAlpha;
  varying vec3 vWorld;
  void main() {
    vec3 foot = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec3 toCam = uCamPos - foot;
    vec3 side = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(1e-4, 0.0, 0.0));
    float t = position.y + 0.5;
    vec3 p = foot + side * position.x * aShaft.x + vec3(aLean.x * t, t * aShaft.y, aLean.y * t);
    vUv = vec2(position.x + 0.5, t);
    vSeed = aShaft.z;
    vAlpha = aShaft.w;
    vWorld = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const shaftFrag = /* glsl */ `
  uniform vec3 uHemiSky;
  uniform vec3 uSunColor;
  uniform vec3 uCamPos;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uTime;
  uniform float uFlash;
  varying vec2 vUv;
  varying float vSeed;
  varying float vAlpha;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  void main() {
    // Ragged sides that drift, thicker in the middle.
    float edge = fbm3(vec2(vUv.y * 2.0 + vSeed * 7.0, uTime * 0.08 + vSeed)) * 0.35;
    float across = smoothstep(0.0, 0.3 + edge, vUv.x) * smoothstep(0.0, 0.3 + edge, 1.0 - vUv.x);
    // Streaks falling fast, in bands that come and go.
    float streak = vnoise(vec2(vUv.x * 70.0 + vSeed * 13.0, vUv.y * 3.0 + uTime * 5.5));
    float bands = fbm3(vec2(vUv.x * 3.0 + vSeed, vUv.y * 0.8 + uTime * 0.6));
    float dens = across * (0.45 + streak * 0.35 + bands * 0.4);
    // Out of the cloud above, onto the ground below.
    dens *= smoothstep(1.0, 0.82, vUv.y) * smoothstep(0.0, 0.08, vUv.y);
    vec3 c = uHemiSky * 0.26 + uSunColor * 0.05 + vec3(0.03);
    c += vec3(0.5, 0.55, 0.7) * uFlash * 0.4;
    float d = length(uCamPos - vWorld);
    float f = 1.0 - exp(-pow(d * uFogDensity, 2.0));
    c = mix(c, uFogColor, clamp(f, 0.0, 1.0) * 0.5);
    gl_FragColor = vec4(c, dens * vAlpha * smoothstep(4.0, 22.0, d));
    #include <colorspace_fragment>
  }
`;

export class StormView {
  constructor(view) {
    this.view = view;
    const scene = view.scene;
    this.uniforms = {
      uSunColor: sharedUniforms.uSunColor,
      uHemiSky: sharedUniforms.uHemiSky,
      uCamPos: sharedUniforms.uCamPos,
      uFogColor: sharedUniforms.uFogColor,
      uFogDensity: sharedUniforms.uFogDensity,
      uTime: sharedUniforms.uTime,
      uFlash: { value: 0 },
    };

    const quad = new THREE.PlaneGeometry(1, 1);
    this.puffAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 4), 4);
    this.puffAttr.setUsage(THREE.DynamicDrawUsage);
    const puffGeo = quad.clone();
    puffGeo.setAttribute('aPuff', this.puffAttr);
    this.puffs = new THREE.InstancedMesh(
      puffGeo,
      new THREE.ShaderMaterial({ vertexShader: puffVert, fragmentShader: puffFrag, uniforms: this.uniforms, transparent: true, depthWrite: false }),
      MAX_PUFFS,
    );
    this.puffs.count = 0;
    this.puffs.frustumCulled = false;
    this.puffs.renderOrder = 4;

    const shaftGeo = quad.clone();
    this.shaftAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHAFTS * 4), 4);
    this.leanAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHAFTS * 2), 2);
    shaftGeo.setAttribute('aShaft', this.shaftAttr);
    shaftGeo.setAttribute('aLean', this.leanAttr);
    this.shafts = new THREE.InstancedMesh(
      shaftGeo,
      new THREE.ShaderMaterial({ vertexShader: shaftVert, fragmentShader: shaftFrag, uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      MAX_SHAFTS,
    );
    this.shafts.count = 0;
    this.shafts.frustumCulled = false;
    this.shafts.renderOrder = 3;

    // Streaks of rain close by.
    this.drops = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.018, 1.6, 0.018),
      new THREE.MeshBasicMaterial({ color: 0xc4d6e6, transparent: true, opacity: 0.35, depthWrite: false }),
      MAX_DROPS,
    );
    this.drops.count = 0;
    this.drops.frustumCulled = false;

    // The storm's shadow: unseen discs that only the sun's shadow map sees.
    this.shadowMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    this.shadowers = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 8), this.shadowMat, 24);
    this.shadowers.castShadow = true;
    this.shadowers.count = 0;
    this.shadowers.frustumCulled = false;

    scene.add(this.puffs, this.shafts, this.drops, this.shadowers);
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3();
    this.order = [];
  }

  update(world, time, flash) {
    this.uniforms.uFlash.value = flash;
    const { m, q, p, s } = this;
    const data = this.view.data;
    const cam = this.view.camera.position;
    const wx = WIND.x;
    const wz = WIND.z;
    // Puffs are gathered, then drawn far to near so they blend properly.
    const list = this.order;
    list.length = 0;
    let sh = 0;
    let dr = 0;
    let sd = 0;
    q.identity();
    const dt = Math.min(0.5, Math.max(0, time - (this.lastTime ?? time)));
    this.lastTime = time;
    world.storms.forEach((st0, si) => {
      // Glide between the daily positions rather than jumping.
      const glide = 1 - Math.exp(-dt * 1.5);
      st0.rx = st0.rx === undefined ? st0.x : st0.rx + (st0.x - st0.rx) * glide;
      st0.rz = st0.rz === undefined ? st0.z : st0.rz + (st0.z - st0.rz) * glide;
      st0.rr = st0.rr === undefined ? st0.radius : st0.rr + (st0.radius - st0.rr) * glide;
      const st = { ...st0, x: st0.rx, z: st0.rz, radius: st0.rr };
      // A stable number for the storm's look, so others ending do not change it.
      si = st0.seed !== undefined ? st0.seed % 997 : si;
      // The storm's own time runs on smoothly between days.
      const age = (st0.age ?? 0) + (time * 0.35) % 1;
      const strength = st0.life ? stormStrength(st0, age) : 1;
      const R = st.radius;
      const ground = Math.max(0, data.heightAt(st.x, st.z));
      const base = ground + 20 + R * 0.25;
      const fade = Math.min(1, st.days / 3) * Math.min(1, ((st.age ?? 99) + 0.25) / 2) * (0.45 + 0.55 * Math.min(1, strength * 1.6));
      // Billowing heads rise over the middle of the storm, leaning downwind.
      const tx = st.x - wx * R * 0.15;
      const tz = st.z - wz * R * 0.15;
      const towerH = 6 + R * 0.5;
      const n = Math.min(480, Math.round(60 + R * R * 0.5));
      for (let j = 0; j < n && list.length < MAX_PUFFS; j++) {
        const h0 = hash2(si * 31 + j, 7, 1);
        const h1 = hash2(j, si * 17, 2);
        const h2 = hash2(si + j * 3, j, 3);
        const a = h1 * Math.PI * 2;
        let x;
        let y;
        let z;
        let size;
        let top;
        if (j % 3 !== 0) {
          // The flat, dark base, wide as the storm.
          const r = Math.sqrt(h0) * R * 0.95;
          x = st.x + Math.cos(a) * r;
          z = st.z + Math.sin(a) * r * 0.85;
          y = base + h2 * 5 - (1 - r / R) * 1.5;
          size = (6 + h2 * 6) * (0.75 + R / 28);
          top = 0.02 + h2 * 0.2;
        } else {
          // The billowing tower, narrowing a little as it climbs, and the anvil at its top.
          const t = h0;
          const width = R * (0.85 - t * 0.35);
          const r = Math.sqrt(h2) * width;
          const anvil = t * R * 0.25;
          x = tx + Math.cos(a) * r + wx * anvil;
          z = tz + Math.sin(a) * r + wz * anvil;
          y = base + 3 + t * towerH;
          size = (7 + h1 * 7) * (0.75 + R / 28);
          top = 0.25 + t * 0.75;
        }
        list.push({ x, y, z, size: size * (0.6 + 0.4 * fade), seed: h0 * 10 + si, top, alpha: 0.92 * fade, d: (x - cam.x) ** 2 + (y - cam.y) ** 2 + (z - cam.z) ** 2 });
      }

      // Veils of rain under the storm's cells, which drift, swell and fade,
      // leaning downwind, more so in the gusts.
      const gust = 0.75 + 0.35 * Math.sin(time * 0.6 + si * 1.7) + 0.15 * Math.sin(time * 1.9 + si);
      const lean = (3 + WIND.speed * 14) * gust;
      const cells = st0.cells?.length ? st0.cells.map((c) => cellNow(st, c, age)) : [{ x: st.x, z: st.z, r: R * 0.7, w: strength }];
      const per = Math.max(2, Math.round((4 + R / 3) / cells.length) + 1);
      cells.forEach((c, ci) => {
        for (let j = 0; j < per && sh < MAX_SHAFTS; j++) {
          const k = ci * 7 + j;
          // Each veil wanders about its cell and fades in and out on its own time.
          const a = hash2(si, k, 21) * Math.PI * 2 + time * 0.05 * (hash2(k, si, 26) - 0.5);
          const r = Math.sqrt(hash2(k, si, 22)) * c.r * 0.8;
          const fx = c.x + Math.cos(a) * r - wx * lean * 0.5;
          const fz = c.z + Math.sin(a) * r - wz * lean * 0.5;
          const fy = Math.max(0, data.heightAt(fx, fz)) - 0.5;
          const pulse = 0.55 + 0.45 * Math.sin(time * (0.25 + hash2(k, k, 27) * 0.4) + hash2(si, k, 28) * 6.28);
          const alpha = (0.35 + hash2(k, si, 25) * 0.35) * fade * Math.min(1, c.w * 1.4) * pulse;
          if (alpha < 0.02) continue;
          p.set(fx, fy, fz);
          m.compose(p, q, s.set(1, 1, 1));
          this.shafts.setMatrixAt(sh, m);
          this.shaftAttr.setXYZW(sh, Math.max(3, c.r * (0.7 + hash2(k, k, si + 23) * 0.5)), base + 2 - fy, hash2(si, k, 24) * 10, alpha);
          this.leanAttr.setXY(sh, wx * lean, wz * lean);
          sh++;
        }
      });

      // Streaks, only where the camera is close enough to see them.
      if ((st.x - cam.x) ** 2 + (st.z - cam.z) ** 2 < (R + 90) ** 2 && cam.y < base + 40) {
        const share = Math.min(MAX_DROPS - dr, Math.round(R * R * 5 * Math.min(1, 0.25 + strength)));
        for (let j = 0; j < share; j++) {
          // Most drops fall under the cells, the rest anywhere under the cloud.
          const c = cells[j % (cells.length + 1)];
          const a = hash2(j, si, 11) * Math.PI * 2;
          const r = Math.sqrt(hash2(si, j, 12)) * (c ? c.r : R);
          const x = (c ? c.x : st.x) + Math.cos(a) * r;
          const z = (c ? c.z : st.z) + Math.sin(a) * r;
          const bottom = Math.max(0, data.heightAt(x, z));
          const span = Math.max(1, base - bottom);
          const t = ((time * 1.4 + hash2(j, j, si + 1)) % 1);
          p.set(x + wx * WIND.speed * 4 * gust * t, base - t * span, z + wz * WIND.speed * 4 * gust * t);
          s.set(1, fade, 1);
          this.drops.setMatrixAt(dr++, m.compose(p, q, s));
        }
      }

      // The shadow on the land.
      if (sd < 24) {
        p.set(st.x, base + 4, st.z);
        s.set(R * 0.95, 4, R * 0.85);
        this.shadowers.setMatrixAt(sd++, m.compose(p, q, s));
      }
    });

    list.sort((a, b) => b.d - a.d);
    for (let k = 0; k < list.length; k++) {
      const it = list[k];
      p.set(it.x, it.y, it.z);
      this.puffs.setMatrixAt(k, m.compose(p, q, s.set(1, 1, 1)));
      this.puffAttr.setXYZW(k, it.seed, it.size, it.top, it.alpha);
    }
    this.puffs.count = list.length;
    this.shafts.count = sh;
    this.drops.count = dr;
    this.shadowers.count = sd;
    for (const mesh of [this.puffs, this.shafts, this.drops, this.shadowers]) mesh.instanceMatrix.needsUpdate = true;
    this.puffAttr.needsUpdate = true;
    this.shaftAttr.needsUpdate = true;
    this.leanAttr.needsUpdate = true;
  }

  clear() {
    this.puffs.count = this.shafts.count = this.drops.count = this.shadowers.count = 0;
  }
}
