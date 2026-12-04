// Changing the land: raising and lowering ground, and keeping the climate,
// biomes and plants of edited cells consistent with their new height.
import { Biome, classifyBiome, FLORA_BASE, SNOWLINE_HEIGHT } from './biomes.js';
import { Surface } from './world.js';
import { hash2 } from './rng.js';

/** How much colder each unit of height makes a cell (matches world generation). */
const LAPSE = 0.42 / 55;
const MIN_HEIGHT = -34;
const MAX_HEIGHT = 70;

/** Plant cover a biome would grow at a cell, 0..255. */
export function naturalFlora(world, i, biome) {
  const x = i % world.width;
  const z = (i - x) / world.width;
  let f = FLORA_BASE[biome] ?? 0;
  if (f <= 0) return 0;
  const n = hash2(x >> 2, z >> 2, 917) * 0.6 + hash2(x, z, 4111) * 0.4;
  f *= 0.5 + n;
  if (biome === Biome.GRASSLAND && n > 0.72) f += 0.4;
  if (world.height[i] > SNOWLINE_HEIGHT) f = 0;
  return Math.round(Math.min(1, f) * 255);
}

/** Recompute biome (and plants, if the biome changed) for one cell. */
export function reclassify(world, i) {
  const h = world.height[i];
  const old = world.biome[i];
  let b = classifyBiome(h, world.temperature[i] / 255, world.moisture[i] / 255);
  // Volcanic ground stays volcanic while it is above water.
  if (old === Biome.VOLCANO && h > 0) b = Biome.VOLCANO;
  if (h <= 0) world.surface[i] &= ~Surface.LAVA;
  if (b !== old) {
    world.biome[i] = b;
    const f = naturalFlora(world, i, b);
    if (b === Biome.WATER) {
      world.surface[i] &= ~(Surface.FIELD | Surface.BUILT | Surface.ROAD);
      world.flora[i] = 0;
      world.snags[i] = 0;
      world.scorch[i] = 0;
      world.regrow.delete(i);
      world.fires.delete(i);
    } else {
      // New land starts bare and grows in over the following seasons; trees
      // on land just risen from the sea start as seedlings.
      if (old === Biome.WATER) world.maturity[i] = 0;
      world.flora[i] = Math.min(world.flora[i], Math.round(f * 0.15));
      if (f > world.flora[i] || world.maturity[i] < 255) world.regrow.set(i, Math.max(f, world.flora[i]));
    }
  }
  if (h > SNOWLINE_HEIGHT && world.flora[i]) world.flora[i] = 0;
  return b;
}

/**
 * Raise (amount > 0) or lower (amount < 0) the ground around a point with a
 * smooth falloff. Returns the changed rectangle { x0, z0, x1, z1 } or null.
 */
export function sculpt(world, cx, cz, radius, amount) {
  const W = world.width;
  const D = world.depth;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const z0 = Math.max(0, Math.floor(cz - radius));
  const x1 = Math.min(W - 1, Math.ceil(cx + radius));
  const z1 = Math.min(D - 1, Math.ceil(cz + radius));
  if (x1 < x0 || z1 < z0) return null;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, z - cz) / radius;
      if (d >= 1) continue;
      const k = (1 - d * d) * (1 - d * d); // smooth bump
      const i = z * W + x;
      const before = world.height[i];
      let after = before + amount * k;
      // Raising from the sea floor is quicker, so islands appear promptly.
      if (amount > 0 && before < 0) after = before + amount * k * 1.8;
      after = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, after));
      // Do not leave land hovering a hair above the waterline.
      if (after > 0 && after < 0.05) after = amount > 0 ? 0.05 : -0.02;
      world.height[i] = after;
      const t = world.temperature[i] / 255 - (Math.max(0, after) - Math.max(0, before)) * LAPSE;
      world.temperature[i] = Math.round(Math.max(0, Math.min(1, t)) * 255);
      reclassify(world, i);
    }
  }
  return { x0, z0, x1: x1 + 1, z1: z1 + 1 };
}

/** Pull the ground toward the average height of the brush. */
export function flatten(world, cx, cz, radius, strength) {
  const W = world.width;
  let sum = 0;
  let wsum = 0;
  const cells = [];
  for (let z = Math.floor(cz - radius); z <= Math.ceil(cz + radius); z++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (!world.inBounds(x, z)) continue;
      const d = Math.hypot(x - cx, z - cz) / radius;
      if (d >= 1) continue;
      const k = 1 - d * d;
      const i = z * W + x;
      sum += world.height[i] * k;
      wsum += k;
      cells.push([i, k]);
    }
  }
  if (!wsum) return null;
  const target = sum / wsum;
  for (const [i, k] of cells) {
    const before = world.height[i];
    const after = before + (target - before) * Math.min(1, strength * k);
    world.height[i] = after;
    const t = world.temperature[i] / 255 - (Math.max(0, after) - Math.max(0, before)) * LAPSE;
    world.temperature[i] = Math.round(Math.max(0, Math.min(1, t)) * 255);
    reclassify(world, i);
  }
  return {
    x0: Math.max(0, Math.floor(cx - radius)),
    z0: Math.max(0, Math.floor(cz - radius)),
    x1: Math.min(world.width, Math.ceil(cx + radius) + 1),
    z1: Math.min(world.depth, Math.ceil(cz + radius) + 1),
  };
}
