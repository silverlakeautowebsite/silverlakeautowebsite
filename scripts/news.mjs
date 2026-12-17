// Fetches car news from CarNewsChina's public RSS feeds and writes data/news.json for news.html and the home page.
//   npm run news            (no key needed; run every 3 hours by .github/workflows/news.yml)
//
// Feeds: the all-content feed https://carnewschina.com/feed/ (listed on https://carnewschina.com/rss-feeds/) and,
// for every brand in our brand list, its topic feed https://carnewschina.com/topics/<brand key>/feed/ (some brands
// use another slug there, see SLUG_ALIASES). A feed that fails is skipped; if every feed fails, data/news.json is
// left untouched.
//
// Kept per article: id (short hash of the link), title, link (the original article), date (ISO), categories,
// brands (our brand keys) and a short plain-text summary of the feed's <description>. Never the full article
// (content:encoded) and never image URLs.
//
// Tests: tests/news-test.mjs imports the functions below (no network).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.NEWS_OUT ? path.resolve(process.env.NEWS_OUT) : path.join(ROOT, 'data', 'news.json');
const MAIN_FEED = 'https://carnewschina.com/feed/';
const TOPIC_FEED = (slug) => 'https://carnewschina.com/topics/' + slug + '/feed/';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FEED_MS = 20000;
export const MAX_ITEMS = 300;
export const MAX_AGE_DAYS = 90;
export const SUMMARY_WORDS = 45;

// Our brand key -> other names CarNewsChina uses for it (topic slug and name in titles), checked on the site:
// /topics/mercedes/ does not exist, /topics/mercedes-benz/ does.
export const SLUG_ALIASES = { mercedes: ['mercedes-benz'], 'mercedes-benz': ['mercedes'], 'lynk-co': ['lynk-and-co'] };

/* ---------- Text ---------- */

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»', middot: '·',
  bull: '•', deg: '°', euro: '€', pound: '£', yen: '¥', copy: '©', reg: '®', trade: '™', times: '×', shy: '' };

export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// Plain text from feed HTML: tags (and whole <script>/<style>/<figure> blocks) removed, entities decoded, spaces tidied.
export function stripHtml(html) {
  let s = String(html || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|figure|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  // An entity that decoded to a tag ("&lt;img src=…&gt;") is still markup, never text.
  s = s.replace(/<\/?[a-z][^<>]*>/gi, ' ');
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

// The feed's description as a short summary: the WordPress footer ("The post … appeared first on …") removed,
// no URLs, at most `words` words, then "…".
export function summarize(descriptionHtml, words = SUMMARY_WORDS) {
  let s = stripHtml(String(descriptionHtml || '').replace(/<p>\s*The post [\s\S]*?appeared first on[\s\S]*?<\/p>/gi, ' '));
  s = s.replace(/\s*The post .*? appeared first on .*$/i, '').replace(/\[(?:…|\.\.\.|&hellip;)\]/g, '…');
  s = s.replace(/\bhttps?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
  const list = s.split(' ').filter(Boolean);
  if (list.length <= words) return list.join(' ');
  return list.slice(0, words).join(' ').replace(/[\s,;:.\-–—…]+$/, '') + '…';
}

export function shortId(link) {
  return createHash('sha1').update(String(link)).digest('hex').slice(0, 10);
}

/* ---------- RSS ---------- */

function unwrap(s) {
  const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  return m ? m[1] : s;
}
function tag(block, name) {
  const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(block);
  return m ? unwrap(m[1]) : '';
}
function tags(block, name) {
  const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'gi');
  const out = [];
  let m;
  while ((m = re.exec(block))) out.push(unwrap(m[1]));
  return out;
}

export function safeLink(u) {
  try {
    const p = new URL(String(u || '').trim());
    return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : '';
  } catch { return ''; }
}

// The items of one RSS feed: { id, title, link, date, categories, summary }. Items without a title, a web link or
// a date are dropped. Nothing else from the item is read (no content:encoded, no media, no enclosures).
export function parseFeed(xml) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    // Only the item's own fields: the full-article and media blocks are cut out before anything is read.
    const block = m[1].replace(/<content:encoded\b[\s\S]*?<\/content:encoded>/gi, '')
      .replace(/<(media:[a-z]+|enclosure)\b[^>]*\/>/gi, '').replace(/<(media:[a-z]+)\b[\s\S]*?<\/\1>/gi, '');
    const title = stripHtml(tag(block, 'title'));
    const link = safeLink(stripHtml(tag(block, 'link')));
    const t = Date.parse(stripHtml(tag(block, 'pubDate')) || stripHtml(tag(block, 'dc:date')));
    if (!title || !link || !(t > 0)) continue;
    const seen = new Set();
    const categories = tags(block, 'category').map(stripHtml).filter((c) => c && c.length <= 80 && !seen.has(c.toLowerCase()) && seen.add(c.toLowerCase()));
    items.push({ id: shortId(link), title: title.slice(0, 300), link, date: new Date(t).toISOString(), categories: categories.slice(0, 12),
      summary: summarize(tag(block, 'description')) });
  }
  return items;
}

/* ---------- Brands ---------- */

// The same key as brandKey in js/common.js: "BYD", "byd" and " Byd " are one brand; "Lynk & Co" is "lynk-co".
export function brandKey(v) {
  return String(v || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// A brand name as a pattern: whole words, case-insensitive; between words any of space, "&", "+", "-", "." or
// "and" (so "Lynk & Co", "Lynk&Co", "Lynk and Co" and "LYNK-CO" all match), and "’s" after it is fine.
function namePattern(name) {
  const words = brandKey(name).split('-').filter(Boolean);
  if (!words.length) return null;
  const sep = '(?:\\s*(?:&|\\+|-|\\.|and\\b)?\\s*)';
  return new RegExp('(?<![a-z0-9])' + words.join(sep) + '(?![a-z0-9])', 'i');
}

// [{ key, name }] -> matchers for brandsOf.
export function brandMatchers(brands) {
  const out = [];
  const seen = new Set();
  for (const b of brands || []) {
    const name = String((b && b.name) || '').trim();
    const key = brandKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const names = [name].concat((SLUG_ALIASES[key] || []).map((a) => a.replace(/-/g, ' ')));
    out.push({ key, name, patterns: names.map(namePattern).filter(Boolean) });
  }
  return out;
}

// Our brand keys for one item: the brand whose topic feed it came from, plus every brand named in its title or categories.
export function brandsOf(item, matchers, fromKey) {
  const keys = new Set(fromKey ? [fromKey] : []);
  const text = [item.title].concat(item.categories || []).join(' \n ');
  for (const m of matchers) if (m.patterns.some((p) => p.test(text))) keys.add(m.key);
  return [...keys].sort();
}

/* ---------- Merge ---------- */

// Builds the new data/news.json content.
//   old:    the current file's content (or null)
//   feeds:  [{ xml, brand }]  brand = our key for a topic feed, '' for the all-content feed
//   brands: [{ name }] our brand list; brandsTrusted: false when it is only the fallback (old tags are then kept)
// Returns { data, changed, fresh } where fresh is how many items the feeds gave.
export function buildNews(old, feeds, brands, now = Date.now(), brandsTrusted = true) {
  const matchers = brandMatchers(brands);
  const known = new Set(matchers.map((m) => m.key));
  const byLink = new Map();
  let fresh = 0;
  const add = (item, extra) => {
    const prev = byLink.get(item.link);
    const tagged = new Set((prev ? prev.brands : []).concat(extra || []));
    if (!prev) byLink.set(item.link, item);
    else Object.assign(prev, { title: item.title, date: item.date, summary: item.summary || prev.summary,
      categories: [...new Set(prev.categories.concat(item.categories))].slice(0, 12) });
    const cur = byLink.get(item.link);
    cur.brands = [...tagged];
  };
  for (const f of feeds || []) {
    for (const it of parseFeed(f.xml)) {
      fresh++;
      add(it, brandsOf(it, matchers, f.brand && known.has(f.brand) ? f.brand : ''));
    }
  }
  // Items already in the file that the feeds no longer list are kept (until too old), with their topic-feed tags.
  for (const it of (old && Array.isArray(old.items) ? old.items : [])) {
    const link = safeLink(it && it.link);
    if (!link || !it.title || !(Date.parse(it.date) > 0)) continue;
    const clean = { id: shortId(link), title: String(it.title), link, date: new Date(Date.parse(it.date)).toISOString(),
      categories: Array.isArray(it.categories) ? it.categories.map(String) : [], summary: String(it.summary || '') };
    const oldTags = (Array.isArray(it.brands) ? it.brands : []).filter((k) => !brandsTrusted || known.has(k));
    if (byLink.has(link)) { const cur = byLink.get(link); cur.brands = [...new Set(cur.brands.concat(oldTags))]; }
    else byLink.set(link, Object.assign(clean, { brands: [...new Set(oldTags.concat(brandsOf(clean, matchers, '')))] }));
  }
  const cutoff = now - MAX_AGE_DAYS * 864e5;
  const items = [...byLink.values()]
    .filter((it) => Date.parse(it.date) >= cutoff)
    .map((it) => ({ id: it.id, title: it.title, link: it.link, date: it.date, categories: it.categories, brands: it.brands.sort(), summary: it.summary }))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.link.localeCompare(b.link))
    .slice(0, MAX_ITEMS);
  const changed = !old || JSON.stringify(old.items || []) !== JSON.stringify(items) || old.source !== 'CarNewsChina';
  return { data: { updatedAt: changed ? new Date(now).toISOString() : old.updatedAt, source: 'CarNewsChina', items }, changed, fresh };
}

/* ---------- Network (only when run as a script) ---------- */

async function get(url, accept) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(FEED_MS), redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

async function feed(url) {
  const xml = await get(url, 'application/rss+xml, application/xml;q=0.9, */*;q=0.5');
  if (!/<rss\b|<feed\b/i.test(xml) || !/<item\b/i.test(xml)) throw new Error('not an RSS feed');
  return xml;
}

// Our brand list: the one the admin Brands tab keeps (public file, no key), else the logos shipped with the site.
async function loadBrands() {
  const configText = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
  const pick = (name) => (configText.match(new RegExp(name + "\\s*:\\s*'([^']+)'")) || [])[1] || '';
  const url = pick('SUPABASE_URL') + '/storage/v1/object/public/' + pick('PHOTO_BUCKET') + '/site/brands.json';
  try {
    const j = JSON.parse(await get(url + '?v=' + Date.now(), 'application/json'));
    const list = (Array.isArray(j.brands) ? j.brands : []).filter((b) => b && typeof b.name === 'string' && b.name.trim().length <= 40);
    if (list.length) return { brands: list.map((b) => ({ name: b.name.trim() })), trusted: true };
  } catch (e) { console.warn('brand list:', e.message); }
  const files = JSON.parse(await readFile(path.join(ROOT, 'assets', 'brands', 'logos.json'), 'utf8'));
  return { brands: files.map((f) => ({ name: String(f).replace(/\.[a-z0-9]+$/i, '').replace(/-/g, ' ') })), trusted: false };
}

async function main() {
  const { brands, trusted } = await loadBrands();
  const feeds = [];
  const report = { main: false, brands: {} };
  try { feeds.push({ xml: await feed(MAIN_FEED), brand: '' }); report.main = true; }
  catch (e) { console.warn('feed', MAIN_FEED, e.message); }
  for (const m of brandMatchers(brands)) {
    for (const slug of [m.key].concat(SLUG_ALIASES[m.key] || [])) {
      try { feeds.push({ xml: await feed(TOPIC_FEED(slug)), brand: m.key }); report.brands[m.key] = slug; break; }
      catch (e) { report.brands[m.key] = report.brands[m.key] || null; console.warn('feed', TOPIC_FEED(slug), e.message); }
    }
  }
  console.log('main feed:', report.main ? 'ok' : 'failed');
  console.log('brand feeds:', Object.entries(report.brands).map(([k, s]) => k + (s ? (s === k ? ' ok' : ' ok (' + s + ')') : ' failed')).join(', ') || 'none');
  if (!feeds.length) { console.warn('Every feed failed: data/news.json is left as it was.'); return; }

  let old = null;
  try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }
  const { data, changed, fresh } = buildNews(old, feeds, brands, Date.now(), trusted);
  console.log('items from the feeds:', fresh, '| items in the file:', data.items.length, '| with a brand:', data.items.filter((i) => i.brands.length).length);
  if (!changed) { console.log('No change: data/news.json not written.'); return; }
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1) + '\n');
  console.log('Wrote', path.relative(ROOT, OUT));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('news:', e); process.exitCode = 0; });
}
