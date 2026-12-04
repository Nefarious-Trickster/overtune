// Ground photo textures for the terrain: five layers (grass, rock, sand, snow,
// dirt), each a colour map and a normal map, packed into two texture arrays so
// the terrain shader can blend them per cell. Loaded once and shared.
import * as THREE from 'three';

export const GROUND_LAYERS = ['grass', 'rock', 'sand', 'snow', 'dirt'];

let pending = null;

async function pixels(uri, size) {
  const blob = await (await fetch(uri)).blob();
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, size, size);
  bmp.close?.();
  return ctx.getImageData(0, 0, size, size).data;
}

function arrayTexture(layers, size, srgb, anisotropy) {
  const data = new Uint8Array(size * size * 4 * layers.length);
  layers.forEach((px, k) => data.set(px, k * size * size * 4));
  const t = new THREE.DataArrayTexture(data, size, size, layers.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * @returns {Promise<{diff: THREE.DataArrayTexture, nor: THREE.DataArrayTexture, means: THREE.Vector3[]} | null>}
 */
export function loadGroundTextures(url = 'assets/ground.json', anisotropy = 8) {
  pending ??= (async () => {
    try {
      const pack = await (await fetch(url)).json();
      const byName = Object.fromEntries(pack.layers.map((l) => [l.name, l]));
      const list = GROUND_LAYERS.map((n) => byName[n]);
      const diffSize = 1024;
      const norSize = 512;
      const diff = await Promise.all(list.map((l) => pixels(l.diff, diffSize)));
      const nor = await Promise.all(list.map((l) => pixels(l.nor, norSize)));
      return {
        diff: arrayTexture(diff, diffSize, true, anisotropy),
        nor: arrayTexture(nor, norSize, false, anisotropy),
        means: list.map((l) => new THREE.Vector3(...l.mean)),
      };
    } catch (e) {
      console.warn('Ground textures failed to load; the terrain stays plain.', e);
      return null;
    }
  })();
  return pending;
}
