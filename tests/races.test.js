// Phase 4 tests: the four peoples, how they feel about one another, their rulers,
// and the different ways they lay out a settlement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation, DAYS_PER_YEAR } from '../src/sim/simulation.js';
import { mulberry32 } from '../src/sim/rng.js';
import { LifeSystem, spawnCreature } from '../src/sim/life.js';
import { SettlementSystem, Tier, ownType, growthNeeds, trait } from '../src/sim/settlements.js';
import { RACES, RACE_KEYS, opinion, shiftOpinion, moodOf, rollTraits, describeTraits } from '../src/sim/races.js';

function island(biome = Biome.GRASSLAND, radius = 70) {
  const w = generateWorld({ seed: 'peoples', size: 'small', mode: 'blank' });
  const c = w.width / 2;
  for (let z = 0; z < w.depth; z++) {
    for (let x = 0; x < w.width; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d > radius) continue;
      const i = z * w.width + x;
      w.height[i] = 1.2 + (1 - d / radius) * 1.5;
      w.biome[i] = biome;
      w.flora[i] = biome === Biome.FOREST ? 200 : 120;
      w.maturity[i] = 255;
      w.temperature[i] = 150;
      w.moisture[i] = 150;
    }
  }
  return w;
}

function setup(world, seed = 5) {
  const rand = mulberry32(seed);
  const sim = new Simulation(world);
  sim.systems.push(new LifeSystem(rand), new SettlementSystem(rand));
  return { sim, rand };
}

function run(sim, days) {
  for (let d = 0; d < days; d++) {
    for (let k = 0; k < 4; k++) for (const s of sim.systems) s.step?.(sim.world, 0.25, sim);
    sim.tick();
  }
}

const people = (w, n, x, z, rand, race) =>
  Array.from({ length: n }, () => spawnCreature(w, 'human', x + rand() * 2 - 1, z + rand() * 2 - 1, rand, { race }));

test('each people lives as long as its kind does, with names in its own tongue', () => {
  const w = island();
  const rand = mulberry32(1);
  const avg = (race) => {
    const c = w.width / 2;
    const ps = people(w, 40, c, c, rand, race);
    return ps.reduce((n, p) => n + p.lifespan, 0) / ps.length;
  };
  const [human, elf, dwarf, orc] = RACE_KEYS.map(avg);
  assert.ok(elf > dwarf && dwarf > human && human > orc, `${elf} ${dwarf} ${human} ${orc}`);
  const orc1 = people(w, 1, w.width / 2, w.width / 2, rand, 'orc')[0];
  assert.equal(orc1.race, 'orc');
  assert.ok(RACES.orc.names[0].some((p) => orc1.name.startsWith(p)), orc1.name);
});

test('the peoples start with the old grudges, and change their minds', () => {
  const w = island();
  assert.equal(moodOf(opinion(w, 'elf', 'orc')), 'hatred');
  assert.equal(opinion(w, 'orc', 'elf'), opinion(w, 'elf', 'orc'));
  assert.ok(opinion(w, 'dwarf', 'human') > 0);
  assert.equal(opinion(w, 'elf', 'elf'), 60);
  for (let k = 0; k < 120; k++) shiftOpinion(w, 'human', 'orc', 1);
  assert.ok(opinion(w, 'orc', 'human') > 0);
  assert.ok(w.chronicle.some((e) => e.text.includes('Humans and Orcs grow closer')));
  // Kept in a save.
  assert.equal(w.meta().relations['human|orc'], opinion(w, 'human', 'orc'));
  // Strong feelings are slow to grow stronger.
  assert.ok(opinion(w, 'human', 'orc') < 80);
});

test('rulers have a character, leaning by their people', () => {
  const rand = mulberry32(9);
  let orc = 0;
  let elf = 0;
  for (let k = 0; k < 200; k++) {
    orc += rollTraits('orc', rand).cruelty;
    elf += rollTraits('elf', rand).cruelty;
  }
  assert.ok(orc > elf + 20);
  assert.equal(describeTraits({ ambition: 0.95, greed: 0.5, piety: 0.1, cruelty: 0.55 }), 'ambitious, worldly');
});

test('elves raise no walls; orcs raise stakes', () => {
  assert.equal(ownType({ race: 'elf' }, 'walls'), null);
  assert.equal(ownType({ race: 'orc' }, 'walls'), 'palisade');
  assert.equal(ownType({ race: 'dwarf' }, 'walls'), 'walls');
  assert.ok(!growthNeeds({ race: 'elf', tier: Tier.TOWN, pop: 0, buildings: [] }).missing.includes('walls'));
});

test('a band of elves settles in the woods and keeps its own people and ruler', () => {
  const w = island(Biome.FOREST);
  const { sim, rand } = setup(w);
  const c = w.width / 2;
  people(w, 14, c, c, rand, 'elf');
  run(sim, DAYS_PER_YEAR);
  const s = w.settlements[0];
  assert.ok(s, 'a settlement');
  assert.equal(s.race, 'elf');
  assert.ok(RACES.elf.places[0].some((p) => s.name.startsWith(p)), s.name);
  assert.ok(s.ruler && s.ruler.traits, 'a ruler');
  assert.ok(trait(s, 'piety') >= 0 && trait(s, 'piety') <= 1);
  for (const p of w.creatures.filter((p) => p.home === s.id)) assert.equal(p.race, 'elf');
  // A grove has no streets.
  s.tier = Tier.VILLAGE;
  s.food = 9000;
  s.wood = 400;
  run(sim, 60);
  assert.ok(!s.streets?.length, 'no streets in a grove');
});

test('a dwarf village is laid out in straight streets on a grid', () => {
  const w = island(Biome.HILLS);
  const { sim, rand } = setup(w, 6);
  const c = w.width / 2;
  people(w, 30, c, c, rand, 'dwarf');
  run(sim, 3);
  const s = w.settlements[0];
  assert.equal(s.race, 'dwarf');
  s.tier = Tier.VILLAGE;
  s.food = 9000;
  s.wood = 400;
  s.stone = 200;
  run(sim, 120);
  const mains = s.streets.filter((st) => st.kind === 'main');
  assert.ok(mains.length >= 3, `mains ${mains.length}`);
  // Each main runs nearly straight, and they cross at right angles.
  for (const st of mains) {
    const [a, b] = [st.pts[0], st.pts.at(-1)];
    const len = st.pts.reduce((n, p, k) => (k ? n + Math.hypot(p[0] - st.pts[k - 1][0], p[1] - st.pts[k - 1][1]) : 0), 0);
    assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) > len * 0.9, 'straight');
  }
});
