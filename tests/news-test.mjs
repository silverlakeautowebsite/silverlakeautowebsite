// Unit tests for the news fetcher's parsing and merging (scripts/news.mjs), on a saved sample feed. No network.
// Run:  node tests/news-test.mjs      (also run by: node tests/run-chrome.mjs news)

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed, buildNews, brandsOf, brandMatchers, stripHtml, decodeEntities, summarize, shortId, MAX_ITEMS } from '../scripts/news.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const xml = await readFile(path.join(ROOT, 'tests', 'fixtures', 'carnewschina-sample.xml'), 'utf8');

let failed = 0;
function check(name, ok, info) {
  console.log((ok ? 'PASS ' : 'FAIL ') + 'news unit: ' + name + (ok ? '' : '  ' + JSON.stringify(info)));
  if (!ok) failed++;
}

const BRANDS = [{ name: 'BYD' }, { name: 'Lynk & Co' }, { name: 'Mercedes' }, { name: 'Zeekr' }, { name: 'Tesla' }];
const NOW = Date.parse('2026-12-17T12:00:00Z');

/* ---------- Text ---------- */
check('entities decoded (named, decimal, hex)', decodeEntities('A &amp; B &#8217; &#x2013; &hellip; &nbsp;x &unknown;') === 'A & B ’ – …  x &unknown;', decodeEntities('A &amp; B &#8217; &#x2013; &hellip; &nbsp;x &unknown;'));
check('HTML stripped, spaces tidied', stripHtml('<p>Hello <b>big</b><br>world</p>\n<p>again</p>') === 'Hello big world again', stripHtml('<p>Hello <b>big</b><br>world</p>\n<p>again</p>'));
check('escaped markup is not kept as text', stripHtml('&lt;img src="https://x.test/a.jpg"&gt; text') === 'text', stripHtml('&lt;img src="https://x.test/a.jpg"&gt; text'));
check('short id is 10 hex characters of the link', /^[0-9a-f]{10}$/.test(shortId('https://a.test/1')) && shortId('https://a.test/1') !== shortId('https://a.test/2'));

/* ---------- One feed ---------- */
const items = parseFeed(xml);
const by = (slug) => items.find((i) => i.link.indexOf(slug) >= 0);
check('items without a web link or a date are dropped', items.length === 5 && !items.some((i) => /javascript|no-date/.test(i.link)), items.map((i) => i.link));
const a = by('sample-lynk-co-suv');
check('title: entities decoded', a && a.title === 'Geely’s Lynk & Co to launch a new SUV & a sedan in 2027', a && a.title);
check('date as ISO', a && a.date === '2026-12-16T08:30:00.000Z', a && a.date);
check('categories kept', a && JSON.stringify(a.categories) === '["Geely","SUV"]', a && a.categories);
check('summary: HTML stripped, entities decoded, WordPress footer removed', a && a.summary === 'Lynk & Co will launch a new SUV – priced at <30,000 USD> “in China” first.', a && a.summary);
check('only id, title, link, date, categories, summary are kept', a && JSON.stringify(Object.keys(a).sort()) === '["categories","date","id","link","summary","title"]', a && Object.keys(a));
const flat = JSON.stringify(items);
check('no full article text (content:encoded) kept', !/FULL ARTICLE/.test(flat), flat.slice(0, 300));
check('no image URLs kept', !/\.(jpe?g|png|webp|gif)\b|wp-content|<img|src=/i.test(flat), flat.match(/[^"]*\.(jpe?g|png|webp)/i));
const long = by('sample-long-summary');
const words = long ? long.summary.replace(/…$/, '').split(' ') : [];
check('summary cut at 45 words, then "…" (no trailing comma)', long && words.length === 45 && words[44] === 'forty-five' && long.summary.endsWith('forty-five…'), long && long.summary);
check('URLs removed from the summary', long && !/https?:/.test(long.summary), long && long.summary);
check('short summary has no "…"', by('sample-no-brand') && by('sample-no-brand').summary === 'FAW-Volkswagen launched the ID. Aura L5 from 16,400 USD.', by('sample-no-brand') && by('sample-no-brand').summary);
check('description without HTML kept as is', by('sample-lynk-and-co') && by('sample-lynk-and-co').summary === 'Plain description without a paragraph.');

/* ---------- Brand tagging ---------- */
const M = brandMatchers(BRANDS);
check('"Lynk & Co" (decoded from &#038;) in the title -> lynk-co', JSON.stringify(brandsOf(a, M)) === '["lynk-co"]', brandsOf(a, M));
check('"Lynk&Co" category, "Mercedes-Benz" and "BYD’s" in the title -> byd, lynk-co, mercedes', JSON.stringify(brandsOf(long, M)) === '["byd","lynk-co","mercedes"]', brandsOf(long, M));
check('"LYNK AND CO" and "lynk-co" (any case) -> lynk-co', JSON.stringify(brandsOf(by('sample-lynk-and-co'), M)) === '["lynk-co"]', brandsOf(by('sample-lynk-and-co'), M));
check('no brand named -> no brand ("BYDX", "Abyd" are not BYD)', JSON.stringify(brandsOf(by('sample-no-brand'), M)) === '[]', brandsOf(by('sample-no-brand'), M));
check('a brand list with "Mercedes-Benz" also matches', JSON.stringify(brandsOf({ title: 'New Mercedes-Benz GLC EV', categories: [] }, brandMatchers([{ name: 'Mercedes-Benz' }]))) === '["mercedes-benz"]');
check('topic feed brand is added', JSON.stringify(brandsOf(by('sample-no-brand'), M, 'zeekr')) === '["zeekr"]');

/* ---------- Merge ---------- */
const r1 = buildNews(null, [{ xml, brand: '' }, { xml, brand: 'zeekr' }], BRANDS, NOW);
const links = r1.data.items.map((i) => i.link);
check('file shape { updatedAt, source: "CarNewsChina", items }', r1.changed && r1.data.source === 'CarNewsChina' && r1.data.updatedAt === new Date(NOW).toISOString() && Array.isArray(r1.data.items), Object.keys(r1.data));
check('de-duplicated by link (same items in two feeds)', links.length === new Set(links).size && links.length === 4, links);
check('older than 90 days dropped', !links.some((l) => /sample-old/.test(l)), links);
check('newest first', r1.data.items.every((it, i, l) => i === 0 || Date.parse(l[i - 1].date) >= Date.parse(it.date)), r1.data.items.map((i) => i.date));
check('tags from the topic feed merged with tags from the title', JSON.stringify(r1.data.items.find((i) => /sample-lynk-co-suv/.test(i.link)).brands) === '["lynk-co","zeekr"]',
  r1.data.items.find((i) => /sample-lynk-co-suv/.test(i.link)).brands);
const r2 = buildNews(r1.data, [{ xml, brand: '' }], BRANDS, NOW + 3600e3);
check('nothing new -> not changed, updatedAt kept', !r2.changed && r2.data.updatedAt === r1.data.updatedAt, { changed: r2.changed });
check('an item no longer in the feed is kept from the file, with its tags', JSON.stringify(buildNews(r1.data, [{ xml: '<rss><channel></channel></rss>', brand: '' }], BRANDS, NOW).data.items) === JSON.stringify(r1.data.items));
const many = { updatedAt: 'x', source: 'CarNewsChina', items: Array.from({ length: 320 }, (_, i) => ({ id: 'x', title: 'Old ' + i, link: 'https://carnewschina.com/many/' + i + '/',
  date: new Date(NOW - i * 3600e3).toISOString(), categories: [], brands: [], summary: 's' })) };
const r3 = buildNews(many, [{ xml, brand: '' }], BRANDS, NOW);
check('at most ' + MAX_ITEMS + ' items, the newest', r3.data.items.length === MAX_ITEMS && r3.data.items[0].title === 'Old 0', r3.data.items.length);
const stale = buildNews({ items: [{ title: 'Stale', link: 'https://carnewschina.com/s/', date: '2026-12-01T00:00:00Z', brands: ['hongqi'], categories: [], summary: '' }] }, [], BRANDS, NOW);
check('a brand no longer in our list is dropped from old items', JSON.stringify(stale.data.items[0].brands) === '[]', stale.data.items[0]);
const kept = buildNews({ items: [{ title: 'Stale', link: 'https://carnewschina.com/s/', date: '2026-12-01T00:00:00Z', brands: ['hongqi'], categories: [], summary: '' }] }, [], BRANDS, NOW, false);
check('...but kept when the brand list could not be loaded', JSON.stringify(kept.data.items[0].brands) === '["hongqi"]', kept.data.items[0]);

console.log(failed ? failed + ' news unit test(s) failed' : 'news unit tests passed');
process.exit(failed ? 1 : 0);
