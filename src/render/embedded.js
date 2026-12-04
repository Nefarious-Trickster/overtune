// Embedded files (base64 data: addresses) without fetching them. Some hosts,
// the artifact viewer among them, forbid fetch() of a data: address but allow
// blob: ones, so loaders are handed a blob: copy of each embedded file instead.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** A data: address as a Blob, decoded here rather than fetched. */
export function dataToBlob(uri) {
  const comma = uri.indexOf(',');
  const head = uri.slice(5, comma);
  const type = head.split(';')[0] || 'application/octet-stream';
  const body = uri.slice(comma + 1);
  if (!/;base64$/i.test(head)) return new Blob([decodeURIComponent(body)], { type });
  const text = atob(body);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Load a glTF whose buffers and images are embedded, swapping each data:
 * address for a blob: one as the loader asks for it.
 */
export async function loadEmbeddedGltf(url) {
  const made = [];
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => {
    if (!u.startsWith('data:')) return u;
    const b = URL.createObjectURL(dataToBlob(u));
    made.push(b);
    return b;
  });
  try {
    return await new GLTFLoader(manager).loadAsync(url);
  } finally {
    for (const b of made) URL.revokeObjectURL(b);
  }
}
