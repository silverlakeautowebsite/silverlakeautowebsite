// Builds share/<slug>.html (English) and share/ar/<slug>.html (Arabic) for every published car.
// Each page carries Open Graph tags for a rich WhatsApp preview, then redirects to car.html?slug=<slug>.
// It also writes share/img/<slug>.jpg (1200x630, under 300 KB) and share/manifest.json (slugs with a page).
//
// Reads data with the publishable key from js/config.js only. Run:  npm install  then  npm run share
// Optional: SITE_URL=https://example.com/ npm run share   (public address of the site, ending in /)

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'share');
const SITE_URL = (process.env.SITE_URL || 'https://silverlakeautowebsite.github.io/silverlakeautowebsite/').replace(/\/?$/, '/');
const IMG_W = 1200, IMG_H = 630, MAX_BYTES = 300 * 1024;

/* ---------- Config (publishable key only) ---------- */

const configText = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
const pickConfig = (name) => (configText.match(new RegExp(name + "\\s*:\\s*'([^']+)'")) || [])[1] || '';
const SUPABASE_URL = pickConfig('SUPABASE_URL');
const KEY = pickConfig('SUPABASE_KEY');
const BUCKET = pickConfig('PHOTO_BUCKET');
if (!SUPABASE_URL || !/^sb_publishable_/.test(KEY)) {
  throw new Error('js/config.js must hold the Supabase URL and a publishable (sb_publishable_...) key.');
}

async function rest(query) {
  const res = await fetch(SUPABASE_URL + '/rest/v1/' + query, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } });
  if (!res.ok) throw new Error(query + ': HTTP ' + res.status + ' ' + (await res.text()));
  return res.json();
}

/* ---------- Accent: the same single accent as the site, read from css/style.css ---------- */

const cssText = await readFile(path.join(ROOT, 'css', 'style.css'), 'utf8');
const ACCENT = (cssText.match(/--c-accent:\s*(#[0-9a-fA-F]{6})/) || [])[1];
if (!ACCENT) throw new Error('css/style.css must define --c-accent as a #RRGGBB colour.');

/* ---------- Text ---------- */

const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const num = (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TEXT = {
  en: {
    stock: 'In stock now at SilverLake Auto', soon: 'Arriving soon at SilverLake Auto', other: 'At SilverLake Auto',
    sold: 'Sold at SilverLake Auto. Ask us about similar cars',
    hp: (n) => n + ' hp', accel: (n) => '0–100 km/h in ' + n + ' s', range: (n) => n + ' km range',
    place: (b) => b + ', Cairo', brand: 'SilverLake Auto', open: 'Open the car page', locale: 'en_US'
  },
  ar: {
    stock: 'موجودة دلوقتي في سيلفر ليك أوتو', soon: 'جاية قريب في سيلفر ليك أوتو', other: 'في سيلفر ليك أوتو',
    sold: 'اتباعت في سيلفر ليك أوتو. اسألنا على عربيات شبهها',
    hp: (n) => n + ' حصان', accel: (n) => 'من 0 لـ 100 في ' + n + ' ثانية', range: (n) => n + ' كم مسافة',
    place: (b) => b + '، القاهرة', brand: 'سيلفر ليك أوتو', open: 'افتح صفحة العربية', locale: 'ar_EG'
  }
};

function describe(car, lang, place) {
  const T = TEXT[lang];
  const lead = car.status === 'in_stock' ? T.stock : car.status === 'arriving_soon' ? T.soon : car.status === 'sold' ? T.sold : T.other;
  const range = has(car.total_range_km) ? car.total_range_km : car.ev_range_km;
  const specs = [
    has(car.power_hp) ? T.hp(num(car.power_hp)) : '',
    has(car.accel_0_100) ? T.accel(num(car.accel_0_100)) : '',
    has(range) ? T.range(num(range)) : ''
  ].filter(has).join(' · ');
  const where = place ? (lang === 'ar' ? '، ' : ', ') + T.place(place) : '';
  return lead + where + '.' + (specs ? ' ' + specs + '.' : '');
}

function page({ lang, car, title, description, shareUrl, imageUrl, carRel, canonical }) {
  const T = TEXT[lang];
  const target = carRel + 'car.html?slug=' + encodeURIComponent(car.slug) + (lang === 'ar' ? '&lang=ar' : '');
  return `<!doctype html>
<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(T.brand)}">
<meta property="og:locale" content="${T.locale}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(shareUrl)}">
<meta property="og:image" content="${esc(imageUrl)}">
<meta property="og:image:secure_url" content="${esc(imageUrl)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${IMG_W}">
<meta property="og:image:height" content="${IMG_H}">
<meta property="og:image:alt" content="${esc(title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(imageUrl)}">
<meta http-equiv="refresh" content="0; url=${esc(target)}">
<script>location.replace(${JSON.stringify(target)} + location.hash);</script>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0D0D0E;color:#FFFFFF;font-family:system-ui,sans-serif}a{color:${ACCENT}}</style>
</head>
<body>
<p><a href="${esc(target)}">${esc(T.open)}</a></p>
</body>
</html>
`;
}

/* ---------- Image ---------- */

async function sourceImage(storagePath) {
  if (!has(storagePath)) return null;
  const s = String(storagePath).trim();
  if (/^assets\//i.test(s)) {
    const parts = s.split('/');
    if (parts.some((p) => p === '..' || p === '.' || p === '')) return null;
    return readFile(path.join(ROOT, ...parts));
  }
  const url = /^https?:\/\//i.test(s) ? s
    : SUPABASE_URL + '/storage/v1/object/public/' + BUCKET + '/' + s.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  const res = await fetch(url);
  if (!res.ok) throw new Error('photo ' + url + ': HTTP ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}

async function shareImage(buf) {
  let base;
  if (buf) {
    base = sharp(buf).rotate().resize(IMG_W, IMG_H, { fit: 'cover', position: 'centre' });
  } else {
    // No photo yet: the logo on the page background.
    const logo = await sharp(path.join(ROOT, 'assets', 'logo.jpg')).negate({ alpha: false }).resize(300, 300, { fit: 'contain', background: '#000000' }).toBuffer();
    base = sharp({ create: { width: IMG_W, height: IMG_H, channels: 3, background: '#0D0D0E' } })
      .composite([{ input: logo, gravity: 'centre', blend: 'screen' }]);
  }
  const flat = await base.flatten({ background: '#0D0D0E' }).toBuffer();
  for (let q = 82; q >= 40; q -= 6) {
    const out = await sharp(flat).jpeg({ quality: q, mozjpeg: true, progressive: true }).toBuffer();
    if (out.length < MAX_BYTES) return out;
  }
  throw new Error('could not get the image under 300 KB');
}

/* ---------- Build ---------- */

const cars = await rest('cars?select=id,slug,brand,model,trim_name,status,power_hp,accel_0_100,ev_range_km,total_range_km&is_published=eq.true&order=sort_order.asc');
const photos = await rest('car_photos?select=car_id,storage_path,sort_order&order=sort_order.asc');
// The single showroom's name, read from the first row of the locations table.
const showroomRows = await rest('branches?select=name_en,name_ar,sort_order&order=sort_order.asc&limit=1');
const showroom = { en: (showroomRows[0] || {}).name_en || '', ar: (showroomRows[0] || {}).name_ar || '' };

const cover = {};
for (const p of photos) if (!cover[p.car_id] && has(p.storage_path)) cover[p.car_id] = p.storage_path;

await mkdir(path.join(OUT, 'ar'), { recursive: true });
await mkdir(path.join(OUT, 'img'), { recursive: true });

const slugs = [];
for (const car of cars) {
  if (!has(car.slug) || !/^[a-z0-9][a-z0-9-]*$/i.test(car.slug)) { console.warn('skip (slug):', car.slug); continue; }
  const jpg = await shareImage(await sourceImage(cover[car.id]).catch((e) => { console.warn(e.message); return null; }));
  await writeFile(path.join(OUT, 'img', car.slug + '.jpg'), jpg);
  const version = createHash('sha1').update(jpg).digest('hex').slice(0, 10);
  const imageUrl = SITE_URL + 'share/img/' + car.slug + '.jpg?v=' + version;
  const name = [car.brand, car.model, car.trim_name].filter(has).join(' ');
  const canonical = SITE_URL + 'car.html?slug=' + encodeURIComponent(car.slug);
  for (const lang of ['en', 'ar']) {
    const rel = lang === 'ar' ? 'ar/' : '';
    const html = page({
      lang, car, canonical, imageUrl,
      title: name + ' | ' + TEXT[lang].brand,
      description: describe(car, lang, showroom[lang]),
      shareUrl: SITE_URL + 'share/' + rel + car.slug + '.html',
      carRel: lang === 'ar' ? '../../' : '../'
    });
    await writeFile(path.join(OUT, rel, car.slug + '.html'), html, 'utf8');
  }
  slugs.push(car.slug);
  console.log('ok', car.slug, Math.round(jpg.length / 1024) + ' KB');
}

// Remove pages and images of cars that are no longer published (a sold car that is still published keeps its page).
const keep = new Set(slugs);
for (const [dir, ext] of [['', '.html'], ['ar', '.html'], ['img', '.jpg']]) {
  for (const f of await readdir(path.join(OUT, dir))) {
    if (f.endsWith(ext) && !keep.has(f.slice(0, -ext.length))) await rm(path.join(OUT, dir, f));
  }
}
await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify({ slugs }, null, 2) + '\n', 'utf8');
console.log('share pages:', slugs.length);
