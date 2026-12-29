// Browser tests for the admin photo upload, in real Chrome (headless), on the fake database (tests/fake-supabase.js).
//   node tests/serve.mjs            (in another terminal)
//   node tests/run-chrome.mjs perf  |  phone  |  actions  |  smoke  |  news  |  all
// Every scenario has a time limit; screenshots go to tests/out/.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const PROFILE = join(HERE, '.profile');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:8765/tests/admin.html';
const PORT = 9333;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, nextId = 1;
const pending = new Map();
const events = [];

function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject, method }));
}

async function evaluate(expr, limitMs = 60000) {
  const r = await Promise.race([
    send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }),
    sleep(limitMs).then(() => { throw new Error('time limit ' + limitMs + ' ms: ' + expr.slice(0, 80)); })
  ]);
  if (r.exceptionDetails) throw new Error('page error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

async function shot(name, sel = '.ad-block-main') {
  try { await evaluate(`document.documentElement.style.scrollBehavior = 'auto'; var el = document.querySelector(${JSON.stringify(sel)}); if (el) el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -10); return 1;`, 3000); } catch {}
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
}

async function open(hash, width = 1280, height = 900, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  if (process.env.CPU) await send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) });   // e.g. CPU=4: a slower phone
  await send('Page.navigate', { url: BASE + '?t=' + Date.now() + hash });
  for (let i = 0; i < 100; i++) {
    await sleep(100);
    try { if (await evaluate(`return !!document.querySelector('input[data-upload="general"]') || !!document.querySelector('.ad-list, #car-list, .ad-cars');`, 2000)) break; } catch {}
  }
  await sleep(300);
}

const results = {};
function check(name, ok, detail) {
  results[name] = { ok: !!ok, detail };
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
}

/* ---------------- Scenarios ---------------- */

// A public page on the fake database (tests/seed-public.js), waiting until `ready` (a JS expression) is true.
async function page(file, query, ready, width = 1280, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile });
  await send('Page.navigate', { url: 'http://127.0.0.1:8765/tests/site/' + file + '.html' + (query || '') });
  for (let i = 0; i < 80; i++) {
    await sleep(100);
    try { if (await evaluate('return !!(' + ready + ');', 2000)) break; } catch {}
  }
  await sleep(400);
}

const SOLD = { en: 'Sold', ar: 'اتباعت' };

// The CRM (crm/index.html served by tests/serve.mjs at /tests/crm.html, on the fake database). A new page = an empty database.
async function crmOpen(query = '', hash = '#/', width = 1280, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile });
  await send('Page.navigate', { url: 'http://127.0.0.1:8765/tests/crm.html?t=' + Date.now() + query + hash });
  for (let i = 0; i < 80; i++) {
    await sleep(100);
    try { if (await evaluate(`var a = document.getElementById('app'); return !!a && !!a.firstElementChild && !a.querySelector(':scope > .ad-loading');`, 2000)) break; } catch {}
  }
  await sleep(200);
}

// Small helpers inside the page for the CRM and form tests.
const P = `
  var $ = function (s) { return document.querySelector(s); }, $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var until = async function (fn, ms) { for (var i = 0; i < (ms || 5000) / 50; i++) { try { if (fn()) return true; } catch (e) {} await wait(50); } return false; };
  var setv = function (el, v) { if (typeof el === 'string') el = $(el); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  var go = async function (h) { location.hash = h; await wait(120); await until(function () { return !$('#app > .ad-loading'); }); await wait(60); };
  var DF = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
  var today = DF.format(new Date()), cday = function (iso) { return DF.format(new Date(iso)); };
  var addDays = function (day, n) { var p = day.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); };
  var wide = function () { return document.documentElement.scrollWidth <= window.innerWidth; };
`;
// Contrast (WCAG: 4.5:1, 3:1 for large text) and tap-target (44 px, text links 24 px) checks, run inside the page.
const AUDIT = `
  var parse = function (c) { var m = String(c).match(/rgba?\\(([^)]+)\\)/); if (!m) return [0, 0, 0, 0]; var p = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  var lum = function (c) { var a = c.slice(0, 3).map(function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * a[0] + .7152 * a[1] + .0722 * a[2]; };
  var blend = function (top, under) { var a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
  var bgOf = function (el) { var layers = []; for (var e = el; e && e.nodeType === 1; e = e.parentElement) { var b = parse(getComputedStyle(e).backgroundColor); if (b[3] > 0) layers.push(b); if (b[3] >= 1) break; }
    var base = parse(getComputedStyle(document.body).backgroundColor); if (base[3] < 1) base = [5, 5, 6, 1];
    for (var i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base); return base; };
  var ratio = function (a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  var visible = function (el) { var r = el.getBoundingClientRect(); var cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('.sr-only, [hidden], [aria-hidden="true"], details:not([open]) > :not(summary)'); };
  var contrast = function (root) { var bad = []; root.querySelectorAll('*').forEach(function (el) {
    if (el.closest('svg, option, [disabled], .crm-off, .ad-loading')) return;
    if (!Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.textContent.trim(); })) return;
    if (!visible(el)) return;
    var cs = getComputedStyle(el), bg = bgOf(el), fg = blend(parse(cs.color), bg), size = parseFloat(cs.fontSize), large = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
    var r = ratio(fg, bg); if (r < (large ? 3 : 4.5)) bad.push(el.tagName.toLowerCase() + '.' + el.className + ' "' + el.textContent.trim().slice(0, 18) + '" ' + r.toFixed(2)); });
    return bad; };
  var targets = function (root) { var bad = []; root.querySelectorAll('a, button, select, input, textarea, summary, label.crm-chip').forEach(function (el) {
    if (el.type === 'hidden' || el.type === 'radio' || el.closest('.crm-pick') && el.tagName === 'INPUT' || el.disabled || !visible(el)) return;
    var r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    var inline = el.tagName === 'A' && cs.display === 'inline';
    var min = inline ? 24 : 44;
    if (r.height < min - .5 || r.width < (inline ? 24 : 44) - .5) bad.push(el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0] + ' "' + (el.textContent || el.name || '').trim().slice(0, 16) + '" ' + Math.round(r.width) + 'x' + Math.round(r.height)); });
    return bad; };`;
const consoleErrors = [];

const scenarios = {
  // Screenshots of any page in slices, e.g. SNAP_URL=... SNAP_W=390 SNAP_NAME=ref node tests/run-chrome.mjs snap
  async snap() {
    const w = Number(process.env.SNAP_W) || 1280, name = process.env.SNAP_NAME || 'snap';
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 600 });
    await send('Page.navigate', { url: process.env.SNAP_URL });
    await sleep(6000);
    const h = await evaluate(`document.documentElement.style.scrollBehavior = 'auto'; return document.documentElement.scrollHeight;`);
    const n = Math.min(Number(process.env.SNAP_MAX) || 8, Math.ceil(h / 844));
    for (let i = 0; i < n; i++) {
      await evaluate(`window.scrollTo(0, ${i * 844}); return 1;`); await sleep(700);
      const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 });
      writeFileSync(join(OUT, name + '-' + i + '.jpg'), Buffer.from(r.data, 'base64'));
    }
    console.log('snap', name, 'height', h, 'slices', n);
  },

  // The share-page builder on the same test cars (tests/share-test.mjs, no browser needed).
  async share() {
    const out = await new Promise((resolve) => {
      const p = spawn(process.execPath, [join(HERE, 'share-test.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      p.stdout.on('data', (d) => { text += d; });
      p.stderr.on('data', (d) => { text += d; });
      p.on('close', (code) => resolve({ code, text }));
    });
    for (const line of out.text.split(/\r?\n/)) {
      const m = line.match(/^(PASS|FAIL) (.*?)(  (.*))?$/);
      if (m) check(m[2], m[1] === 'PASS', m[4]);
    }
    check('share: builder test finished', out.code === 0, out.code ? out.text.slice(-400) : undefined);
  },

  // One model page for many cars (tests/seed-public.js): Mercedes EQS is five records. Red (with its colour) and black
  // (photos not tied to a colour, brand/model typed differently) are one trim, AMG Line; Edition 1 is a second trim
  // with two extra features; the silver AMG Line car is sold; the Night Edition is a draft. English and Arabic.
  async model() {
    const STATE = `
      var txt = function (s) { var e = document.querySelector(s); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : ''; };
      var all = function (s, f) { return Array.prototype.map.call(document.querySelectorAll(s), f); };
      return {
        trims: all('.trim-btn', function (b) { return { name: b.querySelector('strong').textContent.trim(), extra: (b.querySelector('small') || {}).textContent || '', on: b.classList.contains('active') }; }),
        swatches: all('.choose-box .swatch', function (b) { return { id: b.getAttribute('data-color'), on: b.classList.contains('active'), sold: b.classList.contains('is-sold'), tag: !!b.querySelector('.sw-sold-tag') }; }),
        count: txt('.colour-count'), hint: txt('.colour-hint'), label: txt('.choose-label'),
        photos: all('.gal-slide:not([aria-hidden]) img', function (i) { return i.getAttribute('src').split('/').pop(); }),
        counter: txt('#gal-count'), title: txt('h1.car-name'), status: txt('.status-line'), price: txt('.price-lg'),
        main: txt('.panel-actions .btn-wa'), power: txt('.key-numbers li strong'), adds: txt('.trim-adds'),
        reviews: txt('.reviews'), found: !!document.querySelector('.found-bar'), dir: document.documentElement.dir,
        url: location.search, body: document.body.innerText };`;
    const tap = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).click(); await new Promise(r => setTimeout(r, 300)); return 1;`);
    for (const lang of ['en', 'ar']) {
      const L = '[' + lang + '] model: ', ar = lang === 'ar', q = (s) => '?slug=' + s + (ar ? '&lang=ar' : '');
      const T = ar ? { amg: 'AMG Line', ed1: 'Edition 1', extras: '+2 إضافات', two: 'موجودة بـ 2 ألوان', one: 'موجودة بلون واحد', trim: 'الفئة',
        adds: 'اللي بتزوده Edition 1 · 2 إضافات', massage: 'كراسي مساج', ask: 'اسأل عن سعر النهارده', similar: 'اسأل عن عربيات شبهها', sold: 'اتباعت' }
        : { amg: 'AMG Line', ed1: 'Edition 1', extras: '+2 extras', two: '2 colors in stock', one: '1 color in stock', trim: 'Trim',
        adds: 'What Edition 1 adds · 2 extras', massage: 'Massage seats', ask: 'Ask for today’s price', similar: 'Ask about similar cars', sold: 'Sold' };

      // Deep link to the black car: its trim and its colour are selected; the red car's colour is in the same row.
      await page('car', q('mercedes-eqs-2'), `document.querySelector('.trim-btn, .state')`);
      let s = await evaluate(STATE);
      await shot('model-black-' + lang, 'main');
      check(L + 'old link opens the model page', s.title === 'EQS' && (!ar || s.dir === 'rtl'), [s.title, s.dir]);
      check(L + 'two trims, the linked car\'s trim highlighted', s.trims.map((x) => x.name).join() === 'AMG Line,Edition 1' && s.trims[0].on && !s.trims[1].on, s.trims);
      check(L + '"+N extras" only on the trim that has extras', !s.trims[0].extra && s.trims[1].extra.trim() === T.extras, s.trims);
      check(L + 'trim label', s.label === T.trim, s.label);
      check(L + 'colours of every car in the trim, linked one selected', s.swatches.map((x) => x.id).join() === 'k6,k7,k9' && s.swatches[1].on, s.swatches);
      check(L + 'sold colour dimmed with a Sold mark, not counted', s.swatches[2].sold && s.swatches[2].tag && !s.swatches[0].sold && s.count === T.two, [s.count, s.swatches]);
      check(L + 'unlinked photos are the black car\'s colour', s.photos.join() === 'black-1.webp,black-2.webp,black-3.webp' && / \/ 3$/.test(s.counter), [s.photos, s.counter]);
      check(L + 'drafts never appear', !/Night|ليلي|DRAFT VIDEO/.test(s.body) && !s.swatches.some((x) => x.id === 'k10') && s.trims.length === 2, s.trims);
      check(L + 'reviews of the trim', /EQS AMG LINE REVIEW/.test(s.reviews) && !/EDITION 1/.test(s.reviews), s.reviews);
      check(L + 'found-the-one bar', s.found);

      // Tap the red swatch: the red car's photos (its colour first, then its general photo), the address follows.
      await tap('.swatch[data-color="k6"]');
      s = await evaluate(STATE);
      check(L + 'tap a colour: gallery shows that colour', s.photos.join() === 'red-1.webp,red-2.webp,red-interior.webp' && s.swatches[0].on, s.photos);
      check(L + 'tap a colour: address opens the same car and colour', /slug=mercedes-eqs&|slug=mercedes-eqs$/.test(s.url) && /color=k6/.test(s.url), s.url);

      // Tap the second trim: its colour row, photos, stats, features, reviews and the ask button change.
      await tap('.trim-btn[data-trim="edition 1"]');
      s = await evaluate(STATE);
      await shot('model-edition1-' + lang, 'main');
      check(L + 'tap a trim: it is highlighted', s.trims[1].on && !s.trims[0].on, s.trims);
      check(L + 'tap a trim: its colours', s.swatches.map((x) => x.id).join() === 'k8' && s.count === T.one, [s.swatches, s.count]);
      check(L + 'tap a trim: its photos', s.photos.join() === 'white-1.webp', s.photos);
      check(L + 'tap a trim: its stats', /516/.test(s.power), s.power);
      check(L + 'tap a trim: "what it adds" box', s.adds.indexOf(T.adds) === 0 && s.adds.indexOf(T.massage) > 0, s.adds);
      check(L + 'tap a trim: its reviews', /EDITION 1 REVIEW/.test(s.reviews) && !/AMG LINE REVIEW/.test(s.reviews), s.reviews);
      check(L + 'tap a trim: no price, so "Ask for today\'s price"', !s.price && s.main === T.ask, [s.price, s.main]);
      check(L + 'tap a trim: address opens that trim', /slug=mercedes-eqs-edition-1/.test(s.url), s.url);

      // Deep link to the sold car: its trim and its (sold) colour are selected; ask about similar cars.
      await page('car', q('mercedes-eqs-3'), `document.querySelector('.trim-btn, .state')`);
      s = await evaluate(STATE);
      check(L + 'sold car link: its trim and colour selected', s.trims[0].on && s.swatches.map((x) => x.id).join() === 'k6,k7,k9' && s.swatches[2].on, s.swatches);
      check(L + 'sold car link: sold status, no price, ask about similar', s.status.indexOf(T.sold) >= 0 && !s.price && s.main === T.similar, [s.status, s.price, s.main]);
      check(L + 'sold car link: still 2 colours in stock', s.count === T.two, s.count);

      // A colour id of another car in the link is ignored; the draft's own link shows nothing.
      await page('car', q('mercedes-eqs') + '&color=k7', `document.querySelector('.trim-btn, .state')`);
      s = await evaluate(STATE);
      check(L + 'link colour of another car is ignored', s.swatches[0].on && /red-1/.test(s.photos[0]), s.swatches);
      await page('car', q('mercedes-eqs-night'), `document.querySelector('.car-name, .notfound, .state-empty')`);
      check(L + 'draft link: not found', await evaluate(`return !!document.querySelector('.notfound') && !document.querySelector('.trim-btn');`));

      // Another model: no trim row of the EQS, its own single colour.
      await page('car', q('tesla-model-y'), `document.querySelector('.car-name, .state')`);
      s = await evaluate(STATE);
      check(L + 'different model: not joined', s.title === 'Model Y' && !s.trims.length && s.swatches.map((x) => x.id).join() === 'k1', [s.trims, s.swatches]);

      // Stock: one card per model, with the number of trims and colours; brand chips counted by model.
      await page('stock', ar ? '?lang=ar' : '', `document.querySelector('#stock-grid .car-card')`);
      const st = await evaluate(`return { eqs: Array.prototype.filter.call(document.querySelectorAll('.car-card, .soon-card'), function (c) { return /EQS/.test(c.textContent); })
        .map(function (c) { return { href: c.querySelector('a[href*="car.html"]').getAttribute('href'), variants: (c.querySelector('.car-variants') || {}).textContent || '' }; }),
        cards: document.querySelectorAll('.car-card, .soon-card').length };`);
      check(L + 'stock: one card for the five EQS records', st.eqs.length === 1 && /slug=mercedes-eqs$/.test(st.eqs[0].href), st.eqs);
      check(L + 'stock: card shows the trims and colours', st.eqs[0] && st.eqs[0].variants === (ar ? '2 فئات · 3 ألوان' : '2 trims · 3 colors'), st.eqs[0]);
      check(L + 'stock: five model cards', st.cards === 5, st.cards);

      // Phone 390: one column, trims side by side, nothing wider than the screen, sticky bar after the buttons.
      await page('car', q('mercedes-eqs'), `document.querySelector('.trim-btn, .state')`, 390, true);
      await shot('model-phone-' + lang, 'main');
      const ph = await evaluate(`
        var b = document.querySelectorAll('.trim-btn');
        var wide = Array.prototype.filter.call(document.querySelectorAll('main *'), function (e) { var r = e.getBoundingClientRect(); return r.width && (r.right > 391 || r.left < -1) && !e.closest('.gal-track, .gal-thumbs, .thumbs'); })
          .map(function (e) { return e.className || e.tagName; }).slice(0, 5);
        var sticky = document.getElementById('car-sticky');
        var before = sticky && sticky.classList.contains('show');
        document.documentElement.style.scrollBehavior = 'auto';
        window.scrollTo(0, document.querySelector('.panel-actions').getBoundingClientRect().bottom + scrollY + 200);
        await new Promise(r => setTimeout(r, 500));
        var after = sticky && sticky.classList.contains('show');
        var sr = sticky ? sticky.getBoundingClientRect() : {};
        return { page: document.documentElement.scrollWidth, sideBySide: b.length === 2 && Math.abs(b[0].getBoundingClientRect().top - b[1].getBoundingClientRect().top) < 2,
          wide: wide, before: before, after: after, stickyBottom: sr.bottom, stickyText: sticky ? sticky.innerText.replace(/\\s+/g, ' ') : '' };`);
      await send('Page.captureScreenshot', { format: 'png' }).then((r) => writeFileSync(join(OUT, 'model-phone-sticky-' + lang + '.png'), Buffer.from(r.data, 'base64')));
      check(L + 'phone: no sideways scroll', ph.page <= 390 && !ph.wide.length, ph);
      check(L + 'phone: trims side by side', ph.sideBySide, ph);
      check(L + 'phone: sticky bar shows after the buttons scroll away', !ph.before && ph.after && Math.abs(ph.stickyBottom - 900) < 2 && /EQS/.test(ph.stickyText), ph);
    }
  },

  // The "Designed and made by BYB" credit: exactly one, the last footer row, on every public page, EN and AR, laptop and
  // phone; nothing covers it at the bottom of the page (WhatsApp button, car sticky bar), nothing wider than the screen.
  async madeby() {
    const URL_ = 'https://boostyourbusinessbyb.github.io/byb-website/';
    const pages = [['index', ''], ['stock', ''], ['car', '?slug=byd-seal'], ['services', ''], ['about', ''], ['news', ''], ['contact', '']];
    for (const lang of ['en', 'ar']) {
      for (const width of [1280, 390, 360]) {
        for (const [file, query] of pages) {
          if (width === 360 && file !== 'car' && file !== 'index') continue;
          const L = '[' + lang + ' ' + width + '] made by: ' + file + ': ';
          const ex = events.length, ce = consoleErrors.length;
          const q = query + (lang === 'ar' ? (query ? '&' : '?') + 'lang=ar' : '');
          await page(file, q, `document.querySelector('#site-footer .footer-made')`, width, width < 600);
          const r = await evaluate(`
            document.documentElement.style.scrollBehavior = 'auto';
            window.scrollTo(0, document.documentElement.scrollHeight);
            await new Promise(function (res) { setTimeout(res, 600); });
            window.scrollTo(0, document.documentElement.scrollHeight);
            await new Promise(function (res) { setTimeout(res, 300); });
            var foot = document.getElementById('site-footer'), row = foot && foot.lastElementChild;
            var all = document.querySelectorAll('.made-by'), a = all[0];
            var hit = function (x, y) { return !(x.right <= y.left || x.left >= y.right || x.bottom <= y.top || x.top >= y.bottom); };
            var covers = [];
            if (a) {
              var ar = a.getBoundingClientRect();
              document.querySelectorAll('.wa-float a, .wa-float button, #car-sticky').forEach(function (e) {
                var cs = getComputedStyle(e), er = e.getBoundingClientRect();
                if (cs.display === 'none' || cs.visibility === 'hidden' || !er.width) return;
                if (hit(ar, er)) covers.push(e.id || e.className || e.tagName);
              });
              [[.5, .5], [.05, .2], [.95, .2], [.05, .8], [.95, .8]].forEach(function (p) {
                var x = ar.left + ar.width * p[0], y = ar.top + ar.height * p[1], top = document.elementFromPoint(x, y);
                if (!top || !a.contains(top)) covers.push('point ' + p + ': ' + (top ? top.className || top.tagName : 'none'));
              });
            }
            var sticky = document.getElementById('car-sticky');
            var name = a && a.querySelector('.made-by-name'), url = a && a.querySelector('.made-by-url');
            var cn = name && getComputedStyle(name), cu = url && getComputedStyle(url);
            var out = { count: all.length, last: !!row && row.classList.contains('footer-made') && row.contains(a) && row.previousElementSibling && row.previousElementSibling.classList.contains('footer-bottom'),
              href: a && a.getAttribute('href'), target: a && a.getAttribute('target'), rel: a && a.getAttribute('rel'),
              name: name && name.textContent, url: url && url.textContent, dir: row && row.getAttribute('dir'), lang: row && row.getAttribute('lang'), pageDir: document.documentElement.dir,
              centred: a ? Math.abs((ar.left + ar.right) / 2 - (row.getBoundingClientRect().left + row.getBoundingClientRect().right) / 2) < 2 : false,
              h: a ? Math.round(ar.height) : 0, inView: a ? ar.bottom <= innerHeight + 1 && ar.top >= 0 : false,
              nameStyle: cn ? cn.color + ' ' + cn.fontSize + ' ' + cn.fontWeight : '', urlStyle: cu ? cu.fontSize + ' ' + cu.textDecorationLine : '',
              covers: covers, sticky: !!sticky && sticky.classList.contains('show') && getComputedStyle(sticky).display !== 'none',
              wide: document.documentElement.scrollWidth <= innerWidth, rowWide: row ? row.scrollWidth <= row.clientWidth + 1 : false };
            var before = document.querySelectorAll('.footer-links a'); if (before.length) before[before.length - 1].focus();
            return out;`);
          // Keyboard: Tab from the last link above it reaches the credit, with a visible focus ring.
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          await sleep(100);
          r.focus = await evaluate(`var a = document.activeElement, s = getComputedStyle(a);
            var ok = a.classList.contains('made-by') && a.matches(':focus-visible') && s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2; a.blur(); return ok;`);
          if (width === 1280 && file === 'car') await shot('madeby-' + lang + '-' + width, '#site-footer');
          if (width === 390) { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'madeby-' + file + '-' + lang + '-' + width + '.png'), Buffer.from(s.data, 'base64')); }
          check(L + 'exactly one credit, the last footer row', r.count === 1 && r.last, r);
          check(L + 'text, href, target and rel', r.name === 'Designed and made by BYB' && r.url === 'boostyourbusinessbyb.github.io/byb-website' &&
            r.href === URL_ && r.target === '_blank' && r.rel === 'noopener', r);
          check(L + 'English and left-to-right, centred', r.dir === 'ltr' && r.lang === 'en' && r.centred && r.pageDir === (lang === 'ar' ? 'rtl' : 'ltr'), r);
          check(L + 'white 14px semi-bold, URL 13px underlined, tap area 44px+, keyboard focus visible',
            r.nameStyle === 'rgb(255, 255, 255) 14px 600' && r.urlStyle === '13px underline' && r.h >= 44 && r.focus, r);
          check(L + 'not covered at the bottom of the page' + (file === 'car' && width < 1024 ? ' (sticky bar shown)' : ''),
            r.inView && !r.covers.length && (file !== 'car' || width >= 1024 || r.sticky), r);
          check(L + 'nothing wider than the screen', r.wide && r.rowWide, r);
          check(L + 'no console errors or page exceptions', events.length === ex && consoleErrors.length === ce, { ex: events.slice(ex), ce: consoleErrors.slice(ce) });
        }
      }
    }
  },

  // The real SilverLake building (assets/showroom.webp, phone hero assets/showroom-phone.webp) on the home hero and the
  // About page; no photographer credit anywhere on a public page; no broken images, no overflow, no console errors.
  async showroom() {
    const pages = [['index', ''], ['stock', ''], ['car', '?slug=byd-seal'], ['services', ''], ['about', ''], ['news', ''], ['contact', '']];
    // An image still loading can read as complete with no size for a moment: only those still broken 1.5 s later count.
    const PAGE = `
      var isBroken = function (i) { return i.complete && i.getAttribute('src') && !i.naturalWidth; };
      var imgs = Array.prototype.slice.call(document.images);
      return { html: document.documentElement.outerHTML,
        broken: imgs.filter(isBroken).map(function (i) { return i.getAttribute('src'); }),
        old: imgs.filter(function (i) { return /dealership/.test(i.currentSrc || i.src); }).length,
        wide: document.documentElement.scrollWidth <= innerWidth, dir: document.documentElement.dir };`;
    const until = (sel) => `(function () { var i = document.querySelector('${sel}'); return i && i.complete && i.naturalWidth > 0; })()`;
    for (const lang of ['en', 'ar']) {
      for (const width of [1280, 390]) {
        const L = '[' + lang + ' ' + width + '] showroom: ', ar = lang === 'ar' ? 'lang=ar' : '';
        for (const [file, query] of pages) {
          const ex = events.length, ce = consoleErrors.length;
          const q = query + (ar ? (query ? '&' : '?') + ar : '');
          const ready = file === 'index' ? until('.hs-dealer-img') : file === 'about' ? until('#about-photo img') : `document.querySelector('#site-footer .footer-made')`;
          await page(file, q, ready, width, width < 600);
          let r = await evaluate(`document.documentElement.style.scrollBehavior = 'auto';` + PAGE);
          if (r.broken.length) { console.log('  (images still loading: ' + r.broken.length + ', checking again)'); await sleep(1500); r = await evaluate(PAGE); }
          if (file === 'index' || file === 'about') {
            const sel = file === 'index' ? '.hs-dealer-img' : '#about-photo img';
            const want = file === 'index' && width < 800 ? /\/assets\/showroom-phone\.webp$/ : /\/assets\/showroom\.webp$/;
            const p = await evaluate(`var i = document.querySelector('${sel}'); if (!i) return null; i.scrollIntoView({ block: 'center' }); await new Promise(function (r) { setTimeout(r, 300); });
              var cs = getComputedStyle(i); return { src: i.currentSrc, w: i.naturalWidth, h: i.naturalHeight, attrW: i.getAttribute('width'), attrH: i.getAttribute('height'),
                alt: i.alt, upload: i.classList.contains('is-upload'), pos: cs.objectPosition };`);
            if (file === 'index') await evaluate(`window.scrollTo(0, 0); await new Promise(function (r) { setTimeout(r, 400); }); return 1;`);
            let s;
            try { s = await send('Page.captureScreenshot', { format: 'png' }); } catch { await sleep(1000); s = await send('Page.captureScreenshot', { format: 'png' }); }
            writeFileSync(join(OUT, 'showroom-' + file + '-' + lang + '-' + width + '.png'), Buffer.from(s.data, 'base64'));
            check(L + file + ': the SilverLake building photo loads (' + (want.source.indexOf('phone') > 0 ? 'phone crop' : 'wide') + ')',
              p && want.test(p.src) && !p.upload && p.attrW === '1315' && p.attrH === '740' && p.w === 1315 && p.h === (want.source.indexOf('phone') > 0 ? 1315 : 740) &&
              p.alt === (lang === 'ar' ? 'معرض سيلفر ليك أوتو والعربيات راكنة قدامه' : 'The SilverLake Auto showroom, with cars parked in front'), p);
          }
          check(L + file + ': no photographer credit (McDermott, CC BY-SA, wikimedia, creativecommons)', !/McDermott|CC BY-SA|wikimedia|creativecommons/i.test(r.html),
            (r.html.match(/.{0,60}(McDermott|CC BY-SA|wikimedia|creativecommons).{0,60}/i) || [''])[0]);
          check(L + file + ': no broken or old images, nothing wider than the screen', !r.broken.length && !r.old && r.wide, { broken: r.broken, old: r.old, wide: r.wide });
          check(L + file + ': no console errors or page exceptions', events.length === ex && consoleErrors.length === ce, { ex: events.slice(ex), ce: consoleErrors.slice(ce) });
        }
      }
    }
  },

  // A published car marked Sold stays on the site (stock page last, badge, own page) and never reaches the home page.
  // The draft is hidden everywhere. English and Arabic.
  async public() {
    for (const lang of ['en', 'ar']) {
      const q = lang === 'ar' ? '?lang=ar' : '';
      const L = '[' + lang + '] ';

      await page('stock', q, `document.querySelector('#stock-grid .car-card')`);
      const st = await evaluate(`
        var cards = Array.prototype.map.call(document.querySelectorAll('#stock-grid .car-card'), function (c) {
          var b = c.querySelector('.badge');
          return { name: c.querySelector('.car-title').textContent.trim(), sold: c.classList.contains('is-sold'),
            badge: b ? b.textContent.trim() : '', badgeSold: !!c.querySelector('.badge.status-sold'), price: !!c.querySelector('.price') };
        });
        return { cards: cards, soon: Array.prototype.map.call(document.querySelectorAll('#soon-grid .car-title, #soon-grid h3'), function (x) { return x.textContent.trim(); }),
          chips: Array.prototype.map.call(document.querySelectorAll('#f-brand [data-v]'), function (b) { return b.getAttribute('data-v'); }),
          count: document.getElementById('results-count').textContent, text: document.body.innerText };`);
      await shot('public-stock-' + lang, '#main');
      const names = st.cards.map((c) => c.name);
      check(L + 'stock: in-stock models first, both sold cars after them', names.length === 4 && names.slice(0, 2).join() === 'Seal,EQS' && names.slice(2).sort().join() === 'C200,Model Y', names);
      check(L + 'stock: sold cards show the Sold badge and no price', st.cards.filter((c) => c.sold).length === 2 &&
        st.cards.filter((c) => c.sold).every((c) => c.badgeSold && c.badge === SOLD[lang] && !c.price), st.cards);
      check(L + 'stock: in-stock card keeps its price', st.cards[0] && st.cards[0].price && !st.cards[0].sold, st.cards[0]);
      check(L + 'stock: arriving car in its own group', st.soon.some((n) => /001/.test(n)), st.soon);
      // Every brand of the brand list has a button, even Deepal (its only car is a draft); Mercedes is a car brand not in the list.
      check(L + 'stock: brand chips: every listed brand (also with 0 cars) plus car brands not in the list', ['BYD', 'Deepal', 'Mercedes', 'Tesla', 'Zeekr'].every((b) => st.chips.includes(b)), st.chips);
      check(L + 'stock: count is the 5 published models', /\b5\b|٥/.test(st.count), st.count);
      check(L + 'stock: draft hidden', !/S07/.test(st.text));
      // Filter by the sold-only brand: the sold car shows on its own.
      // Every brand in the brand list (site/brands.json, as the page loads it) has a button.
      const bl = await evaluate(`var list = await SL.loadBrandList();
        var chips = Array.prototype.map.call(document.querySelectorAll('#f-brand [data-v]:not([data-v=""])'), function (b) { return b.getAttribute('data-v'); });
        return { names: list.map(function (b) { return b.name; }), missing: list.filter(function (b) { return chips.indexOf(b.name) < 0; }).map(function (b) { return b.name; }) };`);
      check(L + 'stock: every brand in brands.json has a button', bl.names.length > 0 && bl.missing.length === 0, bl);
      const flt = await evaluate(`document.querySelector('#f-brand [data-v="Mercedes"]').click(); await new Promise(r => setTimeout(r, 200));
        return Array.prototype.map.call(document.querySelectorAll('#stock-grid .car-title'), function (x) { return x.textContent.trim(); });`);
      check(L + 'stock: brand filter shows the sold car, after the in-stock model', flt.join() === 'EQS,C200', flt);
      const zero = await evaluate(`document.querySelector('#f-brand [data-v="Deepal"]').click(); await new Promise(r => setTimeout(r, 200));
        var s = document.querySelector('#stock-grid .state-empty p');
        var waBtn = document.querySelector('#stock-grid .state-empty a.btn-wa');
        return { msg: s ? s.textContent.trim() : '', cards: document.querySelectorAll('#stock-grid .car-card, #soon-grid .car-card').length,
          on: (document.querySelector('#f-brand .fchip.on') || {}).textContent, text: document.body.innerText, wa: waBtn ? waBtn.href : '' };`);
      check(L + 'stock: brand with 0 cars: its message, no cards', zero.msg === (lang === 'ar' ? 'مفيش عربيات Deepal متاحة دلوقتي. ارجع تاني قريب أو اسألنا على واتساب.'
        : 'No Deepal cars available right now. Check back soon or ask us on WhatsApp.') && zero.cards === 0 && zero.on === 'Deepal', zero.msg);
      check(L + 'stock: the draft Deepal car still hidden', !/S07/.test(zero.text));
      check(L + 'stock: brand with 0 cars: WhatsApp button from site settings', /^https:\/\/wa\.me\/\d{8,}/.test(zero.wa), zero.wa);

      const carQ = (slug) => '?slug=' + slug + (lang === 'ar' ? '&lang=ar' : '');
      await page('car', carQ('tesla-model-y'), `document.querySelector('.car-name, .state')`);
      const sold = await evaluate(`
        var a = document.querySelector('.ask-similar');
        return { badge: (document.querySelector('.status-line.status-sold') || {}).textContent || '', price: !!document.querySelector('.price-lg'),
          ask: a ? a.textContent.trim() : '', href: a ? decodeURIComponent(a.getAttribute('href')) : '',
          askPrice: Array.prototype.some.call(document.querySelectorAll('.ask-price:not(.ask-similar)'), function () { return true; }),
          wa: decodeURIComponent((document.querySelector('.panel-actions .btn-wa') || {}).getAttribute ? document.querySelector('.panel-actions .btn-wa').getAttribute('href') : '') };`);
      await shot('public-car-sold-' + lang, 'main');
      check(L + 'car page: sold badge', sold.badge.trim() === SOLD[lang], sold.badge);
      check(L + 'car page: no price, no "today\'s price" button', !sold.price && !sold.askPrice, sold);
      check(L + 'car page: "Ask about similar cars" WhatsApp button', sold.ask === (lang === 'ar' ? 'اسأل عن عربيات شبهها' : 'Ask about similar cars') &&
        /wa\.me|whatsapp/.test(sold.href) && (lang === 'ar' ? /شبهها/ : /similar cars/).test(sold.href), sold);
      check(L + 'car page: main WhatsApp message asks about similar cars', (lang === 'ar' ? /شبهها/ : /similar cars/).test(sold.wa), sold.wa);

      await page('car', carQ('byd-seal'), `document.querySelector('.car-name, .state')`);
      const live = await evaluate(`return { price: !!document.querySelector('.price-lg'), similar: !!document.querySelector('.ask-similar') };`);
      check(L + 'car page: in-stock car unchanged (price, no similar button)', live.price && !live.similar, live);

      await page('car', carQ('deepal-s07'), `document.querySelector('.car-name, .state')`);
      const draft = await evaluate(`return { name: !!document.querySelector('.car-name'), state: (document.querySelector('.state') || {}).className || '' };`);
      check(L + 'car page: draft is not found', !draft.name && /notfound|empty/.test(draft.state), draft);

      await page('index', q, `document.querySelector('#stock-grid a') && document.querySelector('#hero .hs-pill, #hero [class*="slide"]')`);
      await sleep(800);
      const home = await evaluate(`
        function txt(sel) { var e = document.querySelector(sel); return e ? e.textContent : ''; }
        return { hero: txt('#hero'), news: txt('#new-grid'), preview: txt('#stock-grid'), showroom: txt('#showroom-tiles'), coming: txt('#coming-grid'),
          videos: txt('#video-row'), brands: txt('#brand-marquee'), all: document.querySelector('main').innerText };`);
      await shot('public-home-' + lang, '#hero');
      check(L + 'home: sold car not in the slider (featured)', !/Model Y/.test(home.hero) && /Seal/.test(home.hero), home.hero.slice(0, 200));
      check(L + 'home: sold car not in Just arrived', !/Model Y/.test(home.news) && /Seal/.test(home.news), home.news);
      check(L + 'home: sold cars not in the stock preview or showroom tiles', !/Model Y|C200/.test(home.preview + home.showroom) && /Seal/.test(home.preview), home.preview);
      check(L + 'home: no sold car anywhere on the page', !/Model Y|C200|SOLD CAR VIDEO/.test(home.all), home.all.match(/Model Y|C200|SOLD CAR VIDEO/));
      check(L + 'home: videos of available cars still shown', /SEAL VIDEO/.test(home.videos), home.videos);
      check(L + 'home: draft hidden', !/S07/.test(home.all));

      await page('contact', q, `document.querySelector('select option[value]:not([value=""])')`);
      const contact = await evaluate(`return Array.prototype.map.call(document.querySelectorAll('select option'), function (o) { return o.textContent; }).join(' | ');`);
      check(L + 'contact: sold cars and draft not offered in the car list', !/Model Y|C200|S07/.test(contact) && /Seal/.test(contact), contact);
    }
  },

  // A small fleet: home, stock and a car page with only 2 cars and with none. No broken images, no console errors.
  async fleet() {
    const IMGS = `
      window.scrollTo(0, document.body.scrollHeight); await new Promise(r => setTimeout(r, 600)); window.scrollTo(0, 0);
      var imgs = Array.prototype.slice.call(document.images);
      for (var i = 0; i < 60 && imgs.some(function (x) { return !x.complete && x.loading !== 'lazy'; }); i++) await new Promise(r => setTimeout(r, 100));
      var broken = imgs.filter(function (x) { return x.complete && x.naturalWidth === 0 && x.getAttribute('src'); }).map(function (x) { return x.getAttribute('src'); });
      var demo = imgs.filter(function (x) { return /assets\\/demo|wikimedia/i.test(x.currentSrc || x.src); }).length;`;
    for (const n of ['2', '0']) {
      for (const lang of ['en', 'ar']) {
        const L = '[' + n + ' cars, ' + lang + '] ';
        const q = '?cars=' + n + (lang === 'ar' ? '&lang=ar' : '');
        const errs = consoleErrors.length, exc = events.length;

        await page('stock', q, `document.querySelector('#stock-grid .car-card, #stock-grid .state:not(.state-loading)')`);
        const st = await evaluate(IMGS + `return { cards: document.querySelectorAll('#stock-grid .car-card').length, empty: !!document.querySelector('#stock-grid .state-empty, #stock-grid [class*="empty"]'),
          text: document.getElementById('stock-grid').innerText, broken: broken, demo: demo };`);
        if (n === '2') check(L + 'stock: one model card for the 2 trims or 2 cards, no empty state', st.cards >= 1 && st.cards <= 2 && !st.empty, st);
        else {
          check(L + 'stock: empty state, no cards', st.cards === 0 && st.empty && st.text.trim().length > 0, st);
          const zb = await evaluate(`var chips = Array.prototype.map.call(document.querySelectorAll('#f-brand [data-v]:not([data-v=""])'), function (b) { return b.getAttribute('data-v'); });
            document.querySelector('#f-brand [data-v="BYD"]').click(); await new Promise(r => setTimeout(r, 200));
            return { chips: chips, msg: (document.querySelector('#stock-grid .state-empty p') || {}).textContent || '' };`);
          check(L + 'stock: brand buttons still shown with 0 cars, and a brand shows its message', ['BYD', 'Deepal', 'Tesla', 'Zeekr'].every((b) => zb.chips.includes(b)) &&
            (lang === 'ar' ? /مفيش عربيات BYD متاحة دلوقتي/ : /No BYD cars available right now/).test(zb.msg), zb);
        }
        check(L + 'stock: no broken or demo images', !st.broken.length && !st.demo, st);

        await page('index', q, `document.querySelector('#hero img, #hero picture')`);
        await sleep(800);
        const home = await evaluate(IMGS + `return { hero: !!document.querySelector('#hero img'), preview: document.querySelectorAll('#stock-grid a').length,
          previewShown: !!document.querySelector('#stock-grid') && !document.querySelector('#stock-grid').closest('[hidden]'),
          html: document.documentElement.outerHTML, credits: !!document.querySelector('a[href*="credits.html"]'), broken: broken, demo: demo };`);
        check(L + 'home: hero photo shown, no broken or demo images', home.hero && !home.broken.length && !home.demo, home);
        if (n === '2') check(L + 'home: stock preview lists the cars', home.preview >= 1 && home.previewShown, home);
        else check(L + 'home: empty stock preview hidden', !home.previewShown || home.preview === 0, home);
        check(L + 'home: no credits page link and no photographer credit', !home.credits && !/McDermott|CC BY-SA|wikimedia|creativecommons/i.test(home.html), { credits: home.credits });

        await page('car', '?slug=mercedes-eqs' + q.replace('?', '&'), `document.querySelector('.car-name, .state:not(.state-loading)')`);
        const car = await evaluate(IMGS + `return { name: (document.querySelector('.car-name') || {}).textContent || '', notfound: !!document.querySelector('.state.notfound'), broken: broken, demo: demo };`);
        if (n === '2') check(L + 'car page: the car shows', /EQS/i.test(car.name) && !car.notfound, car);
        else check(L + 'car page: "not found" page for a car that is gone', !car.name && car.notfound, car);
        check(L + 'car page: no broken or demo images', !car.broken.length && !car.demo, car);

        check(L + 'no console errors or page exceptions', consoleErrors.length === errs && events.length === exc, consoleErrors.slice(errs).concat(events.slice(exc)));
      }
    }
  },

  // The one car card (tests/seed-public.js ?cars=card), on stock.html and the home page, EN and AR, wide and phone:
  // full data (Lynk & Co 900), some data (BYD Seal) and missing data (Nobrand X1). Nothing invented or mislabeled.
  async cards() {
    const READ = `
      function card(c) {
        var q = function (s) { return c.querySelector(s); }, tx = function (s) { var e = q(s); return e ? e.textContent.trim() : null; };
        var logo = q('.cc-logo'), img = logo && logo.querySelector('img'), media = q('.car-media'), head = q('.cc-head');
        var cmp = q('.cc-head [data-compare]'), lr = logo ? logo.getBoundingClientRect() : null, cr = cmp ? cmp.getBoundingClientRect() : null;
        var tr = q('.cc-type') ? q('.cc-type').getBoundingClientRect() : null, mr = media.getBoundingClientRect();
        return { title: tx('.car-title'), href: q('.car-title a').getAttribute('href'), year: tx('.car-year'), type: tx('.cc-type'),
          status: tx('.cc-status'), dot: !!q('.cc-status i'), statusTop: q('.cc-status') ? Math.round(q('.cc-status').getBoundingClientRect().top - mr.top) : null,
          review: !!q('.cc-review[data-review]'), photo: !!q('.car-photo img'), placeholder: !!q('.car-ph'),
          logo: !!img, logoFit: !!(logo && logo.classList.contains('is-fit')), logoCropped: !!(logo && logo.classList.contains('is-cropped')),
          logoW: lr ? Math.round(lr.width) : 0, logoH: lr ? Math.round(lr.height) : 0, brandText: tx('.cc-head .car-brand'),
          compare: !!cmp, logoMid: lr && cr ? Math.abs((lr.top + lr.height / 2) - (cr.top + cr.height / 2)) : null,
          compareEnd: cr ? (document.dir === 'rtl' ? cr.left - head.getBoundingClientRect().left : head.getBoundingClientRect().right - cr.right) : null,
          typeStart: tr ? (document.dir === 'rtl' ? mr.right - tr.right : tr.left - mr.left) : null,
          specs: Array.prototype.map.call(c.querySelectorAll('.cc-spec'), function (s) { return [s.querySelector('dt').textContent.trim(), s.querySelector('dd').textContent.replace(/\\s+/g, ' ').trim()]; }),
          specBox: !!q('.cc-specs'), price: tx('.cc-price .price'), radius: parseFloat(getComputedStyle(media).borderTopLeftRadius) };
      }
      function cards(sel) { var out = {}; document.querySelectorAll(sel + ' .car-card').forEach(function (c) { var r = card(c); out[r.title] = r; }); return out; }`;
    for (const [w, mobile] of [[1280, false], [390, true]]) {
      for (const lang of ['en', 'ar']) {
        const L = '[' + lang + (mobile ? ' 390' : '') + '] ', ar = lang === 'ar';
        const q = '?cars=card&brands=test' + (ar ? '&lang=ar' : '');
        // Every card logo sized (not just the first): the Lynk & Co logo's size probe can finish after BYD's.
        await page('stock', q, `document.querySelectorAll('#stock-grid .car-card').length === 3 && document.querySelector('.cc-logo.is-fit') &&
          !document.querySelector('#stock-grid .cc-logo:not(.is-fit)')`, w, mobile);
        await sleep(300);
        const st = await evaluate(READ + `return { c: cards('#stock-grid'), wide: document.documentElement.scrollWidth <= window.innerWidth, dir: document.dir };`);
        const lynk = st.c['900'] || {}, seal = st.c['Seal'] || {}, x1 = st.c['X1'] || {};
        const SPEC = ar ? ['القوة', 'من 0 لـ 100 كم/س', 'المسافة بالكهربا', 'المسافة الكلية'] : ['Power', '0–100 km/h', 'EV range', 'Total range'];
        check(L + 'card: model is "900", year below it, not a price', lynk.title === '900' && /2025|٢٠٢٥/.test(lynk.year || '') && !/900/.test(lynk.price || ''), lynk);
        check(L + 'card: type badge REEV top-left (start side)', lynk.type === 'REEV' && lynk.typeStart !== null && lynk.typeStart < 20, lynk);
        check(L + 'card: added 3 days ago: "Just arrived" with a dot', lynk.status === (ar ? 'لسه واصلة' : 'Just arrived') && lynk.dot, lynk.status);
        check(L + 'card: Review button when the car has a video', lynk.review && !seal.review && !x1.review, [lynk.review, seal.review, x1.review]);
        check(L + 'card: brand logo from the brand list, padding cropped, centred with Compare', lynk.logo && lynk.logoFit && lynk.logoCropped && lynk.logoH > 8 && lynk.logoW <= 121 &&
          lynk.compare && lynk.logoMid < 1.5 && lynk.compareEnd < 2, lynk);
        check(L + 'card: 2x2 spec box with the four filled specs, labels in order', lynk.specs.length === 4 && lynk.specs.map((s) => s[0]).join('|') === SPEC.join('|'), lynk.specs);
        if (!ar) check(L + 'card: spec values with units', lynk.specs.map((s) => s[1]).join('|') === '544 hp|4.6 s|260 km|1,300 km', lynk.specs);
        check(L + 'card: price shown when set', !!lynk.price && /3[,٬.]?200[,٬.]?000|٣/.test(lynk.price), lynk.price);
        check(L + 'card: rounded photo, link to the car page', lynk.radius >= 8 && /car\.html\?slug=lynk-co-900/.test(lynk.href), lynk);
        check(L + 'card: older car says "In stock", no dot', seal.status === (ar ? 'موجودة' : 'In stock') && !seal.dot, seal.status);
        check(L + 'card: only the filled specs (power, EV range), no price', seal.specs.length === 2 && seal.specs[0][0] === SPEC[0] && seal.specs[1][0] === SPEC[2] && !seal.price, seal);
        check(L + 'card: missing data: placeholder photo, brand name instead of a logo, no year/type/specs/price',
          x1.placeholder && !x1.photo && !x1.logo && x1.brandText === 'Nobrand' && x1.year === null && x1.type === null && !x1.specBox && !x1.price && x1.compare && /nobrand-x1/.test(x1.href), x1);
        check(L + 'card: no sideways scroll' + (ar ? ', right to left' : ''), st.wide && st.dir === (ar ? 'rtl' : 'ltr'), st);
        if (!mobile) await shot('cards-stock-' + lang, '#stock-grid');
        else await shot('cards-stock-' + lang + '-390', '#stock-grid');

        if (!mobile) {
          // Compare works from the card (selection bar), Review opens the car's video.
          const act = await evaluate(`
            var opened = []; window.open = function (u) { opened.push(u); return null; };
            var c = document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]'); c.click(); await new Promise(r => setTimeout(r, 150));
            var on = document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]').classList.contains('on'), bar = !document.getElementById('compare-bar').hidden;
            document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]').click(); await new Promise(r => setTimeout(r, 150));
            document.querySelector('#stock-grid .cc-review').click(); await new Promise(r => setTimeout(r, 150));
            var vd = document.querySelector('#video-dialog[open]'); var vsrc = vd ? (vd.querySelector('video, iframe') || {}).src || '' : ''; if (vd) vd.close(); if (vsrc) opened.push(vsrc);
            return { on: on, bar: bar, opened: opened };`);
          check(L + 'card: Compare selects the car (compare bar shows)', act.on && act.bar, act);
          check(L + 'card: Review plays the car\'s video', act.opened.length === 1 && /lynk-900/.test(act.opened[0]), act.opened);
        }

        await page('index', q, `document.querySelectorAll('#stock-grid .car-card').length === 3 && (document.getElementById('stock-grid').scrollIntoView({ block: 'center' }), true) && document.querySelector('#stock-grid .cc-logo.is-fit')`, w, mobile);
        await sleep(300);
        const home = await evaluate(READ + `
          var opened = []; window.open = function (u) { opened.push(u); return null; };
          var r = { c: cards('#stock-grid'), news: Object.keys(cards('#new-grid')), tiles: document.querySelectorAll('#stock-grid .car-tile, #new-grid .car-tile').length,
            wide: document.documentElement.scrollWidth <= window.innerWidth };
          var b = document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]'); b.click(); await new Promise(res => setTimeout(res, 150));
          r.cmpOn = document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]').classList.contains('on');
          r.toast = (document.getElementById('toast') || {}).textContent || '';
          r.kept = JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).filter(function (k) { return /compare/i.test(k); })[0]) || '[]');
          document.querySelector('#stock-grid [data-compare="c0000000-0000-4000-8000-000000000020"]').click(); await new Promise(res => setTimeout(res, 100));
          var rvb = document.querySelector('#stock-grid .cc-review'); r.hasReview = !!rvb; if (rvb) { rvb.click(); await new Promise(res => setTimeout(res, 150)); }
          var vd = document.querySelector('#video-dialog[open]'); var vsrc = vd ? (vd.querySelector('video, iframe') || {}).src || '' : ''; if (vd) vd.close(); if (vsrc) opened.push(vsrc);
          r.opened = opened;
          return r;`);
        const hl = home.c['900'] || {}, hx = home.c['X1'] || {};
        check(L + 'home: the same card (logo, type, Just arrived, specs, Review, Compare)', home.tiles === 0 && hl.logoFit && hl.type === 'REEV' && hl.dot && hl.specs.length === 4 && hl.review && hl.compare, hl);
        check(L + 'home: missing data card stays clean', hx.placeholder && !hx.logo && !hx.specBox && !hx.price && hx.brandText === 'Nobrand', hx);
        check(L + 'home: "Just arrived" lists the car added 3 days ago only', home.news.join() === '900', home.news);
        check(L + 'home: Compare works (kept for the stock page), Review plays', home.cmpOn && home.kept.length === 1 && home.toast.length > 0 && home.opened.length === 1, home);
        check(L + 'home: no sideways scroll', home.wide);
        await shot('cards-home-' + lang + (mobile ? '-390' : ''), '#stock-grid');
      }
    }
  },

  // Brand logos with an empty border (tests/serve.mjs, ?brands=test): sized by the drawing, border cropped, centred,
  // same visual area; a logo whose pixels cannot be read keeps today's sizing. The admin trims the border before saving.
  // About page: owner card before Our story, fixed texts (EN/AR), the About link on every page, showroom details only
  // when filled in, brand logos that open the stock filter for their brand (the only stock.html links in <main>), no
  // stock band and no WhatsApp button, and sections hidden when their data is missing. Desktop and 390 px.
  async about() {
    const OWNER = {
      en: { label: 'Meet the owner', name: 'Abanoub', alt: 'Abanoub, owner of SilverLake Auto',
        line: 'The owner of SilverLake Auto. He started it to bring electric cars to people here, and he still picks the cars himself.' },
      ar: { label: 'تعرّف على صاحب المعرض', name: 'أبانوب', alt: 'أبانوب، صاحب سيلفر ليك أوتو',
        line: 'صاحب سيلفر ليك أوتو. بدأها عشان يقرّب العربيات الكهربا من الناس هنا، ولسه بيختار العربيات بنفسه.' }
    };
    const TEXT = {
      en: { h1: 'About SilverLake Auto', story_h: 'Our story',
        story: 'SilverLake Auto is a showroom in Mokattam dedicated to electric and new-energy cars, with its own branch in China. We bring you the models worth driving, and we help you choose the right one.',
        why_h: 'Why choose us', why: ['Electric and plug-in hybrid specialists', 'Clear specs and honest details for every car', 'Come see it in the showroom, or ask us directly on WhatsApp'],
        visit_h: 'Visit the showroom', brands_h: 'Brands we sell', nav: ['Stock', 'Services', 'About', 'News', 'Contact'], directions: 'Get directions',
        address: 'Test street 1, Mokattam', hours: 'Sat-Thu 10:00-22:00' },
      ar: { h1: 'عن سيلفر ليك أوتو', story_h: 'حكايتنا',
        story: 'سيلفر ليك أوتو معرض في المقطم متخصص في العربيات الكهربا والطاقة الجديدة، وعندنا فرع تاني في الصين. بنجيبلك الموديلات اللي تستاهل، وبنساعدك تختار الأنسب ليك.',
        why_h: 'ليه سيلفر ليك', why: ['متخصصين في الكهربا والهايبرد', 'مواصفات واضحة وتفاصيل صريحة لكل عربية', 'تعالى شوفها في المعرض، أو اسألنا على واتساب مباشرة'],
        visit_h: 'زورنا في المعرض', brands_h: 'الماركات اللي بنوفرها', nav: ['العربيات', 'الخدمات', 'من نحن', 'الأخبار', 'كلّمنا'], directions: 'اعرف السكة',
        address: 'شارع التجربة 1، المقطم', hours: 'السبت-الخميس 10:00-22:00' }
    };
    const clearLang = async () => { try { await evaluate(`try { localStorage.clear(); } catch (e) {} return 1;`, 3000); } catch {} };
    const readyFull = `document.querySelectorAll('#about-brand-list .bm-logo img.is-sized').length >= 6 && !document.getElementById('about-details').hidden && document.querySelector('#about-photo img') &&
      (function (i) { return i && i.complete && i.naturalWidth > 0; })(document.getElementById('about-owner-img'))`;

    for (const lang of ['en', 'ar']) {
      for (const width of [1280, 390]) {
        const L = '[' + lang + ' ' + width + '] ', X = TEXT[lang];
        await clearLang();
        const ex0 = events.length, ce0 = consoleErrors.length;
        await page('about', '?branch=full&brands=test' + (lang === 'ar' ? '&lang=ar' : ''), readyFull, width, width < 600);
        const r = await evaluate(`
          var txt = function (s) { var e = document.querySelector(s); return e ? e.textContent.trim() : null; };
          var all = function (s) { return Array.prototype.map.call(document.querySelectorAll(s), function (e) { return e.textContent.trim(); }); };
          var nav = Array.prototype.map.call(document.querySelectorAll('#site-nav a:not(.menu-by)'), function (a) { return { href: a.getAttribute('href'), text: a.textContent.trim(), active: a.classList.contains('active') && a.getAttribute('aria-current') === 'page' }; });
          var brands = Array.prototype.map.call(document.querySelectorAll('#about-brand-list .about-brand'), function (b) {
            return { tag: b.tagName, key: b.getAttribute('data-brand'), href: b.getAttribute('href'), label: b.getAttribute('aria-label'), img: !!b.querySelector('img') }; });
          var main = document.getElementById('main');
          var owner = document.getElementById('about-owner'), story = document.getElementById('about-story');
          var oi = document.getElementById('about-owner-img'), oir = oi.getBoundingClientRect(), ocs = getComputedStyle(oi);
          var oc = document.querySelector('.about-owner'), ocr = oc.getBoundingClientRect(), otr = document.querySelector('.about-owner-text').getBoundingClientRect();
          var src = oi.currentSrc || oi.src;
          var ownerR = { label: txt('#about-owner .eyebrow'), name: txt('#about-owner-name'), line: txt('.about-owner-line'), alt: oi.alt,
            before: !!(owner && story && (owner.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING)),
            afterH1: document.querySelector('.page-hero').nextElementSibling === owner,
            loaded: oi.complete && oi.naturalWidth === 1320 && oi.naturalHeight === 722, src: src.split('/').pop(), w: oir.width, h: oir.height,
            ratio: oir.width / oir.height, fit: ocs.objectFit, pos: ocs.objectPosition, visible: ocs.visibility !== 'hidden' && ocs.display !== 'none' && +ocs.opacity > 0,
            radius: getComputedStyle(oc).borderTopLeftRadius, cardH: ocr.height, photoLeft: oir.left < otr.left, stacked: otr.top >= oir.bottom - 1,
            textMid: Math.abs((otr.top + otr.height / 2) - (oir.top + oir.height / 2)) };
          var noSell = { band: !!document.querySelector('#about-cta-band, .about-cta, #about-cta-actions'), wa: main.querySelectorAll('a[href*="wa.me"], .btn-wa').length,
            stock: Array.prototype.filter.call(main.querySelectorAll('a[href^="stock.html"], a[href*="/stock.html"]'), function (a) { return !a.closest('#about-brand-list'); }).length,
            banner: !!document.querySelector('#cta-banner:not([hidden])'), lastSection: Array.prototype.slice.call(main.children).pop().id,
            footerNext: main.nextElementSibling && main.nextElementSibling.id };
          var logos = Array.prototype.map.call(document.querySelectorAll('#about-brand-list .bm-logo'), function (w) {
            var r = w.getBoundingClientRect(), tile = w.closest('.about-brand').getBoundingClientRect();
            return { w: r.width, h: r.height, dx: Math.abs((r.left + r.width / 2) - (tile.left + tile.width / 2)), dy: Math.abs((r.top + r.height / 2) - (tile.top + tile.height / 2)) }; });
          var dirs = document.querySelector('#about-info .showroom-actions a');
          return { dir: document.documentElement.dir, title: document.title, h1: txt('h1'), story_h: txt('#about-story-h'), story: txt('#about-story p'), why_h: txt('#about-why-h'),
            why: all('.about-why h3'), visit_h: txt('#about-visit-h'), brands_h: txt('#about-brands-h'), nav: nav, owner: ownerR, noSell: noSell,
            footerAbout: Array.prototype.some.call(document.querySelectorAll('#site-footer .footer-links a'), function (a) { return a.getAttribute('href') === 'about.html'; }),
            info: txt('#about-info'), labels: all('#about-info .label'), dirs: dirs ? { text: dirs.textContent.trim(), href: dirs.getAttribute('href') } : null,
            photo: !!document.querySelector('#about-photo img'),
            brandsShown: !document.getElementById('about-brands').hidden, brands: brands, logos: logos,
            wide: document.documentElement.scrollWidth <= window.innerWidth };`);
        await shot('about-' + lang + '-' + width, '#main');
        check(L + 'about: no page errors', events.length === ex0 && consoleErrors.length === ce0, { ex: events.slice(ex0), ce: consoleErrors.slice(ce0) });
        check(L + 'about: page direction and title', r.dir === (lang === 'ar' ? 'rtl' : 'ltr') && r.title.indexOf(X.nav[2]) === 0, { dir: r.dir, title: r.title });
        check(L + 'about: exact hero, story and section texts', r.h1 === X.h1 && r.story_h === X.story_h && r.story === X.story && r.why_h === X.why_h &&
          r.visit_h === X.visit_h && r.brands_h === X.brands_h, r);
        const O = OWNER[lang], o = r.owner;
        check(L + 'about: owner card right after the title, before Our story', o.afterH1 && o.before, o);
        check(L + 'about: owner card exact texts and photo alt', o.label === O.label && o.name === O.name && o.line === O.line && o.alt === O.alt, o);
        check(L + 'about: owner photo loaded (1320x722) and visible', o.loaded && o.visible && o.w > 100 && o.h > 40 && /^owner-abanoub\.(webp|jpg)$/.test(o.src), o);
        check(L + 'about: owner photo 21/9, cover, face kept in view (52% 25%)', Math.abs(o.ratio - 21 / 9) < 0.03 && o.fit === 'cover' && o.pos === '52% 25%', o);
        check(L + 'about: owner card rounded 20px and small', o.radius === '20px' && o.cardH < (width < 600 ? 520 : 460), { radius: o.radius, h: o.cardH });
        if (width < 600) check(L + 'about: owner photo on top, text under it (phone)', o.stacked && o.w > 330, o);
        else check(L + 'about: owner photo ' + (lang === 'ar' ? 'right' : 'left') + ', text beside it, vertically centred', o.photoLeft === (lang === 'en') && !o.stacked && o.textMid < 2 && o.w > o.cardH, o);
        check(L + 'about: no stock band, no WhatsApp button, no stock.html link in <main> besides the brand logos, no site-wide band', !r.noSell.band && r.noSell.wa === 0 &&
          r.noSell.stock === 0 && !r.noSell.banner, r.noSell);
        check(L + 'about: page ends with Brands we sell, then the footer', r.noSell.lastSection === 'about-brands' && r.noSell.footerNext === 'site-footer', r.noSell);
        check(L + 'about: the three "why us" cards, exact texts', JSON.stringify(r.why) === JSON.stringify(X.why), r.why);
        check(L + 'about: top menu Stock, Services, About, News, Contact; About active', JSON.stringify(r.nav.map((n) => n.href)) === JSON.stringify(['stock.html', 'services.html', 'about.html', 'news.html', 'contact.html']) &&
          JSON.stringify(r.nav.map((n) => n.text)) === JSON.stringify(X.nav) && r.nav.filter((n) => n.active).map((n) => n.href).join() === 'about.html', r.nav);
        check(L + 'about: About link in the footer', r.footerAbout);
        check(L + 'about: address, hours and Get directions from the showroom row', r.info.indexOf(X.address) >= 0 && r.info.indexOf(X.hours) >= 0 &&
          r.labels.length === 2 && r.dirs && r.dirs.text === X.directions && r.dirs.href === 'https://maps.google.com/?q=test', { info: r.info, labels: r.labels, dirs: r.dirs });
        check(L + 'about: showroom photo shown', r.photo);
        // The 6 brands of the list (with logos) plus Mercedes, the brand of an unsold car that is not in the list (shown by name).
        const aria = (n) => lang === 'ar' ? 'شوف عربيات ' + n : 'See ' + n + ' cars';
        check(L + 'about: 7 brands (6 logos + Mercedes by name), each a link to stock.html?brand=key with aria-label "' + aria('{brand}') + '"', r.brandsShown && r.brands.length === 7 &&
          r.brands.every((b) => b.tag === 'A' && b.href === 'stock.html?brand=' + b.key && /^[a-z0-9-]+$/.test(b.key)) &&
          r.brands.some((b) => b.label === aria('Mercedes') && b.key === 'mercedes' && !b.img) &&
          r.brands.some((b) => b.label === aria('Lynk & Co') && b.key === 'lynk-co' && b.img) && r.brands.some((b) => b.label === aria('BYD') && b.key === 'byd'), r.brands);
        // Keyboard: focus the first logo, press Tab (a real key press), the second logo gets a visible focus ring.
        await evaluate(`document.querySelector('#about-brand-list a').focus(); return 1;`);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await sleep(100);
        const focus = await evaluate(`var a = document.activeElement, s = getComputedStyle(a), all = document.querySelectorAll('#about-brand-list a');
          var r = { second: a === all[1], fv: a.matches(':focus-visible'), outline: s.outlineStyle + ' ' + s.outlineWidth }; a.blur(); return r;`);
        check(L + 'about: brand logos reachable with Tab, keyboard focus visible', focus.second && focus.fv && focus.outline === 'solid 3px', focus);
        check(L + 'about: logos sized and centred in their tiles', r.logos.length === 6 && r.logos.every((x) => x.w > 10 && x.h > 10 && x.dx < 1.5 && x.dy < 1.5), r.logos);
        check(L + 'about: nothing wider than the screen', r.wide);

        // Clicking a logo opens stock.html with that brand's filter on (BYD and Lynk & Co, the latter with "&" in its name).
        for (const [key, name] of [['byd', 'BYD'], ['lynk-co', 'Lynk & Co']]) {
          const ex1 = events.length, ce1 = consoleErrors.length;
          await page('about', '?branch=full&brands=test' + (lang === 'ar' ? '&lang=ar' : ''), `document.querySelector('#about-brand-list a[data-brand="${key}"]')`, width, width < 600);
          // A visitor who chose Arabic has it saved (?lang=ar alone is a one-off override that does not carry to the next page).
          // The test pages have <base href="/">, so the link would open the real /stock.html (live database): the click is
          // kept on the test site, with the link's own query plus brands=test (the same brand list as the About page).
          await evaluate(`try { localStorage.setItem('sl_lang', '${lang}'); } catch (e) {}
            var a = document.querySelector('#about-brand-list a[data-brand="${key}"]');
            a.addEventListener('click', function (e) { e.preventDefault(); location.href = '/tests/site/' + a.getAttribute('href') + '&brands=test'; });
            a.click(); return 1;`);
          let s = null;
          for (let i = 0; i < 80 && !(s && s.ready); i++) {
            await sleep(100);
            try { s = await evaluate(`return { path: location.pathname.split('/').pop(), search: location.search, dir: document.documentElement.dir, ready: !!document.querySelector('#f-brand [data-v="${name}"]'),
              on: Array.prototype.map.call(document.querySelectorAll('#f-brand .fchip.on[aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); }) };`, 2000); } catch {}
          }
          await sleep(300);
          try { s = await evaluate(`return { path: location.pathname.split('/').pop(), search: location.search, dir: document.documentElement.dir, wide: document.documentElement.scrollWidth <= window.innerWidth,
            full: location.pathname, chips: Array.prototype.map.call(document.querySelectorAll('#f-brand [data-v]'), function (b) { return b.getAttribute('data-v'); }).join(','),
            on: Array.prototype.map.call(document.querySelectorAll('#f-brand .fchip.on[aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); }) };`); } catch {}
          check(L + 'about: the ' + name + ' logo opens stock.html with ' + name + ' chosen', s && s.path === 'stock.html' && s.full === '/tests/site/stock.html' && new URLSearchParams(s.search).get('brand') === key &&
            JSON.stringify(s.on) === JSON.stringify([name]) && s.dir === (lang === 'ar' ? 'rtl' : 'ltr') && s.wide && events.length === ex1 && consoleErrors.length === ce1,
            { s, ex: events.slice(ex1), ce: consoleErrors.slice(ce1) });
        }
      }
    }

    await clearLang();

    // A brand with no cars right now (Hongqi, only in the brand list): the link still chooses it when the cars load
    // before the brand list (&slowbrands: the list comes 1 s late); "Loading" meanwhile, then "no Hongqi cars".
    for (const slow of ['', '&slowbrands']) {
      await page('stock', '?brands=test&brand=hongqi' + slow, `document.querySelector('#f-brand [data-v="Hongqi"]')`);
      const hq = await evaluate(`return { on: Array.prototype.map.call(document.querySelectorAll('#f-brand .fchip.on[aria-pressed="true"]'), function (b) { return b.getAttribute('data-v'); }),
        msg: (document.querySelector('#stock-grid .state, .state') || {}).textContent || '', search: location.search };`);
      check('about: a logo link to a brand with no cars (Hongqi) keeps it chosen' + (slow ? ' (brand list after the cars)' : ''), JSON.stringify(hq.on) === JSON.stringify(['Hongqi']) && /Hongqi/.test(hq.msg) && /brand=hongqi/.test(hq.search), hq);
    }

    // The About link on every page: top menu in the order Stock, Services, About, News, Contact, and the footer; active only on About.
    for (const [file, q] of [['index', ''], ['stock', ''], ['services', ''], ['contact', ''], ['car', '?slug=byd-seal'], ['about', '']]) {
      await page(file, q, `document.querySelectorAll('#site-nav a:not(.menu-by)').length >= 4 && document.querySelector('#site-footer .footer-links')`);
      const n = await evaluate(`return { nav: Array.prototype.map.call(document.querySelectorAll('#site-nav a:not(.menu-by)'), function (a) { return a.getAttribute('href'); }),
        active: Array.prototype.filter.call(document.querySelectorAll('#site-nav a.active'), function () { return true; }).map(function (a) { return a.getAttribute('href'); }),
        footer: Array.prototype.map.call(document.querySelectorAll('#site-footer .footer-links a'), function (a) { return a.getAttribute('href'); }),
        banner: !!document.querySelector('#cta-banner:not([hidden])') };`);
      check('about: ' + file + ' has About in the top menu (Stock, Services, About, News, Contact) and the footer', JSON.stringify(n.nav) === JSON.stringify(['stock.html', 'services.html', 'about.html', 'news.html', 'contact.html']) &&
        n.footer.indexOf('about.html') >= 0 && (file === 'about' ? n.active.join() === 'about.html' : n.active.indexOf('about.html') < 0), n);
      // The About page has no selling: no site-wide WhatsApp/Call band.
      check('about: ' + file + (file === 'about' ? ' has no site-wide WhatsApp/Call band' : ' keeps the site-wide WhatsApp/Call band'), n.banner === (file !== 'about'), n.banner);
    }

    // Mobile menu at 390 px: About is in the opened menu and visible.
    await page('services', '', `document.getElementById('menu-btn')`, 390, true);
    const mob = await evaluate(`document.getElementById('menu-btn').click(); await new Promise(function (r) { setTimeout(r, 300); });
      var a = document.querySelector('#site-nav a[href="about.html"]'); var r = a && a.getBoundingClientRect();
      return { open: document.getElementById('site-nav').classList.contains('open'), shown: !!r && r.width > 0 && r.height > 0 && getComputedStyle(a).visibility !== 'hidden' };`);
    check('about: About in the opened mobile menu (390 px)', mob.open && mob.shown, mob);

    // No showroom row and no numbers: no details box, no empty labels, no WhatsApp buttons; the rest still works.
    for (const width of [1280, 390]) {
      const ex0 = events.length, ce0 = consoleErrors.length;
      await page('about', '?branch=none&wa=none', `document.querySelector('#about-photo img')`, width, width < 600);
      await sleep(400);
      const e = await evaluate(`return { details: document.getElementById('about-details').hidden, info: document.getElementById('about-info').innerHTML,
        labels: document.querySelectorAll('main .label').length, wa: document.querySelectorAll('main a[href*="wa.me"]').length,
        photo: !!document.querySelector('#about-photo img'), wide: document.documentElement.scrollWidth <= window.innerWidth };`);
      if (width === 390) await shot('about-empty-390', '#about-visit');
      check('[' + width + '] about: missing branch data hides the details box and its labels', e.details && e.info === '' && e.labels === 0, e);
      check('[' + width + '] about: no WhatsApp button', e.wa === 0, e);
      check('[' + width + '] about: photo still shown, no errors, nothing too wide', e.photo && e.wide && events.length === ex0 && consoleErrors.length === ce0, { e, ex: events.slice(ex0), ce: consoleErrors.slice(ce0) });
    }

    // A showroom row with only a name (no address, hours or map): still no details box.
    await page('about', '', `document.querySelector('#about-photo img')`);
    await sleep(400);
    const partial = await evaluate(`return { details: document.getElementById('about-details').hidden, labels: document.querySelectorAll('main .label').length };`);
    check('about: showroom row without address, hours or map shows no details box', partial.details && partial.labels === 0, partial);

    // Empty brand list and no cars: the brands section is hidden.
    await page('about', '?brands=none&cars=0', `document.querySelector('#about-photo img')`);
    await sleep(800);
    const nb = await evaluate(`return { hidden: document.getElementById('about-brands').hidden, items: document.querySelectorAll('#about-brand-list li').length,
      shown: document.getElementById('about-brands').getBoundingClientRect().height };`);
    check('about: empty brand list hides the brands section', nb.hidden && nb.shown === 0, nb);
  },

  // News (news.html, js/news.js, home strip) on tests/fixtures/news.json (served by tests/serve.mjs; no network), plus
  // the fetcher's unit tests (tests/news-test.mjs). Fixture: 30 items; BYD 9, Zeekr 6, Lynk & Co 6, Tesla 3,
  // Volvo 3 (not in our brand list: no filter button, no badge); the rest without a brand. Items 3 and 8 have no
  // picture; item 5 has no article (full: false); article files (tests/fixtures/news/) exist for 1, 2, 4 and 9 only.
  async news() {
    const unit = await new Promise((resolve) => {
      const p = spawn(process.execPath, [join(HERE, 'news-test.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      p.stdout.on('data', (d) => { text += d; });
      p.stderr.on('data', (d) => { text += d; });
      p.on('close', (code) => resolve({ code, text }));
    });
    for (const line of unit.text.split(/\r?\n/)) {
      const m = line.match(/^(PASS|FAIL) (.*?)(  (.*))?$/);
      if (m) check(m[2], m[1] === 'PASS', m[4]);
    }
    check('news unit: test file finished', unit.code === 0, unit.code ? unit.text.slice(-400) : undefined);

    const FIX = JSON.parse(await (await fetch('http://127.0.0.1:8765/tests/fixtures/news.json')).text()).items;
    const T = {
      en: { h1: 'Car news', sub: 'Latest news from CarNewsChina, updated automatically.', all: 'All', more: 'Show more', date1: '16 Dec 2026',
        empty: 'No news right now. Check back soon.', gone: 'This news item is no longer available.', by: 'By Test Writer',
        source: 'Source: CarNewsChina', moreH: 'More news', back: 'Back to news', allNews: 'All news', nav: 'News' },
      ar: { h1: 'أخبار العربيات', sub: 'آخر الأخبار من CarNewsChina، بتتحدّث أوتوماتيك.', all: 'الكل', more: 'عرض المزيد', date1: '16 ديسمبر 2026',
        empty: 'مفيش أخبار دلوقتي. ارجع تاني قريب.', gone: 'الخبر ده مبقاش متاح.', by: 'بقلم Test Writer',
        source: 'المصدر: CarNewsChina', moreH: 'أخبار تانية', back: 'رجوع للأخبار', allNews: 'كل الأخبار', nav: 'الأخبار' }
    };
    const clearLang = async () => { try { await evaluate(`try { localStorage.clear(); } catch (e) {} return 1;`, 3000); } catch {} };
    const LIST = `
      var txt = function (s) { var e = document.querySelector(s); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; };
      var lines = function (el) { if (!el) return 0; var lh = parseFloat(getComputedStyle(el).lineHeight); return Math.round(el.clientHeight / lh); };
      var cards = Array.prototype.map.call(document.querySelectorAll('#news-grid .news-card'), function (a) {
        var h = a.querySelector('.nc-title'), p = a.querySelector('.nc-sum'), img = a.querySelector('.nc-badge img'), pic = a.querySelector('.nc-media img.nc-img');
        var m = a.querySelector('.nc-media'), mr = m.getBoundingClientRect(), ph = a.querySelector('.nc-ph'), bodyTop = a.querySelector('.nc-body').getBoundingClientRect().top;
        return { id: a.getAttribute('data-id'), href: a.getAttribute('href'), title: h.textContent, hdir: h.getAttribute('dir'), hlang: h.getAttribute('lang'),
          pdir: p && p.getAttribute('dir'), plang: p && p.getAttribute('lang'), date: txt.call(null, '[data-id="' + a.getAttribute('data-id') + '"] time'),
          logo: img ? img.getAttribute('alt') : '', badge: !!a.querySelector('.nc-badge'), tl: lines(h), sl: lines(p),
          pic: pic ? { src: pic.getAttribute('src'), lazy: pic.getAttribute('loading') === 'lazy', fit: getComputedStyle(pic).objectFit, loaded: pic.complete && pic.naturalWidth > 0 } : null,
          ratio: mr.width / mr.height, radius: getComputedStyle(m).borderTopLeftRadius, mediaFirst: mr.bottom <= bodyTop + 0.5,
          placeholder: !!ph && !ph.hidden && ph.getBoundingClientRect().height > 0 }; });
      return { h1: txt('#news-hero h1'), sub: txt('#news-hero p'), heroShown: !document.getElementById('news-hero').hidden, listShown: !document.getElementById('news-list-view').hidden,
        detailShown: !document.getElementById('news-detail').hidden, dir: document.documentElement.dir, title: document.title, search: location.search,
        chips: Array.prototype.map.call(document.querySelectorAll('#news-brands .fchip'), function (b) { var i = b.querySelector('img'); return { key: b.getAttribute('data-brand'), on: b.classList.contains('on') && b.getAttribute('aria-pressed') === 'true', text: b.textContent.trim(), img: i ? i.getAttribute('alt') : '' }; }),
        filters: !document.getElementById('news-filters').hidden, cards: cards, more: !document.getElementById('news-more').hidden ? txt('#news-more') : null,
        notice: !document.getElementById('news-notice').hidden ? txt('#news-notice') : null, state: txt('#news-grid .state'),
        wide: document.documentElement.scrollWidth <= window.innerWidth };`;
    const DETAIL = `
      var txt = function (s) { var e = document.querySelector(s); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; };
      var h = document.querySelector('#news-detail h1'), s = document.querySelector('#news-detail .news-body'), hero = document.querySelector('#news-detail .news-hero-img img');
      var tbl = document.querySelector('#news-detail .news-table'), src = document.querySelector('#news-detail .news-source');
      var og = document.querySelector('meta[property="og:image"]');
      return { shown: !document.getElementById('news-detail').hidden, listShown: !document.getElementById('news-list-view').hidden, heroShown: !document.getElementById('news-hero').hidden,
        title: h && h.textContent, hdir: h && h.getAttribute('dir'), hlang: h && h.getAttribute('lang'),
        body: s && s.innerHTML, bodyText: s && s.textContent.replace(/\\s+/g, ' ').trim(), bodyClass: s && s.className, sdir: s && s.getAttribute('dir'), slang: s && s.getAttribute('lang'),
        bodyFont: s && getComputedStyle(s).fontSize, bodyW: s && s.getBoundingClientRect().width,
        paras: s ? s.querySelectorAll('p').length : 0, imgs: s ? Array.prototype.map.call(s.querySelectorAll('img'), function (i) { return { src: i.getAttribute('src'), lazy: i.getAttribute('loading') === 'lazy',
          w: Math.round(i.getBoundingClientRect().width), r: getComputedStyle(i).borderTopLeftRadius }; }) : [],
        caption: s && s.querySelector('figcaption') ? { text: s.querySelector('figcaption').textContent, color: getComputedStyle(s.querySelector('figcaption')).color } : null,
        links: s ? Array.prototype.map.call(s.querySelectorAll('a'), function (a) { return a.getAttribute('href'); }) : [],
        table: tbl ? { scrolls: tbl.scrollWidth > tbl.clientWidth, overflowX: getComputedStyle(tbl).overflowX } : null,
        hero: hero ? { src: hero.getAttribute('src'), ratio: hero.parentNode.getBoundingClientRect().width / hero.parentNode.getBoundingClientRect().height,
          fit: getComputedStyle(hero).objectFit, radius: getComputedStyle(hero.parentNode).borderTopLeftRadius } : null,
        og: og && og.getAttribute('content'), evil: window.__evil === 1,
        readBtn: !!document.querySelector('.news-read') || /Read the full article|اقرا الخبر كامل/.test(document.body.textContent),
        outside: Array.prototype.map.call(document.querySelectorAll('[href*="carnewschina"], [action*="carnewschina"], [formaction*="carnewschina"]'), function (e) { return e.outerHTML.slice(0, 120); }),
        date: txt('#news-detail .news-date'), author: (function (a) { return a && !a.hidden ? a.textContent.trim() : null; })(document.querySelector('#news-detail .news-author')),
        source: src && src.textContent.trim(), sourceLink: !!(src && src.querySelector('a')), sourceColor: src && getComputedStyle(src).color,
        moreH: txt('#news-related-h'), back: txt('#news-detail .news-back'),
        chips: Array.prototype.map.call(document.querySelectorAll('#news-detail .news-chip'), function (a) { return { text: a.textContent.trim(), href: a.getAttribute('href') }; }),
        related: Array.prototype.map.call(document.querySelectorAll('#news-detail .news-related .news-card'), function (a) { return a.getAttribute('data-id'); }),
        docTitle: document.title, meta: document.querySelector('meta[name="description"]').getAttribute('content'), search: location.search,
        marker: window.__newsMarker === 1, wide: document.documentElement.scrollWidth <= window.innerWidth };`;
    const click = (sel) => evaluate(`var e = document.querySelector(${JSON.stringify(sel)}); if (!e) return 0; e.click(); await new Promise(function (r) { setTimeout(r, 350); }); return 1;`);
    const byBrand = (k) => FIX.filter((i) => i.brands.indexOf(k) >= 0).map((i) => i.id);
    const ready = `document.querySelectorAll('#news-grid .news-card').length > 0 && document.querySelectorAll('#news-brands .fchip').length > 1 &&
      Array.prototype.every.call(document.querySelectorAll('#news-grid .nc-badge img'), function (i) { return i.complete; })`;
    // The item view with its article loaded (or its summary shown).
    const detailReady = `!document.getElementById('news-detail').hidden && document.querySelector('#news-body') && !document.querySelector('#news-body.is-loading')`;
    const waitDetail = () => evaluate(`for (var i = 0; i < 60; i++) { if (${detailReady}) break; await new Promise(function (r) { setTimeout(r, 100); }); } return 1;`);

    for (const lang of ['en', 'ar']) {
      for (const width of [1280, 390]) {
        const L = '[' + lang + ' ' + width + '] news: ', X = T[lang], ar = lang === 'ar' ? '&lang=ar' : '', mob = width < 600;
        await clearLang();
        const ex0 = events.length, ce0 = consoleErrors.length;
        await page('news', '?brands=test' + ar, ready, width, mob);
        let r = await evaluate(LIST);
        await shot('news-list-' + lang + '-' + width, '#main');
        check(L + 'title, intro line, page title and direction', r.h1 === X.h1 && r.sub === X.sub && r.title.indexOf(X.h1) === 0 && r.dir === (lang === 'ar' ? 'rtl' : 'ltr'), r);
        check(L + 'brand filter: All + only brands with news, A to Z, with our logos (BYD, Lynk & Co, Tesla, Zeekr); All on',
          JSON.stringify(r.chips.map((c) => c.key)) === JSON.stringify(['', 'byd', 'lynk-co', 'tesla', 'zeekr']) && r.chips[0].text === X.all && r.chips[0].on &&
          r.chips.slice(1).every((c) => !c.on && c.img) && r.chips[1].img === 'BYD' && r.chips[2].img === 'Lynk & Co', r.chips);
        check(L + '24 cards, newest first, then "' + X.more + '"', r.cards.length === 24 && r.cards.map((c) => c.id).join() === FIX.slice(0, 24).map((i) => i.id).join() && r.more === X.more, { n: r.cards.length, more: r.more });
        const c0 = r.cards[0];
        check(L + 'card: link to news.html?id=, title, date "' + X.date1 + '", BYD logo badge', c0.href === 'news.html?id=' + FIX[0].id && c0.title === FIX[0].title && c0.date === X.date1 && c0.logo === 'BYD' && c0.badge, c0);
        check(L + 'card: English title and summary marked dir="ltr" lang="en"', r.cards.every((c) => c.hdir === 'ltr' && c.hlang === 'en' && c.pdir === 'ltr' && c.plang === 'en'), c0);
        check(L + 'card: article picture on top, 16/9, cover, rounded, lazy loading', r.cards.filter((c) => c.pic).length === 22 &&
          r.cards.filter((c) => c.pic).every((c) => c.pic.lazy && c.pic.fit === 'cover' && c.pic.src === 'http://127.0.0.1:8765' + FIX.find((i) => i.id === c.id).image) &&
          r.cards.every((c) => Math.abs(c.ratio - 16 / 9) < 0.02 && c.radius === '12px' && c.mediaFirst), r.cards.map((c) => [c.id, c.pic, c.ratio.toFixed(3), c.radius, c.mediaFirst]));
        check(L + 'card: no picture -> neutral placeholder (items 3 and 8)', r.cards.filter((c) => c.placeholder).map((c) => c.id).join() === 'a000000003,a000000008' &&
          r.cards.filter((c) => c.placeholder).every((c) => !c.pic), r.cards.filter((c) => c.placeholder).map((c) => c.id));
        check(L + 'card: logo badge only for our brands (none for Volvo or no brand)', r.cards.filter((c) => c.badge).map((c) => c.id).join() ===
          FIX.slice(0, 24).filter((i) => i.brands.some((k) => ['byd', 'lynk-co', 'tesla', 'zeekr'].indexOf(k) >= 0)).map((i) => i.id).join(), r.cards.filter((c) => c.badge).map((c) => c.id));
        check(L + 'card: title at most 3 lines, summary at most 2 (the long one is cut)', r.cards.every((c) => c.tl >= 1 && c.tl <= 3 && c.sl >= 1 && c.sl <= 2), r.cards.map((c) => c.tl + '/' + c.sl).join(' '));
        check(L + 'nothing wider than the screen (list)', r.wide);

        await click('#news-more');
        r = await evaluate(LIST + '');
        const focusIdx = await evaluate(`return Array.prototype.indexOf.call(document.querySelectorAll('#news-grid .news-card'), document.activeElement);`);
        check(L + '"' + X.more + '" shows the last 6 (30), the button goes away, focus on the first new card', r.cards.length === 30 && r.more === null && focusIdx === 24, { n: r.cards.length, more: r.more, focusIdx });

        await click('#news-brands .fchip[data-brand="byd"]');
        r = await evaluate(LIST);
        check(L + 'filter BYD: only BYD news (9), ?brand=byd, BYD on', r.cards.map((c) => c.id).join() === byBrand('byd').join() && r.search === '?brand=byd' &&
          r.chips.filter((c) => c.on).map((c) => c.key).join() === 'byd' && r.more === null && r.wide, { ids: r.cards.map((c) => c.id), search: r.search });
        await click('#news-brands .fchip[data-brand=""]');
        r = await evaluate(LIST);
        check(L + 'All again: 24 cards, no ?brand', r.cards.length === 24 && r.search === '' && r.chips[0].on, { n: r.cards.length, search: r.search });
        check(L + 'no page errors (list)', events.length === ex0 && consoleErrors.length === ce0, { ex: events.slice(ex0), ce: consoleErrors.slice(ce0) });

        // ?brand=lynk-co from a link; a card opens the item without reloading; Back returns to the Lynk & Co list.
        const ex1 = events.length, ce1 = consoleErrors.length;
        await page('news', '?brands=test&brand=lynk-co' + ar, ready, width, mob);
        r = await evaluate(LIST);
        check(L + '?brand=lynk-co: Lynk & Co chosen, its 6 news', r.cards.map((c) => c.id).join() === byBrand('lynk-co').join() && r.chips.filter((c) => c.on).map((c) => c.key).join() === 'lynk-co', { ids: r.cards.map((c) => c.id), chips: r.chips });
        const it = FIX.find((i) => i.id === 'a000000002');
        await evaluate(`window.__newsMarker = 1; window.scrollTo(0, 300); return 1;`);
        await click('#news-grid .news-card[data-id="a000000002"]');
        await waitDetail();
        await sleep(300);
        let d = await evaluate(DETAIL);
        await shot('news-detail-' + lang + '-' + width, '#main');
        check(L + 'card -> item on the same page (no reload), ?id=a000000002, list hidden', d.shown && !d.listShown && !d.heroShown && d.marker && d.search === '?id=a000000002', d);
        check(L + 'item: title, date and author; title and article English (dir="ltr" lang="en")', d.title === it.title && d.date.indexOf(X.date1) === 0 && d.author === X.by &&
          d.hdir === 'ltr' && d.hlang === 'en' && d.sdir === 'ltr' && d.slang === 'en', { title: d.title, date: d.date, author: d.author, sdir: d.sdir });
        check(L + 'item: the FULL article on our page (first to last paragraph, heading, list, quote)', /is-full/.test(d.bodyClass) && /^FIRST PARAGRAPH of the full test article/.test(d.bodyText) &&
          /LAST PARAGRAPH with bold and italic words/.test(d.bodyText) && /<h2>Prices and trims<\/h2>/.test(d.body) && /<blockquote>/.test(d.body) && /<li>Shared showrooms<\/li>/.test(d.body) && d.paras >= 5, d.bodyText && d.bodyText.slice(0, 200));
        check(L + 'item: main picture 16/9, cover, rounded', d.hero && d.hero.src === 'http://127.0.0.1:8765' + it.image && Math.abs(d.hero.ratio - 16 / 9) < 0.02 && d.hero.fit === 'cover' && d.hero.radius === '20px', d.hero);
        check(L + 'item: article pictures full width, rounded, lazy; caption muted', d.imgs.length === 2 && d.imgs.every((i) => i.lazy && i.r === '12px' && i.w > 100) &&
          d.caption && /^GALLERY CAPTION/.test(d.caption.text) && d.caption.color === 'rgb(163, 163, 170)', { imgs: d.imgs, caption: d.caption });
        check(L + 'item: readable 18px text, at most 760 px wide', d.bodyFont === '18px' && d.bodyW <= 760.5, { font: d.bodyFont, w: d.bodyW });
        check(L + 'item: wide table scrolls sideways in its own box', d.table && d.table.overflowX === 'auto' && (width > 600 || d.table.scrolls), d.table);
        check(L + 'item: hostile bits dropped (script, on* attributes, iframe, data: picture, outside and javascript: links)', !d.evil && !/<script|<iframe|onerror|onclick|style=|class="x"|data:image|javascript:/i.test(d.body) &&
          /OUTSIDE LINK TEXT/.test(d.bodyText), d.body);
        check(L + 'item: the only link in the article goes to our own news.html?id=', JSON.stringify(d.links) === '["news.html?id=a000000004"]', d.links);
        check(L + 'item: no "Read the full article" button, no element linking to carnewschina.com', !d.readBtn && d.outside.length === 0, { read: d.readBtn, outside: d.outside });
        check(L + 'item: source line "' + X.source + '" in plain muted text, no link', d.source === X.source && !d.sourceLink && d.sourceColor === 'rgb(163, 163, 170)', { s: d.source, link: d.sourceLink, c: d.sourceColor });
        check(L + 'item: brand chips (Lynk & Co, Zeekr) to the filtered list', JSON.stringify(d.chips) === JSON.stringify([{ text: 'Lynk & Co', href: 'news.html?brand=lynk-co' }, { text: 'Zeekr', href: 'news.html?brand=zeekr' }]), d.chips);
        const same = FIX.filter((i) => i.id !== it.id && i.brands.some((k) => it.brands.indexOf(k) >= 0)).slice(0, 3).map((i) => i.id);
        check(L + 'item: "' + X.moreH + '" with 3 more, same brand first', d.moreH === X.moreH && d.related.join() === same.join(), { h: d.moreH, related: d.related, same });
        check(L + 'item: page title, description and og:image are the article\'s', d.docTitle.indexOf(it.title) === 0 && d.meta === it.summary && d.og === 'http://127.0.0.1:8765' + it.image, { t: d.docTitle, m: d.meta, og: d.og });
        check(L + 'nothing wider than the screen (item)', d.wide);
        // A link inside the article opens that article here, without reloading.
        await click('#news-body a.news-link');
        await waitDetail();
        d = await evaluate(DETAIL);
        check(L + 'link inside the article opens our article a000000004 (no reload), with its author', d.shown && d.search === '?id=a000000004' && d.marker &&
          d.title === FIX[3].title && /^Full article 4:/.test(d.bodyText) && d.author === (lang === 'ar' ? 'بقلم Another Writer' : 'By Another Writer'), { s: d.search, t: d.title, a: d.author });
        // (It replaced the item in the history, so Back below still returns to the Lynk & Co list.)
        await click('#news-detail .news-back');
        r = await evaluate(LIST + '');
        const y = await evaluate(`return window.scrollY;`);
        check(L + '"' + X.back + '" returns to the list with the same filter (Lynk & Co), no reload', r.listShown && !r.detailShown && new URLSearchParams(r.search).get('brand') === 'lynk-co' && !/[?&]id=/.test(r.search) &&
          r.chips.filter((c) => c.on).map((c) => c.key).join() === 'lynk-co' && r.cards.length === 6 && (await evaluate(`return window.__newsMarker === 1;`)), { search: r.search, n: r.cards.length, y });
        // Item -> brand chip -> that brand's list.
        await click('#news-grid .news-card[data-id="a000000002"]');
        await click('#news-detail .news-chip[href="news.html?brand=zeekr"]');
        r = await evaluate(LIST);
        check(L + 'brand chip on an item opens that brand\'s list', r.listShown && r.search === '?brand=zeekr' && r.cards.map((c) => c.id).join() === byBrand('zeekr').join(), { search: r.search });
        // Browser Back from an item opened from the list.
        await click('#news-grid .news-card[data-id="a000000009"]');
        await evaluate(`history.back(); await new Promise(function (r) { setTimeout(r, 400); }); return 1;`);
        r = await evaluate(LIST);
        check(L + 'browser Back from an item returns to the list', r.listShown && r.search === '?brand=zeekr' && r.cards.length === byBrand('zeekr').length, { search: r.search, n: r.cards.length });
        check(L + 'no page errors (item)', events.length === ex1 && consoleErrors.length === ce1, { ex: events.slice(ex1), ce: consoleErrors.slice(ce1) });

        // An item opened from a link (no list before it): Back leads to the whole list.
        // Item 5 has no article ("full": false): its summary in the same layout, no outside link.
        const ex4 = events.length, ce4 = consoleErrors.length;
        await page('news', '?brands=test&id=a000000005' + ar, detailReady, width, mob);
        d = await evaluate(DETAIL);
        check(L + 'direct link news.html?id= opens the item', d.shown && d.title === FIX[4].title && d.back === X.back, d);
        check(L + 'full:false -> the summary only, same layout (picture, source line, more news), no outside link', /is-summary/.test(d.bodyClass) && d.bodyText === FIX[4].summary &&
          d.hero && d.source === X.source && d.related.length === 3 && !d.readBtn && d.outside.length === 0 && d.author === null && d.wide, { cls: d.bodyClass, text: d.bodyText, outside: d.outside });
        // Item 6 says full but its file is missing: the summary too, and no error.
        await page('news', '?brands=test&id=a000000006' + ar, detailReady, width, mob);
        const d6 = await evaluate(DETAIL);
        check(L + 'article file missing -> the summary, no errors', /is-summary/.test(d6.bodyClass) && d6.bodyText === FIX[5].summary && d6.outside.length === 0 &&
          events.length === ex4 && consoleErrors.length === ce4, { cls: d6.bodyClass, text: d6.bodyText, ex: events.slice(ex4), ce: consoleErrors.slice(ce4) });
        await click('#news-detail .news-back');
        r = await evaluate(LIST);
        check(L + '...and its Back opens the whole list', r.listShown && r.search === '' && r.cards.length === 24, { search: r.search, n: r.cards.length });

        // Unknown id: the list with a short note.
        await page('news', '?brands=test&id=ffffffffff' + ar, ready, width, mob);
        r = await evaluate(LIST);
        check(L + 'unknown id: the list with "' + X.gone + '"', r.listShown && !r.detailShown && r.notice === X.gone && r.cards.length === 24 && r.wide, { notice: r.notice, n: r.cards.length });

        // No news: empty message, no filter, no Show more; a missing file looks the same.
        for (const q of ['empty', 'missing']) {
          const ex2 = events.length;
          await page('news', '?brands=test&news=' + q + ar, `document.querySelector('#news-grid .state-empty')`, width, mob);
          r = await evaluate(LIST);
          check(L + 'no news (' + q + '): "' + X.empty + '", no filter, no button', r.state === X.empty && !r.filters && r.more === null && r.cards.length === 0 && r.wide && events.length === ex2, r);
        }

        // Home strip: the 3 latest, "All news", after Coming soon; a card opens news.html?id=.
        const ex3 = events.length, ce3 = consoleErrors.length;
        await page('index', '?brands=test' + ar, `!document.getElementById('news-strip').hidden && document.querySelectorAll('#news-strip .news-card').length === 3`, width, mob);
        const h = await evaluate(`var s = document.getElementById('news-strip'), a = s.querySelector('.section-head a');
          return { shown: !s.hidden && s.getBoundingClientRect().height > 0, h2: s.querySelector('h2').textContent.trim(), link: a && { text: a.textContent.trim(), href: a.getAttribute('href') },
            ids: Array.prototype.map.call(s.querySelectorAll('.news-card'), function (c) { return c.getAttribute('href'); }),
            date: s.querySelector('.news-card time').textContent.trim(), afterComing: document.getElementById('coming').nextElementSibling === s,
            pics: Array.prototype.map.call(s.querySelectorAll('.news-card'), function (c) { var i = c.querySelector('.nc-img'), m = c.querySelector('.nc-media').getBoundingClientRect();
              return { lazy: !!i && i.getAttribute('loading') === 'lazy', ph: !i && !c.querySelector('.nc-ph').hidden, ratio: +(m.width / m.height).toFixed(2) }; }),
            wide: document.documentElement.scrollWidth <= window.innerWidth };`);
        await shot('news-home-' + lang + '-' + width, '#news-strip');
        check(L + 'home: "' + X.h1 + '" strip with the 3 latest cards and "' + X.allNews + '" -> news.html, after Coming soon', h.shown && h.h2 === X.h1 &&
          JSON.stringify(h.link) === JSON.stringify({ text: X.allNews, href: 'news.html' }) && h.ids.join() === FIX.slice(0, 3).map((i) => 'news.html?id=' + i.id).join() &&
          h.date === X.date1 && h.afterComing && h.wide && events.length === ex3 && consoleErrors.length === ce3, { h, ex: events.slice(ex3), ce: consoleErrors.slice(ce3) });
        check(L + 'home: cards with the picture on top (lazy, 16/9), placeholder for item 3', JSON.stringify(h.pics) === JSON.stringify([{ lazy: true, ph: false, ratio: 1.78 }, { lazy: true, ph: false, ratio: 1.78 }, { lazy: false, ph: true, ratio: 1.78 }]), h.pics);
        if (width === 1280) {
          // The test pages have <base href="/">: the click is kept on the test site (same link, plus brands=test).
          await evaluate(`try { localStorage.setItem('sl_lang', '${lang}'); } catch (e) {}
            var a = document.querySelector('#news-strip .news-card');
            a.addEventListener('click', function (e) { e.preventDefault(); location.href = '/tests/site/' + a.getAttribute('href') + '&brands=test'; });
            a.click(); return 1;`);
          let o = null;
          for (let i = 0; i < 60 && !(o && o.shown); i++) { await sleep(100); try { o = await evaluate(DETAIL, 2000); } catch {} }
          check(L + 'home: pressing a card opens news.html?id= with that item', o && o.shown && o.title === FIX[0].title && /[?&]id=a000000001\b/.test(o.search), o);
          await clearLang();
        }
        await page('index', '?brands=test&news=empty' + ar, `document.querySelector('#stock-grid .car-card, #stock-grid .tile, #stock-grid a')`, width, mob);
        await sleep(600);
        const he = await evaluate(`var s = document.getElementById('news-strip'); return { hidden: s.hidden, h: s.getBoundingClientRect().height, cards: s.querySelectorAll('.news-card').length };`);
        check(L + 'home: no news -> strip hidden', he.hidden && he.h === 0 && he.cards === 0, he);
      }
    }
    await clearLang();

    // News in the menu on every page, in the order Stock, Services, About, News, Contact; in the footer; active only on news.html.
    for (const [file, q] of [['index', ''], ['stock', ''], ['services', ''], ['about', ''], ['news', ''], ['contact', ''], ['car', '?slug=byd-seal']]) {
      for (const lang of ['en', 'ar']) {
        await clearLang();
        await page(file, q + (lang === 'ar' ? (q ? '&' : '?') + 'lang=ar' : ''), `document.querySelectorAll('#site-nav a:not(.menu-by)').length >= 5 && document.querySelector('#site-footer .footer-links')`);
        const n = await evaluate(`return { nav: Array.prototype.map.call(document.querySelectorAll('#site-nav a:not(.menu-by)'), function (a) { return a.getAttribute('href'); }),
          text: (document.querySelector('#site-nav a[href="news.html"]') || {}).textContent,
          active: Array.prototype.map.call(document.querySelectorAll('#site-nav a.active[aria-current="page"]'), function (a) { return a.getAttribute('href'); }),
          footer: Array.prototype.map.call(document.querySelectorAll('#site-footer .footer-links a'), function (a) { return a.getAttribute('href'); }),
          footerCurrent: Array.prototype.map.call(document.querySelectorAll('#site-footer .footer-links a[aria-current="page"]'), function (a) { return a.getAttribute('href'); }) };`);
        const footerOrder = n.footer.filter((h) => /^(index|stock|services|about|news|contact)\.html$/.test(h));
        check('[' + lang + '] news: ' + file + ' menu Stock, Services, About, News, Contact; News in the footer' + (file === 'news' ? '; News active' : ''),
          JSON.stringify(n.nav) === JSON.stringify(['stock.html', 'services.html', 'about.html', 'news.html', 'contact.html']) && n.text === T[lang].nav &&
          JSON.stringify(footerOrder) === JSON.stringify(['index.html', 'stock.html', 'services.html', 'about.html', 'news.html', 'contact.html']) &&
          (file === 'news' ? n.active.join() === 'news.html' && n.footerCurrent.join() === 'news.html' : n.active.indexOf('news.html') < 0 && n.footerCurrent.indexOf('news.html') < 0), n);
      }
    }

    // No element anywhere on the site links to carnewschina.com: every page, the news list, and every article view
    // (full article, summary only, file missing), with the news strip on the home page; and no "Read the full article".
    const SCAN = `await new Promise(function (r) { setTimeout(r, 500); });
      return { out: Array.prototype.map.call(document.querySelectorAll('[href*="carnewschina" i], [action*="carnewschina" i], [formaction*="carnewschina" i], [data-href*="carnewschina" i]'),
        function (e) { return e.tagName + ' ' + (e.getAttribute('href') || e.getAttribute('action') || ''); }),
        read: !!document.querySelector('.news-read') || /Read the full article|اقرا الخبر كامل/.test(document.body.textContent) };`;
    const scanList = [['index', '?brands=test', `!document.getElementById('news-strip').hidden`], ['stock', '', '1'], ['services', '', '1'], ['about', '', '1'], ['contact', '', '1'],
      ['car', '?slug=byd-seal', '1'], ['news', '?brands=test', ready]].concat(['a000000001', 'a000000002', 'a000000004', 'a000000005', 'a000000006', 'a000000009']
      .map((id) => ['news', '?brands=test&id=' + id, detailReady]));
    const found = [];
    for (const [file, q, rd] of scanList) {
      await page(file, q, rd);
      const s = await evaluate(SCAN);
      if (s.out.length || s.read) found.push({ page: file + q, out: s.out, read: s.read });
    }
    check('news: no element on any page (' + scanList.length + ' views, incl. every article view) links to carnewschina.com; no "Read the full article"', found.length === 0, found);
    // The site's own files hold no link to carnewschina.com (the fetcher and the tests do: they read the feeds).
    const { readFileSync, readdirSync } = await import('node:fs');
    const ROOTDIR = join(HERE, '..');
    const own = ['index.html', 'stock.html', 'services.html', 'about.html', 'news.html', 'contact.html', 'car.html', 'css/style.css']
      .concat(readdirSync(join(ROOTDIR, 'js')).filter((f) => /\.js$/.test(f)).map((f) => 'js/' + f));
    const withLink = own.filter((f) => /carnewschina\.com/i.test(readFileSync(join(ROOTDIR, f), 'utf8')));
    check('news: no site file (html, css, js) contains carnewschina.com', withLink.length === 0, withLink);
    // The real article files: every link inside an article goes to our news.html?id= (an item pruned later shows
    // "no longer available"), never outside.
    const badReal = readdirSync(join(ROOTDIR, 'data', 'news')).filter((f) => /^[0-9a-f]+\.json$/.test(f)).filter((f) => {
      const a = JSON.parse(readFileSync(join(ROOTDIR, 'data', 'news', f), 'utf8'));
      const hrefs = [...a.html.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map((m) => m[1]);
      return /<script|<iframe|\son[a-z]+=/i.test(a.html) || hrefs.some((h) => !/^news\.html\?id=[0-9a-f]{6,40}$/.test(h));
    });
    check('news: real article files (data/news/) hold no outside link, script, iframe or on* attribute', badReal.length === 0, badReal);
    // Phone menu (390 px): News is in the opened menu, visible, nothing wider than the screen.
    for (const lang of ['en', 'ar']) {
      await clearLang();
      await page('news', '?brands=test' + (lang === 'ar' ? '&lang=ar' : ''), `document.getElementById('menu-btn')`, 390, true);
      const mob = await evaluate(`document.getElementById('menu-btn').click(); await new Promise(function (r) { setTimeout(r, 300); });
        var links = Array.prototype.map.call(document.querySelectorAll('#site-nav a:not(.menu-by)'), function (a) { return a.getAttribute('href'); });
        var a = document.querySelector('#site-nav a[href="news.html"]'); var r = a && a.getBoundingClientRect();
        var out = { open: document.getElementById('site-nav').classList.contains('open'), links: links, active: a && a.classList.contains('active'),
          shown: !!r && r.width > 0 && r.height >= 44 && r.bottom <= window.innerHeight && getComputedStyle(a).visibility !== 'hidden', wide: document.documentElement.scrollWidth <= window.innerWidth };
        var by = document.querySelector('#site-nav a.menu-by'), br = by && by.getBoundingClientRect();
        out.by = !!br && br.height >= 44 && br.bottom <= window.innerHeight && by === by.parentNode.lastElementChild && by.textContent === 'Designed and made by BYB' &&
          by.getAttribute('href') === 'https://boostyourbusinessbyb.github.io/byb-website/' && by.target === '_blank' && by.rel === 'noopener';
        document.getElementById('menu-btn').click(); return out;`);
      check('[' + lang + ' 390] menu: the BYB credit is the last line of the opened phone menu', mob.by, mob);
      check('[' + lang + ' 390] news: News in the opened phone menu (in order, active), nothing too wide', mob.open && mob.shown && mob.active && mob.wide &&
        JSON.stringify(mob.links) === JSON.stringify(['stock.html', 'services.html', 'about.html', 'news.html', 'contact.html']), mob);
    }
    await clearLang();
  },

  async brands() {
    await page('index', '?brands=test', `document.querySelectorAll('#brand-marquee .bm-group img').length >= 6 &&
      Array.prototype.every.call(document.querySelectorAll('#brand-marquee .bm-group img'), function (i) { return i.classList.contains('is-sized'); })`);
    await sleep(500);
    const L = await evaluate(`
      var out = {};
      Array.prototype.forEach.call(document.querySelector('#brand-marquee .bm-group').querySelectorAll('.bm-item'), function (li) {
        var img = li.querySelector('img'); if (!img) return;
        var name = img.getAttribute('data-brand-logo'); if (out[name]) return;
        var w = img.parentNode, wr = w.getBoundingClientRect(), ir = img.getBoundingClientRect(), lr = li.getBoundingClientRect();
        out[name] = { cropped: w.classList.contains('is-cropped'), sized: img.classList.contains('is-sized'), w: +wr.width.toFixed(2), h: +wr.height.toFixed(2),
          dy: +((wr.top + wr.height / 2) - (lr.top + lr.height / 2)).toFixed(2), wrapOpacity: getComputedStyle(w).opacity, imgOpacity: getComputedStyle(img).opacity,
          img: { l: ir.left - wr.left, t: ir.top - wr.top, w: ir.width, h: ir.height } };
      });
      return out;`);
    const near = (a, b, tol) => Math.abs(a - b) <= tol;
    const lynk = L['Lynk & Co'] || {}, hq = L['Hongqi'] || {}, av = L['Avatr'] || {};
    check('brands: all 6 logos sized', Object.keys(L).length === 6 && Object.values(L).every((x) => x.sized), Object.keys(L));
    check('brands: wordmark in an empty square is cropped to the wordmark (290:41)', lynk.cropped && near(lynk.w / lynk.h, 290 / 41, 0.2), lynk);
    check('brands: the wordmark itself fills the box (image moved by its border)', lynk.img && near(lynk.img.l, -55 * lynk.img.w / 400, 1) && near(lynk.img.t, -180 * lynk.img.h / 400, 1) &&
      near(lynk.img.w * 290 / 400, lynk.w, 1), lynk.img);
    check('brands: emblem low on a white square is cropped to the emblem', hq.cropped && near(hq.w / hq.h, 1, 0.03) &&
      near(hq.img.l, -40 * hq.img.w / 400, 1) && near(hq.img.t, -240 * hq.img.h / 400, 1), hq);
    check('brands: cropped logos have the same visual area (1750 px²)', near(lynk.w * lynk.h, 1750, 90) && near(hq.w * hq.h, 1750, 90), { lynk: lynk.w * lynk.h, hq: hq.w * hq.h });
    check('brands: every logo centred vertically in the strip', Object.values(L).every((x) => Math.abs(x.dy) < 1), Object.fromEntries(Object.entries(L).map(([k, v]) => [k, v.dy])));
    check('brands: unreadable logo (no CORS) keeps today\'s sizing, still shown', av.sized && !av.cropped && near(av.w, av.h, 1) && av.imgOpacity === '0.85', av);
    check('brands: the wrapper does not dim the logos twice', Object.values(L).every((x) => x.wrapOpacity === '1'), Object.values(L).map((x) => x.wrapOpacity));
    await shot('brands-strip', '#brand-marquee');

    // Admin Brands: a padded logo is saved as just the drawing.
    await open('#/brands');
    for (let i = 0; i < 50; i++) { if (await evaluate(`return !!document.getElementById('ba-name');`)) break; await sleep(100); }
    const trims = [];
    for (const [name, draw, want] of [
      ['Trim Wordmark', `x.fillStyle = '#111'; x.fillRect(55, 180, 290, 41);`, [290, 41]],
      ['Trim White Box', `x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 400); x.fillStyle = '#c0102a'; x.fillRect(40, 240, 120, 120);`, [120, 120]],
      ['Trim White Logo', `x.fillStyle = '#fff'; x.fillRect(100, 150, 200, 100);`, [200, 100]],
      ['Trim Big', `x.fillStyle = '#111'; x.fillRect(100, 300, 1600, 200);`, [400, 50]]
    ]) {
      const r = await evaluate(P + `
        FAKE.minUploadBytes = 0; FAKE.uploadKBps = 100000;
        var c = document.createElement('canvas'); c.width = ${name === 'Trim Big' ? 1800 : 400}; c.height = ${name === 'Trim Big' ? 800 : 400};
        var x = c.getContext('2d'); ${draw}
        var blob = await new Promise(function (r) { c.toBlob(r, 'image/png'); });
        var dt = new DataTransfer(); dt.items.add(new File([blob], 'logo.png', { type: 'image/png' }));
        $('#ba-logo').files = dt.files;
        setv('#ba-name', ${JSON.stringify(name)});
        var before = Object.keys(FAKE.files);
        $('#ba-save').click();
        var key = '';
        await until(function () { key = Object.keys(FAKE.files).filter(function (k) { return before.indexOf(k) < 0 && /^site\\/brands\\/trim-/.test(k); })[0] || ''; return key && $('#ba-name') && !$('#ba-save').disabled; }, 15000);
        if (!key) return { key: '', err: ($('#ba-error') || {}).textContent };
        var bmp = await createImageBitmap(FAKE.files[key].blob);
        return { key: key, w: bmp.width, h: bmp.height, type: FAKE.files[key].type };`);
      trims.push(r);
      check('admin brands: ' + name + ' saved trimmed to ' + want.join('x'), r.key && near(r.w, want[0], 1) && near(r.h, want[1], 1), r);
    }
  },

  // Ad-hoc checks while debugging: tests/out/probe.js, steps separated by lines '//---' (each step's return value is printed).
  async probe() {
    await open(process.env.PROBE_HASH || '#/new', Number(process.env.PROBE_W) || 1280, 900, Number(process.env.PROBE_W) < 600);
    const { readFileSync } = await import('node:fs');
    for (const step of readFileSync(join(OUT, 'probe.js'), 'utf8').split(/^\/\/---.*$/m)) {
      console.log('probe>', JSON.stringify(await evaluate(step, 120000)));
    }
    await shot('probe');
  },

  // 14 camera-size JPEGs on a new car: total time, previews, longest main-thread task.
  async perf() {
    await open('#/new');
    const made = await evaluate(`return await PT.make(14);`, 180000);
    console.log('made', made.join(', '));
    if (process.env.PROF) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 200 }); await send('Profiler.start'); }
    const trace = [];
    if (process.env.TRACE) { const prev = ws.onmessage; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Tracing.dataCollected') trace.push(...d.params.value); else if (d.method === 'Tracing.tracingComplete') trace.done = true; else prev(m); };
      await send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' }); }
    const runP = evaluate(`return await PT.run({ limitMs: 110000 });`, 120000);
    await sleep(1500); await shot('perf-early');
    await sleep(2500); await shot('perf-mid');
    const r = await runP;
    if (process.env.TRACE) {
      await send('Tracing.end'); for (let i = 0; i < 100 && !trace.done; i++) await sleep(100);
      // The longest top-level tasks on the page's main thread, and what they spent their time on.
      const mainTids = new Set(trace.filter((e) => e.name === 'thread_name' && e.args && e.args.name === 'CrRendererMain').map((e) => e.tid));
      const tasks = trace.filter((e) => mainTids.has(e.tid) && /RunTask$/.test(e.name) && e.dur > 45000).sort((x, y) => y.dur - x.dur).slice(0, 6);
      tasks.forEach((t) => {
        const inner = {};
        trace.filter((e) => e.tid === t.tid && e.ts >= t.ts && e.ts < t.ts + t.dur && e.dur && !/RunTask$/.test(e.name)).forEach((e) => { inner[e.name] = (inner[e.name] || 0) + e.dur; });
        console.log('task', Math.round(t.dur / 1000) + 'ms tid', t.tid, Object.entries(inner).sort((x, y) => y[1] - x[1]).slice(0, 9).map(([k, v]) => k + '=' + Math.round(v / 1000)).join(' '));
      });
    }
    if (process.env.PROF) {
      const { profile } = await send('Profiler.stop');
      writeFileSync(join(OUT, 'perf.cpuprofile'), JSON.stringify(profile));
      // Longest runs of samples that are not idle: which functions ran in them.
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const parent = new Map(); profile.nodes.forEach((n) => (n.children || []).forEach((c) => parent.set(c, n.id)));
      const name = (id) => { const n = byId.get(id).callFrame; return n.functionName || '(anon)'; };
      const stack = (id) => { const s = []; for (let x = id; x !== undefined; x = parent.get(x)) s.push(name(x) + ':' + (byId.get(x).callFrame.lineNumber + 1)); return s; };
      let t = profile.startTime, runs = [], cur = null;
      profile.samples.forEach((id, i) => { t += profile.timeDeltas[i]; const nm = name(id); const idle = nm === '(idle)' || nm === '(program)' || false;
        if (!idle) { if (!cur) cur = { start: t, end: t, fns: new Map() }; cur.end = t; const k = stack(id).filter((s) => s[0] !== '(').slice(0, 4).join(' < '); cur.fns.set(k, (cur.fns.get(k) || 0) + profile.timeDeltas[i]); }
        else if (cur && t - cur.end > 2000) { runs.push(cur); cur = null; } });
      if (cur) runs.push(cur);
      runs.sort((x, y) => (y.end - y.start) - (x.end - x.start));
      runs.slice(0, 4).forEach((rr) => { console.log('busy', Math.round((rr.end - rr.start) / 1000) + 'ms at', Math.round((rr.start - profile.startTime) / 1000));
        [...rr.fns].sort((x, y) => y[1] - x[1]).slice(0, 8).forEach(([k, v]) => console.log('   ', Math.round(v / 1000) + 'ms', k)); });
    }
    await shot('perf-done');
    console.log('perf', JSON.stringify(r, null, 1));
    check('perf: all 14 uploaded', r.done && r.uploaded === 14, r.uploaded);
    check('perf: every file is WebP', r.types['image/webp'] === 14, r.types);
    check('perf: total under 25 s', r.totalMs < 25000, r.totalMs);
    check('perf: no main-thread task over 100 ms', r.longestTaskMs <= 100, { longest: r.longestTaskMs, count: r.longTasks, maxFrameGap: r.maxFrameGapMs });
    check('perf: first preview under 1.5 s', r.firstPreviewMs > 0 && r.firstPreviewMs < 1500, r.firstPreviewMs);
    check('perf: car is one unpublished draft', r.cars.length === 1 && r.cars[0].published === false, r.cars);
    check('perf: states shown', ['Making smaller…', 'Uploading…'].every((s) => r.statesSeen.includes(s)), r.statesSeen);
    const layout = await evaluate(layoutCheck);
    check('perf: layout clean (no spinner outside a card, no gap)', layout.ok, layout);
    results.perfReport = r;
  },

  // Phone width, 10 photos, three real error shapes: network, permission refused, time-out (UPLOAD_MS).
  async phone() {
    await open('#/new', 390, 844, true);
    await evaluate(`
      window.__bad = {};
      FAKE.failUpload = function (path, n) {
        if (n === 2) return (__bad.network = path, 'network');
        if (n === 5) return (__bad.permission = path, 'permission');
        if (n === 8) return (__bad.timeout = path, 'timeout');
        return null;
      };
      await PT.make(10); return true;`, 180000);
    const runP = evaluate(`return await PT.run({ limitMs: 125000 });`, 130000);
    await sleep(3000); await shot('phone-mid');
    const lay = await evaluate(layoutCheck);
    check('phone: layout clean while working', lay.ok, lay);
    const r = await runP;
    await shot('phone-errors');
    console.log('phone', JSON.stringify(r, null, 1));
    const st = await evaluate(`return PT.state();`);
    check('phone: 7 uploaded, 3 failed, nothing still working', r.done && r.uploaded === 7 && st.failed === 3 && st.jobs === 3, { uploaded: r.uploaded, st });
    check('phone: plain-words messages', st.reasons.some((l) => /^No connection | .*reach the server/i.test(l)) && st.reasons.some((l) => /^Not allowed | .*not allowed/i.test(l)) && st.reasons.some((l) => /^Too slow | .*too long/i.test(l)), st.reasons);
    const fit = await evaluate(`return Array.prototype.map.call(document.querySelectorAll('.ad-job.bad'), function (c) { var r = c.getBoundingClientRect(), out = []; c.querySelectorAll('.ad-job-info > *, .ad-job-x').forEach(function (x) { var b = x.getBoundingClientRect(); if (b.height < 1 || b.top < r.top || b.bottom > r.bottom || b.left < r.left || b.right > r.right) out.push(x.className || x.tagName); }); var xb = c.querySelector('.ad-job-x').getBoundingClientRect(), lb = c.querySelector('.ad-job-line').getBoundingClientRect(); if (lb.right > xb.left && lb.left < xb.right && lb.bottom > xb.top && lb.top < xb.bottom) out.push('text under the x button'); return out; }).filter(function (o) { return o.length; });`);
    check('phone: failed cards fit (nothing cut off)', fit.length === 0, fit);
    check('phone: time-out stops at the limit (< 100 s)', r.totalMs < 100000, r.totalMs);
    check('phone: no file left from the failed uploads', await evaluate(`return !FAKE.files[__bad.network] && !FAKE.files[__bad.permission] && !FAKE.files[__bad.timeout];`));
    // Retry the failed ones (network is back), remove one, others untouched.
    await evaluate(`FAKE.failUpload = function () { return null; };
      var b = document.querySelectorAll('.ad-job.bad [data-act="job-dismiss"]'); b[b.length - 1].click();
      document.querySelectorAll('.ad-job.bad [data-act="job-retry"]').forEach(function (x) { x.click(); }); return true;`);
    let after;
    for (let i = 0; i < 100; i++) { await sleep(100); after = await evaluate(`return PT.state();`); if (!after.jobs) break; }
    await shot('phone-retried');
    check('phone: retry uploads the failed photos, remove drops one', after.jobs === 0 && after.rows === 9 && after.photos === 9, after);
    const wide = await evaluate(`return document.documentElement.scrollWidth <= window.innerWidth;`);
    check('phone: no sideways scroll at 390 px', wide);
  },

  // While uploads run: remove a queued photo, star a finished one, drag a card, leave warning, then save the draft.
  async actions() {
    await open('#/new');
    await evaluate(`FAKE.uploadKBps = 150; await PT.make(8, { w: 3000, h: 2000 }); return true;`, 120000);
    const runP = evaluate(`return await PT.run({ limitMs: 60000 });`, 70000);
    let s;
    for (let i = 0; i < 100; i++) { await sleep(100); s = await evaluate(`return { done: document.querySelectorAll('.ad-ph:not(.ad-job)').length, jobs: document.querySelectorAll('.ad-job').length };`); if (s.done >= 2) break; }
    const warn = await evaluate(`var e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented;`);
    check('actions: leave warning while uploading', warn);
    const removed = await evaluate(`var x = document.querySelectorAll('.ad-job .ad-job-x'); var id = x[x.length - 1].dataset.job; x[x.length - 1].click(); return !document.querySelector('[data-job="' + id + '"]');`);
    check('actions: remove a photo still on its way', removed);
    const starred = await evaluate(`var cards = document.querySelectorAll('.ad-ph:not(.ad-job)'); var c = cards[cards.length - 1]; var id = c.dataset.pid;
      c.querySelector('[data-act="cover"]').click(); await new Promise(r => setTimeout(r, 100));
      return document.querySelector('.ad-ph.is-cover') && document.querySelector('.ad-ph.is-cover').dataset.pid === id ? id : null;`);
    check('actions: star a finished photo while others upload', !!starred);
    // Drag the first card behind the second with the move handle (pointer events, like a finger).
    const dragged = await evaluate(`
      var grid = document.querySelector('[data-grid="general"]');
      document.documentElement.style.scrollBehavior = 'auto'; grid.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 50));
      var first = grid.children[0], second = grid.children[1];
      var h = first.querySelector('[data-drag]');
      var a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
      var id = first.dataset.item;
      function pe(t, el, x, y) { el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1 })); }
      var hb = h.getBoundingClientRect(); pe('pointerdown', h, hb.left + 5, hb.top + 5);
      for (var i = 1; i <= 10; i++) { pe('pointermove', h, a.left + 20 + (b.right - 10 - a.left - 20) * i / 10, a.top + a.height / 2); await new Promise(r => setTimeout(r, 16)); }
      pe('pointerup', h, b.right - 10, a.top + a.height / 2);
      await new Promise(r => setTimeout(r, 200));
      var items = Array.prototype.map.call(document.querySelector('[data-grid="general"]').children, function (c) { return c.dataset.item; });
      return { moved: items.indexOf(id) > 0, items: items.length };`);
    check('actions: drag a card while uploads run', dragged.moved, dragged);
    const r = await runP;
    await shot('actions-done');
    const fin = await evaluate(`await new Promise(r => setTimeout(r, 800));
      var cover = FAKE.db.car_photos.slice().sort(function (a, b) { return a.sort_order - b.sort_order; })[0];
      var e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e);
      return { rows: FAKE.db.car_photos.length, coverId: cover && cover.id, warnAfter: e.defaultPrevented, cards: document.querySelectorAll('.ad-ph').length };`);
    check('actions: 7 uploaded after one removed', r.uploaded === 7 && fin.rows === 7 && fin.cards === 7, fin);
    check('actions: starred photo saved as the main photo', fin.coverId === starred, fin);
    check('actions: no leave warning once all is saved', !fin.warnAfter, fin);
    // Fill the details and save: the stand-in draft address becomes the real one; still not published.
    const saved = await evaluate(`
      var set = function (id, v) { var el = document.getElementById(id); if (!el) return false; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; };
      var brandOk = set('f-brand', 'BYD') || (function () { var b = document.querySelector('[data-brand="BYD"], [data-pick="BYD"]'); if (b) { b.click(); return true; } return false; })();
      set('f-model', 'Seal'); set('f-year', '2025');
      var en = document.querySelector('input[name="f-energy"]'); if (en) { en.checked = true; en.dispatchEvent(new Event('change', { bubbles: true })); }
      var btn = Array.prototype.find.call(document.querySelectorAll('button'), function (b) { return /save/i.test(b.textContent) && !/publish/i.test(b.textContent); });
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 2000));
      return { brandOk: brandOk, btn: btn && btn.textContent.trim(), cars: FAKE.db.cars.map(function (c) { return { slug: c.slug, brand: c.brand, model: c.model, published: c.is_published }; }),
        err: (document.getElementById('save-error') || {}).textContent || '' };`, 20000);
    await shot('actions-saved');
    check('actions: saving gives the draft its real address, still a draft', saved.cars.length === 1 && /^byd-seal/.test(saved.cars[0].slug) && saved.cars[0].published === false, saved);
  },

  // Many photos at once: 12 photos (10 main + 2 in a colour), tick 8 across both blocks, "Delete selected (8)",
  // one "are you sure", and the 8 rows and files are gone; the 4 left are numbered 0..3 again.
  async photosel() {
    await open('#/new');
    await evaluate(`FAKE.uploadKBps = 100000; await PT.make(12, { w: 1200, h: 800 }); return true;`, 120000);
    const up = await evaluate(`return await PT.run({ files: PT.files.slice(0, 10), limitMs: 90000 });`, 100000);
    check('photosel: 10 main photos uploaded', up.uploaded === 10, up.uploaded);
    const col = await evaluate(P + `$('[data-act="add-common"][data-i="0"]').click();
      await until(function () { return FAKE.db.car_colors && FAKE.db.car_colors.length && $('[data-grid="' + FAKE.db.car_colors[0].id + '"]'); });
      return FAKE.db.car_colors[0].id;`);
    const up2 = await evaluate(`return await PT.run({ files: PT.files.slice(10, 12), key: ${JSON.stringify(col)}, limitMs: 60000 });`, 70000);
    check('photosel: 2 colour photos uploaded', up2.uploaded === 2, up2.uploaded);
    const r = await evaluate(P + `
      var boxes = $$('input[data-sel]');
      var bar0 = ($('#sel-bar') || {}).textContent || '';
      $('[data-act="sel-all"]').click(); await wait(50);
      var all = { checked: $$('input[data-sel]:checked').length, btn: ($('[data-act="del-selected"]') || {}).textContent || '' };
      $('[data-act="sel-clear"]').click(); await wait(50);
      var cleared = { checked: $$('input[data-sel]:checked').length, btn: !!$('[data-act="del-selected"]') };
      var main = $$('[data-grid="general"] input[data-sel]'), colour = $$('[data-grid="${col}"] input[data-sel]');
      var pick = main.slice(0, 6).concat(colour);
      var ids = pick.map(function (b) { return b.dataset.sel; });
      var paths = FAKE.db.car_photos.filter(function (p) { return ids.indexOf(p.id) >= 0; }).map(function (p) { return p.storage_path; });
      pick.forEach(function (b) { b.click(); });
      await wait(50);
      var btn = $('[data-act="del-selected"]'), label = btn ? btn.textContent : '';
      var asks = 0; var mo = new MutationObserver(function () { if ($('dialog[open]')) asks++; }); mo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['open'] });
      btn.click(); await until(function () { return $('dialog[open]'); });
      var askText = $('dialog[open]').textContent;
      $('dialog[open] button[value="yes"]').click();
      await until(function () { return FAKE.db.car_photos.length === 4 && $$('.ad-ph:not(.ad-job)').length === 4; }, 10000);
      await wait(500); mo.disconnect();
      var order = FAKE.db.car_photos.map(function (p) { return p.sort_order; }).sort();
      return { boxes: boxes.length, bar0: bar0, all: all, cleared: cleared, label: label, askText: askText, asks: asks,
        rows: FAKE.db.car_photos.length, cards: $$('.ad-ph:not(.ad-job)').length, filesGone: paths.filter(function (p) { return !FAKE.files[p]; }).length,
        deletedLeft: FAKE.db.car_photos.filter(function (p) { return ids.indexOf(p.id) >= 0; }).length, order: order,
        cover: $$('.ad-ph.is-cover').length, barAfter: ($('#sel-bar') || {}).textContent || '' };`, 30000);
    await shot('photosel-after', '#sec-photos');
    check('photosel: a tick box on every photo, in every block', r.boxes === 12, r.boxes);
    check('photosel: no delete button until something is ticked', !/Delete selected/.test(r.bar0) && /Select all \(12\)/.test(r.bar0), r.bar0);
    check('photosel: Select all ticks 12, Clear unticks all', r.all.checked === 12 && /Delete selected \(12\)/.test(r.all.btn) && r.cleared.checked === 0 && !r.cleared.btn, [r.all, r.cleared]);
    check('photosel: "Delete selected (8)" across main and colour photos', /Delete selected \(8\)/.test(r.label), r.label);
    check('photosel: one confirmation, "Delete 8 photos?"', r.asks === 1 && /Delete 8 photos\?/.test(r.askText) && /cannot be undone/.test(r.askText), r);
    check('photosel: 8 rows and their 8 files gone, 4 left', r.rows === 4 && r.cards === 4 && r.deletedLeft === 0 && r.filesGone === 8, r);
    check('photosel: the 4 left numbered 0..3, one main photo', r.order.join() === '0,1,2,3' && r.cover === 1, r);
    check('photosel: selection empty afterwards', /Select all \(4\)/.test(r.barAfter) && !/Delete selected/.test(r.barAfter), r.barAfter);
  },

  // Paste and drop pictures (no file picker, nothing saved to Downloads): click the drawing area, Ctrl+V (a paste
  // event carrying a PNG, as when copying from Gemini); "Paste from clipboard" when the browser allows it and when it
  // blocks it; dropping a picture on a drawing; pasting photos above the photo grid. All saved as WebP.
  async paste() {
    await open('#/new');
    const png = (w, h, c) => `(async function () { var cv = new OffscreenCanvas(${w}, ${h}), x = cv.getContext('2d'); x.fillStyle = '${c}'; x.fillRect(0, 0, ${w}, ${h});
      x.fillStyle = '#123'; x.fillRect(${w / 4}, ${h / 4}, ${w / 2}, ${h / 2}); return new File([await cv.convertToBlob({ type: 'image/png' })], 'image.png', { type: 'image/png' }); })()`;
    const front = await evaluate(P + `
      FAKE.uploadKBps = 100000;
      var ui = { zones: $$('[data-draw] .ad-paste-zone').length, choose: $('[data-draw="front"] label.btn').textContent, btn: !!$('[data-draw="front"] [data-act="clip-paste"]'),
        photoZone: !!$('[data-paste="photos:general"] .ad-paste-zone') };
      var zone = $('[data-draw="front"] .ad-paste-zone'); zone.focus();
      var dt = new DataTransfer(); dt.items.add(await ${png(1500, 1000, '#eee')});
      var ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(ev);
      var preview = ($('[data-draw="front"] .ad-draw-img img') || {}).src || '';
      await until(function () { return FAKE.db.cars[0] && FAKE.db.cars[0].drawing_front_path && /Done/.test(($('[data-draw="front"] .ad-draw-state') || {}).textContent || ''); }, 20000);
      var car = FAKE.db.cars[0] || {}, p = car.drawing_front_path;
      return { ui: ui, handled: ev.defaultPrevented, preview: preview, cars: FAKE.db.cars.length, published: car.is_published, path: p, type: p && FAKE.files[p] && FAKE.files[p].type,
        remove: !!$('[data-draw="front"] [data-act="del-drawing"]') };`, 30000);
    check('paste: drawing boxes keep "Choose drawing" and add a paste zone and a Paste button', front.ui.zones === 2 && front.ui.choose === 'Choose drawing' && front.ui.btn && front.ui.photoZone, front.ui);
    check('paste: Ctrl+V in the front drawing area shows the picture at once', front.handled && /^blob:/.test(front.preview), front);
    check('paste: pasted drawing saved as WebP on a new draft, with Remove', front.cars === 1 && front.published === false && /\/drawings\/.*\.webp$/.test(front.path || '') && front.type === 'image/webp' && front.remove, front);

    const clip = await evaluate(P + `
      var real = navigator.clipboard && navigator.clipboard.read;
      Object.defineProperty(navigator.clipboard, 'read', { configurable: true, value: function () { return Promise.reject(new DOMException('denied', 'NotAllowedError')); } });
      $('[data-draw="side"] [data-act="clip-paste"]').click();
      await until(function () { return !$('#toast').hidden && /clipboard/.test($('#toast').textContent); });
      var blocked = $('#toast').textContent, stillEmpty = !FAKE.db.cars[0].drawing_side_path;
      var file = await ${png(1800, 600, '#ddd')};
      Object.defineProperty(navigator.clipboard, 'read', { configurable: true, value: function () { return Promise.resolve([new ClipboardItem({ 'image/png': file })]); } });
      $('[data-draw="side"] [data-act="clip-paste"]').click();
      await until(function () { return FAKE.db.cars[0].drawing_side_path; }, 20000);
      var p = FAKE.db.cars[0].drawing_side_path;
      return { blocked: blocked, stillEmpty: stillEmpty, path: p, type: p && FAKE.files[p] && FAKE.files[p].type, cars: FAKE.db.cars.length };`, 30000);
    check('paste: "Paste from clipboard" blocked by the browser: a clear message, nothing saved', /Ctrl\+V/.test(clip.blocked) && clip.stillEmpty, clip.blocked);
    check('paste: "Paste from clipboard" saves the side drawing as WebP', /\/drawings\/.*\.webp$/.test(clip.path || '') && clip.type === 'image/webp' && clip.cars === 1, clip);

    const drop = await evaluate(P + `
      var old = FAKE.db.cars[0].drawing_front_path;
      var dt = new DataTransfer(); dt.items.add(await ${png(1200, 800, '#cfc')});
      var box = $('[data-draw="front"] .ad-draw-img');
      box.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      box.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      await until(function () { var p = FAKE.db.cars[0].drawing_front_path; return p && p !== old && /Done/.test(($('[data-draw="front"] .ad-draw-state') || {}).textContent || ''); }, 20000);
      var p = FAKE.db.cars[0].drawing_front_path;
      return { replaced: p !== old, oldGone: !FAKE.files[old], webp: /\.webp$/.test(p) };`, 30000);
    check('paste: a picture dropped on the drawing replaces it (old file removed)', drop.replaced && drop.oldGone && drop.webp, drop);

    const photos = await evaluate(P + `
      var before = FAKE.db.car_photos.length;
      var zone = $('[data-paste="photos:general"] .ad-paste-zone'); zone.focus();
      var dt = new DataTransfer(); dt.items.add(await ${png(1600, 1000, '#aaf')}); dt.items.add(await ${png(1600, 1000, '#faa')});
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      await until(function () { return FAKE.db.car_photos.length - before === 2 && !$('.ad-job'); }, 30000);
      var rows = FAKE.db.car_photos.slice(before);
      // A paste with only text in it is not a picture: a message, nothing added.
      var dt2 = new DataTransfer(); dt2.setData('text/plain', 'hello'); zone = $('[data-paste="photos:general"] .ad-paste-zone'); zone.focus();
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt2, bubbles: true, cancelable: true }));
      await wait(200);
      return { added: rows.length, types: rows.map(function (r) { return (FAKE.files[r.storage_path] || {}).type; }), cards: $$('.ad-ph:not(.ad-job)').length,
        textMsg: $('#toast').textContent, after: FAKE.db.car_photos.length - before };`, 40000);
    await shot('paste-done', '#sec-photos');
    check('paste: two photos pasted above the grid are uploaded as WebP', photos.added === 2 && photos.types.every((x) => x === 'image/webp') && photos.cards === 2, photos);
    check('paste: pasting text (no picture) says so and adds nothing', /no picture to paste/.test(photos.textMsg) && photos.after === 2, photos.textMsg);
  },

  // Drawings: their own section 4 on a NEW car. The first drawing saves a draft (never published), then uploads as WebP;
  // a failed upload shows Failed with Try again; Remove asks first. Then the same at 390 px: boxes stacked, no sideways scroll.
  async drawings() {
    for (const [w, h, mobile, tag] of [[1280, 900, false, 'drawings'], [390, 844, true, 'drawings 390']]) {
      await open('#/new', w, h, mobile);
      const lay = await evaluate(`
        var sec = document.getElementById('sec-drawings'), st = document.getElementById('sec-status');
        var f = document.querySelector('[data-draw="front"]'), s = document.querySelector('[data-draw="side"]');
        var fr = f.getBoundingClientRect(), sr = s.getBoundingClientRect();
        var miss = Array.prototype.map.call(document.querySelectorAll('#missing li'), function (li) { return { t: li.textContent, must: li.classList.contains('must') }; });
        return { visible: !!sec && sec.offsetHeight > 0, inMore: !!sec.closest('#more-opts'),
          afterPhotos: document.getElementById('sec-photos').nextElementSibling === sec,
          num: sec.querySelector('.ad-num').textContent, title: sec.querySelector('.ad-h2').textContent,
          statusNum: st.querySelector('.ad-num').textContent,
          hint: sec.querySelector('.ad-hint').textContent,
          inputs: document.querySelectorAll('#sec-drawings input[data-drawing]').length,
          btns: [f, s].map(function (x) { return x.querySelector('label.btn').textContent; }),
          sideBySide: Math.abs(fr.top - sr.top) < 2 && sr.left >= fr.right - 1, stacked: sr.top >= fr.bottom - 1,
          moreSummary: document.querySelector('#more-opts summary').textContent,
          drawSoft: miss.filter(function (m) { return m.t === 'No drawings yet.'; }),
          wide: document.documentElement.scrollWidth <= window.innerWidth };`);
      check(tag + ': own section 4 under Photos, not in More options', lay.visible && !lay.inMore && lay.afterPhotos && lay.num === '4' && /Drawings \(front and side, made in Gemini\)/.test(lay.title), lay);
      check(tag + ': Status is now 5', lay.statusNum === '5', lay.statusNum);
      check(tag + ': hint names the prompt file and sizes', lay.hint === 'Made with the prompt in admin-prompts/car-drawings-prompt.txt. Front 3:2, side 3:1.', lay.hint);
      check(tag + ': two boxes with Choose drawing on a new car', lay.inputs === 2 && lay.btns.every((b) => b === 'Choose drawing'), lay.btns);
      check(tag + (w > 600 ? ': boxes side by side' : ': boxes stacked'), w > 600 ? lay.sideBySide : lay.stacked, lay);
      check(tag + ': More options keeps colours and videos only', !/drawing/i.test(lay.moreSummary), lay.moreSummary);
      check(tag + ': "No drawings yet" is a soft (yellow) item', lay.drawSoft.length === 1 && !lay.drawSoft[0].must, lay.drawSoft);
      check(tag + ': no sideways scroll', lay.wide);

      // Choose a front drawing on the new, unsaved car (a 3:2 PNG; slow upload so every state shows).
      const front = await evaluate(`
        FAKE.uploadKBps = 120;
        window.__seen = []; window.__previewAt = 0;
        var t0 = performance.now();
        var mo = new MutationObserver(function () {
          var box = document.querySelector('[data-draw="front"]'); if (!box) return;
          var st = box.querySelector('.ad-draw-state'); var line = st ? (st.querySelector('b') || st).textContent.replace(/^!/, '') : '';
          if (line && __seen.indexOf(line) < 0) __seen.push(line);
          var img = box.querySelector('.ad-draw-img img'); if (img && /^blob:/.test(img.src) && !__previewAt) __previewAt = performance.now() - t0;
        });
        mo.observe(document.getElementById('drawings-area'), { childList: true, subtree: true, characterData: true });
        var c = new OffscreenCanvas(2400, 1600), x = c.getContext('2d'); x.fillStyle = '#eee'; x.fillRect(0, 0, 2400, 1600); x.fillStyle = '#246'; x.fillRect(300, 400, 1800, 700);
        var file = new File([await c.convertToBlob({ type: 'image/png' })], 'front.png', { type: 'image/png' });
        var inp = document.querySelector('input[data-drawing="front"]'); var dt = new DataTransfer(); dt.items.add(file); inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        for (var i = 0; i < 300 && __seen.indexOf('Done') < 0 && __seen.indexOf('Failed') < 0; i++) await new Promise(r => setTimeout(r, 100));
        mo.disconnect();
        var car = FAKE.db.cars[0] || {}, p = car.drawing_front_path, file2 = p && FAKE.files[p];
        return { seen: __seen, previewMs: Math.round(__previewAt), cars: FAKE.db.cars.length, published: car.is_published, slug: car.slug, path: p, type: file2 && file2.type,
          hash: location.hash, btn: document.querySelector('[data-draw="front"] label.btn').textContent,
          remove: !!document.querySelector('[data-draw="front"] [data-act="del-drawing"]'),
          img: (document.querySelector('[data-draw="front"] .ad-draw-img img') || {}).src || '',
          missing: Array.prototype.map.call(document.querySelectorAll('#missing li'), function (li) { return li.textContent; }) };`, 60000);
      await shot(tag.replace(' ', '-') + '-front', '#sec-drawings');
      check(tag + ': new car: states Saving the draft, Making smaller, Uploading, Done', ['Saving the draft…', 'Making smaller…', 'Uploading…', 'Done'].every((s) => front.seen.includes(s)), front.seen);
      check(tag + ': new car: instant preview', front.previewMs > 0 && front.previewMs < 1000, front.previewMs);
      check(tag + ': new car: one unpublished draft made', front.cars === 1 && front.published === false && /^draft-/.test(front.slug) && /^#\/car\//.test(front.hash), front);
      check(tag + ': new car: drawing saved as WebP', /\/drawings\/.*\.webp$/.test(front.path || '') && front.type === 'image/webp', front);
      check(tag + ': after upload: Replace and Remove, picture still shown', front.btn === 'Replace' && front.remove && /^blob:/.test(front.img), front);
      check(tag + ': after upload: "No drawings yet" gone', !front.missing.includes('No drawings yet.'), front.missing);

      // Side drawing: the upload fails, then Try again works.
      const side = await evaluate(`
        FAKE.uploadKBps = 400;
        FAKE.failUpload = function (path) { return /drawings/.test(path) ? 'network' : null; };
        var c = new OffscreenCanvas(1800, 600), x = c.getContext('2d'); x.fillStyle = '#ddd'; x.fillRect(0, 0, 1800, 600);
        var file = new File([await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })], 'side.jpg', { type: 'image/jpeg' });
        var inp = document.querySelector('input[data-drawing="side"]'); var dt = new DataTransfer(); dt.items.add(file); inp.files = dt.files;
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        var box = function () { return document.querySelector('[data-draw="side"]'); };
        for (var i = 0; i < 200 && !box().querySelector('[data-act="draw-retry"]'); i++) await new Promise(r => setTimeout(r, 100));
        var failed = { text: (box().querySelector('.ad-draw-state') || {}).textContent || '', retry: !!box().querySelector('[data-act="draw-retry"]'), path: FAKE.db.cars[0].drawing_side_path || null };
        FAKE.failUpload = function () { return null; };
        box().querySelector('[data-act="draw-retry"]').click();
        for (var j = 0; j < 200 && !FAKE.db.cars[0].drawing_side_path; j++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 300));
        return { failed: failed, after: (box().querySelector('.ad-draw-state') || {}).textContent || '', path: FAKE.db.cars[0].drawing_side_path, cars: FAKE.db.cars.length };`, 60000);
      check(tag + ': failed upload shows Failed with Try again', /Failed/.test(side.failed.text) && side.failed.retry && !side.failed.path, side.failed);
      check(tag + ': Try again uploads it (same draft)', /Done/.test(side.after) && /\.webp$/.test(side.path || '') && side.cars === 1, side);

      // Remove asks first: "No" keeps it, "Yes" removes the drawing and its file.
      const rm = await evaluate(`
        var path = FAKE.db.cars[0].drawing_front_path;
        var dlg = function () { return document.querySelector('dialog[open]'); };
        document.querySelector('[data-draw="front"] [data-act="del-drawing"]').click();
        await new Promise(r => setTimeout(r, 300));
        var asked = !!dlg(); dlg().querySelector('button[value="no"]').click();
        await new Promise(r => setTimeout(r, 400));
        var kept = FAKE.db.cars[0].drawing_front_path === path;
        document.querySelector('[data-draw="front"] [data-act="del-drawing"]').click();
        await new Promise(r => setTimeout(r, 300));
        dlg().querySelector('button[value="yes"]').click();
        for (var i = 0; i < 50 && FAKE.db.cars[0].drawing_front_path; i++) await new Promise(r => setTimeout(r, 100));
        await new Promise(r => setTimeout(r, 300));
        return { asked: asked, kept: kept, gone: !FAKE.db.cars[0].drawing_front_path, fileGone: !FAKE.files[path],
          btn: document.querySelector('[data-draw="front"] label.btn').textContent, published: FAKE.db.cars[0].is_published,
          wide: document.documentElement.scrollWidth <= window.innerWidth };`, 30000);
      await shot(tag.replace(' ', '-') + '-done', '#sec-drawings');
      check(tag + ': Remove asks first; No keeps, Yes removes the drawing and file', rm.asked && rm.kept && rm.gone && rm.fileGone && rm.btn === 'Choose drawing', rm);
      check(tag + ': car still not published, no sideways scroll', rm.published === false && rm.wide, rm);
    }
  },

  // CRM on a computer: sign-in, add lead, duplicate phone, call log, board moves (drag, Closed and Lost boxes),
  // sample data, Today, reports, CSV, sample delete, Arabic.
  async crm() {
    const errs0 = consoleErrors.length;
    // ---- Sign-in is required
    await crmOpen('&signedout=1');
    const lg = await evaluate(P + `return { form: !!$('#login-form'), tabs: $('#tabs-wrap').hidden, out: $('#signout').hidden, read: FAKE.log.filter(function (l) { return /crm_/.test(l); }).length, text: $('#app').textContent.length };`);
    check('crm: signed out: only the login box, nothing read', lg.form && lg.tabs && lg.out && lg.read === 0, lg);
    const bad = await evaluate(P + `setv('#login-email', 'staff@example.com'); setv('#login-pass', 'wrong'); $('#login-btn').click();
      await until(function () { return !$('#login-error').hidden; }); return { err: $('#login-error').textContent, still: !!$('#login-form') };`);
    check('crm: wrong password: plain message', /Wrong email or password/.test(bad.err) && bad.still, bad);
    const ok = await evaluate(P + `setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); });
      return { tabs: !$('#tabs-wrap').hidden, today: !!$('.crm-stats'), out: !$('#signout').hidden };`);
    check('crm: sign in opens Today', ok.tabs && ok.today && ok.out, ok);
    await crmOpen('&anon=1');
    const an = await evaluate(P + `await until(function () { return $('#login-form'); }); return { form: !!$('#login-form'), msg: ($('#login-error') || {}).textContent || '', read: FAKE.log.filter(function (l) { return /crm_/.test(l); }).length };`);
    check('crm: anonymous session refused, nothing read', an.form && /cannot use the CRM/.test(an.msg) && an.read === 0, an);

    // ---- Add a lead (with checks), then the same phone again
    await crmOpen('', '#/new');
    const val = await evaluate(P + `var f = $('#lead-form'); setv(f.elements.name, 'A'); $('#lead-save').click(); await wait(50); var e1 = $('#lead-error').textContent;
      setv(f.elements.name, 'Test Buyer'); setv(f.elements.phone, '12345'); $('#lead-save').click(); await wait(50);
      return { e1: e1, e2: $('#lead-error').textContent, n: (FAKE.db.crm_leads || []).length };`);
    check('crm: add lead: name and phone are checked', /name/.test(val.e1) && /mobile number/.test(val.e2) && val.n === 0, val);
    const add = await evaluate(P + `var f = $('#lead-form'); setv(f.elements.phone, '0101 234 5678'); setv(f.elements.car_interest, 'BYD Seal'); f.elements.source.value = 'walk_in';
      $('#lead-save').click(); await until(function () { return /#\\/lead\\//.test(location.hash) && $('#lead-name'); });
      var l = FAKE.db.crm_leads[0] || {};
      return { n: FAKE.db.crm_leads.length, phone: l.phone, stage: l.stage, source: l.source, demo: l.is_demo, name: $('#lead-name').textContent, tel: $('#call-btn').getAttribute('href') };`);
    check('crm: add lead: saved (phone normalised) and opened', add.n === 1 && add.phone === '01012345678' && add.stage === 'new' && add.source === 'walk_in' && !add.demo && add.name === 'Test Buyer', add);
    check('crm: Call button is a tel: link', add.tel === 'tel:+201012345678', add.tel);
    // ---- Details: open, read-only text; Edit lead -> fields with Save and Cancel; Save goes back to the text
    const det = await evaluate(P + `var v = $('#details-view'), txt = v ? v.textContent : '';
      var r = { view: !!v, open: !!v && v.getBoundingClientRect().height > 0, inputs: $$('#details input, #details select, #details textarea').length, form: !!$('#details-form'),
        has: ['Test Buyer', '010 1234 5678', 'BYD Seal', 'Walk-in', 'Arabic', 'Date added', 'Assigned to', 'Budget', 'Notes'].filter(function (w) { return txt.indexOf(w) < 0; }),
        btn: ($('[data-act=edit-lead]') || {}).textContent };
      $('[data-act=edit-lead]').click(); await until(function () { return $('#details-form'); });
      var f = $('#details-form'); r.editInputs = $$('#details-form input, #details-form select, #details-form textarea').length; r.focus = document.activeElement === f.elements.name; r.cancelBtn = !!$('[data-act=edit-cancel]');
      setv(f.elements.car_interest, 'Changed then cancelled'); $('[data-act=edit-cancel]').click(); await until(function () { return $('#details-view'); });
      r.cancelled = /BYD Seal/.test($('#details-view').textContent) && FAKE.db.crm_leads[0].car_interest === 'BYD Seal' && !$('#details-form');
      r.leaveAsk = false; location.hash = '#/leads'; await wait(250); r.leaveAsk = !!$('#ask[open]'); if (r.leaveAsk) $('#ask [value=no]').click(); await go('#/lead/' + FAKE.db.crm_leads[0].id);
      $('[data-act=edit-lead]').click(); await until(function () { return $('#details-form'); }); f = $('#details-form');
      setv(f.elements.budget, '2,000,000'); setv(f.elements.notes, 'Prefers white'); $('#details-save').click();
      await until(function () { return $('#details-view') && FAKE.db.crm_leads[0].budget === '2,000,000'; });
      r.saved = /2,000,000/.test($('#details-view').textContent) && /Prefers white/.test($('#details-view').textContent) && !$('#details-form') && FAKE.db.crm_leads[0].notes === 'Prefers white';
      await go('#/lang-check'); $('#lang').click(); await wait(150); await go('#/lead/' + FAKE.db.crm_leads[0].id); r.ar = ($('[data-act=edit-lead]') || {}).textContent; $('#lang').click(); await wait(150); await go('#/lead/' + FAKE.db.crm_leads[0].id);
      return r;`);
    check('crm: lead details: open, read-only text of everything saved, no fields', det.view && det.open && det.inputs === 0 && !det.form && !det.has.length && det.btn === 'Edit lead', det);
    check('crm: lead details: Edit lead shows fields (Save, Cancel); Cancel keeps the old values; no leave question after Cancel', det.editInputs >= 8 && det.focus && det.cancelBtn && det.cancelled && !det.leaveAsk, det);
    check('crm: lead details: Save stores the change and shows the read-only text again', det.saved, det);
    check('crm: lead details: Edit lead in Arabic', det.ar === 'عدّل بيانات المهتم', det.ar);
    const dup = await evaluate(P + `await go('#/new'); var f = $('#lead-form'); setv(f.elements.name, 'Someone Else'); setv(f.elements.phone, '+20 101 234 5678');
      var warn = !$('#dup-warn').hidden && /Test Buyer/.test($('#dup-warn').textContent) && !!$('#dup-warn a[href^="#/lead/"]');
      $('#lead-save').click(); await until(function () { return $('#ask[open]'); }); var asked = $('#ask').textContent;
      $('#ask [value=yes]').click(); await until(function () { return /#\\/lead\\//.test(location.hash) && $('#lead-name'); });
      return { warn: warn, asked: /already/.test(asked), n: FAKE.db.crm_leads.length, name: $('#lead-name').textContent };`);
    check('crm: duplicate phone: warning with a link, then opens the existing lead', dup.warn && dup.asked && dup.n === 1 && dup.name === 'Test Buyer', dup);

    // ---- A call sets the next follow-up
    const log = await evaluate(P + `$('input[name=outcome][value=interested]').click(); setv($('#log-form').elements.notes, 'Wants finance');
      $('[data-act=quick-date][data-days="1"]').click(); $('#log-save').click();
      await until(function () { return (FAKE.db.crm_tasks || []).length && $('#timeline'); }); await wait(200);
      var l = FAKE.db.crm_leads[0];
      return { calls: FAKE.db.crm_calls.length, outcome: FAKE.db.crm_calls[0].outcome, by: FAKE.db.crm_calls[0].created_by,
        tasks: FAKE.db.crm_tasks.map(function (x) { return [x.kind, x.due_date, x.done]; }), want: addDays(today, 1), stage: l.stage,
        next: l.next_followup_at && cday(l.next_followup_at), tl: $('#timeline').textContent, open: $$('#lead-tasks > li').length };`);
    check('crm: call log saved to the timeline', log.calls === 1 && log.outcome === 'interested' && log.by === 'tester@example.com' && /Wants finance/.test(log.tl), log);
    check('crm: call log sets the next follow-up task automatically', log.tasks.length === 1 && log.tasks[0][0] === 'follow_up' && log.tasks[0][1] === log.want && !log.tasks[0][2] && log.next === log.want && log.open === 1, log);
    check('crm: a real call moves New to Contacted', log.stage === 'contacted', log.stage);
    const wa = await evaluate(P + `var opened = []; var o = window.open; window.open = function (u) { opened.push(u); return {}; };
      $('[data-act=wa]').click(); await until(function () { return $('#box[open]'); }); var msg = $('#box textarea').value;
      setv($('#box textarea'), msg + ' Edited.'); $('#box-yes').click(); await until(function () { return opened.length; }); window.open = o;
      return { msg: msg, url: decodeURIComponent(opened[0] || '') };`);
    check('crm: real lead: WhatsApp box with a ready, editable message in the lead language', /^أهلاً يا Test/.test(wa.msg) && /BYD Seal/.test(wa.msg) &&
      wa.url.indexOf('https://wa.me/201012345678?text=أهلاً يا Test') === 0 && / Edited\.$/.test(wa.url), wa);

    // ---- Board: drag to Showroom visit; Move to… Closed (box); cancel; Lost (box)
    const dnd = await evaluate(P + `await go('#/board'); var id = FAKE.db.crm_leads[0].id; var card = $('.crm-card[data-lead="' + id + '"]'), col = $('[data-drop=visit]');
      var dt = new DataTransfer();
      card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      col.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      col.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await until(function () { return FAKE.db.crm_leads[0].stage === 'visit' && $('[data-drop=visit] .crm-card[data-lead="' + id + '"]'); });
      return { stage: FAKE.db.crm_leads[0].stage, moved: !!$('[data-drop=visit] .crm-card[data-lead="' + id + '"]'), days: $('.crm-card[data-lead="' + id + '"] .crm-card-meta').textContent };`);
    check('crm: board: drag and drop moves the card', dnd.stage === 'visit' && dnd.moved && /0 d in stage/.test(dnd.days), dnd);
    const cancel = await evaluate(P + `var id = FAKE.db.crm_leads[0].id; var s = $('select[data-act=move][data-id="' + id + '"]'); s.value = 'closed'; s.dispatchEvent(new Event('change', { bubbles: true }));
      await until(function () { return $('#box[open]'); }); var open = !!$('#box[open]'); $('#box [data-box=cancel]').click(); await wait(200);
      return { open: open, stage: FAKE.db.crm_leads[0].stage, deals: (FAKE.db.crm_deals || []).length };`);
    check('crm: board: Move to Closed opens the close-deal box; Cancel changes nothing', cancel.open && cancel.stage === 'visit' && cancel.deals === 0, cancel);
    const close = await evaluate(P + `var id = FAKE.db.crm_leads[0].id; var s = $('select[data-act=move][data-id="' + id + '"]'); s.value = 'closed'; s.dispatchEvent(new Event('change', { bubbles: true }));
      await until(function () { return $('#box[open]'); }); var f = $('#box form'); var pre = f.elements.car_name.value;
      setv(f.elements.salesperson, 'Nour'); setv(f.elements.amount, 'abc'); $('#box-yes').click(); await wait(50); var err = $('#box-error').hidden ? '' : $('#box-error').textContent;
      setv(f.elements.amount, '1,900,000'); $('#box-yes').click();
      await until(function () { return (FAKE.db.crm_deals || []).length && !$('#box[open]'); }); await wait(300);
      var l = FAKE.db.crm_leads[0], d = FAKE.db.crm_deals[0];
      return { pre: pre, err: err, stage: l.stage, closedAt: !!l.closed_at, deal: [d.car_name, d.amount, d.salesperson, d.deal_date], today: today,
        tasks: FAKE.db.crm_tasks.map(function (x) { return [x.kind, x.due_date, x.done]; }), want: [addDays(today, 3), addDays(today, 90), addDays(today, 365)],
        inCol: !!$('[data-drop=closed] .crm-card[data-lead="' + id + '"]') };`);
    const has = (k, d) => close.tasks.some((x) => x[0] === k && x[1] === d && !x[2]);
    check('crm: close-deal box: car filled in, amount checked', close.pre === 'BYD Seal' && /amount/.test(close.err), close);
    check('crm: close deal creates the deal and moves the lead to Closed', close.stage === 'closed' && close.closedAt && close.deal.join('|') === ['BYD Seal', 1900000, 'Nour', close.today].join('|') && close.inCol, close);
    check('crm: close deal creates after-sale (+3), service (+90) and yearly tasks; the old follow-up is closed',
      has('after_sale_check', close.want[0]) && has('service_reminder', close.want[1]) && has('custom', close.want[2]) && close.tasks.filter((x) => x[0] === 'follow_up').every((x) => x[2]), close.tasks);
    const lost = await evaluate(P + `await go('#/new'); var f = $('#lead-form'); setv(f.elements.name, 'Lost Person'); setv(f.elements.phone, '01098765432'); $('#lead-save').click();
      await until(function () { return /#\\/lead\\//.test(location.hash) && $('#lead-name'); });
      await go('#/board'); var id = FAKE.db.crm_leads[1].id; var s = $('select[data-act=move][data-id="' + id + '"]'); s.value = 'lost'; s.dispatchEvent(new Event('change', { bubbles: true }));
      await until(function () { return $('#box[open]'); }); $('#box-yes').click(); await wait(50); var err = $('#box-error').textContent;
      $('#box input[name=reason][value=price]').click(); $('#box-yes').click();
      await until(function () { return FAKE.db.crm_leads[1].stage === 'lost' && !$('#box[open]'); }); await wait(200);
      return { err: err, stage: FAKE.db.crm_leads[1].stage, reason: FAKE.db.crm_leads[1].lost_reason, lostCol: $('.crm-lostcol summary').textContent, inLost: !!$('[data-drop=lost] [data-lead="' + id + '"]') };`);
    check('crm: Move to Lost asks the reason (required) and saves it', /reason/.test(lost.err) && lost.stage === 'lost' && lost.reason === 'price' && /Lost \(1\)/.test(lost.lostCol) && lost.inLost, lost);

    // ---- Sample data
    const sample = await evaluate(P + `await go('#/settings'); $('[data-act=demo-add]').click();
      await until(function () { return /: 15$/.test($('#demo-count').textContent); }, 15000);
      var D = FAKE.db.crm_leads.filter(function (l) { return l.is_demo; });
      var st = {}; D.forEach(function (l) { st[l.stage] = (st[l.stage] || 0) + 1; });
      return { leads: D.length, stages: st, deals: FAKE.db.crm_deals.filter(function (d) { return d.is_demo; }).length,
        calls: FAKE.db.crm_calls.filter(function (c) { return D.some(function (l) { return l.id === c.lead_id; }); }).length,
        tasks: FAKE.db.crm_tasks.filter(function (x) { return x.is_demo; }).length,
        phones: D.every(function (l) { return /^010000000\\d\\d$/.test(l.phone); }), arabic: D.filter(function (l) { return l.language === 'ar'; }).length };`, 30000);
    check('crm: sample data: 15 leads in every stage, 3 deals, calls and tasks', sample.leads === 15 && sample.deals === 3 && sample.calls >= 10 && sample.tasks >= 9 &&
      ['new', 'contacted', 'visit', 'closed', 'lost'].every((s) => sample.stages[s] > 0) && sample.arabic > 0, sample);
    check('crm: sample data: only test phone numbers (0100 000 00XX)', sample.phones, sample.phones);
    const again = await evaluate(P + `var n = FAKE.db.crm_leads.length; $('[data-act=demo-add]').click(); await wait(400); return { same: FAKE.db.crm_leads.length === n, toast: $('#toast').textContent };`);
    check('crm: sample data is not added twice', again.same && /already/.test(again.toast), again);
    // ---- Closed = client only: not in Leads or its count; still a column on the Board and a row in Clients
    const cl = await evaluate(P + `await go('#/leads'); var L = FAKE.db.crm_leads, closed = L.filter(function (l) { return l.stage === 'closed'; });
      var ids = $$('#lead-list a.crm-lead').map(function (a) { return a.getAttribute('href').split('/').pop(); });
      var r = { closed: closed.length, inList: closed.filter(function (l) { return ids.indexOf(l.id) >= 0; }).length, shown: ids.length, want: L.length - closed.length,
        count: $('#lead-count').textContent, opt: $$('#f-stage option').map(function (o) { return o.value; }) };
      setv('#f-q', closed[0].name); r.search = $$('#lead-list a.crm-lead').length; setv('#f-q', '');
      await go('#/board'); r.boardCol = $$('[data-drop=closed] .crm-card').length;
      await go('#/clients'); r.clients = $$('#deal-rows tr').length; return r;`);
    check('crm: Closed leads are not in the Leads list, its count, its stage filter or its search', cl.closed > 0 && cl.inList === 0 && cl.shown === cl.want && cl.count === cl.want + ' leads' && cl.opt.indexOf('closed') < 0 && cl.search === 0, cl);
    check('crm: Closed leads still on the Board (Closed column) and in Clients', cl.boardCol === cl.closed && cl.clients >= cl.closed, cl);

    // ---- Today
    const td = await evaluate(P + `await go('#/'); var d = today, L = FAKE.db.crm_leads;
      var T = FAKE.db.crm_tasks.filter(function (x) { return !x.done && L.some(function (l) { return l.id === x.lead_id; }); });
      var staff = function (id) { return FAKE.db.crm_calls.some(function (c) { return c.lead_id === id && c.created_by !== 'website' && c.kind !== 'note'; }); };
      var exp = { newToday: L.filter(function (l) { return cday(l.created_at) === d; }).length, due: T.filter(function (x) { return x.due_date === d; }).length,
        late: T.filter(function (x) { return x.due_date < d; }).length, waiting: L.filter(function (l) { return l.stage === 'new' && !staff(l.id); }).length };
      var num = function (k) { return Number($('[data-k="' + k + '"] strong').textContent); };
      var rows = $$('#due > li, #waiting > li');
      return { exp: exp, got: { newToday: num('new-today'), due: num('due-today'), late: num('overdue'), waiting: $$('#waiting > li').length }, list: $$('#due > li').length,
        late1: $$('#due > li.late').length, firstLate: ($('#due > li') || {}).className,
        links: $$('#app a[href^="tel:"], #app a[href^="https://wa.me/"]').length, off: $$('#app button[data-demo-off][disabled]').length, rows: rows.length };`);
    check('crm: Today: counts match the data', JSON.stringify(td.exp) === JSON.stringify(td.got) && td.exp.due > 0 && td.exp.late > 0 && td.exp.waiting >= 4, td);
    check('crm: Today: due and overdue list, overdue first', td.list === td.exp.due + td.exp.late && td.late1 === td.exp.late && /late/.test(td.firstLate), td);
    check('crm: sample leads: Call and WhatsApp are off on Today (no tel: or wa.me links)', td.links === 0 && td.off === td.rows * 2, td);
    const demoPage = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return x.is_demo; })[0]; await go('#/lead/' + l.id);
      var opened = []; var o = window.open; window.open = function (u) { opened.push(u); return {}; };
      $$('.crm-bigbtns button').forEach(function (b) { b.click(); }); await wait(200); window.open = o;
      var r = { off: $$('.crm-bigbtns button[disabled]').length, links: $$('#app a[href^="tel:"], #app a[href^="https://wa.me/"]').length, note: !!$('#demo-note'), box: !!$('#box[open]'), opened: opened.length };
      await go('#/'); return r;`);
    check('crm: sample lead page: Call and WhatsApp disabled, nothing opens', demoPage.off === 2 && demoPage.links === 0 && demoPage.note && !demoPage.box && demoPage.opened === 0, demoPage);
    const act = await evaluate(P + `var OPEN = '#due > li:not(.is-done):not(.is-moved)', row = function (id) { return $('#due [data-task="' + id + '"]'); };
      var li = $(OPEN), id = li.dataset.task; li.querySelector('[data-act=task-done]').click();
      await until(function () { return FAKE.db.crm_tasks.filter(function (x) { return x.id === id; })[0].done && row(id) && row(id).classList.contains('is-done'); });
      var r = { doneRow: row(id).querySelector('.crm-actions').textContent.trim(), doneBtns: row(id).querySelectorAll('button, input, a.btn').length, doneLast: $$('#due > li').pop() === row(id) };
      var li2 = $(OPEN), id2 = li2.dataset.task; li2.querySelector('[data-act=task-tomorrow]').click();
      await until(function () { return FAKE.db.crm_tasks.filter(function (x) { return x.id === id2; })[0].due_date === addDays(today, 1) && row(id2) && row(id2).classList.contains('is-moved'); });
      r.moved = row(id2).querySelector('.crm-actions').textContent.trim(); r.movedBtns = row(id2).querySelectorAll('button, input').length;
      var li3 = $(OPEN), id3 = li3.dataset.task, inp = li3.querySelector('[data-act=task-date]'); setv(inp, addDays(today, 5));
      await until(function () { return FAKE.db.crm_tasks.filter(function (x) { return x.id === id3; })[0].due_date === addDays(today, 5) && row(id3) && row(id3).classList.contains('is-moved'); });
      r.picked = row(id3).querySelector('.crm-actions').textContent.trim();
      // In late December the date is in the next year, and the CRM then adds the year (fmtDay).
      var d5 = addDays(today, 5), o5 = { timeZone: 'UTC', day: 'numeric', month: 'short' };
      if (d5.slice(0, 4) !== today.slice(0, 4)) o5.year = 'numeric';
      r.pickedWant = 'Moved to ' + new Intl.DateTimeFormat('en-GB', o5).format(new Date(d5 + 'T12:00:00Z'));
      await until(function () { return row(id2) && !row(id2).classList.contains('is-moved'); }, 6000);
      r.back = !!(row(id2) && row(id2).querySelector('[data-act=task-done]') && row(id2).querySelector('[data-act=task-tomorrow]'));
      var x1 = FAKE.db.crm_tasks.filter(function (x) { return x.id === id; })[0]; r.done = x1.done && !!x1.done_at;
      await go('#/leads'); await go('#/'); r.afterNav = !!row(id) && row(id).classList.contains('is-done') && !row(id).querySelector('button');
      return r;`, 30000);
    check('crm: Today: Done shows only "✓ Done" (greyed, no buttons), below the open tasks, and stays after leaving and coming back',
      act.done && act.doneRow === '✓ Done' && act.doneBtns === 0 && act.doneLast && act.afterNav, act);
    check('crm: Today: Tomorrow shows "Moved to tomorrow", Pick a date "Moved to <date>" in place of the buttons; buttons come back (still open)',
      act.moved === 'Moved to tomorrow' && act.movedBtns === 0 && act.picked === act.pickedWant && act.back, act);

    // ---- Reports (numbers from the data)
    const rp = await evaluate(P + `await go('#/reports'); var d = today, L = FAKE.db.crm_leads;
      var dow = new Date(d + 'T12:00:00Z').getUTCDay(), ws = addDays(d, -((dow + 1) % 7));
      var closed = L.filter(function (l) { return l.stage === 'closed'; }), cl = closed.filter(function (l) { return l.closed_at; });
      var count = function (list, k) { var o = {}; list.forEach(function (x) { o[x[k] || ''] = (o[x[k] || ''] || 0) + 1; }); return o; };
      var exp = { week: L.filter(function (l) { return cday(l.created_at) >= ws; }).length, month: L.filter(function (l) { return cday(l.created_at).slice(0, 7) === d.slice(0, 7); }).length,
        conv: Math.round(closed.length / L.length * 100), days: Math.round(cl.reduce(function (s, l) { return s + Math.max(0, (Date.parse(l.closed_at) - Date.parse(l.created_at)) / 864e5); }, 0) / cl.length),
        overdue: FAKE.db.crm_tasks.filter(function (x) { return !x.done && x.due_date < d; }).length,
        source: count(L, 'source'), lost: count(L.filter(function (l) { return l.stage === 'lost'; }), 'lost_reason'), sales: count(FAKE.db.crm_deals, 'salesperson') };
      var bars = function (id) { var o = {}; $$(id + ' li').forEach(function (li) { var n = parseInt(li.querySelector('.crm-bar-val').textContent, 10); if (n) o[li.dataset.k] = n; }); return o; };
      var num = function (k) { return parseFloat($('#r-stats [data-k="' + k + '"] strong').textContent); };
      var months = 0; $$('#r-months li').forEach(function (li) { months += parseInt(li.lastElementChild.textContent.match(/(\\d+) deal/)[1], 10); });
      var inSix = FAKE.db.crm_deals.filter(function (x) { var p = d.split('-').map(Number); return x.deal_date.slice(0, 7) >= new Date(Date.UTC(p[0], p[1] - 6, 1)).toISOString().slice(0, 7); }).length;
      var sort = function (o) { return JSON.stringify(Object.keys(o).sort().map(function (k) { return [k, o[k]]; })); };
      return { exp: { week: exp.week, month: exp.month, conv: exp.conv, days: exp.days, overdue: exp.overdue, source: sort(exp.source), lost: sort(exp.lost), sales: sort(exp.sales), months: inSix },
        got: { week: num('week'), month: num('month'), conv: num('conv'), days: num('days'), overdue: num('overdue'), source: sort(bars('#r-source')), lost: sort(bars('#r-lost')), sales: sort(bars('#r-sales')), months: months },
        svg: !!$('svg.crm-chart rect') };`);
    for (const k of Object.keys(rp.exp)) check('crm: reports: ' + k + ' matches the data', JSON.stringify(rp.exp[k]) === JSON.stringify(rp.got[k]), [rp.exp[k], rp.got[k]]);
    check('crm: reports: month chart drawn (plain SVG)', rp.svg);

    // ---- Clients and CSV (UTF-8 with BOM)
    const cs = await evaluate(P + `await go('#/clients'); var got = [], orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) got.push({ name: this.download, href: this.href }); else orig.call(this); };
      $('[data-act=csv-deals]').click(); $('[data-act=csv-leads]').click(); HTMLAnchorElement.prototype.click = orig;
      var out = [];
      for (var i = 0; i < got.length; i++) {
        var buf = new Uint8Array(await (await fetch(got[i].href)).arrayBuffer()), text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(buf);
        out.push({ name: got[i].name, bom: buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, lines: text.split('\\r\\n').filter(Boolean).length, arabic: /منى السيد/.test(text) || /دينا رأفت/.test(text), head: text.slice(1, 40) });
      }
      var sum = FAKE.db.crm_deals.reduce(function (s, x) { return s + x.amount; }, 0), total = $('[data-k=revenue] strong').textContent;
      setv('#c-q', 'Test Buyer');
      return { files: out, deals: FAKE.db.crm_deals.length, leads: FAKE.db.crm_leads.length, total: total, sum: sum, found: $$('#deal-rows tr').length };`);
    const dealsCsv = cs.files.find((f) => /sales/.test(f.name)) || {}, leadsCsv = cs.files.find((f) => /leads/.test(f.name)) || {};
    check('crm: CSV exports start with the UTF-8 BOM', dealsCsv.bom && leadsCsv.bom, cs.files);
    check('crm: CSV: every deal and every lead, Arabic kept', dealsCsv.lines === cs.deals + 1 && leadsCsv.lines === cs.leads + 1 && dealsCsv.arabic && leadsCsv.arabic, cs);
    check('crm: clients: total sales and search', cs.total.replace(/\D/g, '') === String(cs.sum) && cs.found === 1, cs);

    // ---- Client page: a click on a Clients row (or a Board card in Closed) opens it; sale, timeline, tasks, WhatsApp
    const cp = await evaluate(P + `setv('#c-q', ''); var tb = FAKE.db.crm_leads.filter(function (l) { return l.name === 'Test Buyer'; })[0];
      var tr = $$('#deal-rows tr').filter(function (r) { return /Test Buyer/.test(r.textContent); })[0]; tr.querySelector('td').click();
      await until(function () { return $('#client-name'); }); var sale = $('#client-sale').textContent;
      var r = { hash: location.hash === '#/client/' + tb.id, name: $('#client-name').textContent, sale: ['BYD Seal', '1,900,000', 'Nour', '010 1234 5678'].filter(function (w) { return sale.indexOf(w) < 0; }),
        timeline: /Wants finance/.test(($('#timeline') || {}).textContent || ''), tasks: $$('#lead-tasks > li:not(.is-done)').length, doneTasks: $$('#lead-tasks > li.is-done').length, wa: !!$('[data-act=wa][data-key=after_sale]'), logForm: !!$('#log-form'),
        btns: !!$('[data-act=move-back]') && !!$('[data-act=del-client]'), tab: $('#tabs a.on').getAttribute('href') };
      await go('#/lead/' + tb.id); r.redirect = location.hash === '#/client/' + tb.id && !!$('#client-name');
      await go('#/board'); var card = $('[data-drop=closed] .crm-card[data-lead="' + tb.id + '"]'); r.noMove = !card.querySelector('select') && card.getAttribute('draggable') !== 'true';
      card.querySelector('.crm-card-meta').click(); await until(function () { return $('#client-name'); }); r.board = location.hash === '#/client/' + tb.id;
      var opened = []; var o = window.open; window.open = function (u) { opened.push(u); return {}; };
      $('[data-act=wa]').click(); await until(function () { return $('#box[open]'); }); r.waMsg = $('#box textarea').value; $('#box-yes').click(); await until(function () { return opened.length; }); window.open = o;
      $('#lang').click(); await wait(200); r.ar = [$('[data-act=move-back]').textContent, $('[data-act=del-client]').textContent, $('.ad-back').textContent.trim()]; $('#lang').click(); await wait(200);
      return r;`);
    check('crm: client page opens from a Clients row: name, mobile, car sold, amount, date, salesperson, timeline, tasks, WhatsApp',
      cp.hash && cp.name === 'Test Buyer' && !cp.sale.length && cp.timeline && cp.tasks === 3 && cp.doneTasks === 1 && cp.wa && !cp.logForm && cp.btns && cp.tab === '#/clients', cp);
    check('crm: a Closed lead link opens the client page; a Closed card on the Board opens it too (no Move to, no drag)', cp.redirect && cp.board && cp.noMove, cp);
    check('crm: client WhatsApp opens with the after-sale message', /شكراً إنك اخترت/.test(cp.waMsg), cp.waMsg);
    check('crm: client page buttons in Arabic', cp.ar[0] === 'رجّعه مهتم' && cp.ar[1] === 'امسح العميل' && /كل العملاء/.test(cp.ar[2]), cp.ar);

    // ---- Move back to lead: asks clearly, then the deal and after-sale tasks are deleted and he is in Leads (Contacted)
    const mb = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return x.is_demo && x.stage === 'closed'; })[0]; await go('#/client/' + l.id);
      var calls0 = FAKE.db.crm_calls.filter(function (c) { return c.lead_id === l.id; }).length;
      $('[data-act=move-back]').click(); await until(function () { return $('#ask[open]'); }); var txt = $('#ask').textContent; $('#ask [value=no]').click(); await wait(200);
      var r = { txt: txt, noChange: FAKE.db.crm_deals.some(function (d) { return d.lead_id === l.id; }) && FAKE.db.crm_leads.filter(function (x) { return x.id === l.id; })[0].stage === 'closed' };
      $('[data-act=move-back]').click(); await until(function () { return $('#ask[open]'); }); $('#ask [value=yes]').click();
      await until(function () { return /#\\/lead\\//.test(location.hash) && $('#lead-name'); }); await wait(200);
      var x = FAKE.db.crm_leads.filter(function (y) { return y.id === l.id; })[0];
      r.stage = x.stage; r.closedAt = x.closed_at; r.deals = FAKE.db.crm_deals.filter(function (d) { return d.lead_id === l.id; }).length;
      r.afterSale = FAKE.db.crm_tasks.filter(function (k) { return k.lead_id === l.id && (k.kind === 'after_sale_check' || k.kind === 'service_reminder' || k.kind === 'custom'); }).length;
      r.calls = FAKE.db.crm_calls.filter(function (c) { return c.lead_id === l.id; }).length === calls0;
      await go('#/leads'); r.inLeads = !!$('#lead-list a[href="#/lead/' + l.id + '"]');
      await go('#/clients'); r.inClients = $$('#deal-rows a[href="#/client/' + l.id + '"]').length;
      return r;`);
    check('crm: Move back to lead asks first ("removed from Clients", "sale will be deleted"); No changes nothing', /removed from Clients/.test(mb.txt) && /sale will be deleted/.test(mb.txt) && mb.noChange, mb);
    check('crm: Move back to lead: deal and after-sale tasks deleted, stage Contacted, back in Leads, out of Clients, history kept',
      mb.stage === 'contacted' && !mb.closedAt && mb.deals === 0 && mb.afterSale === 0 && mb.calls && mb.inLeads && mb.inClients === 0, mb);

    // ---- Delete client: asks with the clear warning, then the client, his sale and his history are gone
    const dc = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return x.is_demo && x.stage === 'closed'; })[0]; await go('#/client/' + l.id);
      $('[data-act=del-client]').click(); await until(function () { return $('#ask[open]'); }); var txt = $('#ask').textContent; $('#ask [value=yes]').click();
      await until(function () { return location.hash === '#/clients' && $('#deal-rows'); }); await wait(200);
      return { txt: txt, lead: FAKE.db.crm_leads.some(function (x) { return x.id === l.id; }),
        rest: ['crm_calls', 'crm_tasks', 'crm_deals'].filter(function (tb) { return FAKE.db[tb].some(function (x) { return x.lead_id === l.id; }); }), row: !!$('#deal-rows a[href="#/client/' + l.id + '"]') };`);
    check('crm: Delete client asks ("deletes the client, his sale and his history. This cannot be undone.") and deletes all of it',
      /This deletes the client, his sale and his history\. This cannot be undone\./.test(dc.txt) && !dc.lead && !dc.rest.length && !dc.row, dc);

    // ---- Delete the sample data: only is_demo rows go
    const del = await evaluate(P + `await go('#/settings'); $('[data-act=demo-del]').click(); await until(function () { return $('#ask[open]'); }); var txt = $('#ask').textContent;
      $('#ask [value=yes]').click(); await until(function () { return !FAKE.db.crm_leads.some(function (l) { return l.is_demo; }) && /: 0$/.test($('#demo-count').textContent); }, 8000);
      var ids = FAKE.db.crm_leads.map(function (l) { return l.id; });
      return { asked: /14 leads/.test(txt), names: FAKE.db.crm_leads.map(function (l) { return l.name; }).sort(),
        orphans: ['crm_calls', 'crm_tasks', 'crm_deals'].filter(function (t) { return FAKE.db[t].some(function (x) { return ids.indexOf(x.lead_id) < 0; }); }),
        kept: [FAKE.db.crm_calls.length, FAKE.db.crm_deals.length, FAKE.db.crm_tasks.length] };`);
    check('crm: delete sample data asks first and keeps every real row', del.asked && del.names.join('|') === 'Lost Person|Test Buyer' && !del.orphans.length && del.kept.join('|') === '1|1|4', del);

    // ---- Arabic (RTL), remembered for this person
    const ar = await evaluate(P + `$('#lang').click(); await wait(300);
      return { dir: document.documentElement.dir, lang: document.documentElement.lang, tab: $('#tabs a.on').textContent, btn: $('#lang').textContent, h1: $('.ad-h1').textContent,
        saved: (FAKE.db.crm_settings || []).filter(function (r) { return r.key === 'lang:u-test'; }).map(function (r) { return r.value.lang; })[0] };`);
    check('crm: Arabic: RTL and Egyptian Arabic words', ar.dir === 'rtl' && ar.lang === 'ar' && ar.tab === 'الإعدادات' && ar.h1 === 'الإعدادات' && ar.btn === 'English', ar);
    check('crm: Arabic choice saved for this person', ar.saved === 'ar', ar.saved);
    await shot('crm-settings-ar', '#app');
    await crmOpen('', '#/');
    const ar2 = await evaluate(P + `return { dir: document.documentElement.dir, tab: $('#tabs a.on').textContent };`);
    check('crm: Arabic remembered after reload', ar2.dir === 'rtl' && ar2.tab === 'النهارده', ar2);
    await evaluate(P + `$('#lang').click(); await wait(200); return 1;`);
    check('crm: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // One deal per lead, and tasks after Done / Tomorrow / Pick a date (data loaded from the database, then loaded again).
  async crmdeals() {
    const errs0 = consoleErrors.length;
    await crmOpen('&signedout=1');
    await evaluate(P + `var now = new Date().toISOString(), d = today, y = addDays(today, -1);
      var lead = function (n, name, stage) { return { id: 'e000000' + n + '-0000-4000-8000-000000000000', created_at: now, updated_at: now, stage_changed_at: now, name: name, phone: '0102222000' + n,
        email: null, car_interest: 'BYD Seal', budget: null, source: 'walk_in', stage: stage, lost_reason: null, assigned_to: 'Nour', notes: '', language: 'en', next_followup_at: null, closed_at: null, is_demo: false }; };
      FAKE.db.crm_leads = [lead(1, 'Had A Deal', 'visit'), lead(2, 'Task Person', 'contacted')];
      FAKE.db.crm_calls = [];
      FAKE.db.crm_deals = [{ id: 'old-deal', lead_id: 'e0000001-0000-4000-8000-000000000000', created_at: now, deal_date: y, salesperson: 'Nour', car_name: 'Old car', amount: 100, notes: '', is_demo: false }];
      FAKE.db.crm_tasks = [
        { id: 'as1', lead_id: 'e0000001-0000-4000-8000-000000000000', created_at: now, kind: 'after_sale_check', due_date: addDays(y, 3), done: false, done_at: null, note: 'Thank you / how is the car?', is_demo: false },
        { id: 't-open1', lead_id: 'e0000002-0000-4000-8000-000000000000', created_at: now, kind: 'follow_up', due_date: d, done: false, done_at: null, note: 'Call back', is_demo: false },
        { id: 't-open2', lead_id: 'e0000002-0000-4000-8000-000000000000', created_at: now, kind: 'custom', due_date: d, done: false, done_at: null, note: 'Send photos', is_demo: false },
        { id: 't-open3', lead_id: 'e0000002-0000-4000-8000-000000000000', created_at: now, kind: 'custom', due_date: addDays(d, -1), done: false, done_at: null, note: 'Ask about trade-in', is_demo: false },
        { id: 't-done', lead_id: 'e0000002-0000-4000-8000-000000000000', created_at: now, kind: 'custom', due_date: y, done: true, done_at: y + 'T10:00:00.000Z', note: 'Done before', is_demo: false }];
      FAKE.db.crm_settings = [];
      setv('#login-email', 'staff@example.com'); setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); }); return 1;`);
    // ---- Closing a lead that already has a deal updates that deal (never a second one), after-sale reminders not doubled
    const two = await evaluate(P + `var id = 'e0000001-0000-4000-8000-000000000000'; await go('#/lead/' + id); var n0 = FAKE.log.filter(function (x) { return x === 'insert crm_deals'; }).length;
      $('[data-act=stage][data-stage=closed]').click(); await until(function () { return $('#box[open]'); }); var f = $('#box form');
      setv(f.elements.car_name, 'New car'); setv(f.elements.amount, '2,000,000'); $('#box-yes').click();
      await until(function () { return !$('#box[open]') && FAKE.db.crm_leads[0].stage === 'closed'; }); await wait(300);
      var D = FAKE.db.crm_deals.filter(function (x) { return x.lead_id === id; }), T = FAKE.db.crm_tasks.filter(function (x) { return x.lead_id === id; });
      var kinds = {}; T.forEach(function (x) { kinds[x.kind] = (kinds[x.kind] || 0) + 1; });
      return { deals: D.length, same: D[0] && D[0].id === 'old-deal', car: D[0] && D[0].car_name, amount: D[0] && D[0].amount, inserts: FAKE.log.filter(function (x) { return x === 'insert crm_deals'; }).length - n0,
        kinds: kinds, check: (T.filter(function (x) { return x.kind === 'after_sale_check'; })[0] || {}).due_date, want: addDays(today, 3), client: location.hash === '#/client/' + id,
        rows: (await (async function () { await go('#/clients'); return $$('#deal-rows tr.crm-row-link').length; })()) };`);
    check('crmdeals: closing a lead that already has a deal updates that deal: one deal, no second insert', two.deals === 1 && two.same && two.car === 'New car' && two.amount === 2000000 && two.inserts === 0, two);
    check('crmdeals: after-sale reminders not doubled (moved to the new dates); one row in Clients; client page opens after closing',
      two.kinds.after_sale_check === 1 && two.kinds.service_reminder === 1 && two.kinds.custom === 1 && two.check === two.want && two.rows === 1 && two.client, two);

    // ---- Lead profile tasks: open first, done below as "✓ Done"; Done stays Done after the data is loaded again
    const tk = await evaluate(P + `var id = 'e0000002-0000-4000-8000-000000000000'; await go('#/lead/' + id);
      var lis = function () { return $$('#lead-tasks > li'); }, row = function (tid) { return $('#lead-tasks [data-task="' + tid + '"]'); };
      var order = lis().map(function (li) { return li.classList.contains('is-done') ? 'D' : 'O'; }).join('');
      var r = { order0: order, loadedDone: !!row('t-done') && row('t-done').classList.contains('is-done') && row('t-done').querySelector('.crm-actions').textContent.trim() === '✓ Done' && !row('t-done').querySelector('button') };
      row('t-open1').querySelector('[data-act=task-done]').click();
      await until(function () { return row('t-open1') && row('t-open1').classList.contains('is-done'); });
      r.doneNow = row('t-open1').querySelector('.crm-actions').textContent.trim(); r.doneBtns = row('t-open1').querySelectorAll('button, input').length;
      r.order1 = lis().map(function (li) { return li.classList.contains('is-done') ? 'D' : 'O'; }).join('');
      row('t-open2').querySelector('[data-act=task-tomorrow]').click();
      await until(function () { return row('t-open2') && row('t-open2').classList.contains('is-moved'); });
      r.moved = row('t-open2').querySelector('.crm-actions').textContent.trim(); r.movedBtns = row('t-open2').querySelectorAll('button, input').length;
      await until(function () { return row('t-open2') && !row('t-open2').classList.contains('is-moved'); }, 6000);
      r.back = !!row('t-open2').querySelector('[data-act=task-done]') && /Tomorrow/.test(row('t-open2').querySelector('.crm-due').textContent);
      // "Refresh": sign out and in again, so everything is read from the database again
      $('#signout').click(); await until(function () { return $('#login-form'); });
      setv('#login-email', 'staff@example.com'); setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); });
      r.todayDone = !!$('#due [data-task="t-open1"].is-done') && !$('#due [data-task="t-open1"] button');
      await go('#/lead/' + id); r.afterReload = !!row('t-open1') && row('t-open1').classList.contains('is-done') && !row('t-open1').querySelector('button');
      r.order2 = lis().map(function (li) { return li.classList.contains('is-done') ? 'D' : 'O'; }).join('');
      $('#lang').click(); await wait(200); r.ar = row('t-open1').querySelector('.crm-actions').textContent.trim(); $('#lang').click(); await wait(200);
      return r;`, 30000);
    check('crmdeals: lead tasks: completed tasks are loaded and shown as "✓ Done" (no buttons), open tasks first', tk.loadedDone && tk.order0 === 'OOOD', tk);
    check('crmdeals: lead tasks: after Done the task shows only "✓ Done" and moves below the open ones', tk.doneNow === '✓ Done' && tk.doneBtns === 0 && tk.order1 === 'OODD', tk);
    check('crmdeals: lead tasks: Tomorrow shows "Moved to tomorrow" in place of the buttons, then the buttons come back', tk.moved === 'Moved to tomorrow' && tk.movedBtns === 0 && tk.back, tk);
    check('crmdeals: a task marked Done is still Done after the data is loaded again (Today and lead page); Arabic word', tk.todayDone && tk.afterReload && tk.order2 === 'OODD' && tk.ar === '✓ خلصت', tk);
    check('crmdeals: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // Sign-in only for this tab: /crm/ and /admin/ keep it in sessionStorage and remove old saved sign-ins from localStorage.
  async crmlogin() {
    const plant = `localStorage.setItem('sb-abcd-auth-token', '{"x":1}'); localStorage.setItem('sl_admin_auth', '{"x":1}'); localStorage.setItem('sl_admin_auth-user', '{}');
      localStorage.setItem('sl_crm_lang', 'en'); localStorage.setItem('keep_me', '1'); return 1;`;
    const look = `var o = (FAKE.clientOpts || {}).auth || {};
      return { session: o.storage === window.sessionStorage, local: o.storage === window.localStorage, persist: o.persistSession, refresh: o.autoRefreshToken,
        gone: ['sb-abcd-auth-token', 'sl_admin_auth', 'sl_admin_auth-user'].every(function (k) { return localStorage.getItem(k) === null; }),
        kept: localStorage.getItem('keep_me') === '1' && localStorage.getItem('sl_crm_lang') === 'en' };`;
    await crmOpen('', '#/');
    await evaluate(plant);
    await crmOpen('', '#/');
    const crm = await evaluate(look);
    check('crmlogin: CRM keeps the sign-in in sessionStorage (closing the tab signs out), still renewed quietly', crm.session && !crm.local && crm.persist === true && crm.refresh === true, crm);
    check('crmlogin: CRM removes old saved sign-ins from localStorage, other keys kept', crm.gone && crm.kept, crm);
    await evaluate(plant);
    await open('#/');
    const adm = await evaluate(look);
    check('crmlogin: admin keeps the sign-in in sessionStorage and removes old saved sign-ins', adm.session && adm.persist === true && adm.refresh === true && adm.gone && adm.kept, adm);
    await evaluate(plant);
    await page('index', '', `document.readyState === 'complete'`);
    const pub = await evaluate(`return { left: localStorage.getItem('sb-abcd-auth-token') !== null && localStorage.getItem('sl_admin_auth') !== null, opts: ((FAKE.clientOpts || {}).auth || {}).storage === window.sessionStorage };`);
    check('crmlogin: public pages are not touched (no sign-in storage change)', pub.left && !pub.opts, pub);
    await evaluate(`['sb-abcd-auth-token', 'sl_admin_auth', 'sl_admin_auth-user', 'keep_me'].forEach(function (k) { localStorage.removeItem(k); }); return 1;`);
  },

  // CRM on a phone (390 px), English and Arabic: every screen, no sideways scroll; tap-to-move on the board.
  async crmphone() {
    const errs0 = consoleErrors.length;
    await crmOpen('', '#/settings', 390, true);
    await evaluate(P + `if (document.documentElement.lang !== 'en') { $('#lang').click(); await wait(200); } $('[data-act=demo-add]').click(); await until(function () { return /: 15$/.test($('#demo-count').textContent); }, 15000); return 1;`, 30000);
    const views = ['#/', '#/leads', '#/new', '#/board', '#/clients', '#/reports', '#/settings', 'lead'];
    for (const lang of ['en', 'ar']) {
      if (lang === 'ar') await evaluate(P + `$('#lang').click(); await wait(200); return 1;`);
      const r = await evaluate(P + `var out = {}, views = ${JSON.stringify(views)};
        for (var i = 0; i < views.length; i++) {
          var h = views[i] === 'lead' ? '#/lead/' + FAKE.db.crm_leads.filter(function (l) { return l.stage === 'closed'; })[0].id : views[i];
          await go(h); await wait(100);
          var over = []; $$('#app *').forEach(function (el) { var b = el.getBoundingClientRect(); if (b.width && (b.right > window.innerWidth + 1 || b.left < -1)) over.push(el.tagName + '.' + (el.className.baseVal === undefined ? el.className : el.className.baseVal)); });
          out[views[i]] = { wide: wide(), over: over.slice(0, 3) };
        }
        return { out: out, dir: document.documentElement.dir };`, 60000);
      const bad = Object.entries(r.out).filter(([, v]) => !v.wide || v.over.length);
      check('crmphone [' + lang + ']: 390 px: no sideways scroll on any screen', !bad.length && r.dir === (lang === 'ar' ? 'rtl' : 'ltr'), bad);
      await evaluate(P + `await go('#/'); return 1;`); await shot('crm-phone-today-' + lang, '#app');
      await evaluate(P + `await go('#/board'); return 1;`); await shot('crm-phone-board-' + lang, '#app');
    }
    // Tap-to-move on the phone (Arabic now): Move to… Showroom visit
    const mv = await evaluate(P + `await go('#/board'); var l = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'new'; })[0]; var s = $('select[data-act=move][data-id="' + l.id + '"]');
      var tall = s.getBoundingClientRect().height; s.value = 'visit'; s.dispatchEvent(new Event('change', { bubbles: true }));
      await until(function () { return l.stage === 'visit' || FAKE.db.crm_leads.filter(function (x) { return x.id === l.id; })[0].stage === 'visit'; });
      return { stage: FAKE.db.crm_leads.filter(function (x) { return x.id === l.id; })[0].stage, tall: tall, stacked: (function () { var c = $$('.crm-col'); return c[1].getBoundingClientRect().top > c[0].getBoundingClientRect().bottom - 1; })() };`);
    check('crmphone: Move to… works by tap, columns stacked, big targets', mv.stage === 'visit' && mv.tall >= 44 && mv.stacked, mv);
    const tap = await evaluate(P + `await go('#/'); var small = []; $$('#app a.btn, #app button, #app select').forEach(function (b) { var r = b.getBoundingClientRect(); if (r.width && r.height < 40) small.push(b.textContent.trim().slice(0, 20)); }); return small;`);
    check('crmphone: Today buttons are big enough to tap (40 px+)', tap.length === 0, tap);
    await evaluate(P + `$('#lang').click(); await wait(200); return 1;`);
    check('crmphone: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // Safety: HTML in any lead text shows as plain text and runs nothing (every screen and box);
  // CSV cells that start with = + - @ get a leading apostrophe.
  async crmsafe() {
    const errs0 = consoleErrors.length;
    await crmOpen('&signedout=1');
    // Data typed by anyone (website form, staff), loaded before signing in: HTML in every text field.
    await evaluate(P + `
      var X = function (k) { return '<img src=x onerror="window.__xss=(window.__xss||[]).concat(\\'' + k + '\\')">'; };
      var A = function (k) { return '"><svg onload="window.__xss=(window.__xss||[]).concat(\\'' + k + '\\')">'; };
      var now = new Date().toISOString(), d = today;
      FAKE.db.crm_leads = [
        { id: 'a0000000-0000-4000-8000-000000000001', created_at: now, updated_at: now, stage_changed_at: now, name: X('name') + A('name2'), phone: X('phone'),
          email: A('email'), car_interest: X('car') + A('car2'), budget: X('budget'), source: 'website_contact', stage: 'contacted', lost_reason: null,
          assigned_to: X('assigned') + A('assigned2'), notes: X('notes'), language: 'en', next_followup_at: now, closed_at: null, is_demo: false },
        { id: 'a0000000-0000-4000-8000-000000000002', created_at: now, updated_at: now, stage_changed_at: now, name: '=HYPERLINK("http://evil.example","x")', phone: '01011112222',
          email: null, car_interest: '-2+3', budget: '@SUM(1,2)', source: 'walk_in', stage: 'closed', lost_reason: null, assigned_to: null, notes: '+cmd|calc', language: 'ar',
          next_followup_at: null, closed_at: now, is_demo: false },
        { id: 'a0000000-0000-4000-8000-000000000003', created_at: now, updated_at: now, stage_changed_at: now, name: 'Plain Person', phone: '01033334444',
          email: null, car_interest: 'BYD Seal', budget: null, source: 'walk_in', stage: 'new', lost_reason: null, assigned_to: null, notes: '', language: 'en',
          next_followup_at: null, closed_at: null, is_demo: false },
        { id: 'a0000000-0000-4000-8000-000000000004', created_at: now, updated_at: now, stage_changed_at: now, name: X('client') + A('client2'), phone: '01055556666',
          email: null, car_interest: X('ccar'), budget: null, source: 'walk_in', stage: 'closed', lost_reason: null, assigned_to: null, notes: X('cnotes'), language: 'en',
          next_followup_at: null, closed_at: now, is_demo: false }
      ];
      FAKE.db.crm_calls = [{ id: 'b1', lead_id: 'a0000000-0000-4000-8000-000000000001', created_at: now, created_by: X('by') + '@x.com', kind: 'call', outcome: X('outcome'),
        notes: X('callnotes') + A('callnotes2'), next_action: X('next'), next_date: d }];
      FAKE.db.crm_tasks = [{ id: 'c1', lead_id: 'a0000000-0000-4000-8000-000000000001', created_at: now, kind: 'follow_up', due_date: d, done: false, done_at: null, note: X('task') + A('task2'), is_demo: false }];
      FAKE.db.crm_deals = [
        { id: 'd1', lead_id: 'a0000000-0000-4000-8000-000000000004', created_at: now, deal_date: d, salesperson: X('sales') + A('sales2'), car_name: X('dealcar'), amount: 1000, notes: X('dealnotes'), is_demo: false },
        { id: 'd2', lead_id: 'a0000000-0000-4000-8000-000000000002', created_at: now, deal_date: d, salesperson: '@boss', car_name: '=1+1', amount: 2000, notes: '', is_demo: false }
      ];
      FAKE.db.crm_settings = [{ key: 'team', value: { names: [X('team') + A('team2')] } },
        { key: 'templates', value: { en: { follow_up: 'Hi {name} ' + X('tpl') + A('tpl2') }, ar: {} } }];
      setv('#login-email', 'staff@example.com'); setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); });
      return 1;`);
    const views = ['#/', '#/leads', '#/lead/a0000000-0000-4000-8000-000000000001', '#/client/a0000000-0000-4000-8000-000000000004', '#/board', '#/clients', '#/reports', '#/settings'];
    const seen = await evaluate(P + `var out = {}, views = ${JSON.stringify(views)};
      for (var i = 0; i < views.length; i++) {
        await go(views[i]); await wait(400);
        out[views[i]] = { imgs: $$('img[src="x"], img[src$="/x"], svg[onload]').length, onAttrs: $$('#app *').filter(function (el) { return Array.prototype.some.call(el.attributes, function (a) { return /^on/i.test(a.name); }); }).length,
          plain: document.getElementById('app').textContent.indexOf('<img src=x onerror=') >= 0 || views[i] === '#/reports' };
      }
      return { out: out, xss: window.__xss || [] };`, 60000);
    const badViews = Object.entries(seen.out).filter(([, v]) => v.imgs || v.onAttrs || !v.plain);
    check('crmsafe: HTML in name, phone, notes, car, email, budget, assigned, call notes, task, deal, team, template shows as plain text on every screen', !badViews.length && !seen.xss.length, { badViews, xss: seen.xss });
    // The boxes: WhatsApp (template + name), close deal (car + team names), lost, delete; and the reports' salesperson bars.
    const boxes = await evaluate(P + `await go('#/lead/a0000000-0000-4000-8000-000000000001'); var o = window.open; window.open = function () { return {}; }; var res = {};
      var count = function () { return $$('img[src="x"], svg[onload]').length + $$('dialog *').filter(function (el) { return Array.prototype.some.call(el.attributes, function (a) { return /^on/i.test(a.name); }); }).length; };
      $('[data-act=wa]').click(); await until(function () { return $('#box[open]'); }); await wait(300); res.wa = { bad: count(), text: /<img src=x/.test($('#box textarea').value) }; $('#box [data-box=cancel]').click(); await wait(100);
      $('[data-act=stage][data-stage=closed]').click(); await until(function () { return $('#box[open]'); }); await wait(300);
      res.close = { bad: count(), car: /<img src=x/.test($('#box input[name=car_name]').value), sales: /<img src=x/.test($('#box input[name=salesperson]').value) }; $('#box [data-box=cancel]').click(); await wait(100);
      $('[data-act=stage][data-stage=lost]').click(); await until(function () { return $('#box[open]'); }); await wait(200); res.lost = { bad: count() }; $('#box [data-box=cancel]').click(); await wait(100);
      $('[data-act=del-lead]').click(); await until(function () { return $('#ask[open]'); }); await wait(300); res.del = { bad: count(), text: /<img src=x/.test($('#ask h2').textContent) }; $('#ask [value=no]').click(); await wait(100);
      await go('#/new'); setv($('#lead-form').elements.phone, '01033334444'); await wait(100); res.dup = { bad: count() + $$('#dup-warn img, #dup-warn svg').length, text: /Plain Person/.test($('#dup-warn').textContent) };
      window.open = o; return { res: res, xss: window.__xss || [] };`);
    check('crmsafe: boxes (WhatsApp, close deal, lost, delete, duplicate warning) show HTML as text, run nothing',
      Object.values(boxes.res).every((r) => !r.bad) && boxes.res.wa.text && boxes.res.close.car && boxes.res.del.text && !boxes.xss.length, boxes);
    const det = await evaluate(P + `location.hash = '#/lead/a0000000-0000-4000-8000-000000000001'; await wait(300); if ($('#ask[open]')) $('#ask [value=yes]').click(); await until(function () { return $('#details-view'); }); var r = { view: /<img src=x onerror=/.test($('#details-view').textContent) };
      $('[data-act=edit-lead]').click(); await until(function () { return $('#details-form'); }); await wait(200);
      var f = $('#details-form'); r.inputs = /<img src=x/.test(f.elements.name.value) && /<img src=x/.test(f.elements.notes.value) && /<img src=x/.test(f.elements.car_interest.value);
      r.bad = $$('#app img[src="x"], #app svg[onload]').length + $$('#app *').filter(function (el) { return Array.prototype.some.call(el.attributes, function (a) { return /^on/i.test(a.name); }); }).length;
      $('[data-act=edit-cancel]').click(); await wait(150); return { r: r, xss: window.__xss || [] };`);
    check('crmsafe: lead details (read-only and Edit lead) show HTML as text, run nothing', det.r.view && det.r.inputs && !det.r.bad && !det.xss.length, det);
    // CSV: formula-like cells are made plain text with a leading apostrophe; normal cells are left alone.
    const cs = await evaluate(P + `location.hash = '#/clients'; await wait(300); if ($('#ask[open]')) { $('#ask [value=yes]').click(); } await until(function () { return $('[data-act=csv-deals]'); }); var got = [], orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) got.push(this.href); else orig.call(this); };
      $('[data-act=csv-deals]').click(); $('[data-act=csv-leads]').click(); HTMLAnchorElement.prototype.click = orig;
      var parse = function (text) { var rows = [], row = [], cell = '', q = false; for (var i = 0; i < text.length; i++) { var ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
        else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\\r') {} else if (ch === '\\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch; }
        return rows; };
      var out = [];
      for (var i = 0; i < got.length; i++) out.push(parse(new TextDecoder('utf-8', { ignoreBOM: false }).decode(new Uint8Array(await (await fetch(got[i])).arrayBuffer()))));
      var cells = [].concat.apply([], out.map(function (rows) { return [].concat.apply([], rows); }));
      var risky = cells.filter(function (c) { return /^[=+\\-@]/.test(c); });
      var want = ["'=HYPERLINK(\\"http://evil.example\\",\\"x\\")", "'-2+3", "'@SUM(1,2)", "'+cmd|calc", "'=1+1", "'@boss"];
      return { risky: risky, missing: want.filter(function (w) { return cells.indexOf(w) < 0; }), plain: cells.indexOf('Plain Person') >= 0 && cells.indexOf("'Plain Person") < 0, html: cells.some(function (c) { return c.indexOf('<img src=x') === 0; }) };`);
    check('crmsafe: CSV: cells starting with = + - @ get a leading apostrophe; normal cells unchanged', !cs.risky.length && !cs.missing.length && cs.plain, cs);
    check('crmsafe: nothing ran (no script from data), no console errors', !(await evaluate(`return (window.__xss || []).length;`)) && consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // Strict review of the CRM: 500 leads, contrast, tap targets, long text, focus, double taps, slow network,
  // an expired session while a box is open, Back with a box open, typed text kept, WhatsApp, RTL, touch.
  async crmaudit() {
    const errs0 = consoleErrors.length;
    // First run: an empty CRM says what to do.
    await crmOpen('', '#/');
    const empty = await evaluate(P + `return { card: !!$('#first-run'), add: !!$('#first-run a[href="#/new"]'), sample: !!$('#first-run a[href="#/settings"]') };`);
    check('crmaudit: empty CRM: Today shows a first-run card (add a lead / sample data)', empty.card && empty.add && empty.sample, empty);
    check('crmaudit: main is not one big live region (screen readers would re-read every redraw)', await evaluate(`return document.getElementById('app').getAttribute('aria-live') === null;`));

    // ---- 500 leads, 1500 calls, 1500 tasks, 100 deals; one lead with a very long name, car and notes.
    await crmOpen('&signedout=1');
    await evaluate(P + `
      var now = Date.now(), d = today, L = [], C = [], T = [], D = [], stages = ['new', 'contacted', 'visit', 'closed', 'lost'];
      for (var i = 0; i < 500; i++) {
        var id = 'b' + String(i).padStart(7, '0') + '-0000-4000-8000-000000000000', created = new Date(now - (i % 120) * 864e5 - i * 6e4).toISOString(), st = i === 0 ? 'new' : stages[i % 5];
        L.push({ id: id, created_at: created, updated_at: created, stage_changed_at: created,
          name: i === 0 ? 'Abdelrahman' + 'x'.repeat(69) : (i % 2 ? 'Lead number ' + i : 'مهتم رقم ' + i), phone: '0101' + String(1000000 + i).slice(-7), email: null,
          car_interest: i === 0 ? 'Mercedes-Benz EQS 580 4MATIC AMG Line Night Edition Exclusive Package Panoramic Burmester ' + 'Z'.repeat(40) : 'BYD Seal', budget: null,
          source: i % 4 ? 'walk_in' : 'website_contact', stage: st, lost_reason: st === 'lost' ? 'price' : null, assigned_to: i % 3 ? 'Nour' : null,
          notes: i === 0 ? 'Long note without breaks ' + 'N'.repeat(3000) : '', language: i % 2 ? 'en' : 'ar', next_followup_at: null, closed_at: st === 'closed' ? created : null, is_demo: false });
        for (var k = 0; k < 3; k++) C.push({ id: 'c' + i + '-' + k, lead_id: id, created_at: new Date(now - k * 864e5 - i * 1000).toISOString(), created_by: 'staff@example.com', kind: 'call',
          outcome: 'answered', notes: i === 0 && k === 0 ? 'W'.repeat(1900) : 'ok', next_action: null, next_date: null });
        for (var k2 = 0; k2 < 3; k2++) T.push({ id: 't' + i + '-' + k2, lead_id: id, created_at: created, kind: 'follow_up', due_date: addDays(d, (i % 7) - 3 + k2), done: k2 > 0, done_at: null, note: '', is_demo: false });
        if (st === 'closed' && D.length < 100) D.push({ id: 'd' + i, lead_id: id, created_at: created, deal_date: cday(created), salesperson: 'Nour', car_name: 'BYD Seal', amount: 1900000, notes: '', is_demo: false });
      }
      FAKE.db.crm_leads = L; FAKE.db.crm_calls = C; FAKE.db.crm_tasks = T; FAKE.db.crm_deals = D; FAKE.db.crm_settings = [];
      setv('#login-email', 'staff@example.com'); setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); }, 15000);
      return 1;`, 60000);
    const perf = await evaluate(P + `
      var timeNav = async function (h) { var t1 = 0, mo = new MutationObserver(function () { if (!t1) t1 = performance.now(); }); mo.observe($('#app'), { childList: true });
        var t0 = performance.now(); location.hash = h; await until(function () { return t1; }); mo.disconnect(); await wait(60); return Math.round(t1 - t0); };
      var out = {}, views = ['#/leads', '#/board', '#/clients', '#/reports', '#/settings', '#/lead/b0000007-0000-4000-8000-000000000000', '#/'];
      for (var i = 0; i < views.length; i++) out[views[i]] = await timeNav(views[i]);
      await go('#/leads');
      var t0 = performance.now(); ['L', 'Le', 'Lea', 'Lead', 'Lead ', 'Lead n'].forEach(function (v) { setv('#f-q', v); }); out.search6 = Math.round(performance.now() - t0);
      setv('#f-q', ''); t0 = performance.now(); setv('#f-show', 'overdue'); out.overdue = Math.round(performance.now() - t0);
      t0 = performance.now(); setv('#f-sort', 'next'); out.sortNext = Math.round(performance.now() - t0); setv('#f-show', ''); setv('#f-sort', 'newest');
      return out;`, 60000);
    const slowPerf = Object.entries(perf).filter(([k, v]) => k === 'search6' ? v > 300 : v > 250);
    check('crmaudit: 500 leads: every screen draws in under 250 ms, 6 search keystrokes under 300 ms', !slowPerf.length, perf);

    // ---- Contrast, tap targets and long text, desktop and 390 px, English and Arabic.
    const views = ['#/', '#/leads', '#/new', '#/lead/b0000000-0000-4000-8000-000000000000', '#/board', '#/clients', '#/reports', '#/settings'];
    for (const [w, mobile] of [[1280, false], [390, true]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
      for (const lang of ['en', 'ar']) {
        const r = await evaluate(P + AUDIT + `if (document.documentElement.lang !== '${lang}') { $('#lang').click(); await wait(250); }
          var out = {}, views = ${JSON.stringify(views)};
          for (var i = 0; i < views.length; i++) {
            await go(views[i]); await wait(80);
            $$('#app details').forEach(function (x) { x.open = true; }); await wait(30);
            var over = []; $$('#app *').forEach(function (el) { var b = el.getBoundingClientRect(); if (b.width && (b.right > window.innerWidth + 1 || b.left < -1)) over.push(el.tagName + '.' + String(el.className.baseVal === undefined ? el.className : el.className.baseVal).split(' ')[0]); });
            out[views[i]] = { wide: wide(), over: over.slice(0, 3), contrast: contrast(document.body).slice(0, 4), targets: targets(document.body).slice(0, 6) };
          }
          return out;`, 120000);
        const tag = (mobile ? '390' : 'desktop') + ' ' + lang;
        const pick = (k) => Object.entries(r).filter(([, v]) => k === 'wide' ? (!v.wide || v.over.length) : v[k].length).map(([view, v]) => [view, k === 'wide' ? v.over : v[k]]);
        check('crmaudit [' + tag + ']: long names, cars and notes: no sideways scroll on any screen', !pick('wide').length, pick('wide'));
        check('crmaudit [' + tag + ']: text contrast at least 4.5:1 (3:1 large) on every screen', !pick('contrast').length, pick('contrast'));
        check('crmaudit [' + tag + ']: tap targets at least 44 px (text links 24 px) on every screen', !pick('targets').length, pick('targets'));
      }
      const hint = await evaluate(P + `await go('#/board'); return $('#app .ad-hint').textContent;`);
      check('crmaudit [' + (mobile ? '390 touch' : 'desktop') + ']: board hint fits the device (no "drag" on touch)', mobile ? !/drag|اسحب/i.test(hint) : /drag|اسحب/i.test(hint), hint);
      if ((await evaluate(`return document.documentElement.lang;`)) === 'ar') await evaluate(P + `$('#lang').click(); await wait(200); return 1;`);
    }
    await send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    // ---- RTL arrows, focus after navigation and after a one-tap action.
    const arrows = await evaluate(P + `$('#lang').click(); await wait(200); await go('#/lead/b0000005-0000-4000-8000-000000000000'); var ar = $('.ad-back').textContent.trim().charAt(0);
      $('#lang').click(); await wait(200); var en = $('.ad-back').textContent.trim().charAt(0); return { ar: ar, en: en, lang: document.documentElement.lang };`);
    check('crmaudit: back arrow points the right way in English and Arabic', arrows.en === '←' && arrows.ar === '→' && arrows.lang === 'en', arrows);
    const focus = await evaluate(P + `await go('#/'); $('#tabs a[href="#/board"]').click(); await until(function () { return $('.crm-board'); }); await wait(150);
      var nav = document.activeElement && document.activeElement.tagName === 'H1';
      await go('#/'); var b = $('#due [data-act=task-done]'); var id = b.dataset.id; b.focus(); b.click();
      await until(function () { return !$('#due [data-act=task-done][data-id="' + id + '"]'); }); await wait(200);
      var a = document.activeElement; return { nav: nav, after: a ? a.tagName + '.' + a.className + ' ' + (a.dataset.act || '') : null, inApp: !!(a && a !== document.body && $('#app').contains(a)) };`);
    check('crmaudit: focus moves to the page heading after navigating, and stays in the list after Done', focus.nav && focus.inApp, focus);

    // ---- Double tap on a slow network: one change only.
    const dbl = await evaluate(P + `FAKE.latencyMs = 500; var l = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'new' && x.id !== 'b0000000-0000-4000-8000-000000000000'; })[0];
      await go('#/lead/' + l.id); var n0 = FAKE.log.filter(function (x) { return x === 'update crm_leads'; }).length;
      var b = $('[data-act=stage][data-stage=contacted]'); b.click(); b.click(); await wait(80); var b2 = $('[data-act=stage][data-stage=contacted]'); if (b2) b2.click();
      await until(function () { return FAKE.db.crm_leads.filter(function (x) { return x.id === l.id; })[0].stage === 'contacted'; }, 5000); await wait(1400);
      var n1 = FAKE.log.filter(function (x) { return x === 'update crm_leads'; }).length;
      await go('#/board'); var m = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'new' && x.id !== l.id; })[0]; var s = $('select[data-act=move][data-id="' + m.id + '"]');
      s.value = 'visit'; s.dispatchEvent(new Event('change', { bubbles: true })); var s2 = $('select[data-act=move][data-id="' + m.id + '"]'); s2.value = 'visit'; s2.dispatchEvent(new Event('change', { bubbles: true }));
      await until(function () { return FAKE.db.crm_leads.filter(function (x) { return x.id === m.id; })[0].stage === 'visit'; }, 5000); await wait(1400);
      var n2 = FAKE.log.filter(function (x) { return x === 'update crm_leads'; }).length; FAKE.latencyMs = 80;
      return { stageUpdates: n1 - n0, moveUpdates: n2 - n1 };`, 30000);
    check('crmaudit: slow network: double tap on a stage or Move to changes the lead once', dbl.stageUpdates === 1 && dbl.moveUpdates === 1, dbl);

    // ---- Typed text is kept when the page redraws (a task marked done on the same lead).
    const keep = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return FAKE.db.crm_tasks.some(function (k) { return k.lead_id === x.id && !k.done; }) && x.stage === 'contacted'; })[0];
      await go('#/lead/' + l.id); var f = $('#log-form'); setv(f.elements.notes, 'Half-typed call note'); f.querySelector('input[name=outcome][value=interested]').click();
      $('#lead-tasks [data-act=task-done]').click(); await until(function () { return /done/i.test($('#toast').textContent) && !$('#toast').hidden; }); await wait(300);
      var g = $('#log-form'); var r = { notes: g.elements.notes.value, outcome: (g.querySelector('input[name=outcome]:checked') || {}).value };
      location.hash = '#/board'; await until(function () { return $('#ask[open]'); }, 2000); r.asked = !!$('#ask[open]'); if (r.asked) $('#ask [value=yes]').click(); await wait(300); return r;`);
    check('crmaudit: half-typed call note survives a redraw, and leaving still asks first', keep.notes === 'Half-typed call note' && keep.outcome === 'interested' && keep.asked, keep);

    // ---- An expired token (laptop woke up): refreshed and saved once. A sign-in that really ended: the box keeps the text.
    const exp = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'visit'; })[0]; await go('#/lead/' + l.id);
      var n0 = FAKE.db.crm_calls.length; FAKE.expireOnce = true; var f = $('#log-form'); setv(f.elements.notes, 'Saved after sleep'); f.querySelector('input[name=outcome][value=answered]').click(); $('#log-save').click();
      await until(function () { return FAKE.db.crm_calls.length > n0 && !$('#log-save').disabled; }, 6000); await wait(300);
      var r = { saved: FAKE.db.crm_calls.filter(function (c) { return c.notes === 'Saved after sleep'; }).length, refreshed: FAKE.log.indexOf('refresh') >= 0, err: !$('#log-error').hidden ? $('#log-error').textContent : '' };
      FAKE.refreshFails = true; FAKE.expireOnce = true; var d0 = FAKE.db.crm_deals.length;
      $('[data-act=stage][data-stage=closed]').click(); await until(function () { return $('#box[open]'); }); setv($('#box input[name=amount]'), '1500000'); setv($('#box input[name=car_name]'), 'Typed car name'); $('#box-yes').click();
      await until(function () { return !$('#box-error').hidden; }, 6000); FAKE.emitAuth('SIGNED_OUT'); await wait(300);
      r.boxOpen = !!$('#box[open]'); r.boxErr = $('#box-error').textContent; r.kept = $('#box input[name=car_name]').value; r.deals = FAKE.db.crm_deals.length - d0; r.loginUnder = !!$('#login-form');
      $('#box [data-box=cancel]').click(); await wait(300); r.loginAfter = !!$('#login-form');
      FAKE.refreshFails = false; setv('#login-email', 'staff@example.com'); setv('#login-pass', 'right'); $('#login-btn').click(); await until(function () { return $('.crm-stats'); }, 15000);
      return r;`, 40000);
    check('crmaudit: expired token is refreshed and the call is saved once, no error shown', exp.saved === 1 && exp.refreshed && !exp.err, exp);
    check('crmaudit: sign-in ended while a box is open: box stays with the typed text and a clear message; login after closing it',
      exp.boxOpen && exp.kept === 'Typed car name' && /sign/i.test(exp.boxErr) && !/refresh the page/i.test(exp.boxErr) && exp.deals === 0 && !exp.loginUnder && exp.loginAfter, exp);

    // ---- Back (Android back button) while a box is open closes the box and stays on the page.
    const back = await evaluate(P + `await go('#/board'); var l = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'contacted'; })[0]; await go('#/lead/' + l.id); var h = location.hash;
      $('[data-act=stage][data-stage=lost]').click(); await until(function () { return $('#box[open]'); }); history.back(); await wait(500);
      return { open: !!$('#box[open]'), same: location.hash === h, name: !!$('#lead-name') };`);
    check('crmaudit: Back while a box is open closes the box and stays on the lead', !back.open && back.same && back.name, back);

    // ---- WhatsApp: opens a new tab and leaves the CRM where it is; no duplicate ids with a box open.
    const wa = await evaluate(P + `var l = FAKE.db.crm_leads.filter(function (x) { return x.stage === 'visit'; })[1]; await go('#/lead/' + l.id);
      var calls = [], o = window.open; window.open = function (u, n, f) { calls.push(String(f || '')); return /noopener/.test(String(f || '')) ? null : { opener: window, closed: false }; };
      var unload = 0; window.addEventListener('beforeunload', function () { unload++; }, { once: true });
      $('[data-act=stage][data-stage=closed]').click(); await until(function () { return $('#box[open]'); });
      var ids = {}, dup = []; $$('[id]').forEach(function (e) { if (ids[e.id]) dup.push(e.id); ids[e.id] = 1; }); $('#box [data-box=cancel]').click(); await wait(150);
      $('[data-act=wa]').click(); await until(function () { return $('#box[open]'); }); $('#box-yes').click(); await wait(400); window.open = o;
      return { calls: calls, unload: unload, still: /crm\\.html/.test(location.href), dup: dup };`);
    check('crmaudit: WhatsApp opens once in a new tab and the CRM stays open', wa.calls.length === 1 && !wa.unload && wa.still, wa);
    check('crmaudit: no duplicate ids on the lead page with a box open', !wa.dup.length, wa.dup);
    check('crmaudit: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // Car page "Ask for today's price": a small box for name and mobile, the CRM gets the enquiry (submit_lead, website_car),
  // then WhatsApp opens with the usual message. Never blocked by the CRM, honeypot, remembered details, keyboard, EN/AR, 390 px.
  async pricebox() {
    const errs0 = consoleErrors.length;
    // window.open stub that behaves like Chrome: with "noopener" the result is null even though a tab opened.
    const STUB = `window.__open = []; window.open = function (u, n, f) { window.__open.push({ u: String(u), f: String(f || '') }); return /noopener/.test(String(f || '')) ? null : { opener: window, closed: false }; };
      window.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[href^="https://wa.me"], a[href^="https://api.whatsapp"]'); if (a) e.preventDefault(); }, true);`;
    const carPage = async (slug, lang, w = 1280, mobile = false) => {
      await page('car', '?slug=' + slug + (lang === 'ar' ? '&lang=ar' : ''), `document.querySelector('.car-name, .state')`, w, mobile);
      await evaluate(STUB + 'return 1;');
    };

    // Which buttons get the box: only "today's price" (no price, not sold).
    const which = {};
    for (const slug of ['zeekr-001', 'byd-seal', 'tesla-model-y']) {
      await carPage(slug, 'en');
      which[slug] = await evaluate(`return document.querySelectorAll('.js-price-ask').length;`);
    }
    check('pricebox: "today\'s price" and, on sold cars, "similar cars" open the box; a priced car keeps its plain WhatsApp button', which['zeekr-001'] >= 1 && which['byd-seal'] === 0 && which['tesla-model-y'] >= 1, which);

    await carPage('zeekr-001', 'en');
    const open1 = await evaluate(P + `localStorage.removeItem('sl_price_box'); var b = document.querySelector('#panel-box .js-price-ask'), href = b.href;
      var main = document.querySelector('main').getBoundingClientRect(), h = document.documentElement.scrollHeight, y = window.scrollY;
      b.focus(); b.click(); await wait(150);
      var d = $('#price-box'), m2 = document.querySelector('main').getBoundingClientRect();
      var labelled = ['pb-name', 'pb-phone'].every(function (id) { return $('#' + id).labels.length === 1 && $('#' + id).labels[0].textContent.trim().length > 2; });
      return { open: !!(d && d.open), modal: d && d.matches(':modal'), title: $('#pb-title').textContent, car: $('#pb-car').textContent, focus: document.activeElement.id,
        shift: Math.abs(m2.top - main.top) + Math.abs(m2.height - main.height) + Math.abs(document.documentElement.scrollHeight - h) + Math.abs(window.scrollY - y),
        labelledby: d.getAttribute('aria-labelledby'), describedby: d.getAttribute('aria-describedby'), labelled: labelled, opened: window.__open.length,
        skip: $('#pb-skip').href === href, href: href, rpc: (FAKE.rpcCalls || []).length };`);
    check('pricebox: pressing "Ask for today\'s price" opens a modal box, nothing opened or sent yet', open1.open && open1.modal && open1.opened === 0 && open1.rpc === 0, open1);
    check('pricebox: box names the car, focus on the name field, labelled for screen readers', open1.title === 'Get today’s price' && /Zeekr 001/.test(open1.car) && open1.focus === 'pb-name' &&
      open1.labelledby === 'pb-title' && open1.describedby === 'pb-hint' && open1.labelled, open1);
    check('pricebox: no layout shift when the box opens', open1.shift === 0, open1.shift);
    check('pricebox: "Skip, open WhatsApp" is the usual WhatsApp link', open1.skip && /wa\.me/.test(open1.href) && /today/.test(decodeURIComponent(open1.href)), open1.href);

    const val = await evaluate(P + `$('#pb-send').click(); await wait(80); var r = { e1: $('#pb-name-err').textContent, inv1: $('#pb-name').getAttribute('aria-invalid'), f1: document.activeElement.id, desc: $('#pb-name').getAttribute('aria-describedby') };
      setv('#pb-name', 'Test Visitor'); setv('#pb-phone', '12345'); $('#pb-send').click(); await wait(80);
      r.e2 = $('#pb-phone-err').textContent; r.f2 = document.activeElement.id; r.nameErrGone = $('#pb-name-err').hidden;
      setv('#pb-phone', '+44 20 7946 0000'); $('#pb-send').click(); await wait(80); r.e3 = !$('#pb-phone-err').hidden;
      r.rpc = (FAKE.rpcCalls || []).length; r.opened = window.__open.length; r.open = $('#price-box').open; return r;`);
    check('pricebox: empty name: plain message, field marked and focused', /name/i.test(val.e1) && val.inv1 === 'true' && val.f1 === 'pb-name' && val.desc === 'pb-name-err', val);
    check('pricebox: not an Egyptian mobile (short, or a UK number): plain message, nothing sent', /Egyptian mobile/.test(val.e2) && val.f2 === 'pb-phone' && val.nameErrGone && val.e3 && val.rpc === 0 && val.opened === 0 && val.open, val);

    const ok = await evaluate(P + `FAKE.latencyMs = 20; setv('#pb-phone', '٠١٠ ١٢٣٤ ٥٦٧٨'); $('#pb-send').click(); var sync = window.__open.length; await wait(300);
      var c = (FAKE.rpcCalls || []).slice(-1)[0] || {}; var lead = (FAKE.db.crm_leads || []).slice(-1)[0] || {};
      return { args: c.args, fn: c.fn, opened: window.__open, closed: !$('#price-box').open, sync: sync, lead: { phone: lead.phone, source: lead.source, car: lead.car_interest },
        saved: JSON.parse(localStorage.getItem('sl_price_box') || 'null') };`);
    check('pricebox: valid (Arabic digits): submit_lead with website_car, the car, the normalised mobile, English', ok.fn === 'submit_lead' && ok.args && ok.args.p_source === 'website_car' &&
      ok.args.p_car_interest === 'Zeekr 001 2025' && ok.args.p_phone === '01012345678' && ok.args.p_name === 'Test Visitor' && ok.args.p_language === 'en' && ok.args.p_website === '' &&
      ok.lead.source === 'website_car' && ok.lead.phone === '01012345678', ok);
    check('pricebox: WhatsApp opens once, straight from the tap, with the usual message; box closes', ok.opened.length === 1 && ok.opened[0].u === open1.href && !/noopener/.test(ok.opened[0].f) && ok.closed && ok.sync === 1, ok);
    check('pricebox: name and number remembered on this device', ok.saved && ok.saved.name === 'Test Visitor' && ok.saved.phone === '٠١٠ ١٢٣٤ ٥٦٧٨', ok.saved);

    // Next visit: filled in; the CRM is down and slow: WhatsApp still opens at once and no error is shown.
    await carPage('zeekr-001', 'en');
    const down = await evaluate(P + `FAKE.failRpc = 'network'; FAKE.latencyMs = 5000; document.querySelector('#panel-box .js-price-ask').click(); await wait(150);
      var r = { name: $('#pb-name').value, phone: $('#pb-phone').value, focus: document.activeElement.id };
      $('#pb-send').click(); r.sync = window.__open.length; await wait(200);
      r.opened = window.__open.length; r.closed = !$('#price-box').open; r.text = document.body.innerText; r.rpc = (FAKE.rpcCalls || []).length; return r;`);
    check('pricebox: next time the name and number are filled in (focus goes to Continue)', down.name === 'Test Visitor' && down.phone === '٠١٠ ١٢٣٤ ٥٦٧٨' && down.focus === 'pb-send', down);
    check('pricebox: CRM down and slow: WhatsApp still opens at once, no CRM error anywhere', down.rpc === 1 && down.opened === 1 && down.sync === 1 && down.closed && !/error|failed|server|خطأ/i.test(down.text), { rpc: down.rpc, opened: down.opened, sync: down.sync });

    // Honeypot filled (a robot): nothing sent to the CRM, WhatsApp as usual. Skip link: nothing sent, box closes.
    await carPage('zeekr-001', 'en');
    const trap = await evaluate(P + `document.querySelector('#panel-box .js-price-ask').click(); await wait(100); $('#pb-website').value = 'http://spam.example'; $('#pb-send').click(); await wait(200);
      var r = { rpc: (FAKE.rpcCalls || []).length, opened: window.__open.length, hidden: (function (x) { var b = x.getBoundingClientRect(); return b.bottom < 0 || b.width <= 1; })($('#pb-website')),
        tab: $('#pb-website').tabIndex, aria: $('#pb-website').closest('[aria-hidden="true"]') !== null };
      $('#pb-website').value = ''; document.querySelector('#panel-box .js-price-ask').click(); await wait(100); $('#pb-skip').click(); await wait(150);
      r.afterSkip = (FAKE.rpcCalls || []).length; r.skipClosed = !$('#price-box').open; return r;`);
    check('pricebox: hidden honeypot like the contact form: filled = nothing sent, WhatsApp still opens', trap.rpc === 0 && trap.opened === 1 && trap.hidden && trap.tab === -1 && trap.aria, trap);
    check('pricebox: "Skip, open WhatsApp" sends nothing and closes the box', trap.afterSkip === 0 && trap.skipClosed, trap);

    // Keyboard: Escape and the close button close it, focus goes back to the button; every control reachable; targets and contrast.
    const kb = await evaluate(P + AUDIT + `var b = document.querySelector('#panel-box .js-price-ask'); b.focus(); b.click(); await wait(100);
      var foc = Array.prototype.filter.call($('#price-box').querySelectorAll('a, button, input'), function (x) { return x.tabIndex >= 0 && x.getClientRects().length; }).map(function (x) { return x.id; });
      var tg = targets($('#price-box')), ct = contrast($('#price-box'));
      $('#price-box').dispatchEvent(new Event('cancel')); $('#price-box').close(); await wait(100); var back1 = document.activeElement === b;
      b.click(); await wait(100); $('#pb-close').click(); await wait(100); var back2 = document.activeElement === b;
      return { foc: foc, tg: tg, ct: ct, back1: back1, back2: back2, closeLabel: $('#pb-close').getAttribute('aria-label') };`);
    check('pricebox: keyboard reaches close, name, mobile, Continue and Skip; focus returns to the button', ['pb-close', 'pb-name', 'pb-phone', 'pb-send', 'pb-skip'].every((id) => kb.foc.includes(id)) &&
      kb.back1 && kb.back2 && kb.closeLabel === 'Close', kb);
    check('pricebox: tap targets 44 px and text contrast in the box', !kb.tg.length && !kb.ct.length, { tg: kb.tg, ct: kb.ct });

    // Sold car: "Ask about similar cars" uses the same box (website_car, the car, a note for the staff), same Skip and never-blocking rules.
    await carPage('tesla-model-y', 'en');
    const sold = await evaluate(P + `localStorage.setItem('sl_price_box', JSON.stringify({ name: 'Sold Car Fan', phone: '01222333444' }));
      var b = document.querySelector('#panel-box .ask-similar'); var href = b.href; b.click(); await wait(150);
      var r = { open: $('#price-box').open, title: $('#pb-title').textContent, hint: $('#pb-hint').textContent, car: $('#pb-car').textContent, skip: $('#pb-skip').href === href, href: href };
      FAKE.failRpc = 'network'; FAKE.latencyMs = 5000; $('#pb-send').click(); r.sync = window.__open.length; await wait(200);
      var c = (FAKE.rpcCalls || []).slice(-1)[0] || { args: {} }; r.args = c.args; r.opened = window.__open.map(function (o) { return o.u; }); r.closed = !$('#price-box').open;
      r.text = document.body.innerText; return r;`);
    check('pricebox: sold car: "Ask about similar cars" opens the same box with its own words and the Skip link', sold.open && sold.title === 'Ask about similar cars' && /sold/.test(sold.hint) &&
      /Tesla Model Y/.test(sold.car) && sold.skip && /similar%20cars/.test(sold.href), sold);
    check('pricebox: sold car: website_car, the car name and a staff note; CRM down: the similar-cars WhatsApp opens at once', sold.args.p_source === 'website_car' &&
      sold.args.p_car_interest === 'Tesla Model Y 2025 – White' && /similar cars/.test(sold.args.p_notes || '') && sold.args.p_phone === '01222333444' &&
      sold.sync === 1 && sold.opened.length === 1 && sold.opened[0] === sold.href && sold.closed && !/error|failed/i.test(sold.text), { args: sold.args, opened: sold.opened, sync: sold.sync, closed: sold.closed });

    // A chosen colour goes into the CRM car name.
    await carPage('mercedes-eqs-edition-1', 'en');
    const col = await evaluate(P + `localStorage.setItem('sl_price_box', JSON.stringify({ name: 'Colour Test', phone: '01111111111' })); var b = document.querySelector('#panel-box .js-price-ask');
      if (!b) return { none: true }; b.click(); await wait(100); var car = $('#pb-car').textContent; $('#pb-send').click(); await wait(200);
      var c = (FAKE.rpcCalls || []).slice(-1)[0] || { args: {} }; return { car: car, sent: c.args.p_car_interest };`);
    check('pricebox: brand, model, trim, year and the chosen colour go to the CRM', col.sent === 'Mercedes EQS Edition 1 2025 – White' && col.car === col.sent, col);

    // Arabic and a 390 px phone: words, RTL, errors, the phone bar's button, the box fits.
    await carPage('zeekr-001', 'ar', 390, true);
    const ar = await evaluate(P + AUDIT + `localStorage.removeItem('sl_price_box'); window.scrollTo(0, document.documentElement.scrollHeight); await wait(400);
      var bar = document.querySelector('#car-sticky.show .js-price-ask'); var viaBar = !!bar; (bar || document.querySelector('#panel-box .js-price-ask')).click(); await wait(150);
      var d = $('#price-box').getBoundingClientRect();
      setv('#pb-name', 'زائر تجربة'); setv('#pb-phone', '0101'); $('#pb-send').click(); await wait(80);
      var r = { viaBar: viaBar, title: $('#pb-title').textContent, send: $('#pb-send').textContent.trim(), skip: $('#pb-skip').textContent, err: $('#pb-phone-err').textContent, dir: document.documentElement.dir,
        fits: d.left >= 0 && d.right <= window.innerWidth && d.width >= 300, wide: wide(), tg: targets($('#price-box')), ct: contrast($('#price-box')), skipHref: decodeURIComponent($('#pb-skip').href) };
      setv('#pb-phone', '+20 115 555 1234'); $('#pb-send').click(); await wait(200); var c = (FAKE.rpcCalls || []).slice(-1)[0] || { args: {} };
      r.phone = c.args.p_phone; r.lang = c.args.p_language; r.opened = window.__open.length; return r;`);
    await evaluate(P + `window.scrollTo(0, 0); await wait(100); document.querySelector('#panel-box .js-price-ask').click(); await wait(150); return 1;`);
    await shot('pricebox-phone-ar', 'body');
    await evaluate(P + `$('#pb-close').click(); await wait(100); return 1;`);
    check('pricebox [ar 390]: Arabic words, RTL, Egyptian error message', ar.title === 'اعرف سعر النهارده' && ar.send === 'كمّل على واتساب' && ar.skip === 'تخطّى، افتح واتساب' && /مصري/.test(ar.err) && ar.dir === 'rtl', ar);
    check('pricebox [ar 390]: the phone bar\'s button opens it too; the box fits, no sideways scroll, 44 px targets, contrast', ar.viaBar && ar.fits && ar.wide && !ar.tg.length && !ar.ct.length, ar);
    check('pricebox [ar 390]: +20 number normalised, Arabic lead, Arabic WhatsApp message', ar.phone === '01155551234' && ar.lang === 'ar' && ar.opened === 1 && /النهارده/.test(ar.skipHref), ar);

    // English on a phone, for the picture.
    await carPage('zeekr-001', 'en', 390, true);
    await evaluate(P + `document.querySelector('#panel-box .js-price-ask').click(); await wait(150); return 1;`);
    await shot('pricebox-phone-en', 'body');
    check('pricebox: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // The contact form keeps the enquiry in the CRM (submit_lead) and still opens WhatsApp, whatever happens.
  async forms() {
    const errs0 = consoleErrors.length;
    const ready = `document.querySelector('#cf-submit-box button') && document.querySelector('#cf-car').options.length > 1`;
    const fill = (name, phone, extra = '') => P + `window.__opened = window.__opened || []; window.open = function (u) { __opened.push(u); return {}; };
      setv('#cf-name', ${JSON.stringify(name)}); setv('#cf-phone', ${JSON.stringify(phone)}); ${extra}
      var n0 = (FAKE.rpcCalls || []).length, o0 = __opened.length, t0 = performance.now();
      $('#cf-submit-box button').click(); var openMs = __opened.length > o0 ? performance.now() - t0 : -1;
      await until(function () { return __opened.length > o0; }); await wait(400);
      var c = (FAKE.rpcCalls || [])[n0];
      return { car: window.__car, notes: (FAKE.db.crm_calls || []).length, opened: __opened[__opened.length - 1] || '', openedNow: openMs >= 0, calls: (FAKE.rpcCalls || []).length - n0, fn: c && c.fn, args: c && c.args,
        leads: (FAKE.db.crm_leads || []).map(function (l) { return [l.name, l.phone, l.source, l.car_interest, l.language]; }),
        errors: $$('.field-error:not([hidden])').length, toast: $$('.toast:not([hidden]), [role=alert]:not([hidden])').map(function (x) { return x.textContent.trim(); }).filter(Boolean) };`;
    await page('contact', '', ready);
    const hp = await evaluate(P + `var i = $('#cf-website'), w = i.closest('[aria-hidden]'), b = i.getBoundingClientRect();
      return { exists: !!i, hidden: w && w.getAttribute('aria-hidden') === 'true', tab: i.tabIndex, off: b.bottom <= 0, empty: i.value === '' };`);
    check('forms: honeypot field is hidden, off-screen, aria-hidden, not tabbable', hp.exists && hp.hidden && hp.tab === -1 && hp.off && hp.empty, hp);
    const r1 = await evaluate(fill('Website Visitor', '0111 222 3333', `var car = $('#cf-car'); car.selectedIndex = 1; car.dispatchEvent(new Event('change', { bubbles: true })); window.__car = car.options[1].textContent;`));
    check('forms: submit calls submit_lead with name, phone, car, source and language', r1.fn === 'submit_lead' && r1.args.p_name === 'Website Visitor' && r1.args.p_phone === '0111 222 3333' &&
      r1.args.p_car_interest === r1.car && r1.args.p_source === 'website_contact' && r1.args.p_language === 'en' && r1.args.p_website === '', r1);
    check('forms: WhatsApp opens at once, as before', r1.openedNow && /^https:\/\/wa\.me\/201000000000\?text=/.test(r1.opened) && /Website%20Visitor/.test(r1.opened), r1.opened);
    check('forms: the lead is in the CRM (phone normalised)', r1.leads.length === 1 && r1.leads[0][1] === '01112223333' && r1.leads[0][2] === 'website_contact', r1.leads);
    const r2 = await evaluate(fill('Website Visitor', '01112223333'));
    check('forms: the same phone again adds a note, not a second lead', r2.calls === 1 && r2.leads.length === 1 && r2.notes === 1, r2);
    const r3 = await evaluate(`FAKE.failRpc = 'network'; return 1;`).then(() => evaluate(fill('Second Visitor', '01223334444')));
    check('forms: CRM save fails: WhatsApp still opens, no error for the visitor', r3.calls === 1 && r3.openedNow && /^https:\/\/wa\.me\//.test(r3.opened) && r3.errors === 0 && !r3.toast.length && r3.leads.length === 1, r3);
    const r4 = await evaluate(`FAKE.failRpc = null; return 1;`).then(() => evaluate(fill('Robot', '01556667777', `document.getElementById('cf-website').value = 'http://spam.example';`)));
    check('forms: honeypot filled: nothing sent to the CRM, WhatsApp opens', r4.calls === 0 && r4.openedNow && r4.leads.length === 1, r4);
    await page('contact', '?car=byd-seal', ready);
    const r5 = await evaluate(P + `SL.setLang('ar'); await wait(200); return 1;`).then(() => evaluate(fill('زائر الموقع', '01009998888')));
    check('forms: from a car link: source website_car, the car, Arabic', r5.args && r5.args.p_source === 'website_car' && /BYD Seal/.test(r5.args.p_car_interest || '') && r5.args.p_language === 'ar' && r5.leads.length === 1 && r5.leads[0][4] === 'ar', r5);
    const r6 = await evaluate(P + `setv('#cf-name', 'X'); $('#cf-submit-box button').click(); await wait(300); return { calls: (FAKE.rpcCalls || []).length, err: $$('.field-error:not([hidden])').length };`);
    check('forms: invalid form: nothing sent, field errors shown', r6.calls === 1 && r6.err > 0, r6);
    await page('contact', '', ready, 390, true);
    const ph = await evaluate(P + `SL.setLang('ar'); await wait(200); var a = wide(); SL.setLang('en'); await wait(200); return { ar: a, en: wide() };`);
    check('forms: contact page at 390 px: no sideways scroll (EN and AR)', ph.ar && ph.en, ph);
    // Like real Chrome: window.open with "noopener" returns null even though the tab opened. The page must stay put.
    await page('contact', '', ready);
    const stay = await evaluate(P + `window.__o = []; window.open = function (u, n, f) { __o.push(String(f || '')); return /noopener/.test(String(f || '')) ? null : { opener: window }; };
      var left = 0; window.addEventListener('beforeunload', function () { left++; });
      var here = location.href, n0 = (FAKE.rpcCalls || []).length;
      setv('#cf-name', 'Stay Visitor'); setv('#cf-phone', '01001112222'); $('#cf-submit-box button').click(); var sync = __o.length;
      await wait(1800);
      return { opens: __o, sync: sync, left: left, same: location.href === here, rpc: (FAKE.rpcCalls || []).length - n0,
        lead: (FAKE.db.crm_leads || []).some(function (l) { return l.phone === '01001112222'; }), name: $('#cf-name').value };`);
    check('forms: WhatsApp opens once in a new tab and the contact page stays (no second trip to WhatsApp)', stay.opens.length === 1 && !/noopener/.test(stay.opens[0]) && stay.sync === 1 &&
      stay.left === 0 && stay.same && stay.rpc === 1 && stay.lead && stay.name === 'Stay Visitor', stay);
    check('forms: no console errors or warnings', consoleErrors.length === errs0, consoleErrors.slice(errs0));
  },

  // Uploaded video files (WebM / MP4): admin (choose, progress, preview, save, too big, wrong type, before the migration,
  // replace, remove, delete car) and the public site (file plays in the modal with the car's photo as poster, links as before).
  async vfile() {
    const CAR = 'c0000000-0000-4000-8000-000000000077';
    const VH = `
      var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      async function until(fn, ms) { for (var i = 0; i < (ms || 8000) / 50; i++) { var v = fn(); if (v) return v; await wait(50); } return null; }
      // A real, small WebM (canvas + MediaRecorder); a WebM-typed blob if the recorder is not there.
      async function webm(name) {
        try {
          var c = document.createElement('canvas'); c.width = 160; c.height = 90; var x = c.getContext('2d');
          var rec = new MediaRecorder(c.captureStream(15), { mimeType: 'video/webm' }), parts = [], n = 0;
          rec.ondataavailable = function (e) { if (e.data.size) parts.push(e.data); };
          var stop = new Promise(function (r) { rec.onstop = r; });
          rec.start(100);
          var t = setInterval(function () { x.fillStyle = 'hsl(' + (n++ * 40) + ',60%,50%)'; x.fillRect(0, 0, 160, 90); }, 60);
          await wait(700); clearInterval(t); rec.stop(); await stop;
          var b = new Blob(parts, { type: 'video/webm' });
          if (b.size > 0) return { file: new File([b], name, { type: 'video/webm' }), real: true };
        } catch (e) {}
        return { file: new File([new Uint8Array(30000)], name, { type: 'video/webm' }), real: false };
      }
      function choose(file) {
        var inp = document.querySelector('#vfile input[data-vfile]'); var dt = new DataTransfer(); dt.items.add(file);
        inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      function vrows() { return FAKE.db.car_videos.filter(function (v) { return v.car_id === '${CAR}'; }); }
      function errText() { var e = document.getElementById('vfile-error'); return e && !e.hidden ? e.textContent : (document.querySelector('#vfile .ad-error') || {}).textContent || ''; }
      async function yes() { await until(function () { return document.querySelector('#ask[open] button[value="yes"]'); }); document.querySelector('#ask[open] button[value="yes"]').click(); }`;

    for (const [w, h, mobile, tag] of [[1280, 900, false, 'vfile'], [390, 844, true, 'vfile 390']]) {
      await open('#/new', w, h, mobile);
      await evaluate(`
        FAKE.db.cars.push({ id: '${CAR}', slug: 'avatr-12-v', brand: 'Avatr', model: '12', year: 2025, energy_type: 'EV', status: 'in_stock', is_published: true, sort_order: 1 });
        FAKE.db.car_photos.push({ id: 'ph77', car_id: '${CAR}', color_id: null, storage_path: 'cars/${CAR}/general/1.webp', sort_order: 0 });
        FAKE.files['cars/${CAR}/general/1.webp'] = { size: 1000, type: 'image/webp' };
        location.hash = '#/car/${CAR}'; return 1;`);
      await sleep(1500);
      const lay = await evaluate(VH + `
        var more = document.getElementById('more-opts'); if (more) more.open = true;
        var box = await until(function () { return document.getElementById('vfile'); });
        var form = box && box.nextElementSibling, link = form && form.querySelector('#v-url');
        return { box: !!box, aboveLink: !!form && form.classList.contains('ad-video-form') && form.querySelector('.ad-field input') === link,
          btn: (box.querySelector('label.btn') || {}).textContent, accept: box.querySelector('input[data-vfile]').getAttribute('accept'),
          label: box.querySelector('.ad-vfile-label').textContent, drop: box.hasAttribute('data-vdrop') };`);
      check(tag + ': "Choose video file" box directly above the video link', lay.box && lay.aboveLink && lay.btn === 'Choose video file' && lay.drop, lay);
      check(tag + ': accepts WebM and MP4, says the 50 MB limit (EN + AR)', /video\/webm/.test(lay.accept) && /video\/mp4/.test(lay.accept) && /50 MB/.test(lay.label) && /ميجا/.test(lay.label), lay);

      // Too big (51 MB): refused at once with a clear message in English and Arabic; nothing uploaded.
      const big = await evaluate(VH + `
        var n0 = (FAKE.xhrUploads || []).length;
        choose(new File([new Uint8Array(51 * 1024 * 1024)], 'huge.webm', { type: 'video/webm' }));
        await wait(200);
        return { msg: errText(), uploads: (FAKE.xhrUploads || []).length - n0, rows: vrows().length };`);
      check(tag + ': a too-large file is refused (EN + AR), nothing uploaded', /51\.0 MB|51 MB/.test(big.msg) && /limit is 50 MB/.test(big.msg) && /الحد الأقصى 50 ميجا/.test(big.msg) && big.uploads === 0 && big.rows === 0, big);
      const wrong = await evaluate(VH + `
        choose(new File(['hello'], 'notes.txt', { type: 'text/plain' })); await wait(150);
        return { msg: errText(), uploads: (FAKE.xhrUploads || []).length };`);
      check(tag + ': a file that is not WebM/MP4 is refused', /WebM or MP4/.test(wrong.msg) && /WebM أو MP4/.test(wrong.msg) && wrong.uploads === 0, wrong);

      // A small WebM: name, size, progress, local preview; then saved (row + file in car-videos), poster = first photo.
      const up = await evaluate(VH + `
        FAKE.uploadKBps = 15;
        var v = await webm('walkaround.webm'); window.__vf = v;
        choose(v.file);
        await until(function () { var b = document.getElementById('vfile-bar'); return b && b.value > 0; }, 6000);
        var item = document.querySelector('#vfile [data-vjob]');
        var during = item ? { name: item.querySelector('.ad-vfile-name').textContent, size: item.querySelector('.ad-vfile-size').textContent,
          bar: !!document.getElementById('vfile-bar'), pct: document.getElementById('vfile-pct').textContent,
          player: !!item.querySelector('video[controls][playsinline]'), local: /^blob:/.test(item.querySelector('video').src),
          remove: !!item.querySelector('[data-act="vfile-cancel"]') } : null;
        await until(function () { return vrows().length === 1 && document.querySelector('#vfile [data-vsaved]'); }, 15000);
        FAKE.uploadKBps = 4000;
        var r = vrows()[0] || {}, x = (FAKE.xhrUploads || []).slice(-1)[0] || {};
        var saved = document.querySelector('#vfile [data-vsaved]'), vid = saved && saved.querySelector('video');
        return { real: v.real, bytes: v.file.size, during: during, row: r, file: FAKE.files[r.storage_path] || null, xhr: x,
          saved: saved ? { name: saved.querySelector('.ad-vfile-name').textContent, size: saved.querySelector('.ad-vfile-size').textContent,
            poster: vid.getAttribute('poster') || '', controls: vid.hasAttribute('controls'), remove: !!saved.querySelector('[data-act="del-video"]') } : null,
          links: document.querySelectorAll('#videos .ad-video').length, wide: document.documentElement.scrollWidth <= window.innerWidth };`, 40000);
      console.log('vfile upload', JSON.stringify({ real: up.real, bytes: up.bytes, path: up.row.storage_path }));
      check(tag + ': while uploading: file name, size, progress bar, local preview, Remove', !!up.during && up.during.name === 'walkaround.webm' && /KB|MB/.test(up.during.size) &&
        up.during.bar && /Uploading… \d+%/.test(up.during.pct) && up.during.player && up.during.local && up.during.remove, up.during);
      check(tag + ': saved in car_videos with storage_path cars/<id>/videos/<time>-<random>.webm and the public url', new RegExp('^cars/' + CAR + '/videos/\\d{13}-[a-z0-9]{1,8}\\.webm$').test(up.row.storage_path || '') &&
        /\/storage\/v1\/object\/public\/car-videos\//.test(up.row.url || '') && (up.row.url || '').endsWith(up.row.storage_path), up.row);
      check(tag + ': the file is in the car-videos bucket, as video/webm, signed in', !!up.file && up.file.bucket === 'car-videos' && up.file.type === 'video/webm' && up.xhr.auth && up.xhr.upsert === 'false', [up.file, up.xhr]);
      check(tag + ': saved file shows a player (poster = first photo), name, size, Remove; not in the link list', !!up.saved && up.saved.controls && /general\/1\.webp/.test(up.saved.poster) &&
        /\.webm$/.test(up.saved.name) && /KB|MB/.test(up.saved.size) && up.saved.remove && up.links === 0, up.saved);
      check(tag + ': no sideways scroll', up.wide);
      await shot(mobile ? 'vfile-admin-390' : 'vfile-admin', '#vfile');

      // Before the migration (no storage_path column): a new file replaces the old one; the row is saved without the column.
      const pre = await evaluate(VH + `
        FAKE.noStoragePathColumn = true;
        var old = vrows()[0];
        choose((await webm('second.webm')).file);
        await until(function () { return vrows().length === 1 && vrows()[0].id !== old.id && document.querySelector('#vfile [data-vsaved]') && !document.querySelector('#vfile [data-vjob]'); }, 15000);
        var r = vrows()[0] || {}, path = decodeURIComponent(String(r.url).split('/public/car-videos/')[1] || '');
        return { rows: vrows().length, hasCol: 'storage_path' in r, path: path, newFile: !!FAKE.files[path], oldFile: !!FAKE.files[old.storage_path],
          removed: (FAKE.removed || []).some(function (x) { return x.bucket === 'car-videos' && x.paths.indexOf(old.storage_path) >= 0; }), err: errText() };`, 40000);
      check(tag + ': before the migration: saved without storage_path, url = the file, the replaced file is deleted', pre.rows === 1 && !pre.hasCol && /^cars\/.+\/videos\/.+\.webm$/.test(pre.path) &&
        pre.newFile && !pre.oldFile && pre.removed && !pre.err, pre);

      // Remove: asks first, then the row and the storage file go (path read from the url: no storage_path column here).
      const rm = await evaluate(VH + `
        var r = vrows()[0], path = decodeURIComponent(String(r.url).split('/public/car-videos/')[1] || '');
        document.querySelector('#vfile [data-act="del-video"]').click(); await yes();
        await until(function () { return vrows().length === 0 && !document.querySelector('#vfile [data-vsaved]'); }, 5000);
        return { rows: vrows().length, file: !!FAKE.files[path], removed: (FAKE.removed || []).some(function (x) { return x.bucket === 'car-videos' && x.paths.indexOf(path) >= 0; }),
          btn: (document.querySelector('#vfile label.btn') || {}).textContent };`);
      check(tag + ': Remove deletes the row and the storage file', rm.rows === 0 && !rm.file && rm.removed && rm.btn === 'Choose video file', rm);

      // The bucket does not exist yet (migration not applied): a clear message naming the migration, nothing saved.
      const nob = await evaluate(VH + `
        FAKE.noStoragePathColumn = true; FAKE.videoBucketMissing = true;
        choose((await webm('third.webm')).file);
        await until(function () { return /20261214120000_car_video_files\\.sql/.test(errText()); }, 6000);
        FAKE.videoBucketMissing = false; FAKE.noStoragePathColumn = false;
        var msg = errText();
        document.querySelector('#vfile [data-act="vfile-cancel"]').click(); await wait(100);
        return { msg: msg, rows: vrows().length, cleared: !document.querySelector('#vfile [data-vjob]') };`, 20000);
      check(tag + ': before the migration the upload says what to apply (EN + AR), nothing saved', /not switched on yet/.test(nob.msg) && /20261214120000_car_video_files\.sql/.test(nob.msg) &&
        /لسه مش متفعّل/.test(nob.msg) && nob.rows === 0 && nob.cleared, nob);

      if (!mobile) {
        // Deleting the car also deletes its video file.
        const del = await evaluate(VH + `
          choose((await webm('last.webm')).file);
          await until(function () { return vrows().length === 1 && document.querySelector('#vfile [data-vsaved]'); }, 15000);
          var path = vrows()[0].storage_path;
          location.hash = '#/';
          var b = await until(function () { return document.querySelector('[data-act="del-car"][data-id="${CAR}"]'); }, 6000); if (!b) return { nobtn: true };
          b.click(); await yes();
          await until(function () { return !FAKE.db.cars.some(function (c) { return c.id === '${CAR}'; }) && !FAKE.files[path]; }, 8000);
          return { car: FAKE.db.cars.some(function (c) { return c.id === '${CAR}'; }), file: !!FAKE.files[path], path: path,
            removed: (FAKE.removed || []).some(function (x) { return x.bucket === 'car-videos' && x.paths.indexOf(path) >= 0; }) };`, 40000);
        check('vfile: deleting the car deletes its video file', !del.nobtn && !del.car && !del.file && del.removed, del);
      }
    }

    // Public site (tests/seed-public.js ?cars=vfile). HTMLMediaElement.play is recorded (the test files are not served).
    const PLAY = `window.__plays = []; HTMLMediaElement.prototype.play = function () { __plays.push(this.currentSrc || this.src); return Promise.resolve(); };
      var opened = []; window.open = function (u) { opened.push(u); return null; };
      function dlg() { var d = document.querySelector('#video-dialog[open]'); if (!d) return null; var v = d.querySelector('video'), f = d.querySelector('iframe');
        var r = { video: v ? { src: v.getAttribute('src'), poster: v.getAttribute('poster') || '', controls: v.hasAttribute('controls'), playsinline: v.hasAttribute('playsinline'),
          preload: v.getAttribute('preload'), fallback: v.textContent.trim() } : null, iframe: f ? f.getAttribute('src') : null,
          wide: document.documentElement.scrollWidth <= window.innerWidth, fits: d.getBoundingClientRect().right <= window.innerWidth + 1 && d.getBoundingClientRect().left >= -1 };
        d.close(); return r; }`;
    const ID = (n) => 'c0000000-0000-4000-8000-0000000000' + n;
    for (const [w, mobile] of [[1280, false], [390, true]]) {
      for (const lang of ['en', 'ar']) {
        const L = 'vfile [' + lang + (mobile ? ' 390' : '') + '] ', ar = lang === 'ar', q = '?cars=vfile' + (ar ? '&lang=ar' : '');
        await page('stock', q, `document.querySelectorAll('#stock-grid .car-card').length === 3`, w, mobile);
        const st = await evaluate(PLAY + `
          var out = {};
          for (var n of ['30', '31', '32']) { var b = document.querySelector('#stock-grid .cc-review[data-review="${ID('')}' + n + '"]'); if (!b) { out[n] = 'no button'; continue; }
            b.click(); await new Promise(function (r) { setTimeout(r, 150); }); out[n] = dlg(); }
          return { r: out, plays: __plays, opened: opened, dir: document.dir };`);
        const a = st.r['30'] || {}, z = st.r['31'] || {}, hq = st.r['32'] || {};
        check(L + 'stock Review: the uploaded file plays first, in <video controls playsinline preload=metadata>, poster = the car\'s first photo',
          !!a.video && /car-videos\/cars\/.+\/videos\/1-ab\.webm$/.test(a.video.src) && a.video.controls && a.video.playsinline && a.video.preload === 'metadata' &&
          new RegExp(ID(30) + '/general/1\\.webp').test(a.video.poster) && st.plays.some((p) => /1-ab\.webm/.test(p)), a);
        check(L + 'stock Review: a car with only a link plays the link as before (no poster)', !!z.video && z.video.src === 'https://127.0.0.1:1/zeekr-7x.mp4' && !z.video.poster, z);
        check(L + 'stock Review: a file saved before the migration (url only) plays with its poster', !!hq.video && /videos\/2-cd\.mp4$/.test(hq.video.src) && /general\/1\.webp/.test(hq.video.poster), hq);
        check(L + 'video fallback text in the page language' + (ar ? ', right to left' : ''), (ar ? /المتصفح/ : /This browser cannot play/).test(a.video ? a.video.fallback : '') && st.dir === (ar ? 'rtl' : 'ltr'), a.video && a.video.fallback);
        check(L + 'video modal fits the screen, no sideways scroll', a.wide && a.fits, a);

        await page('car', '?cars=vfile&slug=avatr-12' + (ar ? '&lang=ar' : ''), `document.querySelector('.review-list [data-video]')`, w, mobile);
        const cp = await evaluate(PLAY + `
          var thumbs = Array.prototype.map.call(document.querySelectorAll('.review-list .review-thumb img'), function (i) { return i.getAttribute('src'); });
          var n = document.querySelectorAll('.review-list .review-box').length;
          document.querySelector('.review-list [data-video="0"]').click(); await new Promise(function (r) { setTimeout(r, 150); });
          var first = dlg();
          document.querySelector('.review-list [data-video="1"]').click(); await new Promise(function (r) { setTimeout(r, 150); });
          return { n: n, thumbs: thumbs, first: first, second: dlg(), wide: document.documentElement.scrollWidth <= window.innerWidth };`);
        check(L + 'car page: file first (thumbnail = first photo) and plays with the poster, the link second still plays',
          cp.n === 2 && /general\/1\.webp/.test(cp.thumbs[0] || '') && !!cp.first && !!cp.first.video && /1-ab\.webm$/.test(cp.first.video.src) && /general\/1\.webp/.test(cp.first.video.poster) &&
          !!cp.second && !!cp.second.video && cp.second.video.src === 'https://127.0.0.1:1/avatr-link.mp4', cp);
        check(L + 'car page: no sideways scroll', cp.wide);
        if (mobile && ar) await shot('vfile-car-ar-390', '.reviews');

        if (!mobile) {
          await page('index', q, `document.querySelector('#stock-grid .cc-review') && document.querySelector('#video-row video')`, w, mobile);
          const hm = await evaluate(PLAY + `
            var row = Array.prototype.map.call(document.querySelectorAll('#video-row video'), function (v) { return { src: v.getAttribute('src'), poster: v.getAttribute('poster') || '', playsinline: v.hasAttribute('playsinline'), preload: v.getAttribute('preload') }; });
            document.querySelector('#stock-grid .cc-review[data-review="${ID(30)}"]').click(); await new Promise(function (r) { setTimeout(r, 150); });
            return { row: row, dlg: dlg() };`);
          const fileItem = hm.row.find((r) => /1-ab\.webm$/.test(r.src));
          check(L + 'home: Review plays the file; the video row shows it with the poster', !!hm.dlg && !!hm.dlg.video && /1-ab\.webm$/.test(hm.dlg.video.src) &&
            !!fileItem && /general\/1\.webp/.test(fileItem.poster) && fileItem.playsinline && fileItem.preload === 'metadata' &&
            hm.row.some((r) => r.src === 'https://127.0.0.1:1/zeekr-7x.mp4'), hm);
        }
      }
    }
  },

  // Colours need no photos (admin) and the whole photo shows in the car page gallery (contain); colour dots with and
  // without their own photos (tests/seed-public.js ?cars=colours / colours0). Wide and 390 px, EN and AR.
  async colors() {
    const CAR = 'c0000000-0000-4000-8000-000000000088';
    for (const [w, h, mobile, tag] of [[1280, 900, false, 'colors'], [390, 844, true, 'colors 390']]) {
      await open('#/new', w, h, mobile);
      await evaluate(`
        FAKE.db.cars.push({ id: '${CAR}', slug: 'byd-han-a', brand: 'BYD', model: 'Han', year: 2025, energy_type: 'EV', status: 'in_stock', is_published: false, sort_order: 1 });
        FAKE.db.car_photos.push({ id: 'ph88', car_id: '${CAR}', color_id: null, storage_path: 'cars/${CAR}/general/1.webp', sort_order: 0 });
        FAKE.files['cars/${CAR}/general/1.webp'] = { size: 1000, type: 'image/webp' };
        location.hash = '#/car/${CAR}'; return 1;`);
      await sleep(1500);
      // Tap White, Black and Red: each is added (name + dot), no photo box opens, nothing is "missing".
      const tapped = await evaluate(P + `
        $('#more-opts').open = true;
        var names = ['White', 'Black', 'Red'];
        for (var n of names) {
          var b = $$('[data-act="add-common"]').filter(function (x) { return x.textContent.trim() === n; })[0];
          b.click();
          await until(function () { return FAKE.db.car_colors.some(function (c) { return c.name_en === n; }) && $$('.ad-block-color').length === names.indexOf(n) + 1; });
        }
        await wait(200);
        var blocks = $$('.ad-block-color').map(function (s) {
          var d = s.querySelector('details.ad-color-photos'), grid = s.querySelector('[data-grid]');
          return { name: s.querySelector('h3').textContent.trim(), dot: !!s.querySelector('.ad-dot'), open: d ? d.open : null,
            summary: d ? d.querySelector('summary').textContent.replace(/\\s+/g, ' ').trim() : '', gridShown: !!(grid && grid.checkVisibility()),
            pasteShown: !!(s.querySelector('.ad-paste-zone') && s.querySelector('.ad-paste-zone').checkVisibility()) };
        });
        var miss = $$('#missing li').map(function (li) { return { t: li.textContent, must: li.classList.contains('must') }; });
        return { rows: FAKE.db.car_colors.filter(function (c) { return c.car_id === '${CAR}'; }).map(function (c) { return [c.name_en, c.name_ar, c.exterior_hex]; }),
          blocks: blocks, miss: miss, unused: !!$('[data-act="del-unused"]'), body: document.body.innerText,
          toast: ($('#toast') || {}).textContent || '', wide: document.documentElement.scrollWidth <= window.innerWidth };`, 30000);
      check(tag + ': tapping White, Black, Red saves name EN/AR and dot colour', tapped.rows.length === 3 && tapped.rows.map((r) => r[0]).join() === 'White,Black,Red' &&
        tapped.rows.every((r) => r[1] && /^#[0-9A-F]{6}$/.test(r[2])), tapped.rows);
      check(tag + ': no photo box opens: "Add photos for this colour (optional)" is closed', tapped.blocks.length === 3 && tapped.blocks.every((b) => b.dot && b.open === false && !b.gridShown && !b.pasteShown &&
        /^\+?\s*Add photos for this colour \(optional\)$/.test(b.summary.replace(/^\W+/, ''))), tapped.blocks);
      check(tag + ': no "has no photos yet" item, no "delete colours without photos" button', !/has no photos yet/.test(tapped.body) && !tapped.miss.some((m) => /colour|White|Black|Red/i.test(m.t)) &&
        !tapped.unused && !/did not add photos/.test(tapped.body), tapped.miss);
      check(tag + ': the toast does not ask for photos', !/add its photos/i.test(tapped.toast), tapped.toast);
      check(tag + ': no sideways scroll', tapped.wide);
      await shot(mobile ? 'colors-admin-390' : 'colors-admin', '#colors-area');

      if (!mobile) {
        // Publish with three colours and no colour photos: allowed.
        const pub = await evaluate(P + `
          var b = $('[data-act="save-car"][data-mode="publish"]'); if (!b) return { nobtn: true };
          b.click();
          await until(function () { return FAKE.db.cars.some(function (c) { return c.id === '${CAR}' && c.is_published; }); }, 8000);
          return { published: FAKE.db.cars.some(function (c) { return c.id === '${CAR}' && c.is_published; }), err: ($('#save-error') || {}).textContent || '',
            must: $$('#missing li.must').map(function (li) { return li.textContent; }) };`, 20000);
        check('colors: publishing is allowed with colours that have no photos', pub.published && !pub.err, pub);
        await evaluate(`location.hash = '#/car/${CAR}'; return 1;`); await sleep(1500);
      }

      // Later: open "Add photos for this colour" for White only and add a photo there (the paste/drop box is inside).
      const add = await evaluate(P + `
        var mo = $('#more-opts'); if (mo) mo.open = true;
        var white = FAKE.db.car_colors.filter(function (c) { return c.car_id === '${CAR}' && c.name_en === 'White'; })[0];
        var d = $('[data-color="' + white.id + '"] details.ad-color-photos');
        d.open = true; await wait(100);
        var inside = { paste: !!d.querySelector('.ad-paste-zone[tabindex]'), clip: !!d.querySelector('[data-act="clip-paste"]'), tile: !!d.querySelector('.ad-add-tile input[data-upload="' + white.id + '"]'),
          drop: d.hasAttribute('data-block'), shown: d.querySelector('.ad-paste-zone').checkVisibility() };
        FAKE.uploadKBps = 100000;
        await PT.make(1, { w: 1200, h: 800 });
        var r = await PT.run({ files: PT.files.slice(0, 1), key: white.id, limitMs: 30000 });
        await wait(300);
        var others = FAKE.db.car_colors.filter(function (c) { return c.car_id === '${CAR}' && c.name_en !== 'White'; }).map(function (c) { var x = $('[data-color="' + c.id + '"] details.ad-color-photos'); return x ? x.open : null; });
        return { inside: inside, uploaded: r.uploaded, whitePhotos: FAKE.db.car_photos.filter(function (p) { return p.color_id === white.id; }).length,
          stillOpen: $('[data-color="' + white.id + '"] details.ad-color-photos').open, summary: $('[data-color="' + white.id + '"] details.ad-color-photos summary').textContent.replace(/\\s+/g, ' ').trim(),
          others: others, miss: $$('#missing li').map(function (li) { return li.textContent; }) };`, 60000);
      check(tag + ': "Add photos for this colour" holds the paste box, Paste from clipboard, Add photos and the drop target', add.inside.paste && add.inside.clip && add.inside.tile && add.inside.drop && add.inside.shown, add.inside);
      check(tag + ': a photo added to White only; White stays open with its count; Black and Red stay closed', add.uploaded === 1 && add.whitePhotos === 1 && add.stillOpen &&
        /for this colour \(optional\)/.test(add.summary) && add.others.every((o) => o === false), add);
    }

    // Public car page: dots with and without their own photos; the whole photo (contain) in a steady frame.
    const READ = `
      var all = function (s, f) { return Array.prototype.map.call(document.querySelectorAll(s), f); };
      function gal() {
        var main = document.getElementById('gal-main'), img = main && main.querySelector('.gal-slide img'), cs = img ? getComputedStyle(img) : {};
        return { photos: all('.gal-slide:not([aria-hidden]) img', function (i) { return i.getAttribute('src').split('/').pop(); }),
          fit: cs.objectFit, pos: cs.objectPosition, h: main ? Math.round(main.getBoundingClientRect().height) : 0, w: main ? Math.round(main.getBoundingClientRect().width) : 0,
          swatches: all('.choose-box .swatch', function (b) { return { id: b.getAttribute('data-color'), on: b.classList.contains('active'), ring: getComputedStyle(b).borderColor + '|' + getComputedStyle(b).boxShadow }; }),
          name: (document.querySelector('.colour-name') || {}).textContent || '', wide: document.documentElement.scrollWidth <= window.innerWidth, dir: document.dir };
      }
      async function tap(id) { document.querySelector('.swatch[data-color="' + id + '"]').click(); await new Promise(function (r) { setTimeout(r, 350); }); return gal(); }`;
    for (const [w, mobile] of [[1280, false], [390, true]]) {
      for (const lang of ['en', 'ar']) {
        const L = 'colors [' + lang + (mobile ? ' 390' : '') + '] ', ar = lang === 'ar', NAME = ar ? { w: 'أبيض', b: 'أسود', r: 'أحمر' } : { w: 'White', b: 'Black', r: 'Red' };
        await page('car', '?cars=colours0&slug=byd-han' + (ar ? '&lang=ar' : ''), `document.querySelector('.gal-slide img') && document.querySelector('.swatch')`, w, mobile);
        const z = await evaluate(READ + `var a = gal(); var b = await tap('kb'); var r = await tap('kr'); var wt = await tap('kw'); return { a: a, b: b, r: r, w: wt };`);
        check(L + 'no colour photos: three dots, the car\'s normal photos, first dot selected', z.a.swatches.map((s) => s.id).join() === 'kw,kb,kr' && z.a.swatches[0].on &&
          z.a.photos.join() === 'gen-1.webp,gen-2.webp' && z.a.name === NAME.w, z.a);
        check(L + 'no colour photos: tapping Black / Red keeps the normal photos and marks the dot + name', z.b.photos.join() === 'gen-1.webp,gen-2.webp' && z.b.swatches[1].on && !z.b.swatches[0].on && z.b.name === NAME.b &&
          z.r.photos.join() === 'gen-1.webp,gen-2.webp' && z.r.swatches[2].on && z.r.name === NAME.r && z.w.photos.length === 2, [z.b, z.r]);
        // These stand-in photos are landscape (1200x800): they fill the frame (cover). Portrait/square: the 'gallery' group.
        check(L + 'gallery: landscape photos fill the frame (cover), frame 16:10 and steady', z.a.fit === 'cover' && Math.abs(z.a.w / z.a.h - 1.6) < 0.03 && z.a.h === z.b.h && z.b.h === z.r.h, z.a);
        check(L + 'no sideways scroll' + (ar ? ', right to left' : ''), z.a.wide && z.r.wide && z.a.dir === (ar ? 'rtl' : 'ltr'), z.a.dir);

        await page('car', '?cars=colours&slug=byd-han' + (ar ? '&lang=ar' : ''), `document.querySelector('.gal-slide img') && document.querySelector('.swatch')`, w, mobile);
        const c = await evaluate(READ + `var a = gal(); var b = await tap('kb'); var r = await tap('kr'); var wt = await tap('kw'); return { a: a, b: b, r: r, w: wt };`);
        check(L + 'White has photos: it opens on White with its own photos first', c.a.swatches[0].on && c.a.photos.join() === 'white-own-1.webp,white-own-2.webp,gen-1.webp,gen-2.webp', c.a);
        check(L + 'Black and Red (no photos) show the normal photos, never an empty gallery', c.b.photos.join() === 'gen-1.webp,gen-2.webp' && c.b.swatches[1].on && c.b.name === NAME.b &&
          c.r.photos.join() === 'gen-1.webp,gen-2.webp' && c.r.swatches[2].on && c.r.name === NAME.r, [c.b, c.r]);
        check(L + 'tapping White again shows White\'s photos', c.w.photos[0] === 'white-own-1.webp' && c.w.swatches[0].on && c.w.name === NAME.w, c.w);
        if (lang === 'en') await shot('colors-car' + (mobile ? '-390' : ''), '#gallery');
      }
    }

    // Car cards, home tiles and compare: gentler crop (centre 60%) or the whole photo; logos and the hero untouched.
    await page('stock', '?cars=card&brands=test', `document.querySelector('#stock-grid .car-photo img')`);
    const crop = await evaluate(`
      var cs = function (s) { var e = document.querySelector(s); return e ? getComputedStyle(e) : null; };
      var card = cs('#stock-grid .car-photo img');
      var probe = function (cls) { var d = document.createElement('div'); d.className = cls; var i = document.createElement('img'); d.appendChild(i); document.body.appendChild(d); var s = getComputedStyle(i); var r = { fit: s.objectFit, pos: s.objectPosition }; d.remove(); return r; };
      // The stylesheet's own rules for the hero background and the header logo (not changed by this work).
      var rule = function (sel) { for (var sh of document.styleSheets) { try { for (var r of sh.cssRules) if (r.selectorText === sel) return r.style.objectFit + ' ' + r.style.objectPosition; } catch (e) {} } return null; };
      return { card: { fit: card.objectFit, pos: card.objectPosition }, tile: probe('tile-media'), cmp: probe('cmp-img'), thumb: probe('compare-thumb'),
        hero: rule('.hs-bg'), brand: rule('.brand img') };`);
    check('colors: card photo crop centred at 60%, compare shows the whole photo, tiles 60%', crop.card.fit === 'cover' && crop.card.pos === '50% 60%' && crop.tile.pos === '50% 60%' &&
      crop.cmp.fit === 'contain' && crop.thumb.pos === '50% 60%', crop);
    check('colors: logos and hero background unchanged', crop.hero === 'cover 60% 50%' && /^contain/.test(crop.brand || ''), crop);
  },

  // Regression (f1d24a7): a percentage height inside an auto-sized grid row did not resolve, so a portrait photo rendered
  // 1064 px tall inside a 443 px slide (only its middle visible). Here the RENDERED boxes are measured: every photo's img
  // box must fit inside its frame, for portrait (800x1200), landscape (1200x800) and square photos, in the gallery
  // (also mid-swipe), the full-screen viewer, car cards, home tiles, the compare table and the compare bar. EN/AR, wide/390.
  async gallery() {
    const bad = (list) => (list || []).filter((x) => !x.ok);
    const M = `
      function fit(img, box, pad) {
        var a = img.getBoundingClientRect(), b = box.getBoundingClientRect(), p = pad || { l: 0, r: 0, t: 0, b: 0 };
        var bw = b.width - p.l - p.r, bh = b.height - p.t - p.b;
        return { src: (img.getAttribute('src') || '').split('/').pop(), nat: img.naturalWidth + 'x' + img.naturalHeight, img: Math.round(a.width) + 'x' + Math.round(a.height),
          box: Math.round(bw) + 'x' + Math.round(bh), ok: img.naturalWidth > 0 && a.width > 0 && a.width <= bw + 0.5 && a.height <= bh + 0.5 };
      }
      function bad(list) { return list.filter(function (x) { return !x.ok; }); }
      async function loaded(sel) { for (var i = 0; i < 60; i++) { var l = document.querySelectorAll(sel); if (l.length && Array.prototype.every.call(l, function (i) { return i.complete && i.naturalWidth > 0; })) return true; await new Promise(function (r) { setTimeout(r, 100); }); } return false; }`;
    const ID = (n) => 'c0000000-0000-4000-8000-0000000000' + n;
    for (const [w, mobile] of [[1280, false], [390, true]]) {
      for (const lang of ['en', 'ar']) {
        const L = 'gallery [' + lang + (mobile ? ' 390' : '') + '] ', ar = lang === 'ar';
        await page('car', '?cars=shapes&slug=shape-car' + (ar ? '&lang=ar' : ''), `document.querySelectorAll('.gal-slide img').length >= 3`, w, mobile);
        // Fill or fit per photo: wide photos cover the whole slide; portrait/square show whole over a blurred copy.
        const MODE = M + `
          function mode(slide) {
            var img = slide.querySelector('img'), bg = slide.querySelector('.gal-bg'), a = img.getBoundingClientRect(), s = slide.getBoundingClientRect();
            var bs = bg ? getComputedStyle(bg) : null, br = bg ? bg.getBoundingClientRect() : null;
            return { src: img.getAttribute('src').split('/').pop(), nat: img.naturalWidth + 'x' + img.naturalHeight,
              cls: slide.classList.contains('is-fill') ? 'fill' : slide.classList.contains('is-fit') ? 'fit' : 'none', fit: getComputedStyle(img).objectFit, pos: getComputedStyle(img).objectPosition,
              same: Math.abs(a.width - s.width) < 0.5 && Math.abs(a.height - s.height) < 0.5, notBigger: a.width <= s.width + 0.5 && a.height <= s.height + 0.5,
              bg: bs ? { shown: bs.display !== 'none', covers: br.left <= s.left + 0.5 && br.top <= s.top + 0.5 && br.right >= s.right - 0.5 && br.bottom >= s.bottom - 0.5,
                sameUrl: bs.backgroundImage.indexOf(img.getAttribute('src').split('/').pop()) >= 0, blur: bs.filter, hidden: bg.getAttribute('aria-hidden') === 'true' } : null };
          }
          function check1(m) {
            if (!m.notBigger || !m.same) return false;
            if (/^1200x800$/.test(m.nat)) return m.cls === 'fill' && m.fit === 'cover' && m.pos === '50% 55%' && !m.bg.shown;
            return m.cls === 'fit' && m.fit === 'contain' && m.bg.shown && m.bg.covers && m.bg.sameUrl && /blur\\(22px\\)/.test(m.bg.blur) && /brightness\\(0?\\.55\\)/.test(m.bg.blur) && m.bg.hidden;
          }
          function all() { return Array.prototype.map.call(document.querySelectorAll('.gal-slide'), function (s) { var m = mode(s); m.ok = check1(m); return m; }); }`;
        const md = await evaluate(MODE + `
          for (var s of document.querySelectorAll('.gal-slide img')) s.loading = 'eager';
          await loaded('.gal-slide img');
          for (var i = 0; i < 40 && document.querySelectorAll('.gal-slide.is-fill, .gal-slide.is-fit').length < document.querySelectorAll('.gal-slide').length; i++) await new Promise(function (r) { setTimeout(r, 50); });
          var still = all();
          document.querySelector('.gal-nav.next').click(); await new Promise(function (r) { setTimeout(r, 90); });
          var moving = all();
          await new Promise(function (r) { setTimeout(r, 600); });
          // Same URL as the photo: one request per photo file, the blurred copy adds none.
          var res = performance.getEntriesByType('resource').filter(function (e) { return /\\/cars\\/shape\\//.test(e.name); });
          var per = {}; res.forEach(function (e) { per[e.name.split('/').pop()] = (per[e.name.split('/').pop()] || 0) + 1; });
          return { still: still, moving: moving, per: per };`, 30000);
        const wrong = (l) => l.filter((m) => !m.ok);
        check(L + 'landscape slide: cover (50% 55%), img box equals the slide, no backdrop', md.still.some((m) => m.nat === '1200x800' && m.ok) && md.still.filter((m) => m.nat === '1200x800').every((m) => m.ok),
          md.still.filter((m) => m.nat === '1200x800'));
        check(L + 'portrait and square slides: whole photo (contain) over a blurred, darkened copy of the same photo filling the slide',
          ['800x1200', '1000x1000'].every((n) => md.still.some((m) => m.nat === n)) && wrong(md.still).length === 0, wrong(md.still).length ? wrong(md.still) : md.still);
        check(L + 'mid-swipe: every slide keeps its mode and its box', wrong(md.moving).length === 0, wrong(md.moving));
        check(L + 'the blurred copy causes no second download', Object.keys(md.per).length >= 3 && Object.values(md.per).every((n) => n === 1), md.per);
        const g = await evaluate(M + `
          for (var s of document.querySelectorAll('.gal-slide img')) s.loading = 'eager';
          await loaded('.gal-slide img');
          var main = document.getElementById('gal-main').getBoundingClientRect();
          var slides = Array.prototype.map.call(document.querySelectorAll('.gal-slide img'), function (i) { return fit(i, i.closest('.gal-slide')); });
          var gm = document.getElementById('gal-main'), frame = Array.prototype.map.call(document.querySelectorAll('.gal-slide'), function (s) { var r = s.getBoundingClientRect(); return Math.abs(r.height - gm.clientHeight) < 1 && Math.abs(r.width - gm.clientWidth) < 1; });
          // Mid-swipe: press next and measure while the track is moving.
          document.querySelector('.gal-nav.next').click(); await new Promise(function (r) { setTimeout(r, 90); });
          var moving = Array.prototype.map.call(document.querySelectorAll('.gal-slide img'), function (i) { return fit(i, i.closest('.gal-slide')); });
          await new Promise(function (r) { setTimeout(r, 600); });
          var h1 = Math.round(document.getElementById('gal-main').getBoundingClientRect().height);
          // Full-screen viewer: inside the slide's padded area and the screen.
          document.getElementById('gal-expand').click(); await new Promise(function (r) { setTimeout(r, 400); });
          await loaded('.lb-slide img');
          var lb = Array.prototype.map.call(document.querySelectorAll('.lb-slide img'), function (i) {
            var s = i.closest('.lb-slide'), cs = getComputedStyle(s);
            var r = fit(i, s, { l: parseFloat(cs.paddingLeft), r: parseFloat(cs.paddingRight), t: parseFloat(cs.paddingTop), b: parseFloat(cs.paddingBottom) });
            var a = i.getBoundingClientRect(); r.ok = r.ok && a.height <= window.innerHeight + 0.5 && a.width <= window.innerWidth + 0.5 && getComputedStyle(i).objectFit === 'contain'; return r;
          });
          var d = document.querySelector('dialog[open]'); if (d) d.close();
          return { slides: slides, frame: frame, moving: moving, lb: lb, ratio: main.width / main.height, h0: Math.round(main.height), h1: h1,
            wide: document.documentElement.scrollWidth <= window.innerWidth, dir: document.dir };`, 30000);
        console.log(L + 'sizes', JSON.stringify(g.slides.map((s) => s.src + ' ' + s.nat + ' in ' + s.box + ' -> ' + s.img)));
        check(L + 'portrait, landscape and square photos each fit inside their slide (rendered box)', g.slides.length >= 3 && bad(g.slides).length === 0 &&
          ['800x1200', '1200x800', '1000x1000'].every((n) => g.slides.some((s) => s.nat === n)), bad(g.slides).length ? bad(g.slides) : g.slides);
        check(L + 'every slide is exactly the steady 16:10 frame, also after a swipe', g.frame.every(Boolean) && Math.abs(g.ratio - 1.6) < 0.03 && g.h0 === g.h1, [g.frame, g.ratio, g.h0, g.h1]);
        check(L + 'mid-swipe the photos still fit their slides', bad(g.moving).length === 0, bad(g.moving));
        check(L + 'full-screen viewer: whole photo inside the screen, shape kept', g.lb.length >= 3 && bad(g.lb).length === 0, bad(g.lb).length ? bad(g.lb) : g.lb);
        check(L + 'no sideways scroll' + (ar ? ', right to left' : ''), g.wide && g.dir === (ar ? 'rtl' : 'ltr'), g.dir);
        if (lang === 'en') await shot('gallery-portrait' + (mobile ? '-390' : ''), '#gallery');
      }

      // Car cards and the compare bar (stock), the compare table, and home tiles: the img box never larger than its frame.
      const L = 'gallery [' + (mobile ? '390' : 'wide') + '] ';
      await page('stock', '?cars=shapes', `document.querySelectorAll('#stock-grid .car-media img').length === 2`, w, mobile);
      const st = await evaluate(M + `
        await loaded('#stock-grid .car-media img');
        var cards = Array.prototype.map.call(document.querySelectorAll('#stock-grid .car-media img'), function (i) { return fit(i, i.closest('.car-media')); });
        SL.compare.toggle('${ID(50)}'); SL.compare.toggle('${ID(51)}');
        return { cards: cards };`);
      check(L + 'car cards: photo box fits the card frame (portrait included)', st.cards.length === 2 && bad(st.cards).length === 0, st.cards);
      await page('stock', '?cars=shapes&open=1#compare', `document.querySelector('.cmp-img img') && document.querySelector('.compare-thumb img')`, w, mobile);
      const cm = await evaluate(M + `
        await loaded('.cmp-img img'); await loaded('.compare-thumb img');
        var cmp = Array.prototype.map.call(document.querySelectorAll('.cmp-img img'), function (i) { return fit(i, i.closest('.cmp-img')); });
        var thumbs = Array.prototype.map.call(document.querySelectorAll('.compare-thumb img'), function (i) { return fit(i, i.closest('.compare-thumb')); });
        var d = document.querySelector('dialog[open]'); if (d) d.close();
        SL.compare.toggle('${ID(50)}'); SL.compare.toggle('${ID(51)}');
        return { cmp: cmp, thumbs: thumbs };`);
      check(L + 'compare table: whole photo inside its frame', cm.cmp.length === 2 && bad(cm.cmp).length === 0, cm.cmp);
      check(L + 'compare bar thumbs: photo box fits the thumb', cm.thumbs.length === 2 && bad(cm.thumbs).length === 0, cm.thumbs);
      await page('index', '?cars=shapes', `document.querySelector('.tile-media img')`, w, mobile);
      const hm = await evaluate(M + `
        for (var s of document.querySelectorAll('.tile-media img, .car-media img')) s.loading = 'eager';
        await loaded('.tile-media img');
        return { tiles: Array.prototype.map.call(document.querySelectorAll('.tile-media img'), function (i) { return fit(i, i.closest('.tile-media')); }),
          cards: Array.prototype.map.call(document.querySelectorAll('.car-media img'), function (i) { return fit(i, i.closest('.car-media')); }) };`);
      check(L + 'home tiles and cards: photo box fits the frame', hm.tiles.length >= 1 && bad(hm.tiles).length === 0 && bad(hm.cards).length === 0, bad(hm.tiles).concat(bad(hm.cards)).length ? [hm.tiles, hm.cards] : hm.tiles.length);
    }
  },

  // The rest of the admin still works: list, open a saved car with photos, add a WebP that stays as it is, delete a photo.
  async smoke() {
    await open('#/new');
    await evaluate(`
      FAKE.db.cars.push({ id: 'c0000000-0000-4000-8000-000000000001', slug: 'bmw-x5', brand: 'BMW', model: 'X5', year: 2024, energy_type: 'Petrol', status: 'in_stock', is_published: true, sort_order: 1 });
      return true;`);
    await evaluate(`location.hash = '#/'; return 1;`); await sleep(1500);
    const list = await evaluate(`return document.body.innerText.indexOf('X5') >= 0;`);
    check('smoke: car list shows the saved car', list);
    await evaluate(`location.hash = '#/car/c0000000-0000-4000-8000-000000000001'; return true;`);
    await sleep(1500);
    // A small WebP (800 px, ~30 KB) is uploaded as it is; a PNG is converted to WebP.
    const r = await evaluate(`
      var c = new OffscreenCanvas(800, 600), x = c.getContext('2d'); x.fillStyle = '#4a6'; x.fillRect(0, 0, 800, 600); x.fillStyle = '#fff'; x.fillRect(100, 100, 300, 200);
      var webp = new File([await c.convertToBlob({ type: 'image/webp', quality: 0.8 })], 'small.webp', { type: 'image/webp' });
      var big = new OffscreenCanvas(2400, 1600), y = big.getContext('2d'); y.fillStyle = '#a63'; y.fillRect(0, 0, 2400, 1600);
      var png = new File([await big.convertToBlob({ type: 'image/png' })], 'shot.png', { type: 'image/png' });
      return await PT.run({ files: [webp, png], limitMs: 30000 });`, 40000);
    const kept = await evaluate(`return FAKE.db.car_photos.map(function (p) { return { path: p.storage_path, size: FAKE.files[p.storage_path].size, type: FAKE.files[p.storage_path].type }; });`);
    console.log('smoke files', JSON.stringify(kept));
    check('smoke: small WebP kept, PNG made WebP', r.uploaded === 2 && kept.every((k) => k.type === 'image/webp' && /\.webp$/.test(k.path)), kept);
    check('smoke: live car stays published', await evaluate(`return FAKE.db.cars[0].is_published === true && FAKE.db.cars.length === 1;`));
    await shot('smoke-car');
  }
};

const layoutCheck = `
  var bad = [];
  document.querySelectorAll('.spinner').forEach(function (s) {
    if (s.closest('.ad-progress, .ad-loading, .ad-hero-busy, button')) return;
    var card = s.closest('.ad-ph');
    if (!card) { bad.push('spinner outside a card'); return; }
    var a = s.getBoundingClientRect(), c = card.getBoundingClientRect();
    if (a.width && (a.left < c.left - 1 || a.right > c.right + 1 || a.top < c.top - 1 || a.bottom > c.bottom + 1)) bad.push('spinner sticks out of its card');
  });
  var grid = document.querySelector('[data-grid="general"]');
  var gap = 0, sizes = {};
  if (grid) {
    var g = grid.getBoundingClientRect(), last = grid.lastElementChild.getBoundingClientRect();
    gap = Math.round(g.bottom - last.bottom);
    grid.querySelectorAll('.ad-ph').forEach(function (c) { var r = c.getBoundingClientRect(); sizes[Math.round(r.width) + 'x' + Math.round(r.height)] = 1; });
    Array.prototype.forEach.call(grid.children, function (c) { if (!c.classList.contains('ad-ph') && !c.classList.contains('ad-add-tile')) bad.push('stray element in grid: ' + c.className); });
  }
  if (gap > 2) bad.push('empty gap under the grid: ' + gap + 'px');
  if (Object.keys(sizes).length > 1) bad.push('cards of different sizes: ' + Object.keys(sizes).join(','));
  return { ok: !bad.length, bad: bad, gap: gap, sizes: Object.keys(sizes) };`;

/* ---------------- Run ---------------- */

const which = process.argv[2] || 'all';
const list = which === 'all' ? ['public', 'madeby', 'showroom', 'about', 'news', 'fleet', 'brands', 'cards', 'photosel', 'paste', 'model', 'share', 'vfile', 'colors', 'gallery', 'smoke', 'drawings', 'crm', 'crmlogin', 'crmdeals', 'crmphone', 'crmsafe', 'crmaudit', 'pricebox', 'forms', 'perf', 'actions', 'phone'] : which.split(',');
rmSync(PROFILE, { recursive: true, force: true });
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE, '--no-first-run',
  '--no-default-browser-check', '--disable-extensions', '--window-size=1280,900', 'about:blank'], { stdio: 'ignore' });
let exitCode = 0;
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('Chrome did not start');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(p.method + ': ' + d.error.message)) : p.resolve(d.result); }
    else if (d.method === 'Runtime.exceptionThrown') { events.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); console.log('PAGE EXCEPTION', events[events.length - 1]); }
    else if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning') && (consoleErrors.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 200)), true)) console.log('PAGE ' + d.params.type, d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
    else if (d.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  };
  await send('Page.enable'); await send('Runtime.enable');
  for (const name of list) {
    console.log('\n=== ' + name);
    try { await Promise.race([scenarios[name](), sleep(300000).then(() => { throw new Error('scenario time limit'); })]); }
    catch (e) { check(name + ': ran to the end', false, String(e.message || e)); }
  }
  check('no page exceptions', events.length === 0, events.slice(0, 5));
} catch (e) { console.error(e); exitCode = 2; }
finally {
  writeFileSync(join(OUT, 'results-' + which.replace(/,/g, '-') + '.json'), JSON.stringify(results, null, 1));
  const failed = Object.entries(results).filter(([k, v]) => v && v.ok === false).map(([k]) => k);
  console.log('\n' + (failed.length ? 'FAILED: ' + failed.join(' | ') : 'ALL PASSED'));
  if (failed.length) exitCode = exitCode || 1;
  try { ws && ws.close(); } catch {}
  chrome.kill();
  await sleep(500);
  rmSync(PROFILE, { recursive: true, force: true });
  process.exit(exitCode);
}
