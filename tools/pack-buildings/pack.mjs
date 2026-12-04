// Assembles village buildings from Quaternius's Medieval Village MegaKit (CC0)
// and packs them into one embedded glTF JSON: assets/buildings.gltf.json.
//
// Each prefab is a list of kit pieces placed on the kit's 2 m grid. Pieces are
// joined per material, normal maps kept and textures shrunk to WebP.
//
//   cd tools/pack-buildings && npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
//   KIT="<path>/Medieval Village MegaKit[Standard]/glTF" node pack.mjs ../../assets/buildings.gltf.json
import { NodeIO, Document } from '@gltf-transform/core';
import { dedup, prune, flatten, join, weld, mergeDocuments, quantize, textureCompress, unpartition, simplify } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';

const KIT = (process.env.KIT ?? '.').replace(/\/?$/, '/');
const OUT = process.argv[2] ?? 'buildings.gltf.json';
const H = 3.12; // storey height
const R = Math.PI / 2;

/** One storey of walls around a w × d metre box: sides list wall piece names, left to right seen from outside. */
function storey(w, d, y, sides, corner = 'Corner_Exterior_Wood') {
  const out = [];
  const put = (names, len, place) =>
    names.forEach((n, k) => {
      if (!n) return;
      const at = place(-len / 2 + 1 + 2 * k);
      out.push([n, ...at]);
      // Window walls are holes: fill them with the matching frame and glass.
      const win = /Window_(Wide_Round|Wide_Flat|Thin_Round)$/.exec(n);
      if (win) {
        out.push([`Window_${win[1]}1`, ...at]);
        // Open shutters on most windows, so the walls are not flat.
        if ((n.length + k + Math.round(y)) % 3 !== 0) out.push([`WindowShutters_${win[1].replace('Thin_Round', 'Thin_Round')}_Open`, ...at]);
      }
    });
  put(sides.front, w, (t) => [t, y, d / 2, 0]);
  put(sides.back, w, (t) => [-t, y, -d / 2, Math.PI]);
  put(sides.right, d, (t) => [w / 2, y, -t, R]);
  put(sides.left, d, (t) => [-w / 2, y, t, -R]);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) out.push([corner, (sx * w) / 2, y, (sz * d) / 2, 0]);
  return out;
}

/** A door leaf in a door wall at offset t along the front. */
const door = (t, d, y = 0, kind = 'Round') => [`Door_1_${kind}`, t - 0.53, y, d / 2 - 0.05, 0];

const P = 'Wall_Plaster_';
const B = 'Wall_UnevenBrick_';
const PREFABS = {
  cottage: [
    ...storey(4, 4, 0, {
      front: [P + 'Door_Round', P + 'Window_Wide_Round'],
      back: [P + 'Window_Thin_Round', P + 'Straight'],
      right: [P + 'Window_Wide_Flat', P + 'Straight'],
      left: [P + 'Straight', P + 'Window_Wide_Flat'],
    }),
    door(-1, 4),
    ['Roof_RoundTiles_4x4', 0, H, 0, 0],
    ['Roof_Front_Brick4', 0, H, 2, 0],
    ['Roof_Front_Brick4', 0, H, -2, Math.PI],
    ['Prop_Chimney2', 1.05, 3.0, -0.9, 0],
  ],
  stonecot: [
    ...storey(4, 4, 0, {
      front: [B + 'Window_Wide_Flat', B + 'Door_Flat'],
      back: [B + 'Straight', B + 'Window_Thin_Round'],
      right: [B + 'Straight', B + 'Window_Wide_Round'],
      left: [B + 'Window_Wide_Round', B + 'Straight'],
    }, 'Corner_ExteriorWide_Wood'),
    door(1, 4, 0, 'Flat'),
    ['Roof_RoundTiles_4x4', 0, H, 0, 0],
    ['Roof_Front_Brick4', 0, H, 2, 0],
    ['Roof_Front_Brick4', 0, H, -2, Math.PI],
  ],
  longhouse: [
    ...storey(4, 6, 0, {
      front: [P + 'Window_Wide_Flat', P + 'Door_Flat'],
      back: [P + 'WoodGrid', P + 'WoodGrid'],
      right: [P + 'Window_Wide_Round', P + 'WoodGrid', P + 'Window_Wide_Round'],
      left: [P + 'Window_Wide_Round', P + 'Straight', P + 'Window_Wide_Round'],
    }),
    door(1, 6, 0, 'Flat'),
    ['Roof_RoundTiles_4x6', 0, H, 0, 0],
    ['Roof_Front_Brick4', 0, H, 3, 0],
    ['Roof_Front_Brick4', 0, H, -3, Math.PI],
    ['Prop_Chimney', -1.05, 2.8, -1.6, 0],
  ],
  townhouse: [
    ...storey(4, 6, 0, {
      front: [B + 'Door_Round', B + 'Window_Wide_Flat'],
      back: [B + 'Straight', B + 'Straight'],
      right: [B + 'Window_Wide_Flat', B + 'Straight', B + 'Window_Wide_Flat'],
      left: [B + 'Straight', B + 'Window_Thin_Round', B + 'Straight'],
    }, 'Corner_ExteriorWide_Wood'),
    door(-1, 6),
    ...storey(4, 6, H, {
      front: [P + 'Window_Wide_Round', P + 'Window_Wide_Round'],
      back: [P + 'WoodGrid', P + 'Window_Thin_Round'],
      right: [P + 'WoodGrid', P + 'Window_Wide_Flat', P + 'WoodGrid'],
      left: [P + 'Window_Wide_Flat', P + 'WoodGrid', P + 'Window_Wide_Flat'],
    }),
    ['Roof_RoundTiles_4x6', 0, 2 * H, 0, 0],
    ['Roof_Front_Brick4', 0, 2 * H, 3, 0],
    ['Roof_Front_Brick4', 0, 2 * H, -3, Math.PI],
    ['Prop_Chimney2', 1.05, 5.9, 1.6, 0],
  ],
  hall: [
    ...storey(6, 8, 0, {
      front: [B + 'Window_Wide_Round', B + 'Door_Round', B + 'Window_Wide_Round'],
      back: [B + 'Window_Thin_Round', B + 'Straight', B + 'Window_Thin_Round'],
      right: [B + 'Window_Wide_Round', B + 'Straight', B + 'Straight', B + 'Window_Wide_Round'],
      left: [B + 'Window_Wide_Round', B + 'Straight', B + 'Straight', B + 'Window_Wide_Round'],
    }, 'Corner_ExteriorWide_Wood'),
    door(0, 8),
    ['Roof_RoundTiles_6x8', 0, H, 0, 0],
    ['Roof_Front_Brick6', 0, H, 4, 0],
    ['Roof_Front_Brick6', 0, H, -4, Math.PI],
    ['Prop_Chimney', 1.6, 3.4, -2.2, 0],
  ],
  tallhouse: [
    ...storey(4, 4, 0, {
      front: [B + 'Door_Round', B + 'Window_Wide_Flat'],
      back: [B + 'Straight', B + 'Window_Thin_Round'],
      right: [B + 'Window_Thin_Round', B + 'Straight'],
      left: [B + 'Straight', B + 'Window_Thin_Round'],
    }, 'Corner_ExteriorWide_Wood'),
    door(-1, 4),
    ...storey(4, 4, H, {
      front: [P + 'Window_Wide_Round', P + 'Window_Wide_Round'],
      back: [P + 'WoodGrid', P + 'Window_Wide_Flat'],
      right: [P + 'Window_Wide_Flat', P + 'WoodGrid'],
      left: [P + 'WoodGrid', P + 'Window_Wide_Flat'],
    }),
    ['Balcony_Simple_Straight', -1, H, 2, 0],
    ['Balcony_Simple_Straight', 1, H, 2, 0],
    ...storey(4, 4, 2 * H, {
      front: [P + 'Window_Thin_Round', P + 'Window_Thin_Round'],
      back: [P + 'WoodGrid', P + 'WoodGrid'],
      right: [P + 'WoodGrid', P + 'Window_Thin_Round'],
      left: [P + 'Window_Thin_Round', P + 'WoodGrid'],
    }),
    ['Roof_RoundTiles_4x4', 0, 3 * H, 0, 0],
    ['Roof_Front_Brick4', 0, 3 * H, 2, 0],
    ['Roof_Front_Brick4', 0, 3 * H, -2, Math.PI],
    ['Prop_Chimney2', 1.05, 3 * H - 0.12, -0.9, 0],
  ],
  guildhall: [
    ...storey(6, 8, 0, {
      front: [B + 'Window_Wide_Round', B + 'Door_Round', B + 'Window_Wide_Round'],
      back: [B + 'Straight', B + 'Window_Wide_Flat', B + 'Straight'],
      right: [B + 'Window_Wide_Round', B + 'Window_Wide_Round', B + 'Window_Wide_Round', B + 'Window_Wide_Round'],
      left: [B + 'Window_Wide_Round', B + 'Straight', B + 'Straight', B + 'Window_Wide_Round'],
    }, 'Corner_ExteriorWide_Wood'),
    door(0, 8),
    ...storey(6, 8, H, {
      front: [P + 'Window_Wide_Round', P + 'Window_Wide_Round', P + 'Window_Wide_Round'],
      back: [P + 'WoodGrid', P + 'Window_Wide_Flat', P + 'WoodGrid'],
      right: [P + 'Window_Wide_Flat', P + 'WoodGrid', P + 'WoodGrid', P + 'Window_Wide_Flat'],
      left: [P + 'Window_Wide_Flat', P + 'Window_Wide_Flat', P + 'Window_Wide_Flat', P + 'Window_Wide_Flat'],
    }),
    ['Balcony_Simple_Straight', -2, H, 4, 0],
    ['Balcony_Simple_Straight', 0, H, 4, 0],
    ['Balcony_Simple_Straight', 2, H, 4, 0],
    ['Roof_RoundTiles_6x8', 0, 2 * H, 0, 0],
    ['Roof_Front_Brick6', 0, 2 * H, 4, 0],
    ['Roof_Front_Brick6', 0, 2 * H, -4, Math.PI],
    ['Prop_Chimney', 2.2, 2 * H + 0.3, -2.6, 0],
  ],
  crate: [['Prop_Crate', 0, 0, 0, 0]],
  wagon: [['Prop_Wagon', 0, 0, 1.1, 0]],
  fence: [['Prop_WoodenFence_Single', 0, 0, 0, 0]],
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const cache = new Map();
async function piece(name) {
  if (!cache.has(name)) cache.set(name, await io.read(KIT + name + '.gltf'));
  return cache.get(name);
}

/** Copy a document (pieces are reused many times). */
async function clone(doc) {
  return io.readJSON(await io.writeJSON(doc));
}

const target = new Document();
target.createBuffer();
for (const [name, list] of Object.entries(PREFABS)) {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene();
  doc.getRoot().setDefaultScene(scene);
  for (const [pieceName, x, y, z, rot] of list) {
    const src = await clone(await piece(pieceName));
    for (const b of src.getRoot().listBuffers()) b.setURI('');
    const map = mergeDocuments(doc, src);
    const srcScene = src.getRoot().getDefaultScene() ?? src.getRoot().listScenes()[0];
    const holder = doc.createNode(pieceName).setTranslation([x, y, z]).setRotation([0, Math.sin(rot / 2), 0, Math.cos(rot / 2)]);
    const copied = map.get(srcScene);
    for (const n of copied.listChildren()) {
      copied.removeChild(n);
      holder.addChild(n);
    }
    copied.dispose();
    scene.addChild(holder);
  }
  // Merged pieces bring their own copies of each material: keep one per name.
  const byName = new Map();
  for (const m of doc.getRoot().listMaterials()) {
    const keep = byName.get(m.getName());
    if (!keep) byName.set(m.getName(), m);
    else {
      for (const p of doc.getRoot().listMeshes().flatMap((me) => me.listPrimitives())) if (p.getMaterial() === m) p.setMaterial(keep);
      m.dispose();
    }
  }
  await doc.transform(unpartition(), dedup(), prune(), flatten(), join({ keepNamed: false }), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.45, error: 0.0012 }), prune());
  const root = doc.createNode(name);
  for (const n of scene.listChildren()) {
    scene.removeChild(n);
    root.addChild(n);
  }
  scene.addChild(root);
  const tris = doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + p.getIndices().getCount() / 3, 0), 0);
  console.log(name.padEnd(10), `${list.length} pieces`, `${tris} tris`, doc.getRoot().listMaterials().map((m) => m.getName()).join(' '));
  mergeDocuments(target, doc);
}
const scenes = target.getRoot().listScenes();
for (const s of scenes.slice(1)) {
  for (const n of s.listChildren()) scenes[0].addChild(n);
  s.dispose();
}
target.getRoot().setDefaultScene(scenes[0]);
// One material per name across every prefab.
const byName = new Map();
for (const m of target.getRoot().listMaterials()) {
  const keep = byName.get(m.getName());
  if (!keep) byName.set(m.getName(), m);
  else {
    for (const p of target.getRoot().listMeshes().flatMap((me) => me.listPrimitives())) if (p.getMaterial() === m) p.setMaterial(keep);
    m.dispose();
  }
}
for (const m of target.getRoot().listMaterials()) {
  // Normal maps stay: walls and roof tiles need their relief under real lighting.
  m.setMetallicRoughnessTexture(null).setOcclusionTexture(null).setMetallicFactor(0).setRoughnessFactor(0.85);
  if (m.getName() === 'MI_WindowGlass') m.setAlphaMode('OPAQUE').setBaseColorFactor([0.16, 0.2, 0.26, 1]);
}
await target.transform(
  unpartition(),
  dedup(),
  prune(),
  quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 14 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [256, 256], quality: 80, slots: /normal/ }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 78, slots: /baseColor/ }),
);
// Embed everything so a static host serves one JSON file.
const { json, resources } = await io.writeJSON(target);
const dataUri = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
for (const b of json.buffers ?? []) if (b.uri && resources[b.uri]) b.uri = dataUri('application/octet-stream', resources[b.uri]);
for (const im of json.images ?? []) if (im.uri && resources[im.uri]) im.uri = dataUri(im.mimeType ?? 'image/webp', resources[im.uri]);
writeFileSync(OUT, JSON.stringify(json));
console.log('wrote', OUT, (JSON.stringify(json).length / 1e6).toFixed(2), 'MB');
