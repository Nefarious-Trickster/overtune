// Fire, rain and regrowth: the slow living systems of the land.
//
// Fire runs continuously (a little every frame), so a blaze creeps across a
// forest over weeks of game time: it catches in the undergrowth, climbs into
// the crowns, burns for a fortnight, and leaves charred standing trees and
// black ash. Spread is quicker downwind, uphill and in dry, dense forest.
//
// Regrowth is slower still. The ash fades over a year or two, grass and
// shrubs come back within a year, seedlings appear and take a dozen years to
// become full trees, and the dead trees stand for a few years before falling.
import { Biome } from './biomes.js';
import { reclassify, naturalFlora } from './terraform.js';
import { killInRadius } from './life.js';
import { hash2 } from './rng.js';
import { DAYS_PER_YEAR } from './simulation.js';

const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** The prevailing wind: from the west, as storms drift. */
export const WIND = { x: 1, z: 0 };

/** Fire tuning, per day of game time. */
export const FIRE = {
  /** Plant cover a fire at full heat consumes in a day (of 255). */
  burn: 17,
  /** How quickly a new fire grows hot, and an exhausted one dies down. */
  kindle: 0.45,
  fade: 0.3,
  /** Chance per day that a full-heat fire jumps to a neighbour in thick forest. */
  spread: 0.17,
  wind: 0.7,
};

/** Share of a cell's plants that are trees, which die standing, by biome. */
const TREE_SHARE = {
  [Biome.FOREST]: 0.9,
  [Biome.HILLS]: 0.75,
  [Biome.SWAMP]: 0.8,
  [Biome.TUNDRA]: 0.6,
  [Biome.SNOW]: 0.6,
  [Biome.MOUNTAIN]: 0.6,
  [Biome.GRASSLAND]: 0.45,
};

/** Years for seedlings to become full-grown trees, and for dead trees to fall. */
export const GROWTH = { treeYears: 12, snagYears: 3.5, ashYears: 1.4, coverYears: 1 };

/** Round a fractional amount up or down at random, keeping the average. */
function dither(x) {
  const n = Math.floor(x);
  return n + (Math.random() < x - n ? 1 : 0);
}

/** A cell's look, coarsely: the view only needs telling when this changes. */
function look(world, i) {
  return (world.flora[i] >> 4) | ((world.snags[i] >> 4) << 4) | ((world.scorch[i] >> 5) << 8) | ((world.maturity[i] >> 4) << 11);
}

/** Set a cell alight if there is anything there to burn. */
export function ignite(world, i, heat = 0.25) {
  if (world.height[i] <= 0 || world.flora[i] < 12 || world.fires.has(i)) return false;
  world.fires.set(i, heat);
  // Remember what grew here, so it can grow back.
  if (!world.regrow.has(i)) world.regrow.set(i, Math.max(world.flora[i], naturalFlora(world, i, world.biome[i])));
  return true;
}

/** A lightning strike: kills what it hits and may start a fire. */
export function strike(world, sim, x, z) {
  const dead = killInRadius(world, sim, x, z, 1.4, 'lightning');
  const cx = Math.round(x);
  const cz = Math.round(z);
  let fire = false;
  if (world.inBounds(cx, cz)) {
    const i = cz * world.width + cx;
    fire = ignite(world, i, 0.6);
    for (const [dx, dz] of NEIGHBOURS) {
      if (world.inBounds(cx + dx, cz + dz) && Math.random() < 0.35) fire = ignite(world, (cz + dz) * world.width + cx + dx, 0.3) || fire;
    }
    if (fire) sim?.changed(cx - 1, cz - 1, cx + 2, cz + 2);
  }
  for (const c of dead) {
    if (c.species === 'human') world.record('death', `${c.name} was struck down by lightning.`);
  }
  return { dead, fire };
}

/** Start or strengthen a rain storm at a point. */
export function addRain(world, x, z, radius, days = 12) {
  for (const s of world.storms) {
    if (Math.hypot(s.x - x, s.z - z) < Math.max(3, s.radius * 0.5)) {
      s.days = Math.min(60, s.days + days * 0.25);
      s.radius = Math.max(s.radius, radius);
      return s;
    }
  }
  const s = { x, z, radius, days };
  world.storms.push(s);
  return s;
}

export class FireSystem {
  /** Burning goes on smoothly, a fraction of a day at a time. */
  step(world, days, sim) {
    if (!world.fires.size || days <= 0) return;
    const dt = Math.min(days, 2);
    const W = world.width;
    const D = world.depth;
    const add = [];
    for (const [i, heat0] of world.fires) {
      const before = look(world, i);
      const x = i % W;
      const z = (i - x) / W;
      if (world.height[i] <= 0) {
        world.fires.delete(i);
        continue;
      }
      // Heat builds while there is fuel, and dies down once it is gone.
      const fuel = world.flora[i];
      let heat = fuel >= 25 ? heat0 + FIRE.kindle * (1 - heat0) * dt : heat0 - FIRE.fade * dt;
      heat = Math.min(1, heat);
      const start = world.regrow.get(i) ?? fuel;
      if (heat <= 0.02) {
        // Burnt out: what is left of the trees starts again from seed.
        world.fires.delete(i);
        world.maturity[i] = 0;
        world.scorch[i] = Math.max(world.scorch[i], 200);
      } else {
        world.fires.set(i, heat);
        world.flora[i] = Math.max(0, fuel - dither(FIRE.burn * heat * dt));
        // Trees die where they stand.
        const share = TREE_SHARE[world.biome[i]] ?? 0.2;
        world.snags[i] = Math.min(255, Math.max(world.snags[i], Math.round((start - world.flora[i]) * share)));
        world.scorch[i] = Math.max(world.scorch[i], Math.round(70 + heat * 185));
        // Jump to neighbours: downwind, uphill and in dry, dense growth.
        for (let k = 0; k < 8; k++) {
          const [dx, dz] = NEIGHBOURS[k];
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= W || nz >= D) continue;
          const j = nz * W + nx;
          const f = world.flora[j];
          if (f < 20 || world.fires.has(j) || world.height[j] <= 0) continue;
          const diag = k >= 4;
          const len = diag ? Math.SQRT2 : 1;
          const wind = 1 + FIRE.wind * ((dx * WIND.x + dz * WIND.z) / len);
          const slope = 1 + Math.max(-0.4, Math.min(0.8, (world.height[j] - world.height[i]) * 0.25));
          const dry = 1 - (world.moisture[j] / 255) * 0.65;
          const rate = FIRE.spread * heat * (f / 255) ** 1.3 * dry * wind * slope * (diag ? 0.6 : 1);
          if (Math.random() < 1 - Math.exp(-rate * dt)) add.push(j);
        }
      }
      if (look(world, i) !== before) sim?.changed(x, z, x + 1, z + 1);
    }
    for (const j of add) {
      if (ignite(world, j, 0.15)) {
        const x = j % W;
        const z = (j - x) / W;
        sim?.changed(x, z, x + 1, z + 1);
      }
    }
    if (!world.fires.size) sim?.emit('fires-out');
  }
}

export class WeatherSystem {
  tick(world, sim) {
    if (!world.storms.length) return;
    const W = world.width;
    for (const s of world.storms) {
      s.days--;
      s.x += 0.06 * WIND.x; // the wind carries storms along
      s.z += 0.06 * WIND.z;
      const r = s.radius;
      const x0 = Math.max(0, Math.floor(s.x - r));
      const z0 = Math.max(0, Math.floor(s.z - r));
      const x1 = Math.min(W - 1, Math.ceil(s.x + r));
      const z1 = Math.min(world.depth - 1, Math.ceil(s.z + r));
      let changed = false;
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x - s.x, z - s.z) / r;
          if (d >= 1) continue;
          const i = z * W + x;
          if (world.fires.delete(i)) changed = true;
          if (world.height[i] <= 0) continue;
          world.moisture[i] = Math.min(255, world.moisture[i] + Math.round(3 * (1 - d * d) + 0.5));
          const before = world.biome[i];
          const b = reclassify(world, i);
          if (b !== before) changed = true;
          // Rain quickens plants toward a little more than the land would grow alone.
          const target = Math.min(255, Math.round(naturalFlora(world, i, b) * 1.15));
          if (target > world.flora[i] && b !== Biome.WATER) {
            world.regrow.set(i, Math.max(world.regrow.get(i) ?? 0, target));
          }
        }
      }
      if (changed) sim.changed(x0, z0, x1 + 1, z1 + 1);
    }
    world.storms = world.storms.filter((s) => s.days > 0 && s.x < W + s.radius);
  }
}

export class GrowthSystem {
  tick(world, sim) {
    if (!world.regrow.size) return;
    const W = world.width;
    const Y = DAYS_PER_YEAR;
    for (const [i, target] of world.regrow) {
      if (world.fires.has(i)) continue;
      const before = look(world, i);
      const x = i % W;
      const z = (i - x) / W;
      // Wet ground heals faster.
      const wet = 0.6 + (world.moisture[i] / 255) * 0.8;
      // The ash weathers away.
      if (world.scorch[i]) world.scorch[i] = Math.max(0, world.scorch[i] - dither((255 / (GROWTH.ashYears * Y)) * wet));
      // Grass and shrubs return once the ground has cooled and been rained on.
      if (world.flora[i] < target && world.scorch[i] < 190) {
        world.flora[i] = Math.min(target, world.flora[i] + Math.max(0, dither((target / (GROWTH.coverYears * Y)) * wet)));
      }
      // Seedlings grow, slowly, into trees.
      if (world.maturity[i] < 255 && world.flora[i] > target * 0.3) {
        world.maturity[i] = Math.min(255, world.maturity[i] + dither((255 / (GROWTH.treeYears * Y)) * wet));
      }
      // Dead trees stand for a few years, some longer than others, then fall.
      if (world.snags[i]) {
        const stubborn = 0.55 + hash2(x, z, 1213) * 0.9;
        world.snags[i] = Math.max(0, world.snags[i] - dither(255 / (GROWTH.snagYears * Y * stubborn)));
      }
      if (world.flora[i] >= target && world.maturity[i] >= 255 && !world.snags[i] && !world.scorch[i]) world.regrow.delete(i);
      if (look(world, i) !== before) sim.changed(x, z, x + 1, z + 1);
    }
  }
}
