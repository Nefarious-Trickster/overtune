// Water, sky and clouds.
import * as THREE from '../../vendor/three.module.min.js';
import { GLSL_COMMON, GLSL_LIGHT, sharedUniforms } from './shaders.js';
import { COLORS } from './palette.js';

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
  varying vec3 vWorld;
  ${GLSL_COMMON}
  ${GLSL_LIGHT}
  void main() {
    vec2 uv = (vWorld.xz + 0.5) / uWorldSize;
    // Past the map edge, carry on from the edge depth and fall away to open sea.
    vec2 inside = clamp(uv, vec2(0.0), vec2(1.0));
    float h = (texture2D(uDepth, inside).r * 2.0 - 1.0) * ${DEPTH_RANGE.toFixed(1)};
    float outside = length((uv - inside) * uWorldSize);
    h = mix(min(h, 0.0), -${DEPTH_RANGE.toFixed(1)}, smoothstep(0.0, 60.0, outside));
    float depth = -h;
    if (depth < -0.3) discard;

    float t = uTime;
    vec2 p = vWorld.xz;
    float n1 = fbm3(p * 0.06 + vec2(t * 0.02, t * 0.013));
    float n2 = fbm3(p * 0.21 - vec2(t * 0.05, -t * 0.04));

    vec3 c = mix(uShallow, uMid, smoothstep(0.2, 5.0, depth));
    c = mix(c, uDeep, smoothstep(5.0, 24.0, depth));
    // Painted swell: broad soft bands of lighter water.
    c *= 0.92 + smoothstep(0.5, 0.7, n1) * 0.12 + (n2 - 0.5) * 0.06;

    // Wave normal from the noise, for glints.
    vec3 wn = normalize(vec3((n2 - 0.5) * 0.5, 1.0, (n1 - 0.5) * 0.5));
    vec3 v = normalize(uCamPos - vWorld);
    vec3 hv = normalize(v + uSunDir);
    // Sun glitter: small broken sparkles rather than a mirror sheet.
    float spark = smoothstep(0.7, 0.82, vnoise(p * 1.4 + vec2(t * 0.35, -t * 0.27)));
    float spec = smoothstep(0.988, 0.997, dot(wn, hv)) * spark;
    spec *= 1.0 - smoothstep(120.0, 320.0, length(uCamPos - vWorld));
    c += uSunColor * spec * 0.45;

    // Foam: a bright lip at the shore and lines rolling in.
    float shore = 1.0 - smoothstep(0.0, 1.6, depth);
    float lines = smoothstep(0.55, 0.62, fract(depth * 0.9 - t * 0.22 + n2 * 0.7));
    float foam = max(1.0 - smoothstep(0.0, 0.35, depth + (n2 - 0.5) * 0.25), lines * shore * 0.7);
    c = mix(c, uFoam, foam * 0.85);

    float fres = pow(1.0 - clamp(v.y, 0.0, 1.0), 3.0);
    c = mix(c, uHemiSky * 0.9, fres * 0.35);
    // Deep water is opaque, so the sea past the map edge matches the sea inside it.
    float alpha = mix(0.5, 1.0, smoothstep(0.0, 14.0, depth));
    alpha = max(alpha, foam * 0.9);
    alpha = mix(alpha, 1.0, fres * 0.5);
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

const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
    gl_Position.z = gl_Position.w; // always at the far plane
  }
`;

const skyFrag = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uTime;
  varying vec3 vDir;
  ${GLSL_COMMON}
  void main() {
    vec3 d = normalize(vDir);
    float y = d.y;
    vec3 c = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 0.75, y), 0.65));
    float s = max(dot(d, uSunDir), 0.0);
    c += uSunColor * (pow(s, 6.0) * 0.18 + pow(s, 60.0) * 0.35);
    c = mix(c, uSunColor * 1.2, smoothstep(0.9965, 0.998, s));
    // Faint painted streaks of high cloud.
    vec2 p = d.xz / max(0.12, y + 0.08);
    float st = fbm3(vec2(p.x * 1.2, p.y * 4.0) + uTime * 0.004);
    c = mix(c, uHorizon * 1.06, smoothstep(0.55, 0.85, st) * smoothstep(0.02, 0.3, y) * 0.35);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

export class Sky {
  constructor(scene) {
    this.scene = scene;
    const geo = new THREE.SphereGeometry(1000, 32, 16);
    this.material = new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color(COLORS.skyZenith) },
        uHorizon: sharedUniforms.uFogColor,
        uSunDir: sharedUniforms.uSunDir,
        uSunColor: sharedUniforms.uSunColor,
        uTime: sharedUniforms.uTime,
      },
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  follow(camera) {
    this.mesh.position.copy(camera.position);
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------- clouds

const cloudVert = /* glsl */ `
  uniform float uTime;
  uniform vec4 uBounds; // minX, minZ, spanX, spanZ
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vec4 origin = m * vec4(0.0, 0.0, 0.0, 1.0);
    vec4 wp = m * vec4(position, 1.0);
    // Drift with the wind and wrap around the map.
    float drift = uTime * 1.6;
    float ox = mod(origin.x + drift - uBounds.x, uBounds.z) + uBounds.x;
    wp.x += ox - origin.x;
    vNormal = normalize(mat3(m) * normal);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const cloudFrag = /* glsl */ `
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  ${GLSL_LIGHT}
  void main() {
    vec3 n = normalize(vNormal);
    float ndl = dot(n, uSunDir);
    float lit = smoothstep(-0.2, 0.15, ndl);
    vec3 c = mix(vec3(0.62, 0.68, 0.8), vec3(1.0, 0.98, 0.94), lit);
    float d = length(vWorld - uCamPos);
    float a = smoothstep(60.0, 160.0, d) * 0.9;
    c = applyFog(c, vWorld);
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }
`;

export class Clouds {
  constructor(world, scene, seedRand) {
    this.scene = scene;
    const W = world.width;
    const D = world.depth;
    const margin = Math.max(W, D) * 0.35;
    const parts = [];
    const puffs = [
      [0, 0, 0, 1],
      [1.1, -0.15, 0.2, 0.8],
      [-1.0, -0.2, -0.1, 0.75],
      [0.4, 0.35, -0.5, 0.7],
      [-0.4, 0.25, 0.55, 0.65],
    ];
    for (const [x, y, z, r] of puffs) {
      const g = new THREE.IcosahedronGeometry(r * 4, 1);
      g.translate(x * 4, y * 4, z * 4);
      parts.push(g.index ? g.toNonIndexed() : g);
    }
    let count = 0;
    for (const g of parts) count += g.attributes.position.count;
    const pos = new Float32Array(count * 3);
    let o = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array, o);
      o += g.attributes.position.array.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    // Flat bottoms.
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < -1.2) p.setY(i, -1.2 - (p.getY(i) + 1.2) * 0.15);
    geo.computeVertexNormals();

    const n = Math.round(((W + 2 * margin) * (D + 2 * margin)) / 7000);
    this.material = new THREE.ShaderMaterial({
      vertexShader: cloudVert,
      fragmentShader: cloudFrag,
      transparent: true,
      depthWrite: false,
      uniforms: {
        ...sharedUniforms,
        uBounds: { value: new THREE.Vector4(-margin, -margin, W + margin * 2, D + margin * 2) },
      },
    });
    this.mesh = new THREE.InstancedMesh(geo, this.material, n);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(-margin + seedRand() * (W + margin * 2), 78 + seedRand() * 26, -margin + seedRand() * (D + margin * 2));
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), seedRand() * Math.PI * 2);
      const k = 0.7 + seedRand() * 1.1;
      s.set(k * (1 + seedRand() * 0.8), k * 0.8, k);
      m.compose(v, q, s);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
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
