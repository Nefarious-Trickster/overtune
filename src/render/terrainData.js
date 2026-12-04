// Per-cell render data derived from the world: colour, ground layers, glow and normals.
// Computed once per world (and per edited region in later phases); terrain chunks
// at every level of detail sample from it, so lighting matches across chunk seams.
import { Biome, SNOWLINE_HEIGHT } from '../sim/biomes.js';
import { Surface } from '../sim/world.js';
import { createNoise2D } from '../sim/noise.js';
import { seedFrom } from '../sim/rng.js';
import * as THREE from 'three';
import { DAYS_PER_YEAR } from '../sim/simulation.js';
import { BIOME_COLORS, COLORS, hexToRgb } from './palette.js';

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, t) => a + (b - a) * t;

/** Catmull-Rom interpolation between p1 and p2. */
function cubic(p0, p1, p2, p3, t) {
  const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
  const b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
  const c = -0.5 * p0 + 0.5 * p2;
  return ((a * t + b) * t + c) * t + p1;
}

/** Bare, burnt earth (sRGB). */
/** Field colours by season (spring, summer, autumn, winter): furrow and crop rows. */
const FIELD_COLOURS = [
  [[0.36, 0.27, 0.17], [0.42, 0.5, 0.22]],
  [[0.4, 0.4, 0.19], [0.46, 0.6, 0.22]],
  [[0.8, 0.64, 0.28], [0.72, 0.55, 0.22]],
  [[0.4, 0.31, 0.22], [0.47, 0.38, 0.27]],
];
const TRODDEN = [0.52, 0.43, 0.3];
/** Cobbles on the streets and squares of towns. */
const COBBLE = [0.5, 0.48, 0.45];
/** Packed earth on streets and tracks. */
const ROADBED = [0.42, 0.34, 0.24];
const EARTH = [0.36, 0.28, 0.2];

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
    this.ao = new Float32Array(n).fill(1);
    this.normalBytes = new Uint8Array(n * 4);
    this.normalTexture = new THREE.DataTexture(this.normalBytes, world.width, world.depth, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.normalTexture.magFilter = THREE.LinearFilter;
    this.normalTexture.minFilter = THREE.LinearFilter;
    this.normalTexture.flipY = false;
    /** Ground layer weights per cell, 0..255: rock, sand, snow, dirt (grass is what is left). */
    this.splat = new Uint8Array(n * 4);
    this.splatTexture = new THREE.DataTexture(this.splat, world.width, world.depth, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.splatTexture.magFilter = THREE.LinearFilter;
    this.splatTexture.minFilter = THREE.LinearFilter;
    this.splatTexture.flipY = false;
    /** Layer weights of the cell cellColor last looked at. */
    this.layers = [0, 0, 0, 0];
    this.update(0, 0, world.width, world.depth);
  }

  /** Smooth (Catmull-Rom) height at any point; matches the close-up terrain mesh. */
  heightAt(x, z) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    if (x < 0 || z < 0 || x > W - 1 || z > D - 1) return w.sampleHeight(x, z);
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const H = w.height;
    const row = (zz) => {
      zz = zz < 0 ? 0 : zz >= D ? D - 1 : zz;
      const o = zz * W;
      const p0 = H[o + (ix - 1 < 0 ? 0 : ix - 1)];
      const p1 = H[o + ix];
      const p2 = H[o + (ix + 1 >= W ? W - 1 : ix + 1)];
      const p3 = H[o + (ix + 2 >= W ? W - 1 : ix + 2)];
      return cubic(p0, p1, p2, p3, fx);
    };
    return cubic(row(iz - 1), row(iz), row(iz + 1), row(iz + 2), fz);
  }

  /** Bilinear painted colour (sRGB) at any point, into out. */
  colorAt(x, z, out) {
    const W = this.world.width;
    const D = this.world.depth;
    x = Math.min(W - 1, Math.max(0, x));
    z = Math.min(D - 1, Math.max(0, z));
    const ix = Math.min(W - 2, Math.floor(x));
    const iz = Math.min(D - 2, Math.floor(z));
    const fx = x - ix;
    const fz = z - iz;
    const c = this.color;
    for (let k = 0; k < 3; k++) {
      const a = c[(iz * W + ix) * 3 + k] * (1 - fx) + c[(iz * W + ix + 1) * 3 + k] * fx;
      const b = c[((iz + 1) * W + ix) * 3 + k] * (1 - fx) + c[((iz + 1) * W + ix + 1) * 3 + k] * fx;
      out[k] = a * (1 - fz) + b * fz;
    }
    return out;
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
    this.updateAO(x0, z0, x1, z1);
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
    const tmpLayer = new Float32Array(pw * (pz1 - pz0) * 4);
    const L = this.layers;
    const rgb = [0, 0, 0];
    for (let z = pz0; z < pz1; z++) {
      for (let x = px0; x < px1; x++) {
        const g = this.cellColor(x, z, rgb);
        const k = (z - pz0) * pw + (x - px0);
        tmp[k * 3] = rgb[0];
        tmp[k * 3 + 1] = rgb[1];
        tmp[k * 3 + 2] = rgb[2];
        tmpGlow[k] = g;
        tmpLayer[k * 4] = L[0];
        tmpLayer[k * 4 + 1] = L[1];
        tmpLayer[k * 4 + 2] = L[2];
        tmpLayer[k * 4 + 3] = L[3];
      }
    }
    // Soft 3x3 blur: biome borders read as brush blends, not pixel steps.
    const rw = x1 - x0;
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        let r = 0, gg = 0, b = 0, gl = 0, wsum = 0;
        let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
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
            l0 += tmpLayer[k * 4] * wt;
            l1 += tmpLayer[k * 4 + 1] * wt;
            l2 += tmpLayer[k * 4 + 2] * wt;
            l3 += tmpLayer[k * 4 + 3] * wt;
            wsum += wt;
          }
        }
        const k = (z - z0) * rw + (x - x0);
        raw[k * 3] = r / wsum;
        raw[k * 3 + 1] = gg / wsum;
        raw[k * 3 + 2] = b / wsum;
        const own = tmpGlow[(z - pz0) * pw + (x - px0)];
        rawGlow[k] = Math.max(own, gl / wsum);
        const j = (z * W + x) * 4;
        this.splat[j] = Math.round((l0 / wsum) * 255);
        this.splat[j + 1] = Math.round((l1 / wsum) * 255);
        this.splat[j + 2] = Math.round((l2 / wsum) * 255);
        this.splat[j + 3] = Math.round((l3 / wsum) * 255);
      }
    }
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const k = (z - z0) * rw + (x - x0);
        const i = z * W + x;
        // Baked shading: valleys and the ground under woods sit in shade.
        const shade = this.ao[i] * (1 - (w.height[i] > 0 ? (w.flora[i] / 255) * 0.22 : 0));
        this.color[i * 3] = raw[k * 3] * shade;
        this.color[i * 3 + 1] = raw[k * 3 + 1] * shade;
        this.color[i * 3 + 2] = raw[k * 3 + 2] * (shade * 0.94 + 0.06);
        this.glow[i] = rawGlow[k];
      }
    }
    this.normalTexture.needsUpdate = true;
    this.splatTexture.needsUpdate = true;
  }

  /** Ambient occlusion from the heightmap: how much sky each cell can see. */
  updateAO(x0, z0, x1, z1) {
    const w = this.world;
    const W = w.width;
    const D = w.depth;
    const H = w.height;
    const dirs = [];
    for (let a = 0; a < 8; a++) dirs.push([Math.cos((a / 8) * Math.PI * 2), Math.sin((a / 8) * Math.PI * 2)]);
    const steps = [1.5, 3.5, 7, 12];
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const i = z * W + x;
        const h = Math.max(0, H[i]);
        let occ = 0;
        for (const [dx, dz] of dirs) {
          let maxSlope = 0;
          for (const s of steps) {
            const sx = Math.round(x + dx * s);
            const sz = Math.round(z + dz * s);
            if (sx < 0 || sz < 0 || sx >= W || sz >= D) break;
            const slope = (Math.max(0, H[sz * W + sx]) - h) / s;
            if (slope > maxSlope) maxSlope = slope;
          }
          occ += Math.atan(maxSlope) / (Math.PI / 2);
        }
        this.ao[i] = 1 - Math.min(0.55, (occ / 8) * 1.25);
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
        const j = (z * W + x) * 4;
        this.normalBytes[j] = Math.round((nx / len) * 127.5 + 127.5);
        this.normalBytes[j + 1] = Math.round((ny / len) * 127.5 + 127.5);
        this.normalBytes[j + 2] = Math.round((nz / len) * 127.5 + 127.5);
        this.normalBytes[j + 3] = 255;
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
    // Ground layers: rock, sand, snow, dirt; grass fills the rest.
    const L = this.layers;
    L[0] = 0;
    L[1] = 0;
    L[2] = 0;
    L[3] = 0;

    if (w.surface[i] & Surface.LAVA) {
      L[0] = 1;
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
      L[1] = 1 - d * 0.5;
      L[3] = d * 0.5;
      return 0;
    }

    const [base, variant] = this.biomeRgb[b];
    const v = smoothstep(0.25, 0.75, n1);
    for (let k = 0; k < 3; k++) out[k] = mix(base[k], variant[k], v);
    // What the ground is made of, before slope, snow and people change it.
    switch (b) {
      case Biome.BEACH:
      case Biome.DESERT:
        L[1] = 1;
        break;
      case Biome.BADLANDS:
        L[0] = 0.45;
        L[3] = 0.55;
        break;
      case Biome.MOUNTAIN:
        L[0] = 0.55 + n2 * 0.25;
        L[3] = 0.2;
        break;
      case Biome.VOLCANO:
        L[0] = 0.85;
        L[3] = 0.15;
        break;
      case Biome.TUNDRA:
        L[3] = 0.35 + n1 * 0.3;
        L[0] = 0.1;
        break;
      case Biome.SWAMP:
        L[3] = 0.45;
        break;
      case Biome.FOREST:
        L[3] = 0.3 + smoothstep(0.4, 0.8, n2) * 0.3;
        break;
      case Biome.HILLS:
        L[0] = smoothstep(0.55, 0.85, n2) * 0.35;
        break;
      default:
        L[3] = smoothstep(0.6, 0.9, n2) * 0.25;
    }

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
      L[0] = mix(L[0], 1, rockMix);
      L[1] *= 1 - rockMix;
      L[3] *= 1 - rockMix;
    }

    // Snow on high peaks and in the cold.
    const snowLine = SNOWLINE_HEIGHT - (1 - Math.min(1, t * 2.4)) * 22 + (n1 - 0.5) * 6;
    let snow = smoothstep(snowLine - 1.5, snowLine + 1.5, h);
    if (b === Biome.SNOW) snow = 1;
    snow *= 1 - smoothstep(0.5, 0.75, slope);
    if (b === Biome.VOLCANO) snow = 0;
    if (snow > 0) {
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], c.snow[k] - n2 * 0.05, snow);
      for (let k = 0; k < 4; k++) L[k] *= 1 - snow;
      L[2] = snow;
    }

    // Ground after a fire: black charcoal broken by pale ash, weathering to
    // bare brown earth and then back to green as the scorch fades.
    const scorch = w.scorch[i] / 255;
    if (scorch > 0) {
      const earth = smoothstep(0, 0.28, scorch + (n1 - 0.5) * 0.12);
      const black = smoothstep(0.4, 0.78, scorch + (n2 - 0.5) * 0.22);
      const ash = smoothstep(0.55, 0.8, n2) * 0.5;
      for (let k = 0; k < 3; k++) {
        out[k] = mix(out[k], EARTH[k] * (0.85 + n2 * 0.3), earth * 0.85);
        out[k] = mix(out[k], mix(0.07 + n1 * 0.04, 0.4, ash), black);
      }
      const bare = Math.max(earth * 0.85, black);
      L[1] *= 1 - bare;
      L[2] *= 1 - bare;
      L[3] = mix(L[3], 1 - L[0], bare);
    }

    // Tilled fields in stripes that follow the farming year, and trodden
    // earth about the houses.
    const sf = w.surface[i];
    if (sf & Surface.FIELD) {
      const season = Math.floor((w.day % DAYS_PER_YEAR) / (DAYS_PER_YEAR / 4));
      const [a, b2] = FIELD_COLOURS[season];
      const stripe = z % 2 ? 1 : 0;
      for (let k = 0; k < 3; k++) out[k] = mix(a[k], b2[k], stripe) * (0.94 + n2 * 0.12);
      const furrow = season === 1 || season === 2 ? 0.35 : 0.85;
      L[0] = 0;
      L[1] = 0;
      L[2] *= 0.5;
      L[3] = furrow * (1 - L[2]);
    } else if (sf & Surface.PAVED) {
      // Cobbles: grey stone set in the earth, a little uneven.
      const v = 0.86 + n2 * 0.24;
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], COBBLE[k] * v, 0.92);
      L[0] = 0.8;
      L[1] = 0;
      L[2] *= 0.3;
      L[3] = Math.max(0, 1 - L[0] - L[2]);
    } else if (sf & (Surface.BUILT | Surface.ROAD)) {
      // Streets are packed, darker earth; the yards about houses lighter and patchy.
      const road = sf & Surface.ROAD;
      const worn = road ? 0.93 + n2 * 0.07 : 0.4 + n2 * 0.25;
      const tint = road ? ROADBED : TRODDEN;
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], tint[k] * (0.9 + n1 * 0.2), worn);
      L[1] *= 1 - worn;
      L[3] = mix(L[3], 1 - L[0] - L[2], worn);
    }

    // Damp sand right at the waterline.
    if (h < 0.6 && b !== Biome.SNOW && b !== Biome.SWAMP) {
      const wet = 1 - smoothstep(0.1, 0.6, h);
      const sand = this.biomeRgb[Biome.BEACH][0];
      for (let k = 0; k < 3; k++) out[k] = mix(out[k], sand[k] * 0.9, wet * 0.6);
      const s2 = wet * 0.8;
      L[0] *= 1 - s2;
      L[3] *= 1 - s2;
      L[1] = mix(L[1], 1 - L[2], s2);
    }
    return 0;
  }
}
