// Packs the ground photo textures (Poly Haven, CC0) into assets/ground.json:
// one entry per layer with a colour map, a normal map and the layer's mean
// colour (linear), all as embedded WebP so the artifact host serves one file.
//
//   node tools/pack-ground/pack.mjs <folder with <id>_diff.jpg and <id>_nor.jpg>
//
// Large blotches are evened out (each pixel divided by a heavy blur of the
// image, then scaled back to the mean), so the tiling is hard to see from afar.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const LAYERS = [
  ['grass', 'rocky_terrain_02'],
  ['rock', 'marble_cliff_02'],
  ['sand', 'coast_sand_01'],
  ['snow', 'snow_02'],
  ['dirt', 'forest_ground_04'],
];
const DIFF = 1024;
const NOR = 512;
const FLATTEN = 0.75;

const dir = process.argv[2];
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

async function raw(img, size) {
  const { data } = await img.clone().resize(size, size).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}

const out = { source: 'Poly Haven (CC0)', layers: [] };
for (const [name, id] of LAYERS) {
  const diff = sharp(path.join(dir, `${id}_diff.jpg`));
  const px = await raw(diff, DIFF);
  // Low-frequency brightness, blurred with wrap-around so the tile stays seamless.
  const small = 64;
  const tiny = await raw(diff, small);
  const big = Buffer.alloc(small * 3 * small * 3 * 3);
  for (let y = 0; y < small * 3; y++) {
    for (let x = 0; x < small * 3; x++) {
      const s = ((y % small) * small + (x % small)) * 3;
      const d = (y * small * 3 + x) * 3;
      big[d] = tiny[s];
      big[d + 1] = tiny[s + 1];
      big[d + 2] = tiny[s + 2];
    }
  }
  const blurred = await sharp(big, { raw: { width: small * 3, height: small * 3, channels: 3 } }).blur(9).raw().toBuffer();
  const lo = await sharp(await sharp(blurred, { raw: { width: small * 3, height: small * 3, channels: 3 } })
    .extract({ left: small, top: small, width: small, height: small }).raw().toBuffer(), { raw: { width: small, height: small, channels: 3 } })
    .resize(DIFF, DIFF, { kernel: 'cubic' })
    .raw()
    .toBuffer();
  const mean = [0, 0, 0];
  for (let i = 0; i < px.length; i += 3) for (let k = 0; k < 3; k++) mean[k] += px[i + k];
  for (let k = 0; k < 3; k++) mean[k] /= px.length / 3;
  const flat = Buffer.alloc(px.length);
  for (let i = 0; i < px.length; i += 3) {
    const l = (lo[i] + lo[i + 1] + lo[i + 2]) / 3 + 1;
    const m = (mean[0] + mean[1] + mean[2]) / 3;
    const f = 1 + ((m / l) - 1) * FLATTEN;
    for (let k = 0; k < 3; k++) flat[i + k] = Math.max(0, Math.min(255, Math.round(px[i + k] * f)));
  }
  const lin = [0, 0, 0];
  for (let i = 0; i < flat.length; i += 3) for (let k = 0; k < 3; k++) lin[k] += toLin(flat[i + k] / 255);
  for (let k = 0; k < 3; k++) lin[k] /= flat.length / 3;
  const diffWebp = await sharp(flat, { raw: { width: DIFF, height: DIFF, channels: 3 } }).webp({ quality: 80 }).toBuffer();
  const norWebp = await sharp(path.join(dir, `${id}_nor.jpg`)).resize(NOR, NOR).webp({ quality: 85 }).toBuffer();
  out.layers.push({
    name,
    source: id,
    mean: lin.map((v) => +v.toFixed(4)),
    diff: 'data:image/webp;base64,' + diffWebp.toString('base64'),
    nor: 'data:image/webp;base64,' + norWebp.toString('base64'),
  });
  console.log(name, id, (diffWebp.length / 1024).toFixed(0) + 'k', (norWebp.length / 1024).toFixed(0) + 'k', lin.map((v) => v.toFixed(3)).join(' '));
}
fs.writeFileSync(new URL('../../assets/ground.json', import.meta.url), JSON.stringify(out));
