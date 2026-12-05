// Draws the world's creatures: rigged, animated models (baked by
// tools/bake-creatures) drawn as one instanced mesh per model. The skeleton
// poses live in a half-float texture, one row per frame, and the vertex shader
// skins each instance from its own frame, so hundreds of people and animals
// walk, graze, work and fall for the cost of a few draw calls.
import * as THREE from 'three';
import { assetUrl } from '../build.js';
import { litMaterial } from './materials.js';
import { DAYS_PER_YEAR } from '../sim/simulation.js';
import { raceOf } from '../sim/races.js';
import { BANNERS } from '../sim/realms.js';

// ---------------------------------------------------------------- palette

/** Colours the shader can pick per instance (sRGB). */
const SWATCHES = {
  skin: ['#f3cfae', '#e8b993', '#d49e76', '#b97d55', '#8e5a3a', '#6b4129'],
  hair: ['#2a1c14', '#4a2f1d', '#6d4526', '#9a6a38', '#c79c5e', '#1a1411', '#8c3a1c', '#b9b3aa'],
  cloth: ['#cfc2a1', '#b9a27a', '#7a5a3c', '#5e4630', '#9a3f2e', '#7e2f2a', '#3f5c82', '#2f4a63', '#56703d', '#3f5a33', '#b08a3c', '#7d776c', '#5a3f5e', '#e2dccb'],
  legs: ['#4b3d30', '#3a3129', '#5a4a3a', '#3b4250', '#4e4a3d', '#2e2a26'],
  wool: ['#f6f1e6', '#efe8d8', '#e8dfcc', '#faf6ee', '#d9cfbd', '#4a403a'],
  deer: ['#ffffff', '#f2e6dc', '#e6d6c8', '#fff4ea'],
  wolf: ['#9a9ca3', '#83858c', '#b4b4b6', '#6c6e75', '#a39a8e'],
  // The other peoples: fair elves in greens and silver, ruddy dwarves in deep
  // reds and blues, green-skinned orcs in leather and dark hide.
  elfSkin: ['#f6e2cc', '#efd8c0', '#e8d0bc', '#f4e6d8', '#e0c4a8'],
  elfHair: ['#e8d8a0', '#d8d0c0', '#c8a060', '#2a2420', '#a04a28', '#f0ecdc'],
  elfCloth: ['#e8e4d8', '#8aa880', '#5e7e5a', '#c8c0a0', '#6a8aa0', '#a89060', '#3e5a48', '#d0d8e0'],
  dwarfSkin: ['#e8b090', '#d89a7a', '#c88a66', '#b87858', '#f0c0a0'],
  dwarfHair: ['#8a3018', '#b04a20', '#4a2f1d', '#1a1411', '#c87a30', '#6d4526'],
  dwarfCloth: ['#7a2a24', '#3a4a6a', '#6a5030', '#4a4440', '#8a6a2a', '#2e3a4a', '#5a2a30'],
  orcSkin: ['#7a9a5a', '#6a8a4a', '#5a7a40', '#8aa070', '#6e7e4a', '#4e6a3a', '#8a8a5a'],
  orcHair: ['#1a1411', '#2a1c14', '#3a2a20', '#1e1a16'],
  orcCloth: ['#5a4030', '#3a2e26', '#6a2a20', '#4a3a2a', '#7a6a50', '#2e2620', '#6a5a40'],
  // Soldiers wear their realm's banner colours (the same order as BANNERS in settlements.js).
  banner: BANNERS,
  // The plague-stricken go pale and grey-green.
  sick: ['#a8b490'],
  fish: ['#cc5b3d', '#6a8aa8', '#c8a040', '#7a9a7a', '#b8b8c0', '#4a6a8a'],
  fishFin: ['#cca766', '#a8c0d0', '#e0c080'],
  goblin: ['#6f8f3e', '#5f7f36', '#839a52', '#56703a', '#7a8a46'],
  skeleton: ['#e6dcc4', '#d8cdb0', '#efe6d2', '#c8bca0'],
  spider: ['#2a2420', '#3a3028', '#1e1e22', '#4a3a2a'],
  spiderMark: ['#7a1010', '#a06010', '#5a1a3a'],
  dragon: ['#8a2418', '#2e5a2a', '#2a2a30', '#8a6a20', '#3a4a7a'],
  dragonWing: ['#5a1a14', '#1e3a1c', '#1a1a1e', '#6a4a14', '#283458'],
  zombieSkin: ['#8a9a7a', '#7a8a6e', '#9aa088', '#6e7a62'],
  rags: ['#5a5244', '#4a4438', '#6a5e4a', '#3e3a32', '#5e4a3a'],
  trollSkin: ['#7a8a6a', '#6a7a70', '#8a8a76', '#5e6e5a'],
  trollHide: ['#4a3a2a', '#5a4630', '#3a3026'],
  ghost: ['#cfe0ff'],
};

const PALETTE = [];
const SLOT = {};
for (const [name, list] of Object.entries(SWATCHES)) {
  SLOT[name] = PALETTE.length;
  for (const hex of list) PALETTE.push(new THREE.Color(hex)); // linear
}
const GREY_HAIR = SLOT.hair + SWATCHES.hair.length - 1;

function pick(name, n) {
  return SLOT[name] + (n % SWATCHES[name].length);
}

/** Palette slots for one creature: [skin, hair, clothA, clothB]. */
function coloursFor(c, out) {
  const s = c.seed;
  switch (c.species) {
    case 'human': {
      const r = c.race && c.race !== 'human' ? c.race : '';
      const cloth = r ? `${r}Cloth` : 'cloth';
      out[0] = pick(r ? `${r}Skin` : 'skin', s >> 2);
      out[1] = c.age > DAYS_PER_YEAR * 52 * raceOf(c).life ? GREY_HAIR : pick(r ? `${r}Hair` : 'hair', s >> 5);
      out[2] = pick(cloth, s >> 8);
      out[3] = (s >> 12) % 3 === 0 ? pick(cloth, s >> 14) : pick('legs', s >> 14);
      if (c.sick) out[0] = SLOT.sick;
      if (c.tabard >= 0) {
        out[2] = SLOT.banner + c.tabard;
        out[3] = pick('legs', s >> 14);
      }
      break;
    }
    case 'sheep':
      out[0] = out[1] = 0;
      out[2] = s % 14 === 0 ? SLOT.wool + 5 : pick('wool', (s >> 3) % 5);
      out[3] = out[2];
      break;
    case 'deer':
      out[0] = out[1] = 0;
      out[2] = out[3] = pick('deer', s >> 3);
      break;
    case 'fish':
      out[0] = out[1] = 0;
      out[2] = pick('fish', s >> 3);
      out[3] = pick('fishFin', s >> 5);
      break;
    case 'spider':
      out[0] = out[1] = 0;
      out[2] = pick('spider', s >> 3);
      out[3] = pick('spiderMark', s >> 5);
      break;
    case 'dragon': {
      const k = (s >> 3) % SWATCHES.dragon.length;
      out[0] = out[1] = 0;
      out[2] = SLOT.dragon + k;
      out[3] = SLOT.dragonWing + k;
      break;
    }
    // The walking dead, trolls and ghosts wear people's bodies.
    case 'zombie':
      out[0] = pick('zombieSkin', s >> 2);
      out[1] = pick('hair', s >> 5);
      out[2] = pick('rags', s >> 8);
      out[3] = pick('rags', s >> 12);
      break;
    case 'troll':
      out[0] = pick('trollSkin', s >> 2);
      out[1] = pick('orcHair', s >> 5);
      out[2] = pick('trollHide', s >> 8);
      out[3] = pick('trollHide', s >> 12);
      break;
    case 'ghost':
      out[0] = out[1] = out[2] = out[3] = SLOT.ghost;
      break;
    default:
      out[0] = out[1] = 0;
      out[2] = out[3] = pick(c.species, s >> 3);
  }
  return out;
}

// ---------------------------------------------------------------- shaders

const SKIN_PARS = /* glsl */ `
  uniform highp sampler2D uBones;
  attribute vec4 aBase;
  attribute vec4 aBones;
  attribute vec4 aWeights;
  attribute vec4 aAnim;
  attribute vec3 aMix;
  mat4 gBone(float b, float row) {
    int x = int(b + 0.5) * 3;
    int y = int(row + 0.5);
    vec4 r0 = texelFetch(uBones, ivec2(x, y), 0);
    vec4 r1 = texelFetch(uBones, ivec2(x + 1, y), 0);
    vec4 r2 = texelFetch(uBones, ivec2(x + 2, y), 0);
    return mat4(r0.x, r1.x, r2.x, 0.0, r0.y, r1.y, r2.y, 0.0, r0.z, r1.z, r2.z, 0.0, r0.w, r1.w, r2.w, 1.0);
  }
  mat4 gPose(float row) {
    mat4 m = gBone(aBones.x, row) * aWeights.x;
    if (aWeights.y > 0.0) m += gBone(aBones.y, row) * aWeights.y;
    if (aWeights.z > 0.0) m += gBone(aBones.z, row) * aWeights.z;
    if (aWeights.w > 0.0) m += gBone(aBones.w, row) * aWeights.w;
    return m;
  }
`;

// aAnim: rows of this frame and the next, and of the pose being faded from.
// aMix: (blend to next frame, blend of the old pose's frames, weight of the old pose)
const SKIN_BASE = /* glsl */ `
  mat4 gSkin = gPose(aAnim.x);
  if (aMix.x > 0.001) gSkin = gSkin * (1.0 - aMix.x) + gPose(aAnim.y) * aMix.x;
  if (aMix.z > 0.001) {
    mat4 gOld = gPose(aAnim.z);
    if (aMix.y > 0.001) gOld = gOld * (1.0 - aMix.y) + gPose(aAnim.w) * aMix.y;
    gSkin = gSkin * (1.0 - aMix.z) + gOld * aMix.z;
  }
`;

function skinShader(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${SKIN_PARS}`)
    .replace('#include <skinbase_vertex>', SKIN_BASE)
    .replace('#include <skinnormal_vertex>', 'objectNormal = normalize((gSkin * vec4(objectNormal, 0.0)).xyz);')
    .replace('#include <skinning_vertex>', 'transformed = (gSkin * vec4(transformed, 1.0)).xyz;');
}

function makeMaterials(texture, ghost = false) {
  const palette = PALETTE.map((c) => new THREE.Vector3(c.r, c.g, c.b));
  const material = litMaterial(
    ghost ? { vertexColors: true, transparent: true, opacity: 0.4, depthWrite: false, emissive: new THREE.Color('#4a6a9a'), emissiveIntensity: 0.8 } : { vertexColors: true },
    {
      key: ghost ? 'creature-ghost' : 'creature',
      brushScale: 4,
      grain: 0.05,
      extra: (shader) => {
        shader.uniforms.uBones = { value: texture };
        shader.uniforms.uPalette = { value: palette };
        skinShader(shader);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
            uniform vec3 uPalette[${PALETTE.length}];
            attribute vec4 aColors;`)
          .replace('#include <color_vertex>', `
            vColor.xyz = pow(aBase.rgb, vec3(2.2));
            int gPart = int(aBase.a * 255.0 + 0.5);
            if (gPart == 1) vColor.xyz *= uPalette[int(aColors.x + 0.5)];
            else if (gPart == 2) vColor.xyz *= uPalette[int(aColors.y + 0.5)];
            else if (gPart == 3) vColor.xyz *= uPalette[int(aColors.z + 0.5)];
            else if (gPart == 4) vColor.xyz *= uPalette[int(aColors.w + 0.5)];`);
      },
    },
  );
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uBones = { value: texture };
    skinShader(shader);
  };
  depth.customProgramCacheKey = () => 'creature-depth';
  return { material, depth };
}

// ---------------------------------------------------------------- loading

function decode(b64, Type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Type(bytes.buffer);
}

function buildModel(name, d) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(decode(d.position, Float32Array), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(decode(d.normal, Int8Array), 4, true));
  g.setAttribute('aBase', new THREE.BufferAttribute(decode(d.color, Uint8Array), 4, true));
  g.setAttribute('aBones', new THREE.BufferAttribute(decode(d.bones4, Uint8Array), 4, false));
  g.setAttribute('aWeights', new THREE.BufferAttribute(decode(d.weights, Uint8Array), 4, true));
  g.setIndex(new THREE.BufferAttribute(decode(d.index, d.index32 ? Uint32Array : Uint16Array), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, d.height / 2, 0), Math.max(d.height, d.length));
  const texture = new THREE.DataTexture(decode(d.matrices, Uint16Array), d.bones * 3, d.frames, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const model = { name, species: d.species, height: d.height, length: d.length, clips: d.clips, geometry: g, texture, ...makeMaterials(texture) };
  // The far version: the same vertices, bones and clips, far fewer triangles. It needs a
  // geometry of its own, since each batch hangs its instance attributes on the geometry.
  if (d.lod) {
    const far = new THREE.BufferGeometry();
    for (const key of ['position', 'normal', 'aBase', 'aBones', 'aWeights']) far.setAttribute(key, g.getAttribute(key));
    far.setIndex(new THREE.BufferAttribute(decode(d.lod.index, d.lod.index32 ? Uint32Array : Uint16Array), 1));
    far.boundingSphere = g.boundingSphere;
    model.far = { ...model, geometry: far };
  }
  return model;
}

let pending = null;

/** Load the baked creature models once. Resolves to { name: model } or null. */
export function loadCreatureModels(url = assetUrl('assets/creatures.json')) {
  if (pending) return pending;
  pending = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    })
    .then((json) => {
      const models = {};
      for (const [name, d] of Object.entries(json.models)) models[name] = buildModel(name, d);
      return models;
    })
    .catch((err) => {
      console.warn('Creature models could not be loaded.', err);
      return null;
    });
  return pending;
}

// ---------------------------------------------------------------- behaviour

/** Ground speed (world units a second) at which each walk plays at normal rate. */
const STRIDE = { human: 0.42, sheep: 0.38, deer: 0.5, wolf: 0.6, fish: 0.35, goblin: 0.36, troll: 0.7, spider: 0.8, skeleton: 0.55, zombie: 0.22, ghost: 0.3, dragon: 3 };
/** Monsters drawn bigger than the model they share. */
const SCALE = { troll: 1.75, dragon: 1.8 };
const RUN_STRIDE = { deer: 1.7 };
const FADE = 0.22;

const HUMANS = ['folk_m1', 'folk_f1', 'folk_m2', 'folk_f2'];

function modelNameFor(c) {
  if (c.species === 'zombie' || c.species === 'troll' || c.species === 'ghost') return HUMANS[c.seed % HUMANS.length];
  if (c.species === 'human') {
    const name = HUMANS[c.seed % HUMANS.length];
    // Dwarf men all wear beards.
    return c.race === 'dwarf' && name === 'folk_m1' ? 'folk_m2' : name;
  }
  return c.species;
}

/** What should this creature be doing, and how fast? */
function chooseClip(c, t, model) {
  const clips = model.clips;
  const speed = t.speed;
  // A dragon asleep in its lair lies curled on the ground.
  if (c.mode === 'sleep' && c.species === 'dragon' && clips.die) return ['die', 1];
  if (speed > 0.02) {
    t.rest = 0;
    if (clips.run && (c.state === 'flee' || speed > RUN_STRIDE[c.species] * 0.55)) return ['run', speed / RUN_STRIDE[c.species]];
    if (c.species === 'sheep' && c.state === 'flee' && clips.hop) return ['hop', 1.3];
    const k = speed / STRIDE[c.species];
    // Bringing home food, timber or stone.
    if (c.carry && clips.carry) return ['carry', k];
    return [clips.walk ? 'walk' : 'idle', c.state === 'chase' ? Math.max(1.4, k) : k];
  }
  // At work, sitting or talking: the settlement says which.
  if (c.act && clips[c.act]) {
    t.restClip = null;
    // A long stint at work has its breathers: straighten up a moment, now and then.
    if (c.act === 'work' && clips.idle) {
      if ((t.rest + (c.seed % 20)) % 20 > 16) return ['idle', 1];
    }
    // Talkers take turns: listen a while, then talk.
    if (c.act === 'chat' && clips.idle && (t.rest + (c.seed % 12)) % 12 > 7) return ['idle', 1];
    return [c.act, 1];
  }
  // Standing still: pick something to do, and keep at it for a while.
  if (!t.restClip || t.rest > t.restFor) {
    const r = Math.random();
    let clip = 'idle';
    if (c.species === 'human') clip = r < 0.22 ? 'work' : r < 0.27 ? 'cheer' : 'idle';
    else if (clips.graze && r < 0.5) clip = 'graze';
    t.restClip = clip;
    t.rest = 0;
    t.restFor = clip === 'idle' ? 4 + Math.random() * 6 : 2.5 + Math.random() * 3;
  }
  return [t.restClip, 1];
}

const tmpColours = [0, 0, 0, 0];

/** Frame rows for a clip at a time: [row, nextRow, blend]. */
function frameAt(info, time, loop) {
  const f = Math.max(0, time * info.fps);
  let i0 = Math.floor(f);
  let frac = f - i0;
  let i1;
  if (loop) {
    i0 %= info.frames;
    i1 = (i0 + 1) % info.frames;
  } else {
    if (i0 >= info.frames - 1) {
      i0 = info.frames - 1;
      frac = 0;
    }
    i1 = Math.min(info.frames - 1, i0 + 1);
  }
  return [info.start + i0, info.start + i1, frac];
}

// ---------------------------------------------------------------- view

/** Distance from the camera within which people and animals are drawn in full detail. */
const DETAIL_NEAR = 70;
const frustumOf = new THREE.Frustum();
const projView = new THREE.Matrix4();

function viewFrustum(camera) {
  camera.updateMatrixWorld();
  projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return frustumOf.setFromProjectionMatrix(projView);
}

class ModelBatch {
  constructor(model, group, shadows, far = false) {
    this.model = model;
    this.far = far;
    this.group = group;
    this.shadows = shadows;
    this.mesh = null;
    this.n = 0;
  }

  ensure(count) {
    if (this.mesh && this.mesh.instanceMatrix.count >= count) return;
    const cap = Math.max(32, 2 ** Math.ceil(Math.log2(count + 1)));
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
    }
    const geo = this.model.geometry;
    const mesh = new THREE.InstancedMesh(geo, this.model.material, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.mix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.colours = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    // Instance attributes belong to the geometry, which every batch of this model shares.
    geo.setAttribute('aAnim', this.anim);
    geo.setAttribute('aMix', this.mix);
    geo.setAttribute('aColors', this.colours);
    mesh.frustumCulled = false;
    mesh.castShadow = this.shadows && !this.far;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = this.model.depth;
    mesh.count = 0;
    this.mesh = mesh;
    this.group.add(mesh);
  }

  begin() {
    this.n = 0;
  }

  push(matrix, rows, mix, colours) {
    const k = this.n++;
    this.ensure(this.n);
    this.mesh.setMatrixAt(k, matrix);
    this.anim.array.set(rows, k * 4);
    this.mix.array.set(mix, k * 3);
    this.colours.array.set(colours, k * 4);
  }

  end() {
    if (!this.mesh) return;
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.anim.needsUpdate = true;
    this.mix.needsUpdate = true;
    this.colours.needsUpdate = true;
  }
}

export class CreatureView {
  constructor(world, data, scene) {
    this.world = world;
    this.data = data;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'creatures';
    scene.add(this.group);
    this.models = null;
    this.batches = {};
    this.track = new Map();
    /** Bodies of the recently dead, left to fall and fade. */
    this.corpses = [];
    this.shadows = true;
    this.count = 0;
  }

  setModels(models) {
    this.models = models;
  }

  setShadows(on) {
    this.shadows = on;
    for (const b of Object.values(this.batches)) {
      b.shadows = on;
      if (b.mesh) b.mesh.castShadow = on && !b.far;
    }
  }

  batch(name) {
    let b = this.batches[name];
    if (!b && this.models?.[name]) b = this.batches[name] = new ModelBatch(this.models[name], this.group, this.shadows);
    return b;
  }

  /** The cheap batch for a model seen from afar: fewer triangles and no shadow. */
  farBatch(name) {
    const key = `${name}:far`;
    let b = this.batches[key];
    if (!b && this.models?.[name]?.far) b = this.batches[key] = new ModelBatch(this.models[name].far, this.group, this.shadows, true);
    return b ?? this.batch(name);
  }

  /** Ghosts, drawn see-through on a person's body. */
  ghostBatch(name) {
    const key = `${name}:ghost`;
    let b = this.batches[key];
    if (!b && this.models?.[name]) {
      const m = this.models[name];
      m.ghost ??= { ...m, ...makeMaterials(m.texture, true) };
      b = this.batches[key] = new ModelBatch(m.ghost, this.group, false, true);
    }
    return b;
  }

  /** A creature has died: keep its body for a moment. */
  die(c, cause) {
    const t = this.track.get(c.id);
    this.track.delete(c.id);
    // Ghosts fade; fish are gone beneath the water.
    if (c.species === 'ghost' || c.species === 'fish') return;
    if (this.corpses.length > 120) this.corpses.shift();
    this.corpses.push({ c: { ...c }, cause, t: 0, from: t ? { clip: t.clip, time: t.time } : null, spin: Math.random() < 0.5 ? 1 : -1 });
  }

  /** Pose and place every creature; those far from the camera are left out. */
  update(dt, camPos = null, camera = null) {
    if (!this.models) return;
    // Past this they are a pixel or two: not worth skinning.
    const far2 = 230 * 230 - (camPos ? camPos.y * camPos.y : 0);
    // Past this a figure is small enough for its plain version, which casts no shadow.
    const near2 = DETAIL_NEAR * DETAIL_NEAR - (camPos ? camPos.y * camPos.y : 0);
    const frustum = camera ? viewFrustum(camera) : null;
    const ball = new THREE.Sphere(new THREE.Vector3(), 3);
    for (const b of Object.values(this.batches)) b.begin();
    const seen = new Set();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const rows = [0, 0, 0, 0];
    const mix = [0, 0, 0];
    const step = Math.min(dt, 0.1);

    for (const c of this.world.creatures) {
      const d2 = camPos ? (c.x - camPos.x) ** 2 + (c.z - camPos.z) ** 2 : 0;
      let hidden = c.inside || d2 > far2;
      if (!hidden && frustum) {
        ball.center.set(c.x, this.data.heightAt(c.x, c.z) + 1, c.z);
        hidden = !frustum.intersectsSphere(ball);
      }
      if (hidden) {
        seen.add(c.id);
        // Keep its last place, so it does not seem to have sprinted when seen again.
        const t = this.track.get(c.id);
        if (t) {
          t.x = c.x;
          t.z = c.z;
        }
        continue;
      }
      const name = modelNameFor(c);
      const batch = c.species === 'ghost' ? this.ghostBatch(name) : d2 > near2 ? this.farBatch(name) : this.batch(name);
      if (!batch) continue;
      const model = batch.model;
      seen.add(c.id);
      let t = this.track.get(c.id);
      if (!t) {
        t = { x: c.x, z: c.z, speed: 0, clip: 'idle', time: Math.random() * 5, old: null, oldTime: 0, fade: 0, born: 0, rate: 1, rest: 0 };
        this.track.set(c.id, t);
      }
      const moved = Math.hypot(c.x - t.x, c.z - t.z);
      t.x = c.x;
      t.z = c.z;
      if (step > 0) t.speed += (moved / step - t.speed) * Math.min(1, step * 6);
      t.rest += step;
      const [want, rate] = chooseClip(c, t, model);
      const clip = model.clips[want] ? want : 'idle';
      if (clip !== t.clip) {
        t.old = t.clip;
        t.oldTime = t.time;
        t.fade = 1;
        t.clip = clip;
        t.time = clip === 'walk' || clip === 'run' ? t.time : 0;
      }
      t.rate += (Math.min(2.6, Math.max(0.5, rate)) - t.rate) * Math.min(1, step * 5);
      t.time += step * (clip === 'idle' || clip === 'graze' || clip === 'work' || clip === 'cheer' || clip === 'fight' ? 1 : t.rate);
      t.fade = Math.max(0, t.fade - step / FADE);
      t.born = Math.min(1, t.born + step * 2.5);

      const [a0, a1, fa] = frameAt(model.clips[clip], t.time, model.clips[clip].loop !== false);
      rows[0] = a0;
      rows[1] = a1;
      mix[0] = fa;
      mix[2] = 0;
      if (t.fade > 0 && t.old && model.clips[t.old]) {
        const [b0, b1, fb] = frameAt(model.clips[t.old], t.oldTime, true);
        rows[2] = b0;
        rows[3] = b1;
        mix[1] = fb;
        mix[2] = t.fade * t.fade * (3 - 2 * t.fade);
      }

      const young = c.age < DAYS_PER_YEAR * (c.species === 'human' ? 16 : 1.5)
        ? 0.55 + 0.45 * Math.min(1, c.age / (DAYS_PER_YEAR * (c.species === 'human' ? 16 : 1.5)))
        : 1;
      const k = young * (0.94 + (c.seed % 97) / 800) * (0.3 + 0.7 * t.born) * (SCALE[c.species] ?? 1);
      p.set(c.x, this.data.heightAt(c.x, c.z) + lift(c, t, step), c.z);
      if (c.species === 'fish') {
        // Under the water, out of sight, but now and then one leaps.
        const period = 7 + (c.seed % 9);
        const u = ((t.time + (c.seed % 97) * 0.37) % period) / 0.8;
        p.y = -0.22 - (c.seed % 5) * 0.04 + (u < 1 ? Math.sin(u * Math.PI) * 0.55 : 0);
      }
      q.setFromAxisAngle(up, c.dir);
      if (c.race) {
        const r = raceOf(c);
        s.set(k * r.width, k * r.height, k * r.width);
      } else s.setScalar(k);
      m.compose(p, q, s);
      batch.push(m, rows, mix, coloursFor(c, tmpColours));
    }

    this.drawCorpses(step, m, q, p, s, rows, mix);
    this.count = 0;
    for (const b of Object.values(this.batches)) {
      b.end();
      this.count += b.n;
    }
    if (this.track.size > seen.size + 64) {
      for (const id of this.track.keys()) if (!seen.has(id)) this.track.delete(id);
    }
  }

  drawCorpses(step, m, q, p, s, rows, mix) {
    const LIE = 5;
    const SINK = 2.5;
    const fwd = new THREE.Vector3();
    const tilt = new THREE.Quaternion();
    this.corpses = this.corpses.filter((d) => {
      d.t += step;
      const c = d.c;
      const batch = this.batch(modelNameFor(c));
      if (!batch || d.t > LIE + SINK) return false;
      const model = batch.model;
      const own = model.clips.die ?? (c.species === 'human' ? model.clips.fall : null);
      let fall = 0;
      if (own) {
        const [a0, a1, fa] = frameAt(own, d.t, false);
        rows[0] = a0;
        rows[1] = a1;
        mix[0] = fa;
        mix[2] = 0;
        // People sag to their knees, then topple over.
        if (!model.clips.die) fall = smooth((d.t - 0.7) / 0.6);
      } else {
        const info = d.from && model.clips[d.from.clip] ? model.clips[d.from.clip] : model.clips.idle;
        const [a0, a1, fa] = frameAt(info, d.from?.time ?? 0, true);
        rows[0] = a0;
        rows[1] = a1;
        mix[0] = fa;
        mix[2] = 0;
        fall = smooth(d.t / 0.55);
      }
      const sink = Math.max(0, d.t - LIE) / SINK;
      const young = c.age < DAYS_PER_YEAR * 1.5 && c.species !== 'human' ? 0.7 : 1;
      const k = young * (0.94 + (c.seed % 97) / 800) * (SCALE[c.species] ?? 1);
      // Fall onto one side about the line the body faces along.
      fwd.set(Math.sin(c.dir), 0, Math.cos(c.dir));
      tilt.setFromAxisAngle(fwd, fall * (Math.PI / 2) * 0.92 * d.spin);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.dir).premultiply(tilt);
      const side = fall * model.height * 0.16 * k;
      p.set(c.x, this.data.heightAt(c.x, c.z) + side - sink * model.height * 0.5 * k, c.z);
      s.setScalar(k);
      m.compose(p, q, s);
      batch.push(m, rows, mix, coloursFor(c, tmpColours));
      return true;
    });
  }

  dispose() {
    for (const b of Object.values(this.batches)) b.mesh?.dispose();
    this.scene.remove(this.group);
  }
}

/** How far above the ground a creature is drawn: dragons fly, ghosts float. */
function lift(c, t, step) {
  if (c.species === 'dragon') {
    const want = c.mode === 'sleep' ? 0 : c.state === 'chase' ? 1.2 : c.mode === 'raid' ? 4.5 : 7;
    t.alt = (t.alt ?? want) + (want - (t.alt ?? want)) * Math.min(1, step * 0.8);
    return t.alt;
  }
  if (c.species === 'ghost') return 0.15 + Math.sin(t.time * 1.7 + c.seed) * 0.07;
  return 0;
}

function smooth(x) {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}
