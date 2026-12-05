// The peoples of the world: humans, elves, dwarves and orcs. Each lives longer
// or shorter, breeds faster or slower, prefers its own land, is better at some
// work than others, and lays out its settlements in its own way. How the
// peoples feel about one another is an opinion score for each pair, which
// starts at the old grudges and moves with trade, borders and rulers.
import { Biome } from './biomes.js';

export const RACES = {
  human: {
    key: 'human',
    name: 'Human',
    plural: 'Humans',
    adj: 'human',
    // Lifespan and birth rate, against a human's.
    life: 1,
    birth: 1,
    // How the people look: height and breadth against a human's.
    height: 1,
    width: 1,
    // Land they like to settle, best first.
    likes: { [Biome.GRASSLAND]: 1, [Biome.FOREST]: 0.8, [Biome.WATER]: 0.6, [Biome.HILLS]: 0.5, [Biome.BEACH]: 0.5, [Biome.SWAMP]: 0.2, [Biome.TUNDRA]: 0.2 },
    // Work they are better or worse at.
    work: {},
    // rings: streets out from a square, ringed by more; grove: scattered among the
    // trees; grid: square blocks; camp: huts packed round a fire.
    layout: 'rings',
    clears: true,
    walls: 'stone',
    names: [
      ['Al', 'Bran', 'Cor', 'Da', 'Ed', 'Fen', 'Gar', 'Hal', 'Ise', 'Jor', 'Ka', 'Lio', 'Mar', 'Ne', 'Os', 'Per', 'Ro', 'Sae', 'Tor', 'Ul', 'Ve', 'Wyn', 'Ys'],
      ['ric', 'wen', 'dra', 'mund', 'a', 'eth', 'is', 'on', 'ra', 'win', 'ga', 'ric', 'el', 'ith', 'an', 'ia', 'old', 'ra', 'ven', 'ys'],
    ],
    places: null,
  },
  elf: {
    key: 'elf',
    name: 'Elf',
    plural: 'Elves',
    adj: 'elven',
    life: 3.2,
    birth: 0.42,
    height: 1.1,
    width: 0.9,
    likes: { [Biome.FOREST]: 1.3, [Biome.GRASSLAND]: 0.6, [Biome.WATER]: 0.7, [Biome.HILLS]: 0.4, [Biome.SWAMP]: 0.3, [Biome.BEACH]: 0.3, [Biome.TUNDRA]: 0.1 },
    work: { forage: 1.5, hunt: 1.25, fish: 1.2, wood: 0.6, farm: 0.8, stone: 0.7 },
    layout: 'grove',
    clears: false,
    walls: null,
    names: [
      ['Ae', 'Cel', 'Ela', 'Fae', 'Gal', 'Ith', 'Lae', 'Lir', 'Mel', 'Nim', 'Ny', 'Sil', 'Tha', 'Ves', 'Ylf', 'Ar', 'Eir', 'Il'],
      ['adriel', 'wen', 'ion', 'thas', 'riel', 'anor', 'ael', 'irith', 'iel', 'odhel', 'aeth', 'wyn', 'ilas', 'ara', 'andil'],
    ],
    places: [
      ['Sil', 'Ael', 'Lor', 'Ith', 'Cael', 'Myr', 'Ely', 'Thal', 'Nim', 'Vael'],
      ['vanor', 'thil', 'aloth', 'enwe', 'iriel', 'dorien', 'ellas', 'ithil', 'andel', 'arwen'],
    ],
  },
  dwarf: {
    key: 'dwarf',
    name: 'Dwarf',
    plural: 'Dwarves',
    adj: 'dwarven',
    life: 2.2,
    birth: 0.6,
    height: 0.74,
    width: 1.22,
    likes: { [Biome.HILLS]: 1.3, [Biome.MOUNTAIN]: 1.0, [Biome.GRASSLAND]: 0.5, [Biome.TUNDRA]: 0.5, [Biome.BADLANDS]: 0.6, [Biome.FOREST]: 0.4, [Biome.WATER]: 0.4 },
    work: { stone: 1.9, wood: 1, farm: 0.75, forage: 0.7, fish: 0.8 },
    layout: 'grid',
    clears: true,
    walls: 'stone',
    names: [
      ['Bal', 'Bom', 'Dur', 'Dwal', 'Fun', 'Gim', 'Glo', 'Kil', 'Nor', 'Thor', 'Thr', 'Bru', 'Dag', 'Har', 'Mor', 'Ul'],
      ['in', 'ur', 'ek', 'grim', 'li', 'dor', 'dain', 'ri', 'bar', 'nar', 'gund', 'rik', 'ok'],
    ],
    places: [
      ['Khaz', 'Kar', 'Dun', 'Grim', 'Bar', 'Thar', 'Zir', 'Mor', 'Kel', 'Ord'],
      ['dum', 'gath', 'holm', 'grund', 'azad', 'dorn', 'heim', 'kar', 'bul', 'rak'],
    ],
  },
  orc: {
    key: 'orc',
    name: 'Orc',
    plural: 'Orcs',
    adj: 'orcish',
    life: 0.72,
    birth: 1.45,
    height: 1.1,
    width: 1.2,
    likes: { [Biome.BADLANDS]: 1.2, [Biome.GRASSLAND]: 0.9, [Biome.HILLS]: 0.8, [Biome.SWAMP]: 0.7, [Biome.FOREST]: 0.5, [Biome.WATER]: 0.4, [Biome.TUNDRA]: 0.4 },
    work: { hunt: 1.5, stone: 1.15, wood: 1.15, farm: 0.6, forage: 0.9, fish: 0.9 },
    layout: 'camp',
    clears: true,
    walls: 'stakes',
    names: [
      ['Gro', 'Mog', 'Ug', 'Kra', 'Thrak', 'Gor', 'Zug', 'Bol', 'Narg', 'Rok', 'Sha', 'Ur', 'Grub', 'Dra'],
      ['nak', 'ash', 'gul', 'muk', 'tar', 'gash', 'og', 'rak', 'zug', 'bag', 'dush', 'ka'],
    ],
    places: [
      ['Gor', 'Mor', 'Zar', 'Uruk', 'Dush', 'Grak', 'Krag', 'Skul', 'Ruk', 'Thrag'],
      ['ghash', 'mok', 'nar', 'dush', 'gul', 'grat', 'buk', 'roth', 'zag', 'ka'],
    ],
  },
};

export const RACE_KEYS = Object.keys(RACES);

/** A creature's or settlement's race. */
export function raceOf(o) {
  return RACES[o?.race] ?? RACES.human;
}

/** A name for a person of this race. */
export function nameFor(race, rand) {
  const [a, b] = (RACES[race] ?? RACES.human).names;
  return a[Math.floor(rand() * a.length)] + b[Math.floor(rand() * b.length)];
}

/** A place name in this race's tongue, or null to use the common one. */
export function placeNameFor(race, rand) {
  const p = RACES[race]?.places;
  if (!p) return null;
  return p[0][Math.floor(rand() * p[0].length)] + p[1][Math.floor(rand() * p[1].length)];
}

// ---------------------------------------------------------------- relations

/** The old grudges and friendships the peoples start with (-100 to 100). */
const CLASSIC = {
  'elf|orc': -65,
  'dwarf|orc': -45,
  'dwarf|elf': -15,
  'human|orc': -25,
  'elf|human': 15,
  'dwarf|human': 20,
};

const pair = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** How one people feels about another, -100 (hatred) to 100 (kinship). */
export function opinion(world, a, b) {
  a ??= 'human';
  b ??= 'human';
  if (a === b) return 60;
  const k = pair(a, b);
  return world.relations?.[k] ?? CLASSIC[k] ?? 0;
}

const MOODS = [
  [-60, 'hatred'],
  [-25, 'hostile'],
  [-5, 'wary'],
  [15, 'neutral'],
  [45, 'friendly'],
  [Infinity, 'allied'],
];

/** A word for an opinion score. */
export function moodOf(score) {
  return MOODS.find(([t]) => score < t)[1];
}

/**
 * Move how two peoples feel about each other. Returns the new score; a change
 * of mood goes into the chronicle.
 */
export function shiftOpinion(world, a, b, by, sim = null) {
  a ??= 'human';
  b ??= 'human';
  if (a === b || !by) return opinion(world, a, b);
  const k = pair(a, b);
  const was = opinion(world, a, b);
  // Feelings harden slowly: the stronger they are, the harder to push further.
  if (Math.sign(by) === Math.sign(was)) by *= Math.max(0.05, 1 - Math.abs(was) / 100);
  const now = Math.max(-100, Math.min(100, was + by));
  (world.relations ??= {})[k] = +now.toFixed(2);
  const m0 = moodOf(was);
  const m1 = moodOf(now);
  if (m0 !== m1 && world.record) {
    const [p, q] = [RACES[a].plural, RACES[b].plural];
    world.record('relations', now > was ? `${p} and ${q} grow closer: they are now ${m1}.` : `${p} and ${q} drift apart: they are now ${m1}.`);
    sim?.emit?.('chronicle');
  }
  return now;
}

/** Once a year, old feelings creep back: each score moves a little toward the old one. */
export function relaxOpinions(world) {
  for (const k of Object.keys(world.relations ?? {})) {
    const base = CLASSIC[k] ?? 0;
    world.relations[k] = +(world.relations[k] + (base - world.relations[k]) * 0.04).toFixed(2);
  }
}

// ---------------------------------------------------------------- rulers

export const TRAITS = ['ambition', 'greed', 'piety', 'cruelty'];

const TRAIT_WORDS = {
  ambition: ['content', 'ambitious'],
  greed: ['generous', 'greedy'],
  piety: ['worldly', 'pious'],
  cruelty: ['kind', 'cruel'],
};

/** A new ruler's character: each trait 0 to 1, leaning by race. */
export function rollTraits(race, rand) {
  const lean = { orc: { cruelty: 0.2, ambition: 0.15 }, elf: { piety: 0.15, greed: -0.15 }, dwarf: { greed: 0.15, ambition: 0.05 } }[race] ?? {};
  const t = {};
  for (const k of TRAITS) t[k] = +Math.max(0, Math.min(1, (rand() + rand()) / 2 + (lean[k] ?? 0))).toFixed(2);
  return t;
}

/** The words for a ruler's strongest traits, e.g. "ambitious, cruel". */
export function describeTraits(t) {
  if (!t) return '';
  return TRAITS.map((k) => [k, t[k] ?? 0.5])
    .filter(([, v]) => Math.abs(v - 0.5) > 0.18)
    .sort((p, q) => Math.abs(q[1] - 0.5) - Math.abs(p[1] - 0.5))
    .slice(0, 2)
    .map(([k, v]) => TRAIT_WORDS[k][v > 0.5 ? 1 : 0])
    .join(', ');
}
