// Usage: THREE_DIR=<three package> MO_DIR=<meshoptimizer package> SRC=<folder of source models> node tools/bake-creatures/bake.cjs [names...]
// Bakes the models listed in specs.json into assets/creatures.json.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const here = __dirname;
const out = path.join(here, '../../assets/creatures.json');
const THREE_DIR = process.env.THREE_DIR;
const SRC = process.env.SRC;
const MO_DIR = process.env.MO_DIR;
const specs = JSON.parse(fs.readFileSync(path.join(here, 'specs.json'), 'utf8'));
const types = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = null;
  if (url.startsWith('/three/')) file = path.join(THREE_DIR, url.slice(7));
  else if (url.startsWith('/src/')) file = path.join(SRC, url.slice(5));
  else if (url.startsWith('/mo/')) file = path.join(MO_DIR, url.slice(4));
  else if (url.startsWith('/tool/')) file = path.join(here, url.slice(6));
  if (!file || !fs.existsSync(file)) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(8791, r));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/404/.test(m.text()) && console.log(m.type(), m.text()));
  await page.goto('http://localhost:8791/tool/bake.html');
  await page.waitForFunction(() => window.ready);
  const wanted = process.argv.slice(2);
  const result = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { version: 1, models: {} };
  for (const spec of specs.models) {
    if (wanted.length && !wanted.includes(spec.name)) continue;
    const s = JSON.parse(JSON.stringify(spec));
    const src = (f) => '/src/' + f;
    s.file = src(s.file);
    s.animFiles = (s.animFiles ?? []).map(src);
    for (const p of (s.parts ??= [])) p.file = src(p.file);
    for (const k of Object.keys(s.textures ?? {})) s.textures[k] = src(s.textures[k]);
    Object.assign(s.roles ??= {}, specs.roleSets?.[s.roleSet] ?? {}, spec.roles ?? {});
    s.clips = { ...(specs.clipSets?.[s.clipSet] ?? {}), ...(spec.clips ?? {}) };
    const r = await page.evaluate((s) => window.bake(s), s);
    console.log(JSON.stringify(r.info), Math.round(JSON.stringify(r.data).length / 1024) + ' KB');
    result.models[spec.name] = { ...r.data, species: spec.species, palette: spec.palette ?? spec.species };
  }
  fs.writeFileSync(out, JSON.stringify(result));
  console.log('wrote', out, Math.round(fs.statSync(out).size / 1024) + ' KB');
  await browser.close();
  server.close();
})();
