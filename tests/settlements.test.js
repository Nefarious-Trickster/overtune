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
import { castleRadius, SettlementSystem, Tier, TIERS, TIER_ORDER, RULES, housing, foundSettlement, residents, buildingAt, growthNeeds, rankOf, hasBuilt, covers } from '../src/sim/settlements.js';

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
  // Once the camp ground is cleared, timber has to be fetched from the woods.
  run(sim, 20);
  s.wood = 0;
  let felled = 0;
  for (let d = 0; d < 150; d += 5) {
    run(sim, 5);
    felled = Math.max(felled, w.regrow.size);
  }
  assert.ok(s.food > food0 * 0.5, `food ${s.food}`);
  assert.ok(s.buildings.some((b) => b.type === 'tent' && b.built >= 1), 'a tent stands');
  assert.ok(housing(s) >= 3);
  // Felled trees are left to grow back.
  assert.ok(felled > 0, 'trees were felled');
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
  // A roundhouse stands, unless it has already grown on and replaced them.
  assert.ok(rankOf(s) >= 2 || s.buildings.some((b) => b.type === 'roundhouse' && b.built >= 1), `a roundhouse stands: ${s.tier} ${s.pop} ${s.buildings.map((b) => b.type)}`);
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
  s.pop = 200;
  s.food = 9000;
  s.stone = 400;
  s.vassals = 1;
  s.realmPop = 260;
  assert.deepEqual(growthNeeds(s).missing, ['keep', 'stone walls', 'great temple', '3 settlements sworn to it', '300 people in its realm']);
  s.tier = Tier.KINGDOM;
  assert.equal(growthNeeds(s), null);
  assert.deepEqual(TIER_ORDER.map((t) => TIERS[t].era), ['Tribal age', 'Tribal age', 'Early kingdom age', 'Early kingdom age', 'Medieval age', 'Medieval age']);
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
  run(sim, 240);
  assert.ok(child.settled, 'the band arrived and made camp');
  assert.ok(Math.hypot(child.x - s.x, child.z - s.z) > RULES.spacing * 0.8, 'far enough away to grow');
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

test('a village is laid out on streets, with houses facing them', () => {
  const w = island({ radius: 70 });
  const { sim, rand } = setup(w, 4);
  const c = w.width / 2;
  addPeople(w, 30, c - 4, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.tier = Tier.VILLAGE;
  s.food = 9000;
  s.wood = 400;
  s.stone = 100;
  run(sim, DAYS_PER_YEAR * 2);
  assert.ok(s.streets?.filter((st) => st.kind === 'main').length >= 2, 'main streets');
  // New houses stand beside a street with their doors toward it.
  const homes = s.buildings.filter((b) => ['cottage', 'longhouse', 'farmhouse'].includes(b.type));
  assert.ok(homes.length >= 2, `homes ${homes.length}`);
  for (const b of homes.filter((h) => h.type !== 'farmhouse')) {
    const door = [b.x + Math.sin(b.rot) * 2, b.z + Math.cos(b.rot) * 2];
    let near = Infinity;
    for (const st of s.streets) for (const [x, z] of st.pts) near = Math.min(near, Math.hypot(x - door[0], z - door[1]));
    assert.ok(near < 1.6, `door ${near.toFixed(2)} from a street`);
  }
  let paved = 0;
  for (let i = 0; i < w.surface.length; i++) if (w.surface[i] & Surface.ROAD) paved++;
  assert.ok(paved > 30, `street cells ${paved}`);
  // People live somewhere.
  assert.ok(w.creatures.filter((p) => p.home === s.id && p.house !== undefined).length > 10);
});

test('walls keep to their own ground: two neighbours never cross', async () => {
  const { wallLine, inTerritory } = await import('../src/sim/townplan.js');
  const w = island({ radius: 80 });
  const c = w.width / 2;
  const mk = (id, x, pop) => ({ id, x, z: c, tier: 'town', pop, buildings: [], settled: true });
  const a = mk(1, c - 14, 80);
  const b = mk(2, c + 14, 40);
  w.settlements.push(a, b);
  for (const s of [a, b]) for (let k = 0; k < 24; k++) s.buildings.push({ type: 'cottage', x: s.x + Math.cos(k) * (4 + k * 0.6), z: s.z + Math.sin(k) * (4 + k * 0.6), r: 1.1 });
  const la = wallLine(w, a, { margin: 2 });
  const lb = wallLine(w, b, { margin: 2 });
  for (const [x, z] of la.pts) assert.ok(!inTerritory(w, b, x, z, 0), 'a wall point on the neighbour\'s ground');
  for (const [x, z] of lb.pts) assert.ok(!inTerritory(w, a, x, z, 0));
  // The larger town reaches further.
  const reach = (s, l) => Math.max(...l.pts.map(([x, z]) => Math.hypot(x - s.x, z - s.z)));
  assert.ok(reach(a, la) >= reach(b, lb));
});

test('a city takes vassals, becomes a kingdom, and its castle grows with the realm', () => {
  const w = island({ radius: 90 });
  const { sim, people } = setup(w, 6);
  const c = w.width / 2;
  const town = (id, x, z, tier, pop) => ({ id, name: `P${id}`, x, z, tier, pop, food: 50000, wood: 2000, stone: 4000, buildings: [], fields: [], picked: [], settled: true, radius: 10 });
  const city = town(1, c, c, Tier.CITY, 400);
  const near = [town(2, c + 45, c, Tier.VILLAGE, 60), town(3, c - 45, c, Tier.TOWN, 90)];
  w.settlements.push(city, ...near);
  people.realm(w, sim, city);
  assert.equal(city.vassals, 2);
  assert.ok(near.every((o) => o.liege === city.id));
  assert.equal(city.realmPop, 550);
  assert.ok(w.chronicle.some((e) => e.kind === 'kingdom'));
  // Tribute flows to the liege.
  const before = city.food;
  people.tribute(w, near[0]);
  assert.ok(city.food > before);
  // The castle is raised to fit the realm, one level at a time.
  city.tier = Tier.KINGDOM;
  const castle = { type: 'castle', x: c, z: c - 20, rot: 0, built: 1, level: 1, r: castleRadius(1) };
  city.buildings.push(castle);
  assert.ok(people.growCastle(w, city));
  assert.equal(castle.upgrade.level, 2);
  castle.upgrade.built = 1;
  people.upgraded(w, sim, city, castle);
  assert.equal(castle.level, 2);
  assert.equal(castle.r, castleRadius(2));
  assert.ok(castleRadius(5) > castleRadius(1) * 1.8);
});

test('a finished wall stops walkers, who go round by a gate; buildings stay off it', async () => {
  const { wallLine, gatesOn, rebuildWallMask, crossesWall, gateRoute } = await import('../src/sim/townplan.js');
  const { walkable } = await import('../src/sim/life.js');
  const w = island({ radius: 80 });
  const c = w.width / 2;
  const s = { id: 1, x: c, z: c, tier: 'town', pop: 60, buildings: [], settled: true };
  for (let k = 0; k < 20; k++) s.buildings.push({ type: 'cottage', x: c + Math.cos(k) * (4 + k * 0.4), z: c + Math.sin(k) * (4 + k * 0.4), r: 1.1 });
  // A street out of town to the east.
  s.streets = [{ kind: 'main', pts: [[c, c], [c + 40, c]] }];
  const solids = s.buildings.map((b) => ({ x: b.x, z: b.z, r: b.r }));
  const line = wallLine(w, s, { margin: 2, solids });
  for (const b of solids) {
    for (let k = 0; k < line.pts.length; k++) {
      if (line.skip[k]) continue;
      const [ax, az] = line.pts[k];
      const [bx, bz] = line.pts[(k + 1) % line.pts.length];
      for (let t = 0; t <= 1; t += 0.05) assert.ok(Math.hypot(ax + (bx - ax) * t - b.x, az + (bz - az) * t - b.z) > b.r, 'the wall runs through a building');
    }
  }
  s.buildings.push({ type: 'walls', x: c, z: c, built: 1, line: line.pts, skip: line.skip, gates: gatesOn(line, s.streets) });
  w.settlements.push(s);
  rebuildWallMask(w);
  assert.ok(w.wallCells.length > 20);
  // Straight out to the north runs into the wall; the way round goes through the east gate.
  assert.ok(crossesWall(w, c, c, c, c - 30));
  assert.ok(!crossesWall(w, c, c, c + 30, c), 'the street passes through a gate');
  const via = gateRoute(w, c, c, c, c - 30);
  assert.ok(via && via.length >= 3);
  const i = w.wallCells[0];
  assert.equal(walkable(w, i % w.width, Math.floor(i / w.width)), false);
});

test('a sheep pen is stocked, its flock breeds no further than the pen holds, and goes wild without it', () => {
  const w = island({ radius: 60 });
  const { sim, people, rand } = setup(w, 5);
  const c = w.width / 2;
  addPeople(w, 12, c, c, rand);
  run(sim, 3);
  const s = w.settlements[0];
  s.food = 5000;
  const pen = { type: 'pen', x: c - 10, z: c + 6, rot: 0, built: 1, id: w.nextId++ };
  s.buildings.push(pen);
  for (let d = 0; d < DAYS_PER_YEAR * 3; d++) run(sim, 1);
  const flock = w.creatures.filter((o) => o.pen === pen.id);
  assert.ok(flock.length >= 2, `flock ${flock.length}`);
  assert.ok(flock.length <= 8);
  // Kept sheep stay near the pen, with their shepherd, or are on their way back to the pen.
  for (const o of flock) assert.ok(o.lead !== undefined || Math.hypot(o.x - pen.x, o.z - pen.z) < 4 || Math.hypot(o.tx - pen.x, o.tz - pen.z) < 3, 'a sheep strayed');
  people.removeBuilding(w, sim, s, pen);
  assert.equal(w.creatures.filter((o) => o.pen === pen.id).length, 0);
});

test('wild herds breed only as far as the land feeds them', async () => {
  const { capOf, SPECIES } = await import('../src/sim/life.js');
  const w = island({ radius: 60 });
  const { sim, rand } = setup(w, 9);
  const c = w.width / 2;
  for (let k = 0; k < 30; k++) spawnCreature(w, 'sheep', c + rand() * 20 - 10, c + rand() * 20 - 10, rand);
  for (let y = 0; y < 8; y++) run(sim, DAYS_PER_YEAR);
  const n = w.creatures.filter((o) => o.species === 'sheep').length;
  assert.ok(n <= capOf(w, SPECIES.sheep) + 5, `${n} sheep`);
});
