// Stamps every file the page loads with a hash of its contents, so a browser
// never mixes a cached old file with new ones after an update:
//  - src/build.js gets the hashes of the assets and the world-generation worker,
//  - index.html's import map sends each module to its stamped address,
//    and the stylesheet and main script are stamped too.
// Run after changing any file the game loads:   npm run stamp
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const hash = (file) => createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex').slice(0, 10);
function walk(dir, test, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, test, out);
    else if (test(rel)) out.push(relative(ROOT, join(ROOT, rel)));
  }
  return out;
}

const assets = walk('assets', (f) => f.endsWith('.json')).sort();
const versions = Object.fromEntries([...assets, 'src/sim/worldgen.worker.js'].map((f) => [f, hash(f)]));
writeFileSync(join(ROOT, 'src/build.js'), `// Written by tools/stamp.mjs: content hashes of the files fetched at run time,
// added to their addresses so an update is never mixed with cached old files.
export const VERSIONS = ${JSON.stringify(versions, null, 2)};

/** Version of a file, by its path from the project root. */
export function versionOf(path) {
  return VERSIONS[path] ?? '';
}

/** The stamped address of a file, by its path from the project root. */
export function assetUrl(path) {
  const v = VERSIONS[path];
  return v ? \`\${path}?v=\${v}\` : path;
}
`);

const modules = walk('src', (f) => f.endsWith('.js') && !f.endsWith('.worker.js')).sort();
const addons = walk('vendor/addons', (f) => f.endsWith('.js')).sort();
const imports = { three: `./vendor/three.module.min.js?v=${hash('vendor/three.module.min.js')}`, 'three/addons/': './vendor/addons/' };
for (const f of addons) imports[`three/addons/${f.slice('vendor/addons/'.length)}`] = `./${f}?v=${hash(f)}`;
for (const f of modules) imports[`./${f}`] = `./${f}?v=${hash(f)}`;
let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">${JSON.stringify({ imports })}</script>`);
html = html.replace(/<script type="module" src="src\/main\.js[^"]*"><\/script>/, `<script type="module" src="src/main.js?v=${hash('src/main.js')}"></script>`);
html = html.replace(/<link rel="stylesheet" href="style\.css[^"]*">/, `<link rel="stylesheet" href="style.css?v=${hash('style.css')}">`);
writeFileSync(join(ROOT, 'index.html'), html);
console.log(`stamped ${modules.length} modules, ${addons.length + 1} vendor files, ${assets.length} assets`);
