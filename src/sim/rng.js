// Seeded randomness. Everything random in the simulation goes through here
// so that a world is fully reproducible from its seed.

/** Turn any string or number into a 32-bit unsigned seed. */
export function seedFrom(value) {
  const s = String(value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Small, fast, good-enough PRNG. Returns a function giving floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stateless hash of integer coordinates to a float in [0, 1). */
export function hash2(x, y, seed = 0) {
  let h = (seed ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** A random seed string for a fresh world, readable enough to share. */
export function randomSeedString() {
  const words = [
    'amber', 'ash', 'briar', 'cinder', 'dawn', 'dusk', 'elder', 'ember', 'fen', 'frost',
    'gale', 'glen', 'hollow', 'iron', 'ivy', 'lark', 'moor', 'oak', 'raven', 'rime',
    'sable', 'sorrow', 'thorn', 'tide', 'vale', 'wyrm', 'wold', 'yew', 'storm', 'crown',
  ];
  const r = Math.random;
  const w = () => words[Math.floor(r() * words.length)];
  return `${w()}-${w()}-${Math.floor(r() * 9000 + 1000)}`;
}
