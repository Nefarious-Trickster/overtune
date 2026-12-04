// Save slots in the browser (IndexedDB) plus export and import as files.
// A save file is the world's binary form, gzip-compressed when the browser can.
import { World } from '../sim/world.js';

const DB_NAME = 'genesis';
const STORE = 'slots';
export const FILE_EXT = '.genesis';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      Promise.resolve(fn(store)).then((r) => {
        result = r;
      });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('Storage was refused.'));
    });
  } finally {
    db.close();
  }
}

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

// ---------------------------------------------------------------- encoding

async function gzip(bytes) {
  if (typeof CompressionStream === 'undefined') return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeWorld(world) {
  return gzip(world.toBytes());
}

export async function decodeWorld(bytes) {
  let u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot open compressed world files.');
    }
    u8 = await gunzip(u8);
  }
  return World.fromBytes(u8);
}

// ---------------------------------------------------------------- slots

function newId() {
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** List saves, newest first, without their world data. */
export async function listSlots() {
  const all = await tx('readonly', (s) => req(s.getAll()));
  return (all ?? [])
    .map(({ data, ...meta }) => meta)
    .sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Save a world into a slot. Pass id to overwrite, or omit it for a new slot.
 * extra holds view state such as the camera, stored beside the world.
 */
export async function saveSlot(world, { id, name, thumb, extra } = {}) {
  const data = await encodeWorld(world);
  const record = {
    id: id || newId(),
    name: (name || world.name || 'Unnamed World').slice(0, 60),
    savedAt: Date.now(),
    cells: world.width,
    day: world.day,
    seed: world.params.seed,
    thumb: thumb || null,
    extra: extra || null,
    bytes: data.byteLength,
    data: new Blob([data]),
  };
  await tx('readwrite', (s) => req(s.put(record)));
  const { data: _omit, ...meta } = record;
  return meta;
}

export async function loadSlot(id) {
  const record = await tx('readonly', (s) => req(s.get(id)));
  if (!record) throw new Error('That save no longer exists.');
  const bytes = new Uint8Array(await record.data.arrayBuffer());
  const world = await decodeWorld(bytes);
  return { world, meta: { ...record, data: undefined } };
}

export async function deleteSlot(id) {
  await tx('readwrite', (s) => req(s.delete(id)));
}

export async function renameSlot(id, name) {
  await tx('readwrite', async (s) => {
    const record = await req(s.get(id));
    if (record) {
      record.name = name.slice(0, 60);
      await req(s.put(record));
    }
  });
}

// ---------------------------------------------------------------- files

export function fileNameFor(world) {
  const slug = (world.name || 'world').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'world';
  return `${slug}${FILE_EXT}`;
}

export async function exportWorld(world) {
  const data = await encodeWorld(world);
  const blob = new Blob([data], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFor(world);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return a.download;
}

export async function importWorldFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return decodeWorld(bytes);
}
