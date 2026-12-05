// Realms: who inherits a crown, what rulers are called, and how a war is won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation } from '../src/sim/simulation.js';
import { mulberry32 } from '../src/sim/rng.js';
import { LifeSystem, spawnCreature } from '../src/sim/life.js';
import { SettlementSystem, Tier } from '../src/sim/settlements.js';
import { chooseHeir, regnalName, rulerTitle, realmName, crownOf } from '../src/sim/realms.js';
import { activeWars } from '../src/sim/war.js';

test('the crown passes to the ruler\'s children, then their house, then the eldest', () => {
  const s = { ruler: { id: 1, house: 'Aster' } };
  const a = { id: 2, age: 9000, parent: 7 };
  const b = { id: 3, age: 7000, parent: 1, house: 'Aster' };
  const c = { id: 4, age: 8000, house: 'Aster' };
  assert.deepEqual(chooseHeir(s, [a, b, c]), [b, true]);
  assert.deepEqual(chooseHeir(s, [a, c]), [c, true]);
  assert.deepEqual(chooseHeir(s, [a]), [a, false]);
  assert.deepEqual(chooseHeir(s, []), [null, false]);
});

test('rulers are styled by their people, and a name used again takes a number', () => {
  const s = { name: 'Karak', race: 'dwarf' };
  assert.equal(realmName(s), 'Hold of Karak');
  assert.equal(rulerTitle(s, 5, false), 'Thane-King');
  assert.equal(rulerTitle({ race: 'human' }, 5, true), 'Queen');
  assert.equal(rulerTitle({ race: 'human' }, 3, true), 'Lady');
  assert.equal(rulerTitle({ race: 'human' }, 2, true), null);
  assert.equal(regnalName(s, 'Durin'), 'Durin');
  assert.equal(regnalName(s, 'Durin'), 'Durin II');
  assert.equal(regnalName(s, 'Thror'), 'Thror');
  assert.equal(regnalName(s, 'Durin'), 'Durin III');
});

function land() {
  const w = generateWorld({ seed: 'realms', size: 'small', mode: 'blank' });
  const c = w.width / 2;
  for (let z = 0; z < w.depth; z++) {
    for (let x = 0; x < w.width; x++) {
      const d = Math.hypot((x - c) / 2.2, z - c);
      if (d > 40) continue;
      const i = z * w.width + x;
      w.height[i] = 1.4 + (1 - d / 40) * 0.8;
      w.biome[i] = Biome.GRASSLAND;
      w.flora[i] = 120;
      w.maturity[i] = 255;
      w.temperature[i] = 150;
      w.moisture[i] = 150;
    }
  }
  return w;
}

function run(sim, days) {
  for (let d = 0; d < days; d++) {
    for (let k = 0; k < 4; k++) for (const s of sim.systems) s.step?.(sim.world, 0.25, sim);
    sim.tick();
  }
}

test('a city at war raises an army, marches on its enemy and takes it', () => {
  const w = land();
  const rand = mulberry32(11);
  const sim = new Simulation(w);
  const people = new SettlementSystem(rand);
  sim.systems.push(new LifeSystem(rand), people);
  const c = w.width / 2;
  for (let k = 0; k < 90; k++) spawnCreature(w, 'human', c - 50 + rand() * 2, c + rand() * 2, rand).age = 25 * 360;
  for (let k = 0; k < 8; k++) spawnCreature(w, 'human', c + 50 + rand() * 2, c + rand() * 2, rand, { race: 'orc' }).age = 25 * 360;
  run(sim, 6);
  assert.equal(w.settlements.length, 2);
  const [a, b] = w.settlements[0].x < w.settlements[1].x ? w.settlements : [...w.settlements].reverse();
  a.tier = Tier.CITY;
  a.food = 50000;
  b.tier = Tier.VILLAGE;
  people.war.declare(w, sim, a, b, 1, false);
  assert.equal(activeWars(w).length, 1);
  let marched = false;
  let saved = false;
  for (let d = 0; d < 300 && !b.liege; d++) {
    run(sim, 1);
    marched ||= w.armies.some((x) => x.side === a.id && x.members.length >= 8);
    // A world saved mid-war comes back with its war and its armies.
    if (w.armies.length && !saved && (saved = true)) {
      const back = World.fromBytes(w.toBytes());
      assert.equal(back.wars.length, 1);
      assert.deepEqual(back.armies.map((x) => x.members), w.armies.map((x) => x.members));
      assert.ok(back.creatures.some((c) => c.soldier && c.tabard >= 0));
    }
  }
  assert.ok(saved);
  assert.ok(marched, 'an army was raised');
  assert.equal(b.liege, a.id, 'the village was taken and swears to the city');
  assert.equal(crownOf(w, b, (id) => w.settlements.find((s) => s.id === id)), a);
  assert.ok(w.chronicle.some((e) => e.kind === 'war' && e.text.includes('fell to the army')));
});
