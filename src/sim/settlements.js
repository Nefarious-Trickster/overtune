// Peoples and their homes, from a campfire to a walled city. Wanderers who
// meet make camp together; a camp's people forage, fish, hunt, cut wood and
// quarry stone, carry it home and build. As they grow, and once they have
// built what each stage needs, a settlement rises through five stages:
//
//   Tribal age         camp     hide tents around a hearth, a drying rack
//                      hamlet   thatched roundhouses, a raised granary, a pen, standing stones
//   Early kingdom age  village  timber cottages and longhouses, a chief's hall, a well, a smithy, a palisade
//                      town     stone houses, a market, a windmill, a chapel
//   Medieval age       city     stone walls and towers, a keep, a great temple, a guildhall
//
// Workshops only help while someone works in them. Crowded settlements send a
// band off to found a new home; hungry ones starve; empty ones fall to ruin.
//
// All state is plain data: world.settlements, and a few fields on each person
// (home, task, act, carry), so saving needs nothing extra.
import { Biome } from './biomes.js';
import { Surface } from './world.js';
import { DAYS_PER_YEAR, describeDate } from './simulation.js';
import { spawnCreature, walkable, killWhere, personName } from './life.js';
import { naturalFlora } from './terraform.js';

export const Tier = Object.freeze({ CAMP: 'camp', HAMLET: 'hamlet', VILLAGE: 'village', TOWN: 'town', CITY: 'city', RUIN: 'ruin' });

/**
 * The stages, in order. range: how far people go to work. radius: [base, per
 * square root of people]. fieldsPer: people per field (0: none). split: crowded
 * at this many. stoneCap: stone kept. title: what the leader is called.
 * needs: to rise to this stage from the one before.
 */
export const TIERS = {
  camp: { name: 'Camp', era: 'Tribal age', rank: 0, range: 11, radius: [5, 1.4], fieldsPer: 0, split: 16, stoneCap: 0, title: 'Elder' },
  hamlet: {
    name: 'Hamlet', era: 'Tribal age', rank: 1, range: 13, radius: [6, 1.6], fieldsPer: 9, split: 26, stoneCap: 40, title: 'Elder',
    needs: { pop: 8, food: 25, wood: 20 },
  },
  village: {
    name: 'Village', era: 'Early kingdom age', rank: 2, range: 15, radius: [7, 1.9], fieldsPer: 6, split: 46, stoneCap: 120, title: 'Chief',
    needs: { pop: 18, food: 30, wood: 40, built: ['storehouse', 'stones'] },
  },
  town: {
    name: 'Town', era: 'Early kingdom age', rank: 3, range: 18, radius: [8, 2.1], fieldsPer: 5, split: 95, stoneCap: 300, title: 'Lord',
    needs: { pop: 40, food: 30, stone: 60, built: ['hall', 'well', 'smithy'] },
  },
  city: {
    name: 'City', era: 'Medieval age', rank: 4, range: 22, radius: [9, 2.3], fieldsPer: 5, split: 220, stoneCap: 700, title: 'Lord',
    needs: { pop: 90, food: 30, stone: 150, built: ['market', 'mill', 'chapel', 'palisade'] },
  },
};
export const TIER_ORDER = ['camp', 'hamlet', 'village', 'town', 'city'];

/** A settlement's stage as a number: 0 camp … 4 city, -1 ruin. */
export function rankOf(s) {
  return TIERS[s.tier]?.rank ?? -1;
}

/** Tuning. Food is counted in person-days. */
export const RULES = {
  /** Homeless people within this many cells of each other make camp. */
  meetRadius: 9,
  /** No new camp this close to another settlement: join it instead. */
  spacing: 18,
  /** Old enough to work and to have children of their own. */
  adultAge: 12 * DAYS_PER_YEAR,
  elderAge: 62 * DAYS_PER_YEAR,
  eatAdult: 1,
  eatChild: 0.55,
  /** Wood burnt per person per day in winter. */
  fuel: 0.06,
  /** Chance per adult per day of a child, when fed and housed. */
  birth: 0.3 / DAYS_PER_YEAR,
  /** Days of food in store before a family will have a child. */
  birthFood: 45,
  /** Chance per person per day of starving while the stores are empty. */
  starve: 1 / 70,
  /** Old names for the first two thresholds, kept for tools and tests. */
  villagePop: 8,
  hallPop: 22,
  /** A workshop helps for this many days after someone last worked in it. */
  tended: 16,
  /** Ruins crumble away after this long. */
  ruinYears: 14,
};

/**
 * Building kinds. homes: people housed. radius: footprint in cells. work:
 * worker-days to build. grade: how good a home is (better ones replace worse).
 * from: the first stage that builds it. staff: it only works while tended.
 * ring: a wall around the settlement rather than a building on one spot.
 */
export const BUILDINGS = {
  campfire: { name: 'Campfire', homes: 0, wood: 0, stone: 0, work: 0, radius: 0.55, from: 'camp' },
  tent: { name: 'Hide tent', homes: 3, wood: 4, stone: 0, work: 5, radius: 0.62, grade: 0, from: 'camp' },
  rack: { name: 'Drying rack', homes: 0, wood: 3, stone: 0, work: 3, radius: 0.5, from: 'camp', about: 'Dried meat and fish keep: foraging and fishing bring home more.' },
  roundhouse: { name: 'Roundhouse', homes: 5, wood: 16, stone: 0, work: 18, radius: 1.1, grade: 1, from: 'hamlet' },
  storehouse: { name: 'Granary', homes: 0, wood: 14, stone: 0, work: 14, radius: 0.72, from: 'hamlet', about: 'Raised off the ground: keeps more food from spoiling.' },
  pen: { name: 'Sheep pen', homes: 0, wood: 10, stone: 0, work: 10, radius: 1.25, from: 'hamlet', about: 'A small flock: milk, wool and mutton every day.' },
  stones: { name: 'Standing stones', homes: 0, wood: 0, stone: 14, work: 24, radius: 1.15, from: 'hamlet', faith: 1, about: 'A holy place. Faith holds people together in hard times.' },
  cottage: { name: 'Cottage', homes: 5, wood: 28, stone: 0, work: 30, radius: 1.12, grade: 2, from: 'village' },
  longhouse: { name: 'Longhouse', homes: 8, wood: 44, stone: 0, work: 46, radius: 1.42, grade: 2, from: 'village' },
  hall: { name: "Chief's hall", homes: 6, wood: 60, stone: 30, work: 90, radius: 1.95, from: 'village', about: 'The seat of the chief.' },
  well: { name: 'Well', homes: 0, wood: 4, stone: 14, work: 14, radius: 0.48, from: 'village', about: 'Clean water: more children, and fires are put out sooner.' },
  smithy: { name: 'Smithy', homes: 0, wood: 24, stone: 20, work: 36, radius: 1.05, from: 'village', staff: true, about: 'Iron tools: all work brings in more, while the smith is at the forge.' },
  palisade: { name: 'Palisade', homes: 0, wood: 0, stone: 0, work: 0, radius: 0, ring: true, from: 'village', about: 'A wall of sharpened logs around the settlement.' },
  stonecot: { name: 'Stone cottage', homes: 5, wood: 16, stone: 22, work: 38, radius: 1.12, grade: 3, from: 'town' },
  townhouse: { name: 'Town house', homes: 9, wood: 34, stone: 30, work: 60, radius: 1.42, grade: 4, from: 'town' },
  tallhouse: { name: 'Timber town house', homes: 8, wood: 46, stone: 8, work: 56, radius: 1.2, grade: 4, from: 'town' },
  mill: { name: 'Windmill', homes: 0, wood: 34, stone: 20, work: 48, radius: 0.95, from: 'town', staff: true, about: 'Grinds grain: fields feed more, while the miller is at work.' },
  market: { name: 'Market', homes: 0, wood: 30, stone: 10, work: 30, radius: 1.75, from: 'town', staff: true, about: 'Traders swap food, timber and stone with neighbouring settlements.' },
  chapel: { name: 'Chapel', homes: 0, wood: 20, stone: 50, work: 70, radius: 1.8, from: 'town', staff: true, faith: 2, about: 'A house of prayer.' },
  walls: { name: 'Stone walls', homes: 0, wood: 0, stone: 0, work: 0, radius: 0, ring: true, from: 'city', about: 'Stone walls with towers and a gatehouse.' },
  keep: { name: 'Keep', homes: 10, wood: 40, stone: 200, work: 220, radius: 3.2, from: 'city', about: 'The stronghold of the lord.' },
  temple: { name: 'Great temple', homes: 0, wood: 50, stone: 160, work: 200, radius: 3.0, from: 'city', staff: true, faith: 4, about: 'A great house of worship, seen for miles.' },
  guildhall: { name: 'Guildhall', homes: 4, wood: 40, stone: 60, work: 100, radius: 1.9, from: 'city', staff: true, about: 'Craft guilds: workshops turn out more.' },
};

/** Food a trip brings home, by kind of work (before the season and the land). */
const YIELD = { forage: 120, fish: 130, farm: 190, deer: 230, sheep: 170, wood: 30, stone: 24 };
/** Days spent working once there. */
const WORK_DAYS = { forage: 2, fish: 2.5, farm: 3, wood: 2.5, stone: 3, build: 3, idle: 3, play: 3, tend: 4 };
/** Harvest by season: spring, summer, autumn, winter. */
const FORAGE_SEASON = [0.8, 1.1, 1.25, 0.35];
const FARM_SEASON = [0.55, 0.9, 1.6, 0.12];

const NAME_A = ['Ash', 'Elm', 'Oak', 'Thorn', 'Wolf', 'Stone', 'Mill', 'Brook', 'Fern', 'Hart', 'Red', 'Black', 'White', 'Green', 'Cold', 'Long', 'High', 'Bram', 'Wil', 'Ald', 'Kel', 'Dun', 'Mar', 'Hol', 'Hay', 'Wych', 'Fair', 'Sal', 'Bar', 'Crow', 'Gold', 'Hazel', 'Lin', 'Rush', 'Shep', 'Sun', 'Wind', 'Yarrow'];
const NAME_B = ['ford', 'ham', 'wick', 'ton', 'by', 'stead', 'mere', 'dale', 'wood', 'field', 'bury', 'holm', 'thorpe', 'worth', 'well', 'combe', 'ley', 'hurst', 'gate', 'burn', 'brook', 'moor'];

/** Distinct colours for territory, by settlement id. */
export const BANNERS = ['#e0b040', '#d0604a', '#5aa0d8', '#9ad060', '#c070c8', '#e08a3a', '#48c0b0', '#e0e0e0', '#8a7ae0', '#d05a8a'];

export function bannerOf(s) {
  return BANNERS[s.id % BANNERS.length];
}

function settlementName(world, rand) {
  for (let k = 0; k < 40; k++) {
    const a = NAME_A[Math.floor(rand() * NAME_A.length)];
    let b = NAME_B[Math.floor(rand() * NAME_B.length)];
    if (a.endsWith(b[0])) b = b.slice(1);
    const name = a + b;
    if (!world.settlements.some((s) => s.name === name)) return name;
  }
  return NAME_A[Math.floor(rand() * NAME_A.length)] + ' ' + Math.floor(rand() * 90 + 10);
}

/** Thatch, hide and timber pens burn fast. */
const FLIMSY = new Set(['tent', 'rack', 'pen', 'roundhouse', 'storehouse']);

/** Homes each stage builds (repeats make one likelier). */
const HOMES = [
  ['tent'],
  ['roundhouse'],
  ['cottage', 'cottage', 'longhouse'],
  ['stonecot', 'tallhouse', 'townhouse', 'cottage'],
  ['townhouse', 'tallhouse', 'stonecot'],
];
/** Homes worse than this grade are replaced, stage by stage. */
const UPGRADE_BELOW = [0, 1, 2, 2, 3];
/** What each stage builds beyond homes, in order: [type, from rank, to rank, how many for a population, at population]. */
const WISHES = [
  ['rack', 0, 1, () => 1, 3],
  ['storehouse', 1, 4, (p) => 1 + Math.floor(p / 30), 0],
  ['stones', 1, 4, () => 1, 10],
  ['pen', 1, 4, (p) => 1 + Math.floor(p / 45), 12],
  ['well', 2, 4, (p) => 1 + Math.floor(p / 40), 0],
  ['smithy', 2, 4, () => 1, 16],
  ['hall', 2, 4, () => 1, 22],
  ['palisade', 2, 4, () => 1, 30],
  ['market', 3, 4, () => 1, 0],
  ['mill', 3, 4, (p) => 1 + Math.floor(p / 60), 0],
  ['chapel', 3, 4, () => 1, 0],
  ['walls', 4, 4, () => 1, 0],
  ['keep', 4, 4, () => 1, 0],
  ['temple', 4, 4, () => 1, 0],
  ['guildhall', 4, 4, () => 1, 110],
];

/** Chronicle lines for buildings worth remembering. */
const RAISED = {
  stones: 'The people of {s} raised standing stones.',
  hall: "The people of {s} raised a chief's hall.",
  smithy: 'A smith set up a forge at {s}.',
  palisade: '{s} was ringed with a palisade.',
  market: 'A market was held for the first time at {s}.',
  mill: 'A windmill turned at {s}.',
  chapel: 'A chapel was built at {s}.',
  walls: 'Stone walls and towers were raised around {s}.',
  keep: 'A keep was built at {s}, seat of its lords.',
  temple: 'A great temple was finished at {s}, after years of work.',
  guildhall: 'The craft guilds of {s} built a guildhall.',
};

const cellOf = (world, x, z) => Math.round(z) * world.width + Math.round(x);
const dist2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;
const isAdult = (c) => c.age >= RULES.adultAge;
const kidsOf = (world, s) => s.kids ?? 0;

export function settlementById(world, id) {
  return world.settlements.find((s) => s.id === id) ?? null;
}

/** The settlement whose ground holds a point, if any. */
export function settlementAt(world, x, z) {
  let best = null;
  let bd = Infinity;
  for (const s of world.settlements) {
    const d = dist2(s, x, z);
    if (d < s.radius * s.radius && d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** The building under a point, with its settlement. */
export function buildingAt(world, x, z) {
  for (const s of world.settlements) {
    if (dist2(s, x, z) > (s.radius + 9) ** 2) continue;
    for (const b of s.buildings) if (covers(b, x, z)) return { settlement: s, building: b };
  }
  return null;
}

/** Does a building stand on a point (widened by pad)? Walls are rings. */
export function covers(b, x, z, pad = 0) {
  const def = BUILDINGS[b.type];
  if (def.ring) return Math.abs(Math.hypot(x - b.x, z - b.z) - b.ring) <= 0.45 + pad;
  const r = def.radius + pad;
  return (x - b.x) ** 2 + (z - b.z) ** 2 <= r * r;
}

/** How far from its centre a building reaches. */
function reach(b) {
  const def = BUILDINGS[b.type];
  return (def.ring ? b.ring + 0.45 : def.radius) + 0.3;
}

/** Has this settlement finished a building of this kind? */
export function hasBuilt(s, type) {
  return s.buildings.some((b) => b.type === type && b.built >= 1);
}

/** Is a workshop in use: has someone worked there lately? */
export function isTended(world, b) {
  return !BUILDINGS[b.type].staff || (b.tended !== undefined && world.day - b.tended < RULES.tended);
}

/** What a settlement still needs to rise to its next stage, or null at the top. */
export function growthNeeds(s) {
  const k = TIER_ORDER.indexOf(s.tier);
  const next = TIER_ORDER[k + 1];
  if (k < 0 || !next) return null;
  const n = TIERS[next].needs;
  const missing = [];
  if (s.pop < n.pop) missing.push(`${n.pop} people`);
  if (n.food && s.food < s.pop * n.food) missing.push('more food in store');
  if (n.wood && s.wood < n.wood) missing.push(`${n.wood} wood`);
  if (n.stone && s.stone < n.stone) missing.push(`${n.stone} stone`);
  for (const t of n.built ?? []) if (!hasBuilt(s, t)) missing.push(BUILDINGS[t].name.toLowerCase());
  return { tier: next, missing };
}

/** Work goes better with tools, mills and guilds: a multiplier by kind of work. */
export function workBoost(world, s, kind) {
  let f = 1;
  for (const b of s.buildings) {
    if (b.built < 1 || !isTended(world, b)) continue;
    if (b.type === 'smithy') f *= 1.15;
    else if (b.type === 'guildhall') f *= 1.1;
    else if (b.type === 'mill' && kind === 'farm') f *= 1.3;
    else if (b.type === 'rack' && (kind === 'forage' || kind === 'fish' || kind === 'hunt')) f *= 1.1;
  }
  return f;
}

/** People who call a settlement home: { all, adults, children }. */
export function residents(world, s) {
  const all = world.creatures.filter((c) => c.home === s.id);
  return { all, adults: all.filter(isAdult), children: all.filter((c) => !isAdult(c)) };
}

export function housing(s) {
  return s.buildings.reduce((n, b) => n + (b.built >= 1 ? BUILDINGS[b.type].homes : 0), 0);
}

const TEND_WORDS = {
  smithy: 'Working the forge',
  mill: 'Grinding grain',
  market: 'Trading at the market',
  chapel: 'Praying at the chapel',
  temple: 'Serving at the temple',
  guildhall: 'Meeting with the guild',
};

/** A readable phrase for what a person is doing. */
export function describeTask(c) {
  const t = c.task;
  if (!t) return c.home ? 'Resting' : null;
  const back = t.phase === 'return';
  switch (t.kind) {
    case 'forage': return back ? 'Bringing food home' : 'Gathering berries and roots';
    case 'fish': return back ? 'Bringing fish home' : 'Fishing';
    case 'hunt': return back ? 'Carrying meat home' : 'Hunting';
    case 'farm': return back ? 'Bringing in the harvest' : 'Working the fields';
    case 'wood': return back ? 'Hauling timber' : 'Cutting wood';
    case 'stone': return back ? 'Hauling stone' : 'Quarrying stone';
    case 'build': return 'Building';
    case 'tend': return TEND_WORDS[t.what] ?? 'At work';
    case 'play': return 'Playing';
    case 'move': return 'Travelling to a new home';
    default: return 'Resting';
  }
}

/** Is this ground good to build on? Flat, dry, not burning, not taken. */
function siteOk(world, x, z, r) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]]) {
    const px = x + dx;
    const pz = z + dz;
    if (!walkable(world, px, pz)) return false;
    const i = cellOf(world, px, pz);
    if (world.surface[i] & (Surface.FIELD | Surface.LAVA)) return false;
    if (world.fires.has(i)) return false;
    const h = world.height[i];
    if (h < 0.3) return false;
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  return hi - lo < 0.55;
}

function overlaps(world, x, z, r, ignore = null) {
  for (const s of world.settlements) {
    if (dist2(s, x, z) > (s.radius + 12) ** 2) continue;
    for (const b of s.buildings) {
      if (b === ignore) continue;
      if (BUILDINGS[b.type].ring) {
        if (Math.abs(Math.hypot(x - b.x, z - b.z) - b.ring) < r + 0.9) return true;
        continue;
      }
      const rr = r + BUILDINGS[b.type].radius + 0.35;
      if (dist2(b, x, z) < rr * rr) return true;
    }
  }
  return false;
}

/** Mark ground under a building as trodden earth with no trees. */
function claimGround(world, b, sim) {
  const r = reach(b);
  const W = world.width;
  for (let z = Math.floor(b.z - r); z <= Math.ceil(b.z + r); z++) {
    for (let x = Math.floor(b.x - r); x <= Math.ceil(b.x + r); x++) {
      if (!world.inBounds(x, z) || !covers(b, x, z, 0.3)) continue;
      const i = z * W + x;
      world.surface[i] |= Surface.BUILT;
      world.flora[i] = Math.min(world.flora[i], 30);
      world.regrow.delete(i);
    }
  }
  sim?.changed(Math.floor(b.x - r), Math.floor(b.z - r), Math.ceil(b.x + r) + 1, Math.ceil(b.z + r) + 1);
}

/** Give ground back to the wild once nothing stands on it. */
function releaseGround(world, b, sim) {
  const r = reach(b);
  const W = world.width;
  for (let z = Math.floor(b.z - r); z <= Math.ceil(b.z + r); z++) {
    for (let x = Math.floor(b.x - r); x <= Math.ceil(b.x + r); x++) {
      if (!world.inBounds(x, z) || !covers(b, x, z, 0.3)) continue;
      const i = z * W + x;
      if (!(world.surface[i] & Surface.BUILT)) continue;
      // Leave it if another building still stands here.
      if (stillBuilt(world, x, z, b)) continue;
      world.surface[i] &= ~Surface.BUILT;
      const f = naturalFlora(world, i, world.biome[i]);
      if (f > world.flora[i]) {
        world.maturity[i] = 0;
        world.regrow.set(i, f);
      }
    }
  }
  sim?.changed(Math.floor(b.x - r), Math.floor(b.z - r), Math.ceil(b.x + r) + 1, Math.ceil(b.z + r) + 1);
}

function stillBuilt(world, x, z, except) {
  for (const s of world.settlements) {
    for (const b of s.buildings) {
      if (b !== except && covers(b, x, z, 0.3)) return true;
    }
  }
  return false;
}

/** Where buildings of each kind like to stand: [nearest, spread] from the centre. */
const PLACE = {
  tent: [2.0, 2.8],
  rack: [1.6, 2.2],
  well: [1.3, 2.4],
  market: [2.6, 2.6],
  stones: [4.5, 4],
  pen: [5, 5],
  mill: [6, 6],
};

/** Find a free spot for a building around a settlement's centre. */
function findSite(world, s, type, rand) {
  if (BUILDINGS[type].ring) return ringSite(world, s, type, rand);
  const r = BUILDINGS[type].radius;
  const pop = s.pop ?? 3;
  const place = PLACE[type];
  for (let k = 0; k < 160; k++) {
    const a = rand() * Math.PI * 2;
    const ring = place
      ? place[0] + rand() * place[1] + k * 0.04
      : 2.6 + rand() * (2.2 + Math.sqrt(pop) * 1.15) + k * 0.06;
    const x = s.x + Math.cos(a) * ring;
    const z = s.z + Math.sin(a) * ring;
    if (!siteOk(world, x, z, r) || overlaps(world, x, z, r) || onRoad(world, x, z, r * 0.8)) continue;
    // Front door faces the centre.
    const rot = Math.atan2(s.x - x, s.z - z);
    return { type, x, z, rot, built: 0 };
  }
  return null;
}

/** Does a disc lie on a road? Roads are kept clear. */
function onRoad(world, x, z, r) {
  for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
    if (world.surface[cellOf(world, x + dx, z + dz)] & Surface.ROAD) return true;
  }
  return false;
}

/** A wall around everything built so far, with gates where the roads leave. */
function ringSite(world, s, type, rand) {
  let R = s.radius * 0.7;
  for (const b of s.buildings) {
    const def = BUILDINGS[b.type];
    if (def.ring) R = Math.max(R, b.ring + 1.6);
    else R = Math.max(R, Math.hypot(b.x - s.x, b.z - s.z) + def.radius + 1.4);
  }
  const n = R > 16 ? 4 : 3;
  const a0 = rand() * Math.PI * 2;
  const gates = Array.from({ length: n }, (_, k) => +(a0 + (k / n) * Math.PI * 2 + (rand() - 0.5) * 0.4).toFixed(3));
  const len = Math.PI * 2 * R;
  const stone = type === 'walls';
  return {
    type, x: s.x, z: s.z, rot: 0, built: 0, ring: +R.toFixed(2), gates,
    cost: { wood: stone ? Math.round(len * 0.3) : Math.round(len * 1.1), stone: stone ? Math.round(len * 2.4) : 0 },
    work: Math.round(len * (stone ? 2.6 : 1.1)),
  };
}

/** Wood and stone a building needs. Walls cost by their length. */
function costOf(b) {
  const def = BUILDINGS[b.type];
  return b.cost ?? { wood: def.wood, stone: def.stone };
}

/** Find the best free ground for a new settlement near a point. */
export function findHome(world, x, z, radius, rand, avoid = RULES.spacing) {
  let best = null;
  let bestScore = -Infinity;
  for (let k = 0; k < 60; k++) {
    const a = rand() * Math.PI * 2;
    const r = k === 0 ? 0 : Math.sqrt(rand()) * radius;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    if (!siteOk(world, px, pz, 1.2) || overlaps(world, px, pz, 1.5)) continue;
    if (world.settlements.some((s) => s.tier !== Tier.RUIN && dist2(s, px, pz) < avoid * avoid)) continue;
    const sc = siteScore(world, px, pz) - r * 0.02;
    if (sc > bestScore) {
      bestScore = sc;
      best = { x: px, z: pz };
    }
  }
  return best;
}

/** How good the land around a point is to live on. */
function siteScore(world, x, z) {
  let s = 0;
  const W = world.width;
  for (let dz = -8; dz <= 8; dz += 2) {
    for (let dx = -8; dx <= 8; dx += 2) {
      const px = Math.round(x + dx);
      const pz = Math.round(z + dz);
      if (!world.inBounds(px, pz)) continue;
      const i = pz * W + px;
      const b = world.biome[i];
      if (b === Biome.WATER) s += 0.6;
      else if (b === Biome.GRASSLAND) s += 1;
      else if (b === Biome.FOREST) s += 0.8;
      else if (b === Biome.HILLS || b === Biome.BEACH) s += 0.5;
      else if (b === Biome.SWAMP || b === Biome.TUNDRA) s += 0.2;
    }
  }
  return s;
}

/** Make a new settlement. members get it as their home. */
export function foundSettlement(world, sim, x, z, members, rand = Math.random, { from = null, food = 160, wood = 12 } = {}) {
  const s = {
    id: world.nextId++,
    name: settlementName(world, rand),
    tier: Tier.CAMP,
    x,
    z,
    founded: world.day,
    food,
    wood,
    stone: 0,
    buildings: [],
    fields: [],
    picked: [],
    leader: null,
    from,
    pop: members.length,
    peak: members.length,
    radius: 6,
    settled: false,
  };
  world.settlements.push(s);
  for (const c of members) {
    c.home = s.id;
    c.task = null;
    c.act = null;
    c.carry = null;
  }
  return s;
}

/** Set up the hearth once the first settlers arrive. */
function settle(world, sim, s, members) {
  s.settled = true;
  const fire = { type: 'campfire', x: s.x, z: s.z, rot: 0, built: 1 };
  s.buildings.push(fire);
  claimGround(world, fire, sim);
  const first = members.length;
  const leader = members.reduce((a, c) => (c.age > a.age ? c : a), members[0]);
  s.leader = leader?.id ?? null;
  if (s.from) {
    world.record('settlement', `A band of ${first} from ${s.from} made a new home at ${s.name}.`);
  } else {
    const names = members.slice(0, 2).map((c) => c.name);
    const who = first <= 2 ? names.join(' and ') : `${names[0]} and ${first - 1} others`;
    world.record('settlement', `${who} made camp at ${s.name}.`);
  }
  sim?.emit('chronicle');
}

export class SettlementSystem {
  constructor(rand = Math.random) {
    this.rand = rand;
  }

  /** Every frame: people reach where they were going and get on with it. */
  step(world, days, sim) {
    if (days <= 0 || !world.settlements.length) return;
    let byId = null;
    for (const c of world.creatures) {
      const t = c.task;
      if (!t || c.species !== 'human') continue;
      if (t.kind === 'hunt' && t.phase === 'go') {
        byId ??= new Map(world.creatures.map((o) => [o.id, o]));
        const prey = byId.get(t.prey);
        t.days += days;
        if (!prey || t.days > 30) {
          this.goHome(world, c, null);
          continue;
        }
        if (dist2(prey, c.x, c.z) < 0.6) {
          const kind = prey.species === 'deer' ? 'deer' : 'sheep';
          killWhere(world, sim, (o) => o === prey, 'hunted');
          byId.delete(prey.id);
          c.act = 'fight';
          c.pause = 0.8;
          const home = settlementById(world, c.home);
          this.goHome(world, c, { food: YIELD[kind] * (home ? workBoost(world, home, 'hunt') : 1) * (0.8 + this.rand() * 0.4) });
        }
        continue;
      }
      if (t.stuck > 3) {
        // The way is blocked: give up and try something else.
        c.task = null;
        c.act = null;
        c.state = 'work';
        c.tx = c.x;
        c.tz = c.z;
        c.pause = 0.5;
        continue;
      }
      if (c.pause > 0) continue;
      if (t.phase === 'work') {
        this.finishWork(world, sim, c);
        continue;
      }
      if ((c.x - c.tx) ** 2 + (c.z - c.tz) ** 2 > 0.04) continue;
      // Arrived.
      if (t.phase === 'go') {
        if (t.kind === 'move') {
          c.task = null;
          c.state = 'wander';
          continue;
        }
        t.phase = 'work';
        c.pause = WORK_DAYS[t.kind] ?? 2;
        c.act = t.kind === 'play' ? (this.rand() < 0.5 ? 'cheer' : 'idle') : t.kind === 'idle' ? (this.rand() < 0.25 ? 'cheer' : 'idle') : 'work';
        if (t.kind === 'idle' || t.kind === 'play') c.dir = this.rand() * Math.PI * 2;
        else if (t.fx !== undefined) c.dir = Math.atan2(t.fx - c.x, t.fz - c.z);
      } else if (t.phase === 'return') {
        const s = settlementById(world, c.home);
        if (s && c.carry) {
          s.food += c.carry.food ?? 0;
          s.wood += c.carry.wood ?? 0;
          s.stone += c.carry.stone ?? 0;
        }
        c.carry = null;
        c.task = null;
        c.act = null;
        c.pause = 0.3 + this.rand() * 0.8;
      }
    }
  }

  finishWork(world, sim, c) {
    const t = c.task;
    const s = settlementById(world, c.home);
    c.act = null;
    if (!s) {
      c.task = null;
      return;
    }
    const season = Math.floor(describeDate(world.day).dayOfYear / (DAYS_PER_YEAR / 4));
    const rand = this.rand;
    const i = cellOf(world, t.x, t.z);
    switch (t.kind) {
      case 'forage': {
        const q = t.quality ?? 1;
        const fresh = this.freshness(world, s, i);
        this.markPicked(world, s, i);
        this.goHome(world, c, { food: YIELD.forage * q * fresh * FORAGE_SEASON[season] * workBoost(world, s, 'forage') * (0.85 + rand() * 0.3) });
        return;
      }
      case 'fish': {
        const fresh = this.freshness(world, s, i);
        this.markPicked(world, s, i);
        this.goHome(world, c, { food: YIELD.fish * (0.5 + fresh * 0.5) * (season === 3 ? 0.6 : 1) * workBoost(world, s, 'fish') * (0.8 + rand() * 0.4) });
        return;
      }
      case 'farm':
        this.goHome(world, c, { food: YIELD.farm * FARM_SEASON[season] * workBoost(world, s, 'farm') * (0.85 + rand() * 0.3) });
        return;
      case 'wood': {
        const fi = cellOf(world, t.fx, t.fz);
        const have = world.flora[fi];
        if (have < 50) {
          this.goHome(world, c, { wood: YIELD.wood * 0.3 });
          return;
        }
        // Fell a few trees: the stand thins and grows back slowly.
        const cut = Math.min(have, 34);
        if (!world.regrow.has(fi)) world.regrow.set(fi, have);
        world.flora[fi] = have - cut;
        world.maturity[fi] = Math.min(world.maturity[fi], 150);
        const x = fi % world.width;
        const z = (fi - x) / world.width;
        sim?.changed(x, z, x + 1, z + 1);
        this.goHome(world, c, { wood: YIELD.wood * workBoost(world, s, 'wood') * (0.85 + rand() * 0.3) });
        return;
      }
      case 'stone':
        this.goHome(world, c, { stone: YIELD.stone * Math.min(1, 0.35 + (t.quality ?? 1) * 0.65) * workBoost(world, s, 'stone') * (0.85 + rand() * 0.3) });
        return;
      case 'build': {
        const b = s.buildings[t.b];
        if (b && b.built < 1) {
          const work = b.work ?? BUILDINGS[b.type].work;
          b.built = Math.min(1, b.built + (WORK_DAYS.build / Math.max(1, work)) * (0.9 + rand() * 0.2));
          if (b.built >= 1) {
            b.built = 1;
            this.completed(world, sim, s, b);
          }
        }
        c.task = null;
        c.pause = 0.2;
        return;
      }
      case 'tend': {
        const b = s.buildings.find((o) => o.type === t.what && Math.abs(o.x - t.fx) < 0.01 && Math.abs(o.z - t.fz) < 0.01);
        if (b) b.tended = world.day;
        c.task = null;
        c.pause = 0.2;
        return;
      }
      default:
        c.task = null;
        c.pause = 0.2 + rand();
    }
  }

  completed(world, sim, s, b) {
    sim?.emit('settlement', s);
    const said = RAISED[b.type];
    if (said) {
      world.record('building', said.replace('{s}', s.name));
      sim?.emit('chronicle');
    }
    const def = BUILDINGS[b.type];
    if (b.type === 'walls') {
      for (const old of s.buildings.filter((o) => o.type === 'palisade')) this.removeBuilding(world, sim, s, old);
    }
    if (def.ring) {
      // Fields in the way are moved.
      const keep = [];
      for (const f of s.fields) {
        const d = Math.hypot(f.x + 1.5 - b.x, f.z + 1.5 - b.z);
        if (Math.abs(d - b.ring) < 2.6) this.clearField(world, sim, f);
        else keep.push(f);
      }
      s.fields = keep;
    }
    // Better homes replace worse ones while everyone still has a roof.
    if (def.grade !== undefined) {
      for (let k = 0; k < 2; k++) {
        const worse = s.buildings
          .filter((o) => o.built >= 1 && BUILDINGS[o.type].grade !== undefined && BUILDINGS[o.type].grade < def.grade)
          .sort((p, q) => BUILDINGS[p.type].grade - BUILDINGS[q.type].grade)[0];
        if (!worse || housing(s) - BUILDINGS[worse.type].homes < s.pop + 1) break;
        this.removeBuilding(world, sim, s, worse);
        s.wood += BUILDINGS[worse.type].wood * 0.3;
      }
    }
    if (rankOf(s) >= 2) this.layRoad(world, sim, s, b);
  }

  /** A path from a building's door to the middle of the settlement. */
  layRoad(world, sim, s, b) {
    if (BUILDINGS[b.type].ring) {
      // Roads run out through each gate.
      for (const a of b.gates ?? []) {
        const r0 = b.ring + 2.5;
        this.path(world, sim, s, s.x + Math.cos(a) * r0, s.z + Math.sin(a) * r0, s.x, s.z);
      }
      return;
    }
    const r = BUILDINGS[b.type].radius + 0.35;
    const x = b.x + Math.sin(b.rot) * r;
    const z = b.z + Math.cos(b.rot) * r;
    this.path(world, sim, s, x, z, s.x, s.z);
  }

  path(world, sim, s, x0, z0, x1, z1) {
    const W = world.width;
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 2);
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k <= n; k++) {
      const t = k / Math.max(1, n);
      const x = Math.round(x0 + (x1 - x0) * t);
      const z = Math.round(z0 + (z1 - z0) * t);
      if (!world.inBounds(x, z)) continue;
      // Stop at the hearth, and go round nothing: a path under a house is left out.
      if ((x - x1) ** 2 + (z - z1) ** 2 < 1.6) break;
      const i = z * W + x;
      if (world.height[i] <= 0.1 || world.surface[i] & (Surface.BUILT | Surface.FIELD | Surface.LAVA)) continue;
      world.surface[i] |= Surface.ROAD;
      world.flora[i] = Math.min(world.flora[i], 20);
      world.regrow.delete(i);
      lo = Math.min(lo, i);
      hi = Math.max(hi, i);
    }
    if (hi >= lo) sim?.changed(Math.min(x0, x1) - 1, Math.min(z0, z1) - 1, Math.max(x0, x1) + 2, Math.max(z0, z1) + 2);
  }

  /** Roads go back to grass once nobody walks them. */
  clearRoads(world, sim, s) {
    const r = s.radius + 12;
    const W = world.width;
    for (let z = Math.floor(s.z - r); z <= Math.ceil(s.z + r); z++) {
      for (let x = Math.floor(s.x - r); x <= Math.ceil(s.x + r); x++) {
        if (!world.inBounds(x, z) || (x - s.x) ** 2 + (z - s.z) ** 2 > r * r) continue;
        const i = z * W + x;
        if (!(world.surface[i] & Surface.ROAD)) continue;
        if (world.settlements.some((o) => o !== s && o.tier !== Tier.RUIN && dist2(o, x, z) < (o.radius + 12) ** 2)) continue;
        world.surface[i] &= ~Surface.ROAD;
        const f = naturalFlora(world, i, world.biome[i]);
        if (f > world.flora[i]) {
          world.maturity[i] = 0;
          world.regrow.set(i, f);
        }
      }
    }
    sim?.changed(Math.floor(s.x - r), Math.floor(s.z - r), Math.ceil(s.x + r) + 1, Math.ceil(s.z + r) + 1);
  }

  removeBuilding(world, sim, s, b) {
    const k = s.buildings.indexOf(b);
    if (k < 0) return;
    s.buildings.splice(k, 1);
    // Builders working on later buildings keep their place in the list.
    for (const c of world.creatures) {
      if (c.home === s.id && c.task?.kind === 'build') {
        if (c.task.b === k) c.task = null;
        else if (c.task.b > k) c.task.b--;
      }
    }
    releaseGround(world, b, sim);
    sim?.emit('settlement', s);
  }

  freshness(world, s, i) {
    const p = s.picked.find((e) => e[0] === i);
    if (!p) return 1;
    return Math.min(1, 0.25 + ((world.day - p[1]) / 70) * 0.75);
  }

  markPicked(world, s, i) {
    const p = s.picked.find((e) => e[0] === i);
    if (p) p[1] = world.day;
    else s.picked.push([i, world.day]);
  }

  goHome(world, c, carry) {
    const s = settlementById(world, c.home);
    c.carry = carry;
    c.prey = undefined;
    if (!s) {
      c.task = null;
      return;
    }
    const a = this.rand() * Math.PI * 2;
    const r = 0.9 + this.rand() * 0.9;
    let x = s.x + Math.cos(a) * r;
    let z = s.z + Math.sin(a) * r;
    if (!walkable(world, x, z)) {
      x = s.x;
      z = s.z;
    }
    c.task = { kind: c.task?.kind ?? 'idle', phase: 'return', x, z, days: 0 };
    c.tx = x;
    c.tz = z;
    c.state = 'work';
  }

  /** Daily: the life of each settlement. */
  tick(world, sim) {
    const rand = this.rand;
    if (world.day % 3 === 0) this.gather(world, sim);
    if (!world.settlements.length) return;
    const byHome = new Map();
    for (const c of world.creatures) {
      if (c.home === undefined || c.home === null) continue;
      let l = byHome.get(c.home);
      if (!l) byHome.set(c.home, (l = []));
      l.push(c);
    }
    const season = Math.floor(describeDate(world.day).dayOfYear / (DAYS_PER_YEAR / 4));
    for (const s of [...world.settlements]) {
      const people = byHome.get(s.id) ?? [];
      s.pop = people.length;
      if (s.tier === Tier.RUIN) {
        this.crumble(world, sim, s);
        continue;
      }
      if (!s.settled) {
        const here = people.filter((c) => dist2(c, s.x, s.z) < 9);
        if (here.length) settle(world, sim, s, people);
        else if (!people.length) {
          world.settlements.splice(world.settlements.indexOf(s), 1);
        } else if (world.day - s.founded > 60) {
          // They could not get there: make do wherever the band has reached.
          const cx = people.reduce((a, c) => a + c.x, 0) / people.length;
          const cz = people.reduce((a, c) => a + c.z, 0) / people.length;
          const site = findHome(world, cx, cz, 8, rand, 10);
          if (site) {
            s.x = site.x;
            s.z = site.z;
            for (const c of people) this.send(world, c, 'move', site.x + (rand() - 0.5) * 2, site.z + (rand() - 0.5) * 2);
            s.founded = world.day;
          } else {
            for (const c of people) c.home = null;
            world.settlements.splice(world.settlements.indexOf(s), 1);
          }
        } else {
          // Make sure the band is heading there.
          for (const c of people) if (!c.task) this.send(world, c, 'move', s.x, s.z);
        }
        continue;
      }
      if (!people.length) {
        this.abandon(world, sim, s);
        continue;
      }
      s.peak = Math.max(s.peak, s.pop);
      const adults = people.filter(isAdult);
      const kids = people.length - adults.length;
      s.kids = kids;
      const stage = TIERS[s.tier] ?? TIERS.camp;
      s.radius = stage.radius[0] + Math.sqrt(s.pop) * stage.radius[1];
      const count = (t) => s.buildings.reduce((n, b) => n + (b.type === t && b.built >= 1 ? 1 : 0), 0);

      // Eat, and keep warm.
      s.food -= adults.length * RULES.eatAdult + kids * RULES.eatChild;
      if (season === 3) s.wood = Math.max(0, s.wood - s.pop * RULES.fuel);
      if (s.food < 0) {
        s.food = 0;
        if (!s.famine) {
          s.famine = true;
          // Once a year at most in the chronicle.
          if (!(world.day - (s.famineNoted ?? -1e9) < DAYS_PER_YEAR)) {
            s.famineNoted = world.day;
            world.record('famine', `Famine came to ${s.name}.`);
            sim?.emit('chronicle');
          }
        }
        const starved = people.filter(() => rand() < RULES.starve);
        if (starved.length) killWhere(world, sim, (c) => starved.includes(c), 'starved');
      } else if (s.famine && s.food > s.pop * 20) s.famine = false;

      // Old leaders die; someone takes their place.
      const leader = people.find((c) => c.id === s.leader);
      if (!leader && adults.length) {
        const next = adults.reduce((a, c) => (c.age > a.age ? c : a), adults[0]);
        if (s.leader && rankOf(s) >= 2) {
          world.record('leader', `${next.name} became ${stage.title.toLowerCase()} of ${s.name}.`);
          sim?.emit('chronicle');
        }
        s.leader = next.id;
      }

      // Stores only hold so much: food spoils, timber rots, stone is left where it lies.
      // A flock in a pen gives a little every day.
      s.food += count('pen') * 1.6;
      s.food = Math.min(s.food, Math.max(600, s.pop * 160) + count('storehouse') * 500);
      s.wood = Math.min(s.wood, 80 + s.pop * 6 + count('storehouse') * 40);
      s.stone = Math.min(s.stone, stage.stoneCap ? stage.stoneCap + s.pop * 4 : 0);
      s.faith = s.buildings.reduce((n, b) => n + (b.built >= 1 && isTended(world, b) ? BUILDINGS[b.type].faith ?? 0 : 0), 0);

      const homes = housing(s);
      const foodDays = s.food / Math.max(1, s.pop);
      // Children, when there is food and room.
      const births = RULES.birth * (count('well') ? 1.15 : 1);
      if (foodDays > RULES.birthFood * (1 + Math.max(0, rankOf(s)) * 0.6) && s.pop < homes && kids < adults.length * 1.2 && rand() < adults.length * births) {
        const mother = adults[Math.floor(rand() * adults.length)];
        const child = spawnCreature(world, 'human', mother.x + (rand() - 0.5) * 0.4, mother.z + (rand() - 0.5) * 0.4, rand);
        if (child) {
          child.age = 0;
          child.home = s.id;
          sim?.emit('birth', { creature: child });
          s.pop++;
        }
      }

      const grow = growthNeeds(s);
      if (grow && !grow.missing.length) this.rise(world, sim, s, grow.tier);

      this.plan(world, sim, s, homes, rand);
      if (stage.fieldsPer) this.tendFields(world, sim, s, rand);
      this.hazards(world, sim, s, rand);
      if (world.day % 30 === 0) this.trade(world, sim, s);
      if (s.pop > stage.split && rand() < 0.01) this.split(world, sim, s, adults, rand);
      // Hunger drives families away to try their luck elsewhere; faith keeps some at home.
      else if (s.famine && adults.length >= 6 && rand() < 0.02 / (1 + s.faith * 0.5)) this.split(world, sim, s, adults, rand, true);

      if (world.day % 20 === 0) this.clearLand(world, sim, s);

      // Forget foraging spots that have grown back.
      if (world.day % 30 === 0) s.picked = s.picked.filter((e) => world.day - e[1] < 80);

      // Give idle people something to do.
      for (const c of people) {
        if (!c.task && c.pause <= 0) this.assign(world, s, c, rand);
      }
    }
  }

  /** A settlement rises a stage. */
  rise(world, sim, s, tier) {
    const was = TIERS[s.tier].name.toLowerCase();
    s.tier = tier;
    const now = TIERS[tier];
    const line = {
      hamlet: `The camp at ${s.name} settled down as a hamlet of roundhouses.`,
      village: `The hamlet of ${s.name} grew into a village.`,
      town: `${s.name} grew from a village into a market town.`,
      city: `${s.name} became a city, the greatest place in the land.`,
    }[tier] ?? `The ${was} at ${s.name} grew into a ${now.name.toLowerCase()}.`;
    world.record('growth', line);
    if (rankOf(s) === 2) for (const b of s.buildings) if (b.built >= 1 && b.type !== 'campfire') this.layRoad(world, sim, s, b);
    sim?.emit('chronicle');
    sim?.emit('settlement', s);
  }

  /** A market evens out stores with neighbours: food to the hungry, timber and stone to builders. */
  trade(world, sim, s) {
    const market = s.buildings.find((b) => b.type === 'market' && b.built >= 1);
    if (!market || !isTended(world, market)) return;
    const near = world.settlements.filter((o) => o !== s && o.settled && o.tier !== Tier.RUIN && dist2(o, s.x, s.z) < 90 * 90);
    if (!near.length) return;
    let traded = 0;
    for (const o of near) {
      for (const k of ['food', 'wood', 'stone']) {
        const mine = s[k] / Math.max(1, s.pop);
        const theirs = o[k] / Math.max(1, o.pop);
        if (mine > theirs * 1.5 && s[k] > 40) {
          const give = Math.min(s[k] * 0.12, (mine - theirs) * Math.min(s.pop, o.pop) * 0.25);
          s[k] -= give;
          o[k] += give;
          traded += give;
        } else if (theirs > mine * 1.5 && o[k] > 40) {
          const take = Math.min(o[k] * 0.12, (theirs - mine) * Math.min(s.pop, o.pop) * 0.25);
          o[k] -= take;
          s[k] += take;
          traded += take;
        }
      }
    }
    s.traded = Math.round(traded);
  }

  /** Lone wanderers find each other, or a settlement to join. */
  gather(world, sim) {
    const homeless = world.creatures.filter((c) => c.species === 'human' && (c.home === undefined || c.home === null));
    if (!homeless.length) return;
    const used = new Set();
    const r2 = RULES.meetRadius ** 2;
    for (const c of homeless) {
      if (used.has(c)) continue;
      // A settlement nearby takes them in.
      const near = world.settlements.find((s) => s.tier !== Tier.RUIN && dist2(s, c.x, c.z) < (s.radius + 6) ** 2);
      if (near) {
        c.home = near.id;
        c.task = null;
        used.add(c);
        continue;
      }
      const group = homeless.filter((o) => !used.has(o) && dist2(o, c.x, c.z) < r2);
      if (group.length < 2) continue;
      const cx = group.reduce((a, o) => a + o.x, 0) / group.length;
      const cz = group.reduce((a, o) => a + o.z, 0) / group.length;
      const site = findHome(world, cx, cz, 6, this.rand);
      if (!site) continue;
      for (const o of group) used.add(o);
      const s = foundSettlement(world, sim, site.x, site.z, group, this.rand);
      settle(world, sim, s, group);
      sim?.emit('settlement', s);
    }
  }

  /** Decide what to build next. */
  plan(world, sim, s, homes, rand) {
    const building = s.buildings.filter((b) => b.built < 1).length;
    if (building >= 1 + Math.floor(s.pop / 25)) return;
    const type = this.choose(s, homes, rand, world.day);
    if (!type) {
      s.wants = null;
      return;
    }
    const site = findSite(world, s, type, rand);
    if (!site) {
      s.wants = null;
      s.blocked = { type, day: world.day };
      return;
    }
    const cost = costOf(site);
    if (s.wood < cost.wood || s.stone < cost.stone) {
      s.wants = type;
      s.wantsCost = cost;
      return;
    }
    s.wood -= cost.wood;
    s.stone -= cost.stone;
    s.wants = null;
    s.wantsCost = null;
    s.buildings.push(site);
    claimGround(world, site, sim);
    sim?.emit('settlement', s);
  }

  /** The next thing a settlement wants: a home if crowded, else what its stage calls for, else better homes. */
  choose(s, homes, rand, day) {
    const rank = rankOf(s);
    const pop = s.pop;
    const have = (t) => s.buildings.reduce((n, b) => n + (b.type === t ? 1 : 0), 0);
    const homeTypes = HOMES[Math.max(0, rank)];
    const pick = () => homeTypes[Math.floor(rand() * homeTypes.length)];
    if (pop + 1 >= homes) return pick();
    // A site that would not fit is not tried again for a while.
    const blocked = (t) => s.blocked?.type === t && day - s.blocked.day < 90;
    for (const [t, min, max, n, atPop] of WISHES) {
      if (rank < min || rank > max || pop < atPop || blocked(t)) continue;
      if (t === 'palisade' && have('walls')) continue;
      if (have(t) < n(pop)) return t;
    }
    // Better homes, a few at a time, when stores allow.
    const below = UPGRADE_BELOW[Math.max(0, rank)];
    const old = s.buildings.some((b) => b.built >= 1 && BUILDINGS[b.type].grade !== undefined && BUILDINGS[b.type].grade < below);
    if (old && s.wood > 50) return pick();
    return null;
  }

  /** Trees are cleared from the heart of a settlement, for timber and room. */
  clearLand(world, sim, s) {
    const r = rankOf(s) >= 2 ? 3 + Math.sqrt(s.pop) * 1.1 : 2.6;
    const W = world.width;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    for (let z = Math.floor(s.z - r); z <= Math.ceil(s.z + r); z++) {
      for (let x = Math.floor(s.x - r); x <= Math.ceil(s.x + r); x++) {
        if (!world.inBounds(x, z) || (x - s.x) ** 2 + (z - s.z) ** 2 > r * r) continue;
        const i = z * W + x;
        if (world.flora[i] <= 40 || world.biome[i] === Biome.WATER) continue;
        s.wood += (world.flora[i] - 40) / 30;
        world.flora[i] = 40;
        world.maturity[i] = Math.min(world.maturity[i], 120);
        world.regrow.delete(i);
        x0 = Math.min(x0, x);
        z0 = Math.min(z0, z);
        x1 = Math.max(x1, x);
        z1 = Math.max(z1, z);
      }
    }
    if (x1 >= x0) sim?.changed(x0, z0, x1 + 1, z1 + 1);
  }

  /** Villages clear fields nearby, more as they grow. */
  tendFields(world, sim, s, rand) {
    const want = Math.ceil(s.pop / 6);
    if (s.fields.length >= want || world.day % 5) return;
    const W = world.width;
    for (let k = 0; k < 30; k++) {
      const a = rand() * Math.PI * 2;
      const r = s.radius * 0.55 + rand() * 6;
      const fx = Math.round(s.x + Math.cos(a) * r) - 1;
      const fz = Math.round(s.z + Math.sin(a) * r) - 1;
      let ok = true;
      for (let dz = -1; dz <= 3 && ok; dz++) {
        for (let dx = -1; dx <= 3 && ok; dx++) {
          const x = fx + dx;
          const z = fz + dz;
          if (!world.inBounds(x, z)) {
            ok = false;
            break;
          }
          const i = z * W + x;
          const inside = dx >= 0 && dx <= 2 && dz >= 0 && dz <= 2;
          if (world.surface[i] & (Surface.BUILT | Surface.FIELD | Surface.LAVA)) ok = false;
          else if (inside) {
            const b = world.biome[i];
            if (!(b === Biome.GRASSLAND || b === Biome.FOREST || b === Biome.HILLS || b === Biome.SWAMP)) ok = false;
            else if (world.height[i] < 0.3 || Math.abs(world.height[i] - world.height[(fz + 1) * W + fx + 1]) > 0.5) ok = false;
          }
        }
      }
      if (!ok || overlaps(world, fx + 1.5, fz + 1.5, 1.6)) continue;
      for (let dz = 0; dz < 3; dz++) {
        for (let dx = 0; dx < 3; dx++) {
          const i = (fz + dz) * W + fx + dx;
          world.surface[i] |= Surface.FIELD;
          world.flora[i] = 0;
          world.snags[i] = 0;
          world.regrow.delete(i);
        }
      }
      s.fields.push({ x: fx, z: fz });
      sim?.changed(fx, fz, fx + 3, fz + 3);
      sim?.emit('settlement', s);
      return;
    }
  }

  /** Fire, flood and lava take buildings and fields. */
  hazards(world, sim, s, rand) {
    let lost = 0;
    const well = s.buildings.some((b) => b.type === 'well' && b.built >= 1);
    for (const b of [...s.buildings]) {
      if (BUILDINGS[b.type].ring) continue;
      const i = cellOf(world, b.x, b.z);
      const drowned = world.height[i] <= 0;
      const molten = world.surface[i] & Surface.LAVA;
      let burnt = false;
      if (world.fires.has(i) && b.type !== 'campfire') {
        b.burning = (b.burning ?? 0) + 1;
        if (b.burning > (FLIMSY.has(b.type) ? 1 : 6) + (well ? 3 : 0) && rand() < 0.35) burnt = true;
      } else if (b.burning) b.burning = Math.max(0, b.burning - 1);
      if (drowned || molten || burnt) {
        this.removeBuilding(world, sim, s, b);
        if (b.type !== 'campfire') lost++;
        if (burnt) world.scorch[i] = Math.max(world.scorch[i], 230);
      }
    }
    if (lost) {
      s.lostRecently = (s.lostRecently ?? 0) + lost;
      if (s.lostRecently >= 2 && !s.lossNoted) {
        s.lossNoted = true;
        world.record('disaster', `Homes were lost at ${s.name}.`);
        sim?.emit('chronicle');
      }
    } else if (world.day % 60 === 0) {
      s.lostRecently = 0;
      s.lossNoted = false;
    }
    // The hearth is rebuilt if lost and the ground allows.
    if (!s.buildings.some((b) => b.type === 'campfire') && siteOk(world, s.x, s.z, 0.6)) {
      const fire = { type: 'campfire', x: s.x, z: s.z, rot: 0, built: 1 };
      s.buildings.push(fire);
      claimGround(world, fire, sim);
      sim?.emit('settlement', s);
    }
    const W = world.width;
    s.fields = s.fields.filter((f) => {
      const i = (f.z + 1) * W + f.x + 1;
      if (world.height[i] > 0 && !(world.surface[i] & Surface.LAVA)) return true;
      this.clearField(world, sim, f);
      return false;
    });
  }

  clearField(world, sim, f) {
    const W = world.width;
    for (let dz = 0; dz < 3; dz++) {
      for (let dx = 0; dx < 3; dx++) {
        const x = f.x + dx;
        const z = f.z + dz;
        if (!world.inBounds(x, z)) continue;
        const i = z * W + x;
        world.surface[i] &= ~Surface.FIELD;
        const nat = naturalFlora(world, i, world.biome[i]);
        if (nat > world.flora[i]) {
          world.maturity[i] = 0;
          world.regrow.set(i, nat);
        }
      }
    }
    sim?.changed(f.x, f.z, f.x + 3, f.z + 3);
  }

  /** A crowded settlement sends a band off to start again elsewhere. */
  split(world, sim, s, adults, rand, hungry = false) {
    if (adults.length < (hungry ? 6 : 10)) return;
    const a = rand() * Math.PI * 2;
    const d = 22 + rand() * 18;
    const site = findHome(world, s.x + Math.cos(a) * d, s.z + Math.sin(a) * d, 12, rand);
    if (!site) return;
    const n = Math.min(adults.length - (hungry ? 3 : 4), 4 + Math.floor(rand() * 4));
    const band = adults.filter((c) => c.id !== s.leader).sort(() => rand() - 0.5).slice(0, n);
    // Families go together: children in the same share as at home.
    const kids = world.creatures.filter((c) => c.home === s.id && !isAdult(c));
    const share = Math.round((kids.length / Math.max(1, adults.length)) * band.length);
    band.push(...kids.sort(() => rand() - 0.5).slice(0, share));
    const food = Math.min(s.food * (hungry ? 0.15 : 0.35), band.length * (hungry ? 25 : 90));
    s.food -= food;
    const wood = Math.min(s.wood * 0.3, 12);
    s.wood -= wood;
    const child = foundSettlement(world, sim, site.x, site.z, band, rand, { from: s.name, food, wood });
    for (const c of band) this.send(world, c, 'move', site.x + (rand() - 0.5) * 2, site.z + (rand() - 0.5) * 2);
    s.pop -= band.length;
    child.pop = band.length;
  }

  abandon(world, sim, s) {
    const was = TIERS[s.tier] ?? TIERS.camp;
    s.was = s.tier;
    s.tier = Tier.RUIN;
    s.ruined = world.day;
    // Unfinished work and tents vanish; houses stand empty.
    for (const b of [...s.buildings]) if (b.built < 1 || ['tent', 'campfire', 'rack', 'pen'].includes(b.type)) this.removeBuilding(world, sim, s, b);
    this.clearRoads(world, sim, s);
    for (const f of s.fields) this.clearField(world, sim, f);
    s.fields = [];
    // The cleared land goes back to the wild.
    const r = s.radius;
    const W = world.width;
    for (let z = Math.floor(s.z - r); z <= Math.ceil(s.z + r); z++) {
      for (let x = Math.floor(s.x - r); x <= Math.ceil(s.x + r); x++) {
        if (!world.inBounds(x, z)) continue;
        const i = z * W + x;
        if (world.surface[i] & (Surface.BUILT | Surface.FIELD)) continue;
        const nat = naturalFlora(world, i, world.biome[i]);
        if (nat > world.flora[i] + 10) world.regrow.set(i, nat);
      }
    }
    world.record('ruin', was.rank >= 1 ? `The ${was.name.toLowerCase()} of ${s.name} was abandoned, its houses left empty.` : `The camp at ${s.name} was abandoned.`);
    sim?.emit('chronicle');
    sim?.emit('settlement', s);
    if (!s.buildings.length) world.settlements.splice(world.settlements.indexOf(s), 1);
  }

  crumble(world, sim, s) {
    if (world.day - s.ruined < RULES.ruinYears * DAYS_PER_YEAR) return;
    for (const b of [...s.buildings]) this.removeBuilding(world, sim, s, b);
    world.settlements.splice(world.settlements.indexOf(s), 1);
    sim?.emit('settlement', s);
  }

  /** Send someone walking somewhere. */
  send(world, c, kind, x, z, extra = {}) {
    c.task = { kind, phase: 'go', x, z, days: 0, ...extra };
    c.tx = x;
    c.tz = z;
    c.state = 'work';
    c.pause = 0;
    c.act = null;
  }

  /** Choose today's job for one person. */
  assign(world, s, c, rand) {
    const range = (TIERS[s.tier] ?? TIERS.camp).range;
    if (!isAdult(c)) {
      const a = rand() * Math.PI * 2;
      const r = 0.8 + rand() * 2.5;
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      if (walkable(world, x, z)) this.send(world, c, 'play', x, z);
      else c.pause = 1;
      return;
    }
    const foodDays = s.food / Math.max(1, s.pop);
    const open = [];
    s.buildings.forEach((b, k) => b.built < 1 && open.push(k));
    const site = open.length ? open[Math.floor(rand() * open.length)] : -1;
    const def = s.wants ? BUILDINGS[s.wants] : null;
    // Workshops that nobody has worked in lately.
    const idle = s.buildings.filter((b) => b.built >= 1 && BUILDINGS[b.type].staff && !(world.day - (b.tended ?? -1e9) < RULES.tended * 0.6));
    // Stores are filled ahead of winter; when they run low, everyone helps.
    const season = Math.floor(describeDate(world.day).dayOfYear / (DAYS_PER_YEAR / 4));
    const want = season === 2 ? 1.6 : season === 3 ? 1.3 : 1;
    const hungry = s.famine || foodDays < 30;
    const weights = {
      food: (foodDays < 60 * want ? 8 : foodDays < 120 * want ? 4 : foodDays < 200 * want ? 1.5 : 0.15) * (s.pop / Math.max(1, s.pop - kidsOf(world, s)) > 1.8 ? 1.5 : 1),
      wood: s.wood < (s.wantsCost?.wood ?? def?.wood ?? 0) + 8 ? 2.2 : s.wood < 15 + s.pop ? 0.5 : 0.04,
      stone: hungry ? 0 : rankOf(s) >= 1 ? (s.stone < (s.wantsCost?.stone ?? def?.stone ?? 0) + 5 ? 1.4 : s.stone < 30 ? 0.3 : 0.03) : 0,
      build: site < 0 ? 0 : hungry ? 0.2 : 3 + Math.min(2, open.length - 1),
      tend: hungry ? 0 : Math.min(2.5, idle.length * 1.2),
      rest: c.age > RULES.elderAge ? 2.5 : 0.5,
    };
    let sum = 0;
    for (const k in weights) sum += weights[k];
    let r = rand() * sum;
    let job = 'rest';
    for (const k in weights) {
      r -= weights[k];
      if (r <= 0) {
        job = k;
        break;
      }
    }
    if (job === 'build') {
      const b = s.buildings[site];
      const a = rand() * Math.PI * 2;
      if (BUILDINGS[b.type].ring) {
        // Walls go up all the way round: work at some point along them.
        const fx = b.x + Math.cos(a) * b.ring;
        const fz = b.z + Math.sin(a) * b.ring;
        const x = b.x + Math.cos(a) * (b.ring - 0.7);
        const z = b.z + Math.sin(a) * (b.ring - 0.7);
        if (walkable(world, x, z)) return this.send(world, c, 'build', x, z, { b: site, fx, fz });
      } else {
        const rr = BUILDINGS[b.type].radius + 0.25;
        const x = b.x + Math.cos(a) * rr;
        const z = b.z + Math.sin(a) * rr;
        if (walkable(world, x, z)) return this.send(world, c, 'build', x, z, { b: site, fx: b.x, fz: b.z });
      }
      job = 'wood';
    }
    if (job === 'tend' && idle.length) {
      const b = idle.reduce((p, q) => ((p.tended ?? -1e9) <= (q.tended ?? -1e9) ? p : q));
      const r = BUILDINGS[b.type].radius + 0.3;
      const x = b.x + Math.sin(b.rot) * r + (rand() - 0.5) * 0.4;
      const z = b.z + Math.cos(b.rot) * r + (rand() - 0.5) * 0.4;
      if (walkable(world, x, z)) return this.send(world, c, 'tend', x, z, { what: b.type, fx: b.x, fz: b.z });
      b.tended = world.day;
    }
    if (job === 'food' && this.findFood(world, s, c, range, rand)) return;
    if (job === 'wood' && this.findWork(world, s, c, 'wood', range, rand)) return;
    if (job === 'stone' && this.findWork(world, s, c, 'stone', range + 10, rand)) return;
    // Rest about the hearth.
    const a = rand() * Math.PI * 2;
    const rr = 0.9 + rand() * (1.5 + Math.sqrt(s.pop) * 0.5);
    const x = s.x + Math.cos(a) * rr;
    const z = s.z + Math.sin(a) * rr;
    if (walkable(world, x, z)) this.send(world, c, 'idle', x, z);
    else c.pause = 1;
  }

  findFood(world, s, c, range, rand) {
    // Fields first, then game, then the wild.
    if (s.fields.length && rand() < 0.75) {
      const f = s.fields[Math.floor(rand() * s.fields.length)];
      const x = f.x + 0.2 + rand() * 2.6;
      const z = f.z + 0.2 + rand() * 2.6;
      if (walkable(world, x, z)) {
        this.send(world, c, 'farm', x, z, { fx: x + 0.3, fz: z });
        return true;
      }
    }
    if (rand() < 0.35) {
      let prey = null;
      let bd = (range + 3) ** 2;
      for (const o of world.creatures) {
        if (o.species !== 'deer' && o.species !== 'sheep') continue;
        const d = dist2(o, s.x, s.z);
        if (d < bd && !world.creatures.some((h) => h.task?.prey === o.id)) {
          bd = d;
          prey = o;
        }
      }
      if (prey) {
        this.send(world, c, 'hunt', prey.x, prey.z, { prey: prey.id });
        c.state = 'chase';
        c.prey = prey.id;
        return true;
      }
    }
    return this.findWork(world, s, c, 'forage', range, rand);
  }

  /** Look about for good ground to work: forage (or fish), wood or stone. */
  findWork(world, s, c, kind, range, rand) {
    const W = world.width;
    let best = null;
    let bestScore = 0;
    for (let k = 0; k < 22; k++) {
      const a = rand() * Math.PI * 2;
      const r = 2 + Math.sqrt(rand()) * range;
      const x = Math.round(s.x + Math.cos(a) * r);
      const z = Math.round(s.z + Math.sin(a) * r);
      if (!world.inBounds(x, z)) continue;
      const i = z * W + x;
      if (world.surface[i] & (Surface.BUILT | Surface.FIELD | Surface.LAVA) || world.fires.has(i)) continue;
      const b = world.biome[i];
      let score = 0;
      let job = kind;
      if (kind === 'forage') {
        if (b === Biome.WATER) {
          if (world.height[i] > -6) {
            score = 0.95;
            job = 'fish';
          }
        } else if (b === Biome.GRASSLAND || b === Biome.FOREST || b === Biome.SWAMP || b === Biome.HILLS) {
          score = 0.35 + (world.flora[i] / 255) * 0.8;
          if (b === Biome.HILLS) score *= 0.7;
        } else if (b === Biome.TUNDRA || b === Biome.BEACH) score = 0.35;
        score *= this.freshness(world, s, i);
      } else if (kind === 'wood') {
        if (world.flora[i] >= 90 && world.maturity[i] > 100 && b !== Biome.WATER) score = (world.flora[i] / 255) * (world.maturity[i] / 255);
      } else if (kind === 'stone') {
        if (b === Biome.MOUNTAIN || b === Biome.BADLANDS || b === Biome.VOLCANO) score = 1;
        else if (b === Biome.HILLS) score = 0.7;
        else if (b === Biome.BEACH || b === Biome.DESERT || b === Biome.TUNDRA) score = 0.35;
        // Loose fieldstone can be picked up almost anywhere, slowly.
        else if (b !== Biome.WATER) score = 0.16;
      }
      // Near work beats far work; woodcutters clear the land around home first.
      score /= 1 + r * (kind === 'wood' ? 0.14 : 0.04);
      if (score > bestScore) {
        // Stand on dry ground beside the work.
        const spot = this.standBy(world, x, z, s);
        if (!spot) continue;
        bestScore = score;
        best = { job, x: spot.x, z: spot.z, fx: x, fz: z, quality: score * 1.1 };
      }
    }
    if (!best || bestScore < 0.12) return false;
    this.send(world, c, best.job, best.x, best.z, { fx: best.fx, fz: best.fz, quality: Math.min(1.25, best.quality) });
    return true;
  }

  standBy(world, x, z, s) {
    if (walkable(world, x, z) && world.height[cellOf(world, x, z)] < 30) return { x: x + (this.rand() - 0.5) * 0.5, z: z + (this.rand() - 0.5) * 0.5 };
    // Water or a cliff: step back toward home until the ground holds.
    const dx = s.x - x;
    const dz = s.z - z;
    const d = Math.hypot(dx, dz) || 1;
    for (let k = 1; k <= 4; k++) {
      const px = x + (dx / d) * k * 0.7;
      const pz = z + (dz / d) * k * 0.7;
      if (walkable(world, px, pz)) return { x: px, z: pz };
    }
    return null;
  }
}
