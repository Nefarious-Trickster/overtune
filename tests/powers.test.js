// Phase 2 simulation tests: shaping land, fire, rain, regrowth and creatures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World, Surface } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation } from '../src/sim/simulation.js';
import { sculpt } from '../src/sim/terraform.js';
import { ignite, strike, addRain, FireSystem, WeatherSystem, GrowthSystem } from '../src/sim/nature.js';
import { LifeSystem, spawnCreature, killInRadius, walkable, populationCounts } from '../src/sim/life.js';

const blank = () => generateWorld({ seed: 'powers', size: 'small', mode: 'blank' });
const land = () => generateWorld({ seed: 'test-seed', size: 'small' });

function findCell(world, test) {
  for (let z = 10; z < world.depth - 10; z++) {
    for (let x = 10; x < world.width - 10; x++) if (test(z * world.width + x, x, z)) return { x, z, i: z * world.width + x };
  }
  return null;
}

test('raising the sea floor makes new land with a biome', () => {
  const w = blank();
  const i = 128 * w.width + 128;
  assert.ok(w.height[i] <= 0);
  for (let k = 0; k < 40; k++) sculpt(w, 128, 128, 8, 1);
  assert.ok(w.height[i] > 0, `height ${w.height[i]}`);
  assert.notEqual(w.biome[i], Biome.WATER);
  // The edge of the brush is raised less than the centre.
  assert.ok(w.height[128 * w.width + 134] < w.height[i]);
});

test('lowering land floods it and clears its plants', () => {
  const w = land();
  const c = findCell(w, (i) => w.biome[i] === Biome.FOREST && w.flora[i] > 100);
  for (let k = 0; k < 80; k++) sculpt(w, c.x, c.z, 4, -1);
  assert.ok(w.height[c.i] <= 0);
  assert.equal(w.biome[c.i], Biome.WATER);
  assert.equal(w.flora[c.i], 0);
});

test('fire spreads through forest, leaves it scorched, and it grows back', () => {
  const w = land();
  const sim = new Simulation(w);
  sim.systems.push(new FireSystem(), new GrowthSystem());
  // Deep in a forest, not at its edge.
  const dense = (x, z) => {
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (w.flora[(z + dz) * w.width + x + dx] < 120) return false;
    return true;
  };
  const c = findCell(w, (i, x, z) => w.biome[i] === Biome.FOREST && dense(x, z));
  assert.ok(c, 'a dense forest exists');
  assert.ok(ignite(w, c.i));
  let most = 0;
  for (let d = 0; d < 30; d++) {
    sim.tick();
    most = Math.max(most, w.fires.size);
  }
  assert.ok(most > 3, `fire reached ${most} cells`);
  let burnt = 0;
  for (let i = 0; i < w.surface.length; i++) if (w.surface[i] & Surface.BURNT) burnt++;
  assert.ok(burnt > 3);
  for (let d = 0; d < 900; d++) sim.tick();
  assert.ok(w.flora[c.i] > 60, `flora regrew to ${w.flora[c.i]}`);
});

test('rain puts out fires and makes the ground wetter', () => {
  const w = land();
  const sim = new Simulation(w);
  sim.systems.push(new WeatherSystem());
  const c = findCell(w, (i) => w.biome[i] === Biome.FOREST && w.flora[i] > 150);
  ignite(w, c.i);
  const before = w.moisture[c.i];
  addRain(w, c.x, c.z, 6, 5);
  sim.tick();
  assert.equal(w.fires.has(c.i), false);
  assert.ok(w.moisture[c.i] > before);
  for (let d = 0; d < 10; d++) sim.tick();
  assert.equal(w.storms.length, 0, 'the storm passes');
});

test('creatures can only be placed on land, and lightning kills them', () => {
  const w = land();
  const sea = findCell(w, (i) => w.height[i] < -2);
  assert.equal(spawnCreature(w, 'sheep', sea.x, sea.z), null);
  const g = findCell(w, (i, x, z) => w.biome[i] === Biome.GRASSLAND && walkable(w, x, z));
  const h = spawnCreature(w, 'human', g.x, g.z);
  assert.ok(h?.name);
  const sim = new Simulation(w);
  const { dead } = strike(w, sim, g.x, g.z);
  assert.equal(dead.length, 1);
  assert.equal(w.creatures.length, 0);
  assert.ok(w.chronicle.some((e) => e.text.includes(h.name)));
});

test('wolves hunt, sheep breed, and life saves and loads', () => {
  const w = land();
  const sim = new Simulation(w);
  sim.systems.push(new LifeSystem());
  const g = findCell(w, (i, x, z) => w.biome[i] === Biome.GRASSLAND && walkable(w, x + 3, z) && walkable(w, x, z));
  for (let k = 0; k < 12; k++) spawnCreature(w, 'sheep', g.x + (k % 3) * 0.3, g.z + Math.floor(k / 3) * 0.3);
  const wolf = spawnCreature(w, 'wolf', g.x + 2, g.z);
  wolf.hunger = 30;
  let deaths = 0;
  sim.on((type, d) => type === 'death' && d.cause === 'hunted' && deaths++);
  for (let d = 0; d < 400; d++) {
    sim.update(0.5); // one day at normal speed
  }
  assert.ok(deaths > 0, 'the wolf caught something');
  const counts = populationCounts(w);
  assert.ok(counts.sheep > 0);
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.creatures.length, w.creatures.length);
  assert.equal(back.nextId, w.nextId);
  assert.equal(killInRadius(back, null, g.x, g.z, 1000, 'test').length, w.creatures.length);
});

test('fires, storms and regrowth survive a save', () => {
  const w = land();
  const c = findCell(w, (i) => w.biome[i] === Biome.FOREST && w.flora[i] > 150);
  ignite(w, c.i);
  addRain(w, 50, 50, 8, 9);
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.fires.get(c.i), 1);
  assert.equal(back.storms.length, 1);
  assert.equal(back.regrow.size, w.regrow.size);
});
