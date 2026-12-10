// Browser tests for the admin photo upload, in real Chrome (headless), on the fake database (tests/fake-supabase.js).
//   node tests/serve.mjs            (in another terminal)
//   node tests/run-chrome.mjs perf  |  phone  |  actions  |  smoke  |  all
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
      check(L + 'stock: brand chips include the sold-only brand, not the draft', st.chips.includes('Mercedes') && st.chips.includes('Tesla') && !st.chips.includes('Deepal'), st.chips);
      check(L + 'stock: count is the 5 published models', /\b5\b|٥/.test(st.count), st.count);
      check(L + 'stock: draft hidden', !/S07/.test(st.text));
      // Filter by the sold-only brand: the sold car shows on its own.
      const flt = await evaluate(`document.querySelector('#f-brand [data-v="Mercedes"]').click(); await new Promise(r => setTimeout(r, 200));
        return Array.prototype.map.call(document.querySelectorAll('#stock-grid .car-title'), function (x) { return x.textContent.trim(); });`);
      check(L + 'stock: brand filter shows the sold car, after the in-stock model', flt.join() === 'EQS,C200', flt);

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
const list = which === 'all' ? ['public', 'smoke', 'perf', 'actions', 'phone'] : which.split(',');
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
    else if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning')) console.log('PAGE ' + d.params.type, d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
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
