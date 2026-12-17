// Unit tests for the news fetcher (scripts/news.mjs) on saved sample files: feed parsing, brand tagging, merging,
// article extraction and cleaning, the article step (short/failed/blocked pages) and pruning. No network.
// Run:  node tests/news-test.mjs      (also run by: node tests/run-chrome.mjs news)

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFeed, buildNews, newsFiles, pruneList, brandsOf, brandMatchers, stripHtml, decodeEntities, shortId, canonLink,
  extractArticle, fetchArticles, isBlocked, MAX_ITEMS, MAX_TRIES } from '../scripts/news.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (f) => readFile(path.join(ROOT, 'tests', 'fixtures', f), 'utf8');
const xml = await fixture('carnewschina-sample.xml');
const pageHtml = await fixture('carnewschina-article.html');
const shortHtml = await fixture('carnewschina-short.html');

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
check('one form per article address', canonLink('http://www.carnewschina.com/2026/12/15/x?utm=1#c') === 'https://carnewschina.com/2026/12/15/x/' &&
  canonLink('/2026/12/15/x/', 'https://carnewschina.com/a/') === 'https://carnewschina.com/2026/12/15/x/' && canonLink('javascript:alert(1)') === '');

/* ---------- One feed ---------- */
const items = parseFeed(xml);
const by = (slug) => items.find((i) => i.link.indexOf(slug) >= 0);
check('items without a web link or a date are dropped', items.length === 5 && !items.some((i) => /javascript|no-date/.test(i.link)), items.map((i) => i.link));
const a = by('sample-lynk-co-suv');
check('title: entities decoded', a && a.title === 'Geely’s Lynk & Co to launch a new SUV & a sedan in 2027', a && a.title);
check('date as ISO', a && a.date === '2026-12-16T08:30:00.000Z', a && a.date);
check('categories kept', a && JSON.stringify(a.categories) === '["Geely","SUV"]', a && a.categories);
check('summary: HTML stripped, entities decoded, WordPress footer removed', a && a.summary === 'Lynk & Co will launch a new SUV – priced at <30,000 USD> “in China” first.', a && a.summary);
const flat = JSON.stringify(items);
check('feed: the full text (content:encoded) is not taken from the feed', !/FULL ARTICLE/.test(flat));
check('feed: no image URLs taken from the feed', !/\.(jpe?g|png|webp|gif)\b|<img|src=/i.test(flat), flat.match(/[^"]*\.(jpe?g|png|webp)/i));
const long = by('sample-long-summary');
const words = long ? long.summary.replace(/…$/, '').split(' ') : [];
check('summary cut at 45 words, then "…" (no trailing comma)', long && words.length === 45 && words[44] === 'forty-five' && long.summary.endsWith('forty-five…'), long && long.summary);
check('URLs removed from the summary', long && !/https?:/.test(long.summary), long && long.summary);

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
const links = r1.records.map((i) => i.link);
check('de-duplicated by link (same items in two feeds)', links.length === new Set(links).size && links.length === 4, links);
check('older than 90 days dropped', !links.some((l) => /sample-old/.test(l)), links);
check('newest first', r1.records.every((it, i, l) => i === 0 || Date.parse(l[i - 1].date) >= Date.parse(it.date)));
check('tags from the topic feed merged with tags from the title', JSON.stringify(r1.records.find((i) => /sample-lynk-co-suv/.test(i.link)).brands) === '["lynk-co","zeekr"]');
const f1 = newsFiles(r1.records, null, null, NOW);
check('list file: { updatedAt, source, items } with only id, title, date, summary, image, brands, full', f1.listChanged && f1.data.source === 'CarNewsChina' &&
  f1.data.updatedAt === new Date(NOW).toISOString() && f1.data.items.every((i) => JSON.stringify(Object.keys(i)) === '["id","title","date","summary","image","brands","full"]'), f1.data.items[0]);
check('list file: no link to carnewschina.com', !/carnewschina\.com|https?:/i.test(JSON.stringify(f1.data)), JSON.stringify(f1.data).slice(0, 200));
check('sources file keeps link, categories and tries for the script', Object.values(f1.sources.items).every((s) => /^https:\/\/carnewschina\.com\//.test(s.link) && Array.isArray(s.categories) && s.tries === 0));
const r2 = buildNews(f1.data, [{ xml, brand: '' }], BRANDS, NOW + 3600e3, true, f1.sources);
const f2 = newsFiles(r2.records, f1.data, f1.sources, NOW + 3600e3);
check('nothing new -> not changed, updatedAt kept', !f2.listChanged && !f2.sourcesChanged && f2.data.updatedAt === f1.data.updatedAt, { l: f2.listChanged, s: f2.sourcesChanged });
const r3 = buildNews(f1.data, [{ xml: '<rss><channel></channel></rss>', brand: '' }], BRANDS, NOW, true, f1.sources);
check('an item no longer in the feed is kept from the files, with its tags', JSON.stringify(newsFiles(r3.records, f1.data, f1.sources, NOW).data.items) === JSON.stringify(f1.data.items));
const v1 = { items: [{ id: 'x', title: 'Older file', link: 'https://carnewschina.com/2026/12/10/v1/', date: '2026-12-10T00:00:00Z', categories: ['BYD'], brands: [], summary: 's' }] };
const rv = buildNews(v1, [], BRANDS, NOW);
check('a list file from before (with link and categories in it) is read', rv.records.length === 1 && rv.records[0].link === 'https://carnewschina.com/2026/12/10/v1/' &&
  JSON.stringify(rv.records[0].brands) === '["byd"]' && rv.records[0].full === false, rv.records[0]);
const many = { items: Array.from({ length: 320 }, (_, i) => ({ id: 'x', title: 'Old ' + i, link: 'https://carnewschina.com/many/' + i + '/',
  date: new Date(NOW - i * 3600e3).toISOString(), brands: [], summary: 's', image: '', full: true })) };
const rm = buildNews(many, [{ xml, brand: '' }], BRANDS, NOW);
check('at most ' + MAX_ITEMS + ' items, the newest', rm.records.length === MAX_ITEMS && rm.records[0].title === 'Old 0', rm.records.length);
const stale = buildNews({ items: [{ title: 'Stale', link: 'https://carnewschina.com/s/', date: '2026-12-01T00:00:00Z', brands: ['hongqi'], summary: '' }] }, [], BRANDS, NOW);
check('a brand no longer in our list is dropped from old items', JSON.stringify(stale.records[0].brands) === '[]', stale.records[0]);
const kept = buildNews({ items: [{ title: 'Stale', link: 'https://carnewschina.com/s/', date: '2026-12-01T00:00:00Z', brands: ['hongqi'], summary: '' }] }, [], BRANDS, NOW, false);
check('...but kept when the brand list could not be loaded', JSON.stringify(kept.records[0].brands) === '["hongqi"]', kept.records[0]);

/* ---------- Pruning ---------- */
const keepRecs = [{ id: 'aaaaaaaaaa' }, { id: 'bbbbbbbbbb' }];
const prune = pruneList(keepRecs, ['aaaaaaaaaa.json', 'cccccccccc.json', 'sources.json', 'bbbbbbbbbb.json', 'dddddddddd.json', 'notes.txt']);
check('pruning lists the article files of dropped items (not sources.json, not kept ones)', JSON.stringify(prune) === '["data/news/cccccccccc.json","data/news/dddddddddd.json"]', prune);
const oldest = rm.records.length === MAX_ITEMS ? pruneList(rm.records, many.items.map((i) => shortId(i.link) + '.json')) : [];
check('items over the 300 limit: their article files are listed for removal', oldest.length === 320 + 4 - MAX_ITEMS && oldest.every((p) => /^data\/news\/[0-9a-f]{10}\.json$/.test(p)), oldest.length);

/* ---------- Article page ---------- */
const PAGE = 'https://carnewschina.com/2026/12/16/sample-lynk-co-suv/';
const linkToId = new Map([['https://carnewschina.com/2026/12/15/sample-long-summary/', '1111111111'], [PAGE, '2222222222']]);
const art = extractArticle(pageHtml, PAGE, linkToId);
const h = art ? art.html : '';
check('article: body found, enough words', art && art.words >= 80, art && art.words);
check('article: first and last body paragraphs kept, in order', /^<p>FIRST BODY PARAGRAPH/.test(h) && h.indexOf('LAST BODY PARAGRAPH') > h.indexOf('FIRST BODY PARAGRAPH'), h.slice(0, 120));
check('article: heading, bold/italic, list, quote and table kept', /<h2>Specifications of the new SUV<\/h2>/.test(h) && /<strong>900V<\/strong> platform and <em>two motors<\/em>/.test(h) &&
  /<ul><li>Five seats<\/li><li>Air suspension<\/li><\/ul>/.test(h) && /<blockquote><p>It is our most important car/.test(h) && /<table><thead><tr><th>Trim<\/th>/.test(h) && /<td colspan="1">Pro<\/td>/.test(h), h);
check('article: images kept with src (https), alt, size, lazy loading', h.indexOf('<img src="https://carnewschina.com/wp-content/uploads/2026/12/sample-1-800x450.jpg" alt="Front view" width="800" height="450" loading="lazy" decoding="async">') >= 0, h.match(/<img[^>]*>/g));
check('article: placeholder src replaced by the best srcset picture (≤1600 px, https)', h.indexOf('<img src="https://carnewschina.com/wp-content/uploads/2026/12/sample-2-1500x844.jpg" alt="Rear view"') >= 0, h.match(/<img[^>]*>/g));
check('article: gallery kept as figures with its caption', /<figure><figure><img[^>]*><\/figure><figure><img[^>]*><\/figure><figcaption>The new SUV\. Credit: Lynk &amp; Co<\/figcaption><\/figure>/.test(h), h.match(/<figure>.*?<\/figure><\/figure>/));
check('article: scripts, styles, iframes, forms removed', !/<script|<style|<iframe|<form|<input|<button|<ins|adsbygoogle|dataLayer|youtube\.com\/embed/i.test(h), h);
check('article: ads, share, newsletter, related posts, tags, comments, preferred-source removed', !/BANNER AD|SHARE ON X|Share this|NEWSLETTER|RELATED TOP|Related story|PREFERRED SOURCE|TAG GEELY|COMMENT TEXT|FOOTER TEXT|Home</.test(h), h);
check('article: no on* attributes, classes, ids or styles', !/\son[a-z]+=|\sclass=|\sid=|\sstyle=|steal\(/i.test(h), h.match(/\s(on[a-z]+|class|id|style)=[^ >]*/gi));
check('article: link to an article we have -> news.html?id=', /It follows <a href="news\.html\?id=1111111111">the long-range sedan<\/a>/.test(h), h.slice(0, 400));
check('article: other links removed, their text kept (topic page, outside site, article we do not have)', /same platform as the 08, with a video and an older story\./.test(h), h.slice(0, 500));
check('article: no link to carnewschina.com (or anywhere outside) remains', !/<a\s[^>]*href="(?!news\.html\?id=)/i.test(h) && !/href="[^"]*carnewschina/i.test(h), h.match(/<a\s[^>]*>/g));
check('article: only allowed tags', (h.match(/<\/?([a-z0-9]+)/gi) || []).every((x) => /^<\/?(p|h2|h3|h4|ul|ol|li|strong|em|b|i|blockquote|figure|figcaption|img|table|thead|tbody|tr|th|td|br|a)$/i.test(x)), [...new Set(h.match(/<[a-z0-9]+/gi))]);
check('article: empty paragraphs dropped, words separated', !/<p><\/p>/.test(h) && !/[a-z]<strong>|<\/strong>[a-z]/i.test(h));
check('article: main image (og:image) and author', art && art.image === 'https://carnewschina.com/wp-content/uploads/2026/12/sample-main-1500x844.jpg' && art.author === 'Test Writer', art && { image: art.image, author: art.author });
const short = extractArticle(shortHtml, PAGE);
check('short page: body under 80 words (the advert does not count)', short && short.words < 80 && !/advert/i.test(short.html), short);
check('page without an article body -> null', extractArticle('<html><body><p>Nothing</p></body></html>', PAGE) === null);
check('blocked answers recognised (403, 429, Cloudflare 503), a normal 404 is not', isBlocked(403, '') && isBlocked(429, '') && isBlocked(503, '<title>Just a moment...</title>') && !isBlocked(404, 'Not found') && !isBlocked(200, ''));

/* ---------- Article step (fake pages, no network) ---------- */
const recs = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i).padStart(10, '0').replace(/^0/, 'f'), title: 'T' + i, link: 'https://carnewschina.com/t/' + i + '/',
  date: new Date(NOW - i * 3600e3).toISOString(), categories: [], brands: ['byd'], summary: 'Summary ' + i, image: '', full: false, tries: 0 }));
const quiet = () => {};
let rs = recs(3);
let res = await fetchArticles(rs, { gapMs: 0, log: quiet, fetchPage: async (u) => /\/0\//.test(u) ? { status: 200, html: pageHtml } : /\/1\//.test(u) ? { status: 200, html: shortHtml } : { status: 404, html: 'Not found' } });
check('article step: a good page -> full article file { id, title, date, author, image, html, brands }', rs[0].full === true && res.articles[rs[0].id] &&
  JSON.stringify(Object.keys(res.articles[rs[0].id])) === '["id","title","date","author","image","html","brands"]' && rs[0].image === art.image, res.articles[rs[0].id] && Object.keys(res.articles[rs[0].id]));
check('article step: short body -> full:false, summary kept, one try counted', rs[1].full === false && rs[1].tries === 1 && rs[1].summary === 'Summary 1' && !res.articles[rs[1].id], rs[1]);
check('article step: page not found -> full:false, one try counted', rs[2].full === false && rs[2].tries === 1 && !res.articles[rs[2].id], rs[2]);
const fileItems = newsFiles(rs, null, null, NOW).data.items;
check('article step: the list marks full true/false', fileItems.map((i) => i.full).join() === 'true,false,false', fileItems.map((i) => i.full));
rs[1].tries = MAX_TRIES;
let asked = [];
await fetchArticles(rs, { gapMs: 0, log: quiet, haveFile: () => true, fetchPage: async (u) => { asked.push(u); return { status: 404, html: '' }; } });
check('article step: tried ' + MAX_TRIES + ' times -> not tried again; full with its file -> not fetched again', asked.length === 1 && /\/2\//.test(asked[0]), asked);
rs = recs(1); rs[0].full = true;
asked = [];
await fetchArticles(rs, { gapMs: 0, log: quiet, haveFile: () => false, fetchPage: async (u) => { asked.push(u); return { status: 200, html: pageHtml }; } });
check('article step: full but its file is missing -> fetched again', asked.length === 1 && rs[0].full === true);
rs = recs(50);
asked = [];
res = await fetchArticles(rs, { gapMs: 0, log: quiet, fetchPage: async (u) => { asked.push(u); return { status: 200, html: pageHtml }; } });
check('article step: at most 40 pages a run, newest first, the rest left for the next run', asked.length === 40 && asked[0] === rs[0].link && res.stats.waiting === 10, { n: asked.length, waiting: res.stats.waiting });
rs = recs(6);
const logs = [];
res = await fetchArticles(rs, { gapMs: 0, log: (m) => logs.push(m), fetchPage: async () => ({ status: 403, html: '<title>Attention Required! | Cloudflare</title>' }) });
check('article step: blocked (403/Cloudflare) -> stops after 3, logs BLOCKED, no try counted, summaries kept', res.stats.blocked === 3 && res.stats.stopped &&
  logs.some((m) => /^BLOCKED: /.test(m)) && rs.every((r) => r.tries === 0 && r.full === false), { stats: res.stats, logs });
rs = recs(2);
let calls = 0;
res = await fetchArticles(rs, { gapMs: 0, log: quiet, fetchPage: async () => { calls++; throw new Error('fetch failed'); } });
check('article step: network error -> tried once more, not counted as a try', calls === 4 && res.stats.network === 2 && rs.every((r) => r.tries === 0), { calls, stats: res.stats });
let t0 = Date.now();
await fetchArticles(recs(3), { gapMs: 150, log: quiet, fetchPage: async () => ({ status: 200, html: pageHtml }) });
check('article step: one request at a time with a gap between them', Date.now() - t0 >= 290, Date.now() - t0);

console.log(failed ? failed + ' news unit test(s) failed' : 'news unit tests passed');
process.exit(failed ? 1 : 0);
