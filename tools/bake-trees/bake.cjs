// Bakes the trees: opens bake.html in headless Chromium (repo served through
// request interception, ez-tree from EZ_TREE_DIR and three's exporter from
// THREE_DIR, the three 0.170 package), saves a preview and a GLB.
//   EZ_TREE_DIR=<.../@dgreenheck/ez-tree> THREE_DIR=<.../three> node tools/bake-trees/bake.cjs <out.glb> <preview.png>
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const EZ = process.env.EZ_TREE_DIR;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.on('console', (m) => m.type() === 'error' && console.log(m.text()));
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.route('http://bake.local/**', (r) => {
    const u = new URL(r.request().url());
    const p = decodeURIComponent(u.pathname);
    let f = p.startsWith('/ez/') ? path.join(EZ, p.slice(4)) : path.join(ROOT, p);
    if (!fs.existsSync(f) && p.startsWith('/vendor/addons/')) f = path.join(process.env.THREE_DIR, 'examples/jsm', p.slice('/vendor/addons/'.length));
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: 'no' });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] ?? 'application/octet-stream' });
  });
  await page.goto('http://bake.local/tools/bake-trees/bake.html');
  await page.waitForFunction(() => window.ready, null, { timeout: 240000 });
  console.table(await page.evaluate(() => window.stats));
  if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
  if (process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(await page.evaluate(() => window.exportAll()), 'base64'));
  await browser.close();
})();
