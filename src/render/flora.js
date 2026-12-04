// Trees, bushes, rocks and cacti, generated in code and scattered from the
// world's flora density. Built per terrain chunk as instanced meshes.
import * as THREE from '../../vendor/three.module.min.js';
import { Biome, SNOWLINE_HEIGHT } from '../sim/biomes.js';
import { Surface } from '../sim/world.js';
import { hash2, seedFrom } from '../sim/rng.js';
import { GLSL_COMMON, GLSL_LIGHT, sharedUniforms } from './shaders.js';

// ---------------------------------------------------------------- geometry helpers

function paint(geo, colorFn) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorFn(c, pos.getX(i), pos.getY(i), pos.getZ(i));
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function solid(geo, hex) {
  const base = new THREE.Color(hex);
  return paint(geo, (c) => c.copy(base));
}

/** Vertical gradient: darker underneath, lighter on top. */
function shaded(geo, hex, topHex, y0, y1) {
  const a = new THREE.Color(hex);
  const b = new THREE.Color(topHex);
  return paint(geo, (c, x, y) => c.copy(a).lerp(b, Math.min(1, Math.max(0, (y - y0) / (y1 - y0)))));
}

function merge(parts) {
  let count = 0;
  for (const g of parts) count += g.index ? g.index.count : g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  let o = 0;
  for (let g of parts) {
    if (g.index) g = g.toNonIndexed();
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const c = g.attributes.color.array;
    pos.set(p, o * 3);
    nor.set(n, o * 3);
    col.set(c, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

function at(geo, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0) {
  geo.scale(sx, sy, sz);
  if (rx) geo.rotateX(rx);
  if (rz) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

function blob(radius, detail = 1) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  // Lumpy, hand-made silhouettes.
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.12 * Math.sin(x * 9.1 + y * 5.3) * Math.cos(z * 7.7);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

const TRUNK = '#6b4a32';
const TRUNK_DARK = '#4e3a2c';

function makeTypes() {
  const T = {};
  T.broadleaf = merge([
    solid(at(new THREE.CylinderGeometry(0.08, 0.13, 0.8, 6), 0, 0.4, 0), TRUNK),
    shaded(at(blob(0.62), 0, 1.12, 0, 1, 0.86, 1), '#3f6b2c', '#86b04a', 0.6, 1.6),
    shaded(at(blob(0.42, 0), 0.28, 1.42, 0.12), '#4a7a31', '#9bc256', 1.1, 1.85),
  ]);
  const pineCones = (snow) => {
    const parts = [solid(at(new THREE.CylinderGeometry(0.06, 0.1, 0.6, 5), 0, 0.3, 0), TRUNK_DARK)];
    const tiers = [
      [0.62, 0.95, 0.78],
      [0.47, 0.82, 1.22],
      [0.31, 0.72, 1.62],
    ];
    for (const [r, h, y] of tiers) {
      const g = at(new THREE.ConeGeometry(r, h, 7), 0, y, 0);
      if (snow) {
        const dark = new THREE.Color('#2f5136');
        const white = new THREE.Color('#eef4f7');
        paint(g, (c, x, yy) => c.copy(dark).lerp(white, yy > y + h * 0.05 ? 0.85 : 0.08));
      } else {
        shaded(g, '#24482d', '#4f7d3c', y - h / 2, y + h / 2);
      }
      parts.push(g);
    }
    return merge(parts);
  };
  T.pine = pineCones(false);
  T.snowpine = pineCones(true);
  T.swamptree = merge([
    solid(at(new THREE.CylinderGeometry(0.07, 0.16, 1.2, 6), 0, 0.6, 0), '#4d4433'),
    shaded(at(blob(0.7), 0, 1.25, 0, 1.15, 0.5, 1.15), '#3c4a29', '#6f7f3c', 1.0, 1.5),
  ]);
  T.deadtree = merge([
    solid(at(new THREE.CylinderGeometry(0.04, 0.09, 1.2, 5), 0, 0.6, 0), '#5d5249'),
    solid(at(new THREE.CylinderGeometry(0.02, 0.04, 0.55, 4), 0.18, 0.95, 0, 1, 1, 1, 0, -0.9), '#5d5249'),
    solid(at(new THREE.CylinderGeometry(0.02, 0.035, 0.45, 4), -0.15, 0.75, 0.05, 1, 1, 1, 0.3, 0.8), '#5d5249'),
  ]);
  T.cactus = merge([
    shaded(at(new THREE.CylinderGeometry(0.12, 0.13, 1.0, 7), 0, 0.5, 0), '#4d7a3c', '#7fa85a', 0, 1),
    shaded(at(new THREE.CylinderGeometry(0.07, 0.07, 0.4, 6), 0.2, 0.62, 0, 1, 1, 1, 0, 0), '#4d7a3c', '#7fa85a', 0.4, 0.8),
    shaded(at(new THREE.CylinderGeometry(0.06, 0.06, 0.32, 6), -0.18, 0.48, 0), '#4d7a3c', '#7fa85a', 0.3, 0.64),
    solid(at(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 4), 0.12, 0.44, 0, 1, 1, 1, 0, Math.PI / 2), '#4d7a3c'),
    solid(at(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 4), -0.11, 0.34, 0, 1, 1, 1, 0, Math.PI / 2), '#4d7a3c'),
  ]);
  const rock = new THREE.DodecahedronGeometry(0.38, 0);
  rock.scale(1.1, 0.62, 0.95);
  rock.translate(0, 0.12, 0);
  const rockFlat = rock; // already non-indexed, so normals come out flat
  rockFlat.computeVertexNormals();
  T.rock = merge([shaded(rockFlat, '#6a645d', '#a29a8e', -0.1, 0.35)]);
  T.bush = merge([shaded(at(blob(0.3), 0, 0.22, 0, 1.2, 0.8, 1.2), '#3e6a2c', '#7fae48', 0, 0.45)]);
  return T;
}

// ---------------------------------------------------------------- material

const vertexShader = /* glsl */ `
  uniform float uTime;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vColor = color;
    #ifdef USE_INSTANCING_COLOR
      vColor *= instanceColor;
    #endif
    mat4 m = modelMatrix * instanceMatrix;
    vec4 wp = m * vec4(position, 1.0);
    // A light breeze in the canopy.
    float sway = sin(uTime * 1.4 + wp.x * 0.35 + wp.z * 0.21) * 0.045 * max(0.0, position.y - 0.5);
    wp.x += sway;
    wp.z += sway * 0.6;
    vNormal = normalize(mat3(m) * normal);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorld;
  ${GLSL_COMMON}
  ${GLSL_LIGHT}
  void main() {
    vec3 n = normalize(vNormal);
    float brush = vnoise(vWorld.xz * 2.3 + vWorld.y * 1.7);
    vec3 c = toonLight(vColor * (0.94 + brush * 0.12), n, brush);
    c = applyFog(c, vWorld);
    gl_FragColor = vec4(c, 1.0);
    #include <colorspace_fragment>
  }
`;

let TYPES = null;
let MATERIAL = null;

function shared() {
  if (!TYPES) {
    TYPES = makeTypes();
    MATERIAL = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      vertexColors: true,
      uniforms: { ...sharedUniforms },
    });
  }
  return { types: TYPES, material: MATERIAL };
}

// ---------------------------------------------------------------- placement

/** Pick a plant (or rock) for a cell. r is a 0..1 roll. */
function choose(biome, t, h, r) {
  switch (biome) {
    case Biome.FOREST:
      if (t < 0.36) return 'pine';
      if (t > 0.62) return r < 0.85 ? 'broadleaf' : 'bush';
      return r < 0.45 ? 'pine' : 'broadleaf';
    case Biome.GRASSLAND:
      return r < 0.62 ? 'broadleaf' : 'bush';
    case Biome.HILLS:
      return r < 0.5 ? 'pine' : r < 0.7 ? 'broadleaf' : 'rock';
    case Biome.MOUNTAIN:
      return h < SNOWLINE_HEIGHT - 8 && r < 0.6 ? 'pine' : 'rock';
    case Biome.TUNDRA:
      return r < 0.55 ? 'snowpine' : r < 0.8 ? 'bush' : 'rock';
    case Biome.SNOW:
      return r < 0.7 ? 'snowpine' : 'rock';
    case Biome.SWAMP:
      return r < 0.7 ? 'swamptree' : 'bush';
    case Biome.DESERT:
      return r < 0.7 ? 'cactus' : 'rock';
    case Biome.BADLANDS:
      return r < 0.35 ? 'deadtree' : r < 0.5 ? 'cactus' : 'rock';
    case Biome.VOLCANO:
      return r < 0.3 ? 'deadtree' : 'rock';
    case Biome.BEACH:
      return 'rock';
    default:
      return null;
  }
}

const SCALE = { broadleaf: [0.8, 1.25], pine: [0.8, 1.35], snowpine: [0.75, 1.25], swamptree: [0.85, 1.2],
  deadtree: [0.7, 1.1], cactus: [0.7, 1.15], rock: [0.5, 1.6], bush: [0.7, 1.3] };

const seedCache = new WeakMap();

/**
 * Build the plants for one square of cells. Returns a Group, or null when bare.
 */
export function buildFlora(world, x0, z0, size) {
  const { types, material } = shared();
  let seed = seedCache.get(world);
  if (seed === undefined) {
    seed = seedFrom(String(world.params.seed ?? 'genesis')) ^ 0x5eed;
    seedCache.set(world, seed);
  }
  const W = world.width;
  const placed = {};
  const x1 = Math.min(x0 + size, W - 1);
  const z1 = Math.min(z0 + size, world.depth - 1);
  const add = (type, x, z, k) => {
    const r1 = hash2(x * 7 + k, z * 13 - k, seed + 11);
    const r2 = hash2(x * 3 - k, z * 5 + k, seed + 23);
    const r3 = hash2(x + k * 17, z - k * 29, seed + 37);
    const px = x + (r1 - 0.5) * 0.85;
    const pz = z + (r2 - 0.5) * 0.85;
    const py = world.sampleHeight(px, pz);
    if (py < 0.15) return;
    const [s0, s1] = SCALE[type];
    const s = s0 + (s1 - s0) * r3;
    (placed[type] ??= []).push(px, py - 0.04, pz, s, r1 * Math.PI * 2, r2);
  };
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const i = z * W + x;
      if (world.surface[i] & Surface.LAVA) continue;
      const h = world.height[i];
      if (h <= 0.2) continue;
      const b = world.biome[i];
      const f = world.flora[i] / 255;
      const t = world.temperature[i] / 255;
      const want = f * 1.35;
      const count = Math.floor(want) + (hash2(x, z, seed) < want % 1 ? 1 : 0);
      for (let k = 0; k < count; k++) {
        const type = choose(b, t, h, hash2(x + k * 101, z - k * 57, seed + 5));
        if (type) add(type, x, z, k);
      }
      // Scattered boulders in rough country.
      if ((b === Biome.MOUNTAIN || b === Biome.HILLS || b === Biome.BADLANDS) && hash2(x, z, seed + 77) < 0.035) {
        add('rock', x, z, 9);
      }
    }
  }
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const sv = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const c = new THREE.Color();
  for (const [type, arr] of Object.entries(placed)) {
    const n = arr.length / 6;
    const mesh = new THREE.InstancedMesh(types[type], material, n);
    for (let k = 0; k < n; k++) {
      const [px, py, pz, s, rot, r2] = arr.slice(k * 6, k * 6 + 6);
      const tilt = type === 'deadtree' || type === 'rock' ? (r2 - 0.5) * 0.3 : (r2 - 0.5) * 0.08;
      e.set(tilt, rot, tilt * 0.5);
      q.setFromEuler(e);
      sv.set(s, s * (type === 'rock' ? 0.7 + r2 * 0.6 : 0.9 + r2 * 0.25), s);
      pv.set(px, py, pz);
      m.compose(pv, q, sv);
      mesh.setMatrixAt(k, m);
      // Per-plant tint keeps a forest from looking stamped.
      const v = 0.86 + r2 * 0.24;
      c.setRGB(v * (0.97 + rot * 0.01), v, v * (1.02 - rot * 0.008));
      mesh.setColorAt(k, c);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  if (!group.children.length) return null;
  group.userData.count = Object.values(placed).reduce((a, arr) => a + arr.length / 6, 0);
  return group;
}

export function disposeFlora(group) {
  for (const mesh of group.children) mesh.dispose?.();
}
