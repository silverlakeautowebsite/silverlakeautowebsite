// Runs the share-page builder on the test cars (tests/seed-public.js), offline, and checks the model grouping:
// every published car keeps its page (old links), drafts get none, and the text describes the car's trim.
// Run:  node tests/share-test.mjs     (no server or browser needed; writes to tests/out/share)

import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tests', 'out', 'share');
const DATA = path.join(ROOT, 'tests', 'out', 'share-data.json');

const sandbox = { window: {} };
vm.runInNewContext(await readFile(path.join(ROOT, 'tests', 'seed-public.js'), 'utf8'), sandbox);
await mkdir(path.dirname(DATA), { recursive: true });
await rm(OUT, { recursive: true, force: true });
await writeFile(DATA, JSON.stringify(sandbox.window.FAKE.db));
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-share-pages.mjs')], {
  env: { ...process.env, SHARE_DATA: DATA, SHARE_OUT: OUT, SITE_URL: 'https://example.test/' }, stdio: 'pipe'
});

let failed = 0;
function check(name, ok, info) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(info)));
  if (!ok) failed++;
}
const read = (rel) => readFile(path.join(OUT, rel), 'utf8').catch(() => '');
const meta = (html, prop) => ((html.match(new RegExp('<meta property="' + prop + '" content="([^"]*)"')) || [])[1] || '')
  .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

const manifest = JSON.parse(await read('manifest.json') || '{"slugs":[]}');
const want = ['tesla-model-y', 'byd-seal', 'zeekr-001', 'mercedes-c200', 'mercedes-eqs', 'mercedes-eqs-2', 'mercedes-eqs-edition-1', 'mercedes-eqs-3'];
check('share: every published car keeps its page (old links)', want.every((s) => manifest.slugs.includes(s)) && manifest.slugs.length === want.length, manifest.slugs);
const files = await readdir(OUT);
check('share: no page for drafts', !files.some((f) => /deepal|night/.test(f)) && !manifest.slugs.some((s) => /deepal|night/.test(s)), files);

const red = await read('mercedes-eqs.html'), redAr = await read('ar/mercedes-eqs.html');
check('share: EN trim page counts the colours of all its cars', /2 colors in stock/.test(meta(red, 'og:description')), meta(red, 'og:description'));
check('share: AR trim page counts the colours of all its cars', /موجودة بـ 2 ألوان/.test(meta(redAr, 'og:description')), meta(redAr, 'og:description'));
check('share: page opens the model page with that car', red.includes('car.html?slug=mercedes-eqs"') || red.includes("car.html?slug=mercedes-eqs\""), '');
const black = await read('mercedes-eqs-2.html');
check('share: the second car of the trim opens with its own slug', /car\.html\?slug=mercedes-eqs-2/.test(black), '');
const soldInTrim = await read('mercedes-eqs-3.html');
check('share: a sold car whose trim is still in stock says in stock', /^In stock now/.test(meta(soldInTrim, 'og:description')), meta(soldInTrim, 'og:description'));
const ed1 = await read('mercedes-eqs-edition-1.html');
check('share: a second trim has its own title and one colour', /Mercedes EQS Edition 1/.test(meta(ed1, 'og:title')) && !/colors in stock/.test(meta(ed1, 'og:description')), meta(ed1, 'og:description'));
const tesla = await read('tesla-model-y.html');
check('share: a sold model still says sold', /^Sold at SilverLake Auto/.test(meta(tesla, 'og:description')), meta(tesla, 'og:description'));
const arPage = await read('ar/mercedes-eqs-2.html');
check('share: Arabic page is RTL and opens the Arabic car page', /dir="rtl"/.test(arPage) && /slug=mercedes-eqs-2&amp;lang=ar|slug=mercedes-eqs-2&lang=ar/.test(arPage), '');

console.log(failed ? 'FAILED: ' + failed : 'ALL PASSED');
process.exit(failed ? 1 : 0);
