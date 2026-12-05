// The world state: the single source of truth that every mode reads and writes.
// It holds plain typed arrays so it can be copied to a worker, saved to a file,
// or later moved to another engine without touching any rendering code.

export const SAVE_VERSION = 2;
const MAGIC = 0x53534e47; // "GNSS" little-endian

/** Per-cell surface flags. */
export const Surface = Object.freeze({
  LAVA: 1,
  /** Water cut off from the open sea. */
  LAKE: 2,
  /** Old saves only: scorched by fire. Version 2 keeps this in the scorch layer. */
  BURNT: 4,
  /** Tilled fields of a village. */
  FIELD: 8,
  /** Trodden ground under a building. */
  BUILT: 16,
  /** A beaten path or street between buildings. */
  ROAD: 32,
  /** A cobbled street, in towns. */
  PAVED: 64,
});

/**
 * Names of the per-cell arrays and their types, in save order, with the save
 * version that added each and the value a cell starts with.
 */
const LAYERS = [
  ['height', Float32Array],
  ['biome', Uint8Array],
  ['temperature', Uint8Array],
  ['moisture', Uint8Array],
  /** Living plants: how much grows here (0..255). */
  ['flora', Uint8Array],
  ['surface', Uint8Array],
  /** How grown the trees are: 0 a seedling, 255 full size. */
  ['maturity', Uint8Array, 2, 255],
  /** Standing dead trees, left by fire, that fall and rot over the years. */
  ['snags', Uint8Array, 2],
  /** Ash and charring on the ground, fading as plants return. */
  ['scorch', Uint8Array, 2],
];

export const WORLD_SIZES = [
  { key: 'small', name: 'Small', cells: 768 },
  { key: 'medium', name: 'Medium', cells: 1024 },
  { key: 'large', name: 'Large', cells: 1536 },
  { key: 'vast', name: 'Vast', cells: 2048 },
];

export class World {
  /**
   * @param {number} width  cells along x
   * @param {number} depth  cells along z
   */
  constructor(width, depth) {
    this.width = width;
    this.depth = depth;
    const n = width * depth;
    for (const [name, Type, , fill] of LAYERS) {
      this[name] = new Type(n);
      if (fill) this[name].fill(fill);
    }
    /** The settings the world was created with. */
    this.params = {};
    this.name = 'Unnamed World';
    /** Days since creation. */
    this.day = 0;
    /** Volcano vents: { x, z, radius }. */
    this.volcanoes = [];
    /** Major events, oldest first: { day, kind, text }. */
    this.chronicle = [];
    /** Living things: { id, species, x, z, dir, age, ... } (see life.js). */
    this.creatures = [];
    /** Camps, villages and ruins (see settlements.js). */
    this.settlements = [];
    this.nextId = 1;
    /** Burning cells: cell index -> heat (0..1). */
    this.fires = new Map();
    /** Rain storms: { x, z, radius, days }. */
    this.storms = [];
    /** Today's wind: a, the direction it blows toward (radians, 0 = east); s, strength 0..1. */
    this.wind = { a: 0, s: 0.4 };
    /** Cells growing back: cell index -> flora it is heading for (0..255). */
    this.regrow = new Map();
    /** Wars between realms, over or still fought (see war.js). */
    this.wars = [];
    /** Armies in the field. */
    this.armies = [];
    /** Disasters under way (see disasters.js), and how often nature sends them. */
    this.events = [];
    this.disasterRate = 'normal';
    /** How often monsters come out of the wilds: a key of RATES in disasters.js. */
    this.monsterRate = 'normal';
  }

  index(x, z) {
    return z * this.width + x;
  }

  inBounds(x, z) {
    return x >= 0 && z >= 0 && x < this.width && z < this.depth;
  }

  /** Height at a cell, clamped to the map. */
  heightAt(x, z) {
    x = x < 0 ? 0 : x >= this.width ? this.width - 1 : x | 0;
    z = z < 0 ? 0 : z >= this.depth ? this.depth - 1 : z | 0;
    return this.height[z * this.width + x];
  }

  /** Bilinear height at any point; outside the map returns deep ocean floor. */
  sampleHeight(x, z) {
    if (x < 0 || z < 0 || x > this.width - 1 || z > this.depth - 1) return -30;
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const x1 = Math.min(x0 + 1, this.width - 1);
    const z1 = Math.min(z0 + 1, this.depth - 1);
    const fx = x - x0;
    const fz = z - z0;
    const w = this.width;
    const h = this.height;
    const a = h[z0 * w + x0] * (1 - fx) + h[z0 * w + x1] * fx;
    const b = h[z1 * w + x0] * (1 - fx) + h[z1 * w + x1] * fx;
    return a * (1 - fz) + b * fz;
  }

  /** Everything known about one cell, for inspect tools. */
  describeCell(x, z) {
    if (!this.inBounds(x, z)) return null;
    const i = this.index(x, z);
    return {
      x,
      z,
      height: this.height[i],
      biome: this.biome[i],
      temperature: this.temperature[i] / 255,
      moisture: this.moisture[i] / 255,
      flora: this.flora[i] / 255,
      surface: this.surface[i],
    };
  }

  /** Add an entry to the world history. */
  record(kind, text) {
    const entry = { day: this.day, kind, text };
    this.chronicle.push(entry);
    return entry;
  }

  /** Copy every typed array (for transfer to or from a worker). */
  transferables() {
    return LAYERS.map(([name]) => this[name].buffer);
  }

  /** Plain object form for structured clone (worker messages). */
  toMessage() {
    const msg = { meta: this.meta() };
    for (const [name] of LAYERS) msg[name] = this[name];
    return msg;
  }

  static fromMessage(msg) {
    const w = new World(msg.meta.width, msg.meta.depth);
    w.applyMeta(msg.meta);
    for (const [name, Type] of LAYERS) {
      w[name] = msg[name] instanceof Type ? msg[name] : new Type(msg[name]);
    }
    return w;
  }

  meta() {
    return {
      width: this.width,
      depth: this.depth,
      name: this.name,
      params: this.params,
      day: this.day,
      volcanoes: this.volcanoes,
      chronicle: this.chronicle,
      creatures: this.creatures,
      settlements: this.settlements,
      nextId: this.nextId,
      fires: [...this.fires],
      storms: this.storms,
      wind: this.wind,
      regrow: [...this.regrow],
      relations: this.relations,
      era: this.era,
      wars: this.wars,
      armies: this.armies,
      events: this.events,
      disasterRate: this.disasterRate,
      monsterRate: this.monsterRate,
    };
  }

  applyMeta(meta) {
    this.name = meta.name ?? this.name;
    this.params = meta.params ?? {};
    this.day = meta.day ?? 0;
    this.volcanoes = meta.volcanoes ?? [];
    this.chronicle = meta.chronicle ?? [];
    this.creatures = meta.creatures ?? [];
    this.settlements = meta.settlements ?? [];
    this.nextId = meta.nextId ?? [...this.creatures, ...this.settlements].reduce((m, c) => Math.max(m, c.id + 1), 1);
    this.fires = new Map(meta.fires ?? []);
    this.storms = meta.storms ?? [];
    this.wind = meta.wind ?? { a: 0, s: 0.4 };
    this.regrow = new Map(meta.regrow ?? []);
    this.relations = meta.relations ?? {};
    this.era = meta.era ?? null;
    this.wars = meta.wars ?? [];
    this.armies = meta.armies ?? [];
    this.events = meta.events ?? [];
    this.disasterRate = meta.disasterRate ?? 'normal';
    this.monsterRate = meta.monsterRate ?? 'normal';
  }

  /**
   * Serialize to a single binary buffer (uncompressed). Layout:
   * u32 magic, u32 version, u32 metaLength, meta JSON (UTF-8), padding to 4,
   * then each layer's bytes in LAYERS order, each padded to 4 bytes.
   */
  toBytes() {
    const metaBytes = new TextEncoder().encode(JSON.stringify(this.meta()));
    const pad = (n) => (n + 3) & ~3;
    let total = 12 + pad(metaBytes.length);
    for (const [name] of LAYERS) total += pad(this[name].byteLength);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, MAGIC, true);
    view.setUint32(4, SAVE_VERSION, true);
    view.setUint32(8, metaBytes.length, true);
    out.set(metaBytes, 12);
    let off = 12 + pad(metaBytes.length);
    for (const [name] of LAYERS) {
      const arr = this[name];
      out.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), off);
      off += pad(arr.byteLength);
    }
    return out;
  }

  static fromBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength < 12) throw new Error('This file is too short to be a Genesis world.');
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (view.getUint32(0, true) !== MAGIC) throw new Error('This file is not a Genesis world.');
    const version = view.getUint32(4, true);
    if (version > SAVE_VERSION) {
      throw new Error('This world was saved by a newer version of Genesis.');
    }
    const metaLen = view.getUint32(8, true);
    const meta = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + metaLen)));
    const w = new World(meta.width, meta.depth);
    w.applyMeta(meta);
    const pad = (n) => (n + 3) & ~3;
    let off = 12 + pad(metaLen);
    const n = meta.width * meta.depth;
    for (const [name, Type, since = 1] of LAYERS) {
      if (since > version) continue; // not in this save: keep the default
      const len = n * Type.BYTES_PER_ELEMENT;
      if (off + len > u8.byteLength) throw new Error('This world file is damaged or incomplete.');
      // Copy so the layer owns an aligned buffer.
      const copy = new Uint8Array(len);
      copy.set(u8.subarray(off, off + len));
      w[name] = new Type(copy.buffer);
      off += pad(len);
    }
    if (version < 2) {
      // Version 1 marked burnt ground with a flag.
      for (let i = 0; i < n; i++) {
        if (w.surface[i] & Surface.BURNT) {
          w.scorch[i] = 150;
          w.surface[i] &= ~Surface.BURNT;
        }
      }
    }
    return w;
  }
}
