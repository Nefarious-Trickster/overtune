// Fire, rain and regrowth: the slow living systems of the land.
import { Biome } from './biomes.js';
import { Surface } from './world.js';
import { reclassify, naturalFlora } from './terraform.js';
import { killInRadius } from './life.js';

const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** Set a cell alight if there is anything there to burn. */
export function ignite(world, i, heat = 1) {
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
    fire = ignite(world, i, 1);
    for (const [dx, dz] of NEIGHBOURS) {
      if (world.inBounds(cx + dx, cz + dz) && Math.random() < 0.5) fire = ignite(world, (cz + dz) * world.width + cx + dx, 0.8) || fire;
    }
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
  tick(world, sim) {
    if (!world.fires.size) return;
    const W = world.width;
    const D = world.depth;
    const add = [];
    for (const [i, heat] of world.fires) {
      const before = world.flora[i];
      const after = Math.max(0, before - Math.round(45 * heat + 10));
      world.flora[i] = after;
      if (after === 0 || world.height[i] <= 0) {
        world.fires.delete(i);
        world.surface[i] |= Surface.BURNT;
      } else {
        world.fires.set(i, Math.min(1, heat + 0.15));
      }
      const x = i % W;
      const z = (i - x) / W;
      sim.changed(x, z, x + 1, z + 1);
      for (const [dx, dz] of NEIGHBOURS) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= D) continue;
        const j = nz * W + nx;
        if (world.fires.has(j) || world.flora[j] < 20 || world.height[j] <= 0) continue;
        const dry = 1 - (world.moisture[j] / 255) * 0.6;
        const p = 0.38 * (world.flora[j] / 255) * dry * heat * (dx && dz ? 0.7 : 1);
        if (Math.random() < p) add.push(j);
      }
    }
    for (const j of add) ignite(world, j, 0.6);
    if (!world.fires.size) sim.emit('fires-out');
  }
}

export class WeatherSystem {
  tick(world, sim) {
    if (!world.storms.length) return;
    const W = world.width;
    for (const s of world.storms) {
      s.days--;
      s.x += 0.06; // a light westerly wind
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
    for (const [i, target] of world.regrow) {
      if (world.fires.has(i)) continue;
      const before = world.flora[i];
      // About a year to grow back fully; faster where it is wet.
      const wet = 0.6 + (world.moisture[i] / 255) * 0.8;
      const after = Math.min(target, before + Math.max(1, Math.round((target / 300) * wet + Math.random() * 0.6)));
      world.flora[i] = after;
      let surfaceChanged = false;
      if (world.surface[i] & Surface.BURNT && after >= target * 0.35) {
        world.surface[i] &= ~Surface.BURNT;
        surfaceChanged = true;
      }
      if (after >= target) world.regrow.delete(i);
      if (surfaceChanged || after >> 4 !== before >> 4) {
        const x = i % W;
        const z = (i - x) / W;
        sim.changed(x, z, x + 1, z + 1);
      }
    }
  }
}
