// Packs the nature models into one embedded glTF JSON (assets/nature.gltf.json):
//  - trees and bushes grown with ez-tree (tools/bake-trees, a GLB),
//  - boulders from Poly Haven (CC0), simplified with meshoptimizer,
//  - ground cover (grass, ferns, flowers...) kept from the current pack.
//
//   node pack.mjs <trees.glb> <poly haven rocks folder> <old nature.gltf.json> <out.gltf.json>
// Needs @gltf-transform/core, /extensions, /functions, meshoptimizer and sharp.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, dedup, prune, textureCompress, mergeDocuments, unpartition, quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const [TREES, ROCKS, OLD, OUT] = process.argv.slice(2);
const ROCK_MODELS = { Rock_Medium_1: 'boulder_01', Rock_Medium_2: 'namaqualand_boulder_02', Rock_Medium_3: 'namaqualand_boulder_04' };
const ROCK_TRIS = 700;
const COVER = /^(Grass|Fern|Flower|Mushroom|Clover|Plant)/;

await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const target = new Document();
target.createBuffer();

function adopt(doc, keep) {
  for (const b of doc.getRoot().listBuffers()) b.setURI('');
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  for (const n of scene.listChildren()) if (!keep(n)) n.dispose();
  mergeDocuments(target, doc);
}

const triCount = (doc) => doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);

// Trees: each top-level node is one model, with bark and leaf meshes under it.
{
  const doc = await io.read(TREES);
  const scene = doc.getRoot().listScenes()[0];
  for (const top of scene.listChildren()) {
    // The exporter wraps everything in one group; lift the models out of it.
    if (!/_/.test(top.getName()) || !top.getMesh()) {
      for (const c of top.listChildren()) {
        if (c.listChildren().length) {
          top.removeChild(c);
          scene.addChild(c);
        }
      }
    }
  }
  for (const m of doc.getRoot().listMaterials()) {
    m.setMetallicFactor(0).setRoughnessFactor(/Leaves/.test(m.getName()) ? 0.75 : 0.95);
    m.setOcclusionTexture(null).setMetallicRoughnessTexture(null);
  }
  for (const n of scene.listChildren()) if (!n.listChildren().length && !n.getMesh()) n.dispose();
  console.log('trees', scene.listChildren().map((n) => n.getName()).join(' '), Math.round(triCount(doc)), 'tris');
  adopt(doc, () => true);
}

// Rocks: simplify, keep the colour and normal maps.
for (const [name, id] of Object.entries(ROCK_MODELS)) {
  const doc = await io.read(path.join(ROCKS, id, `${id}_1k.gltf`));
  await doc.transform(weld());
  for (const p of doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) {
    const pos = p.getAttribute('POSITION');
    const arr = new Float32Array(pos.getCount() * 3);
    const v = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      arr.set(v, i * 3);
    }
    const ind = new Uint32Array(p.getIndices().getArray());
    let [out] = MeshoptSimplifier.simplify(ind, arr, 3, ROCK_TRIS * 3, 0.05, []);
    if (out.length / 3 > ROCK_TRIS * 1.5) [out] = MeshoptSimplifier.simplifySloppy(ind, arr, 3, null, ROCK_TRIS * 3, 0.05);
    p.getIndices().setArray(new Uint32Array(out));
  }
  for (const m of doc.getRoot().listMaterials()) {
    m.setName('Rock_' + id).setMetallicFactor(0).setRoughnessFactor(0.9);
    m.setOcclusionTexture(null).setMetallicRoughnessTexture(null);
  }
  const scene = doc.getRoot().listScenes()[0];
  const root = doc.createNode(name);
  for (const n of scene.listChildren()) {
    scene.removeChild(n);
    root.addChild(n);
  }
  scene.addChild(root);
  console.log(name, id, Math.round(triCount(doc)), 'tris');
  adopt(doc, () => true);
}

// Ground cover from the old pack.
{
  const json = JSON.parse(fs.readFileSync(OLD, 'utf8'));
  const resources = {};
  const fromData = (uri, key) => {
    const b64 = uri.slice(uri.indexOf(',') + 1);
    resources[key] = new Uint8Array(Buffer.from(b64, 'base64'));
    return key;
  };
  json.buffers?.forEach((b, i) => b.uri?.startsWith('data:') && (b.uri = fromData(b.uri, `b${i}.bin`)));
  json.images?.forEach((im, i) => im.uri?.startsWith('data:') && (im.uri = fromData(im.uri, `i${i}.${im.mimeType === 'image/png' ? 'png' : 'webp'}`)));
  const doc = await io.readJSON({ json, resources });
  adopt(doc, (n) => COVER.test(n.getName()));
}

const scenes = target.getRoot().listScenes();
for (const s of scenes.slice(1)) {
  for (const n of s.listChildren()) scenes[0].addChild(n);
  s.dispose();
}
target.getRoot().setDefaultScene(scenes[0]);
// One material per name.
const byName = new Map();
for (const m of target.getRoot().listMaterials()) {
  const keep = byName.get(m.getName());
  if (!keep) byName.set(m.getName(), m);
  else {
    for (const p of target.getRoot().listMeshes().flatMap((me) => me.listPrimitives())) if (p.getMaterial() === m) p.setMaterial(keep);
    m.dispose();
  }
}
await target.transform(
  unpartition(),
  dedup(),
  prune(),
  quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }),
);
// Normal maps can be smaller.
for (const m of target.getRoot().listMaterials()) {
  const t = m.getNormalTexture();
  if (t && !t.getExtras().small) {
    t.setImage(new Uint8Array(await sharp(Buffer.from(t.getImage())).resize(256, 256).webp({ quality: 85 }).toBuffer()));
    t.setExtras({ small: true });
  }
}
const { json, resources } = await io.writeJSON(target);
for (const [k, v] of Object.entries(resources)) console.log('  ', k, (v.length / 1024).toFixed(0) + 'k');
const dataUri = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
for (const b of json.buffers ?? []) if (b.uri && resources[b.uri]) b.uri = dataUri('application/octet-stream', resources[b.uri]);
for (const im of json.images ?? []) if (im.uri && resources[im.uri]) im.uri = dataUri(im.mimeType ?? 'image/webp', resources[im.uri]);
fs.writeFileSync(OUT, JSON.stringify(json));
console.log('models', scenes[0].listChildren().map((n) => n.getName()).join(' '));
console.log('materials', target.getRoot().listMaterials().map((m) => m.getName()).join(' '));
console.log('wrote', OUT, (JSON.stringify(json).length / 1e6).toFixed(2), 'MB');
