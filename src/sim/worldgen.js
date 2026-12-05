// World generation: builds a World from creation settings.
// Pure and deterministic: the same settings always give the same world.
import { World, Surface, WORLD_SIZES } from './world.js';
import { createNoise2D, fbm, ridged } from './noise.js';
import { mulberry32, seedFrom } from './rng.js';
import { Biome, BIOMES, classifyBiome, FLORA_BASE, SNOWLINE_HEIGHT } from './biomes.js';
import { erode } from './erosion.js';

export const DEFAULT_PARAMS = Object.freeze({
  name: 'New World',
  seed: 'genesis',
  size: 'medium',
  /** random: everything from the seed; custom: seed plus sliders; blank: an empty ocean. */
  mode: 'random',
  land: 0.5,
  mountains: 0.5,
  climate: 0.5,
});

/** Cells between neighbouring mountain ranges. */
const RANGE_SPACING = 560;

/** Share of the land the mountain ranges take, from the mountains slider. */
export function mountainShare(m) {
  return m <= 0.02 ? 0 : 0.01 + 0.3 * Math.pow(m, 1.6);
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Fill in defaults, resolve the size, and roll random sliders for random mode. */
export function resolveParams(input = {}) {
  const p = { ...DEFAULT_PARAMS, ...input };
  p.seed = String(p.seed ?? '').trim() || DEFAULT_PARAMS.seed;
  const size = WORLD_SIZES.find((s) => s.key === p.size) ?? WORLD_SIZES[1];
  p.size = size.key;
  p.cells = size.cells;
  if (p.mode === 'random') {
    const r = mulberry32(seedFrom(p.seed + '#sliders'));
    p.land = 0.35 + r() * 0.35;
    p.mountains = 0.25 + r() * 0.6;
    p.climate = 0.3 + r() * 0.4;
  }
  for (const k of ['land', 'mountains', 'climate']) p[k] = clamp01(Number(p[k]));
  return p;
}

/**
 * Generate a world.
 * @param {object} input creation settings (see DEFAULT_PARAMS)
 * @param {(fraction:number, label:string)=>void} [onProgress]
 */
export function generateWorld(input, onProgress = () => {}) {
  const p = resolveParams(input);
  const W = p.cells;
  const D = p.cells;
  const world = new World(W, D);
  world.name = String(p.name || 'New World').slice(0, 60);
  world.params = { ...p };

  const base = seedFrom(p.seed);
  const nCont = createNoise2D(base + 1);
  const nDetail = createNoise2D(base + 2);
  const nRidge = createNoise2D(base + 3);
  const nMask = createNoise2D(base + 4);
  const nTemp = createNoise2D(base + 5);
  const nMoist = createNoise2D(base + 6);
  const nWarp = createNoise2D(base + 7);
  const nFlora = createNoise2D(base + 8);

  const H = world.height;
  const T = new Float32Array(W * D);
  const M = new Float32Array(W * D);
  const blank = p.mode === 'blank';

  // ---- 1. Elevation, temperature, moisture ------------------------------------
  // Mountains rise only along a few ranges. A slow ridged field marks where
  // ranges run; the mountains slider sets what share of the land they take.
  // Foothills skirt each range and everywhere else is gently rolling lowland.
  onProgress(0, 'Raising the land');
  const E = new Float32Array(W * D);
  const RN = new Float32Array(W * D);
  const DET = new Float32Array(W * D);
  const RID = new Float32Array(W * D);
  for (let z = 0; z < D && !blank; z++) {
    const nz = z / (D - 1);
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      const nx = x / (W - 1);
      const wx = x + 22 * nWarp(x / 140, z / 140);
      const wz = z + 22 * nWarp(x / 140 + 31.7, z / 140 - 17.3);
      const dx = nx * 2 - 1;
      const dz = nz * 2 - 1;
      const edge = Math.pow(dx ** 4 + dz ** 4, 0.25);
      const falloff = smoothstep(0.6, 0.97, edge);
      const cont = fbm(nCont, (wx / W) * 2.6, (wz / D) * 2.6, 4);
      const detail = fbm(nDetail, wx / 46, wz / 46, 4);
      E[i] = cont * 0.85 + detail * 0.2 + 0.17 + (p.land - 0.5) * 0.85 - falloff * 1.45;
      DET[i] = detail;
      RN[i] =
        ridged(nMask, wx / RANGE_SPACING, wz / RANGE_SPACING, 3) *
        (0.8 + 0.2 * fbm(nMask, x / 300 + 9.1, z / 300 - 4.3, 2));
      RID[i] = ridged(nRidge, wx / 105, wz / 105, 5);
    }
    if ((z & 31) === 0) onProgress((z / D) * 0.3, 'Raising the land');
  }
  const frac = mountainShare(p.mountains);
  let thr = Infinity;
  if (!blank && frac > 0) {
    const sample = [];
    for (let i = 0; i < W * D; i += 7) if (E[i] > 0.04) sample.push(RN[i]);
    sample.sort((a, b) => a - b);
    if (sample.length) thr = sample[Math.min(sample.length - 1, Math.floor(sample.length * (1 - frac)))];
  }
  const relief = new Float32Array(W * D);
  for (let z = 0; z < D; z++) {
    const nz = z / (D - 1);
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      let h;
      if (blank) {
        h = -9;
      } else {
        const e = E[i];
        const core = smoothstep(thr, thr + 0.07, RN[i]);
        const foot = smoothstep(thr - 0.14, thr + 0.02, RN[i]);
        relief[i] = foot;
        if (e > 0) {
          // Lowland keeps only a trace of the small bumps; foothills keep them all.
          const rough = 0.14 + 0.86 * foot;
          const eh = Math.max(0, e - DET[i] * 0.2 * (1 - rough));
          const lowland = Math.pow(eh, 0.85) * (13 + 9 * foot);
          const inland = smoothstep(0.02, 0.22, e);
          const rid = RID[i];
          const mtn =
            Math.pow(rid, 2.1) * core * inland * 64 * (0.55 + p.mountains * 0.7) +
            rid * foot * inland * 5;
          h = 0.25 + lowland + mtn;
        } else {
          h = Math.max(-34, e * 42);
        }
      }
      H[i] = h;

      const t =
        0.04 +
        nz * 0.88 +
        fbm(nTemp, x / 210, z / 210, 3) * 0.22 +
        (p.climate - 0.5) * 0.6 -
        (Math.max(0, h) / 55) * 0.42;
      T[i] = clamp01(t);
      const m =
        0.52 +
        fbm(nMoist, x / 160, z / 160, 4) * 0.75 -
        Math.max(0, t - 0.55) * 0.55 +
        (h > 0 && h < 3 ? 0.06 : 0);
      M[i] = clamp01(m);
    }
    if ((z & 31) === 0) onProgress(0.3 + (z / D) * 0.2, 'Raising the land');
  }

  // ---- 2. Rain wears the land -----------------------------------------------------
  if (!blank) {
    onProgress(0.5, 'Carving the valleys');
    erode(H, W, D, mulberry32(base + 31), {}, (f) => onProgress(0.5 + f * 0.15, 'Carving the valleys'));
  }

  // ---- 3. Volcanoes --------------------------------------------------------------
  onProgress(0.65, 'Kindling the deep fires');
  const isVolcano = new Uint8Array(W * D);
  if (!blank) placeVolcanoes(world, p, base, isVolcano, relief);

  // ---- 4. Biomes, flora, final layers -------------------------------------------
  onProgress(0.75, 'Seeding the wilds');
  for (let z = 0; z < D; z++) {
    for (let x = 0; x < W; x++) {
      const i = z * W + x;
      const h = H[i];
      let b = classifyBiome(h, T[i], M[i]);
      if (isVolcano[i] && h > 0) b = Biome.VOLCANO;
      world.biome[i] = b;
      world.temperature[i] = Math.round(T[i] * 255);
      world.moisture[i] = Math.round(M[i] * 255);

      let f = FLORA_BASE[b] ?? 0;
      if (f > 0) {
        const n = fbm(nFlora, x / 38, z / 38, 3) * 0.5 + 0.5;
        f *= 0.5 + n;
        if (b === Biome.GRASSLAND && n > 0.68) f += 0.45; // groves
        if (b === Biome.FOREST && n < 0.3) f *= 0.5; // clearings
        if (h > SNOWLINE_HEIGHT) f = 0;
      }
      world.flora[i] = Math.round(clamp01(f) * 255);
    }
    if ((z & 63) === 0) onProgress(0.75 + (z / D) * 0.25, 'Seeding the wilds');
  }

  markLakes(world);

  if (blank) {
    world.record('creation', `${world.name} began as an endless sea, waiting for its maker.`);
  } else {
    world.record('creation', `${world.name} rose from the sea.`);
    if (world.volcanoes.length) {
      const n = world.volcanoes.length;
      world.record('creation', `${n === 1 ? 'A volcano' : `${n} volcanoes`} broke through the land.`);
    }
  }
  onProgress(1, 'Done');
  return world;
}

function placeVolcanoes(world, p, base, isVolcano, relief) {
  const W = world.width;
  const D = world.depth;
  const H = world.height;
  const rand = mulberry32(base + 99);
  // Volcanoes break through where the land is already restless: in the ranges.
  const count = p.mountains < 0.08 ? 0 : Math.max(1, Math.round((W / 512) * (0.3 + p.mountains * 1.4)));
  const minSpacing = W / 4;
  const margin = Math.max(30, W * 0.12);
  const vents = [];
  for (let attempt = 0; attempt < 600 && vents.length < count; attempt++) {
    const x = Math.floor(margin + rand() * (W - margin * 2));
    const z = Math.floor(margin + rand() * (D - margin * 2));
    const h = H[z * W + x];
    if (h < 3 || h > 30) continue;
    if (relief[z * W + x] < 0.3 && attempt < 450) continue;
    if (vents.some((v) => Math.hypot(v.x - x, v.z - z) < minSpacing)) continue;
    vents.push({ x, z, radius: Math.round(10 + rand() * 7) });
  }

  for (const v of vents) {
    const R = v.radius;
    const peak = H[v.z * W + v.x] + 24 + rand() * 12;
    const craterR = R * 0.24;
    const reach = Math.ceil(R * 1.35);
    for (let z = v.z - reach; z <= v.z + reach; z++) {
      for (let x = v.x - reach; x <= v.x + reach; x++) {
        if (!world.inBounds(x, z)) continue;
        const i = z * W + x;
        const r = Math.hypot(x - v.x, z - v.z);
        if (r < R) {
          const cone = peak * Math.pow(1 - r / R, 1.4);
          const local = H[i];
          // Blend so the cone sits on the land around it.
          let h = Math.max(local, local * (r / R) + cone);
          if (r < craterR) {
            const rim = peak * Math.pow(1 - craterR / R, 1.4) + local * (craterR / R);
            h = rim - 4.5 * (1 - (r / craterR) ** 2);
            world.surface[i] |= Surface.LAVA;
          }
          H[i] = h;
        }
        if (r < R * 1.3) isVolcano[i] = 1;
      }
    }
    // Lava flows: walk downhill from the rim.
    const flows = 2 + Math.floor(rand() * 3);
    for (let f = 0; f < flows; f++) {
      const ang = rand() * Math.PI * 2;
      let x = Math.round(v.x + Math.cos(ang) * craterR);
      let z = Math.round(v.z + Math.sin(ang) * craterR);
      for (let step = 0; step < R * 1.6; step++) {
        if (!world.inBounds(x, z)) break;
        const i = z * W + x;
        if (H[i] <= 0.3) break;
        world.surface[i] |= Surface.LAVA;
        isVolcano[i] = 1;
        // Lower the channel slightly so the flow reads as a groove.
        H[i] -= 0.35;
        let best = null;
        let bestH = Infinity;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const nx = x + dx;
            const nz = z + dz;
            if (!world.inBounds(nx, nz)) continue;
            const away = Math.hypot(nx - v.x, nz - v.z) - Math.hypot(x - v.x, z - v.z);
            const hh = H[nz * W + nx] - away * 0.6 + (rand() - 0.5) * 0.8;
            if (hh < bestH) {
              bestH = hh;
              best = [nx, nz];
            }
          }
        }
        if (!best) break;
        [x, z] = best;
      }
    }
  }
  world.volcanoes = vents;
}

/** Flag water that cannot reach the map edge as lake water. */
export function markLakes(world) {
  const W = world.width;
  const D = world.depth;
  const H = world.height;
  const sea = new Uint8Array(W * D);
  const stack = [];
  const push = (x, z) => {
    const i = z * W + x;
    if (!sea[i] && H[i] <= 0) {
      sea[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < W; x++) {
    push(x, 0);
    push(x, D - 1);
  }
  for (let z = 0; z < D; z++) {
    push(0, z);
    push(W - 1, z);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % W;
    const z = (i - x) / W;
    if (x > 0) push(x - 1, z);
    if (x < W - 1) push(x + 1, z);
    if (z > 0) push(x, z - 1);
    if (z < D - 1) push(x, z + 1);
  }
  for (let i = 0; i < W * D; i++) {
    if (H[i] <= 0 && !sea[i]) world.surface[i] |= Surface.LAKE;
    else world.surface[i] &= ~Surface.LAKE;
  }
}

/** Summary statistics, used by tests and the world-created toast. */
export function worldStats(world) {
  const counts = new Array(BIOMES.length).fill(0);
  let land = 0;
  let maxH = -Infinity;
  for (let i = 0; i < world.biome.length; i++) {
    counts[world.biome[i]]++;
    if (world.height[i] > 0) land++;
    if (world.height[i] > maxH) maxH = world.height[i];
  }
  const total = world.biome.length;
  return {
    landFraction: land / total,
    maxHeight: maxH,
    biomes: Object.fromEntries(BIOMES.map((b) => [b.key, counts[b.id] / total])),
  };
}
