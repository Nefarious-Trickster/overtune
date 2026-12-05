// Simulation tests. The simulation is plain JavaScript with no rendering,
// so it runs under Node: `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWorld, resolveParams, worldStats } from '../src/sim/worldgen.js';
import { World, Surface } from '../src/sim/world.js';
import { Biome, classifyBiome } from '../src/sim/biomes.js';
import { Simulation, describeDate, DAYS_PER_YEAR } from '../src/sim/simulation.js';

const small = (extra = {}) => generateWorld({ seed: 'test-seed', size: 'small', ...extra });

test('the same settings always make the same world', () => {
  const a = small();
  const b = small();
  assert.deepEqual(a.height, b.height);
  assert.deepEqual(a.biome, b.biome);
  assert.deepEqual(a.volcanoes, b.volcanoes);
});

test('different seeds make different worlds', () => {
  const a = small();
  const b = small({ seed: 'another-seed' });
  assert.notDeepEqual(a.height, b.height);
});

test('the map is ringed by ocean', () => {
  const w = small();
  for (let x = 0; x < w.width; x++) {
    assert.ok(w.heightAt(x, 0) <= 0, `north edge at ${x}`);
    assert.ok(w.heightAt(x, w.depth - 1) <= 0, `south edge at ${x}`);
  }
  for (let z = 0; z < w.depth; z++) {
    assert.ok(w.heightAt(0, z) <= 0, `west edge at ${z}`);
    assert.ok(w.heightAt(w.width - 1, z) <= 0, `east edge at ${z}`);
  }
});

test('a random world has land and every land family is reachable', () => {
  const seen = new Set();
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
    const w = generateWorld({ seed, size: 'medium' });
    const s = worldStats(w);
    assert.ok(s.landFraction > 0.15 && s.landFraction < 0.75, `land ${s.landFraction}`);
    for (const id of w.biome) seen.add(id);
  }
  for (const b of [Biome.GRASSLAND, Biome.FOREST, Biome.HILLS, Biome.MOUNTAIN, Biome.DESERT,
    Biome.TUNDRA, Biome.SNOW, Biome.SWAMP, Biome.VOLCANO]) {
    assert.ok(seen.has(b), `biome ${b} never generated`);
  }
});

test('the land slider changes how much land there is', () => {
  const lo = worldStats(small({ mode: 'custom', land: 0.1 })).landFraction;
  const hi = worldStats(small({ mode: 'custom', land: 0.9 })).landFraction;
  assert.ok(hi > lo + 0.2, `${lo} vs ${hi}`);
});

test('random mode ignores sliders, custom mode uses them', () => {
  const r = resolveParams({ seed: 's', mode: 'random', land: 0 });
  assert.notEqual(r.land, 0);
  const c = resolveParams({ seed: 's', mode: 'custom', land: 0 });
  assert.equal(c.land, 0);
});

test('a blank ocean has no land', () => {
  const w = small({ mode: 'blank' });
  assert.equal(worldStats(w).landFraction, 0);
  assert.equal(w.volcanoes.length, 0);
});

test('volcanoes have lava in their craters', () => {
  const w = small();
  assert.ok(w.volcanoes.length >= 1);
  const v = w.volcanoes[0];
  assert.ok(w.surface[w.index(v.x, v.z)] & Surface.LAVA);
  assert.equal(w.biome[w.index(v.x, v.z)], Biome.VOLCANO);
});

test('inland water is marked as lake, open sea is not', () => {
  const w = small();
  assert.equal(w.surface[w.index(0, 0)] & Surface.LAKE, 0);
  for (let i = 0; i < w.height.length; i++) {
    if (w.height[i] > 0) assert.equal(w.surface[i] & Surface.LAKE, 0);
  }
});

test('biome rules', () => {
  assert.equal(classifyBiome(-1, 0.5, 0.5), Biome.WATER);
  assert.equal(classifyBiome(40, 0.5, 0.5), Biome.MOUNTAIN);
  assert.equal(classifyBiome(5, 0.05, 0.5), Biome.SNOW);
  assert.equal(classifyBiome(3, 0.85, 0.1), Biome.DESERT);
  assert.equal(classifyBiome(2, 0.5, 0.9), Biome.SWAMP);
  assert.equal(classifyBiome(6, 0.5, 0.6), Biome.FOREST);
  assert.equal(classifyBiome(6, 0.5, 0.4), Biome.GRASSLAND);
});

test('a world survives a save and load unchanged', () => {
  const w = small();
  w.day = 1234;
  w.record('test', 'Something happened.');
  const back = World.fromBytes(w.toBytes());
  assert.equal(back.name, w.name);
  assert.equal(back.day, 1234);
  assert.deepEqual(back.params, w.params);
  assert.deepEqual(back.chronicle, w.chronicle);
  assert.deepEqual(back.volcanoes, w.volcanoes);
  for (const k of ['height', 'biome', 'temperature', 'moisture', 'flora', 'surface']) {
    assert.deepEqual(back[k], w[k], k);
  }
});

test('loading rejects files that are not worlds', () => {
  assert.throws(() => World.fromBytes(new Uint8Array(40)), /not a Genesis world/);
  const bytes = small().toBytes();
  assert.throws(() => World.fromBytes(bytes.subarray(0, 2000)), /damaged/);
});

test('the clock advances by speed and stops when paused', () => {
  const w = small();
  const sim = new Simulation(w);
  sim.setSpeed(0);
  sim.update(5);
  assert.equal(w.day, 0);
  sim.setSpeed(1);
  sim.update(1);
  assert.equal(w.day, sim.speed.daysPerSecond);
  sim.setSpeed(3);
  sim.update(100); // one huge frame is capped
  assert.ok(w.day <= 2 + 120);
});

test('dates', () => {
  assert.equal(describeDate(0).text, 'Year 1, Spring');
  assert.equal(describeDate(DAYS_PER_YEAR / 2).season, 'Autumn');
  assert.equal(describeDate(DAYS_PER_YEAR * 3).year, 4);
});

test('mountains keep to their ranges: with the slider at nothing there are none', () => {
  const flat = generateWorld({ seed: 'test-seed', size: 'small', mode: 'custom', mountains: 0 });
  const high = generateWorld({ seed: 'test-seed', size: 'small', mode: 'custom', mountains: 1 });
  const share = (w) => {
    let land = 0;
    let steep = 0;
    for (let i = 0; i < w.height.length - 1; i++) {
      if (w.height[i] <= 0) continue;
      land++;
      if (Math.abs(w.height[i + 1] - w.height[i]) > 1.2) steep++;
    }
    return steep / land;
  };
  assert.ok(share(flat) < 0.03, `steep ${share(flat)}`);
  assert.ok(share(high) > share(flat) * 2);
  assert.equal(worldStats(flat).biomes.mountain, 0);
});
