// Packs photo textures for buildings made in code (Poly Haven, CC0) into
// assets/structures.json: per material a colour map and a normal map, as
// embedded WebP, and the size of one tile in metres.
//
//   node tools/pack-structures/pack.mjs <folder with <id>_diff.jpg and <id>_nor.jpg>
//
// Needs sharp (npm i sharp).
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

/** [material, Poly Haven id, metres per tile, saturation, brightness] */
const MATERIALS = [
  ['thatch', 'reed_roof_04', 2.2, 0.95, 1.0],
  ['daub', 'clay_plaster', 2.5, 0.75, 1.3],
  ['bark', 'bark_brown_02', 1.6, 0.85, 1.0],
  ['planks', 'weathered_planks', 2.0, 0.9, 1.05],
  ['stone', 'castle_wall_varriation', 4.0, 0.85, 1.05],
  ['rubble', 'stacked_stone_wall', 2.2, 0.3, 1.45],
  ['rock', 'marble_cliff_02', 3.0, 0.35, 1.1],
  ['hide', 'fabric_leather_02', 2.0, 0.55, 1.1],
  ['slate', 'roof_slates_02', 1.6, 0.5, 0.62],
  ['cobble', 'cobblestone_floor_03', 2.5, 0.8, 1.0],
];
const DIFF = 512;
const NOR = 256;

const dir = process.argv[2];
const out = { source: 'Poly Haven (CC0)', materials: [] };
for (const [name, id, metres, sat, bright] of MATERIALS) {
  const diff = await sharp(path.join(dir, `${id}_diff.jpg`)).resize(DIFF, DIFF).modulate({ saturation: sat, brightness: bright }).webp({ quality: 82 }).toBuffer();
  const nor = await sharp(path.join(dir, `${id}_nor.jpg`)).resize(NOR, NOR).webp({ quality: 85 }).toBuffer();
  out.materials.push({
    name,
    source: id,
    metres,
    diff: 'data:image/webp;base64,' + diff.toString('base64'),
    nor: 'data:image/webp;base64,' + nor.toString('base64'),
  });
  console.log(name, id, (diff.length / 1024).toFixed(0) + 'k', (nor.length / 1024).toFixed(0) + 'k');
}
fs.writeFileSync(new URL('../../assets/structures.json', import.meta.url), JSON.stringify(out));
