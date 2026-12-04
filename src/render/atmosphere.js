// Water, sky and clouds, drawn to look real: water absorbs light with depth
// and reflects the sky, the sky scatters sunlight, clouds are soft and lit.
import * as THREE from 'three';
import { GLSL_COMMON, GLSL_LIGHT, sharedUniforms } from './shaders.js';
import { COLORS } from './palette.js';
import { Sky as SkyMesh } from 'three/addons/objects/Sky.js';

const DEPTH_RANGE = 30;

// ---------------------------------------------------------------- water

const waterVert = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const waterFrag = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uDepth;
  uniform vec2 uWorldSize;
  uniform vec3 uShallow;
  uniform vec3 uMid;
  uniform vec3 uDeep;
  uniform vec3 uFoam;
  uniform vec3 uSkyZenith;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  ${GLSL_LIGHT}

  // Gradient of a few moving octaves of noise: small wind waves on a long swell.
  vec2 waveSlope(vec2 p, float t) {
    vec2 g = vec2(0.0);
    float a = 0.5;
    float f = 0.35;
    for (int i = 0; i < 4; i++) {
      vec2 dir = vec2(cos(float(i) * 1.7 + 0.4), sin(float(i) * 1.7 + 0.4));
      vec2 q = p * f + dir * t * (0.25 + float(i) * 0.12);
      float e = 0.07;
      float n0 = vnoise(q);
      g += vec2(vnoise(q + vec2(e, 0.0)) - n0, vnoise(q + vec2(0.0, e)) - n0) / e * a * f;
      a *= 0.55;
      f *= 2.1;
    }
    return g;
  }

  vec3 skyColour(vec3 d) {
    float y = max(d.y, 0.0);
    return mix(uFogColor, uSkyZenith, pow(y, 0.5));
  }

  void main() {
    vec2 uv = (vWorld.xz + 0.5) / uWorldSize;
    // Past the map edge, carry on from the edge depth and fall away to open sea.
    vec2 inside = clamp(uv, vec2(0.0), vec2(1.0));
    float h = (texture2D(uDepth, inside).r * 2.0 - 1.0) * ${DEPTH_RANGE.toFixed(1)};
    float outside = length((uv - inside) * uWorldSize);
    h = mix(min(h, 0.0), -${DEPTH_RANGE.toFixed(1)}, smoothstep(0.0, 24.0, outside));
    float depth = -h;
    if (depth < -0.3) discard;

    float t = uTime;
    vec3 v = normalize(uCamPos - vWorld);
    float dist = length(uCamPos - vWorld);
    // Waves calm down with distance so the far sea does not shimmer.
    float calm = 1.0 - smoothstep(60.0, 400.0, dist) * 0.75;
    vec2 g = waveSlope(vWorld.xz, t) * 0.32 * calm;
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));

    // Light is absorbed with depth: clear and green-blue in the shallows, dark further out.
    vec3 body = mix(uShallow, uMid, smoothstep(0.1, 4.0, depth));
    body = mix(body, uDeep, smoothstep(4.0, 22.0, depth));
    float sunLit = max(dot(n, uSunDir), 0.0);
    body *= 0.55 + 0.45 * sunLit;

    // The sky reflected, more at grazing angles.
    vec3 r = reflect(-v, n);
    vec3 refl = skyColour(r);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 c = mix(body, refl, fres);

    // The sun's glint off the waves.
    vec3 hv = normalize(v + uSunDir);
    float nh = max(dot(n, hv), 0.0);
    float spec = pow(nh, 900.0) * 4.0 + pow(nh, 160.0) * 0.06;
    c += uSunColor * spec;

    // Surf: a thin wash where the water meets the shore.
    float n2 = fbm3(vWorld.xz * 0.9 + vec2(t * 0.15, -t * 0.1));
    float shore = 1.0 - smoothstep(0.0, 0.5, depth + (n2 - 0.5) * 0.35);
    float wash = smoothstep(0.62, 0.7, fract(depth * 1.4 - t * 0.18 + n2 * 0.5)) * (1.0 - smoothstep(0.0, 1.2, depth));
    float foam = max(shore * 0.75, wash * 0.35) * smoothstep(0.35, 0.65, n2 + 0.2);
    c = mix(c, uFoam, foam);

    // Shallow water shows the ground through it.
    float alpha = mix(0.35, 1.0, smoothstep(0.0, 6.0, depth));
    alpha = max(alpha, foam * 0.9);
    alpha = mix(alpha, 1.0, fres);
    c = applyFog(c, vWorld);
    gl_FragColor = vec4(c, alpha);
    #include <colorspace_fragment>
  }
`;

export class Water {
  constructor(world, scene) {
    this.world = world;
    this.scene = scene;
    const W = world.width;
    const D = world.depth;
    this.depthData = new Uint8Array(W * D);
    this.texture = new THREE.DataTexture(this.depthData, W, D, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.flipY = false;
    this.update(0, 0, W, D);

    const span = Math.max(W, D) * 12;
    const geo = new THREE.PlaneGeometry(span, span, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: waterVert,
      fragmentShader: waterFrag,
      transparent: true,
      depthWrite: false,
      uniforms: {
        ...sharedUniforms,
        uDepth: { value: this.texture },
        uWorldSize: { value: new THREE.Vector2(W, D) },
        uShallow: { value: new THREE.Color(COLORS.waterShallow) },
        uMid: { value: new THREE.Color(COLORS.waterMid) },
        uDeep: { value: new THREE.Color(COLORS.waterDeep) },
        uFoam: { value: new THREE.Color(COLORS.foam) },
        uSkyZenith: { value: new THREE.Color(COLORS.skyZenith) },
      },
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.set(W / 2, 0, D / 2);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    // A dark sea floor under everything, so open sea never shows the sky through it.
    const floorGeo = new THREE.PlaneGeometry(span, span, 1, 1);
    floorGeo.rotateX(-Math.PI / 2);
    this.floor = new THREE.Mesh(floorGeo, new THREE.MeshBasicMaterial({ color: COLORS.seabedDeep }));
    this.floor.position.set(W / 2, -DEPTH_RANGE - 6, D / 2);
    this.floor.frustumCulled = false;
    scene.add(this.floor);
  }

  update(x0, z0, x1, z1) {
    const w = this.world;
    const W = w.width;
    for (let z = Math.max(0, z0); z < Math.min(w.depth, z1); z++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
        const h = w.height[z * W + x];
        const v = (h / DEPTH_RANGE + 1) * 0.5;
        this.depthData[z * W + x] = Math.round(Math.min(1, Math.max(0, v)) * 255);
      }
    }
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh, this.floor);
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
    this.texture.dispose();
  }
}

// ---------------------------------------------------------------- sky

/**
 * A physically based sky (three's Sky: Rayleigh and Mie scattering) that also
 * lights the scene: it is rendered once into an environment map that every
 * material reflects and is lit by.
 */
export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.mesh = new SkyMesh();
    this.mesh.scale.setScalar(5000);
    const u = this.mesh.material.uniforms;
    u.turbidity.value = 4.5;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(sharedUniforms.uSunDir.value).multiplyScalar(1000);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    if (renderer) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = new THREE.Scene();
      const copy = new SkyMesh();
      copy.scale.setScalar(5000);
      for (const k of Object.keys(u)) copy.material.uniforms[k].value = u[k].value;
      env.add(copy);
      this.envTarget = pmrem.fromScene(env, 0, 1, 20000);
      scene.environment = this.envTarget.texture;
      scene.environmentIntensity = 0.55;
      pmrem.dispose();
      copy.geometry.dispose();
      copy.material.dispose();
    }
  }

  follow(camera) {
    this.mesh.position.copy(camera.position);
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.envTarget?.dispose();
  }
}

// ---------------------------------------------------------------- clouds

const cloudVert = /* glsl */ `
  attribute vec4 aCloud; // seed, size, puff brightness, unused
  varying vec2 vUv;
  varying float vSeed;
  varying float vShade;
  varying vec3 vWorld;
  void main() {
    vec3 centre = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec4 mv = viewMatrix * vec4(centre, 1.0);
    mv.xy += position.xy * aCloud.y * vec2(1.5, 0.75);
    vUv = position.xy * 2.0;
    vSeed = aCloud.x;
    vShade = aCloud.z;
    vWorld = centre;
    gl_Position = projectionMatrix * mv;
  }
`;

const cloudFrag = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uHemiSky;
  uniform vec3 uCamPos;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec2 vUv;
  varying float vSeed;
  varying float vShade;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float n = fbm3(vUv * 1.3 + vSeed * 13.0) * 0.6 + fbm3(vUv * 3.7 - vSeed * 7.0) * 0.3 + fbm3(vUv * 9.0 + vSeed) * 0.1;
    float dens = smoothstep(0.15, 0.95, (1.0 - r * r) * (0.35 + n * 0.9));
    if (dens < 0.01) discard;
    // Lit from above, grey and blue underneath.
    float top = clamp(vUv.y * 0.5 + 0.5 + (n - 0.5) * 0.5, 0.0, 1.0);
    vec3 shade = uHemiSky * 0.55 + vec3(0.12, 0.13, 0.16);
    vec3 lit = uSunColor * 1.05;
    vec3 c = mix(shade, lit, smoothstep(0.15, 0.85, top) * vShade);
    float d = length(uCamPos - vWorld);
    float alpha = dens * 0.6 * smoothstep(40.0, 140.0, d);
    float f = 1.0 - exp(-pow(d * uFogDensity * 0.35, 2.0));
    c = mix(c, uFogColor, clamp(f, 0.0, 1.0));
    gl_FragColor = vec4(c, alpha);
    #include <colorspace_fragment>
  }
`;

export class Clouds {
  constructor(world, scene, seedRand) {
    this.scene = scene;
    const W = world.width;
    const D = world.depth;
    const margin = Math.max(W, D) * 0.35;
    const n = Math.round(((W + 2 * margin) * (D + 2 * margin)) / 7000);
    const PUFFS = 12;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.ShaderMaterial({
      vertexShader: cloudVert,
      fragmentShader: cloudFrag,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uSunColor: sharedUniforms.uSunColor,
        uHemiSky: sharedUniforms.uHemiSky,
        uCamPos: sharedUniforms.uCamPos,
        uFogColor: sharedUniforms.uFogColor,
        uFogDensity: sharedUniforms.uFogDensity,
      },
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, n * PUFFS);
    const attr = new Float32Array(n * PUFFS * 4);
    this.bounds = { x: -margin, span: W + margin * 2 };
    this.items = [];
    for (let i = 0; i < n; i++) {
      const base = new THREE.Vector3(-margin + seedRand() * (W + margin * 2), 82 + seedRand() * 26, -margin + seedRand() * (D + margin * 2));
      const k = 0.7 + seedRand() * 1.0;
      for (let j = 0; j < PUFFS; j++) {
        const a = seedRand() * Math.PI * 2;
        const rr = Math.sqrt(seedRand()) * 9 * k;
        const off = new THREE.Vector3(Math.cos(a) * rr * 1.8, (seedRand() - 0.3) * 2 * k, Math.sin(a) * rr * 1.2);
        const idx = i * PUFFS + j;
        const size = (14 + seedRand() * 12) * k * (1 - rr / (18 * k));
        attr.set([seedRand() * 10, Math.max(5, size), 0.75 + seedRand() * 0.25, 0], idx * 4);
        this.items.push({ pos: base.clone().add(off), x0: base.x + off.x });
      }
    }
    geo.setAttribute('aCloud', new THREE.InstancedBufferAttribute(attr, 4));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.castShadow = false;
    this.update(0);
    scene.add(this.mesh);
  }

  /** Drift with the wind and wrap around the map. */
  update(time) {
    const m = new THREE.Matrix4();
    const { x, span } = this.bounds;
    const drift = time * 1.6;
    this.items.forEach((it, i) => {
      it.pos.x = (((it.x0 + drift - x) % span) + span) % span + x;
      m.makeTranslation(it.pos.x, it.pos.y, it.pos.z);
      this.mesh.setMatrixAt(i, m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  setVisible(v) {
    this.mesh.visible = v;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
