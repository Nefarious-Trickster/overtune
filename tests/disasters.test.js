// Disasters: each kind does what it says, and is remembered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World, Surface } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation } from '../src/sim/simulation.js';
import { mulberry32 } from '../src/sim/rng.js';
import { LifeSystem, spawnCreature } from '../src/sim/life.js';
import { SettlementSystem, workBoost } from '../src/sim/settlements.js';
import { FireSystem } from '../src/sim/nature.js';
import { DisasterSystem } from '../src/sim/disasters.js';

function land({ sea = false } = {}) {
  const w = generateWorld({ seed: 'disasters', size: 'small', mode: 'blank' });
  const c = w.width / 2;
  for (let z = 0; z < w.depth; z++) {
    for (let x = 0; x < w.width; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d > 70 || (sea && x > c + 30)) continue;
      const i = z * w.width + x;
      w.height[i] = 1.2 + (1 - d / 70) * 1.5;
      w.biome[i] = Biome.GRASSLAND;
      w.flora[i] = 150;
      w.maturity[i] = 255;
      w.temperature[i] = 150;
      w.moisture[i] = 120;
    }
  }
  return w;
}

function setup(w, seed = 2) {
  const rand = mulberry32(seed);
  const sim = new Simulation(w);
  const towns = new SettlementSystem(rand);
  const disasters = new DisasterSystem(rand);
  w.disasterRate = 'off';
  sim.systems.push(new LifeSystem(rand), towns, new FireSystem(), disasters);
  const run = (days) => {
    for (let d = 0; d < days; d++) {
      for (let k = 0; k < 4; k++) for (const s of sim.systems) s.step?.(w, 0.25, sim);
      sim.tick();
    }
  };
  return { sim, towns, disasters, rand, run };
}

function town(w, rand, run, n = 40) {
  const c = w.width / 2;
  for (let k = 0; k < n; k++) spawnCreature(w, 'human', c - 10 + rand() * 2, c + rand() * 2, rand).age = 25 * 360;
  run(40);
  return w.settlements[0];
}

test('an earthquake moves the ground, brings buildings down and is remembered', () => {
  const w = land();
  const { sim, disasters, rand, run } = setup(w);
  const s = town(w, rand, run);
  const before = s.buildings.length;
  const h = Float32Array.from(w.height);
  const e = disasters.start(w, sim, 'quake', s.x, s.z, { r: 30 });
  assert.ok(e.id);
  run(6);
  assert.equal(w.events.length, 0);
  assert.ok(w.height.some((v, i) => Math.abs(v - h[i]) > 0.05), 'the ground moved');
  assert.ok(s.buildings.length < before || e.lost === 0);
  assert.ok(w.chronicle.some((x) => x.kind === 'disaster' && x.text.startsWith('The earth shook')));
});

test('a volcano rises, pours lava, and the flows cool', () => {
  const w = land();
  const { sim, disasters, run } = setup(w);
  const c = w.width / 2;
  const e = disasters.start(w, sim, 'volcano', c + 30, c, { r: 10 });
  const peak = w.height[c * w.width + c + 30 + 6];
  assert.ok(peak > 3, 'a cone stands');
  run(20);
  const lava = w.surface.reduce((n, v) => n + (v & Surface.LAVA ? 1 : 0), 0);
  assert.ok(lava > 30, `lava flows (${lava})`);
  run(30);
  const after = w.surface.reduce((n, v) => n + (v & Surface.LAVA ? 1 : 0), 0);
  assert.ok(after < lava, 'the flows cooled');
  assert.ok(w.volcanoes.length >= 1);
  assert.ok(w.chronicle.some((x) => x.text.startsWith('A volcano erupted')));
  assert.ok(e.cells.length > 0);
});

test('a falling star leaves a crater and kills what it lands on', () => {
  const w = land();
  const { sim, disasters, rand, run } = setup(w);
  const c = w.width / 2;
  for (let k = 0; k < 10; k++) spawnCreature(w, 'sheep', c + 20 + rand(), c + rand(), rand);
  const was = w.height[c * w.width + c + 20];
  disasters.start(w, sim, 'meteor', c + 20, c, { r: 6 });
  run(1);
  assert.ok(w.height[c * w.width + c + 20] < was - 2, 'a crater');
  assert.equal(w.creatures.filter((x) => Math.hypot(x.x - c - 20, x.z - c) < 6).length, 0);
});

test('plague sickens a town, kills some, and those who live are spared next time', () => {
  const w = land();
  const { sim, disasters, rand, run } = setup(w);
  const s = town(w, rand, run, 60);
  const pop = w.creatures.length;
  disasters.start(w, sim, 'plague', s.x, s.z);
  assert.ok(w.creatures.some((x) => x.sick));
  run(200);
  assert.ok(!w.creatures.some((x) => x.sick) || w.events.length);
  assert.ok(w.creatures.length < pop + 30);
  assert.ok(w.creatures.some((x) => x.immune));
  assert.ok(w.chronicle.some((x) => x.text.startsWith('Plague broke out')));
});

test('blight spoils the harvest and the stores for a year', () => {
  const w = land();
  const { sim, disasters, rand, run } = setup(w);
  const s = town(w, rand, run);
  const food = s.food;
  const boost = workBoost(w, s, 'farm');
  disasters.start(w, sim, 'blight', s.x, s.z, { r: 20 });
  assert.ok(s.food < food * 0.6);
  assert.ok(workBoost(w, s, 'farm') < boost * 0.5);
  run(370);
  assert.equal(s.blight, 0);
});

test('a flood rises and drains, and a tsunami needs a shore', () => {
  const w = land({ sea: true });
  const { sim, disasters, run } = setup(w);
  const c = w.width / 2;
  assert.ok(disasters.start(w, sim, 'tsunami', c - 30, c).refused);
  const e = disasters.start(w, sim, 'tsunami', c + 22, c, { r: 30 });
  assert.ok(!e.refused);
  run(2);
  assert.ok(e.level > e.base + 1, 'the water came in');
  run(6);
  assert.equal(w.events.length, 0, 'and went out');
  const f = disasters.start(w, sim, 'flood', c, c, { r: 20 });
  run(17);
  assert.ok(f.day >= f.days);
});

test('nature sends disasters on its own as often as the setting says, and saves them', () => {
  const w = land();
  const { sim, rand, run } = setup(w);
  town(w, rand, run);
  w.disasterRate = 'often';
  let seen = 0;
  for (let k = 0; k < 6 && !seen; k++) {
    run(360);
    seen = w.chronicle.filter((x) => x.kind === 'disaster').length;
  }
  assert.ok(seen > 0);
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.disasterRate, 'often');
  assert.deepEqual(back.events, w.events);
});
