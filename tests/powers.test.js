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

/** Run the simulation for some days in quarter-day steps, as frames would. */
function run(sim, days) {
  sim.setSpeed(1); // normal: 2 days a second
  for (let k = 0; k < days * 4; k++) sim.update(0.125);
}

function denseForest(w) {
  const dense = (x, z) => {
    for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) if (w.flora[(z + dz) * w.width + x + dx] < 120) return false;
    return true;
  };
  return findCell(w, (i, x, z) => w.biome[i] === Biome.FOREST && dense(x, z));
}

test('fire creeps through forest over weeks, leaving charred trees and ash', () => {
  const w = land();
  const sim = new Simulation(w);
  sim.systems.push(new FireSystem());
  const c = denseForest(w);
  assert.ok(c, 'a dense forest exists');
  assert.ok(ignite(w, c.i));
  run(sim, 3);
  // A few days in, the first trees are still burning and it has not run far.
  assert.ok(w.fires.has(c.i), 'still burning after 3 days');
  assert.ok(w.flora[c.i] > 60, `the cell is not yet gone (${w.flora[c.i]})`);
  let far = 0;
  for (const i of w.fires.keys()) far = Math.max(far, Math.hypot((i % w.width) - c.x, Math.floor(i / w.width) - c.z));
  assert.ok(far < 4, `after 3 days the fire reached ${far.toFixed(1)} cells`);
  run(sim, 40);
  assert.ok(!w.fires.has(c.i), 'the first cell has burnt out');
  assert.ok(w.snags[c.i] > 80, `dead trees stand (${w.snags[c.i]})`);
  assert.ok(w.scorch[c.i] > 150, `ash lies on the ground (${w.scorch[c.i]})`);
  assert.equal(w.maturity[c.i], 0, 'what grows back starts from seed');
  let burnt = 0;
  for (let i = 0; i < w.snags.length; i++) if (w.snags[i] > 40) burnt++;
  assert.ok(burnt > 8, `fire spread to ${burnt} cells`);
});

test('fire runs further downwind than upwind', () => {
  let east = 0;
  let west = 0;
  for (let trial = 0; trial < 3; trial++) {
    const w = land();
    const sim = new Simulation(w);
    sim.systems.push(new FireSystem());
    const c = denseForest(w);
    ignite(w, c.i, 0.8);
    run(sim, 30);
    for (let i = 0; i < w.snags.length; i++) {
      if (w.snags[i] < 20 && !w.fires.has(i)) continue;
      const dx = (i % w.width) - c.x;
      if (dx > 0) east += dx;
      else west -= dx;
    }
  }
  assert.ok(east > west, `east ${east} west ${west}`);
});

test('burnt forest grows back over years: grass first, then trees', () => {
  const w = land();
  const sim = new Simulation(w);
  sim.systems.push(new FireSystem(), new GrowthSystem());
  const c = denseForest(w);
  ignite(w, c.i, 0.8);
  run(sim, 40);
  const target = w.regrow.get(c.i);
  assert.ok(target > 100);
  run(sim, 360 * 2);
  assert.ok(w.flora[c.i] > target * 0.6, `plants are back after two years (${w.flora[c.i]} of ${target})`);
  assert.ok(w.maturity[c.i] < 130, `but the trees are still young (${w.maturity[c.i]})`);
  assert.ok(w.scorch[c.i] < 90, `the ash has mostly gone (${w.scorch[c.i]})`);
  run(sim, 360 * 14);
  assert.ok(w.maturity[c.i] > 220, `trees are grown after 16 years (${w.maturity[c.i]})`);
  assert.equal(w.snags[c.i], 0, 'the dead trees have fallen');
  assert.equal(w.scorch[c.i], 0);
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
  w.snags[c.i] = 99;
  w.scorch[c.i] = 77;
  w.maturity[c.i] = 12;
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.fires.get(c.i), w.fires.get(c.i));
  assert.equal(back.storms.length, 1);
  assert.equal(back.regrow.size, w.regrow.size);
  assert.equal(back.snags[c.i], 99);
  assert.equal(back.scorch[c.i], 77);
  assert.equal(back.maturity[c.i], 12);
});

test('worlds saved before fire left ash still load', () => {
  const w = land();
  const c = findCell(w, (i) => w.biome[i] === Biome.FOREST && w.flora[i] > 150);
  w.surface[c.i] |= Surface.BURNT;
  // Write a version 1 file: the same, without the three newer layers.
  const v2 = w.toBytes();
  const n = w.width * w.depth;
  const v1 = v2.slice(0, v2.length - 3 * ((n + 3) & ~3));
  new DataView(v1.buffer).setUint32(4, 1, true);
  const back = World.fromBytes(v1);
  assert.equal(back.maturity[c.i], 255, 'old trees are full grown');
  assert.equal(back.snags[c.i], 0);
  assert.ok(back.scorch[c.i] > 0, 'the burnt flag became ash');
  assert.equal(back.surface[c.i] & Surface.BURNT, 0);
});
