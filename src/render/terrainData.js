// Per-cell render data derived from the world: painted colour, glow and normals.
// Computed once per world (and per edited region in later phases); terrain chunks
// at every level of detail sample from it, so lighting matches across chunk seams.
import { Biome, SNOWLINE_HEIGHT } from '../sim/biomes.js';
import { Surface } from '../sim/world.js';
import { createNoise2D } from '../sim/noise.js';
import { seedFrom } from '../sim/rng.js';
import { BIOME_COLORS, COLORS, hexToRgb } from './palette.js';

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, t) => a + (b - a) * t;

export class TerrainData {
  constructor(world) {
    this.world = world;
    const n = world.width * world.depth;
    /** sRGB colour per cell, 0..1, 3 floats per cell. */
    this.color = new Float32Array(n * 3);
    this.glow = new Float32Array(n);
    this.normal = new Float32Array(n * 3);
    this.noise = createNoise2D(seedFrom(String(world.params.seed ?? 'genesis')) + 404);
    this.biomeRgb = {};
    for (const [id, [a, b]] of Object.entries(BIOME_COLORS)) {
      this.biomeRgb[id] = [hexToRgb(a), hexToRgb(b)];
    }
    this.c = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, hexToRgb(v)]));
    this.update(0, 0, world.width, world.depth);
  }

  /** Recompute a rectangle of cells (inclusive start, exclusive end). */
  update(x0, z0, x1, z1) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    x0 = Math.max(0, x0);
    z0 = Math.max(0, z0);
    x1 = Math.min(W, x1);
    z1 = Math.min(D, z1);
    this.updateNormals(x0, z0, x1, z1);
    const raw = new Float32Array((x1 - x0) * (z1 - z0) * 3);
    const rawGlow = new Float32Array((x1 - x0) * (z1 - z0));
    // Pad by one cell so the blur has neighbours.
    const px0 = Math.max(0, x0 - 1);
    const pz0 = Math.max(0, z0 - 1);
    const px1 = Math.min(W, x1 + 1);
    const pz1 = Math.min(D, z1 + 1);
    const pw = px1 - px0;
    const tmp = new Float32Array(pw * (pz1 - pz0) * 3);
    const tmpGlow = new Float32Array(pw * (pz1 - pz0));
    const rgb = [0, 0, 0];
    for (let z = pz0; z < pz1; z++) {
      for (let x = px0; x < px1; x++) {
        const g = this.cellColor(x, z, rgb);
        const k = (z - pz0) * pw + (x - px0);
        tmp[k * 3] = rgb[0];
        tmp[k * 3 + 1] = rgb[1];
        tmp[k * 3 + 2] = rgb[2];
        tmpGlow[k] = g;
      }
    }
    // Soft 3x3 blur: biome borders read as brush blends, not pixel steps.
    const rw = x1 - x0;
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        let r = 0, gg = 0, b = 0, gl = 0, wsum = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const zz = z + dz;
          if (zz < pz0 || zz >= pz1) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < px0 || xx >= px1) continue;
            const wt = dx === 0 && dz === 0 ? 4 : dx === 0 || dz === 0 ? 2 : 1;
            const k = (zz - pz0) * pw + (xx - px0);
            r += tmp[k * 3] * wt;
            gg += tmp[k * 3 + 1] * wt;
            b += tmp[k * 3 + 2] * wt;
            gl += tmpGlow[k] * wt;
            wsum += wt;
          }
        }
        const k = (z - z0) * rw + (x - x0);
        raw[k * 3] = r / wsum;
        raw[k * 3 + 1] = gg / wsum;
        raw[k * 3 + 2] = b / wsum;
        const own = tmpGlow[(z - pz0) * pw + (x - px0)];
        rawGlow[k] = Math.max(own, gl / wsum);
      }
    }
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const k = (z - z0) * rw + (x - x0);
        const i = z * W + x;
        this.color[i * 3] = raw[k * 3];
        this.color[i * 3 + 1] = raw[k * 3 + 1];
        this.color[i * 3 + 2] = raw[k * 3 + 2];
        this.glow[i] = rawGlow[k];
      }
    }
  }

  updateNormals(x0, z0, x1, z1) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    const H = w.height;
    for (let z = Math.max(0, z0 - 1); z < Math.min(D, z1 + 1); z++) {
      for (let x = Math.max(0, x0 - 1); x < Math.min(W, x1 + 1); x++) {
        const hl = H[z * W + Math.max(0, x - 1)];
        const hr = H[z * W + Math.min(W - 1, x + 1)];
        const hu = H[Math.max(0, z - 1) * W + x];
        const hd = H[Math.min(D - 1, z + 1) * W + x];
        let nx = (hl - hr) * 0.5;
        let ny = 1;
        let nz = (hu - hd) * 0.5;
        const len = Math.hypot(nx, ny, nz);
        const i = (z * W + x) * 3;
        this.normal[i] = nx / len;
        this.normal[i + 1] = ny / len;
        this.normal[i + 2] = nz / len;
      }
    }
  }

  /** Painted colour of one cell into out (sRGB 0..1). Returns glow 0..1. */
  cellColor(x, z, out) {
    const w = this.world;
    const i = z * w.width + x;
    const h = w.height[i];
    const b = w.biome[i];
    const t = w.temperature[i] / 255;
    const c = this.c;
    const ny = this.normal[i * 3 + 1];
    const slope = 1 - ny;
    const n1 = this.noise(x / 9, z / 9) * 0.5 + 0.5;
    const n2 = this.noise(x / 2.7 + 50, z / 2.7) * 0.5 + 0.5;

    if (w.surface[i] & Surface.LAVA) {
      const hot = smoothstep(0.35, 0.9, n2);
      out[0] = mix(c.lava[0], c.lavaHot[0], hot);
      out[1] = mix(c.lava[1], c.lavaHot[1], hot);
      out[2] = mix(c.lava[2], c.lavaHot[2], hot);
      return 1;
    }

    if (b === Biome.WATER) {
      // Seabed: sand near shore, dark silt in the deep.
      const [sand] = this.biomeRgb[Biome.WATER];
      const d = smoothstep(0, 16, -h);
      for (let k = 0; k < 3; k++) out[k] = mix(sand[k], c.seabedDeep[k], d);
      return 0;
    }

    const [base, variant] = this.biomeRgb[b];
    const v = smoothstep(0.25, 0.75, n1);
    for (let k = 0; k < 3; k++) out[k] = mix(base[k], variant[k], v);

    if (b === Biome.BADLANDS) {
      // Banded strata.
      const band = Math.sin(h * 1.35 + n2 * 1.2) * 0.5 + 0.5;
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], variant[k] * 0.92 + 0.05, band * 0.7);
    }

    // Exposed rock on steep ground.
    const rocky = b === Biome.MOUNTAIN || b === Biome.HILLS || b === Biome.VOLCANO;
    const rockMix = rocky ? smoothstep(0.16, 0.42, slope) : smoothstep(0.3, 0.55, slope);
    if (rockMix > 0 && b !== Biome.SNOW) {
      const rock = b === Biome.VOLCANO ? c.rockDark : c.rock;
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], mix(rock[k], c.rockDark[k], n2 * 0.5), rockMix);
    }

    // Snow on high peaks and in the cold.
    const snowLine = SNOWLINE_HEIGHT - (1 - Math.min(1, t * 2.4)) * 22 + (n1 - 0.5) * 6;
    let snow = smoothstep(snowLine - 1.5, snowLine + 1.5, h);
    if (b === Biome.SNOW) snow = 1;
    snow *= 1 - smoothstep(0.5, 0.75, slope);
    if (b === Biome.VOLCANO) snow = 0;
    if (snow > 0) {
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], c.snow[k] - n2 * 0.05, snow);
    }

    // Damp sand right at the waterline.
    if (h < 0.6 && b !== Biome.SNOW && b !== Biome.SWAMP) {
      const wet = 1 - smoothstep(0.1, 0.6, h);
      const sand = this.biomeRgb[Biome.BEACH][0];
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], sand[k] * 0.9, wet * 0.6);
    }
    return 0;
  }
}
