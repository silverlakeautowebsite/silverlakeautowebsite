// Imports the owner's cars from photo folders into the admin as DRAFTS (is_published = false).
// The rows and files are written exactly like js/admin.js writes them, so the admin shows these cars like any car
// added by hand:
//   cars ........ brand, model, trim_name, year, slug, sort_order (max + 1), is_published false (specs, price,
//                 description and energy type stay empty)
//   car_colors .. name_en, name_ar, exterior_hex, interior_hex null, is_sold false, sort_order 0, 1, 2 …
//   car_photos .. storage_path cars/<car id>/general/<time>-<random>.webp, sort_order 0, 1, 2 … (0 = the cover)
//   brands ...... site/brands.json in the car-photos bucket ({ name, logo: '' } for a new brand)
// Trims of the same brand + model are separate cars rows; the website groups them on one car page.
//
// Two steps (the source folders are only read, never changed):
// Add --car <key> (upload: <key>,<key>) to do one car only; run with node --expose-gc to free memory after each photo.
//   node scripts/import-cars.mjs prepare --work <folder outside the repo> [--src "D:\silverlake drive"] [--denza <extracted zip folder>]
//       Converts every photo to WebP (max 1920 px long side, quality 80, EXIF rotation applied, metadata removed)
//       into <work>/<car>/, skipping videos, "(1)" copies and duplicates (same content or the same picture),
//       and makes numbered contact sheets in <work>/sheets/ to choose from.
//       Then write <work>/selection.json: { "<car key>": ["003.webp", "010.webp", …] } (first = cover, max 20;
//       a cover may be { "file": "003.webp", "top": 0.35 }: a 4:3 landscape cut of a portrait photo, see photoBytes).
//   node scripts/import-cars.mjs upload --work <same folder>
//       Asks for the admin email and password (hidden), signs in with js/config.js URL + publishable key and
//       uploads as that user. Safe to run again: a car with the same brand + model + trim is skipped.
//       The password is only kept in memory; it is never written or printed.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

sharp.cache(false);
sharp.concurrency(1);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_SIDE = 1920, QUALITY = 80, MAX_PHOTOS = 20;
const IMAGE = /\.(jpe?g|heic|heif|png|webp)$/i;
const VIDEO = /\.(mov|mp4|m4v|avi|webm)$/i;
const COPY = /\(\d+\)\.[a-z0-9]+$/i;   // "IMG_1234 (1).JPG"

const COLORS = {
  'Black':                 ['أسود', '#111111'],
  'Bronze':                ['برونزي', '#8C6A4A'],
  'White':                 ['أبيض', '#F4F4F4'],
  'Black Gray':            ['رصاصي غامق', '#3A3D40'],
  'Dark blue':             ['أزرق غامق', '#1B2A4A'],
  '2-tone White & Black':  ['أبيض وأسود', '#F4F4F4']
};

// key: folder in the work folder. src: folder inside the source folder (or 'denza' = the extracted zip).
// photos: false = no photos (the 650 trim: a photo file can belong to only one car, because deleting a car in
// the admin deletes its files). draftSlug: the model is not known yet, so the car gets a stand-in address that the
// admin replaces with the real one on the first Save (like a draft made by the first photo).
const CARS = [
  { key: 'lynk-08',    src: '08',                  brand: 'Lynk & Co', model: '08' },
  { key: 'lynk-900',   src: 'Lynk & Co 900 2026',  brand: 'Lynk & Co', model: '900', year: 2026 },   // groups with the published 900
  { key: 'deepal-s05', src: 'Deepal S05',          brand: 'Deepal',    model: 'S05' },
  { key: 'nevo-q05',   src: 'changan nevo q05',    brand: 'Changan',   model: 'Q05' },   // groups with the published Changan Q05
  { key: 'bestune-nat', src: 'Bestune-NAT',        brand: 'Bestune',   model: 'NAT' },
  { key: 'denza-z9',   src: 'denza',               brand: 'Denza',     model: 'Z9' },
  { key: 'aion-530',   src: 'Aion',                brand: 'GAC Aion',  model: 'i60', trim: '530', colors: ['Black', 'Bronze'] },
  { key: 'aion-650',   src: null,                  brand: 'GAC Aion',  model: 'i60', trim: '650', colors: ['White', 'Black Gray', 'Dark blue', 'Black'], photos: false },
  { key: 'aion-210',   src: 'New folder/aion',     brand: 'GAC Aion',  model: 'i60', trim: '210 REEV', colors: ['Dark blue', 'Black', '2-tone White & Black'] },
  { key: 'deepal-x',   src: 'deepal',              brand: 'Deepal',    model: 'CHECK MODEL', draftSlug: true }
  // Not imported: "nevo" (the same car as "changan nevo q05"), "lynk&co.zip" (same as "08"),
  // "New folder\aion.zip" (same as its folder).
];

function args() {
  const a = process.argv.slice(2), o = { cmd: a[0] };
  for (let i = 1; i < a.length; i += 2) o[a[i].replace(/^--/, '')] = a[i + 1];
  return o;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out.sort((x, y) => x.localeCompare(y));
}

// One photo at a time, as little memory as possible: a JPEG is read by sharp straight from the file and made
// smaller while it is decoded; a HEIC is first turned into a JPEG (heic-convert), then the same way.
async function toWebp(file) {
  let input = file;
  if (/\.hei[cf]$/i.test(file)) {
    // ImageMagick (when installed) decodes HEIC with a small, fixed amount of memory; heic-convert needs much more.
    const r = spawnSync('magick', ['-limit', 'memory', '64MiB', '-limit', 'map', '128MiB', file, '-auto-orient',
      '-resize', MAX_SIDE + 'x' + MAX_SIDE + '>', '-quality', '95', 'jpg:-'], { maxBuffer: 64 * 1024 * 1024 });
    if (!r.error && r.status === 0 && r.stdout.length) input = r.stdout;
    else {
      const { default: heicConvert } = await import('heic-convert');
      input = Buffer.from(await heicConvert({ buffer: fs.readFileSync(file), format: 'JPEG', quality: 0.92 }));
    }
  }
  const out = await sharp(input, { failOn: 'none', sequentialRead: true })
    .rotate()   // EXIF rotation; the output keeps no metadata
    .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer({ resolveWithObject: true });
  input = null;
  return out;
}

function sha1(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

function freeMemory() { if (global.gc) global.gc(); }

// 64-bit difference hash: the same picture saved twice (or converted) gives (almost) the same hash.
async function dhash(buf) {
  const px = await sharp(buf).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
  let h = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return h;
}
function hamming(a, b) { let x = a ^ b, n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; }

// Sharpness (spread of the edge picture) and brightness, on a 800 px copy.
async function quality(buf) {
  const small = sharp(buf).greyscale().resize(800, 800, { fit: 'inside' });
  const edges = await small.clone().convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0] }).stats();
  const st = await small.stats();
  return { sharp: Math.round(edges.channels[0].stdev * 10) / 10, light: Math.round(st.channels[0].mean) };
}

async function prepare(o) {
  const src = path.resolve(o.src || 'D:/silverlake drive');
  const work = path.resolve(o.work || '');
  if (!o.work || work.toLowerCase().startsWith(ROOT.toLowerCase())) throw new Error('--work must be a folder outside the repo');
  fs.mkdirSync(path.join(work, 'sheets'), { recursive: true });
  for (const car of CARS) {
    if (!car.src || (o.car && o.car !== car.key)) continue;
    const dir = car.src === 'denza' ? path.resolve(o.denza || '') : path.join(src, car.src);
    if (!fs.existsSync(dir)) { console.log('MISSING', car.key, dir); continue; }
    const out = path.join(work, car.key);
    fs.mkdirSync(out, { recursive: true });
    const items = [], skipped = [], sums = {};
    let n = 0;
    for (const file of walk(dir)) {
      const rel = path.relative(dir, file);
      if (VIDEO.test(file)) { skipped.push([rel, 'video']); continue; }
      if (!IMAGE.test(file)) { skipped.push([rel, 'not a photo']); continue; }
      if (COPY.test(path.basename(file))) { skipped.push([rel, 'copy "(n)"']); continue; }
      const sum = await sha1(file);
      if (sums[sum]) { skipped.push([rel, 'same file as ' + sums[sum]]); continue; }
      sums[sum] = rel;
      freeMemory();
      let webp;
      try { webp = await toWebp(file); } catch (e) { skipped.push([rel, 'cannot open: ' + e.message]); continue; }
      const hash = await dhash(webp.data);
      const twin = items.find((it) => hamming(it.hash, hash) <= 4);
      if (twin) {
        // The same picture twice: keep the bigger one.
        if (webp.info.width * webp.info.height <= twin.w * twin.h) { skipped.push([rel, 'same picture as ' + twin.src]); continue; }
        skipped.push([twin.src, 'same picture as ' + rel]);
        Object.assign(twin, { src: rel, w: webp.info.width, h: webp.info.height, bytes: webp.data.length, hash, ...(await quality(webp.data)) });
        fs.writeFileSync(path.join(out, twin.file), webp.data);
        continue;
      }
      const name = String(++n).padStart(3, '0') + '.webp';
      fs.writeFileSync(path.join(out, name), webp.data);
      items.push({ file: name, src: rel, w: webp.info.width, h: webp.info.height, bytes: webp.data.length, hash, ...(await quality(webp.data)) });
    }
    fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ items: items.map(({ hash, ...r }) => r), skipped }, null, 1));
    await sheets(car.key, out, items, path.join(work, 'sheets'));
    console.log(car.key, items.length, 'photos,', skipped.length, 'skipped');
  }
}

// Numbered thumbnails, 6 x 5 per sheet, with size, sharpness and brightness.
async function sheets(key, dir, items, outDir) {
  const W = 300, H = 200, COLS = 6, ROWS = 5, PER = COLS * ROWS;
  for (let s = 0; s * PER < items.length; s++) {
    const part = items.slice(s * PER, (s + 1) * PER);
    const rows = Math.ceil(part.length / COLS);
    const tiles = [];
    for (let i = 0; i < part.length; i++) {
      const it = part[i];
      const thumb = await sharp(path.join(dir, it.file)).resize(W, H, { fit: 'contain', background: '#222' }).toBuffer();
      const label = `${it.file.slice(0, 3)} ${it.w}x${it.h} s${it.sharp} l${it.light}`;
      const svg = Buffer.from(`<svg width="${W}" height="22" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="22" fill="#000" opacity=".75"/><text x="4" y="16" font-family="Arial" font-size="15" fill="#ff0">${label}</text></svg>`);
      const left = (i % COLS) * W, top = Math.floor(i / COLS) * H;
      tiles.push({ input: thumb, left, top }, { input: svg, left, top });
    }
    await sharp({ create: { width: COLS * W, height: rows * H, channels: 3, background: '#000' } })
      .composite(tiles).jpeg({ quality: 70 }).toFile(path.join(outDir, `${key}-${s + 1}.jpg`));
  }
}

/* ---------- upload ---------- */

function ask(question, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else if (!/[\r\n]/.test(s)) rl.output.write('*'.repeat(s.length)); };
    }
    rl.question(question, (v) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(v); });
  });
}

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}
function rand() { return Math.random().toString(36).slice(2, 8); }
function norm(v) { return String(v === null || v === undefined ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); }

function config() {
  const txt = fs.readFileSync(path.join(ROOT, 'js', 'config.js'), 'utf8');
  const get = (k) => (txt.match(new RegExp(k + ":\\s*'([^']+)'")) || [])[1];
  return { url: get('SUPABASE_URL'), key: get('SUPABASE_KEY'), bucket: get('PHOTO_BUCKET') || 'car-photos' };
}

// A chosen photo is "003.webp", or { "file": "003.webp", "top": 0.35 } for a landscape cover cut from a portrait
// photo: the full width, 4:3, starting at that fraction of the height (made again as WebP, quality 80).
function itemFile(item) { return typeof item === 'string' ? item : item.file; }
async function photoBytes(work, key, item) {
  const file = path.join(work, key, itemFile(item));
  if (typeof item === 'string' || item.top === undefined) return fs.readFileSync(file);
  const m = await sharp(file).metadata();
  const h = Math.min(m.height, Math.round(m.width * 3 / 4));
  const top = Math.max(0, Math.min(m.height - h, Math.round(m.height * item.top)));
  return sharp(file).extract({ left: 0, top, width: m.width, height: h }).webp({ quality: QUALITY }).toBuffer();
}

function must(r, what) {
  if (r.error) throw new Error(what + ': ' + (r.error.message || JSON.stringify(r.error)));
  return r.data;
}

async function upload(o) {
  const work = path.resolve(o.work || '');
  const selFile = path.join(work, 'selection.json');
  if (!o.work || !fs.existsSync(selFile)) throw new Error('No ' + selFile + ' (run prepare and choose the photos first)');
  const selection = JSON.parse(fs.readFileSync(selFile, 'utf8'));
  const CHOSEN = CARS.filter((c) => !o.car || o.car.split(',').includes(c.key));
  if (!CHOSEN.length) throw new Error('Unknown --car ' + o.car);
  for (const car of CHOSEN) {
    if (car.photos === false) continue;
    const list = selection[car.key] || [];
    if (!list.length) throw new Error('No photos chosen for ' + car.key);
    if (list.length > MAX_PHOTOS) throw new Error('More than ' + MAX_PHOTOS + ' photos for ' + car.key);
    for (const f of list) if (!fs.existsSync(path.join(work, car.key, itemFile(f)))) throw new Error('Missing ' + car.key + '/' + itemFile(f));
    const cover = await sharp(await photoBytes(work, car.key, list[0])).metadata();
    if (!(cover.width > cover.height)) throw new Error('The cover of ' + car.key + ' is not landscape');
  }

  if (!process.stdin.isTTY) throw new Error('Run this in a terminal window (it asks for the email and password); nothing was uploaded');
  const { createClient } = await import('@supabase/supabase-js');
  const cfg = config();
  const sb = createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: true } });
  const email = (await ask('Admin email: ')).trim();
  const password = await ask('Password: ', true);
  must(await sb.auth.signInWithPassword({ email, password }), 'Sign in');
  console.log('Signed in.');

  // Brands: add the missing ones to site/brands.json, without a logo (as "Another brand…" in the admin does).
  const dl = await sb.storage.from(cfg.bucket).download('site/brands.json');
  if (dl.error) throw new Error('Cannot read site/brands.json, nothing changed: ' + dl.error.message);
  const brandFile = JSON.parse(await dl.data.text());
  if (!Array.isArray(brandFile.brands)) throw new Error('site/brands.json has no brand list, nothing changed');
  const haveBrand = new Set(brandFile.brands.map((b) => slugify(b.name)));
  const newBrands = [...new Set(CHOSEN.map((c) => c.brand))].filter((b) => !haveBrand.has(slugify(b)));
  if (newBrands.length) {
    newBrands.forEach((name) => brandFile.brands.push({ name, logo: '' }));
    brandFile.version = 1;
    brandFile.updated_at = new Date().toISOString();
    brandFile.brands.sort((a, b) => a.name.localeCompare(b.name));
    must(await sb.storage.from(cfg.bucket).upload('site/brands.json', new Blob([JSON.stringify(brandFile, null, 2)], { type: 'application/json' }),
      { contentType: 'application/json', cacheControl: '60', upsert: true }), 'Save brand list');
    console.log('BRANDS added:', newBrands.join(', '));
  } else console.log('BRANDS: all there');

  let totalBytes = 0;
  const report = [];
  for (const car of CHOSEN) {
    const all = must(await sb.from('cars').select('id,brand,model,trim_name,slug,sort_order'), 'Read cars');
    const same = all.find((c) => norm(c.brand) === norm(car.brand) && norm(c.model) === norm(car.model) && norm(c.trim_name) === norm(car.trim));
    if (same) { console.log('SKIP', car.key, '(already there:', same.id + ')'); report.push({ key: car.key, skipped: true }); continue; }

    const taken = new Set(all.map((c) => c.slug));
    const maxSort = all.reduce((m, c) => Math.max(m, Number(c.sort_order) || 0), 0);
    let slug;
    if (car.draftSlug) slug = 'draft-' + Date.now().toString(36) + rand();
    else {
      const base = slugify(car.brand + ' ' + car.model) || 'car';
      slug = base;
      if (taken.has(slug) && car.year) slug = base + '-' + car.year;
      for (let i = 2; taken.has(slug); i++) slug = base + '-' + i;
    }
    const row = { brand: car.brand, model: car.model, trim_name: car.trim || null, year: car.year || null,
      status: 'in_stock', is_new: false, is_featured: false, is_published: false, slug, sort_order: maxSort + 1 };
    const made = must(await sb.from('cars').insert(row).select('*').single(), 'Save car ' + car.key);
    console.log('CAR', car.key, made.id, slug);

    const colors = car.colors || [];
    for (let i = 0; i < colors.length; i++) {
      const [ar, hex] = COLORS[colors[i]];
      must(await sb.from('car_colors').insert({ car_id: made.id, name_en: colors[i], name_ar: ar, exterior_hex: hex,
        interior_hex: null, is_sold: false, sort_order: i }).select('id').single(), 'Save colour ' + colors[i]);
    }

    const files = car.photos === false ? [] : selection[car.key];
    let bytes = 0;
    for (let i = 0; i < files.length; i++) {
      const buf = await photoBytes(work, car.key, files[i]);
      const name = itemFile(files[i]);
      const p = 'cars/' + made.id + '/general/' + Date.now() + '-' + rand() + '.webp';
      must(await sb.storage.from(cfg.bucket).upload(p, buf, { contentType: 'image/webp', cacheControl: '31536000', upsert: false }), 'Upload ' + name);
      const ins = await sb.from('car_photos').insert({ car_id: made.id, color_id: null, storage_path: p, sort_order: i }).select('id').single();
      if (ins.error) { await sb.storage.from(cfg.bucket).remove([p]); must(ins, 'Save photo ' + name); }
      bytes += buf.length;
      freeMemory();
    }
    totalBytes += bytes;
    console.log('  ', colors.length, 'colours,', files.length, 'photos,', (bytes / 1048576).toFixed(2), 'MB');
    report.push({ key: car.key, id: made.id, colors: colors.length, photos: files.length, bytes });
  }
  console.log('TOTAL', (totalBytes / 1048576).toFixed(2), 'MB uploaded');
  await sb.auth.signOut();
}

/* ---------- verify (read only: changes nothing) ---------- */

// node scripts/import-cars.mjs verify
//   Signs in like upload and only reads: for every car above, the draft row (brand, model, trim, is_published),
//   its colours, its photo count, whether the cover (sort_order 0) is landscape, and its files' size in Storage;
//   then every published car with its photo count and whether its row changed since the first import.
async function verify() {
  if (!process.stdin.isTTY) throw new Error('Run this in a terminal window (it asks for the email and password)');
  const { createClient } = await import('@supabase/supabase-js');
  const cfg = config();
  const sb = createClient(cfg.url, cfg.key, { auth: { persistSession: false, autoRefreshToken: true } });
  const email = (await ask('Admin email: ')).trim();
  const password = await ask('Password: ', true);
  must(await sb.auth.signInWithPassword({ email, password }), 'Sign in');
  const cars = must(await sb.from('cars').select('*'), 'Read cars');
  const colors = must(await sb.from('car_colors').select('car_id,name_en,sort_order'), 'Read colours');
  const photos = must(await sb.from('car_photos').select('car_id,storage_path,sort_order'), 'Read photos');
  let total = 0, firstImport = null, problems = 0;
  const ours = new Set();
  for (const car of CARS) {
    const rows = cars.filter((c) => norm(c.brand) === norm(car.brand) && norm(c.model) === norm(car.model) && norm(c.trim_name) === norm(car.trim) && !c.is_published);
    if (rows.length !== 1) { console.log('MISSING/DOUBLE', car.key, rows.length, 'draft rows'); problems++; continue; }
    const c = rows[0];
    ours.add(c.id);
    if (!firstImport || c.created_at < firstImport) firstImport = c.created_at;
    const col = colors.filter((x) => x.car_id === c.id).sort((a, b) => a.sort_order - b.sort_order).map((x) => x.name_en);
    const ph = photos.filter((x) => x.car_id === c.id).sort((a, b) => a.sort_order - b.sort_order);
    const want = car.photos === false ? 0 : null;
    let cover = '-';
    if (ph.length) {
      const dl = await sb.storage.from(cfg.bucket).download(ph[0].storage_path);
      if (dl.error) cover = 'cannot read: ' + dl.error.message;
      else { const m = await sharp(Buffer.from(await dl.data.arrayBuffer())).metadata(); cover = m.width + 'x' + m.height + (m.width > m.height ? ' landscape' : ' NOT LANDSCAPE'); if (m.width <= m.height) problems++; }
    }
    const list = must(await sb.storage.from(cfg.bucket).list('cars/' + c.id + '/general', { limit: 1000 }), 'List files ' + car.key);
    const bytes = list.reduce((s, f) => s + (Number(f.metadata && f.metadata.size) || 0), 0);
    total += bytes;
    if (want === 0 && ph.length) problems++;
    if (list.length !== ph.length) { console.log('  files in Storage', list.length, '!= photo rows', ph.length); problems++; }
    console.log(car.key.padEnd(12), '|', c.brand, '|', c.model, '|', c.trim_name || '-', '| published', c.is_published, '|',
      ph.length, 'photos |', (bytes / 1048576).toFixed(2), 'MB | cover', cover, '| colours:', col.join(', ') || '-');
  }
  console.log('TOTAL in Storage for these drafts:', (total / 1048576).toFixed(2), 'MB');
  console.log('First import row created at', firstImport);
  for (const c of cars.filter((x) => x.is_published)) {
    const n = photos.filter((x) => x.car_id === c.id).length;
    const changed = firstImport && c.updated_at && c.updated_at >= firstImport;
    if (changed) problems++;
    console.log('PUBLISHED', c.brand, c.model, c.trim_name || '-', '|', n, 'photos | updated_at', c.updated_at || '(no column)', changed ? 'CHANGED SINCE IMPORT' : 'unchanged');
  }
  const other = cars.filter((x) => !x.is_published && !ours.has(x.id));
  if (other.length) console.log('Other drafts (not from this import):', other.map((x) => x.brand + ' ' + x.model).join('; '));
  console.log(problems ? 'PROBLEMS: ' + problems : 'ALL OK');
  await sb.auth.signOut();
}

const o = args();
(o.cmd === 'prepare' ? prepare(o) : o.cmd === 'upload' ? upload(o) : o.cmd === 'verify' ? verify() : Promise.reject(new Error('Use: prepare | upload | verify (see the top of this file)')))
  .catch((e) => { console.error('ERROR', e.message); process.exitCode = 1; });
