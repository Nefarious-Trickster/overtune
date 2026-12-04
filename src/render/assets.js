// Loads the downloaded models (see CREDITS.md) and prepares them for instancing:
// each model becomes a list of parts (geometry + painted toon material),
// scaled to world size and standing on y = 0.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toonMaterial, depthMaterialFor } from './materials.js';

/** Height in world units each model family is scaled to. */
const TARGET_HEIGHT = {
  CommonTree: 2.5, Pine: 2.7, DeadTree: 2.3, TwistedTree: 2.9,
  Bush: 0.55, Rock: 0.75, Grass: 0.32, Fern: 0.22, Flower: 0.42,
  Mushroom: 0.14, Clover: 0.2, Plant: 0.4,
};

/** Materials whose texture gives shading only; colour comes from instance tints. */
const TINTED = /Leaves|Leaf|Grass|Plant|Fern|Clover/i;

function familyOf(name) {
  return Object.keys(TARGET_HEIGHT).find((k) => name.startsWith(k)) ?? 'Rock';
}

/** Average brightness of a texture's opaque pixels. */
function meanLuminance(texture) {
  const img = texture?.image;
  if (!img) return 0.5;
  try {
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      sum += (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255;
      n++;
    }
    return n ? sum / n : 0.5;
  } catch {
    return 0.5;
  }
}

function makeMaterial(src, cache) {
  const key = src.name;
  if (cache.has(key)) return cache.get(key);
  const leafy = /Leaves|Leaf|Flower/i.test(src.name);
  const tinted = TINTED.test(src.name);
  const gain = tinted ? 1.15 / Math.max(0.08, meanLuminance(src.map)) : 1;
  const m = toonMaterial(
    {
      map: src.map ?? null,
      alphaTest: leafy || /Grass|Plant|Fern|Clover/i.test(src.name) ? 0.42 : 0,
      side: leafy || tinted ? THREE.DoubleSide : THREE.FrontSide,
      color: tinted ? new THREE.Color(1, 1, 1) : src.color.clone().multiplyScalar(1.12),
    },
    {
      key: `model:${key}`,
      wind: leafy ? 0.028 : tinted ? 0.09 : 0,
      windBase: tinted && !leafy ? 0.0 : 0.6,
      brushScale: 1.1,
      grain: 0.05,
      extra: tinted
        ? (shader) => {
            // Keep the texture's light and dark, take the hue from the instance tint.
            shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
              diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) * ${gain.toFixed(3)});`);
          }
        : /Bark/i.test(src.name)
          ? (shader) => {
              // Calmer, greyer bark so trunks do not shout over the canopy.
              shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
                diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.3) * vec3(0.92, 0.86, 0.8);`);
            }
          : null,
    },
  );
  m.name = key;
  m.userData.tinted = tinted;
  m.userData.leafy = leafy;
  m.userData.depth = depthMaterialFor(m);
  cache.set(key, m);
  return m;
}

/**
 * Leaf cards light badly with their own flat normals. Bend them outward from
 * the canopy's centre so the crown shades as one soft mass.
 */
function rounder(geometry) {
  geometry.computeBoundingBox();
  const c = new THREE.Vector3();
  geometry.boundingBox.getCenter(c);
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const v = new THREE.Vector3();
  const o = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i)).sub(c).normalize();
    o.set(n.getX(i), n.getY(i), n.getZ(i));
    v.multiplyScalar(0.8).addScaledVector(o, 0.2).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  n.needsUpdate = true;
}

let pending = null;

/** Load once; resolves to { models: { name: { parts, family } } } or null on failure. */
export function loadNatureAssets(url = 'assets/nature.gltf.json') {
  if (pending) return pending;
  pending = new GLTFLoader()
    .loadAsync(url)
    .then((gltf) => {
      const cache = new Map();
      const models = {};
      gltf.scene.updateMatrixWorld(true);
      for (const root of gltf.scene.children) {
        const family = familyOf(root.name);
        const parts = [];
        const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        root.traverse((o) => {
          if (!o.isMesh) return;
          const g = o.geometry.clone();
          // Dequantised, non-interleaved copies are simplest to transform.
          for (const name of Object.keys(g.attributes)) {
            const a = g.attributes[name];
            if (a.isInterleavedBufferAttribute || a.normalized || !(a.array instanceof Float32Array)) {
              const out = new Float32Array(a.count * a.itemSize);
              for (let i = 0; i < a.count; i++) {
                for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
              }
              g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
            }
          }
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
          const mat = makeMaterial(o.material, cache);
          if (/Leaves|Leaf/i.test(o.material.name)) rounder(g);
          parts.push({ geometry: g, material: mat });
        });
        // Stand on y = 0 and scale to the family's height.
        const box = new THREE.Box3();
        for (const p of parts) {
          p.geometry.computeBoundingBox();
          box.union(p.geometry.boundingBox);
        }
        const height = box.max.y - box.min.y || 1;
        const k = TARGET_HEIGHT[family] / height;
        const cx = (box.min.x + box.max.x) / 2;
        const cz = (box.min.z + box.max.z) / 2;
        for (const p of parts) {
          p.geometry.translate(-cx, -box.min.y, -cz);
          p.geometry.scale(k, k, k);
          p.geometry.computeBoundingSphere();
        }
        models[root.name] = { family, parts };
      }
      return { models };
    })
    .catch((err) => {
      console.warn('Nature models could not be loaded; using simple plants.', err);
      return null;
    });
  return pending;
}
