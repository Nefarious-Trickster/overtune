// Adds a far, simplified version of each detailed creature to assets/creatures.json.
// The far version shares the near one's vertices, bones and clips: only its list of
// triangles is shorter. The models are many separate pieces (outfit, head, hair) that
// an edge-collapsing simplifier cannot shrink much, so this clusters instead: vertices
// are snapped to a coarse grid, each cell drawn with one of its vertices, and the
// triangles that collapse are dropped. The grid is made as coarse as it needs to be
// to reach the target. Plenty for a figure a few dozen pixels tall.
//
//   node tools/bake-creatures/lod.mjs [ratio]
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL('../../assets/creatures.json', import.meta.url);
const ratio = +process.argv[2] || 0.16;
const pack = JSON.parse(readFileSync(FILE, 'utf8'));

const decode = (b64, Type) => {
  const buf = Buffer.from(b64, 'base64');
  return new Type(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};
const encode = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');

for (const [name, d] of Object.entries(pack.models)) {
  const index = decode(d.index, d.index32 ? Uint32Array : Uint16Array);
  const tris = index.length / 3;
  if (tris < 1500) {
    delete d.lod;
    continue;
  }
  const pos = decode(d.position, Float32Array);
  const target = Math.floor(tris * ratio);
  // Bigger cells, fewer triangles: search for the cell size that meets the target.
  let lo = 0.001;
  let hi = 0.5;
  let out = null;
  for (let k = 0; k < 24; k++) {
    const cellSize = Math.sqrt(lo * hi);
    const got = cluster(index, pos, cellSize * (d.height ?? 1));
    if (got.length / 3 > target) lo = cellSize;
    else {
      hi = cellSize;
      out = got;
    }
  }
  out ??= cluster(index, pos, hi * (d.height ?? 1));
  const lod = new Uint16Array(out);
  d.lod = { index: encode(lod), index32: false };
  console.log(name, tris, '->', out.length / 3);
}
writeFileSync(FILE, JSON.stringify(pack));

/** Triangles left when vertices are snapped to cells of this size. */
function cluster(index, pos, size) {
  const rep = new Map();
  const map = new Uint32Array(pos.length / 3);
  for (let i = 0; i < map.length; i++) {
    const k = `${Math.floor(pos[i * 3] / size)},${Math.floor(pos[i * 3 + 1] / size)},${Math.floor(pos[i * 3 + 2] / size)}`;
    let j = rep.get(k);
    if (j === undefined) rep.set(k, (j = i));
    map[i] = j;
  }
  const seen = new Set();
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    const a = map[index[t]];
    const b = map[index[t + 1]];
    const c = map[index[t + 2]];
    if (a === b || b === c || a === c) continue;
    // The same triangle twice (either way round) is drawn once.
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a, b, c);
  }
  return out;
}
