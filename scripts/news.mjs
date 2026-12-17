// News from CarNewsChina (we have a marketing contract with them: full articles and photos may be shown on our site).
//   npm run news            (run every 3 hours by .github/workflows/news.yml)
//
// 1. Feeds: the all-content feed https://carnewschina.com/feed/ and, for every brand in our brand list, its topic feed
//    https://carnewschina.com/topics/<brand key>/feed/ (some brands use another slug there, see SLUG_ALIASES).
//    A feed that fails is skipped; if every feed fails, nothing is written.
// 2. Articles: for every item without its article yet, the article page itself is read (1 request a second, at most
//    MAX_FETCH a run, the rest next run). The body is cleaned to a short allow-list of tags (see cleanHtml); links to
//    another article we have become news.html?id=<id>, every other link is removed (its text stays). An article
//    that cannot be read or is shorter than MIN_WORDS stays "full": false (summary only) and is tried again on the
//    next runs, MAX_TRIES times in all. A refused request (403/429/Cloudflare) is not counted as a try.
// 3. Files:
//    data/news.json           the list: { updatedAt, source, items: [{ id, title, date, summary, image, brands, full }] }
//    data/news/<id>.json      one article: { id, title, date, author?, image, html, brands }
//    data/news/sources.json   for this script only: { items: { <id>: { link, categories, tries } } }
//    At most MAX_ITEMS items, none older than MAX_AGE_DAYS. Article files of dropped items are listed as
//    "PRUNE data/news/<id>.json" lines; the workflow removes them with git rm (this script deletes nothing).
//
// Tests: tests/news-test.mjs imports the functions below (no network).

import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.NEWS_OUT ? path.resolve(process.env.NEWS_OUT) : path.join(ROOT, 'data', 'news.json');
const DIR = process.env.NEWS_DIR ? path.resolve(process.env.NEWS_DIR) : path.join(ROOT, 'data', 'news');
const DIR_REL = path.relative(ROOT, DIR).split(path.sep).join('/');
const MAIN_FEED = 'https://carnewschina.com/feed/';
const TOPIC_FEED = (slug) => 'https://carnewschina.com/topics/' + slug + '/feed/';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_MS = 20000;
export const MAX_ITEMS = 300;
export const MAX_AGE_DAYS = 90;
export const SUMMARY_WORDS = 45;
export const MAX_FETCH = 40;
export const FETCH_GAP_MS = 1000;
export const MAX_TRIES = 3;
export const MIN_WORDS = 80;
export const SOURCES_FILE = 'sources.json';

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

export function safeLink(u) {
  try {
    const p = new URL(String(u || '').trim());
    return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : '';
  } catch { return ''; }
}

// One form per article address (https, no www., no query or #, ending in /), so links inside articles find their item.
export function canonLink(u, base) {
  try {
    const p = new URL(String(u || '').trim(), base);
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return '';
    p.protocol = 'https:';
    p.hostname = p.hostname.replace(/^www\./, '');
    p.hash = '';
    p.search = '';
    if (!/\.[a-z0-9]{2,5}$/i.test(p.pathname) && !p.pathname.endsWith('/')) p.pathname += '/';
    return p.href;
  } catch { return ''; }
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

// The items of one RSS feed: { id, title, link, date, categories, summary }. Items without a title, a web link or
// a date are dropped. Nothing else from the item is read (no content:encoded, no media, no enclosures).
export function parseFeed(xml) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const block = m[1].replace(/<content:encoded\b[\s\S]*?<\/content:encoded>/gi, '')
      .replace(/<(media:[a-z]+|enclosure)\b[^>]*\/>/gi, '').replace(/<(media:[a-z]+)\b[\s\S]*?<\/\1>/gi, '');
    const title = stripHtml(tag(block, 'title'));
    const link = canonLink(stripHtml(tag(block, 'link')));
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

// The items to keep, as full records { id, title, link, date, categories, brands, summary, image, full, tries }.
//   old:        data/news.json (or null); oldSources: data/news/sources.json (or null). Files written before the
//               articles existed carry link and categories in data/news.json itself; both are read.
//   feeds:      [{ xml, brand }]  brand = our key for a topic feed, '' for the all-content feed
//   brands:     [{ name }] our brand list; brandsTrusted: false when it is only the fallback (old tags are then kept)
// Returns { records, fresh } where fresh is how many items the feeds gave.
export function buildNews(old, feeds, brands, now = Date.now(), brandsTrusted = true, oldSources = null) {
  const matchers = brandMatchers(brands);
  const known = new Set(matchers.map((m) => m.key));
  const src = (oldSources && oldSources.items) || {};
  const byLink = new Map();
  let fresh = 0;
  for (const f of feeds || []) {
    for (const it of parseFeed(f.xml)) {
      fresh++;
      const tagged = brandsOf(it, matchers, f.brand && known.has(f.brand) ? f.brand : '');
      const prev = byLink.get(it.link);
      if (!prev) { byLink.set(it.link, Object.assign(it, { brands: tagged, image: '', full: false, tries: 0 })); continue; }
      prev.categories = [...new Set(prev.categories.concat(it.categories))].slice(0, 12);
      prev.brands = [...new Set(prev.brands.concat(tagged))];
    }
  }
  // Items already in the file: kept (until too old) with their article state, image and topic-feed tags.
  for (const it of (old && Array.isArray(old.items) ? old.items : [])) {
    if (!it || !it.title || !(Date.parse(it.date) > 0)) continue;
    const s = src[it.id] || {};
    const link = canonLink(s.link || it.link);
    if (!link) continue;
    const oldTags = (Array.isArray(it.brands) ? it.brands : []).filter((k) => !brandsTrusted || known.has(k));
    const state = { image: typeof it.image === 'string' ? it.image : '', full: it.full === true, tries: Number(s.tries) || 0 };
    const cur = byLink.get(link);
    if (cur) {
      cur.brands = [...new Set(cur.brands.concat(oldTags))];
      Object.assign(cur, state);
      continue;
    }
    const rec = { id: shortId(link), title: String(it.title), link, date: new Date(Date.parse(it.date)).toISOString(),
      categories: Array.isArray(s.categories) ? s.categories.map(String) : Array.isArray(it.categories) ? it.categories.map(String) : [],
      summary: String(it.summary || '') };
    rec.brands = [...new Set(oldTags.concat(brandsOf(rec, matchers, '')))];
    byLink.set(link, Object.assign(rec, state));
  }
  const cutoff = now - MAX_AGE_DAYS * 864e5;
  const records = [...byLink.values()]
    .filter((it) => Date.parse(it.date) >= cutoff)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.link.localeCompare(b.link))
    .slice(0, MAX_ITEMS);
  records.forEach((r) => { r.brands.sort(); });
  return { records, fresh };
}

// The list file and the sources file from the records; changed: whether either differs from the old ones.
export function newsFiles(records, old, oldSources, now = Date.now()) {
  const items = records.map((r) => ({ id: r.id, title: r.title, date: r.date, summary: r.summary, image: r.image || '', brands: r.brands, full: !!r.full }));
  const srcItems = {};
  records.forEach((r) => { srcItems[r.id] = { link: r.link, categories: r.categories, tries: r.tries || 0 }; });
  const sources = { version: 1, items: srcItems };
  const listChanged = !old || old.source !== 'CarNewsChina' || JSON.stringify(old.items || []) !== JSON.stringify(items);
  const sourcesChanged = !oldSources || JSON.stringify(oldSources) !== JSON.stringify(sources);
  return { data: { updatedAt: listChanged ? new Date(now).toISOString() : old.updatedAt, source: 'CarNewsChina', items }, sources, listChanged, sourcesChanged };
}

// Article files that no kept item uses: "data/news/<id>.json" paths for git rm.
export function pruneList(records, files, dirRel = 'data/news') {
  const keep = new Set(records.map((r) => r.id + '.json').concat(SOURCES_FILE));
  return files.filter((f) => /\.json$/i.test(f) && !keep.has(f)).sort().map((f) => dirRel + '/' + f);
}

/* ---------- Article pages ---------- */

const ALLOWED = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'blockquote', 'figure', 'figcaption', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br']);
const RENAME = { h1: 'h2', h5: 'h4', h6: 'h4', tfoot: 'tbody', caption: 'figcaption' };
// Removed with everything inside them.
const DROP = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'form', 'input', 'button', 'select', 'textarea', 'label', 'option',
  'noscript', 'svg', 'canvas', 'video', 'audio', 'object', 'embed', 'source', 'track', 'template', 'link', 'meta', 'ins', 'nav',
  'aside', 'header', 'footer', 'dialog', 'math', 'map', 'area', 'head', 'title', 'base']);
// Blocks that are not the article (ads, sharing, newsletter, related posts, comments, tags…), by a word of their class or id.
const JUNK = new Set(['ad', 'ads', 'adsbygoogle', 'advert', 'advertisement', 'adv', 'banner', 'share', 'sharing', 'sharedaddy', 'social',
  'newsletter', 'nwsl', 'subscribe', 'subscription', 'related', 'relatedposts', 'stories', 'comments', 'comment', 'disqus', 'tags',
  'preferred', 'promo', 'sponsored', 'sponsor', 'recommendation', 'recommendations', 'popup', 'modal', 'cookie', 'author', 'meta', 'breadcrumbs']);
const NO_EMPTY = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'blockquote', 'figcaption', 'table', 'thead', 'tbody']);
const BLOCK = new Set(['div', 'section', 'article', 'main', 'span']);
const INLINE = new Set(['strong', 'em', 'b', 'i']);

const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');

function isJunk(el) {
  const words = ((el.getAttribute('class') || '') + ' ' + (el.getAttribute('id') || '')).toLowerCase().split(/[\s_-]+/).filter(Boolean);
  if (words.some((w) => JUNK.has(w))) return true;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  return /display\s*:\s*none/i.test(el.getAttribute('style') || '');
}

// An https image address (http is upgraded), or ''.
function imageUrl(u, base) {
  const s = String(u || '').trim();
  if (!s || /^data:/i.test(s)) return '';
  try {
    const p = new URL(s, base);
    if (p.protocol === 'http:') p.protocol = 'https:';
    return p.protocol === 'https:' ? p.href : '';
  } catch { return ''; }
}

// The best picture of a srcset: the widest up to 1600 px, else the narrowest wider one.
function fromSrcset(set, base) {
  const list = String(set || '').split(/,\s+(?=\S)/).map((part) => {
    const [u, d] = part.trim().split(/\s+/);
    return { u: imageUrl(u, base), w: parseInt(d, 10) || 0 };
  }).filter((x) => x.u);
  if (!list.length) return '';
  const fit = list.filter((x) => x.w <= 1600).sort((a, b) => b.w - a.w)[0];
  return (fit || list.sort((a, b) => a.w - b.w)[0]).u;
}

const PLACEHOLDER = /placeholder|blank\.(gif|png)|spacer|lazy[-_]?load|1x1|transparent\.(gif|png)/i;

function imgTag(el, base) {
  let src = imageUrl(el.getAttribute('src'), base);
  if (!src || PLACEHOLDER.test(src)) {
    src = imageUrl(el.getAttribute('data-src') || el.getAttribute('data-lazy-src') || el.getAttribute('data-original'), base) ||
      fromSrcset(el.getAttribute('srcset') || el.getAttribute('data-srcset') || el.getAttribute('data-lazy-srcset'), base);
  }
  if (!src || PLACEHOLDER.test(src)) return '';
  const w = /^\d{1,5}$/.test(el.getAttribute('width') || '') ? ' width="' + el.getAttribute('width') + '"' : '';
  const h = /^\d{1,5}$/.test(el.getAttribute('height') || '') ? ' height="' + el.getAttribute('height') + '"' : '';
  const alt = String(el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return '<img src="' + escAttr(src) + '" alt="' + escAttr(alt) + '"' + w + h + ' loading="lazy" decoding="async">';
}

// The article body as clean HTML: allowed tags only, no attributes except img src/alt/width/height (+ lazy loading),
// td/th colspan/rowspan and the href of links rewritten to news.html?id=<id> (an article we have); every other link
// is removed and its text kept, so no link to another site remains.
export function cleanHtml(root, base, linkToId = new Map()) {
  function walk(node) {
    if (node.nodeType === 3) return escText(node.textContent.replace(/\s+/g, ' '));
    if (node.nodeType !== 1) return '';
    let tag = node.tagName.toLowerCase();
    if (DROP.has(tag) || isJunk(node)) return '';
    if (tag === 'img') return imgTag(node, base);
    const inner = Array.prototype.map.call(node.childNodes, walk).join('');
    if (tag === 'a') {
      const id = linkToId.get(canonLink(node.getAttribute('href'), base));
      return id && inner.trim() ? '<a href="news.html?id=' + id + '">' + inner + '</a>' : inner;
    }
    tag = RENAME[tag] || tag;
    if (!ALLOWED.has(tag)) return BLOCK.has(tag) && tag !== 'span' ? ' ' + inner + ' ' : inner;
    if (tag === 'br') return '<br>';
    const text = inner.replace(/<br>/g, '').replace(/<[^>]+>/g, '').trim();
    if (NO_EMPTY.has(tag) && !text && inner.indexOf('<img') < 0) return '';
    if (tag === 'figure' && inner.indexOf('<img') < 0 && inner.indexOf('<table') < 0) return '';
    let attrs = '';
    if (tag === 'td' || tag === 'th') {
      for (const a of ['colspan', 'rowspan']) if (/^\d{1,2}$/.test(node.getAttribute(a) || '')) attrs += ' ' + a + '="' + node.getAttribute(a) + '"';
    }
    return '<' + tag + attrs + '>' + (INLINE.has(tag) ? inner : inner.trim()) + '</' + tag + '>';
  }
  // Spaces between blocks go; spaces inside text and between inline tags ("<b>A</b> <i>B</i>") stay.
  const blocks = 'p|h2|h3|h4|ul|ol|li|blockquote|figure|figcaption|table|thead|tbody|tr|th|td';
  return walk(root).replace(/\s+/g, ' ')
    .replace(new RegExp('\\s*(</?(?:' + blocks + ')(?:\\s[^>]*)?>)\\s*', 'g'), '$1').trim();
}

export function wordCount(html) {
  return stripHtml(html).split(' ').filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

// The article from its page: { html, image, author, words }, or null when the page has no article body.
// The body is CarNewsChina's .article_detail__content (checked on their pages); WordPress' usual containers are fallbacks.
export function extractArticle(pageHtml, pageUrl, linkToId = new Map()) {
  let document;
  try { ({ document } = parseHTML(String(pageHtml || ''))); } catch { return null; }
  const meta = (sel) => { const m = document.querySelector(sel); return m ? String(m.getAttribute('content') || '').trim() : ''; };
  const root = document.querySelector('.article_detail__content') || document.querySelector('.entry-content') ||
    document.querySelector('article .post-content') || document.querySelector('.post-content');
  if (!root) return null;
  const html = cleanHtml(root, pageUrl, linkToId);
  const featured = document.querySelector('.article_detail__img_area img, .wp-post-image');
  const image = imageUrl(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]'), pageUrl) ||
    (featured ? (imgTag(featured, pageUrl).match(/src="([^"]+)"/) || [])[1] || '' : '');
  const authorEl = document.querySelector('.article__meta_author-name, [rel="author"]');
  const author = (meta('meta[name="author"]') || (authorEl ? authorEl.textContent : '')).replace(/\s+/g, ' ').trim().slice(0, 80);
  return { html, image: image.replace(/&amp;/g, '&'), author, words: wordCount(html) };
}

// A refused request: blocked by the site or its firewall (not a fault of the article, so not counted as a try).
export function isBlocked(status, body) {
  if (status === 403 || status === 429) return true;
  return status >= 500 && /cloudflare|cf-chl|just a moment|attention required|captcha/i.test(String(body || '').slice(0, 20000));
}

// Reads the article pages the records still need. Mutates the records (full, image, tries) and returns
// { articles: { <id>: file content }, stats }.
//   fetchPage(url) -> Promise<{ status, html }>; haveFile(id) -> whether data/news/<id>.json exists.
export async function fetchArticles(records, { fetchPage, haveFile = () => false, max = MAX_FETCH, gapMs = FETCH_GAP_MS, log = console.log } = {}) {
  const stats = { tried: 0, full: 0, short: 0, failed: 0, blocked: 0, network: 0, waiting: 0, stopped: false };
  const articles = {};
  const linkToId = new Map(records.map((r) => [r.link, r.id]));
  records.forEach((r) => { if (r.full && !haveFile(r.id)) r.full = false; });
  const todo = records.filter((r) => !r.full && (r.tries || 0) < MAX_TRIES)
    .sort((a, b) => (a.tries || 0) - (b.tries || 0) || Date.parse(b.date) - Date.parse(a.date));
  stats.waiting = Math.max(0, todo.length - max);
  let blockedInRow = 0, netInRow = 0;
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const load = async (url) => {
    try { return await fetchPage(url); } catch (e) {
      const c = e && e.cause;
      return { status: 0, html: '', error: [e && e.message, c && (c.code || c.message)].filter(Boolean).join(': ') };
    }
  };
  for (const r of todo.slice(0, max)) {
    if (stats.tried) await wait(gapMs);
    stats.tried++;
    let page = await load(r.link);
    // A network error (no answer at all) is retried once; it says nothing about the article, so it is not a try.
    if (page.status === 0) { await wait(gapMs * 3); page = await load(r.link); }
    if (page.status === 0) {
      stats.network++;
      log('network error (' + page.error + '), tried again next run: ' + r.link);
      if (++netInRow >= 5) { stats.stopped = true; log('Network errors in a row: stopping; the rest is tried next run.'); break; }
      continue;
    }
    netInRow = 0;
    if (isBlocked(page.status, page.html)) {
      stats.blocked++;
      log('BLOCKED article page (HTTP ' + page.status + '): ' + r.link);
      if (++blockedInRow >= 3) {
        stats.stopped = true;
        log('BLOCKED: carnewschina.com refuses article pages from here (403/429/Cloudflare). Summaries are kept; articles are tried again next run.');
        break;
      }
      continue;
    }
    blockedInRow = 0;
    const art = page.status === 200 ? extractArticle(page.html, r.link, linkToId) : null;
    if (!art || art.words < MIN_WORDS) {
      r.tries = (r.tries || 0) + 1;
      r.full = false;
      if (page.status === 200) stats.short++; else stats.failed++;
      log('summary only (' + (page.status === 200 ? (art ? art.words + ' words' : 'no article body') : 'HTTP ' + page.status + (page.error ? ' ' + page.error : '')) +
        ', try ' + r.tries + ' of ' + MAX_TRIES + '): ' + r.link);
      continue;
    }
    r.full = true;
    r.tries = 0;
    r.image = art.image || r.image || '';
    const file = { id: r.id, title: r.title, date: r.date };
    if (art.author) file.author = art.author;
    Object.assign(file, { image: r.image, html: art.html, brands: r.brands });
    articles[r.id] = file;
    stats.full++;
  }
  return { articles, stats };
}

/* ---------- Network (only when run as a script) ---------- */

async function get(url, accept) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(FETCH_MS), redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

async function feed(url) {
  const xml = await get(url, 'application/rss+xml, application/xml;q=0.9, */*;q=0.5');
  if (!/<rss\b|<feed\b/i.test(xml) || !/<item\b/i.test(xml)) throw new Error('not an RSS feed');
  return xml;
}

async function fetchPage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(FETCH_MS), redirect: 'follow' });
  return { status: res.status, html: await res.text() };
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

const readJson = async (file) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
const json = (v) => JSON.stringify(v, null, 1) + '\n';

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
  if (!feeds.length) { console.warn('Every feed failed: the news files are left as they were.'); return; }

  const old = await readJson(OUT);
  const oldSources = await readJson(path.join(DIR, SOURCES_FILE));
  await mkdir(DIR, { recursive: true });
  const files = new Set(await readdir(DIR));
  const { records, fresh } = buildNews(old, feeds, brands, Date.now(), trusted, oldSources);
  const { articles, stats } = await fetchArticles(records, { fetchPage, haveFile: (id) => files.has(id + '.json') });
  for (const [id, file] of Object.entries(articles)) {
    const target = path.join(DIR, id + '.json');
    if ((await readFile(target, 'utf8').catch(() => '')) !== json(file)) await writeFile(target, json(file));
    files.add(id + '.json');
  }
  const out = newsFiles(records, old, oldSources, Date.now());
  if (out.listChanged) await writeFile(OUT, json(out.data));
  if (out.sourcesChanged) await writeFile(path.join(DIR, SOURCES_FILE), json(out.sources));
  const prune = pruneList(records, [...files], DIR_REL);
  prune.forEach((p) => console.log('PRUNE ' + p));

  const full = records.filter((r) => r.full).length;
  console.log('items from the feeds:', fresh, '| items kept:', records.length, '| with a brand:', records.filter((r) => r.brands.length).length);
  console.log('articles this run: read', stats.full, '| summary only', stats.short + stats.failed, '| refused', stats.blocked,
    '| network errors', stats.network, stats.stopped ? '(stopped early)' : '', '| left for next run', stats.waiting);
  console.log('all items: full article', full, '| summary only', records.length - full);
  console.log(out.listChanged || out.sourcesChanged || Object.keys(articles).length ? 'News files updated.' : 'No change.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('news:', e); process.exitCode = 0; });
}
