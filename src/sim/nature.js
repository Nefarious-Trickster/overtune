// Fire, rain and regrowth: the slow living systems of the land.
//
// Fire follows the rules of real wildfires, scaled to the game's clock:
// - Each cell's fuel decides how a fire behaves there. Grass catches easily,
//   races along and is gone in hours; shrubs burn longer; forest spreads more
//   slowly along the ground but burns for days and smoulders after.
// - A fire front spreads cell to cell. It runs fastest downwind (a long tongue
//   of fire in a strong wind), uphill (heat rises into the fuel above), and in
//   dry, continuous fuel. It backs slowly into the wind and creeps downhill.
// - Damp ground, the wet season and rain slow it, and above a point of
//   wetness it will not spread at all. Water, bare rock, roads and burnt
//   ground stop it: what has burnt has nothing left to burn.
// - Forest crowns in a strong wind throw embers ahead of the front, starting
//   spot fires downwind.
// - Houses burn too, so fire can run through a settlement.
//
// Regrowth is slower still. The ash fades over a year or two, grass and
// shrubs come back within a year, seedlings appear and take a dozen years to
// become full trees, and the dead trees stand for a few years before falling.
import { Biome } from './biomes.js';
import { Surface } from './world.js';
import { reclassify, naturalFlora } from './terraform.js';
import { killInRadius } from './life.js';
import { hash2 } from './rng.js';
import { DAYS_PER_YEAR } from './simulation.js';

const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/**
 * Today's wind: a direction (unit x, z) and a strength from 0 (calm) to 1
 * (a gale). It mostly blows from the west and shifts from day to day; the
 * weather keeps it in step with world.wind.
 */
export const WIND = { x: 1, z: 0, speed: 0.4 };

/** Fire tuning, per day of game time. */
export const FIRE = {
  /** Spread in cells a day on flat, dry ground with no wind: grass, and forest floor. */
  rateGrass: 3.4,
  rateForest: 0.8,
  /** Days a cell burns with flame, by fuel, and then smoulders. */
  flameGrass: 0.9,
  flameForest: 3,
  smoulderForest: 3,
  /** How much the wind and an uphill slope speed a front (exponential factors). */
  wind: 2.4,
  slope: 3,
  /** Fuel wetness (0..1) at which a fire stops spreading. */
  extinction: 0.62,
  /** Spot fires a day from a burning crown in a full gale. */
  spot: 0.5,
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

/** Season of a day: 0 spring … 3 winter. */
const seasonOf = (day) => Math.floor((day % DAYS_PER_YEAR) / (DAYS_PER_YEAR / 4));
/** How much the season wets the fuel: dry high summer, damp spring, wet or frozen winter. */
const SEASON_WET = [0.12, -0.12, 0, 0.3];

/**
 * What a cell offers a fire: load (0..1, how much there is to burn), trees
 * (0..1, how much of it is standing timber) and wet (0..1, fuel wetness).
 * Roads, water and bare rock offer nothing.
 */
export function fuelOf(world, i) {
  if (world.height[i] <= 0) return null;
  const sf = world.surface[i];
  if (sf & (Surface.ROAD | Surface.LAVA | Surface.LAKE)) return null;
  const biome = world.biome[i];
  if (biome === Biome.WATER) return null;
  const season = seasonOf(world.day);
  let load = world.flora[i] / 255;
  let trees = (TREE_SHARE[biome] ?? 0.2) * (world.maturity[i] / 255) * Math.min(1, load * 1.6);
  // Timber houses and thatch burn; standing crops burn once they ripen and dry.
  if (sf & Surface.BUILT) {
    load = Math.max(load, 0.5);
    trees = Math.max(trees, 0.45);
  } else if (sf & Surface.FIELD) {
    load = season === 1 || season === 2 ? 0.45 : 0.06;
    trees = 0;
  }
  if (load < 0.08) return null;
  let wet = (world.moisture[i] / 255) * 0.55 + SEASON_WET[season];
  if (biome === Biome.SWAMP) wet += 0.25;
  if (season === 3 && (biome === Biome.SNOW || biome === Biome.TUNDRA || biome === Biome.MOUNTAIN)) wet += 0.4;
  if (biome === Biome.DESERT || biome === Biome.BADLANDS) wet -= 0.15;
  return { load, trees, wet: Math.max(0, Math.min(1, wet)) };
}

/** Set a cell alight if there is anything there to burn. */
export function ignite(world, i, heat = 0.25) {
  if (world.fires.has(i) || !fuelOf(world, i)) return false;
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
export function addRain(world, x, z, radius, days = 40, natural = false) {
  for (const s of world.storms) {
    if (Math.hypot(s.x - x, s.z - z) < Math.max(3, s.radius * 0.5)) {
      s.days = Math.min(150, s.days + days * 0.25);
      s.life = Math.max(s.life ?? s.days, (s.age ?? 0) + s.days);
      s.base = Math.max(s.base ?? s.radius, radius);
      s.natural = s.natural && natural;
      return s;
    }
  }
  const seed = Math.floor(Math.random() * 1e6);
  // Rain falls hardest under a few cells inside the storm, which drift and come and go.
  const cells = [];
  const n = 2 + Math.floor(Math.random() * 3) + Math.floor(radius / 14);
  for (let k = 0; k < n; k++) {
    cells.push({ a: Math.random() * Math.PI * 2, d: Math.sqrt(Math.random()) * 0.6, r: 0.3 + Math.random() * 0.25, ph: Math.random() * 6.28, sp: 0.04 + Math.random() * 0.08 });
  }
  const s = { x, z, radius, base: radius, days, life: days, age: 0, seed, cells, natural };
  world.storms.push(s);
  return s;
}

/**
 * How hard a storm rains, 0..1: it builds, rains at its height, and dies away,
 * with bursts and lulls on the way. `t` is the storm's age in days.
 */
export function stormStrength(s, t = s.age ?? 0) {
  const life = Math.max(1, s.life ?? s.days ?? 1);
  const k = t / life;
  const envelope = Math.min(1, k / 0.15) * Math.min(1, (1 - k) / 0.3 + 0.05);
  const seed = (s.seed ?? 0) % 1000;
  const bursts = 0.62 + 0.24 * Math.sin(t * 0.55 + seed) + 0.14 * Math.sin(t * 1.7 + seed * 2.3);
  return Math.max(0, Math.min(1, envelope * bursts));
}

/** Where a storm's rain cell is now, and how hard it rains there (0..1). */
export function cellNow(s, c, t = s.age ?? 0) {
  const a = c.a + t * c.sp;
  const d = c.d * (0.8 + 0.2 * Math.sin(t * 0.3 + c.ph));
  return {
    x: s.x + Math.cos(a) * d * s.radius,
    z: s.z + Math.sin(a) * d * s.radius,
    r: c.r * s.radius,
    w: stormStrength(s, t) * (0.55 + 0.45 * Math.sin(t * 0.8 + c.ph)),
  };
}

/** Is a point under a rain storm? */
function raining(world, x, z) {
  for (const s of world.storms) if ((x - s.x) ** 2 + (z - s.z) ** 2 < s.radius * s.radius && stormStrength(s) > 0.2) return true;
  return false;
}

export class FireSystem {
  constructor() {
    /** Per burning cell: { load, trees, flame, smoulder, age, start, heat }. Rebuilt after loading. */
    this.burning = new Map();
    /** Unburnt cells the front is heating: cell -> progress toward catching (1 catches). */
    this.front = new Map();
  }

  /** How a newly caught cell will burn. */
  info(world, i) {
    const f = fuelOf(world, i) ?? { load: world.flora[i] / 255, trees: 0, wet: 0.3 };
    const flame = (FIRE.flameGrass + (FIRE.flameForest - FIRE.flameGrass) * f.trees) * (0.6 + 0.4 * f.load) * (1 + f.wet * 0.6);
    const smoulder = FIRE.smoulderForest * f.trees * f.load;
    const peak = Math.min(1, 0.32 + 0.68 * f.load * (0.45 + 0.55 * f.trees));
    return { load: f.load, trees: f.trees, flame, smoulder, age: 0, start: world.flora[i], peak };
  }

  /** Burning goes on smoothly, a fraction of a day at a time. */
  step(world, days, sim) {
    if (!world.fires.size) {
      if (this.burning.size) this.burning.clear();
      if (this.front.size) this.front.clear();
      return;
    }
    // Short steps keep fronts the same at every game speed.
    for (let left = Math.min(days, 3); left > 1e-6; left -= 0.25) this.burn(world, Math.min(left, 0.25), sim);
  }

  burn(world, dt, sim) {
    const W = world.width;
    const D = world.depth;
    const caught = [];
    const fed = new Set();
    for (const i of world.fires.keys()) {
      const x = i % W;
      const z = (i - x) / W;
      if (world.height[i] <= 0) {
        world.fires.delete(i);
        this.burning.delete(i);
        continue;
      }
      const before = look(world, i);
      let b = this.burning.get(i);
      if (!b) this.burning.set(i, (b = this.info(world, i)));
      b.age += dt;
      let heat;
      if (b.age < b.flame) {
        // Flames build fast, burn steadily, then fall away as the fuel goes.
        const t = b.age / b.flame;
        heat = b.peak * Math.min(1, t * 6) * (t > 0.75 ? 1 - (t - 0.75) * 2.4 : 1);
        world.flora[i] = Math.max(0, Math.round(b.start * (1 - t)));
      } else if (b.age < b.flame + b.smoulder) {
        // Logs and roots smoulder on, smoking, for days.
        heat = 0.16 * (1 - (b.age - b.flame) / Math.max(0.01, b.smoulder)) + 0.04;
        world.flora[i] = 0;
      } else {
        world.fires.delete(i);
        this.burning.delete(i);
        world.flora[i] = 0;
        world.maturity[i] = 0;
        world.scorch[i] = Math.max(world.scorch[i], Math.round(120 + b.load * 110));
        if (look(world, i) !== before) sim?.changed(x, z, x + 1, z + 1);
        continue;
      }
      heat = Math.max(0.03, heat);
      world.fires.set(i, heat);
      // Trees die where they stand; the ground is left black.
      world.snags[i] = Math.min(255, Math.max(world.snags[i], Math.round(b.start * b.trees * Math.min(1, b.age / b.flame) * 1.05)));
      world.scorch[i] = Math.max(world.scorch[i], Math.round(70 + heat * 185));

      // Only flame spreads; smouldering ground does not.
      if (b.age < b.flame && heat > 0.12) this.spread(world, x, z, heat, b, dt, caught, fed);
      if (look(world, i) !== before) sim?.changed(x, z, x + 1, z + 1);
    }
    // Heat that no flame feeds any more ebbs away.
    for (const [j, p] of this.front) {
      if (fed.has(j)) continue;
      const q = p - dt * 0.8;
      if (q <= 0) this.front.delete(j);
      else this.front.set(j, q);
    }
    // Cells that caught part-way through the step burn, and spread, for the rest of it,
    // so a front in a gale can run many cells in one step.
    for (let n = 0; n < caught.length; n++) {
      const [j, left] = caught[n];
      if (!ignite(world, j, 0.12)) continue;
      const x = j % W;
      const z = (j - x) / W;
      sim?.changed(x, z, x + 1, z + 1);
      if (left <= 0.001) continue;
      const b = this.info(world, j);
      b.age = left;
      this.burning.set(j, b);
      const heat = b.peak * Math.min(1, (left / b.flame) * 6);
      world.fires.set(j, Math.max(0.12, heat));
      if (heat > 0.12) this.spread(world, x, z, heat, b, left, caught, fed);
    }
    if (!world.fires.size) sim?.emit('fires-out');
  }
}

/**
 * Heat the unburnt cells around a flame for dt days. A cell that catches is
 * queued in caught as [cell, days of the step still left].
 */
FireSystem.prototype.spread = function spread(world, x, z, heat, b, dt, caught, fed) {
  const W = world.width;
  const D = world.depth;
  const hi = world.height[z * W + x];
  for (let k = 0; k < 8; k++) {
    const [dx, dz] = NEIGHBOURS[k];
    const nx = x + dx;
    const nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= W || nz >= D) continue;
    const j = nz * W + nx;
    if (world.fires.has(j)) continue;
    const f = fuelOf(world, j);
    if (!f || f.wet >= FIRE.extinction) continue;
    const len = k >= 4 ? Math.SQRT2 : 1;
    const along = (dx * WIND.x + dz * WIND.z) / len;
    const wind = Math.exp(FIRE.wind * WIND.speed * (along > 0 ? along : along * 0.55));
    const tan = (world.height[j] - hi) / len;
    const slope = tan > 0 ? Math.exp(FIRE.slope * Math.min(tan, 0.9)) : Math.exp(1.2 * Math.max(tan, -0.6));
    const base = FIRE.rateGrass + (FIRE.rateForest - FIRE.rateGrass) * f.trees;
    // Patchy fuel barely carries a fire; wet fuel slows it to nothing.
    const cont = Math.min(1, (f.load - 0.08) / 0.3);
    const damp = (1 - f.wet / FIRE.extinction) ** 1.4;
    const rain = raining(world, nx, nz) ? 0.1 : 1;
    const rate = base * cont * damp * wind * slope * rain * (0.5 + heat * 0.5);
    // Each cell needs a slightly different push to catch, so fronts are ragged.
    const need = 0.7 + hash2(nx, nz, 4711) * 0.6;
    const v = rate / (len * need);
    const p = (this.front.get(j) ?? 0) + v * dt;
    fed.add(j);
    if (p >= 1) {
      this.front.delete(j);
      // Mark it so no other flame queues it twice this step.
      this.front.set(j, -1e9);
      caught.push([j, Math.min(dt, (p - 1) / v)]);
    } else if (p > 0) this.front.set(j, p);
  }
  // Burning crowns in a strong wind throw embers ahead of the front.
  if (b.trees > 0.45 && heat > 0.6 && WIND.speed > 0.45 && Math.random() < FIRE.spot * (WIND.speed - 0.45) * 2 * b.trees * dt) {
    const d = 3 + Math.random() * 9 * WIND.speed;
    const a = Math.atan2(WIND.z, WIND.x) + (Math.random() - 0.5) * 0.6;
    const sx = Math.round(x + Math.cos(a) * d);
    const sz = Math.round(z + Math.sin(a) * d);
    if (sx >= 0 && sz >= 0 && sx < W && sz < D) {
      const j = sz * W + sx;
      const f = fuelOf(world, j);
      if (f && f.wet < FIRE.extinction * 0.8 && !raining(world, sx, sz)) caught.push([j, 0]);
    }
  }
};

/** The day's wind: it wanders around a westerly, with calm days and gales. */
export function updateWind(world) {
  const w = (world.wind ??= { a: 0, s: 0.4 });
  const pull = -Math.atan2(Math.sin(w.a), Math.cos(w.a)) * 0.08;
  w.a += pull + (Math.random() - 0.5) * 0.5;
  w.s = Math.max(0.05, Math.min(1, w.s + (0.4 - w.s) * 0.1 + (Math.random() - 0.5) * 0.22));
  syncWind(world);
}

/** Point the shared WIND at the world's. */
export function syncWind(world) {
  const w = world.wind ?? { a: 0, s: 0.4 };
  WIND.x = Math.cos(w.a);
  WIND.z = Math.sin(w.a);
  WIND.speed = w.s;
}

export class WeatherSystem {
  tick(world, sim) {
    updateWind(world);
    this.weather(world);
    if (!world.storms.length) return;
    const W = world.width;
    for (const s of world.storms) {
      s.days--;
      s.age = (s.age ?? 0) + 1;
      s.life ??= s.age + s.days;
      s.base ??= s.radius;
      const seed = (s.seed ?? 0) % 1000;
      // The wind carries storms along, and they wander about its line.
      const heading = Math.atan2(WIND.z, WIND.x) + Math.sin(s.age * 0.13 + seed) * 0.55;
      const speed = 0.12 + WIND.speed * 0.45;
      s.x += Math.cos(heading) * speed;
      s.z += Math.sin(heading) * speed;
      // They swell and shrink as they go.
      s.radius = s.base * (0.85 + 0.2 * Math.sin(s.age * 0.09 + seed) + 0.1 * stormStrength(s));
      const strength = stormStrength(s);
      const cells = (s.cells ?? []).map((c) => cellNow(s, c));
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
          // A light rain all under the cloud, heavy under the cells.
          let wet = strength * 0.35 * (1 - d * d);
          for (const c of cells) {
            const e = Math.hypot(x - c.x, z - c.z) / c.r;
            if (e < 1) wet = Math.max(wet, c.w * (1 - e * e));
          }
          if (wet < 0.05) continue;
          const i = z * W + x;
          if ((wet > 0.2 || d < 0.6) && world.fires.delete(i)) changed = true;
          if (world.height[i] <= 0) continue;
          // Weather that comes on its own passes; the rain a god calls down changes the land.
          if (!s.natural) {
            world.moisture[i] = Math.min(255, world.moisture[i] + Math.round(4 * wet + 0.3));
            const before = world.biome[i];
            const b = reclassify(world, i);
            if (b !== before) changed = true;
          }
          // Rain quickens plants toward a little more than the land would grow alone.
          const b = world.biome[i];
          const target = Math.min(255, Math.round(naturalFlora(world, i, b) * (s.natural ? 1 : 1.15)));
          if (target > world.flora[i] && b !== Biome.WATER) {
            world.regrow.set(i, Math.max(world.regrow.get(i) ?? 0, target));
          }
        }
      }
      if (changed) sim.changed(x0, z0, x1 + 1, z1 + 1);
    }
    world.storms = world.storms.filter((s) => s.days > 0 && s.x > -s.radius && s.z > -s.radius && s.x < W + s.radius && s.z < world.depth + s.radius);
  }

  /** Now and then a storm blows in on its own, more often in spring and autumn. */
  weather(world) {
    if (world.params?.mode === 'blank' || world.naturalWeather === false) return;
    const area = (world.width * world.depth) / (1024 * 1024);
    const season = Math.floor(((world.day % 360) + 360) % 360 / 90);
    const chance = 0.035 * area * [1.3, 0.7, 1.4, 0.9][season];
    const natural = world.storms.filter((s) => s.natural).length;
    if (natural >= 1 + Math.round(area * 2) || Math.random() > chance) return;
    // Upwind, somewhere over the land or the sea.
    const x = Math.random() * world.width;
    const z = Math.random() * world.depth;
    const i = Math.round(z) * world.width + Math.round(x);
    if (world.height[i] > 0 && world.moisture[i] < 90) return; // seldom over dry land
    addRain(world, x, z, 16 + Math.random() * 26, 25 + Math.random() * 45, true);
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
