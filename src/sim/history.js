// Letting years pass quickly: for a world to start from, or to skip ahead in.
// People go straight to where they are going (the days of the walk still count),
// and each day runs one movement step instead of many, so a century takes a minute
// or two rather than hours. Everything else runs exactly as in play.
import { DAYS_PER_YEAR } from './simulation.js';
import { spawnCreature, walkable } from './life.js';
import { RACES } from './races.js';
import { Biome } from './biomes.js';

/** Bands of first people, one per race, placed on ground their race likes, far apart. */
export function seedPeoples(world, races = ['human', 'elf', 'dwarf', 'orc'], rand = Math.random, { bands = 2, size = 14 } = {}) {
  const placed = [];
  const spread = Math.max(60, Math.sqrt(world.width * world.depth) / 5);
  let made = 0;
  for (const race of races) {
    const likes = RACES[race]?.likes ?? { [Biome.GRASSLAND]: 1 };
    for (let b = 0; b < bands; b++) {
      let best = null;
      let bestScore = -1;
      for (let k = 0; k < 400; k++) {
        const x = 30 + rand() * (world.width - 60);
        const z = 30 + rand() * (world.depth - 60);
        const i = Math.round(z) * world.width + Math.round(x);
        if (!walkable(world, x, z) || world.height[i] < 1 || world.height[i] > 14) continue;
        const near = placed.reduce((m, [px, pz]) => Math.min(m, Math.hypot(px - x, pz - z)), Infinity);
        if (near < spread * 0.6) continue;
        let score = Math.min(near, spread * 2) / spread;
        // Their kind of land, and some of it round about.
        for (let dz = -6; dz <= 6; dz += 3) for (let dx = -6; dx <= 6; dx += 3) {
          const j = Math.round(z + dz) * world.width + Math.round(x + dx);
          score += (likes[world.biome[j]] ?? -0.3) * 0.1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = [x, z];
        }
      }
      if (!best) continue;
      placed.push(best);
      for (let j = 0; j < size; j++) {
        spawnCreature(world, 'human', best[0] + (rand() - 0.5) * 4, best[1] + (rand() - 0.5) * 4, rand, { race });
      }
      made++;
    }
  }
  return made;
}

/**
 * Run days quickly, in slices so the page can draw a progress bar between them.
 * onProgress(doneDays, totalDays); shouldStop() ends early. Resolves to the days run.
 */
export async function passYears(sim, years, { onProgress = () => {}, shouldStop = () => false, sliceMs = 60 } = {}) {
  const world = sim.world;
  const total = Math.round(years * DAYS_PER_YEAR);
  const now = () => (globalThis.performance ? performance.now() : Date.now());
  let done = 0;
  Object.defineProperty(world, 'hurry', { value: true, writable: true, configurable: true, enumerable: false });
  try {
    while (done < total && !shouldStop()) {
      const t0 = now();
      while (done < total && now() - t0 < sliceMs) {
        for (const s of sim.systems) s.step?.(world, 1, sim);
        sim.tick();
        done++;
      }
      onProgress(done, total);
      // Let the page breathe between slices.
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    world.hurry = false;
  }
  return done;
}
