// Bakes rigged, animated FBX models into the compact form the game draws:
// one indexed mesh per model with bone indices and weights, plus a table of
// bone matrices for every frame of every clip (half floats). Runs in a browser
// (see bake.cjs), because three.js's FBXLoader needs one.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const fbx = new FBXLoader();

/** Part ids: how the game colours a vertex (see src/render/life.js). */
export const PART = { fixed: 0, skin: 1, hair: 2, clothA: 3, clothB: 4 };

const toHalf = THREE.DataUtils.toHalfFloat;

function b64(typed) {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function loadImageData(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, img.width, img.height);
}

/** Pose the skeleton from a clip at time t; every bone of the same name moves. */
function poser(root) {
  const byName = new Map();
  const rest = [];
  root.traverse((o) => {
    if (!o.isBone) return;
    if (!byName.has(o.name)) byName.set(o.name, []);
    byName.get(o.name).push(o);
    rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
  });
  const cache = new Map();
  return {
    byName,
    reset() {
      for (const [o, p, q, s] of rest) {
        o.position.copy(p);
        o.quaternion.copy(q);
        o.scale.copy(s);
      }
    },
    apply(clip, t) {
      let samplers = cache.get(clip);
      if (!samplers) {
        samplers = clip.tracks.map((tr) => {
          const dot = tr.name.lastIndexOf('.');
          return { node: tr.name.slice(0, dot), prop: tr.name.slice(dot + 1), interp: tr.createInterpolant() };
        });
        cache.set(clip, samplers);
      }
      for (const s of samplers) {
        const bones = byName.get(s.node);
        if (!bones) continue;
        const v = s.interp.evaluate(Math.min(t, clip.duration));
        for (const b of bones) {
          if (s.prop === 'quaternion') b.quaternion.fromArray(v);
          else if (s.prop === 'position') b.position.fromArray(v);
          else if (s.prop === 'scale') b.scale.fromArray(v);
        }
      }
    },
  };
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Turn a bone about a world axis, keeping its children attached. */
function turnBone(bone, axis, angle) {
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_q);
  _q2.setFromAxisAngle(axis, angle);
  // local' = parent^-1 * delta * parent * local
  const inv = _q.clone().invert();
  bone.quaternion.premultiply(_q).premultiply(_q2).premultiply(inv);
}

export async function bake(spec) {
  const root = await fbx.loadAsync(spec.file);
  const clips = [...root.animations];
  for (const f of spec.animFiles ?? []) clips.push(...(await fbx.loadAsync(f)).animations);
  const findClip = (name) => clips.find((c) => c.name === name || c.name.endsWith('|' + name) || c.name.split('|').pop().startsWith(name));
  const pose = poser(root);
  const meshes = [];
  root.traverse((o) => o.isSkinnedMesh && meshes.push(o));
  if (!meshes.length) throw new Error('no skinned mesh in ' + spec.file);

  // Textures sampled into vertex colours.
  const textures = {};
  for (const [mat, url] of Object.entries(spec.textures ?? {})) textures[mat] = await loadImageData(url);

  // ---- geometry, unindexed first
  const usedBones = new Map(); // "mesh:bone" -> new index
  const boneList = []; // [meshIndex, boneIndex]
  const V = { pos: [], nor: [], col: [], part: [], bones: [], weights: [] };
  const c = new THREE.Color();
  meshes.forEach((mesh, mi) => {
    const g = mesh.geometry;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const uv = g.attributes.uv;
    const si = g.attributes.skinIndex;
    const sw = g.attributes.skinWeight;
    const mats = [].concat(mesh.material);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : pos.count, materialIndex: 0 }];
    for (const grp of groups) {
      const mat = mats[grp.materialIndex] ?? mats[0];
      const role = spec.roles?.[mat.name] ?? spec.roles?.['*'] ?? ['fixed', '#ffffff'];
      if (role === 'skip') continue;
      const [partName, hex] = role;
      const tex = textures[mat.name];
      for (let k = grp.start; k < grp.start + grp.count; k += 3) {
        const tri = [0, 1, 2].map((j) => (g.index ? g.index.getX(k + j) : k + j));
        let faceCol = null;
        if (tex && uv) {
          // One colour per face, sampled at its middle: a clean low-poly look.
          // Average the texture over the face, so fur detail does not turn to noise.
          const acc = [0, 0, 0];
          const W8 = [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [2, 2, 1], [1, 2, 2], [2, 1, 2]];
          for (const wts of W8) {
            const tw = wts[0] + wts[1] + wts[2];
            let u = 0, w = 0;
            tri.forEach((i, j) => {
              u += (uv.getX(i) * wts[j]) / tw;
              w += (uv.getY(i) * wts[j]) / tw;
            });
            const px = Math.min(tex.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * tex.width)));
            const py = Math.min(tex.height - 1, Math.max(0, Math.floor((1 - (w - Math.floor(w))) * tex.height)));
            const o = (py * tex.width + px) * 4;
            for (let k = 0; k < 3; k++) acc[k] += (tex.data[o + k] / 255) ** 2.2 / W8.length;
          }
          faceCol = new THREE.Color().setRGB(acc[0], acc[1], acc[2]);
          if (spec.ramp) {
            // Pull the colours onto a painted ramp keyed by brightness.
            const lum = Math.min(1, (0.2126 * acc[0] + 0.7152 * acc[1] + 0.0722 * acc[2]) * (spec.ramp.gain ?? 1));
            const ramp = spec.ramp.stops.map((h) => new THREE.Color(h));
            const x = lum * (ramp.length - 1);
            const k = Math.min(ramp.length - 2, Math.floor(x));
            faceCol.lerp(ramp[k].clone().lerp(ramp[k + 1], x - k), spec.ramp.amount ?? 0.7);
          }
        }
        for (const i of tri) {
          V.pos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
          V.nor.push(nor.getX(i), nor.getY(i), nor.getZ(i));
          if (faceCol) c.copy(faceCol);
          else if (hex === 'linear') c.setRGB(...spec.linear[mat.name]);
          else c.set(hex);
          const sc = c.clone().convertLinearToSRGB();
          V.col.push(sc.r, sc.g, sc.b);
          V.part.push(PART[partName]);
          // Keep the four strongest influences, remapped to the bones in use.
          const inf = [0, 1, 2, 3].map((j) => [si.getComponent(i, j), sw.getComponent(i, j)]).filter(([, wt]) => wt > 0.001);
          inf.sort((a, b) => b[1] - a[1]);
          const sum = inf.reduce((a, [, wt]) => a + wt, 0) || 1;
          for (let j = 0; j < 4; j++) {
            const [b, wt] = inf[j] ?? [0, 0];
            const key = `${mi}:${b}`;
            if (wt > 0 && !usedBones.has(key)) {
              usedBones.set(key, boneList.length);
              boneList.push([mi, b]);
            }
            V.bones.push(wt > 0 ? usedBones.get(key) : 0);
            V.weights.push(wt / sum);
          }
        }
      }
    }
  });

  // ---- bone matrices: F = meshWorld * bindInv * boneWorld * boneInverse * bind
  const _m = new THREE.Matrix4();
  // Some files give each mesh its own copy of the skeleton, and only the first
  // copy hangs together; drive every mesh from the first mesh's bones.
  const canon = new Map();
  for (const b of meshes[0].skeleton.bones) if (!canon.has(b.name)) canon.set(b.name, b);
  function boneMatrices(out) {
    root.updateMatrixWorld(true);
    boneList.forEach(([mi, b], k) => {
      const mesh = meshes[mi];
      _m.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse)
        .multiply((canon.get(mesh.skeleton.bones[b].name) ?? mesh.skeleton.bones[b]).matrixWorld)
        .multiply(mesh.skeleton.boneInverses[b])
        .multiply(mesh.bindMatrix);
      out[k] = (out[k] ?? new THREE.Matrix4()).copy(_m);
    });
    return out;
  }

  function skinned(mats, vi, target) {
    target.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      const w = V.weights[vi * 4 + j];
      if (!w) continue;
      _v.set(V.pos[vi * 3], V.pos[vi * 3 + 1], V.pos[vi * 3 + 2]).applyMatrix4(mats[V.bones[vi * 4 + j]]);
      target.addScaledVector(_v, w);
    }
    return target;
  }

  // ---- normalise: stand in the rest clip's first frame, face +Z, feet at 0
  const restClip = findClip(spec.clips.idle[0]);
  pose.reset();
  if (restClip) pose.apply(restClip, 0);
  let mats = boneMatrices([]);
  root.updateMatrixWorld(true);
  const n = V.pos.length / 3;
  const p = new THREE.Vector3();
  let yaw = spec.yaw ?? 0;
  if (spec.facing) {
    // Face the head: the direction from the tail bone to the head bone.
    const [tail, head] = spec.facing.map((nm) => pose.byName.get(nm)[0].getWorldPosition(new THREE.Vector3()));
    const d = head.sub(tail);
    yaw = Math.atan2(d.x, d.z);
  }
  const R = new THREE.Matrix4().makeRotationY(-yaw);
  const box = new THREE.Box3();
  for (let i = 0; i < n; i++) box.expandByPoint(skinned(mats, i, p).applyMatrix4(R));
  const size = box.getSize(new THREE.Vector3());
  const s = spec.height / size.y;
  const N = new THREE.Matrix4()
    .makeScale(s, s, s)
    .multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2))
    .multiply(R);
  const lateral = new THREE.Vector3(1, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(yaw)).normalize();

  // ---- frames
  const rows = [];
  const clipInfo = {};
  const sampleRow = () => {
    mats = boneMatrices(mats);
    const row = new Float32Array(boneList.length * 12);
    boneList.forEach((_, k) => {
      const e = _m.multiplyMatrices(N, mats[k]).elements; // column-major
      // three rows of the affine matrix
      for (let r = 0; r < 3; r++) {
        row[k * 12 + r * 4] = e[r];
        row[k * 12 + r * 4 + 1] = e[4 + r];
        row[k * 12 + r * 4 + 2] = e[8 + r];
        row[k * 12 + r * 4 + 3] = e[12 + r];
      }
    });
    rows.push(row);
  };
  for (const [key, def] of Object.entries(spec.clips)) {
    const [name, fps = 24, loop = true, extra = {}] = def;
    const start = rows.length;
    if (name === 'procedural-walk') {
      const w = extra;
      const base = findClip(spec.clips.idle[0]);
      const frames = Math.round(w.period * fps);
      for (let f = 0; f < frames; f++) {
        const ph = f / frames;
        pose.reset();
        if (base) pose.apply(base, w.baseTime ?? 0);
        for (const [upper, lower, offset, front] of w.legs) {
          const a = 2 * Math.PI * (ph + offset);
          const swing = Math.sin(a) * w.swing;
          const lift = Math.max(0, Math.cos(a)) * w.knee * (front ? -1 : 1);
          turnBone(pose.byName.get(upper)[0], lateral, swing * (w.sign ?? 1));
          if (lower) turnBone(pose.byName.get(lower)[0], lateral, lift * (w.sign ?? 1));
        }
        if (w.body) {
          const b = pose.byName.get(w.body)[0];
          turnBone(b, lateral, Math.sin(4 * Math.PI * ph) * 0.03);
        }
        sampleRow();
      }
      clipInfo[key] = { start, frames, fps, loop: true };
      continue;
    }
    const clip = findClip(name);
    if (!clip) {
      console.warn('missing clip', name, 'in', spec.file);
      continue;
    }
    const from = extra.from ?? 0;
    const dur = (extra.to ?? clip.duration) - from;
    const frames = loop ? Math.max(2, Math.round(dur * fps)) : Math.max(2, Math.round(dur * fps) + 1);
    for (let f = 0; f < frames; f++) {
      pose.reset();
      pose.apply(clip, from + (loop ? (f / frames) * dur : (f / (frames - 1)) * dur));
      sampleRow();
    }
    clipInfo[key] = { start, frames, fps: frames / dur, loop };
  }

  // ---- index the vertices
  const keyOf = (i) => {
    const r = (a, k, d) => a.slice(i * k, i * k + k).map((x) => x.toFixed(d)).join(',');
    return [r(V.pos, 3, 4), r(V.nor, 3, 3), r(V.col, 3, 3), V.part[i], r(V.bones, 4, 0), r(V.weights, 4, 3)].join('|');
  };
  const map = new Map();
  const index = [];
  const keep = [];
  for (let i = 0; i < n; i++) {
    const k = keyOf(i);
    let j = map.get(k);
    if (j === undefined) {
      j = keep.length;
      map.set(k, j);
      keep.push(i);
    }
    index.push(j);
  }
  const m = keep.length;
  const position = new Float32Array(m * 3);
  const normal = new Int8Array(m * 4);
  const color = new Uint8Array(m * 4);
  const bones = new Uint8Array(m * 4);
  const weights = new Uint8Array(m * 4);
  keep.forEach((i, j) => {
    for (let k = 0; k < 3; k++) {
      position[j * 3 + k] = V.pos[i * 3 + k];
      normal[j * 4 + k] = Math.round(V.nor[i * 3 + k] * 127);
      color[j * 4 + k] = Math.round(THREE.MathUtils.clamp(V.col[i * 3 + k], 0, 1) * 255);
    }
    color[j * 4 + 3] = V.part[i];
    let total = 0;
    for (let k = 0; k < 4; k++) {
      bones[j * 4 + k] = V.bones[i * 4 + k];
      weights[j * 4 + k] = Math.round(V.weights[i * 4 + k] * 255);
      total += weights[j * 4 + k];
    }
    weights[j * 4] += 255 - total; // weights sum to exactly one
  });
  const idx = m < 65536 ? new Uint16Array(index) : new Uint32Array(index);
  const half = new Uint16Array(rows.length * boneList.length * 12);
  rows.forEach((row, r) => row.forEach((v, k) => (half[r * row.length + k] = toHalf(v))));
  return {
    info: { yaw: +yaw.toFixed(3), check: (() => {
      // Skin the idle clip's first stored frame, as the shader will.
      const bb = new THREE.Box3();
      const M = boneList.map((_, k) => { const r = rows[clipInfo.idle?.start ?? 0]; const o = k * 12; return new THREE.Matrix4().set(r[o], r[o + 1], r[o + 2], r[o + 3], r[o + 4], r[o + 5], r[o + 6], r[o + 7], r[o + 8], r[o + 9], r[o + 10], r[o + 11], 0, 0, 0, 1); });
      for (let i = 0; i < n; i++) bb.expandByPoint(skinned(M, i, p));
      return bb.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3));
    })(), name: spec.name, vertices: m, triangles: index.length / 3, bones: boneList.length, frames: rows.length, size: [size.x * s, size.y * s, size.z * s].map((v) => +v.toFixed(3)) },
    data: {
      height: spec.height,
      length: +(size.z * s).toFixed(3),
      bones: boneList.length,
      frames: rows.length,
      clips: clipInfo,
      position: b64(position),
      normal: b64(normal),
      color: b64(color), // sRGB rgb + part id
      bones4: b64(bones),
      weights: b64(weights),
      index: b64(idx),
      index32: idx instanceof Uint32Array,
      matrices: b64(half),
    },
  };
}
window.bake = bake;
window.ready = true;
