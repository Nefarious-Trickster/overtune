// Hydraulic erosion: thousands of rain droplets run downhill, carrying soil
// from steep ground and dropping it where they slow. Carves valleys and
// ridges into raw noise terrain. Deterministic for a given random source.

const DEFAULTS = {
  dropletsPerCell: 0.6,
  maxLifetime: 45,
  inertia: 0.06,
  capacity: 3.2,
  minCapacity: 0.02,
  erodeSpeed: 0.28,
  depositSpeed: 0.25,
  evaporate: 0.018,
  gravity: 3.5,
  radius: 2,
  /** Droplets only start on land higher than this. */
  minStartHeight: 1.2,
};

function makeBrush(radius) {
  const offsets = [];
  const weights = [];
  let sum = 0;
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const w = 1 - d / radius;
      offsets.push([dx, dz]);
      weights.push(w);
      sum += w;
    }
  }
  return { offsets, weights: weights.map((w) => w / sum) };
}

/**
 * @param {Float32Array} H heights, W*D
 * @param {() => number} rand seeded random in [0, 1)
 * @param {(f:number) => void} [onProgress]
 */
export function erode(H, W, D, rand, opts = {}, onProgress = () => {}) {
  const p = { ...DEFAULTS, ...opts };
  const brush = makeBrush(p.radius);
  const n = Math.floor(W * D * p.dropletsPerCell);
  const out = { grad: [0, 0], h: 0 };

  const sample = (x, z) => {
    const ix = x | 0;
    const iz = z | 0;
    const fx = x - ix;
    const fz = z - iz;
    const i = iz * W + ix;
    const nw = H[i];
    const ne = H[i + 1];
    const sw = H[i + W];
    const se = H[i + W + 1];
    out.grad[0] = (ne - nw) * (1 - fz) + (se - sw) * fz;
    out.grad[1] = (sw - nw) * (1 - fx) + (se - ne) * fx;
    out.h = nw * (1 - fx) * (1 - fz) + ne * fx * (1 - fz) + sw * (1 - fx) * fz + se * fx * fz;
    return out;
  };

  for (let d = 0; d < n; d++) {
    let x = 1 + rand() * (W - 3);
    let z = 1 + rand() * (D - 3);
    if (H[(z | 0) * W + (x | 0)] < p.minStartHeight) continue;
    let dx = 0;
    let dz = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;
    for (let life = 0; life < p.maxLifetime; life++) {
      const ix = x | 0;
      const iz = z | 0;
      const fx = x - ix;
      const fz = z - iz;
      const cell = iz * W + ix;
      const s = sample(x, z);
      const h = s.h;
      dx = dx * p.inertia - s.grad[0] * (1 - p.inertia);
      dz = dz * p.inertia - s.grad[1] * (1 - p.inertia);
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) break;
      dx /= len;
      dz /= len;
      x += dx;
      z += dz;
      if (x < 1 || z < 1 || x >= W - 2 || z >= D - 2) break;
      const nh = sample(x, z).h;
      const dh = nh - h;
      // Reaching the sea: drop everything at the shore.
      const intoSea = nh < 0;
      const cap = Math.max(-dh * speed * water * p.capacity, p.minCapacity);
      if (intoSea || sediment > cap || dh > 0) {
        const amount = intoSea ? sediment : dh > 0 ? Math.min(dh, sediment) : (sediment - cap) * p.depositSpeed;
        sediment -= amount;
        H[cell] += amount * (1 - fx) * (1 - fz);
        H[cell + 1] += amount * fx * (1 - fz);
        H[cell + W] += amount * (1 - fx) * fz;
        H[cell + W + 1] += amount * fx * fz;
        if (intoSea) break;
      } else {
        const amount = Math.min((cap - sediment) * p.erodeSpeed, -dh);
        for (let k = 0; k < brush.offsets.length; k++) {
          const bx = ix + brush.offsets[k][0];
          const bz = iz + brush.offsets[k][1];
          if (bx < 0 || bz < 0 || bx >= W || bz >= D) continue;
          const bi = bz * W + bx;
          const take = Math.min(amount * brush.weights[k], Math.max(0, H[bi]));
          H[bi] -= take;
          sediment += take;
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed - dh * p.gravity));
      water *= 1 - p.evaporate;
    }
    if ((d & 16383) === 0) onProgress(d / n);
  }
}
