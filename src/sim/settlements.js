// Peoples and their homes, from a campfire to a kingdom. Wanderers who meet
// make camp together; a camp's people forage, fish, hunt, cut wood and quarry
// stone, carry it home and build. As they grow, and once they have built what
// each stage needs, a settlement rises through six stages:
//
//   Tribal age         camp     hide tents around a hearth, a drying rack
//                      hamlet   thatched roundhouses round a green, a granary, pens,
//                               standing stones, a woodcutters' camp, a fishing hut
//   Early kingdom age  village  streets; cottages, farmsteads with barns and fields,
//                               a chief's hall, a well, a smithy, a bakery, a tavern,
//                               a quarry, a palisade
//                      town     cobbled streets, stone houses, a market, windmills,
//                               a chapel and churchyard, stables
//   Medieval age       city     stone walls and towers, a keep, a great temple,
//                               a guildhall, a fountain in the square
//                      kingdom  a city that rules the settlements around it, with
//                               a castle that grows with the realm
//
// From the village on, a settlement is planned (townplan.js): streets, plots
// along them, and each kind of building where it makes sense. Workshops only
// help while someone works in them. Crowded settlements send a band off to
// found a new home; hungry ones starve; empty ones fall to ruin.
//
// All state is plain data: world.settlements, and a few fields on each person
// (home, task, act, carry), so saving needs nothing extra.
import { Biome } from './biomes.js';
import { Surface } from './world.js';
import { RACES, raceOf, placeNameFor, opinion, shiftOpinion, relaxOpinions, rollTraits, describeTraits } from './races.js';
import { DAYS_PER_YEAR, describeDate } from './simulation.js';
import { spawnCreature, walkable, killWhere, personName, capOf } from './life.js';
import { naturalFlora } from './terraform.js';
import { realmName, rulerTitle, chooseHeir, regnalName, crownOf, isWoman, BANNERS, bannerOf } from './realms.js';
import { WarSystem, atWar, activeWars } from './war.js';
import { STREET_HALF, levelGround, traceStreet, paveStreet, plotsAlong, wallLine, gatesOn, distToWall, inTerritory, buildable, findRoad, cellsToPoints, routeThrough, nearestOnStreets, slopeAt, clearLine, rebuildWallMask, crossesWall, gateRoute } from './townplan.js';

export const Tier = Object.freeze({ CAMP: 'camp', HAMLET: 'hamlet', VILLAGE: 'village', TOWN: 'town', CITY: 'city', KINGDOM: 'kingdom', RUIN: 'ruin' });

/**
 * The stages, in order. range: how far people go to work. radius: [base, per
 * square root of people]. fieldsPer: people per field (0: none). split: crowded
 * at this many. stoneCap: stone kept. title: what the leader is called.
 * needs: to rise to this stage from the one before.
 */
export const TIERS = {
  camp: { name: 'Camp', era: 'Tribal age', rank: 0, range: 11, radius: [5, 1.4], fieldsPer: 0, split: 18, stoneCap: 0, title: 'Elder' },
  hamlet: {
    name: 'Hamlet', era: 'Tribal age', rank: 1, range: 14, radius: [6, 1.6], fieldsPer: 9, split: 32, stoneCap: 40, title: 'Elder',
    needs: { pop: 8, food: 25, wood: 20 },
  },
  village: {
    name: 'Village', era: 'Early kingdom age', rank: 2, range: 17, radius: [7, 1.9], fieldsPer: 6, split: 64, stoneCap: 120, title: 'Chief',
    needs: { pop: 18, food: 30, wood: 40, built: ['storehouse', 'stones'] },
  },
  town: {
    name: 'Town', era: 'Early kingdom age', rank: 3, range: 22, radius: [8, 2.1], fieldsPer: 5, split: 360, stoneCap: 300, title: 'Lord',
    needs: { pop: 40, food: 30, stone: 60, built: ['hall', 'well', 'smithy'] },
  },
  city: {
    name: 'City', era: 'Medieval age', rank: 4, range: 28, radius: [9, 2.3], fieldsPer: 5, split: 1100, stoneCap: 700, title: 'Lord',
    needs: { pop: 90, food: 30, stone: 150, built: ['market', 'mill', 'chapel', 'palisade'] },
  },
  kingdom: {
    name: 'Kingdom', era: 'Medieval age', rank: 5, range: 34, radius: [10, 2.4], fieldsPer: 5, split: 2400, stoneCap: 1500, title: 'King',
    needs: { pop: 110, realm: 300, food: 30, stone: 300, built: ['keep', 'walls', 'temple'], vassals: 3 },
  },
};
export const TIER_ORDER = ['camp', 'hamlet', 'village', 'town', 'city', 'kingdom'];

/** A settlement's stage as a number: 0 camp … 5 kingdom, -1 ruin. */
export function rankOf(s) {
  return TIERS[s.tier]?.rank ?? -1;
}

/** Tuning. Food is counted in person-days. */
export const RULES = {
  /** Homeless people within this many cells of each other make camp. */
  meetRadius: 9,
  /** No new camp this close to another settlement: join it instead. */
  spacing: 46,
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
  /** Days of empty stores that people get through on short rations. */
  hungerDays: 30,
  /** Added chance per person per day of starving, for each day of hunger beyond that. */
  starve: 1 / 3000,
  /** Chance per person per day of dying of sickness or a mishap. */
  sickness: 1 / (DAYS_PER_YEAR * 600),
  /** Old names for the first two thresholds, kept for tools and tests. */
  villagePop: 8,
  hallPop: 22,
  /** A workshop helps for this many days after someone last worked in it. */
  tended: 16,
  /** Ruins crumble away after this long. */
  ruinYears: 14,
  /** Cells of dry land for each person the world can carry. */
  landPerPerson: 180,
  /** A city or kingdom rules settlements this many cells away. */
  realmReach: 380,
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
  pen: { name: 'Sheep pen', homes: 0, wood: 10, stone: 0, work: 10, radius: 1.25, from: 'hamlet', zone: 'edge', about: 'A small flock: milk, wool and mutton every day.' },
  stones: { name: 'Standing stones', homes: 0, wood: 0, stone: 14, work: 24, radius: 1.15, from: 'hamlet', faith: 1, zone: 'edge', about: 'A holy place. Faith holds people together in hard times.' },
  cottage: { name: 'Cottage', homes: 5, wood: 28, stone: 0, work: 30, radius: 1.12, grade: 2, from: 'village' },
  longhouse: { name: 'Longhouse', homes: 8, wood: 44, stone: 0, work: 46, radius: 1.42, grade: 2, from: 'village' },
  hall: { name: "Chief's hall", homes: 6, wood: 60, stone: 30, work: 90, radius: 1.95, from: 'village', zone: 'civic', about: 'The seat of the chief.' },
  well: { name: 'Well', homes: 0, wood: 4, stone: 14, work: 14, radius: 0.48, from: 'village', zone: 'square', about: 'Clean water: more children, and fires are put out sooner.' },
  smithy: { name: 'Smithy', homes: 0, wood: 24, stone: 20, work: 36, radius: 1.05, from: 'village', staff: true, zone: 'craft', about: 'Iron tools: all work brings in more, while the smith is at the forge.' },
  palisade: { name: 'Palisade', homes: 0, wood: 0, stone: 0, work: 0, radius: 0, ring: true, from: 'village', about: 'A wall of sharpened logs around the settlement.' },
  farmhouse: { name: 'Farmstead', homes: 5, wood: 26, stone: 0, work: 28, radius: 1.12, grade: 2, keep: true, from: 'village', zone: 'farm', about: 'A farming family, who work the fields around their house.' },
  barn: { name: 'Barn', homes: 0, wood: 30, stone: 0, work: 26, radius: 1.3, from: 'village', zone: 'farm', about: 'Hay and grain for the winter: more food is kept.' },
  bakery: { name: 'Bakery', homes: 0, wood: 18, stone: 16, work: 30, radius: 0.95, from: 'village', staff: true, zone: 'craft', about: 'Bread from the harvest: the fields feed more, while the baker works.' },
  tavern: { name: 'Tavern', homes: 3, wood: 36, stone: 8, work: 40, radius: 1.3, from: 'village', staff: true, zone: 'civic', about: 'Ale and company: people are happier, and more children are born.' },
  lumbercamp: { name: "Woodcutters' camp", homes: 0, wood: 12, stone: 0, work: 14, radius: 0.95, from: 'hamlet', zone: 'wood', about: 'A store and saw pit at the forest edge: woodcutters bring back more timber.' },
  fishery: { name: 'Fishing hut', homes: 0, wood: 12, stone: 0, work: 14, radius: 0.9, from: 'hamlet', zone: 'shore', about: 'Boats and nets on the shore: fishing brings in more.' },
  quarry: { name: 'Quarry', homes: 0, wood: 16, stone: 0, work: 24, radius: 1.25, from: 'village', zone: 'stone', about: 'A cut rock face and a crane: masons bring back more stone.' },
  stonecot: { name: 'Stone cottage', homes: 5, wood: 16, stone: 22, work: 38, radius: 1.12, grade: 3, from: 'town' },
  townhouse: { name: 'Town house', homes: 9, wood: 34, stone: 30, work: 60, radius: 1.42, grade: 4, from: 'town' },
  tallhouse: { name: 'Timber town house', homes: 8, wood: 46, stone: 8, work: 56, radius: 1.2, grade: 4, from: 'town' },
  mill: { name: 'Windmill', homes: 0, wood: 34, stone: 20, work: 48, radius: 0.95, from: 'town', staff: true, zone: 'mill', about: 'Grinds grain: fields feed more, while the miller is at work.' },
  market: { name: 'Market', homes: 0, wood: 30, stone: 10, work: 30, radius: 1.75, from: 'town', staff: true, zone: 'square', about: 'Traders swap food, timber and stone with neighbouring settlements.' },
  chapel: { name: 'Chapel', homes: 0, wood: 20, stone: 50, work: 70, radius: 1.8, from: 'town', staff: true, faith: 2, zone: 'civic', about: 'A house of prayer.' },
  graveyard: { name: 'Churchyard', homes: 0, wood: 2, stone: 12, work: 12, radius: 1.4, from: 'town', faith: 1, zone: 'church', about: 'Where the dead are laid to rest, beside the chapel.' },
  stable: { name: 'Stables', homes: 0, wood: 30, stone: 6, work: 30, radius: 1.3, from: 'town', zone: 'edge', about: 'Horses and carts: the market trades with places further away.' },
  walls: { name: 'Stone walls', homes: 0, wood: 0, stone: 0, work: 0, radius: 0, ring: true, from: 'city', about: 'Stone walls with towers and a gatehouse.' },
  keep: { name: 'Keep', homes: 10, wood: 40, stone: 200, work: 220, radius: 3.2, from: 'city', zone: 'civic', about: 'The stronghold of the lord.' },
  temple: { name: 'Great temple', homes: 0, wood: 50, stone: 160, work: 200, radius: 3.0, from: 'city', staff: true, faith: 4, zone: 'civic', about: 'A great house of worship, seen for miles.' },
  guildhall: { name: 'Guildhall', homes: 4, wood: 40, stone: 60, work: 100, radius: 1.9, from: 'city', staff: true, zone: 'civic', about: 'Craft guilds: workshops turn out more.' },
  fountain: { name: 'Fountain', homes: 0, wood: 0, stone: 24, work: 24, radius: 0.85, from: 'city', zone: 'square', about: 'Clean water in the square: more children, and fires are put out sooner.' },
  castle: { name: 'Castle', homes: 16, wood: 80, stone: 400, work: 420, radius: 3.5, from: 'kingdom', zone: 'castle', about: "The king's castle. It is made greater as the kingdom grows." },
};

/** Food a trip brings home, by kind of work (before the season and the land). */
const YIELD = { deer: 230, sheep: 170 };
/**
 * What a day away at work brings home, walking there and back included, so
 * a farther field costs time and not food. In person-days of food, or loads.
 */
const PER_DAY = { forage: 4.4, fish: 5.2, farm: 7.9, wood: 3.8, stone: 2.5 };
/**
 * Days spent at a thing once there. A walk to the fields takes days, so people stay
 * on a while: a stint in the fields, an evening on the tavern bench, a good rest at home.
 */
const WORK_DAYS = { forage: 28, fish: 32, farm: 38, wood: 28, stone: 32, build: 28, idle: 22, play: 22, tend: 38, home: 26, visit: 26, herd: 24 };

/**
 * Benches about the places people gather: logs round the fire, benches by the well,
 * the fountain and the tavern door. Each seats two. [x, z, facing] for the middle of each,
 * where the facing is the way its sitters look.
 */
export function benchesOf(b) {
  const out = [];
  const ring = (n, r, face, a0 = 0.4) => {
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * Math.PI * 2;
      const x = b.x + Math.sin(a) * r;
      const z = b.z + Math.cos(a) * r;
      out.push([x, z, face === 'in' ? a + Math.PI : a]);
    }
  };
  const rot = b.rot ?? 0;
  switch (b.type) {
    case 'campfire':
      ring(4, 1.2, 'in');
      break;
    case 'well':
      ring(2, radiusOf(b) + 1.05, 'in', rot + Math.PI / 2);
      break;
    case 'fountain':
      ring(4, radiusOf(b) + 1.0, 'in', rot + Math.PI / 4);
      break;
    case 'tavern':
    case 'market': {
      // Either side of the door, looking out on the street.
      const r = radiusOf(b) + 0.45;
      for (const side of [-1, 1]) {
        const x = b.x + Math.sin(rot) * r + Math.cos(rot) * side * 1.05;
        const z = b.z + Math.cos(rot) * r - Math.sin(rot) * side * 1.05;
        out.push([x, z, rot]);
      }
      break;
    }
  }
  return out;
}

/** Each place to sit on those benches: [x, z, facing, key]. */
export function seatsOf(b) {
  const out = [];
  benchesOf(b).forEach(([x, z, f], k) => {
    for (const side of [-1, 1]) {
      out.push([x + Math.cos(f) * side * 0.17, z - Math.sin(f) * side * 0.17, f, `${Math.round(b.x * 10)},${Math.round(b.z * 10)}:${k * 2 + (side + 1) / 2}`]);
    }
  });
  return out;
}

/** Where people have gathered to talk, standing: by settlement id. Not saved: it is gone in a moment. */
const GROUP_R = 0.42;
/** Harvest by season: spring, summer, autumn, winter. */
const FORAGE_SEASON = [0.8, 1.1, 1.25, 0.35];
const FARM_SEASON = [0.55, 0.9, 1.6, 0.12];

const NAME_A = ['Ash', 'Elm', 'Oak', 'Thorn', 'Wolf', 'Stone', 'Mill', 'Brook', 'Fern', 'Hart', 'Red', 'Black', 'White', 'Green', 'Cold', 'Long', 'High', 'Bram', 'Wil', 'Ald', 'Kel', 'Dun', 'Mar', 'Hol', 'Hay', 'Wych', 'Fair', 'Sal', 'Bar', 'Crow', 'Gold', 'Hazel', 'Lin', 'Rush', 'Shep', 'Sun', 'Wind', 'Yarrow'];
const NAME_B = ['ford', 'ham', 'wick', 'ton', 'by', 'stead', 'mere', 'dale', 'wood', 'field', 'bury', 'holm', 'thorpe', 'worth', 'well', 'combe', 'ley', 'hurst', 'gate', 'burn', 'brook', 'moor'];

/** Distinct colours for territory, by settlement id. */
export { BANNERS, bannerOf };

/**
 * A new ruler, with a character of their own. An heir keeps the house's name;
 * anyone else starts a house of their own.
 */
function crown(s, c, rand, house = null) {
  c.house = house ?? c.house ?? c.name;
  s.ruler = { id: c.id, name: c.name, since: c.age, traits: rollTraits(s.race ?? 'human', rand), house: c.house, woman: isWoman(c), crowned: null };
}

/** How a ruler is named in the chronicle: "King Aldric II of the Kingdom of Ashford". */
export function styleOf(s) {
  const rank = rankOf(s);
  const title = rulerTitle(s, rank);
  const name = s.ruler?.regnal ?? s.ruler?.name ?? 'Someone';
  if (!title) return `${name} of ${s.name}`;
  return rank >= 5 ? `${title} ${name} of the ${s.realm ?? realmName(s)}` : `${name}, ${title.toLowerCase()} of ${s.name}`;
}

/** A trait of a settlement's ruler, 0 to 1 (0.5 with no ruler). */
export function trait(s, k) {
  return s.ruler?.traits?.[k] ?? 0.5;
}

function settlementName(world, rand, race = 'human') {
  for (let k = 0; k < 40; k++) {
    const own = placeNameFor(race, rand);
    if (own) {
      if (!world.settlements.some((s) => s.name === own)) return own;
      continue;
    }
    const a = NAME_A[Math.floor(rand() * NAME_A.length)];
    let b = NAME_B[Math.floor(rand() * NAME_B.length)];
    if (a.endsWith(b[0])) b = b.slice(1);
    const name = a + b;
    if (!world.settlements.some((s) => s.name === name)) return name;
  }
  return NAME_A[Math.floor(rand() * NAME_A.length)] + ' ' + Math.floor(rand() * 90 + 10);
}

/** Thatch, hide and timber pens burn fast. */
const FLIMSY = new Set(['tent', 'rack', 'pen', 'roundhouse', 'storehouse', 'barn', 'lumbercamp', 'fishery', 'stable']);

/** Homes each stage builds (repeats make one likelier). */
const HOMES = [
  ['tent'],
  ['roundhouse'],
  ['cottage', 'cottage', 'longhouse'],
  ['stonecot', 'tallhouse', 'townhouse', 'cottage'],
  ['townhouse', 'tallhouse', 'stonecot'],
  ['townhouse', 'tallhouse', 'tallhouse', 'stonecot'],
];
/** Homes worse than this grade are replaced, stage by stage. */
const UPGRADE_BELOW = [0, 1, 2, 2, 3, 3];
/** What each stage builds beyond homes, in order: [type, from rank, to rank, how many for a population, at population]. */
const WISHES = [
  ['rack', 0, 1, () => 1, 3],
  ['storehouse', 1, 5, (p) => 1 + Math.floor(p / 40), 0],
  ['lumbercamp', 1, 5, () => 1, 9],
  ['fishery', 1, 5, () => 1, 9],
  ['stones', 1, 5, () => 1, 10],
  ['pen', 1, 5, (p) => 1 + Math.floor(p / 60), 12],
  ['farmhouse', 2, 5, (p) => Math.ceil(p / 24), 0],
  ['well', 2, 5, (p) => Math.min(5, 1 + Math.floor(p / 220)), 0],
  ['smithy', 2, 5, () => 1, 16],
  ['barn', 2, 5, (p) => Math.ceil(p / 50), 20],
  ['hall', 2, 5, () => 1, 22],
  ['quarry', 2, 5, () => 1, 24],
  ['bakery', 2, 5, (p) => 1 + Math.floor(p / 140), 28],
  ['tavern', 2, 5, (p) => 1 + Math.floor(p / 160), 32],
  ['palisade', 2, 3, () => 1, 34],
  ['market', 3, 5, () => 1, 0],
  ['mill', 3, 5, (p) => 1 + Math.floor(p / 160), 0],
  ['chapel', 3, 5, () => 1, 0],
  ['graveyard', 3, 5, () => 1, 60],
  ['stable', 3, 5, () => 1, 70],
  ['walls', 4, 5, () => 1, 0],
  ['keep', 4, 4, () => 1, 0],
  ['temple', 4, 5, () => 1, 0],
  ['fountain', 4, 5, () => 1, 0],
  ['guildhall', 4, 5, () => 1, 110],
  ['castle', 5, 5, () => 1, 0],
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
  tavern: 'A tavern opened its doors at {s}.',
  quarry: 'The people of {s} opened a quarry.',
  castle: 'A castle was raised at {s}, the seat of its kings.',
};

const cellOf = (world, x, z) => Math.round(z) * world.width + Math.round(x);
const dist2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;
const isAdult = (c) => c.age >= RULES.adultAge;
/** When someone counts as old: later for the long-lived peoples. */
const elderAge = (c) => RULES.elderAge * raceOf(c).life;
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

/** A building's footprint radius: castles grow, so theirs is their own. */
export function radiusOf(b) {
  return b.r ?? BUILDINGS[b.type]?.radius ?? 1;
}

/** Sheep a pen holds. */
const PEN_FLOCK = 8;

/** Make a sheep one of a pen's flock. */
function keepIn(o, pen, s) {
  o.pen = pen.id;
  o.owner = s.id;
  o.px = pen.x;
  o.pz = pen.z;
  o.pr = radiusOf(pen);
}

/** A kept sheep goes back to the wild. */
function setFree(o) {
  for (const k of ['pen', 'owner', 'px', 'pz', 'pr', 'lead']) delete o[k];
}

/** How far people go to work: further as the place grows past its walls. */
/** About how many people the world's land can carry: one for every so many cells of dry land. */
export function peopleCap(world) {
  capOf(world, { perLand: 1 });
  return Math.max(300, world.landCells / RULES.landPerPerson);
}

export function workRange(s) {
  return (TIERS[s.tier] ?? TIERS.camp).range + Math.max(0, Math.sqrt(s.pop ?? 0) - 10) * 0.9;
}

/** Ground a building keeps clear around it, for one that will grow. */
function claimOf(b) {
  return b.reserve ?? radiusOf(b);
}

/** Does a building stand on a point (widened by pad)? Walls run along a line. */
export function covers(b, x, z, pad = 0) {
  const def = BUILDINGS[b.type];
  if (def.ring) {
    if (b.line) return distToWall(b, x, z) <= 0.45 + pad;
    return Math.abs(Math.hypot(x - b.x, z - b.z) - b.ring) <= 0.45 + pad;
  }
  const r = radiusOf(b) + pad;
  return (x - b.x) ** 2 + (z - b.z) ** 2 <= r * r;
}

/** How far from its centre a building reaches. */
function reach(b) {
  const def = BUILDINGS[b.type];
  if (def.ring) return (b.line ? Math.max(...b.line.map(([x, z]) => Math.hypot(x - b.x, z - b.z))) : b.ring) + 0.75;
  return claimOf(b) + 0.3;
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
/**
 * What a building stands for among this people: elves raise no walls, and orcs
 * keep to their stockade of stakes where others would build in stone.
 */
export function ownType(s, t) {
  const walls = raceOf(s).walls;
  if (t === 'palisade' || t === 'walls') {
    if (!walls) return null;
    if (walls === 'stakes') return 'palisade';
  }
  return t;
}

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
  for (const t of new Set((n.built ?? []).map((t) => ownType(s, t)))) if (t && !hasBuilt(s, t)) missing.push(BUILDINGS[t].name.toLowerCase());
  if (n.vassals && (s.vassals ?? 0) < n.vassals) missing.push(`${n.vassals} settlements sworn to it`);
  if (n.realm && (s.realmPop ?? s.pop) < n.realm) missing.push(`${n.realm} people in its realm`);
  return { tier: next, missing };
}

/** Work goes better with tools, mills and guilds: a multiplier by kind of work. */
export function workBoost(world, s, kind) {
  // Each people is better at some work: dwarves at stone, elves at the hunt and the wild harvest.
  let f = raceOf(s).work[kind] ?? 1;
  for (const b of s.buildings) {
    if (b.built < 1 || !isTended(world, b)) continue;
    if (b.type === 'smithy') f *= 1.15;
    else if (b.type === 'guildhall') f *= 1.1;
    else if (b.type === 'mill' && kind === 'farm') f *= 1.3;
    else if (b.type === 'rack' && (kind === 'forage' || kind === 'fish' || kind === 'hunt')) f *= 1.1;
    else if (b.type === 'lumbercamp' && kind === 'wood') f *= 1.35;
    else if (b.type === 'quarry' && kind === 'stone') f *= 1.5;
    else if (b.type === 'fishery' && kind === 'fish') f *= 1.35;
    else if (b.type === 'bakery' && kind === 'farm') f *= 1.15;
  }
  // Blighted fields give little.
  if (kind === 'farm' && s.blight > 0) f *= 0.3;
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

const VISIT_WORDS = {
  tavern: 'Drinking at the tavern',
  market: 'Shopping at the market',
  chapel: 'At prayer',
  temple: 'At worship',
  well: 'Drawing water',
  fountain: 'Chatting by the fountain',
  square: 'Sitting in the square',
  fire: 'Sitting by the fire',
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
    case 'home': return 'At home';
    case 'visit': return t.seat && t.phase === 'work' && t.what !== 'fire' ? `Sitting by the ${t.what}` : VISIT_WORDS[t.what] ?? 'Out and about';
    case 'idle': return t.gx !== undefined && t.phase === 'work' ? 'Talking with neighbours' : 'Resting';
    case 'move': return 'Travelling to a new home';
    case 'war': return c.act === 'sword' ? 'Fighting' : 'Marching to war';
    case 'defend': return c.act === 'sword' ? 'Fighting a monster' : 'Going out against a monster';
    default: return 'Resting';
  }
}

/** Is this ground good to build on? Flat, dry, not burning, not taken. */
function siteOk(world, x, z, r, rise = 0.55) {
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
  return hi - lo < rise;
}

const GRID = 8;
const grids = new WeakMap();

/**
 * Every building in buckets of ground, to find those near a point quickly. Built
 * afresh each day, or when buildings come or go.
 */
function buildingGrid(world) {
  let total = 0;
  for (const s of world.settlements) total += s.buildings.length;
  const key = `${world.day}|${world.nextId}|${total}`;
  let g = grids.get(world);
  if (g?.key === key) return g;
  g = { key, cells: new Map(), rings: [], reach: 0 };
  for (const s of world.settlements) {
    for (const b of s.buildings) {
      if (BUILDINGS[b.type].ring) {
        const R = b.line ? Math.max(...b.line.map(([x, z]) => Math.hypot(x - b.x, z - b.z))) : b.ring;
        g.rings.push([b, R]);
        continue;
      }
      const c = claimOf(b);
      g.reach = Math.max(g.reach, c);
      const k = Math.floor(b.x / GRID) * 65536 + Math.floor(b.z / GRID);
      let l = g.cells.get(k);
      if (!l) g.cells.set(k, (l = []));
      l.push([b, c]);
    }
  }
  grids.set(world, g);
  return g;
}

function overlaps(world, x, z, r, ignore = null) {
  const g = buildingGrid(world);
  for (const [b, R] of g.rings) {
    if (b === ignore || Math.hypot(x - b.x, z - b.z) > R + r + 2) continue;
    if (b.line ? distToWall(b, x, z) < r + 0.9 : Math.abs(Math.hypot(x - b.x, z - b.z) - b.ring) < r + 0.9) return true;
  }
  const reach = r + g.reach + 0.35;
  for (let kx = Math.floor((x - reach) / GRID); kx <= Math.floor((x + reach) / GRID); kx++) {
    for (let kz = Math.floor((z - reach) / GRID); kz <= Math.floor((z + reach) / GRID); kz++) {
      const l = g.cells.get(kx * 65536 + kz);
      if (!l) continue;
      for (const [b, c] of l) {
        if (b === ignore) continue;
        const rr = r + c + 0.35;
        if (dist2(b, x, z) < rr * rr) return true;
      }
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
      // Streets, and gates in walls, stay open.
      if (world.surface[i] & Surface.ROAD && b.type !== 'campfire') continue;
      if (b.gates && b.line && b.gates.some((g) => Math.hypot(g.x - x, g.z - z) < 1.6)) continue;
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

/** Where buildings of each kind like to stand in a camp or hamlet: [nearest, spread] from the centre. */
const PLACE = {
  tent: [2.0, 2.8],
  rack: [1.6, 2.2],
  well: [1.3, 2.4],
  stones: [5, 4],
  pen: [5.5, 5],
  storehouse: [3.5, 2.5],
  roundhouse: [3.2, 3.2],
};

/** How far out the built-up land reaches from the centre. */
export function builtReach(s) {
  let R = 3;
  for (const b of s.buildings) {
    const def = BUILDINGS[b.type];
    if (!def || def.ring || def.zone === 'wood' || def.zone === 'stone' || def.zone === 'shore') continue;
    R = Math.max(R, Math.hypot(b.x - s.x, b.z - s.z) + radiusOf(b));
  }
  return R;
}

/** Castles grow with the realm: footprint radius by level (1..5). */
export function castleRadius(level) {
  return 2.6 + level * 0.9;
}

/** Is this ground good for a building of radius r for this settlement? */
function plotOk(world, s, x, z, r, { road = true } = {}) {
  // Planned places level their plots, so they can build on a slope.
  const rise = rankOf(s) >= 2 ? 0.75 + r * 0.45 : 0.55;
  return siteOk(world, x, z, r, rise) && !overlaps(world, x, z, r) && (!road || !onRoad(world, x, z, r * 0.85)) && inTerritory(world, s, x, z, r + 1.5);
}

/** Find a free spot for a building. */
function findSite(world, s, type, rand, sim, sys = null) {
  const def = BUILDINGS[type];
  if (def.ring) return ringSite(world, s, type);
  if (type === 'castle' || type === 'keep') return castleSite(world, s, type);
  if (def.zone === 'wood' || def.zone === 'stone' || def.zone === 'shore') return resourceSite(world, s, type, rand);
  const layout = raceOf(s).layout;
  if (rankOf(s) >= 2 && s.streets?.length && (layout === 'rings' || layout === 'grid')) {
    const site = planSite(world, s, type, rand);
    if (site) return site;
    // No plot is free: the streets grow, and the next try may find one.
    growStreets(world, s, rand, sim, sys);
    // New streets that reach a wall get a gate in it.
    for (const b of s.buildings) if (b.line) b.gates = gatesOn({ pts: b.line }, s.streets);
    return planSite(world, s, type, rand);
  }
  const r = def.radius;
  const pop = s.pop ?? 3;
  const place = PLACE[type];
  // Elves scatter their houses among the trees, far apart; orcs pack their huts close
  // round the fire, in rough clusters.
  const spread = layout === 'grove' ? 1.75 : layout === 'camp' ? 0.85 : 1;
  const pad = layout === 'grove' ? 1.4 : layout === 'camp' ? -0.1 : 0;
  const cluster = layout === 'camp' && s.buildings.length > 4 ? s.buildings[Math.floor(rand() * s.buildings.length)] : null;
  for (let k = 0; k < 160; k++) {
    let a = rand() * Math.PI * 2;
    let ring = place
      ? place[0] + rand() * place[1] + k * 0.04
      : (2.6 + rand() * (2.2 + Math.sqrt(pop) * 1.15)) * spread + k * 0.06;
    let x = s.x + Math.cos(a) * ring;
    let z = s.z + Math.sin(a) * ring;
    if (cluster && !place && k < 80 && !BUILDINGS[cluster.type].ring) {
      // Beside another hut, facing the same fire.
      a = rand() * Math.PI * 2;
      ring = radiusOf(cluster) + r + 0.3 + rand() * 1.2;
      x = cluster.x + Math.cos(a) * ring;
      z = cluster.z + Math.sin(a) * ring;
    }
    if (!plotOk(world, s, x, z, r + pad)) continue;
    // Front door faces the centre.
    const rot = Math.atan2(s.x - x, s.z - z);
    return { type, x, z, rot, built: 0 };
  }
  return null;
}

/**
 * A plot for a building in a planned settlement: the best free plot along
 * the streets for its kind. Civic buildings want the square and the main
 * street, workshops the main streets, homes anywhere near the middle, farms
 * and pens the edge, a churchyard the chapel's side, a windmill high ground.
 */
function planSite(world, s, type, rand) {
  const def = BUILDINGS[type];
  const r = def.radius;
  let zone = def.zone ?? 'home';
  // One well in the square; any more stand among the houses, beside the street.
  if (type === 'well' && s.buildings.some((b) => b.type === 'well')) zone = 'home';
  if (zone === 'square') {
    // In the square if there is room, else on the main street near it.
    const sq = squareSite(world, s, type, rand);
    if (sq) return sq;
    zone = 'civic';
  }
  const R = builtReach(s);
  const kinds = zone === 'farm' || zone === 'edge' || zone === 'mill' ? null : ['main', 'lane'];
  const chapel = s.buildings.find((b) => b.type === 'chapel');
  const farms = s.buildings.filter((b) => b.type === 'farmhouse' && !s.buildings.some((o) => o.type === 'barn' && Math.hypot(o.x - b.x, o.z - b.z) < 5));
  const scored = [];
  for (const p of plotsAlong(s, r, { kinds })) {
    const d = Math.hypot(p.x - s.x, p.z - s.z);
    const main = p.street.kind === 'main' ? 1 : 0;
    let score;
    switch (zone) {
      case 'civic':
        score = -d * 1.3 + main * 3;
        break;
      case 'church':
        score = chapel ? -Math.hypot(p.x - chapel.x, p.z - chapel.z) * 2 : -d;
        break;
      case 'craft':
        score = -Math.abs(d - R * 0.6) + main * 2.5;
        break;
      case 'farm':
        if (type === 'barn') score = farms.length ? -Math.min(...farms.map((f) => Math.hypot(p.x - f.x, p.z - f.z))) * 2 : d - Math.max(0, d - R - 5) * 2;
        else score = d - Math.max(0, d - R - 4) * 2.5 + (p.street.kind === 'track' ? 2 : 0);
        break;
      case 'edge':
        score = d * 0.6 - Math.max(0, d - R - 6) * 2;
        break;
      case 'mill':
        score = world.height[cellOf(world, p.x, p.z)] * 1.5 + d * 0.3 - Math.max(0, d - R - 8) * 2;
        break;
      default:
        // Homes fill in from the middle, with a little chance in it.
        score = -d * 0.7 + rand() * 4;
    }
    scored.push([score, p]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < scored.length && k < 900; k++) {
    const p = scored[k][1];
    if (plotOk(world, s, p.x, p.z, r)) return { type, x: +p.x.toFixed(2), z: +p.z.toFixed(2), rot: +p.rot.toFixed(3), built: 0 };
  }
  return null;
}

/** The well, the market and the fountain stand in the square itself. */
function squareSite(world, s, type, rand) {
  const r = BUILDINGS[type].radius;
  const rings = type === 'market' ? [1.6, 2.4, 3.2] : type === 'fountain' ? [0, 0.8, 1.6] : [1.2, 2.2, 3];
  for (const ring of rings) {
    for (let k = 0; k < 24; k++) {
      const a = rand() * Math.PI * 2;
      const x = s.x + Math.cos(a) * ring;
      const z = s.z + Math.sin(a) * ring;
      // In the square, but clear of the streets that meet there.
      if (plotOk(world, s, x, z, r, { road: false }) && !onRoad(world, x, z, r + 0.5)) return { type, x, z, rot: Math.atan2(s.x - x, s.z - z), built: 0 };
    }
  }
  return null;
}

/** What a camp for timber, stone or fish needs under and around it. */
function resourceHere(world, kind, x, z) {
  const W = world.width;
  if (!world.inBounds(x, z)) return false;
  const i = z * W + x;
  const b = world.biome[i];
  if (kind === 'wood') return world.flora[i] >= 120 && world.maturity[i] > 100 && b !== Biome.WATER;
  if (kind === 'stone') return b === Biome.MOUNTAIN || b === Biome.HILLS || b === Biome.BADLANDS;
  // Shore: dry land with open water beside it.
  if (world.height[i] <= 0.3) return false;
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const j = (z + dz) * W + x + dx;
    if (world.inBounds(x + dx, z + dz) && world.height[j] < -0.4) return true;
  }
  return false;
}

/** Camps for timber, stone and fish stand where those are, on the near side. */
function resourceSite(world, s, type, rand) {
  const def = BUILDINGS[type];
  const kind = def.zone === 'shore' ? 'shore' : def.zone;
  const range = workRange(s) + (kind === 'stone' ? 10 : 2);
  const r = def.radius;
  let best = null;
  let bd = Infinity;
  for (let k = 0; k < 360; k++) {
    const a = rand() * Math.PI * 2;
    const d = 4 + Math.sqrt(rand()) * range;
    const x = Math.round(s.x + Math.cos(a) * d);
    const z = Math.round(s.z + Math.sin(a) * d);
    if (d >= bd || !resourceHere(world, kind, x, z)) continue;
    // Step back toward home onto ground that will take a building.
    for (let j = 0; j < 6; j++) {
      const t = (j * 0.9 + (kind === 'shore' ? 0.6 : 1.4)) / d;
      const px = x + (s.x - x) * t;
      const pz = z + (s.z - z) * t;
      if (plotOk(world, s, px, pz, r) && buildable(world, px, pz, 0.8)) {
        bd = d;
        const rot = kind === 'shore' ? Math.atan2(x - px, z - pz) : Math.atan2(s.x - px, s.z - pz);
        best = { type, x: +px.toFixed(2), z: +pz.toFixed(2), rot: +rot.toFixed(3), built: 0 };
        break;
      }
    }
  }
  return best;
}

/**
 * The keep wants high ground near the heart of the place, with room about it:
 * one day a castle will be raised around it, and grow with the realm.
 */
function castleSite(world, s, type = 'castle') {
  const keep = s.buildings.find((b) => b.type === 'keep');
  const reserve = castleRadius(5);
  if (type === 'castle' && keep) return { type, x: keep.x, z: keep.z, rot: keep.rot, built: 0, level: 1, r: castleRadius(1), reserve };
  const R = builtReach(s);
  const r = type === 'castle' ? castleRadius(1) : BUILDINGS.keep.radius;
  let best = null;
  let bs = -Infinity;
  for (let k = 0; k < 600; k++) {
    const a = (k * 2.399) % (Math.PI * 2);
    const d = R * 0.35 + (k / 600) * (R * 0.9 + 14);
    const x = s.x + Math.cos(a) * d;
    const z = s.z + Math.sin(a) * d;
    if (!buildable(world, x, z, 1.0) || !inTerritory(world, s, x, z, reserve + 1)) continue;
    const h = world.height[cellOf(world, x, z)];
    const score = h * 1.5 - Math.abs(d - R * 0.7) * 0.25;
    if (score <= bs) continue;
    if (!siteOkLoose(world, x, z, r, 2.4) || overlaps(world, x, z, reserve) || onRoad(world, x, z, r)) continue;
    bs = score;
    best = { type, x: +x.toFixed(2), z: +z.toFixed(2), rot: +Math.atan2(s.x - x, s.z - z).toFixed(3), built: 0, reserve };
    if (type === 'castle') Object.assign(best, { level: 1, r });
  }
  return best;
}

/** Like siteOk, but for big works on uneven ground: allows more rise across the footprint. */
function siteOkLoose(world, x, z, r, rise) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    for (const f of [0, 0.6, 1]) {
      const px = x + Math.cos(a) * r * f;
      const pz = z + Math.sin(a) * r * f;
      if (!walkable(world, px, pz)) return false;
      const i = cellOf(world, px, pz);
      if (world.surface[i] & (Surface.FIELD | Surface.LAVA) || world.height[i] < 0.3) return false;
      lo = Math.min(lo, world.height[i]);
      hi = Math.max(hi, world.height[i]);
    }
  }
  return hi - lo < rise;
}

/** Does a disc lie on a road? Roads are kept clear. */
function onRoad(world, x, z, r) {
  const W = world.width;
  for (let cz = Math.ceil(z - r); cz <= Math.floor(z + r); cz++) {
    for (let cx = Math.ceil(x - r); cx <= Math.floor(x + r); cx++) {
      if (!world.inBounds(cx, cz) || (cx - x) ** 2 + (cz - z) ** 2 > r * r) continue;
      if (world.surface[cz * W + cx] & Surface.ROAD) return true;
    }
  }
  return world.surface[cellOf(world, x, z)] & Surface.ROAD ? true : false;
}

/** A wall around everything built so far, kept to the settlement's own ground, with gates where streets leave. */
function ringSite(world, s, type) {
  const stone = type === 'walls';
  const within = (b) => {
    const z = BUILDINGS[b.type].zone;
    return z !== 'wood' && z !== 'stone' && z !== 'shore' && z !== 'farm' && z !== 'mill' && z !== 'edge' && b.type !== 'castle';
  };
  const others = world.settlements.flatMap((o) => (o === s ? [] : o.buildings.filter((b) => b.line)));
  const avoid = (x, z) => others.some((b) => Math.abs(b.x - x) < 80 && Math.abs(b.z - z) < 80 && distToWall(b, x, z) < 2.5);
  const solids = s.buildings.filter((b) => !BUILDINGS[b.type].ring && b.type !== 'campfire').map((b) => ({ x: b.x, z: b.z, r: claimOf(b) }));
  const line = wallLine(world, s, { margin: stone ? 2.4 : 1.7, min: stone ? 9 : 6, radius: radiusOf, within, avoid, solids });
  const gates = gatesOn(line, s.streets ?? []);
  let len = 0;
  const N = line.pts.length;
  for (let k = 0; k < N; k++) {
    if (line.skip[k]) continue;
    const [ax, az] = line.pts[k];
    const [bx, bz] = line.pts[(k + 1) % N];
    len += Math.hypot(bx - ax, bz - az);
  }
  if (len < 10) return null;
  return {
    type, x: s.x, z: s.z, rot: 0, built: 0, line: line.pts, skip: line.skip, gates,
    cost: { wood: stone ? Math.round(len * 0.3) : Math.round(len * 1.1), stone: stone ? Math.round(len * 2.4) : 0 },
    work: Math.round(len * (stone ? 2.6 : 1.1)),
  };
}

// ---------------------------------------------------------------- streets

/** Huts that a planned street may sweep away: tents, roundhouses and racks. */
const CLEARABLE = new Set(['tent', 'roundhouse', 'rack']);

/** What stands in a new street's way, apart from huts it can clear. */
function streetTaken(s, pad) {
  return (x, z) => s.buildings.some((b) => !BUILDINGS[b.type].ring && b.type !== 'campfire' && !CLEARABLE.has(b.type) && covers(b, x, z, pad));
}

/** Clear the huts a new street runs through; their people find other roofs. */
function clearFor(world, s, st, sim, sys) {
  const half = STREET_HALF[st.kind] ?? 0.6;
  for (const b of [...s.buildings]) {
    if (!CLEARABLE.has(b.type)) continue;
    const r = radiusOf(b) + half + 0.2;
    if (!st.pts.some(([x, z]) => (x - b.x) ** 2 + (z - b.z) ** 2 < r * r)) continue;
    if (sys) sys.removeBuilding(world, sim, s, b);
    else {
      s.buildings.splice(s.buildings.indexOf(b), 1);
      releaseGround(world, b, sim);
    }
    s.wood += BUILDINGS[b.type].wood * 0.4;
  }
}

/** Lay out the first streets when a hamlet becomes a village: a square and main streets out from it. */
function layoutStreets(world, s, rand, sim, sys = null) {
  s.streets = [];
  const layout = raceOf(s).layout;
  // Elves and orcs lay out no streets: paths are worn where people walk.
  if (layout === 'grove') return;
  if (layout === 'camp') {
    paveSquare(world, s, sim);
    return;
  }
  const grid = layout === 'grid';
  const taken = streetTaken(s, 0.5);
  // Main streets head for the neighbours first, then out into open land.
  const toward = world.settlements
    .filter((o) => o !== s && o.tier !== Tier.RUIN && o.settled)
    .map((o) => ({ a: Math.atan2(o.z - s.z, o.x - s.x), d: Math.hypot(o.x - s.x, o.z - s.z) }))
    .sort((p, q) => p.d - q.d)
    .slice(0, 2)
    .map((o) => o.a);
  // Dwarves square their streets to one another, all four ways from the square.
  if (grid) s.gridA = +(toward[0] ?? rand() * Math.PI * 2).toFixed(3);
  const want = grid ? 4 : 3;
  const len = 9 + Math.sqrt(s.pop) * 1.4;
  const tries = [];
  for (let k = 0; k < (grid ? 4 : 16); k++) {
    const a = grid ? s.gridA + (k * Math.PI) / 2 : (k / 16) * Math.PI * 2;
    const pts = traceStreet(world, s, s.x + Math.cos(a) * 2.8, s.z + Math.sin(a) * 2.8, a, len, { taken, built: false, straight: grid });
    const toNeighbour = toward.some((t) => Math.abs(Math.atan2(Math.sin(a - t), Math.cos(a - t))) < 0.4) ? 6 : 0;
    tries.push({ a, pts, score: pts.length + toNeighbour + rand() * 2 });
  }
  tries.sort((p, q) => q.score - p.score);
  for (const t of tries) {
    if (s.streets.length >= want) break;
    if (t.pts.length < 4) continue;
    if (s.streets.some((st) => Math.abs(Math.atan2(Math.sin(st.a - t.a), Math.cos(st.a - t.a))) < 1.2)) continue;
    // Each street starts at the square.
    t.pts.unshift([+(s.x + Math.cos(t.a) * 1.2).toFixed(2), +(s.z + Math.sin(t.a) * 1.2).toFixed(2)]);
    s.streets.push({ kind: 'main', a: +t.a.toFixed(3), pts: t.pts });
  }
  // The huts in the way, and on the square, make room.
  for (const st of s.streets) clearFor(world, s, st, sim, sys);
  clearFor(world, s, { kind: 'lane', pts: [[s.x, s.z]] }, sim, sys);
  paveSquare(world, s, sim);
  for (const st of s.streets) paveStreet(world, st, sim, rankOf(s) >= 3);
}

/** The square at the heart: open, trodden ground, cobbled in a town. */
function paveSquare(world, s, sim) {
  const R = rankOf(s) >= 4 ? 3.6 : 2.8;
  const W = world.width;
  for (let z = Math.floor(s.z - R); z <= Math.ceil(s.z + R); z++) {
    for (let x = Math.floor(s.x - R); x <= Math.ceil(s.x + R); x++) {
      if (!world.inBounds(x, z) || Math.hypot(x - s.x, z - s.z) > R) continue;
      const i = z * W + x;
      if (world.height[i] <= 0.1 || world.surface[i] & (Surface.FIELD | Surface.LAVA | Surface.BUILT)) continue;
      world.surface[i] |= Surface.ROAD;
      if (rankOf(s) >= 3) world.surface[i] |= Surface.PAVED;
      world.flora[i] = Math.min(world.flora[i], 10);
      world.regrow.delete(i);
    }
  }
  sim?.changed(Math.floor(s.x - R), Math.floor(s.z - R), Math.ceil(s.x + R) + 1, Math.ceil(s.z + R) + 1);
}

/** More room: another main street, a longer one, or a lane off one. */
function growStreets(world, s, rand, sim, sys = null) {
  s.streets ??= [];
  const mains = s.streets.filter((st) => st.kind === 'main');
  const radial = mains.filter((st) => !st.fork);
  const rank = rankOf(s);
  const wantMains = raceOf(s).layout === 'grid' ? 4 : rank >= 4 ? 5 : rank >= 3 ? 4 : 3;
  const taken = streetTaken(s, 0.4);
  // Streets grow with the people, not ahead of them; only main streets may take farmland.
  // (Many plots along them are too steep or taken by workshops and yards, so allow plenty.)
  if (s.streets.reduce((n, st) => n + (st.kind === 'track' ? 0 : st.pts.length), 0) > 60 + s.pop * 2.6) return false;
  const grid = raceOf(s).layout === 'grid';
  const opts = { taken, fields: true, built: false, straight: grid };
  // Small places keep their fields; a town, short of room, builds over the nearest.
  const laneOpts = { taken, fields: rank >= 3, built: false, straight: grid };
  // A town fills in, ring by ring, rather than stringing out along its main streets.
  const reach = mainReach(s);
  const extent = (st) => Math.hypot(st.pts[st.pts.length - 1][0] - s.x, st.pts[st.pts.length - 1][1] - s.z);
  const rings = s.streets.filter((st) => st.ring).map((st) => st.ring);
  const nextRing = RING_FIRST + RING_STEP * new Set(rings).size;
  if (rank >= 3 && radial.length >= 3 && nextRing < reach - 2 && radial.filter((st) => extent(st) > nextRing + 2).length >= 2 && rand() < 0.7) {
    if (ringStreet(world, s, nextRing, laneOpts, sim, sys, grid ? s.gridA ?? 0 : null)) return true;
  }
  const roll = rand();
  if (radial.length < wantMains && roll < 0.5) {
    // Another main street, in the widest gap between the others.
    const angles = radial.map((st) => st.a).sort((p, q) => p - q);
    let a = rand() * Math.PI * 2;
    if (grid) {
      // The next of the four ways that has no street yet.
      const free = [0, 1, 2, 3].map((k) => (s.gridA ?? 0) + (k * Math.PI) / 2).filter((t) => !radial.some((st) => Math.abs(Math.atan2(Math.sin(st.a - t), Math.cos(st.a - t))) < 0.3));
      a = free.length ? free[Math.floor(rand() * free.length)] : a;
    } else if (angles.length) {
      let gap = -1;
      for (let k = 0; k < angles.length; k++) {
        const a0 = angles[k];
        const a1 = k + 1 < angles.length ? angles[k + 1] : angles[0] + Math.PI * 2;
        if (a1 - a0 > gap) {
          gap = a1 - a0;
          a = a0 + gap / 2;
        }
      }
    }
    const pts = traceStreet(world, s, s.x + Math.cos(a) * 2.8, s.z + Math.sin(a) * 2.8, a, 10 + Math.sqrt(s.pop), opts);
    if (pts.length >= 4) {
      pts.unshift([+(s.x + Math.cos(a) * 1.2).toFixed(2), +(s.z + Math.sin(a) * 1.2).toFixed(2)]);
      const st = { kind: 'main', a: +a.toFixed(3), pts };
      takeFields(world, s, st, sim);
      clearFor(world, s, st, sim, sys);
      s.streets.push(st);
      paveStreet(world, st, sim, rank >= 3);
      return true;
    }
  }
  if (roll < 0.75 && mains.length) {
    // Lengthen a main street, the shortest that can go on; where one meets a slope or
    // the water, it may fork off to one side instead.
    for (const st of [...mains].sort((p, q) => p.pts.length - q.pts.length)) {
      // One that could not go on is tried again a year later: the town's ground grows.
      if (st.end && world.day - st.end < DAYS_PER_YEAR) continue;
      // No further out than the town's size calls for.
      if (extent(st) > reach) continue;
      const n = st.pts.length;
      const [ax, az] = st.pts[n - 2];
      const [bx, bz] = st.pts[n - 1];
      const ahead = Math.atan2(bz - az, bx - ax);
      const more = traceStreet(world, s, bx, bz, ahead, 7, opts);
      if (more.length > 2) {
        const ext = { kind: st.kind, pts: more };
        takeFields(world, s, ext, sim);
        clearFor(world, s, ext, sim, sys);
        st.pts.push(...more.slice(1));
        paveStreet(world, ext, sim, rank >= 3);
        return true;
      }
      if (rank >= 3 && !grid && !st.fork && !st.forked) {
        const side = rand() < 0.5 ? 1 : -1;
        for (const turn of [0.6 * side, -0.6 * side]) {
          const pts = traceStreet(world, s, bx, bz, ahead + turn, 8, opts);
          if (pts.length < 4) continue;
          const fork = { kind: 'main', a: +(ahead + turn).toFixed(3), pts, fork: true };
          takeFields(world, s, fork, sim);
          clearFor(world, s, fork, sim, sys);
          s.streets.push(fork);
          paveStreet(world, fork, sim, true);
          st.end = world.day;
          st.forked = true;
          return true;
        }
      }
      st.end = world.day;
    }
  }
  // A lane off a street, square to it.
  const parents = s.streets.filter((st) => st.kind === 'main' || st.kind === 'lane');
  for (let k = 0; k < 12 && parents.length; k++) {
    const st = parents[Math.floor(rand() * parents.length)];
    if (st.pts.length < 5) continue;
    const j = 2 + Math.floor(rand() * (st.pts.length - 3));
    const [ax, az] = st.pts[j - 1];
    const [bx, bz] = st.pts[j];
    const along = Math.atan2(bz - az, bx - ax);
    const side = rand() < 0.5 ? 1 : -1;
    const a = along + (side * Math.PI) / 2;
    // Keep lanes apart.
    if (s.streets.some((o) => o.kind === 'lane' && Math.hypot(o.pts[0][0] - bx, o.pts[0][1] - bz) < 6)) continue;
    const half = st.kind === 'main' ? 0.95 : 0.6;
    const x0 = bx + Math.cos(a) * (half + 0.9);
    const z0 = bz + Math.sin(a) * (half + 0.9);
    const pts = traceStreet(world, s, x0, z0, a, 8 + Math.floor(rand() * 6), laneOpts);
    if (pts.length < 4) continue;
    pts.unshift([bx, bz]);
    const lane = { kind: 'lane', pts };
    takeFields(world, s, lane, sim);
    clearFor(world, s, lane, sim, sys);
    s.streets.push(lane);
    paveStreet(world, lane, sim, rank >= 4);
    return true;
  }
  return false;
}

/** Is a point inside a closed line (a wall's course)? */
function insidePolygon(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const RING_FIRST = 9;
const RING_STEP = 7.5;

/** How far out main streets reach: with the square root of the people, so a town stays round. */
function mainReach(s) {
  return 12 + Math.sqrt(s.pop ?? 0) * 1.7;
}

/**
 * A ring street round the middle at radius R, as lanes between whatever is in the
 * way: houses then line both sides of it, and the town fills in round and close.
 */
function ringStreet(world, s, R, opts, sim, sys, square = null) {
  // Round, or (for dwarves) a square turned to the grid.
  const shape = [];
  if (square === null) {
    const step = 1.2 / R;
    const n = Math.ceil((Math.PI * 2) / step);
    // Start where the first main street leaves, so the first run joins it.
    const start = (s.streets.find((st) => st.kind === 'main' && !st.fork)?.a ?? 0) + step / 2;
    for (let k = 0; k <= n; k++) shape.push([s.x + Math.cos(start + k * step) * R, s.z + Math.sin(start + k * step) * R]);
  } else {
    const c = Math.cos(square);
    const sn = Math.sin(square);
    const corners = [[R, R], [-R, R], [-R, -R], [R, -R], [R, R]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = corners[e];
      const [bx, bz] = corners[e + 1];
      const m = Math.ceil((2 * R) / 1.2);
      for (let j = 0; j < m; j++) {
        const u = ax + ((bx - ax) * j) / m;
        const v = az + ((bz - az) * j) / m;
        shape.push([s.x + u * c - v * sn, s.z + u * sn + v * c]);
      }
    }
    shape.push(shape[0]);
  }
  const n = shape.length - 1;
  const runs = [];
  let run = [];
  for (let k = 0; k <= n; k++) {
    const [x, z] = shape[k];
    const i = cellOf(world, x, z);
    const ok = buildable(world, x, z, 0.75) && !(world.wallMask?.[i]) && !opts.taken?.(x, z) && inTerritory(world, s, x, z, 1.5) && (opts.fields || !(world.surface[i] & Surface.FIELD));
    if (ok) run.push([+x.toFixed(2), +z.toFixed(2)]);
    if (!ok || k === n) {
      if (run.length >= 5) runs.push(run);
      run = [];
    }
  }
  if (!runs.length) return false;
  const rank = rankOf(s);
  for (const pts of runs) {
    const st = { kind: 'lane', ring: R, pts };
    takeFields(world, s, st, sim);
    clearFor(world, s, st, sim, sys);
    s.streets.push(st);
    paveStreet(world, st, sim, rank >= 4);
  }
  return true;
}

/** Fields a new street runs through, and in a town those where its houses will stand, are given up to the town. */
function takeFields(world, s, st, sim) {
  const m = rankOf(s) >= 3 && st.kind !== 'track' ? 3.4 : 0;
  s.fields = s.fields.filter((f) => {
    const hit = st.pts.some(([x, z]) => x > f.x - 1.6 - m && x < f.x + 4.6 + m && z > f.z - 1.6 - m && z < f.z + 4.6 + m);
    if (hit) unfield(world, sim, f);
    return !hit;
  });
}

/** A field goes back to the wild. */
function unfield(world, sim, f) {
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

/** Where a building's front door opens. */
export function doorOf(b, out = 0.35) {
  const r = radiusOf(b) + out;
  return [b.x + Math.sin(b.rot ?? 0) * r, b.z + Math.cos(b.rot ?? 0) * r];
}

/** A track from the streets out to a building that stands on its own. */
function trackTo(world, s, b, sim) {
  const near = nearestOnStreets((s.streets ?? []).filter((st) => st.kind !== 'track'), b.x, b.z);
  const from = near && near.d < 30 ? near : { x: s.x, z: s.z };
  const door = doorOf(b, 0.6);
  const cells = findRoad(world, door[0], door[1], from.x, from.z, 8000);
  if (!cells || cells.length < 3) return;
  const st = { kind: 'track', pts: cellsToPoints(world, cells) };
  (s.streets ??= []).push(st);
  paveStreet(world, st, sim, false);
}

/** A road over the land to the nearest neighbour that has none yet. */
function roadToNeighbour(world, s, sim) {
  if ((s.linked?.length ?? 0) >= 2 + Math.max(0, rankOf(s) - 2)) return;
  const others = world.settlements
    .filter((o) => o !== s && o.settled && o.tier !== Tier.RUIN && rankOf(o) >= 1 && !(s.linked ?? []).includes(o.id) && (o.linked?.length ?? 0) < 3)
    .map((o) => ({ o, d: Math.hypot(o.x - s.x, o.z - s.z) }))
    .filter((e) => e.d < 120)
    .sort((p, q) => p.d - q.d);
  for (const { o } of others.slice(0, 2)) {
    const end = (p, q) => {
      const near = p.streets?.length ? nearestOnStreets(p.streets.filter((st) => st.kind === 'main'), q.x, q.z) : null;
      if (near) return [near.x, near.z];
      const d = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      return [p.x + ((q.x - p.x) / d) * 3.5, p.z + ((q.z - p.z) / d) * 3.5];
    };
    const [ax, az] = end(s, o);
    const [bx, bz] = end(o, s);
    const cells = findRoad(world, ax, az, bx, bz, 90000);
    (s.linked ??= []).push(o.id);
    (o.linked ??= []).push(s.id);
    if (!cells) continue;
    const pts = cellsToPoints(world, cells);
    const st = { kind: 'track', to: o.id, pts };
    (s.streets ??= []).push(st);
    paveStreet(world, st, sim, false);
    world.record('road', `A road was made from ${s.name} to ${o.name}.`);
    sim?.emit('chronicle');
    return;
  }
}

/** A road between two settlements, from main street to main street. */
function roadBetween(world, s, o, sim) {
  const end = (p, q) => {
    const near = p.streets?.length ? nearestOnStreets(p.streets.filter((st) => st.kind === 'main'), q.x, q.z) : null;
    if (near) return [near.x, near.z];
    const d = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    return [p.x + ((q.x - p.x) / d) * 3.5, p.z + ((q.z - p.z) / d) * 3.5];
  };
  (s.linked ??= []).push(o.id);
  (o.linked ??= []).push(s.id);
  const [ax, az] = end(s, o);
  const [bx, bz] = end(o, s);
  const cells = findRoad(world, ax, az, bx, bz, 120000);
  if (!cells) return false;
  const st = { kind: 'track', to: o.id, pts: cellsToPoints(world, cells) };
  (s.streets ??= []).push(st);
  paveStreet(world, st, sim, false);
  world.record('road', `A road was made from ${s.name} to ${o.name}.`);
  sim?.emit('chronicle');
  return true;
}

/** Wood and stone a building needs. Walls cost by their length. */
function costOf(b) {
  const def = BUILDINGS[b.type];
  return b.cost ?? { wood: def.wood, stone: def.stone };
}

/** Find the best free ground for a new settlement near a point. */
export function findHome(world, x, z, radius, rand, avoid = RULES.spacing, race = 'human') {
  let best = null;
  let bestScore = -Infinity;
  for (let k = 0; k < 60; k++) {
    const a = rand() * Math.PI * 2;
    const r = k === 0 ? 0 : Math.sqrt(rand()) * radius;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    if (!siteOk(world, px, pz, 1.2) || overlaps(world, px, pz, 1.5)) continue;
    if (world.settlements.some((s) => s.tier !== Tier.RUIN && dist2(s, px, pz) < avoid * avoid)) continue;
    const sc = siteScore(world, px, pz, race) - r * 0.02;
    if (sc > bestScore) {
      bestScore = sc;
      best = { x: px, z: pz };
    }
  }
  return best;
}

/** How good the land around a point is to live on. */
function siteScore(world, x, z, race = 'human') {
  const likes = raceOf({ race }).likes;
  let s = 0;
  const W = world.width;
  for (let dz = -8; dz <= 8; dz += 2) {
    for (let dx = -8; dx <= 8; dx += 2) {
      const px = Math.round(x + dx);
      const pz = Math.round(z + dz);
      if (!world.inBounds(px, pz)) continue;
      const i = pz * W + px;
      s += likes[world.biome[i]] ?? 0;
    }
  }
  return s;
}

/** Make a new settlement. members get it as their home. */
export function foundSettlement(world, sim, x, z, members, rand = Math.random, { from = null, food = 160, wood = 12 } = {}) {
  // A settlement belongs to the people most of its founders are.
  const tally = {};
  for (const c of members) tally[c.race ?? 'human'] = (tally[c.race ?? 'human'] ?? 0) + 1;
  const race = Object.entries(tally).sort((p, q) => q[1] - p[1])[0]?.[0] ?? 'human';
  const s = {
    id: world.nextId++,
    name: settlementName(world, rand, race),
    race,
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
  if (leader) crown(s, leader, Math.random);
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
    /** Wars between realms run as part of the settlements' day. */
    this.war = new WarSystem(rand);
    this.rand = rand;
  }

  /** Every frame: people reach where they were going and get on with it. */
  step(world, days, sim) {
    if (days <= 0 || !world.settlements.length) return;
    let byId = null;
    // Finding a way round is costly: only a few walkers look each step, the rest wait their turn.
    let searches = 4;
    const dead = (this.deadEnds ??= new Map());
    if (dead.size > 400) for (const [k, d] of dead) if (world.day - d > 5) dead.delete(k);
    for (const c of world.creatures) {
      const t = c.task;
      if (!t || c.species !== 'human' || t.kind === 'war' || t.kind === 'defend') continue;
      // Time away from home, walking included: what a trip brings back is paid by the day.
      t.days = (t.days ?? 0) + days;
      if (t.kind === 'catch' && t.phase === 'go') {
        byId ??= new Map(world.creatures.map((o) => [o.id, o]));
        const sheep = byId.get(t.prey);
        const home = settlementById(world, c.home);
        const pen = home?.buildings.find((b) => b.id === t.pen);
        if (!sheep || sheep.pen !== undefined || !pen || t.days > 30) {
          c.state = 'work';
          c.prey = undefined;
          this.goHome(world, c, null);
          continue;
        }
        if (dist2(sheep, c.x, c.z) < 0.8) {
          // Caught: a rope round its neck, and it is led home to the pen.
          keepIn(sheep, pen, home);
          sheep.lead = c.id;
          sheep.state = 'wander';
          c.prey = undefined;
          c.state = 'work';
          const [x, z] = doorOf(pen, 0.4);
          this.send(world, c, 'herd', x, z, { pen: pen.id, fx: pen.x, fz: pen.z, home: true });
        }
        continue;
      }
      if (t.kind === 'hunt' && t.phase === 'go') {
        byId ??= new Map(world.creatures.map((o) => [o.id, o]));
        const prey = byId.get(t.prey);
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
      if (t.stuck === 2 && !t.detour) {
        // Blocked by water or a cliff: find a way round, over the land.
        const goalKey = Math.round(t.z) * world.width + Math.round(t.x);
        if (dead.has(goalKey) && world.day - dead.get(goalKey) < 5) {
          // Others found no way there just now: do not look again.
          t.detour = true;
          t.stuck = 4;
        } else if (searches <= 0) {
          continue;
        }
      }
      if (t.stuck === 2 && !t.detour) {
        searches--;
        t.detour = true;
        // A wall in the way: through the nearest gate that serves.
        const via = world.wallCells?.length ? gateRoute(world, c.x, c.z, t.x, t.z) : null;
        if (via) {
          t.stuck = 0;
          c.route = via;
          [c.tx, c.tz] = c.route.shift();
          continue;
        }
        const cells = findRoad(world, c.x, c.z, t.x, t.z, 8000);
        if (cells && cells.length > 1) {
          t.stuck = 0;
          c.route = cellsToPoints(world, cells).slice(1);
          c.route.push([t.x, t.z]);
          [c.tx, c.tz] = c.route.shift();
          continue;
        }
        dead.set(Math.round(t.z) * world.width + Math.round(t.x), world.day);
      }
      if (t.stuck > 3) {
        // The way is blocked: give up and try something else.
        c.task = null;
        c.act = null;
        c.route = null;
        c.inside = false;
        c.state = 'work';
        c.tx = c.x;
        c.tz = c.z;
        c.pause = 0.5;
        continue;
      }
      if (c.pause > 0) continue;
      if (c.route?.length) continue;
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
        c.pause = t.short ? 1 : (WORK_DAYS[t.kind] ?? 2) * (0.6 + this.rand() * 0.9);
        // Home: indoors, out of sight, until they next go out.
        if (t.kind === 'home') c.inside = true;
        if (t.kind === 'tend') {
          const b = settlementById(world, c.home)?.buildings.find((o) => o.type === t.what && Math.abs(o.x - t.fx) < 0.01 && Math.abs(o.z - t.fz) < 0.01);
          if (b) b.tended = world.day;
        }
        c.act = t.kind === 'play' ? (this.rand() < 0.5 ? 'cheer' : 'idle') : t.kind === 'idle' || t.kind === 'visit' ? 'chat' : 'work';
        if (t.seat) {
          // On the bench, side by side, looking out.
          c.x = t.x;
          c.z = t.z;
          c.dir = t.face;
          c.act = this.rand() < 0.55 ? 'sitchat' : 'sit';
          c.pause *= 1.3;
        } else if (t.gx !== undefined) {
          // In a knot of people, facing the middle of it.
          c.dir = Math.atan2(t.gx - c.x, t.gz - c.z);
        } else if (t.kind === 'play') c.dir = this.rand() * Math.PI * 2;
        else if (t.fx !== undefined) c.dir = Math.atan2(t.fx - c.x, t.fz - c.z);
        // Drawing water or praying: a short stop, standing.
        if (t.kind === 'visit' && !t.seat && t.gx === undefined) c.act = t.what === 'chapel' || t.what === 'temple' ? 'idle' : 'chat';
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
    c.inside = false;
    if (!s) {
      c.task = null;
      return;
    }
    const season = Math.floor(describeDate(world.day).dayOfYear / (DAYS_PER_YEAR / 4));
    const rand = this.rand;
    const i = cellOf(world, t.x, t.z);
    // Days away: there and at work, and as long again to walk back.
    const away = Math.max(WORK_DAYS[t.kind] ?? 2, (t.days ?? 0) * 2 - (WORK_DAYS[t.kind] ?? 2));
    switch (t.kind) {
      case 'forage': {
        const q = t.quality ?? 1;
        const fresh = this.freshness(world, s, i);
        this.markPicked(world, s, i);
        this.goHome(world, c, { food: PER_DAY.forage * away * q * fresh * FORAGE_SEASON[season] * workBoost(world, s, 'forage') * (0.85 + rand() * 0.3) });
        return;
      }
      case 'fish': {
        const fresh = this.freshness(world, s, i);
        this.markPicked(world, s, i);
        this.goHome(world, c, { food: PER_DAY.fish * away * (0.5 + fresh * 0.5) * (season === 3 ? 0.6 : 1) * workBoost(world, s, 'fish') * (0.8 + rand() * 0.4) });
        return;
      }
      case 'farm':
        this.goHome(world, c, { food: PER_DAY.farm * away * FARM_SEASON[season] * workBoost(world, s, 'farm') * (0.85 + rand() * 0.3) });
        return;
      case 'wood': {
        const fi = cellOf(world, t.fx, t.fz);
        const have = world.flora[fi];
        if (have < 50) {
          this.goHome(world, c, { wood: PER_DAY.wood * away * 0.3 });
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
        this.goHome(world, c, { wood: PER_DAY.wood * away * workBoost(world, s, 'wood') * (0.85 + rand() * 0.3) });
        return;
      }
      case 'stone':
        this.goHome(world, c, { stone: PER_DAY.stone * away * Math.min(1, 0.35 + (t.quality ?? 1) * 0.65) * workBoost(world, s, 'stone') * (0.85 + rand() * 0.3) });
        return;
      case 'build': {
        const b = s.buildings[t.b];
        if (b?.upgrade) {
          const u = b.upgrade;
          u.built = Math.min(1, u.built + (WORK_DAYS.build / Math.max(1, u.work)) * (0.9 + rand() * 0.2));
          if (u.built >= 1) this.upgraded(world, sim, s, b);
        } else if (b && b.built < 1) {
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
      case 'herd': {
        // Back at the pen, or done grazing: the flock goes in, with milk and wool.
        const pen = s.buildings.find((o) => o.id === t.pen);
        if (pen) pen.tended = world.day;
        const flock = pen ? world.creatures.filter((o) => o.pen === pen.id).length : 0;
        if (pen && !t.home) {
          // Done grazing: the milk and wool go to the stores, and the flock is walked home.
          s.food += flock * 0.9 * away * (0.85 + rand() * 0.3);
          const [x, z] = doorOf(pen, 0.4);
          if (walkable(world, x, z)) {
            this.send(world, c, 'herd', x, z, { pen: pen.id, fx: pen.x, fz: pen.z, home: true });
            c.task.short = true;
            return;
          }
        }
        for (const o of world.creatures) if (o.pen === t.pen && o.lead === c.id) o.lead = undefined;
        this.goHome(world, c, null);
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
        const fx = f.x + 1.5;
        const fz = f.z + 1.5;
        const near = b.line ? distToWall(b, fx, fz) < 2.6 : Math.abs(Math.hypot(fx - b.x, fz - b.z) - b.ring) < 2.6;
        if (near) this.clearField(world, sim, f);
        else keep.push(f);
      }
      s.fields = keep;
    }
    // The castle takes the place of the old keep.
    if (b.type === 'castle') for (const old of s.buildings.filter((o) => o.type === 'keep')) this.removeBuilding(world, sim, s, old);
    // Better homes replace worse ones while everyone still has a roof. Farmsteads stay.
    if (def.grade !== undefined && !def.keep) {
      for (let k = 0; k < 2; k++) {
        const worse = s.buildings
          .filter((o) => o.built >= 1 && BUILDINGS[o.type].grade !== undefined && !BUILDINGS[o.type].keep && BUILDINGS[o.type].grade < def.grade)
          .sort((p, q) => BUILDINGS[p.type].grade - BUILDINGS[q.type].grade)[0];
        if (!worse || housing(s) - BUILDINGS[worse.type].homes < s.pop + 1) break;
        this.removeBuilding(world, sim, s, worse);
        s.wood += BUILDINGS[worse.type].wood * 0.3;
      }
    }
    if (rankOf(s) >= 2) this.layRoad(world, sim, s, b);
  }

  /** Buildings off the streets (a castle on its hill, a quarry, a mill) get a track to them. */
  layRoad(world, sim, s, b) {
    if (BUILDINGS[b.type].ring || b.type === 'campfire') return;
    if (!s.streets?.length) {
      const [x, z] = doorOf(b);
      this.path(world, sim, s, x, z, s.x, s.z);
      return;
    }
    const near = nearestOnStreets(s.streets, b.x, b.z);
    if (near && near.d < radiusOf(b) + 2.2) return;
    trackTo(world, s, b, sim);
  }

  /** A castle is made greater: a wider curtain wall, more towers. */
  upgraded(world, sim, s, b) {
    b.level = b.upgrade.level;
    b.r = castleRadius(b.level);
    delete b.upgrade;
    levelGround(world, b.x, b.z, b.r + 0.2, sim);
    claimGround(world, b, sim);
    world.record('building', `The castle at ${s.name} was made greater, fitting a realm of ${s.realmPop ?? s.pop}.`);
    sim?.emit('chronicle');
    sim?.emit('settlement', s);
  }

  /** A castle grows as its realm does, when the stores allow. */
  growCastle(world, s) {
    const castle = s.buildings.find((b) => b.type === 'castle' && b.built >= 1);
    if (!castle || castle.upgrade) return false;
    const level = castle.level ?? 1;
    const want = Math.max(1, Math.min(5, 1 + Math.floor((s.realmPop ?? s.pop) / 450)));
    if (want <= level) return false;
    const next = level + 1;
    const cost = { wood: 30 * next, stone: 150 * next };
    if (s.wood < cost.wood || s.stone < cost.stone) {
      s.wants = 'castle';
      s.wantsCost = cost;
      return true;
    }
    s.wood -= cost.wood;
    s.stone -= cost.stone;
    castle.upgrade = { level: next, built: 0, work: 150 * next };
    return true;
  }

  /** Yearly: a city takes the settlements about it under its rule; vassals of the fallen go free. */
  realm(world, sim, s) {
    // A great place emptied by war, plague or hunger dwindles to a lesser one.
    if (rankOf(s) >= 3 && s.pop < TIERS[s.tier].needs.pop * 0.35) {
      const was = TIERS[s.tier].name.toLowerCase();
      if (s.tier === Tier.KINGDOM) s.realm = undefined;
      s.tier = TIER_ORDER[TIER_ORDER.indexOf(s.tier) - 1];
      world.record('growth', `${s.name} dwindled from a ${was} to a ${TIERS[s.tier].name.toLowerCase()}, with only ${s.pop} people left.`);
      sim?.emit('chronicle');
    }
    const rank = rankOf(s);
    for (const o of world.settlements) {
      if (o.liege !== s.id) continue;
      if (o.tier === Tier.RUIN || rank < 4 || rankOf(o) >= rank) {
        o.liege = null;
        o.colours = undefined;
      }
    }
    if (rank >= 4 && !s.liege) {
      const reach = RULES.realmReach * (0.8 + trait(s, 'ambition') * 0.4);
      for (const o of world.settlements) {
        if (o === s || !o.settled || o.liege || o.tier === Tier.RUIN || rankOf(o) < 1 || rankOf(o) >= rank) continue;
        if (dist2(o, s.x, s.z) > reach ** 2) continue;
        // Never to an enemy in arms, nor while it fights a war of its own.
        if (atWar(world, s, o) || activeWars(world).some((w) => w.a === o.id || w.b === o.id)) continue;
        // A place swears only to its own people, or to a people its own call friends.
        if ((o.race ?? 'human') !== (s.race ?? 'human') && opinion(world, o.race, s.race) < 45) continue;
        // A city bows only to a kingdom far greater than itself, and an ambitious lord seldom.
        if (rankOf(o) >= 4) {
          if ((s.realmPop ?? s.pop) < o.pop * 1.6 || this.rand() > 0.35 * (1.2 - trait(o, 'ambition'))) continue;
          if (world.settlements.some((v) => v.liege === o.id)) continue;
        }
        // Each place swears to the nearest power.
        if (world.settlements.some((p) => p !== s && rankOf(p) >= Math.max(4, rankOf(o) + 1) && !p.liege && p.tier !== Tier.RUIN && dist2(p, o.x, o.z) < dist2(s, o.x, o.z))) continue;
        o.liege = s.id;
        world.record('kingdom', `${o.name} swore fealty to ${rank >= 5 ? `the ${s.realm ?? realmName(s)}` : s.name}.`);
        sim?.emit('chronicle');
      }
    }
    // A great sworn city, under an ambitious lord, may throw off its liege.
    const liege = s.liege ? settlementById(world, s.liege) : null;
    if (liege && rank >= 4 && !atWar(world, s, liege) && this.rand() < 0.02 * trait(s, 'ambition') * Math.min(2, s.pop / Math.max(1, liege.pop))) {
      s.liege = null;
      s.colours = undefined;
      world.record('war', `${s.name} threw off its oath to ${rankOf(liege) >= 5 ? `the ${liege.realm ?? realmName(liege)}` : liege.name}.`);
      const top = crownOf(world, liege, (id) => settlementById(world, id));
      this.war.declare(world, sim, top, s, 0.5, true, ' to bring the rebels back to heel');
    }
    const vassals = world.settlements.filter((o) => o.liege === s.id);
    s.vassals = vassals.length;
    s.realmPop = s.pop + vassals.reduce((n, o) => n + o.pop, 0);
    // The realm flies one banner.
    if (rank >= 4 && !s.liege) {
      const byId = (id) => settlementById(world, id);
      const flag = bannerOf({ ...s, colours: undefined });
      for (const o of world.settlements) if (o.liege && crownOf(world, o, byId) === s) o.colours = flag;
    }
    if (!s.liege) s.colours = undefined;
    // A royal road to each sworn town, one a year.
    if (rank >= 4) {
      const unlinked = vassals.find((o) => !(s.linked ?? []).includes(o.id) && rankOf(o) >= 1);
      if (unlinked) roadBetween(world, s, unlinked, sim);
    }
    this.colonize(world, sim, s, vassals);
  }

  /**
   * A thriving town sends out settlers to found a new place on good land within its reach;
   * from a city or a kingdom, the new place is sworn to it from the start.
   */
  colonize(world, sim, s, vassals) {
    const rank = rankOf(s);
    if (rank < 3 || s.liege || s.famine) return;
    const rand = this.rand;
    const daughters = world.settlements.filter((o) => o.mother === s.id && o.tier !== Tier.RUIN).length;
    if (daughters >= 1 + rank) return;
    if (s.pop < (rank >= 4 ? 90 : 55) || s.food < s.pop * 150) return;
    if (rand() > 0.3 * (0.5 + trait(s, 'ambition'))) return;
    const reach = Math.min(RULES.realmReach * 0.6, 70 + rank * 25);
    const adults = world.creatures.filter((c) => c.home === s.id && isAdult(c) && c.id !== s.leader && c.task?.kind !== 'war');
    if (adults.length < 30) return;
    for (let k = 0; k < 6; k++) {
      const a = rand() * Math.PI * 2;
      const d = 55 + rand() * (reach - 55);
      const site = findHome(world, s.x + Math.cos(a) * d, s.z + Math.sin(a) * d, 18, rand, RULES.spacing, s.race);
      if (!site || Math.hypot(site.x - s.x, site.z - s.z) > reach + 20) continue;
      const n = 8 + Math.floor(rand() * 6);
      const band = adults.sort(() => rand() - 0.5).slice(0, n);
      const kids = world.creatures.filter((c) => c.home === s.id && !isAdult(c)).sort(() => rand() - 0.5).slice(0, Math.floor(n * 0.6));
      band.push(...kids);
      const food = Math.min(s.food * 0.15, band.length * 140);
      const wood = Math.min(s.wood * 0.25, 60);
      s.food -= food;
      s.wood -= wood;
      const child = foundSettlement(world, sim, site.x, site.z, band, rand, { from: s.name, food, wood });
      child.mother = s.id;
      child.stone = Math.min(s.stone * 0.15, 40);
      s.stone -= child.stone;
      if (rank >= 4) child.liege = s.id;
      for (const c of band) this.send(world, c, 'move', site.x + (rand() - 0.5) * 2, site.z + (rand() - 0.5) * 2);
      s.pop -= band.length;
      child.pop = band.length;
      world.record('settlement', `${styleOf(s)} sent ${band.length} settlers out from ${s.name} to found ${child.name}.`);
      sim?.emit('chronicle');
      return;
    }
  }

  /** Monthly: a vassal sends part of what it can spare to its liege. */
  tribute(world, s) {
    const liege = settlementById(world, s.liege);
    if (!liege || liege.tier === Tier.RUIN) {
      s.liege = null;
      return;
    }
    let paid = 0;
    // A greedy liege asks more.
    const share = 0.6 + trait(liege, 'greed') * 0.8;
    const spare = s.food - s.pop * 120;
    if (spare > 0) {
      const g = spare * 0.08 * share;
      s.food -= g;
      liege.food += g;
      paid += g;
    }
    for (const k of ['wood', 'stone']) {
      const g = Math.max(0, s[k] - 60) * 0.1 * share;
      s[k] -= g;
      liege[k] += g;
      paid += g;
    }
    s.paid = Math.round(paid);
  }

  /** Everyone gets a roof: people without one move into a house with room, near where they are. */
  house(world, s, people) {
    const room = new Map();
    for (const b of s.buildings) {
      const n = BUILDINGS[b.type].homes;
      if (!n || b.built < 1) continue;
      b.id ??= world.nextId++;
      room.set(b.id, { b, left: n });
    }
    const without = [];
    for (const c of people) {
      const r = c.house !== undefined ? room.get(c.house) : null;
      if (r && r.left > 0) r.left--;
      else without.push(c);
    }
    const free = [...room.values()].filter((r) => r.left > 0);
    for (const c of without) {
      let best = null;
      let bd = Infinity;
      for (const r of free) {
        if (r.left <= 0) continue;
        const d = dist2(r.b, c.x, c.z);
        if (d < bd) {
          bd = d;
          best = r;
        }
      }
      if (best) {
        best.left--;
        c.house = best.b.id;
      } else delete c.house;
    }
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
    // A flock without its pen goes back to the wild.
    if (b.type === 'pen') for (const o of world.creatures) if (o.pen === b.id) setFree(o);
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
    // Food goes to the granary or a barn, timber and stone to the square.
    let x = s.x;
    let z = s.z;
    const stores = carry?.food ? s.buildings.filter((b) => (b.type === 'storehouse' || b.type === 'barn') && b.built >= 1) : [];
    if (stores.length) {
      const b = stores.reduce((p, q) => (dist2(p, c.x, c.z) <= dist2(q, c.x, c.z) ? p : q));
      [x, z] = doorOf(b, 0.3);
    } else {
      const a = this.rand() * Math.PI * 2;
      const r = 0.9 + this.rand() * 0.9;
      x = s.x + Math.cos(a) * r;
      z = s.z + Math.sin(a) * r;
    }
    if (!walkable(world, x, z)) {
      x = s.x;
      z = s.z;
    }
    const kind = c.task?.kind ?? 'idle';
    this.send(world, c, kind, x, z);
    c.task.phase = 'return';
  }

  /** Daily: the life of each settlement. */
  tick(world, sim) {
    const rand = this.rand;
    if (world.day % 3 === 0) this.gather(world, sim);
    if (!world.settlements.length) return;
    if (world.day % DAYS_PER_YEAR === 0) relaxOpinions(world);
    rebuildWallMask(world);
    const byHome = new Map();
    // Kept animals by their owner, for the flocks.
    const kept = new Map();
    for (const c of world.creatures) {
      if (c.pen !== undefined && c.owner !== undefined) {
        let l = kept.get(c.owner);
        if (!l) kept.set(c.owner, (l = []));
        l.push(c);
      }
      if (c.home === undefined || c.home === null) continue;
      let l = byHome.get(c.home);
      if (!l) byHome.set(c.home, (l = []));
      l.push(c);
    }
    const season = Math.floor(describeDate(world.day).dayOfYear / (DAYS_PER_YEAR / 4));
    // The land feeds only so many: as the world fills, families are smaller.
    let everyone = 0;
    for (const l of byHome.values()) everyone += l.length;
    const room = Math.max(0.04, 1 - (everyone / peopleCap(world)) ** 2);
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
        } else if (world.day - s.founded > 300 || (world.day - s.founded > 60 && !people.some((c) => c.task?.kind === 'move' && !c.task.stuck))) {
          // Nobody is still on the way.
          // They could not get there: make do wherever the band has reached.
          const cx = people.reduce((a, c) => a + c.x, 0) / people.length;
          const cz = people.reduce((a, c) => a + c.z, 0) / people.length;
          const site = findHome(world, cx, cz, 10, rand, 28, s.race);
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
      s.radius = Math.max(stage.radius[0] + Math.sqrt(s.pop) * stage.radius[1], builtReach(s) + 2);
      // Villages and up are planned: streets first (older worlds get theirs now).
      if (rankOf(s) >= 2 && !s.streets) layoutStreets(world, s, rand, sim, this);
      const standing = {};
      for (const b of s.buildings) if (b.built >= 1) standing[b.type] = (standing[b.type] ?? 0) + 1;
      const count = (t) => standing[t] ?? 0;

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
        // Rations are cut first; only a long hunger kills, the old and the young soonest.
        s.hungry = (s.hungry ?? 0) + 1;
        const risk = Math.max(0, s.hungry - RULES.hungerDays) * RULES.starve;
        if (risk > 0) {
          const starved = people.filter((c) => rand() < risk * (isAdult(c) && c.age < elderAge(c) ? 1 : 2.5));
          if (starved.length) killWhere(world, sim, (c) => starved.includes(c), 'starved');
        }
      } else {
        s.hungry = Math.max(0, (s.hungry ?? 0) - 2);
        if (s.famine && s.food > s.pop * 20) s.famine = false;
      }
      // Sickness and mishaps: rare, worse where people are crowded, better with clean water.
      if (rand() < 0.2) {
        const crowded = s.pop > housing(s) ? 1.8 : 1;
        const water = count('well') || count('fountain') ? 0.7 : 1;
        // Big places breed sickness: towns and cities lose more than villages.
        const p = RULES.sickness * 5 * crowded * water * (1 + s.pop / 250);
        const sick = people.filter((c) => rand() < p * (c.age < 5 * DAYS_PER_YEAR ? 2.5 : c.age > elderAge(c) ? 2 : 1));
        if (sick.length) killWhere(world, sim, (c) => sick.includes(c), 'sickness');
      }

      // Old leaders die; their heir, or the eldest, takes their place.
      const leader = people.find((c) => c.id === s.leader);
      if (!leader && adults.length) {
        const old = s.ruler;
        const oldStyle = old ? styleOf(s) : null;
        const [next, sameHouse] = chooseHeir(s, adults);
        s.leader = next.id;
        crown(s, next, rand, sameHouse ? old.house : null);
        const rank = rankOf(s);
        if (rank >= 5) {
          s.ruler.regnal = regnalName(s, next.name);
          const how = describeTraits(s.ruler.traits);
          const kin = next.parent === old?.id ? (isWoman(next) ? 'daughter' : 'son') : 'kin';
          world.record('kingdom', sameHouse
            ? `${oldStyle} died. The crown passed to ${old.woman ? 'her' : 'his'} ${kin}, ${styleOf(s)}${how ? `: ${how}` : ''}.`
            : `${oldStyle ?? 'The old ruler'} died${old?.house ? `, the last of the House of ${old.house}` : ''}. ${styleOf(s)} took the crown, the first of the House of ${s.ruler.house}${how ? `: ${how}` : ''}.`);
          sim?.emit('chronicle');
        } else if (rank >= 2) {
          const how = describeTraits(s.ruler.traits);
          const title = (rulerTitle(s, rank) ?? stage.title).toLowerCase();
          world.record('leader', `${next.name} became ${title} of ${s.name}${how ? `: ${how}` : ''}.`);
          sim?.emit('chronicle');
        }
      }

      // Stores only hold so much: food spoils, timber rots, stone is left where it lies.
      // Flocks: lambs in spring, mutton when the pen is full or the stores run low.
      this.flocks(world, sim, s, season, rand, kept.get(s.id) ?? []);
      s.food = Math.min(s.food, Math.max(600, s.pop * 200) + count('storehouse') * 500 + count('barn') * 400);
      s.wood = Math.min(s.wood, 80 + s.pop * 6 + count('storehouse') * 40);
      s.stone = Math.min(s.stone, stage.stoneCap ? stage.stoneCap + s.pop * 4 : 0);
      // A pious ruler fills the shrines; a worldly one leaves them half empty.
      s.faith = s.buildings.reduce((n, b) => n + (b.built >= 1 && isTended(world, b) ? BUILDINGS[b.type].faith ?? 0 : 0), 0) * (0.7 + trait(s, 'piety') * 0.6);

      const homes = housing(s);
      const foodDays = s.food / Math.max(1, s.pop);
      // Children, when there is food and room.
      const tavern = s.buildings.some((b) => b.type === 'tavern' && b.built >= 1 && isTended(world, b));
      // Town families are smaller than country ones.
      // As the land fills, the big places stop growing first; villages still have children.
      const crowd = rankOf(s) >= 3 ? room : Math.sqrt(room);
      const births = (RULES.birth * crowd * raceOf(s).birth * (count('well') || count('fountain') ? 1.15 : 1) * (tavern ? 1.15 : 1)) / (1 + s.pop / 500);
      if (foodDays > RULES.birthFood * (1 + Math.max(0, rankOf(s)) * 0.45) && s.pop < homes && kids < adults.length * 1.2 && rand() < adults.length * births) {
        const mother = adults[Math.floor(rand() * adults.length)];
        const child = spawnCreature(world, 'human', mother.x + (rand() - 0.5) * 0.4, mother.z + (rand() - 0.5) * 0.4, rand, { race: s.race ?? 'human' });
        if (child) {
          child.age = 0;
          child.home = s.id;
          // Families: a child of the ruler's house, now and then, or of its mother's.
          const ruler = s.ruler && people.find((c) => c.id === s.ruler.id);
          const royal = ruler && isAdult(ruler) && ruler.age < elderAge(ruler) && rand() < 0.22;
          child.parent = royal ? ruler.id : mother.id;
          const house = royal ? ruler.house : mother.house;
          if (house) child.house = house;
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
      // Once a year, at its own time: roads to the neighbours, and who rules whom.
      const yearly = (world.day + s.id * 37) % DAYS_PER_YEAR === 0;
      if (yearly) this.realm(world, sim, s);
      if (yearly) this.borders(world, sim, s);
      if (yearly && rankOf(s) >= 3) this.outgrowWalls(world, sim, s);
      if (rankOf(s) >= 2 && (world.day + s.id * 37) % Math.floor(DAYS_PER_YEAR / 2) === 0) roadToNeighbour(world, s, sim);
      if (s.liege && (world.day + s.id) % 30 === 0) this.tribute(world, s);
      if ((world.day + s.id) % 5 === 0) this.house(world, s, people);
      // Full, with no room left for another house: some families go and found a new place.
      const boxedIn = s.pop + 1 >= homes && HOMES[Math.max(0, rankOf(s))].every((t) => s.blocked?.[t] !== undefined && world.day - s.blocked[t] < 90);
      if ((s.pop > stage.split || (boxedIn && s.pop >= 24)) && rand() < 0.01 * (0.6 + trait(s, 'ambition') * 0.8)) this.split(world, sim, s, adults, rand);
      // Hunger drives families away to try their luck elsewhere; faith keeps some at home.
      else if (s.famine && adults.length >= 6 && rand() < (0.014 + trait(s, 'cruelty') * 0.012) / (1 + s.faith * 0.5)) this.split(world, sim, s, adults, rand, true);

      // Elves live among the trees and do not clear them.
      if (world.day % 20 === 0 && raceOf(s).clears) this.clearLand(world, sim, s);

      // Forget foraging spots that have grown back.
      if (world.day % 30 === 0) s.picked = s.picked.filter((e) => world.day - e[1] < 80);

      // Give idle people something to do.
      for (const c of people) {
        if (!c.task && c.pause <= 0) this.assign(world, s, c, rand);
      }
    }
    this.war.tick(world, sim, this);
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
      kingdom: `${s.name} became the seat of the ${realmName(s)}, ruling ${s.vassals ?? 0} settlements about it.`,
    }[tier] ?? `The ${was} at ${s.name} grew into a ${now.name.toLowerCase()}.`;
    world.record(tier === 'kingdom' ? 'kingdom' : 'growth', line);
    if (tier === 'kingdom') {
      s.realm = realmName(s);
      s.proclaimed = world.day;
      if (s.ruler) {
        const ruler = world.creatures.find((c) => c.id === s.ruler.id);
        if (ruler) ruler.house ??= ruler.name;
        s.ruler.house ??= ruler?.house ?? s.ruler.name;
        s.ruler.regnal = regnalName(s, s.ruler.name);
        world.record('kingdom', `${s.ruler.name} of the House of ${s.ruler.house} was crowned: ${styleOf(s)}.`);
      }
    }
    // The world's age is the age of its most advanced people.
    const ERAS = ['Tribal age', 'Early kingdom age', 'Medieval age'];
    if (ERAS.indexOf(now.era) > ERAS.indexOf(world.era ?? ERAS[0])) {
      world.era = now.era;
      world.record('era', `The world enters the ${now.era.toLowerCase()}: ${s.name} leads the way.`);
    }
    const rank = rankOf(s);
    if (rank === 2 && !s.streets) layoutStreets(world, s, this.rand, sim, this);
    if (rank === 2) roadToNeighbour(world, s, sim);
    // Towns cobble the square and main streets; cities their lanes too.
    if (rank >= 3) {
      paveSquare(world, s, sim);
      for (const st of s.streets ?? []) if (st.kind === 'main' || (rank >= 4 && st.kind === 'lane')) paveStreet(world, st, sim, true);
    }
    sim?.emit('chronicle');
    sim?.emit('settlement', s);
  }

  /** A market evens out stores with neighbours: food to the hungry, timber and stone to builders. */
  trade(world, sim, s) {
    const market = s.buildings.find((b) => b.type === 'market' && b.built >= 1);
    if (!market || !isTended(world, market)) return;
    const reachTo = s.buildings.some((b) => b.type === 'stable' && b.built >= 1) ? 320 : 160;
    // No trade with a people one is hostile to; trade with another people warms them both.
    const near = world.settlements.filter((o) => o !== s && o.settled && o.tier !== Tier.RUIN && dist2(o, s.x, s.z) < reachTo * reachTo && opinion(world, o.race, s.race) > -25);
    if (!near.length) return;
    let traded = 0;
    for (const o of near) {
      if ((o.race ?? 'human') !== (s.race ?? 'human')) shiftOpinion(world, s.race, o.race, 0.08 * (1.2 - trait(s, 'greed') * 0.4), sim);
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
      // Wanderers join their own people, or a people who are friends to theirs.
      const near = world.settlements.find((s) => s.tier !== Tier.RUIN && dist2(s, c.x, c.z) < (s.radius + 6) ** 2 && ((s.race ?? 'human') === (c.race ?? 'human') || opinion(world, s.race, c.race) >= 45));
      if (near) {
        c.home = near.id;
        c.task = null;
        used.add(c);
        continue;
      }
      const group = homeless.filter((o) => !used.has(o) && (o.race ?? 'human') === (c.race ?? 'human') && dist2(o, c.x, c.z) < r2);
      if (group.length < 2) continue;
      const cx = group.reduce((a, o) => a + o.x, 0) / group.length;
      const cz = group.reduce((a, o) => a + o.z, 0) / group.length;
      const site = findHome(world, cx, cz, 6, this.rand, RULES.spacing, c.race);
      if (!site) continue;
      for (const o of group) used.add(o);
      const s = foundSettlement(world, sim, site.x, site.z, group, this.rand);
      settle(world, sim, s, group);
      sim?.emit('settlement', s);
    }
  }

  /** Decide what to build next. */
  plan(world, sim, s, homes, rand) {
    if (rankOf(s) >= 5 && this.growCastle(world, s)) return;
    const building = s.buildings.filter((b) => b.built < 1 || b.upgrade).length;
    if (building >= 1 + Math.floor(s.pop / 25)) return;
    const type = this.choose(s, homes, rand, world.day);
    if (!type) {
      s.wants = null;
      return;
    }
    // Not yet the timber or stone for even the plainest: no need to look for ground.
    const def = BUILDINGS[type];
    if (s.wood < def.wood || s.stone < def.stone) {
      s.wants = type;
      s.wantsCost = { wood: def.wood, stone: def.stone };
      return;
    }
    const site = findSite(world, s, type, rand, sim, this);
    if (!site) {
      s.wants = null;
      // It will not fit for now: try other things before this again.
      s.blocked = { ...(s.blocked?.type ? {} : s.blocked), [type]: world.day };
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
    site.id = world.nextId++;
    s.buildings.push(site);
    if (rankOf(s) >= 2 && !BUILDINGS[type].ring) levelGround(world, site.x, site.z, radiusOf(site) + 0.2, sim);
    claimGround(world, site, sim);
    sim?.emit('settlement', s);
  }

  /** The next thing a settlement wants: a home if crowded, else what its stage calls for, else better homes. */
  choose(s, homes, rand, day) {
    const rank = rankOf(s);
    const pop = s.pop;
    const have = (t) => s.buildings.reduce((n, b) => n + (b.type === t ? 1 : 0), 0);
    const homeTypes = HOMES[Math.max(0, rank)];
    // A site that would not fit is not tried again for a while: homes after a few days, the rest after a season.
    const blocked = (t) => s.blocked?.[t] !== undefined && day - s.blocked[t] < 90;
    const roomFor = homeTypes.filter((t) => !(s.blocked?.[t] !== undefined && day - s.blocked[t] < 12));
    const pick = () => (roomFor.length ? roomFor[Math.floor(rand() * roomFor.length)] : null);
    let wish = null;
    for (const [t, min, max, n, atPop] of WISHES) {
      if (rank < min || rank > max || pop < atPop || blocked(t)) continue;
      if (ownType(s, t) !== t) continue;
      if (t === 'palisade' && have('walls')) continue;
      if (have(t) < n(pop)) {
        wish = t;
        break;
      }
    }
    // Crowded: mostly homes, but the town still gets what its stage needs.
    if (pop + 1 >= homes) return wish && (rand() < 0.35 || !roomFor.length) ? wish : pick();
    if (wish) return wish;
    // Better homes, a few at a time, when stores allow.
    const below = UPGRADE_BELOW[Math.max(0, rank)];
    const old = s.buildings.some((b) => b.built >= 1 && BUILDINGS[b.type].grade !== undefined && !BUILDINGS[b.type].keep && BUILDINGS[b.type].grade < below);
    // Not many more homes than people need, even when rebuilding.
    if (old && s.wood > 50 && homes < pop * 1.5 + 10) return pick();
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
    const want = Math.ceil(s.pop / ((TIERS[s.tier] ?? TIERS.hamlet).fieldsPer || 6));
    if (s.fields.length >= want || world.day % 5) return;
    const W = world.width;
    // From the village on, fields lie in a patchwork about the farmsteads, a hedge between each.
    const farms = rankOf(s) >= 2 ? s.buildings.filter((b) => b.type === 'farmhouse' && b.built >= 1) : [];
    for (let k = 0; k < 30; k++) {
      let fx;
      let fz;
      if (farms.length) {
        const f = farms[Math.floor(rand() * farms.length)];
        fx = Math.round(f.x) - 1 + (Math.floor(rand() * 7) - 3) * 4;
        fz = Math.round(f.z) - 1 + (Math.floor(rand() * 7) - 3) * 4;
        // Out away from the town, not back into it.
        if (Math.hypot(fx + 1.5 - s.x, fz + 1.5 - s.z) < Math.hypot(f.x - s.x, f.z - s.z) - 2) continue;
      } else {
        const a = rand() * Math.PI * 2;
        const r = s.radius * 0.55 + rand() * 6;
        fx = Math.round(s.x + Math.cos(a) * r) - 1;
        fz = Math.round(s.z + Math.sin(a) * r) - 1;
      }
      if (!inTerritory(world, s, fx + 1.5, fz + 1.5, 3)) continue;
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
          if (world.surface[i] & (Surface.BUILT | Surface.FIELD | Surface.LAVA) || (inside && world.surface[i] & Surface.ROAD)) ok = false;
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
    unfield(world, sim, f);
  }

  /** A crowded settlement sends a band off to start again elsewhere. */
  /**
   * Once a year: neighbours of another people rub along or rub each other up the
   * wrong way. Lands that crowd each other breed ill will, the more so under a
   * cruel or ambitious ruler; a kindly one makes friends.
   */
  borders(world, sim, s) {
    const mine = s.race ?? 'human';
    const reach = workRange(s) * 2.5 + 40;
    for (const o of world.settlements) {
      if (o === s || !o.settled || o.tier === Tier.RUIN || (o.race ?? 'human') === mine) continue;
      const d = Math.hypot(o.x - s.x, o.z - s.z);
      if (d > reach) continue;
      const crowd = 1 - d / reach;
      const temper = trait(s, 'cruelty') * 1.2 + trait(s, 'ambition') * 0.6 - 0.75;
      shiftOpinion(world, mine, o.race, -crowd * (0.6 + temper), sim);
    }
  }

  /**
   * A town that has spread well past its walls pulls them down, once it can pay
   * for new ones; the new walls go round the town as it now stands.
   */
  outgrowWalls(world, sim, s) {
    const wall = s.buildings.find((b) => b.type === 'walls' && b.line && b.built >= 1);
    if (!wall) return;
    const homes = s.buildings.filter((b) => BUILDINGS[b.type].homes > 0 && BUILDINGS[b.type].zone !== 'farm' && b.built >= 1);
    if (homes.length < 12) return;
    const outside = homes.filter((b) => !insidePolygon(wall.line, b.x, b.z)).length;
    if (outside / homes.length < 0.4) return;
    // Room for the new walls' stone, at least as much again as the old ones took.
    if (s.stone < (wall.cost?.stone ?? 200) * 1.6) return;
    this.removeBuilding(world, sim, s, wall);
    world.record('growth', `${s.name} has outgrown its walls, and pulls them down to build further out.`);
    sim?.emit('chronicle');
  }

  split(world, sim, s, adults, rand, hungry = false) {
    if (adults.length < (hungry ? 6 : 10)) return;
    const a = rand() * Math.PI * 2;
    const d = 60 + rand() * 70;
    const site = findHome(world, s.x + Math.cos(a) * d, s.z + Math.sin(a) * d, 14, rand, RULES.spacing, s.race);
    if (!site) return;
    const n = Math.min(adults.length - (hungry ? 3 : 4), 4 + Math.floor(rand() * 4));
    const band = adults.filter((c) => c.id !== s.leader && c.task?.kind !== 'war').sort(() => rand() - 0.5).slice(0, n);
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
    for (const o of world.settlements) if (o.liege === s.id) o.liege = null;
    s.liege = null;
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
    c.state = 'work';
    c.pause = 0;
    c.act = null;
    c.inside = false;
    if (world.hurry) {
      // Running through the years: there at once, with the days the walk would take.
      c.task.days = Math.hypot(x - c.x, z - c.z) / 0.5;
      c.x = c.tx = x;
      c.z = c.tz = z;
      c.route = null;
      return;
    }
    // In a planned place, people keep to the streets.
    const s = settlementById(world, c.home);
    let route = s && rankOf(s) >= 2 ? routeThrough(s, c.x, c.z, x, z) : null;
    // Walls are passed only at the gates.
    if (world.wallCells?.length) {
      const legs = route?.length > 1 ? route : [[x, z]];
      let px = c.x;
      let pz = c.z;
      for (const [qx, qz] of legs) {
        if (crossesWall(world, px, pz, qx, qz)) {
          route = gateRoute(world, c.x, c.z, x, z);
          break;
        }
        px = qx;
        pz = qz;
      }
    }
    if (route?.length > 1) {
      [c.tx, c.tz] = route.shift();
      c.route = route;
    } else {
      c.route = null;
      c.tx = x;
      c.tz = z;
    }
  }

  /** Daily: each pen's flock is bred, culled for meat, and wants a shepherd now and then. */
  flocks(world, sim, s, season, rand, owned = null) {
    const pens = s.buildings.filter((b) => b.type === 'pen' && b.built >= 1);
    const all = (owned ?? world.creatures).filter((o) => o.owner === s.id && o.pen !== undefined);
    for (const o of all) if (!pens.some((b) => b.id === o.pen)) setFree(o);
    if (!pens.length) return;
    const foodDays = s.food / Math.max(1, s.pop);
    for (const pen of pens) {
      pen.id ??= world.nextId++;
      const flock = all.filter((o) => o.pen === pen.id);
      for (const o of flock) keepIn(o, pen, s);
      // A new pen is stocked: wild sheep are caught if there are any about,
      // and if not, a few are brought from elsewhere.
      if (flock.length < 2 && !pen.stocked) {
        const wild = world.creatures.some((o) => o.species === 'sheep' && o.pen === undefined && dist2(o, pen.x, pen.z) < 40 * 40);
        if (!wild || world.day - (pen.since ?? (pen.since = world.day)) > 120) {
          for (let k = 0; k < 3; k++) {
            const a = rand() * Math.PI * 2;
            const lamb = spawnCreature(world, 'sheep', pen.x + Math.cos(a) * 0.5, pen.z + Math.sin(a) * 0.5, rand);
            if (lamb) keepIn(lamb, pen, s);
          }
          pen.stocked = true;
        }
      } else if (flock.length >= 2) pen.stocked = true;
      pen.wantsCatch = flock.length < 2 && !pen.stocked;
      // Out to graze every week or so.
      pen.wantsHerd = flock.length > 0 && !flock.some((o) => o.lead !== undefined) && !(world.day - (pen.tended ?? -1e9) < 6);
      // Lambs come in spring, while there is room.
      if (season === 0 && flock.length >= 2 && flock.length < PEN_FLOCK && rand() < flock.length / 60) {
        const lamb = spawnCreature(world, 'sheep', pen.x + (rand() - 0.5), pen.z + (rand() - 0.5), rand);
        if (lamb) {
          lamb.age = 0;
          keepIn(lamb, pen, s);
          sim?.emit('birth', { creature: lamb });
        }
      }
      // The old, or one too many, or when the stores run low, go for mutton.
      const cull = flock.length > PEN_FLOCK || (flock.length > 3 && foodDays < 25 && rand() < 0.05) || (flock.length > 2 && season === 3 && rand() < 0.01);
      if (cull) {
        const o = flock.reduce((a, b) => (a.age > b.age ? a : b));
        killWhere(world, sim, (x) => x === o, 'slaughtered');
        s.food += YIELD.sheep;
      }
    }
  }

  /** Take a flock out to graze, or go and catch a wild sheep for an empty pen. */
  herd(world, s, c, pen, range, rand) {
    if (pen.wantsCatch) {
      let best = null;
      let bd = (range + 12) ** 2;
      for (const o of world.creatures) {
        if (o.species !== 'sheep' || o.pen !== undefined) continue;
        const d = dist2(o, pen.x, pen.z);
        if (d < bd && !world.creatures.some((h) => h.task?.prey === o.id)) {
          bd = d;
          best = o;
        }
      }
      if (!best) return false;
      this.send(world, c, 'catch', best.x, best.z, { prey: best.id, pen: pen.id });
      c.state = 'chase';
      c.prey = best.id;
      return true;
    }
    // Pasture: open grass a little way off, not fields or streets.
    for (let k = 0; k < 24; k++) {
      const a = rand() * Math.PI * 2;
      const d = 6 + rand() * Math.min(14, range);
      const x = pen.x + Math.cos(a) * d;
      const z = pen.z + Math.sin(a) * d;
      if (!walkable(world, x, z)) continue;
      const i = cellOf(world, x, z);
      if (world.surface[i] & (Surface.FIELD | Surface.BUILT | Surface.ROAD)) continue;
      const b = world.biome[i];
      if (b !== Biome.GRASSLAND && b !== Biome.HILLS && b !== Biome.TUNDRA) continue;
      if (crossesWall(world, pen.x, pen.z, x, z)) continue;
      // The flock follows the shepherd out to the grass, and back after.
      this.send(world, c, 'herd', x, z, { pen: pen.id, fx: x, fz: z });
      for (const o of world.creatures) if (o.pen === pen.id) o.lead = c.id;
      pen.wantsHerd = false;
      return true;
    }
    pen.tended = world.day;
    return false;
  }

  /** Choose today's job for one person. */
  assign(world, s, c, rand) {
    const range = workRange(s);
    const house = c.house !== undefined ? s.buildings.find((b) => b.id === c.house && b.built >= 1) : null;
    // A monster about: stay indoors until it has gone.
    if (c.afraid > world.day && house) return this.goIn(world, c, house);
    if (!isAdult(c)) {
      // Children play about their own door or in the square, and go home in between.
      if (house && (rand() < 0.35 || dist2(house, c.x, c.z) > 64)) return this.goIn(world, c, house);
      const base = house && rand() < 0.85 ? house : null;
      const a = rand() * Math.PI * 2;
      const r = base ? radiusOf(base) + 0.6 + rand() * 1.4 : 0.8 + rand() * 2.5;
      const x = (base ?? s).x + Math.cos(a) * r;
      const z = (base ?? s).z + Math.sin(a) * r;
      if (walkable(world, x, z)) this.send(world, c, 'play', x, z);
      else c.pause = 1;
      return;
    }
    const foodDays = s.food / Math.max(1, s.pop);
    const open = [];
    s.buildings.forEach((b, k) => (b.built < 1 || b.upgrade) && open.push(k));
    // Of a few, the nearest: people work near where they are.
    const near = (list, at) => {
      let best = -1;
      let bd = Infinity;
      for (let k = 0; k < Math.min(3, list.length); k++) {
        const j = list[Math.floor(rand() * list.length)];
        const d = dist2(at(j), c.x, c.z);
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      return best;
    };
    const site = open.length ? near(open, (k) => s.buildings[k]) : -1;
    const def = s.wants ? BUILDINGS[s.wants] : null;
    // Pens whose flock wants taking out to graze, or filling.
    const pens = s.buildings.filter((b) => b.type === 'pen' && b.built >= 1);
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
      herd: Math.min(2, pens.filter((b) => b.wantsHerd).length * 0.8),
      rest: c.age > elderAge(c) ? 3.5 : hungry ? 0.4 : 1.4,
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
      if (b.line) {
        // Walls go up all the way round: work at some stretch of them, on the inside.
        const N = b.line.length;
        for (let k = 0; k < 6; k++) {
          const j = Math.floor(rand() * N);
          if (b.skip?.[j]) continue;
          const [ax, az] = b.line[j];
          const [bx, bz] = b.line[(j + 1) % N];
          const t = rand();
          const fx = ax + (bx - ax) * t;
          const fz = az + (bz - az) * t;
          const d = Math.hypot(fx - s.x, fz - s.z) || 1;
          const x = fx + ((s.x - fx) / d) * 0.8;
          const z = fz + ((s.z - fz) / d) * 0.8;
          if (walkable(world, x, z)) return this.send(world, c, 'build', x, z, { b: site, fx, fz });
        }
      } else if (BUILDINGS[b.type].ring) {
        // Walls go up all the way round: work at some point along them.
        const fx = b.x + Math.cos(a) * b.ring;
        const fz = b.z + Math.sin(a) * b.ring;
        const x = b.x + Math.cos(a) * (b.ring - 0.7);
        const z = b.z + Math.sin(a) * (b.ring - 0.7);
        if (walkable(world, x, z)) return this.send(world, c, 'build', x, z, { b: site, fx, fz });
      } else {
        const rr = radiusOf(b) + 0.25;
        const x = b.x + Math.cos(a) * rr;
        const z = b.z + Math.sin(a) * rr;
        if (walkable(world, x, z)) return this.send(world, c, 'build', x, z, { b: site, fx: b.x, fz: b.z });
      }
      job = 'wood';
    }
    if (job === 'tend' && idle.length) {
      const b = idle.reduce((p, q) => (dist2(p, c.x, c.z) <= dist2(q, c.x, c.z) ? p : q));
      const [dx, dz] = doorOf(b, 0.3);
      const x = dx + (rand() - 0.5) * 0.4;
      const z = dz + (rand() - 0.5) * 0.4;
      if (walkable(world, x, z)) return this.send(world, c, 'tend', x, z, { what: b.type, fx: b.x, fz: b.z });
      b.tended = world.day;
    }
    if (job === 'herd') {
      const pen = pens.find((b) => b.wantsHerd);
      if (pen && this.herd(world, s, c, pen, range, rand)) return;
    }
    if (job === 'food' && this.findFood(world, s, c, range, rand)) return;
    if (job === 'wood' && this.findWork(world, s, c, 'wood', range, rand)) return;
    if (job === 'stone' && this.findWork(world, s, c, 'stone', range + 10, rand)) return;
    // Time off: a visit to the tavern, the market, the chapel or the well; the old sit in the square; most go home.
    const elder = c.age > elderAge(c);
    if (rand() < (elder ? 0.55 : 0.4) && this.sitDown(world, s, c, rand)) return;
    if (rand() < 0.45 && this.joinGroup(world, s, c, rand)) return;
    const haunts = s.buildings.filter((b) => b.built >= 1 && VISIT_WORDS[b.type]);
    if (haunts.length && rand() < (elder ? 0.45 : 0.3)) {
      const b = haunts[Math.floor(rand() * haunts.length)];
      const [dx, dz] = BUILDINGS[b.type].zone === 'square' ? [b.x + (rand() - 0.5) * 3, b.z + (rand() - 0.5) * 3] : doorOf(b, 0.5 + rand() * 0.8);
      const x = dx + (rand() - 0.5) * 0.8;
      const z = dz + (rand() - 0.5) * 0.8;
      if (walkable(world, x, z) && !covers(b, x, z)) return this.send(world, c, 'visit', x, z, { what: b.type, fx: b.x, fz: b.z });
    }
    if (house && !(elder && rand() < 0.4)) return this.goIn(world, c, house);
    // No roof of their own yet, or old and sitting out: about the hearth or the square.
    const a = rand() * Math.PI * 2;
    const rr = 0.9 + rand() * (1.5 + Math.sqrt(s.pop) * 0.5);
    const x = s.x + Math.cos(a) * rr;
    const z = s.z + Math.sin(a) * rr;
    if (this.joinGroup(world, s, c, rand, x, z)) return;
    if (walkable(world, x, z)) this.send(world, c, 'idle', x, z);
    else c.pause = 1;
  }

  /** A free seat on a bench by the fire, the well, the fountain or the tavern. */
  sitDown(world, s, c, rand) {
    const taken = (this.seats ??= new Map());
    if (taken.size > 4000) for (const [k, d] of taken) if (d < world.day) taken.delete(k);
    const places = s.buildings.filter((b) => b.built >= 1 && (b.type === 'campfire' || b.type === 'well' || b.type === 'fountain' || b.type === 'tavern' || b.type === 'market'));
    if (!places.length) return false;
    // Near home first, and where others already sit.
    for (let k = 0; k < 3; k++) {
      const b = places[Math.floor(rand() * places.length)];
      const seats = seatsOf(b).filter(([x, z, , key]) => !(taken.get(key) >= world.day) && walkable(world, x, z));
      if (!seats.length) continue;
      const [x, z, face, key] = seats[Math.floor(rand() * seats.length)];
      const what = b.type === 'campfire' ? 'fire' : b.type;
      this.send(world, c, 'visit', x, z, { what, seat: key, face, fx: b.x, fz: b.z });
      // Held for the walk there and the sitting.
      taken.set(key, world.day + Math.hypot(x - c.x, z - c.z) / 0.5 + WORK_DAYS.visit * 2.2 + 2);
      return true;
    }
    return false;
  }

  /** Stand and talk with others who have stopped nearby, or start a knot of people for others to join. */
  joinGroup(world, s, c, rand, x0 = null, z0 = null) {
    const groups = ((this.groups ??= new Map()).get(s.id) ?? []).filter((g) => g.until >= world.day && g.n < 6);
    this.groups.set(s.id, groups);
    let g = groups.length && (x0 === null || rand() < 0.7) ? groups[Math.floor(rand() * groups.length)] : null;
    if (!g) {
      if (x0 === null) {
        // Somewhere open near the middle: the square, or beside the fire.
        const a = rand() * Math.PI * 2;
        const r = 1.8 + rand() * (1.2 + Math.sqrt(s.pop) * 0.35);
        x0 = s.x + Math.cos(a) * r;
        z0 = s.z + Math.sin(a) * r;
        if (!walkable(world, x0, z0) || buildingAt(world, x0, z0)) return false;
      }
      g = { x: x0, z: z0, n: 0, until: world.day + WORK_DAYS.idle * 2.5 };
      groups.push(g);
    }
    // Round the middle, a little apart from the others.
    const a = rand() * Math.PI * 2;
    const x = g.x + Math.sin(a) * GROUP_R;
    const z = g.z + Math.cos(a) * GROUP_R;
    if (!walkable(world, x, z)) return false;
    g.n++;
    this.send(world, c, 'idle', x, z, { gx: g.x, gz: g.z });
    return true;
  }

  /** Home, through the front door. */
  goIn(world, c, house) {
    const [x, z] = doorOf(house, 0.15);
    if (!walkable(world, x, z)) {
      c.pause = 1;
      return;
    }
    this.send(world, c, 'home', x, z, { fx: house.x, fz: house.z });
  }

  findFood(world, s, c, range, rand) {
    // Fields first, then game, then the wild.
    if (s.fields.length && rand() < 0.75) {
      let f = s.fields[Math.floor(rand() * s.fields.length)];
      for (let k = 0; k < 2; k++) {
        const g = s.fields[Math.floor(rand() * s.fields.length)];
        if (dist2(g, c.x, c.z) < dist2(f, c.x, c.z)) f = g;
      }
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
        if ((o.species !== 'deer' && o.species !== 'sheep') || o.pen !== undefined) continue;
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
        // Stand on dry ground beside the work, somewhere one can walk to.
        const spot = this.standBy(world, x, z, s);
        if (!spot || !clearLine(world, s.x, s.z, spot.x, spot.z)) continue;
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

