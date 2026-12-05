// Phase 2 simulation tests: shaping land, fire, rain, regrowth and creatures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld } from '../src/sim/worldgen.js';
import { World, Surface } from '../src/sim/world.js';
import { Biome } from '../src/sim/biomes.js';
import { Simulation } from '../src/sim/simulation.js';
import { sculpt } from '../src/sim/terraform.js';
import { ignite, strike, addRain, syncWind, FireSystem, WeatherSystem, GrowthSystem } from '../src/sim/nature.js';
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

/** A flat patch of land on a blank world, all one kind of ground. */
function patch(w, x0, z0, x1, z1, { biome = Biome.GRASSLAND, flora = 200, maturity = 255, moisture = 60, height = 3 } = {}) {
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const i = z * w.width + x;
      w.height[i] = height;
      w.biome[i] = biome;
      w.flora[i] = flora;
      w.maturity[i] = maturity;
      w.moisture[i] = moisture;
    }
  }
}

function fireWorld(wind = { a: 0, s: 0 }, day = 100) {
  const w = blank();
  w.day = day; // summer
  w.wind = wind;
  syncWind(w);
  const sim = new Simulation(w);
  sim.systems.push(new FireSystem());
  return { w, sim };
}

/** Furthest burnt or burning cell from a point. */
function reach(w, cx, cz) {
  let far = 0;
  for (let i = 0; i < w.scorch.length; i++) {
    if (!w.fires.has(i) && w.scorch[i] < 60) continue;
    far = Math.max(far, Math.hypot((i % w.width) - cx, Math.floor(i / w.width) - cz));
  }
  return far;
}

test('grass fires run fast and burn out quickly; forest fires creep and burn for days', () => {
  const g = fireWorld();
  patch(g.w, 100, 100, 220, 220, { biome: Biome.GRASSLAND, flora: 170, maturity: 0 });
  const f = fireWorld();
  patch(f.w, 100, 100, 220, 220, { biome: Biome.FOREST, flora: 230, maturity: 255 });
  for (const t of [g, f]) ignite(t.w, 160 * t.w.width + 160, 0.5);
  run(g.sim, 4);
  run(f.sim, 4);
  const gr = reach(g.w, 160, 160);
  const fr = reach(f.w, 160, 160);
  assert.ok(gr > fr * 2.5, `grass reached ${gr.toFixed(1)}, forest ${fr.toFixed(1)}`);
  assert.ok(gr > 10 && fr < 9, `grass ${gr.toFixed(1)} forest ${fr.toFixed(1)}`);
  // The first grass is long out; the first trees are still alight.
  assert.ok(!g.w.fires.has(160 * g.w.width + 160), 'grass burnt out');
  assert.ok(f.w.fires.has(160 * f.w.width + 160), 'forest still burning');
  run(f.sim, 14);
  const c = 160 * f.w.width + 160;
  assert.ok(!f.w.fires.has(c), 'the first trees have burnt out');
  assert.ok(f.w.snags[c] > 80, `dead trees stand (${f.w.snags[c]})`);
  assert.ok(f.w.scorch[c] > 150, `ash lies on the ground (${f.w.scorch[c]})`);
  assert.equal(f.w.maturity[c], 0, 'what grows back starts from seed');
});

test('fire runs far downwind and backs slowly into the wind', () => {
  const { w, sim } = fireWorld({ a: 0, s: 0.8 });
  patch(w, 60, 120, 260, 200, { flora: 170, maturity: 0 });
  ignite(w, 160 * w.width + 160, 0.5);
  run(sim, 3);
  let east = 0;
  let west = 0;
  for (let i = 0; i < w.scorch.length; i++) {
    if (!w.fires.has(i) && w.scorch[i] < 60) continue;
    const dx = (i % w.width) - 160;
    east = Math.max(east, dx);
    west = Math.max(west, -dx);
  }
  assert.ok(east > west * 3, `east ${east} west ${west}`);
});

test('fire runs uphill faster than down', () => {
  const { w, sim } = fireWorld();
  patch(w, 100, 100, 220, 220, { flora: 170, maturity: 0 });
  // A slope rising to the north (lower z).
  for (let z = 100; z < 220; z++) for (let x = 100; x < 220; x++) w.height[z * w.width + x] = 3 + (220 - z) * 0.25;
  ignite(w, 160 * w.width + 160, 0.5);
  run(sim, 2);
  let up = 0;
  let down = 0;
  for (let i = 0; i < w.scorch.length; i++) {
    if (!w.fires.has(i) && w.scorch[i] < 60) continue;
    const dz = Math.floor(i / w.width) - 160;
    up = Math.max(up, -dz);
    down = Math.max(down, dz);
  }
  assert.ok(up > down * 1.8, `up ${up} down ${down}`);
});

test('roads, water, wet ground and burnt land stop a fire', () => {
  const { w, sim } = fireWorld({ a: 0, s: 0.5 });
  patch(w, 100, 100, 220, 220, { flora: 170, maturity: 0 });
  // A road across the way east, a wet meadow to the south, ash to the north.
  for (let z = 100; z < 220; z++) w.surface[z * w.width + 175] |= Surface.ROAD;
  patch(w, 100, 168, 220, 220, { flora: 170, maturity: 0, moisture: 255 });
  w.day = 10; // spring: damp
  for (let z = 100; z < 150; z++) for (let x = 100; x < 220; x++) w.flora[z * w.width + x] = 4;
  ignite(w, 160 * w.width + 160, 0.5);
  run(sim, 12);
  for (let i = 0; i < w.scorch.length; i++) {
    if (!w.fires.has(i) && w.scorch[i] < 60) continue;
    const x = i % w.width;
    const z = Math.floor(i / w.width);
    assert.ok(x < 175 && z < 168 && z >= 150, `fire got to ${x},${z}`);
  }
  assert.ok(reach(w, 160, 160) > 3, 'it did burn the dry meadow');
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
  // (Weather of its own may have blown in meanwhile.)
  assert.equal(w.storms.filter((s) => !s.natural).length, 0, 'the storm passes');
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
