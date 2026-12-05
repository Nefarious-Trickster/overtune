// Written by tools/stamp.mjs: content hashes of the files fetched at run time,
// added to their addresses so an update is never mixed with cached old files.
export const VERSIONS = {
  "assets/buildings.gltf.json": "5a4e232fab",
  "assets/creatures.json": "0eeac1fccb",
  "assets/ground.json": "e8ed467f50",
  "assets/nature.gltf.json": "e9834e7235",
  "assets/structures.json": "967444dd1a",
  "src/sim/worldgen.worker.js": "961689723b"
};

/** Version of a file, by its path from the project root. */
export function versionOf(path) {
  return VERSIONS[path] ?? '';
}

/** The stamped address of a file, by its path from the project root. */
export function assetUrl(path) {
  const v = VERSIONS[path];
  return v ? `${path}?v=${v}` : path;
}
