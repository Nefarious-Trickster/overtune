// Phase 3 tests: people make camp, work, build, grow into villages, split,
// starve, lose homes to fire and keep it all through a save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World, Surface } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation, DAYS_PER_YEAR } from '../src/sim/simulation.js';
import { mulberry32 } from '../src/sim/rng.js';
import { LifeSystem, spawnCreature } from '../src/sim/life.js';
import { SettlementSystem, Tier, TIERS, TIER_ORDER, RULES, housing, foundSettlement, residents, buildingAt, growthNeeds, rankOf, hasBuilt, covers } from '../src/sim/settlements.js';

/** A round island of grass and woods in an empty sea, with a lake for fish. */
function island({ radius = 40, biome = Biome.GRASSLAND, flora = 120 } = {}) {
  const w = generateWorld({ seed: 'tribes', size: 'small', mode: 'blank' });
  const c = w.width / 2;
  for (let z = 0; z < w.depth; z++) {
    for (let x = 0; x < w.width; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d > radius) continue;
      const i = z * w.width + x;
      w.height[i] = 1.2 + (1 - d / radius) * 1.5;
      w.biome[i] = biome;
      const woods = biome === Biome.GRASSLAND && (x - c) > 8;
      if (woods) w.biome[i] = Biome.FOREST;
      w.flora[i] = biome === Biome.DESERT ? 0 : woods ? 220 : flora;
      w.maturity[i] = 255;
      w.temperature[i] = 150;
      w.moisture[i] = 150;
    }
  }
  return w;
}

function setup(world, seed = 3) {
  const rand = mulberry32(seed);
  const sim = new Simulation(world);
  const people = new SettlementSystem(rand);
  sim.systems.push(new LifeSystem(rand), people);
  return { sim, people, rand };
}

/** Run whole days, moving people in quarter-day steps between them. */
function run(sim, days) {
  for (let d = 0; d < days; d++) {
    for (let k = 0; k < 4; k++) for (const s of sim.systems) s.step?.(sim.world, 0.25, sim);
    sim.tick();
  }
}

function addPeople(world, n, x, z, rand) {
  const out = [];
  for (let k = 0; k < n; k++) out.push(spawnCreature(world, 'human', x + rand() * 2 - 1, z + rand() * 2 - 1, rand));
  return out;
}

test('wanderers who meet make camp, with a hearth on trodden ground', () => {
  const w = island();
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  addPeople(w, 3, c - 4, c, rand);
  run(sim, 4);
  assert.equal(w.settlements.length, 1);
  const s = w.settlements[0];
  assert.equal(s.tier, Tier.CAMP);
  assert.ok(s.name.length > 2);
  assert.ok(w.creatures.every((p) => p.home === s.id));
  const fire = s.buildings.find((b) => b.type === 'campfire');
  assert.ok(fire);
  assert.ok(w.surface[Math.round(fire.z) * w.width + Math.round(fire.x)] & Surface.BUILT);
  assert.ok(w.chronicle.some((e) => e.kind === 'settlement' && e.text.includes(s.name)));
});

test('a camp gathers food and wood and puts up tents', () => {
  const w = island();
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  addPeople(w, 4, c - 4, c, rand);
  run(sim, 4);
  const s = w.settlements[0];
  const food0 = s.food;
  s.wood = 0;
  run(sim, 150);
  assert.ok(s.food > food0 * 0.5, `food ${s.food}`);
  assert.ok(s.buildings.some((b) => b.type === 'tent' && b.built >= 1), 'a tent stands');
  assert.ok(housing(s) >= 3);
  // Felled trees are left to grow back.
  assert.ok(w.regrow.size > 0, 'trees were felled');
});

test('a fed and growing camp settles down as a hamlet of roundhouses with fields', () => {
  const w = island({ radius: 60 });
  const { sim, rand } = setup(w, 11);
  const c = w.width / 2;
  addPeople(w, 10, c - 4, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.food = 2000;
  s.wood = 120;
  run(sim, DAYS_PER_YEAR * 4);
  assert.ok(rankOf(s) >= 1, s.tier);
  assert.ok(w.chronicle.some((e) => e.kind === 'growth' && e.text.includes('hamlet')));
  assert.ok(s.buildings.some((b) => b.type === 'roundhouse' && b.built >= 1), 'a roundhouse stands');
  assert.ok(s.buildings.some((b) => b.type === 'storehouse'), 'a granary');
  assert.ok(s.fields.length > 0, 'fields');
  const f = s.fields[0];
  assert.ok(w.surface[(f.z + 1) * w.width + f.x + 1] & Surface.FIELD);
  assert.ok(s.pop > 10, `pop ${s.pop}`);
  // A house can be found by pointing at it.
  const house = s.buildings.find((b) => b.type !== 'campfire');
  assert.equal(buildingAt(w, house.x, house.z)?.building, house);
});

test('each stage asks for people, stores and buildings before the next', () => {
  const s = { tier: Tier.HAMLET, pop: 20, food: 2000, wood: 60, stone: 0, buildings: [] };
  assert.deepEqual(growthNeeds(s), { tier: 'village', missing: ['granary', 'standing stones'] });
  s.buildings.push({ type: 'storehouse', built: 1 }, { type: 'stones', built: 0.5 });
  assert.deepEqual(growthNeeds(s).missing, ['standing stones']);
  s.tier = Tier.TOWN;
  s.pop = 50;
  assert.deepEqual(growthNeeds(s).missing, ['90 people', '150 stone', 'market', 'windmill', 'chapel', 'palisade']);
  s.tier = Tier.CITY;
  assert.equal(growthNeeds(s), null);
  assert.deepEqual(TIER_ORDER.map((t) => TIERS[t].era), ['Tribal age', 'Tribal age', 'Early kingdom age', 'Early kingdom age', 'Medieval age']);
});

test('a well-supplied village builds what a town needs, rises, and lays roads', () => {
  const w = island({ radius: 70 });
  const { sim, rand } = setup(w, 4);
  const c = w.width / 2;
  addPeople(w, 30, c - 4, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.tier = Tier.VILLAGE;
  s.food = 9000;
  s.wood = 250;
  s.stone = 150;
  for (let y = 0; y < 14 && rankOf(s) < 3; y++) {
    s.stone = Math.max(s.stone, 120);
    s.wood = Math.max(s.wood, 120);
    // Keep the numbers up so the test does not wait on births.
    if (s.pop < 42) addPeople(w, 4, s.x + 2, s.z, rand).forEach((p) => p && (p.home = s.id));
    run(sim, DAYS_PER_YEAR);
  }
  assert.equal(s.tier, Tier.TOWN);
  for (const t of ['hall', 'well', 'smithy']) assert.ok(hasBuilt(s, t), t);
  assert.ok(w.chronicle.some((e) => e.text.includes('market town')));
  let roads = 0;
  for (let i = 0; i < w.surface.length; i++) if (w.surface[i] & Surface.ROAD) roads++;
  assert.ok(roads > 10, `roads ${roads}`);
  // Somebody has worked at the forge.
  assert.ok(s.buildings.some((b) => b.type === 'smithy' && b.tended !== undefined));
});

test('walls are rings: they stand where the ring runs, not in the middle', () => {
  const wall = { type: 'palisade', x: 50, z: 50, ring: 10 };
  assert.ok(covers(wall, 60, 50));
  assert.ok(covers(wall, 50, 40.2));
  assert.ok(!covers(wall, 50, 50));
  assert.ok(!covers(wall, 55, 50));
});

test('a crowded settlement sends a band to found a new home', () => {
  const w = island({ radius: 70 });
  const { sim, people, rand } = setup(w, 5);
  const c = w.width / 2;
  addPeople(w, 14, c - 20, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.food = 3000;
  const adults = residents(w, s).adults;
  people.split(w, sim, s, adults, rand);
  assert.equal(w.settlements.length, 2);
  const child = w.settlements[1];
  assert.equal(child.from, s.name);
  const band = w.creatures.filter((p) => p.home === child.id);
  assert.ok(band.length >= 4);
  run(sim, 120);
  assert.ok(child.settled, 'the band arrived and made camp');
  assert.ok(w.chronicle.some((e) => e.text.includes(`from ${s.name}`)));
});

test('with nothing to eat a camp starves and is abandoned', () => {
  const w = island({ radius: 30, biome: Biome.DESERT });
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  addPeople(w, 4, c, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.food = 0;
  const deaths = [];
  sim.on((type, d) => type === 'death' && deaths.push(d.cause));
  run(sim, 400);
  assert.ok(deaths.includes('starved'));
  assert.ok(w.chronicle.some((e) => e.kind === 'famine'));
  assert.ok(w.chronicle.some((e) => e.kind === 'ruin'));
  assert.ok(!w.creatures.some((p) => p.species === 'human'));
});

test('fire burns down homes and flood takes them', () => {
  const w = island();
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  addPeople(w, 3, c - 4, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  const tent = { type: 'tent', x: s.x + 2, z: s.z, rot: 0, built: 1 };
  const house = { type: 'cottage', x: s.x - 3, z: s.z + 1, rot: 0, built: 1 };
  s.buildings.push(tent, house);
  w.fires.set(Math.round(tent.z) * w.width + Math.round(tent.x), 1);
  const hi = Math.round(house.z) * w.width + Math.round(house.x);
  w.height[hi] = -1;
  run(sim, 12);
  assert.ok(!s.buildings.includes(tent), 'the tent burned');
  assert.ok(!s.buildings.includes(house), 'the house was flooded');
});

test('settlements and working people survive a save', () => {
  const w = island();
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  addPeople(w, 5, c - 4, c, rand);
  run(sim, 60);
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.settlements.length, 1);
  const a = w.settlements[0];
  const b = back.settlements[0];
  assert.equal(b.name, a.name);
  assert.equal(b.buildings.length, a.buildings.length);
  assert.equal(Math.round(b.food), Math.round(a.food));
  assert.deepEqual(back.creatures.map((p) => p.home), w.creatures.map((p) => p.home));
  assert.ok(back.nextId > b.id);
  // It carries on where it left off.
  const s2 = setup(back);
  run(s2.sim, 30);
  assert.ok(back.settlements[0].pop > 0);
});

test('worlds saved before people settled still load', () => {
  const w = new World(8, 8);
  const meta = w.meta();
  delete meta.settlements;
  w.applyMeta(meta);
  assert.deepEqual(w.settlements, []);
  assert.ok(RULES.adultAge > 0);
  void foundSettlement;
});
