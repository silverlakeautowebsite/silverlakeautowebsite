// Shared helpers and site chrome (header, contact banner, floating WhatsApp, footer) for every public page.
(function () {
  'use strict';

  // The "made by" credit, the last row of the footer on every public page. A new domain: change only these two.
  var MADE_BY = { url: 'https://boostyourbusinessbyb.github.io/byb-website/', text: 'boostyourbusinessbyb.github.io/byb-website' };

  var C = window.SL_CONFIG;
  var I = window.SL_I18N;
  var LANG_KEY = 'sl_lang';
  var CMP_KEY = 'sl_compare';
  var langListeners = [];

  var sb = null;
  try {
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
  } catch (e) {
    console.error('[SL] Supabase client failed to start', e);
  }

  /* ---------- Safety ---------- */

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }

  // Returns a normalised http(s) URL, or '' for anything else (javascript:, data:, garbage).
  function safeUrl(u) {
    if (typeof u !== 'string') return '';
    var s = u.trim();
    if (!s) return '';
    try {
      var p = new URL(s);
      return (p.protocol === 'http:' || p.protocol === 'https:') ? p.href : '';
    } catch (e) {
      return '';
    }
  }

  function has(v) {
    return v !== null && v !== undefined && String(v).trim() !== '';
  }

  function safeHex(v) {
    if (!has(v)) return '';
    var s = String(v).trim();
    if (s.charAt(0) !== '#') s = '#' + s;
    return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) ? s : '';
  }

  // Digits in international form. A local Egyptian number (leading 0) is rewritten with the 20 country code.
  function intlDigits(number) {
    var digits = String(number).replace(/\D/g, '');
    if (/^0\d{8,10}$/.test(digits)) digits = '20' + digits.slice(1);
    return digits;
  }

  // Display form for Egyptian numbers: +20XXXXXXXXXX -> "0XX XXXXXXXX". Other numbers are shown as entered.
  function displayPhone(number) {
    if (!has(number)) return '';
    var digits = intlDigits(number);
    if (/^20\d{9,10}$/.test(digits)) {
      var national = '0' + digits.slice(2);
      return national.slice(0, 3) + ' ' + national.slice(3);
    }
    return String(number).trim();
  }

  function waLink(number, text) {
    if (!has(number)) return '';
    var digits = intlDigits(number);
    if (digits.length < 8) return '';
    return 'https://wa.me/' + digits + (text ? '?text=' + encodeURIComponent(text) : '');
  }

  // Opens WhatsApp with a message and lets the person pick the chat. encodeURIComponent keeps emojis intact (UTF-8).
  function waShareLink(text) {
    return 'https://api.whatsapp.com/send?text=' + encodeURIComponent(text);
  }

  function telLink(phone) {
    if (!has(phone)) return '';
    var s = String(phone).trim();
    var raw = s.replace(/\D/g, '');
    if (raw.length < 4) return '';
    var digits = intlDigits(s);
    // International numbers keep a leading +; short local numbers (e.g. hotlines) are dialled as entered.
    var intl = s.charAt(0) === '+' || digits !== raw || /^00/.test(raw) || /^20\d{9,10}$/.test(raw);
    return 'tel:' + (intl ? '+' + digits.replace(/^00/, '') : raw);
  }

  function mailLink(email) {
    if (!has(email)) return '';
    var s = String(email).trim();
    return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(s) ? 'mailto:' + s : '';
  }

  function photoUrl(path) {
    if (!has(path)) return '';
    var s = String(path).trim();
    if (/^https?:\/\//i.test(s)) return safeUrl(s);
    s = s.replace(/^\/+/, '');
    // Paths under assets/ are files shipped with the site (assets/<folder>/<file>.webp).
    if (/^assets\//i.test(s)) {
      var parts = s.split('/');
      if (parts.some(function (p) { return p === '..' || p === '.' || p === ''; })) return '';
      return parts.map(encodeURIComponent).join('/');
    }
    return C.SUPABASE_URL + '/storage/v1/object/public/' + C.PHOTO_BUCKET + '/' +
      s.split('/').map(encodeURIComponent).join('/');
  }

  /* ---------- Language ---------- */

  function getLang() {
    var l = null;
    try { l = localStorage.getItem(LANG_KEY); } catch (e) { /* storage blocked */ }
    if (!l) {
      try { l = new URLSearchParams(location.search).get('lang'); } catch (e) { /* ignore */ }
    }
    return l === 'ar' ? 'ar' : 'en';
  }

  var lang = getLang();

  function t(key, vars) {
    var s = (I[lang] && I[lang][key]) || I.en[key] || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) { s = s.split('{' + k + '}').join(vars[k]); });
    }
    return s;
  }

  // Picks the field for the current language, falling back to the other one.
  function pick(obj, base) {
    if (!obj) return '';
    var other = lang === 'ar' ? 'en' : 'ar';
    if (has(obj[base + '_' + lang])) return obj[base + '_' + lang];
    if (has(obj[base + '_' + other])) return obj[base + '_' + other];
    return '';
  }

  function applyStatic() {
    var html = document.documentElement;
    html.lang = lang;
    html.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph')));
    });
    var titleKey = document.body && document.body.getAttribute('data-title');
    if (titleKey) document.title = t(titleKey) + ' | ' + t('brand_name');
    else if (document.body && document.body.getAttribute('data-page') === 'home') document.title = t('brand_name');
  }

  function setLang(l) {
    lang = l === 'ar' ? 'ar' : 'en';
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* storage blocked */ }
    applyStatic();
    renderChrome();
    hideToast();
    langListeners.forEach(function (fn) {
      try { fn(lang); } catch (e) { console.error(e); }
    });
  }

  function onLang(fn) { langListeners.push(fn); }

  /* ---------- Formatting ---------- */

  var nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

  function num(v) {
    if (!has(v)) return '';
    var n = Number(v);
    return isFinite(n) ? nf.format(n) : String(v);
  }

  function withUnit(v, unitKey) {
    if (!has(v)) return '';
    return num(v) + ' ' + t(unitKey);
  }

  function price(v) {
    if (!has(v) || !isFinite(Number(v)) || Number(v) <= 0) return '';
    return num(v) + ' ' + (C.CURRENCY[lang] || '');
  }

  function carName(car) { return [car.brand, car.model].filter(has).join(' '); }
  function carFullName(car) { return [car.brand, car.model, car.trim_name, car.year].filter(has).join(' '); }
  function statusLabel(s) { return has(s) ? t('status_' + s) : ''; }
  // A published car marked Sold stays on the website (stock page, its own page) but is never promoted on the home page.
  function isSold(car) { return !!car && car.status === 'sold'; }

  /* ---------- One model page for many cars ----------
     In the admin every car is its own record. The website joins published cars with the same brand + model
     (capital letters and extra spaces ignored) into one model: each distinct version (trim_name) is a trim,
     and every car's colours become swatches of its trim. The same rules are in scripts/build-share-pages.mjs. */

  function normKey(v) { return String(v === null || v === undefined ? '' : v).toLowerCase().replace(/\s+/g, ' ').trim(); }
  function modelKey(car) { return normKey(car.brand) + '|' + normKey(car.model); }
  function trimKey(car) { return normKey(car.trim_name); }
  var STATUS_RANK = { in_stock: 0, arriving_soon: 1, sold: 3 };
  function statusRank(car) { var r = STATUS_RANK[car && car.status]; return r === undefined ? 2 : r; }

  // cars: in display order (sort_order). Returns the models in the order of their first car, each with
  //   cars (in order), lead (the car the model is shown as: in stock first, then arriving, sold last),
  //   trims [{ key, name, cars, lead }] in the order of their first car.
  function groupModels(cars) {
    var byKey = {}, out = [];
    (cars || []).forEach(function (c, i) {
      var k = modelKey(c);
      if (!byKey[k]) { byKey[k] = { key: k, cars: [], trims: [], first: i }; out.push(byKey[k]); }
      byKey[k].cars.push(c);
    });
    out.forEach(function (m) {
      m.lead = bestCar(m.cars);
      m.status = m.lead.status;
      var tk = {};
      m.cars.forEach(function (c) {
        var k = trimKey(c);
        if (!tk[k]) { tk[k] = { key: k, name: has(c.trim_name) ? String(c.trim_name).trim().replace(/\s+/g, ' ') : '', cars: [] }; m.trims.push(tk[k]); }
        tk[k].cars.push(c);
      });
      m.trims.forEach(function (tr) { tr.lead = bestCar(tr.cars); });
    });
    return out;
  }

  function bestCar(list) {
    var best = list[0];
    list.forEach(function (c) { if (statusRank(c) < statusRank(best)) best = c; });
    return best;
  }

  // The model a car belongs to, from a list of cars.
  function modelOf(car, cars) {
    var k = modelKey(car);
    return groupModels((cars || []).filter(function (c) { return modelKey(c) === k; }))[0] || null;
  }

  // Features a trim has that the model's first trim does not ("+N extras"). Compared without capitals and spaces.
  function trimExtras(base, car, lang) {
    function list(c) {
      var own = lang === 'ar' ? c.features_ar : c.features_en, other = lang === 'ar' ? c.features_en : c.features_ar;
      var l = (Array.isArray(own) ? own : []).filter(has);
      return l.length ? l : (Array.isArray(other) ? other : []).filter(has);
    }
    if (!base || !car || base === car) return [];
    var have = {};
    list(base).forEach(function (f) { have[normKey(f)] = 1; });
    return list(car).filter(function (f) { return !have[normKey(f)]; });
  }
  // Every colour of the car is sold (and it has colours).
  function allColoursSold(colors) {
    return Array.isArray(colors) && colors.length > 0 && colors.every(function (c) { return c.is_sold === true; });
  }
  // Status text for a car: an arriving car whose colours are all sold reads "Sold out · Arriving soon".
  function carStatusLabel(car, colors) {
    if (car && car.status === 'arriving_soon' && allColoursSold(colors)) return t('status_sold_out_arriving');
    return statusLabel(car && car.status);
  }
  function energyLabel(e) { return has(e) ? t('energy_' + e) : ''; }
  // Short code plus name, e.g. "EV · Electric"; a name that already holds the code is shown alone ("DM-i hybrid").
  function energyFull(e) {
    if (!has(e)) return '';
    var l = energyLabel(e);
    return l.indexOf(e) >= 0 ? l : e + ' · ' + l;
  }

  function bodyLabel(b) {
    if (!has(b)) return '';
    if (lang === 'ar') {
      var k = String(b).trim().toLowerCase();
      if (I.body_ar[k]) return I.body_ar[k];
    }
    return String(b);
  }

  /* ---------- Data (each loaded once per page) ---------- */

  var cache = {};
  var data = { settings: null, showroom: null, site: null, brands: null };

  function once(key, fn) {
    if (!cache[key]) cache[key] = fn();
    return cache[key];
  }

  function rows(q, label) {
    return q.then(function (r) {
      if (r.error) throw r.error;
      return r.data || [];
    });
  }

  function loadSettings() {
    if (!sb) return Promise.resolve({});
    return once('settings', function () {
      return sb.from('site_settings').select('*').eq('id', 1).maybeSingle()
        .then(function (r) { if (r.error) throw r.error; return r.data || {}; })
        .catch(function (e) { console.error('[SL] settings', e); return {}; })
        .then(function (s) { data.settings = s; return s; });
    });
  }

  // The site has one location. Its details (name, address, hours, map link, phone, WhatsApp) are read from the
  // first row of the database table that stores locations; the table itself is not changed.
  function loadShowroom() {
    if (!sb) return Promise.resolve(null);
    return once('showroom', function () {
      return rows(sb.from('branches').select('*').order('sort_order', { ascending: true }).limit(1))
        .then(function (list) { return list[0] || null; })
        .catch(function (e) { console.error('[SL] showroom', e); return null; })
        .then(function (r) { data.showroom = r; return r; });
    });
  }

  /* ---------- Extra settings file (site/settings.json in the public photo bucket) ----------
     Written by the admin Settings page. It holds what the database has no column for: showroom photos for the
     home slider, extra WhatsApp/phone numbers and the Google Maps embed link. Everything in it is checked here;
     if it is missing, late (6 s) or broken, the site keeps today's values (built-in showroom photo, main numbers, no map). */

  var SITE_FILE_URL = C.SUPABASE_URL + '/storage/v1/object/public/' + C.PHOTO_BUCKET + '/site/settings.json';
  var SITE_FILE_MS = 6000;
  var HERO_PATH = /^site\/hero\/[A-Za-z0-9._-]{1,120}\.(webp|jpe?g)$/i;

  // Only https Google Maps embed links pass (https://www.google.com/maps/embed?pb=…). Never HTML.
  function mapEmbedUrl(v) {
    if (typeof v !== 'string' || !v.trim() || v.length > 4000) return '';
    var u;
    try { u = new URL(v.trim()); } catch (e) { return ''; }
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    var host = u.hostname.toLowerCase();
    if (!(host === 'www.google.com' || host === 'google.com' || host === 'maps.google.com')) return '';
    var okPath = /^\/maps\/embed(\/|$)/.test(u.pathname) || (/^\/maps\/?$/.test(u.pathname) && u.searchParams.get('output') === 'embed');
    return okPath ? u.href : '';
  }

  function cleanNumbers(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (n) {
      if (typeof n !== 'string') return;
      var s = n.trim();
      if (/^\+?\d{8,15}$/.test(s) && out.indexOf(s) < 0 && out.length < 10) out.push(s);
    });
    return out;
  }

  function cleanSite(j) {
    var out = { whatsapp: [], phones: [], mapEmbed: '', hero: [] };
    if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
    out.whatsapp = cleanNumbers(j.whatsapp);
    out.phones = cleanNumbers(j.phones);
    out.mapEmbed = mapEmbedUrl(j.map_embed_url);
    (Array.isArray(j.hero) ? j.hero : []).forEach(function (h) {
      if (!h || typeof h !== 'object' || out.hero.length >= 12) return;
      var d = typeof h.desktop === 'string' ? h.desktop.trim() : '';
      var m = typeof h.mobile === 'string' ? h.mobile.trim() : '';
      if (!HERO_PATH.test(d)) return;
      if (!HERO_PATH.test(m)) m = d;
      var w = Math.round(Number(h.w)), hh = Math.round(Number(h.h));
      out.hero.push({ desktop: d, mobile: m, w: w > 0 && w < 10000 ? w : 0, h: hh > 0 && hh < 10000 ? hh : 0 });
    });
    return out;
  }

  function loadSiteFile() {
    return once('site', function () {
      // A new address every minute, so a change made in the admin shows within about a minute.
      return fetchJson(SITE_FILE_URL + '?v=' + Math.floor(Date.now() / 60000), SITE_FILE_MS)
        .then(function (j) { data.site = cleanSite(j); return data.site; });
    });
  }

  function siteInfo() { return data.site || cleanSite(null); }

  /* ---------- Brand list (site/brands.json, kept by the admin Brands tab) ----------
     One list for the home logo strip, the Stock brand buttons and the admin "Add a car" dropdown.
     If the file is missing, late or broken, the list is made as before: logos from assets/brands/logos.json,
     plus every brand name used by a car (see mergeBrands). */

  var BRANDS_FILE_URL = C.SUPABASE_URL + '/storage/v1/object/public/' + C.PHOTO_BUCKET + '/site/brands.json';
  var BRAND_LOGO = /^(site|assets)\/brands\/[A-Za-z0-9._-]{1,120}\.(webp|png|jpe?g|svg)$/i;

  // Same key the admin uses: "BYD", "byd" and " Byd " are one brand.
  function brandKey(v) {
    return String(v || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  function brandNameFromFile(file) {
    var base = String(file).replace(/\.[a-z0-9]+$/i, '');
    if (base.length <= 3) return base.toUpperCase();
    return base.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // Fetch JSON with a time limit; resolves null on any failure (never throws), and the caller then uses its fallback.
  // A file that does not exist yet answers 400 with {"statusCode":"404","error":"not_found",...} (checked on the live
  // project), a server problem 5xx: the public pages never write, so every non-OK answer simply means "fall back".
  function fetchJson(url, ms) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer;
    var late = new Promise(function (resolve) { timer = setTimeout(function () { if (ctl) ctl.abort(); resolve(null); }, ms); });
    var get = fetch(url, { cache: 'no-cache', credentials: 'omit', signal: ctl ? ctl.signal : undefined })
      .then(function (r) {
        if (r.ok) return r.json();
        if (r.status !== 400 && r.status !== 404) console.warn('[SL] load', url, r.status);
        return null;
      });
    return Promise.race([get, late])
      .catch(function (e) { console.warn('[SL] load', url, e); return null; })
      .then(function (j) { clearTimeout(timer); return j; });
  }

  function cleanBrandFile(j) {
    if (!j || typeof j !== 'object' || !Array.isArray(j.brands)) return null;
    var seen = {}, out = [];
    j.brands.forEach(function (b) {
      if (!b || typeof b.name !== 'string' || out.length >= 200) return;
      var name = b.name.replace(/\s+/g, ' ').trim();
      var key = brandKey(name);
      if (!key || name.length > 40 || /[<>]/.test(name) || seen[key]) return;
      seen[key] = 1;
      var logo = typeof b.logo === 'string' && BRAND_LOGO.test(b.logo.trim()) && b.logo.indexOf('..') < 0 ? b.logo.trim() : '';
      out.push({ name: name, logo: logo, key: key });
    });
    return out;
  }

  function loadBrandList() {
    return once('brands', function () {
      return fetchJson(BRANDS_FILE_URL + '?v=' + Math.floor(Date.now() / 60000), SITE_FILE_MS).then(function (j) {
        var list = cleanBrandFile(j);
        if (list) return list;
        return fetchJson('assets/brands/logos.json', SITE_FILE_MS).then(function (files) {
          var seen = {}, out = [];
          (Array.isArray(files) ? files : []).forEach(function (f) {
            if (typeof f !== 'string' || !/^[a-z0-9._-]{1,80}\.(svg|png|webp|jpe?g)$/i.test(f)) return;
            var name = brandNameFromFile(f), key = brandKey(name);
            if (!key || seen[key]) return;
            seen[key] = 1;
            out.push({ name: name, logo: 'assets/brands/' + f, key: key });
          });
          return out;
        });
      }).then(function (list) { data.brands = list; return list; });
    });
  }

  // The brand list plus any brand a car uses that is not in it (shown by name). Each item gets .count (cars).
  function mergeBrands(list, cars) {
    var byKey = {}, out = [];
    (list || []).forEach(function (b) { var o = { name: b.name, logo: b.logo, key: b.key, count: 0 }; byKey[b.key] = o; out.push(o); });
    (cars || []).forEach(function (c) {
      var key = brandKey(c.brand);
      if (!key) return;
      if (!byKey[key]) { byKey[key] = { name: String(c.brand).trim(), logo: '', key: key, count: 0 }; out.push(byKey[key]); }
      byKey[key].count++;
    });
    return out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  /* ---------- Logo content box (the same rule as contentBox in js/admin.js) ----------
     The part of a logo that is not empty border: transparent pixels are border, and near-white pixels too when
     the picture has a white background (most of its outer edge is opaque near-white). A white logo on a
     transparent background has a transparent edge, so its white is kept. Returns null when nothing is visible. */
  function contentBox(px, w, h) {
    function white(i) { return px[i + 3] >= 16 && px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235; }
    var edge = 0, edgeWhite = 0;
    for (var e = 0; e < w; e++) { edge += 2; edgeWhite += white(e * 4) + white(((h - 1) * w + e) * 4); }
    for (var f = 1; f < h - 1; f++) { edge += 2; edgeWhite += white(f * w * 4) + white((f * w + w - 1) * 4); }
    var whiteBg = edgeWhite >= edge / 2;
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4;
      if (px[i + 3] < 16 || (whiteBg && white(i))) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  // The content box of a loaded image as fractions of its size ({ x, y, w, h } from 0 to 1), read from a small copy.
  // Throws when the pixels cannot be read (an image from another site without CORS); the caller then keeps the whole image.
  var LOGO_PROBE = 512;
  function imageContentBox(img) {
    var nw = img.naturalWidth, nh = img.naturalHeight;
    if (!(nw > 0 && nh > 0)) return null;
    var k = Math.min(1, LOGO_PROBE / Math.max(nw, nh));
    var w = Math.max(1, Math.round(nw * k)), h = Math.max(1, Math.round(nh * k));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    var b = contentBox(ctx.getImageData(0, 0, w, h).data, w, h);
    return b ? { x: b.x / w, y: b.y / h, w: b.w / w, h: b.h / h } : null;
  }

  // A logo that fails to load is replaced by the brand's name, so no broken image is ever shown.
  // Logos carry data-brand-logo="<name>"; one listener (capture phase, as image errors do not bubble) covers the page.
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-brand-logo')) return;
    var span = document.createElement('span');
    span.className = 'brand-fallback';
    span.textContent = img.getAttribute('data-brand-logo');
    if (img.hasAttribute('data-hide-broken')) { img.remove(); return; }
    img.replaceWith(span);
  }, true);

  function loadPublishedCars() {
    if (!sb) return Promise.reject(new Error('no client'));
    return once('cars', function () {
      return rows(sb.from('cars').select('*').eq('is_published', true)
        .order('sort_order', { ascending: true }).order('created_at', { ascending: false }));
    });
  }

  // First photo per car (lowest sort_order), keyed by car_id. The colour of that photo is kept in coverColors.
  var coverColors = {};
  function coverColor(carId) { return coverColors[carId] || ''; }

  function loadCoverPhotos(carIds) {
    if (!sb || !carIds.length) return Promise.resolve({});
    return rows(sb.from('car_photos').select('car_id,storage_path,color_id,sort_order')
      .in('car_id', carIds).order('sort_order', { ascending: true }))
      .then(function (list) {
        var map = {};
        list.forEach(function (p) {
          if (!map[p.car_id] && has(p.storage_path)) {
            map[p.car_id] = p.storage_path;
            if (has(p.color_id)) coverColors[p.car_id] = p.color_id;
          }
        });
        return map;
      })
      .catch(function (e) { console.error('[SL] photos', e); return {}; });
  }

  function loadVideos(carIds) {
    if (!sb || !carIds.length) return Promise.resolve([]);
    return rows(sb.from('car_videos').select('*').in('car_id', carIds).order('sort_order', { ascending: true }))
      .then(filesFirst)
      .catch(function (e) { console.error('[SL] videos', e); return []; });
  }

  /* ---------- Uploaded video files (WebM / MP4 in the car-videos bucket) ----------
     A file video row has storage_path (after the migration) and/or a url that is the file's public address.
     It plays in a native <video>; a car's file comes before its links ("a file takes priority"). */

  function videoPublicBase() { return C.SUPABASE_URL + '/storage/v1/object/public/' + (C.VIDEO_BUCKET || 'car-videos') + '/'; }

  // The file's public address, or '' for a link video.
  function videoFileUrl(v) {
    if (!v) return '';
    if (has(v.storage_path)) {
      var parts = String(v.storage_path).replace(/^\/+/, '').split('/');
      if (parts.some(function (p) { return p === '..' || p === '.' || p === ''; })) return '';
      return videoPublicBase() + parts.map(encodeURIComponent).join('/');
    }
    var u = safeUrl(v.url);
    return u && u.indexOf(videoPublicBase()) === 0 ? u : '';
  }

  // A car's file videos move before that car's links; cars keep their order, and so does everything else.
  function filesFirst(list) {
    var firstOf = {};
    return (list || []).map(function (v, i) {
      var k = String(v && v.car_id);
      if (!(k in firstOf)) firstOf[k] = i;
      return { v: v, i: i, c: firstOf[k], f: videoFileUrl(v) ? 0 : 1 };
    }).sort(function (a, b) { return (a.c - b.c) || (a.f - b.f) || (a.i - b.i); })
      .map(function (x) { return x.v; });
  }

  function videoTag(src, poster, extra) {
    return '<video src="' + esc(src) + '" controls playsinline preload="metadata"' + (poster ? ' poster="' + esc(poster) + '"' : '') + (extra || '') + '>' +
      '<a href="' + esc(src) + '" target="_blank" rel="noopener">' + esc(t('video_cant_play')) + '</a></video>';
  }

  // Main contact numbers. WhatsApp: site_settings.lead_whatsapp, then the showroom's WhatsApp.
  // Call: site_settings.lead_phone, then the showroom's phone.
  function mainContacts() {
    var s = data.settings || {};
    var r = data.showroom || {};
    return {
      wa: has(s.lead_whatsapp) ? s.lead_whatsapp : (has(r.whatsapp) ? r.whatsapp : ''),
      phone: has(s.lead_phone) ? s.lead_phone : (has(r.phone) ? r.phone : '')
    };
  }

  /* ---------- Compare list (shared by stock and car pages) ---------- */

  var MAX = C.MAX_COMPARE;
  var compare = {
    max: MAX,
    get: function () {
      try {
        var v = JSON.parse(sessionStorage.getItem(CMP_KEY) || '[]');
        return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }).slice(0, MAX) : [];
      } catch (e) { return []; }
    },
    set: function (list) {
      try { sessionStorage.setItem(CMP_KEY, JSON.stringify(list.slice(0, MAX))); } catch (e) { /* ignore */ }
    },
    has: function (id) { return compare.get().indexOf(id) >= 0; },
    // Returns 'added', 'removed' or 'full'.
    toggle: function (id) {
      var list = compare.get();
      var i = list.indexOf(id);
      if (i >= 0) { list.splice(i, 1); compare.set(list); return 'removed'; }
      if (list.length >= MAX) return 'full';
      list.push(id);
      compare.set(list);
      return 'added';
    }
  };

  /* ---------- Icons ---------- */

  var ICONS = {
    wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>',
    phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 7v5l3 2"/></svg>',
    mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" d="m3 7 9 6 9-6"/></svg>',
    instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="6.5" r="1.2" fill="currentColor"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 8h3V4h-3a4 4 0 0 0-4 4v2H7v4h3v8h4v-8h3l1-4h-4V8.5c0-.3.2-.5.5-.5Z"/></svg>',
    tiktok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.5 3c.3 2.2 1.7 3.8 4 4v3.2a7.6 7.6 0 0 1-4-1.2v6.3A6 6 0 1 1 10.5 9.4v3.3a2.8 2.8 0 1 0 2.8 2.8V3h3.2Z"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/></svg>',
    car: '<svg viewBox="0 0 64 32" aria-hidden="true"><path fill="currentColor" d="M10 22c0-1 .3-2 .8-2.8L15 12c1.2-2 3.3-3 5.6-3h18.6c2 0 3.8.8 5 2.4l4.3 5.6 6.3 1.4c2 .4 3.2 2.2 3.2 4.1V24a2 2 0 0 1-2 2h-3.1a6 6 0 0 0-11.8 0H22.9a6 6 0 0 0-11.8 0H10a2 2 0 0 1-2-2v-2h2Zm9-10.5L15.8 17h12.7v-6H20.5c-.6 0-1.2.2-1.5.5ZM32 11v6h13.2l-3.5-4.6c-.5-.9-1.5-1.4-2.5-1.4H32Z"/><circle cx="17" cy="26" r="4" fill="currentColor"/><circle cx="48" cy="26" r="4" fill="currentColor"/></svg>',
    menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M4 7h16M4 12h16M4 17h16"/></svg>',
    globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="m5 12 5 5 9-10"/></svg>',
    arrow: '<svg class="flip-rtl" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7L8 5Z"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></g></svg>',
    columns: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/></g></svg>',
    wrench: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M14.7 6.3a4 4 0 0 0 5 5L22 14l-8 8-2.3-2.3a4 4 0 0 0-5-5L4 12l2.7-2.7m8-3L12 3.6 3.6 12"/></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="m9 12 2 2 4-4"/></svg>',
    plug: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 2v5m6-5v5M6 7h12v4a6 6 0 0 1-12 0V7Zm6 10v5"/></svg>',
    key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="m11 12 9-9m-3 3 3 3m-6 0 2 2"/></svg>',
    expand: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></g></svg>',
    headset: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/><path d="M19 20a3 3 0 0 1-3 2h-3"/></g></svg>',
    route: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/></g></svg>',
    timer: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="14" r="8"/><path d="M12 10v4l2.5 1.5M10 2h4M12 2v4"/></g></svg>',
    battery: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M10.5 9 8.5 12h3l-2 3"/></g></svg>',
    torque: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v4h-4"/><circle cx="12" cy="12" r="2.5"/></g></svg>',
    gauge: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 18a9 9 0 1 1 15.6 0"/><path d="m12 13 4.5-4.5"/><circle cx="12" cy="13" r="1.4"/></g></svg>',
    engine: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h3l2-2h5l2 2h2v3h2v-2h1v6h-1v-2h-2v3h-3l-2 2H9l-2-3H4V9Z"/><path d="M2 11v3M9 4h5M11.5 4v3"/></g></svg>',
    gearbox: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="19" r="2"/><path d="M5 7v10M12 7v10M19 7v5H5"/></g></svg>',
    wheel: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3.5 9.5l5.6 1.6M14.9 12.9l5.6 1.6"/></g></svg>',
    spring: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2h10M7 22h10"/><path d="M12 2v2l-5 2 10 3-10 3 10 3-10 3 5 2v2"/></g></svg>',
    weight: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9h11l2.5 11H4L6.5 9Z"/><circle cx="12" cy="5.5" r="2.5"/></g></svg>',
    steering: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.3 10.5h6.7M14 10.5h6.7M12 14v7"/></g></svg>',
    seat: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h3l1.2 9H18a2 2 0 0 1 2 2v2H8.5L6.5 5A1.7 1.7 0 0 1 8 3Z"/><path d="M9 16v5M18 16v5"/></g></svg>',
    chip: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/></g></svg>',
    lamp: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5H9.5a7 7 0 0 0 0 14H11V5Z"/><path d="M15 7.5h6M15 12h6M15 16.5h6"/></g></svg>',
    box: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z"/><path d="m3 7.5 9 4.5 9-4.5M12 12v9"/></g></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></g></svg>'
  };

  /* ---------- Buttons ---------- */

  // A link button, or nothing at all when there is no link (missing data is hidden, never faked).
  function actionBtn(o) {
    if (!o.href) return '';
    var inner = (o.icon ? ICONS[o.icon] : '') + '<span>' + esc(o.label) + '</span>';
    return '<a class="btn ' + (o.cls || '') + '" href="' + esc(o.href) + '"' + (o.external ? ' target="_blank" rel="noopener"' : '') + '>' + inner + '</a>';
  }

  /* ---------- Chrome ---------- */

  var waMessage = null;
  function setWaMessage(msg) { waMessage = msg; renderChrome(); }
  function currentWaMsg() { return waMessage || t('wa_general_msg'); }

  function page() { return (document.body && document.body.getAttribute('data-page')) || ''; }

  function renderHeader() {
    var el = document.getElementById('site-header');
    if (!el) return;
    var p = page();
    var links = [
      ['stock.html', 'nav_stock', p === 'stock' || p === 'car'],
      ['services.html', 'nav_services', p === 'services'],
      ['about.html', 'nav_about', p === 'about'],
      ['news.html', 'nav_news', p === 'news'],
      ['contact.html', 'nav_contact', p === 'contact']
    ];
    var nav = links.map(function (l) {
      return '<a href="' + l[0] + '"' + (l[2] ? ' class="active" aria-current="page"' : '') + '>' + esc(t(l[1])) + '</a>';
    }).join('');
    var wa = waLink(mainContacts().wa, currentWaMsg());
    var wasOpen = el.querySelector('.site-nav.open') !== null;

    el.innerHTML =
      '<div class="container header-inner">' +
        '<a class="brand" href="index.html" aria-label="' + esc(t('brand_name')) + ' – ' + esc(t('home')) + '">' +
          '<img src="assets/logo.jpg" alt="" width="46" height="46">' +
          '<span class="brand-text"><strong>SilverLake</strong><span>Auto</span></span>' +
        '</a>' +
        // The BYB credit: the last line of the opened phone menu. Hidden on laptops, where the menu is always shown.
        '<nav class="site-nav' + (wasOpen ? ' open' : '') + '" id="site-nav">' + nav +
          '<a class="menu-by" href="' + esc(MADE_BY.url) + '" target="_blank" rel="noopener" dir="ltr" lang="en">Designed and made by BYB</a></nav>' +
        '<div class="header-actions">' +
          '<button type="button" class="lang-btn" id="lang-btn" lang="' + (lang === 'ar' ? 'en' : 'ar') + '">' + ICONS.globe + '<span>' + esc(t('lang_switch')) + '</span></button>' +
          actionBtn({ href: wa, label: t('whatsapp'), icon: 'wa', cls: 'btn-wa btn-sm header-wa', external: true }) +
          '<button type="button" class="icon-btn menu-btn" id="menu-btn" aria-controls="site-nav" aria-expanded="' + wasOpen + '" aria-label="' + esc(t('menu')) + '">' + ICONS.menu + '</button>' +
        '</div>' +
      '</div>';

    document.getElementById('lang-btn').addEventListener('click', function () {
      setLang(lang === 'ar' ? 'en' : 'ar');
    });
    document.getElementById('menu-btn').addEventListener('click', function () {
      var navEl = document.getElementById('site-nav');
      var open = navEl.classList.toggle('open');
      this.setAttribute('aria-expanded', String(open));
    });
    el.querySelectorAll('.site-nav a').forEach(function (a) {
      a.addEventListener('click', function () { document.getElementById('site-nav').classList.remove('open'); });
    });
  }

  function ensure(id, tag, cls, before) {
    var el = document.getElementById(id);
    if (el) return el;
    el = document.createElement(tag);
    el.id = id;
    el.className = cls;
    var footer = document.getElementById('site-footer');
    if (before && footer) footer.parentNode.insertBefore(el, footer);
    else document.body.appendChild(el);
    return el;
  }

  function renderBanner() {
    // The About page ends with its own call-to-action band (stock + WhatsApp), so this one would repeat it.
    if (!document.getElementById('site-footer') || page() === 'about') return;
    var el = ensure('cta-banner', 'section', 'cta-banner', true);
    var c = mainContacts();
    var btns = actionBtn({ href: waLink(c.wa, currentWaMsg()), label: t('whatsapp'), icon: 'wa', cls: 'btn-wa', external: true }) +
      actionBtn({ href: telLink(c.phone), label: t('call'), icon: 'phone', cls: 'btn-silver' });
    el.hidden = !btns;
    el.innerHTML = btns ? '<div class="container cta-inner">' +
      '<div><h2>' + esc(t('banner_title')) + '</h2><p>' + esc(t('banner_text')) + '</p></div>' +
      '<div class="cta-actions">' + btns + '</div></div>' : '';
  }

  function renderFloat() {
    var el = ensure('wa-float', 'div', 'wa-float', false);
    var wa = waLink(mainContacts().wa, currentWaMsg());
    el.hidden = !wa;
    el.innerHTML = wa ? '<a href="' + esc(wa) + '" target="_blank" rel="noopener" aria-label="' + esc(t('whatsapp')) + '">' + ICONS.wa + '</a>' : '';
  }

  // Only networks with a stored link are shown; an empty one (e.g. TikTok) is left out.
  function socialLinks(s) {
    s = s || {};
    var list = [['instagram_url', 'instagram', 'Instagram'], ['facebook_url', 'facebook', 'Facebook'], ['tiktok_url', 'tiktok', 'TikTok']];
    return list.map(function (x) {
      var u = safeUrl(s[x[0]]);
      return u ? '<a class="social" href="' + esc(u) + '" target="_blank" rel="noopener" aria-label="' + x[2] + '">' + ICONS[x[1]] + '</a>' : '';
    }).join('');
  }

  function renderFooter() {
    var el = document.getElementById('site-footer');
    if (!el) return;
    var s = data.settings || {};
    var info = showroomInfo();
    var details = '';
    if (has(info.address)) details += '<li><span>' + ICONS.pin + '<span>' + multiline(info.address) + '</span></span></li>';
    if (has(info.hours)) details += '<li><span>' + ICONS.clock + '<span>' + multiline(info.hours) + '</span></span></li>';
    if (info.map) details += '<li><a href="' + esc(info.map) + '" target="_blank" rel="noopener">' + ICONS.route + '<span>' + esc(t('directions')) + '</span></a></li>';
    if (info.tel) details += '<li><a href="' + esc(info.tel) + '" aria-label="' + esc(t('call') + ' ' + displayPhone(info.phone)) + '">' + ICONS.phone + '<span dir="ltr">' + esc(displayPhone(info.phone)) + '</span></a></li>';
    var waL = waLink(info.wa, t('wa_general_msg'));
    if (waL) details += '<li><a href="' + esc(waL) + '" target="_blank" rel="noopener" aria-label="' + esc(t('whatsapp') + ' ' + displayPhone(info.wa)) + '">' + ICONS.wa + '<span dir="ltr">' + esc(displayPhone(info.wa)) + '</span></a></li>';
    var mail = mailLink(s.email);
    if (mail) details += '<li><a href="' + esc(mail) + '">' + ICONS.mail + '<span dir="ltr">' + esc(s.email) + '</span></a></li>';
    var social = socialLinks(s);

    el.innerHTML =
      '<div class="container footer-grid">' +
        '<div class="footer-brand">' +
          '<a class="brand" href="index.html"><img src="assets/logo.jpg" alt="" width="46" height="46"><span class="brand-text"><strong>SilverLake</strong><span>Auto</span></span></a>' +
          '<p>' + esc(t('footer_tag')) + '</p>' +
          (social ? '<h3>' + esc(t('footer_social')) + '</h3><div class="socials">' + social + '</div>' : '') +
        '</div>' +
        '<div><h3>' + esc(t('footer_links')) + '</h3><ul class="footer-links">' +
          '<li><a href="index.html">' + esc(t('home')) + '</a></li>' +
          '<li><a href="stock.html">' + esc(t('nav_stock')) + '</a></li>' +
          '<li><a href="services.html">' + esc(t('nav_services')) + '</a></li>' +
          '<li><a href="about.html"' + (page() === 'about' ? ' aria-current="page"' : '') + '>' + esc(t('nav_about')) + '</a></li>' +
          '<li><a href="news.html"' + (page() === 'news' ? ' aria-current="page"' : '') + '>' + esc(t('nav_news')) + '</a></li>' +
          '<li><a href="contact.html">' + esc(t('nav_contact')) + '</a></li>' +
        '</ul></div>' +
        (details ? '<div><h3>' + esc(t('footer_showroom')) + '</h3><ul class="footer-links footer-showroom">' + details + '</ul></div>' : '') +
      '</div>' +
      '<div class="container footer-bottom"><span>© ' + new Date().getFullYear() + ' ' + esc(t('brand_name')) + '. ' + esc(t('footer_rights')) + '</span></div>' +
      '<div class="container footer-made" dir="ltr" lang="en"><a class="made-by" href="' + esc(MADE_BY.url) + '" target="_blank" rel="noopener">' +
        '<span class="made-by-name">Designed and made by BYB</span><span class="made-by-url">' + esc(MADE_BY.text) + '</span></a></div>';
  }

  function renderChrome() {
    renderHeader();
    renderBanner();
    renderFloat();
    renderFooter();
  }

  /* ---------- Shared blocks ---------- */

  function rangeOf(car) {
    if (car.energy_type === 'EV') return has(car.ev_range_km) ? car.ev_range_km : car.total_range_km;
    return has(car.total_range_km) ? car.total_range_km : car.ev_range_km;
  }

  // "Just arrived": an in-stock car added in the last JUST_ARRIVED_DAYS days (created_at), or one the owner tagged
  // "Just arrived" in the admin (is_new).
  var JUST_ARRIVED_DAYS = 14;
  function isJustArrived(car) {
    if (!car || car.status !== 'in_stock') return false;
    if (car.is_new === true) return true;
    var at = Date.parse(car.created_at || '');
    return at > 0 && Date.now() - at < JUST_ARRIVED_DAYS * 864e5 && Date.now() >= at - 864e5;
  }

  // The brand's logo from the brand list (admin Brands tab), or '' when the brand has none.
  function brandLogo(name, brands) {
    var k = brandKey(name);
    var b = (brands || data.brands || []).filter(function (x) { return x && x.key === k || brandKey(x && x.name) === k; })[0];
    return b && has(b.logo) ? photoUrl(b.logo) : '';
  }

  // Card logos are sized by their drawing, not the file (many uploaded logos sit in a big empty square), with the
  // same visual area each; the empty border is cropped. Read from a second copy loaded with CORS; if that fails or is
  // late, the whole file is used at the CSS size. Call after putting cards on the page.
  var CARD_LOGO_AREA = 1500, CARD_LOGO_MAX_H = 30, CARD_LOGO_MAX_W = 120;
  var logoBoxes = {};
  function logoBox(src, cb) {
    var e = logoBoxes[src];
    if (e && !e.waiting) { cb(e.box); return; }
    if (e) { e.waiting.push(cb); return; }
    e = logoBoxes[src] = { box: null, waiting: [cb] };
    var timer = 0;
    function finish(box) {
      if (!e.waiting) return;
      clearTimeout(timer);
      var w = e.waiting;
      e.box = box; e.waiting = null;
      w.forEach(function (f) { f(box); });
    }
    timer = setTimeout(function () { finish(null); }, 2500);
    try {
      var probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.onload = function () { var b = null; try { b = imageContentBox(probe); } catch (err) { b = null; } finish(b); };
      probe.onerror = function () { finish(null); };
      probe.src = src;
    } catch (err) { finish(null); }
  }
  function fitLogos(root) {
    (root || document).querySelectorAll('.cc-logo img:not([data-fit])').forEach(function (img) {
      img.setAttribute('data-fit', '1');
      function go() {
        logoBox(img.currentSrc || img.src, function (box) {
          var wrap = img.parentNode, nw = img.naturalWidth, nh = img.naturalHeight;
          if (!wrap || !img.isConnected || !(nw > 0 && nh > 0)) return;
          var crop = !!box && (box.w < 0.98 || box.h < 0.98);
          var cw = crop ? box.w * nw : nw, ch = crop ? box.h * nh : nh, r = cw / ch;
          var h = Math.min(CARD_LOGO_MAX_H, Math.sqrt(CARD_LOGO_AREA / r), CARD_LOGO_MAX_W / r), k = h / ch;
          wrap.style.width = (h * r).toFixed(1) + 'px';
          wrap.style.height = h.toFixed(1) + 'px';
          img.style.width = (nw * k).toFixed(1) + 'px';
          img.style.height = (nh * k).toFixed(1) + 'px';
          if (crop) {
            img.style.left = (-box.x * nw * k).toFixed(1) + 'px';
            img.style.top = (-box.y * nh * k).toFixed(1) + 'px';
            wrap.classList.add('is-cropped');
          }
          wrap.classList.add('is-fit');
        });
      }
      if (img.complete && img.naturalWidth) go(); else img.addEventListener('load', go, { once: true });
    });
  }

  // Brand logos in the home strip and on the About page (.bm-logo > img): sized by the drawing, not the file, to the
  // same visual area, so a wide wordmark and a tall emblem look equally heavy; tall emblems are capped. Values are at
  // desktop scale (CSS --bm-scale). With a content box the wrapper shows just the drawing: the image is scaled so the
  // drawing fills the wrapper and moved so its empty border falls outside it (overflow hidden). If the pixels cannot
  // be read (logoBox), the whole file is used. after() runs once the logo is sized.
  var STRIP_LOGO_AREA = 1750, STRIP_LOGO_MAX_H = 42;
  function sizeStripLogo(img, box) {
    var nw = img.naturalWidth, nh = img.naturalHeight, wrap = img.parentNode;
    if (!(nw > 0 && nh > 0) || !wrap) return;
    var crop = box && (box.w < 0.98 || box.h < 0.98);
    var cw = crop ? box.w * nw : nw, ch = crop ? box.h * nh : nh;
    var r = cw / ch;
    var h = Math.min(STRIP_LOGO_MAX_H, Math.sqrt(STRIP_LOGO_AREA / r));
    wrap.style.setProperty('--h', h.toFixed(2));
    if (crop) {
      var k = h / ch;   // display px (desktop scale) per file pixel
      wrap.style.setProperty('--w', (h * r).toFixed(2));
      wrap.style.setProperty('--iw', (nw * k).toFixed(2));
      wrap.style.setProperty('--ih', (nh * k).toFixed(2));
      wrap.style.setProperty('--ix', (box.x * nw * k).toFixed(2));
      wrap.style.setProperty('--iy', (box.y * nh * k).toFixed(2));
      wrap.classList.add('is-cropped');
    }
    img.classList.add('is-sized');
  }
  function fitStripLogos(root, after) {
    root.querySelectorAll('.bm-logo img').forEach(function (img) {
      function go() {
        logoBox(img.currentSrc || img.src, function (box) {
          if (!img.isConnected) return;
          sizeStripLogo(img, box);
          if (after) after();
        });
      }
      if (img.complete && img.naturalWidth) go(); else img.addEventListener('load', go, { once: true });
    });
  }

  // The showroom photo: the first one uploaded in the admin (site settings file), or else the SilverLake building shipped
  // with the site (assets/showroom.webp, 1315x740). The home hero on phones uses the taller crop of the same building
  // (assets/showroom-phone.webp, 1315x1315). An uploaded photo that fails to load is swapped for the shipped one.
  var SHOWROOM_SRC = 'assets/showroom.webp', SHOWROOM_W = 1315, SHOWROOM_H = 740;
  var STANDIN_SOURCE =
    '<source media="(max-width: 799px)" srcset="assets/showroom-phone.webp" width="1315" height="1315">';
  function showroomPicture(photo, first, cls) {
    var prio = first ? ' fetchpriority="high"' : ' loading="lazy"';
    if (photo) {
      var big = photoUrl(photo.desktop), small = photoUrl(photo.mobile);
      var size = photo.w && photo.h ? ' width="' + photo.w + '" height="' + photo.h + '"' : '';
      if (big) {
        return '<picture>' +
          (small && small !== big ? '<source media="(max-width: 799px)" srcset="' + esc(small) + '">' : '') +
          '<img class="' + cls + ' is-upload" src="' + esc(big) + '" alt="' + esc(t('dealer_alt')) + '"' + size + prio + ' decoding="async" data-showroom-photo="' + esc(cls) + '">' +
        '</picture>';
      }
    }
    return '<picture>' + (cls === 'hs-dealer-img' ? STANDIN_SOURCE : '') +
      '<img class="' + cls + '" src="' + SHOWROOM_SRC + '" alt="' + esc(t('dealer_alt')) + '" width="' + SHOWROOM_W + '" height="' + SHOWROOM_H + '"' + prio + ' decoding="async">' +
    '</picture>';
  }
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-showroom-photo')) return;
    var pic = img.parentNode;
    if (pic && pic.tagName === 'PICTURE') pic.outerHTML = showroomPicture(null, false, img.getAttribute('data-showroom-photo'));
  }, true);

  // The one car card (home page and stock page). Only what is filled in is shown; nothing is made up.
  //   Photo: type badge (EV, REEV…) top-left, status top-right ("Just arrived" with a dot, "In stock", "Sold"…),
  //   round Review button bottom-left when the car has a video.
  //   Body: brand logo (or the brand's name) with Compare on the right, model, year, a 2x2 box of the specs that are
  //   filled in (power, 0–100, EV range, total range), and the price when one is set (never on a sold car).
  // opts: compare, compareOn, statusText, variants ("2 trims · 3 colors"), video (has a review), brands (brand list).
  function carCard(car, coverPath, opts) {
    opts = opts || {};
    var href = 'car.html?slug=' + encodeURIComponent(car.slug || '');
    var img = photoUrl(coverPath);
    var name = car.model || carName(car);
    var sold = isSold(car);
    var fresh = isJustArrived(car);
    var statusText = opts.statusText || statusLabel(car.status);
    var pr = sold ? '' : price(car.price);
    var specs = [
      [car.power_hp, 'u_hp', 'spec_power', 'power'],
      [car.accel_0_100, 'u_s', 'spec_accel', 'accel'],
      [car.ev_range_km, 'u_km', 'spec_ev_range', 'ev'],
      [car.total_range_km, 'u_km', 'spec_total_range', 'total']
    ].filter(function (s) { return has(s[0]) && Number(s[0]) > 0; });
    var logo = has(car.brand) ? brandLogo(car.brand, opts.brands) : '';
    var compareBtn = '';
    if (opts.compare) {
      var on = !!opts.compareOn;
      compareBtn = '<button type="button" class="compare-toggle cc-compare' + (on ? ' on' : '') + '" data-compare="' + esc(car.id) + '" aria-pressed="' + on + '"' +
        ' aria-label="' + esc(t('compare') + ': ' + carName(car)) + '"><span class="box">' + ICONS.check + '</span>' + esc(t('compare')) + '</button>';
    }
    // Year, then the trims and colours of the model ("2 trims · 3 colors") or the one trim's name.
    var sub = [has(car.year) ? esc(car.year) : '',
      opts.variants ? '<span class="car-variants">' + esc(opts.variants) + '</span>' : has(car.trim_name) ? '<span class="car-trim">' + esc(car.trim_name) + '</span>' : '']
      .filter(Boolean).join(' · ');
    return '<article class="car-card' + (sold ? ' is-sold' : '') + (fresh ? ' is-new' : '') + '">' +
      '<div class="car-media">' +
        '<a class="car-photo" href="' + href + '" tabindex="-1" aria-hidden="true">' +
          (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">'
               : '<span class="car-ph">' + ICONS.car + '<small>' + esc(t('no_photos')) + '</small></span>') +
        '</a>' +
        (has(car.energy_type) ? '<span class="cc-type" title="' + esc(energyLabel(car.energy_type)) + '">' + esc(car.energy_type) + '</span>' : '') +
        (has(car.status) ? '<span class="badge cc-status status-' + esc(car.status) + (fresh ? ' is-new' : '') + (opts.soldOut ? ' is-sold-out' : '') + '">' +
          (fresh ? '<i aria-hidden="true"></i>' + esc(t('just_arrived')) : esc(statusText)) + '</span>' : '') +
        (opts.video ? '<button type="button" class="cc-review" data-review="' + esc(car.id) + '" aria-label="' + esc(t('play_review', { title: carName(car) })) + '">' +
          '<span class="cc-play">' + ICONS.play + '</span><span>' + esc(t('review')) + '</span></button>' : '') +
      '</div>' +
      '<div class="car-body">' +
        '<div class="cc-head">' +
          (logo ? '<span class="cc-logo"><img src="' + esc(logo) + '" alt="' + esc(car.brand) + '" data-brand-logo="' + esc(car.brand) + '" loading="lazy" decoding="async"></span>'
            : has(car.brand) ? '<span class="car-brand">' + esc(car.brand) + '</span>' : '<span></span>') +
          compareBtn +
        '</div>' +
        '<h3 class="car-title"><a href="' + href + '">' + esc(name) + '</a></h3>' +
        (sub ? '<p class="car-year">' + sub + '</p>' : '') +
        (specs.length ? '<dl class="cc-specs">' + specs.map(function (s) {
          return '<div class="cc-spec cc-' + s[3] + '"><dt>' + esc(t(s[2])) + '</dt><dd>' + esc(num(s[0])) + ' <small>' + esc(t(s[1])) + '</small></dd></div>';
        }).join('') + '</dl>' : '') +
        (pr ? '<p class="cc-price"><span class="price">' + esc(pr) + '</span></p>' : '') +
      '</div>' +
    '</article>';
  }

  // Compact tile: photo, brand, model and status tag. The whole tile is one link to the car page.
  // opts.isNew adds the small accent-coloured "Just arrived" status tag (home page "Just arrived" section only).
  function carTile(car, coverPath, opts) {
    opts = opts || {};
    var img = photoUrl(coverPath);
    return '<a class="car-tile" href="car.html?slug=' + encodeURIComponent(car.slug || '') + '">' +
      '<span class="tile-media">' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : ICONS.car) +
        (has(car.status) ? '<span class="tile-tag status-' + esc(car.status) + '">' + esc(statusLabel(car.status)) + '</span>' : '') +
      '</span>' +
      '<span class="tile-body">' +
        (opts.isNew ? '<span class="tile-new"><i aria-hidden="true"></i>' + esc(t('just_arrived')) + '</span>' : '') +
        (has(car.brand) ? '<span class="tile-brand">' + esc(car.brand) + '</span>' : '') +
        '<span class="tile-model">' + esc(car.model || carName(car)) + '</span>' +
      '</span>' +
    '</a>';
  }

  function carTiles(list, covers, opts) {
    return (list || []).map(function (c) { return carTile(c, (covers || {})[c.id], opts); }).join('');
  }

  function multiline(s) { return esc(s).replace(/\r?\n/g, '<br>'); }

  // The showroom's details in the current language; anything missing is left empty and hidden by the caller.
  function showroomInfo() {
    var r = data.showroom || {};
    var c = mainContacts();
    var phone = has(r.phone) ? r.phone : c.phone;
    var wa = has(r.whatsapp) ? r.whatsapp : c.wa;
    return {
      name: pick(r, 'name'), address: pick(r, 'address'), hours: pick(r, 'hours'), map: safeUrl(r.map_url),
      phone: phone, tel: telLink(phone), wa: wa
    };
  }

  // Contact page block: address, hours, phone and WhatsApp, with directions, call and WhatsApp buttons.
  function showroomDetails() {
    var info = showroomInfo();
    var rowsHtml = '';
    if (has(info.address)) rowsHtml += '<li>' + ICONS.pin + '<div><span class="label">' + esc(t('address')) + '</span><span>' + multiline(info.address) + '</span></div></li>';
    if (has(info.hours)) rowsHtml += '<li>' + ICONS.clock + '<div><span class="label">' + esc(t('hours')) + '</span><span>' + multiline(info.hours) + '</span></div></li>';
    // The main number first, then any extra numbers saved in the admin (same number never twice).
    var site = siteInfo();
    var more = function (main, list) {
      var seen = [intlDigits(main || '')];
      return list.filter(function (n) { var d = intlDigits(n); if (seen.indexOf(d) >= 0) return false; seen.push(d); return true; });
    };
    var telLinks = (info.tel ? [info.phone] : []).concat(more(info.phone, site.phones)).map(function (n) {
      var href = telLink(n);
      return href ? '<a href="' + esc(href) + '" dir="ltr">' + esc(displayPhone(n)) + '</a>' : '';
    }).filter(has);
    var waLinks = (has(info.wa) && waLink(info.wa) ? [info.wa] : []).concat(more(info.wa, site.whatsapp)).map(function (n) {
      var href = waLink(n, t('wa_general_msg'));
      return href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener" dir="ltr">' + esc(displayPhone(n)) + '</a>' : '';
    }).filter(has);
    if (telLinks.length) rowsHtml += '<li>' + ICONS.phone + '<div><span class="label">' + esc(t('call')) + '</span>' + telLinks.join('') + '</div></li>';
    if (waLinks.length) rowsHtml += '<li>' + ICONS.wa + '<div><span class="label">' + esc(t('whatsapp')) + '</span>' + waLinks.join('') + '</div></li>';
    var btns = actionBtn({ href: info.map, label: t('directions'), icon: 'pin', cls: 'btn-silver btn-sm', external: true }) +
      actionBtn({ href: info.tel, label: t('call'), icon: 'phone', cls: 'btn-ghost btn-sm' }) +
      actionBtn({ href: waLink(info.wa, t('wa_general_msg')), label: t('whatsapp'), icon: 'wa', cls: 'btn-wa btn-sm', external: true });
    if (!rowsHtml && !btns) return '';
    return (rowsHtml ? '<ul class="showroom-info">' + rowsHtml + '</ul>' : '') +
      (btns ? '<div class="showroom-actions">' + btns + '</div>' : '');
  }

  // site_settings.services: array of strings or objects with title_/name_ and description_/desc_/text_ fields.
  function serviceText(item, field) {
    if (typeof item === 'string') return field === 'title' ? item : '';
    if (!item || typeof item !== 'object') return '';
    var keys = field === 'title' ? ['title', 'name'] : ['description', 'desc', 'text'];
    for (var i = 0; i < keys.length; i++) {
      var v = pick(item, keys[i]);
      if (has(v)) return v;
      if (typeof item[keys[i]] === 'string' && has(item[keys[i]])) return item[keys[i]];
    }
    return '';
  }

  var SERVICE_ICONS = ['key', 'shield', 'wrench', 'plug', 'bolt', 'car'];

  function serviceCards(services) {
    var list = Array.isArray(services) ? services : [];
    var html = list.map(function (s, i) {
      var title = serviceText(s, 'title');
      var desc = serviceText(s, 'desc');
      if (!has(title) && !has(desc)) return '';
      return '<article class="service-card"><span class="service-icon">' + ICONS[SERVICE_ICONS[i % SERVICE_ICONS.length]] + '</span>' +
        (has(title) ? '<h3>' + esc(title) + '</h3>' : '') + (has(desc) ? '<p>' + esc(desc) + '</p>' : '') + '</article>';
    }).join('');
    // Services come only from site_settings.services; nothing is shown when the list is empty.
    return html;
  }

  // Home page after-sales block: copy and a WhatsApp booking button on one side, three service cards on the other.
  function afterSales() {
    var book = actionBtn({ href: waLink(mainContacts().wa, t('wa_service_msg')), label: t('aftersales_book'), icon: 'wa', cls: 'btn-wa', external: true });
    var cards = [['wrench', 'as_maint'], ['gear', 'as_parts'], ['headset', 'as_support']].map(function (c) {
      return '<li class="as-card"><span class="as-icon">' + ICONS[c[0]] + '</span>' +
        '<div><h3>' + esc(t(c[1] + '_title')) + '</h3><p>' + esc(t(c[1] + '_text')) + '</p></div></li>';
    }).join('');
    return '<div class="aftersales">' +
      '<div class="as-copy">' +
        '<p class="as-label">' + esc(t('aftersales_label')) + '</p>' +
        '<h2 class="aftersales-title">' + esc(t('aftersales_title')) + '</h2>' +
        '<p class="as-text">' + esc(t('aftersales_text')) + '</p>' +
        book +
      '</div>' +
      '<ul class="as-cards">' + cards + '</ul>' +
    '</div>';
  }

  function videoEmbed(url) {
    var u;
    try { u = new URL(url); } catch (e) { return null; }
    var host = u.hostname.replace(/^www\.|^m\./, '');
    var id = '';
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
      else {
        var m = u.pathname.match(/^\/(embed|shorts|live)\/([^/?#]+)/);
        if (m) id = m[2];
      }
    }
    if (id && /^[\w-]{6,20}$/.test(id)) return { type: 'iframe', src: 'https://www.youtube-nocookie.com/embed/' + id };
    if (host === 'vimeo.com') {
      var v = u.pathname.match(/^\/(\d{4,12})/);
      if (v) return { type: 'iframe', src: 'https://player.vimeo.com/video/' + v[1] };
    }
    if (/\.(mp4|webm|ogg)$/i.test(u.pathname)) return { type: 'video', src: u.href };
    return null;
  }

  function youtubeId(url) {
    var e = videoEmbed(url);
    var m = e && e.type === 'iframe' && e.src.match(/youtube-nocookie\.com\/embed\/([\w-]+)/);
    return m ? m[1] : '';
  }

  // Thumbnail for a video: its own thumbnail_path, otherwise the YouTube still (16:9, no black bars),
  // otherwise (an uploaded file) the poster given: the car's first photo.
  function videoThumb(v, poster) {
    if (has(v.thumbnail_path)) return photoUrl(v.thumbnail_path);
    var id = youtubeId(safeUrl(v.url));
    if (id) return 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
    return poster && videoFileUrl(v) ? poster : '';
  }

  // Plays a video in a full-screen dialog. Links that cannot be embedded open in a new tab.
  // opts.poster: the picture shown before an uploaded file starts (the car's first photo).
  function playVideo(v, opts) {
    opts = opts || {};
    var file = videoFileUrl(v);
    var url = file || safeUrl(v && v.url);
    if (!url) return;
    var emb = file ? { type: 'video', src: file } : videoEmbed(url);
    if (!emb) { window.open(url, '_blank', 'noopener'); return; }
    var dlg = document.getElementById('video-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'video-dialog';
      dlg.className = 'video-dialog';
      document.body.appendChild(dlg);
      // 'close' arrives a moment later: a video opened again in that moment is kept.
      dlg.addEventListener('close', function () { if (dlg.open) return; dlg.innerHTML = ''; document.documentElement.classList.remove('no-scroll'); });
      dlg.addEventListener('click', function (e) {
        if (e.target === dlg || e.target.closest('.vd-close')) dlg.close();
      });
    }
    var title = has(v.title) ? v.title : t('video_player');
    var media = emb.type === 'iframe'
      ? '<iframe src="' + esc(emb.src + (emb.src.indexOf('?') < 0 ? '?' : '&') + 'autoplay=1&rel=0') + '" title="' + esc(title) + '" allow="autoplay; accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>'
      : videoTag(emb.src, file ? opts.poster : '');
    dlg.setAttribute('aria-label', title);
    dlg.innerHTML = '<div class="vd-inner"><div class="vd-head"><p class="vd-title">' + esc(title) + '</p>' +
      '<button type="button" class="icon-btn vd-close" aria-label="' + esc(t('close')) + '">' + ICONS.close + '</button></div>' +
      '<div class="video-frame">' + media + '</div></div>';
    document.documentElement.classList.add('no-scroll');
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    // The visitor pressed play: start it (a browser that refuses still shows the controls and the poster).
    var vid = dlg.querySelector('video');
    if (vid && typeof vid.play === 'function') { try { var p = vid.play(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* controls stay */ } }
  }

  // poster: the car's first photo, shown on an uploaded file before it plays.
  function videoItem(v, caption, poster) {
    var file = videoFileUrl(v);
    var url = file || safeUrl(v.url);
    if (!url) return '';
    var title = has(v.title) ? v.title : (caption || '');
    var emb = file ? { type: 'video', src: file } : videoEmbed(url);
    var media;
    if (emb && emb.type === 'iframe') {
      media = '<div class="video-frame"><iframe src="' + esc(emb.src) + '" title="' + esc(title || t('videos_title')) + '" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>';
    } else if (emb && emb.type === 'video') {
      media = '<div class="video-frame">' + videoTag(emb.src, file ? poster : '') + '</div>';
    } else {
      media = '<a class="video-frame video-link" href="' + esc(url) + '" target="_blank" rel="noopener">' + ICONS.play + '</a>';
    }
    return '<figure class="video-item">' + media + (title ? '<figcaption>' + esc(title) + '</figcaption>' : '') + '</figure>';
  }

  function videoItems(list, captionFor, posterFor) {
    return (list || []).map(function (v) { return videoItem(v, captionFor ? captionFor(v) : '', posterFor ? posterFor(v) : ''); }).join('');
  }

  function stateBox(kind, text) {
    return '<div class="state state-' + kind + '">' + (kind === 'loading' ? '<span class="spinner" aria-hidden="true"></span>' : '') + '<p>' + esc(text) + '</p></div>';
  }

  var toastTimer = null;
  function toast(msg, linkHtml) {
    var el = ensure('toast', 'div', 'toast', false);
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (linkHtml || '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3200);
  }
  function hideToast() {
    var el = document.getElementById('toast');
    if (el) el.hidden = true;
  }

  /* ---------- Init ---------- */

  applyStatic();
  function boot() {
    renderChrome();
    Promise.all([loadSettings(), loadShowroom()]).then(renderChrome);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.SL = {
    sb: sb, esc: esc, safeUrl: safeUrl, safeHex: safeHex, has: has, waLink: waLink, telLink: telLink,
    mailLink: mailLink, displayPhone: displayPhone, photoUrl: photoUrl, t: t, pick: pick, lang: function () { return lang; },
    setLang: setLang, onLang: onLang, num: num, withUnit: withUnit, price: price, carName: carName,
    carFullName: carFullName, statusLabel: statusLabel, isSold: isSold, groupModels: groupModels, modelOf: modelOf, modelKey: modelKey, trimKey: trimKey, trimExtras: trimExtras, normKey: normKey, energyLabel: energyLabel, bodyLabel: bodyLabel,
    loadSettings: loadSettings, loadShowroom: loadShowroom, loadSiteFile: loadSiteFile, siteInfo: siteInfo, loadBrandList: loadBrandList, mergeBrands: mergeBrands, contentBox: contentBox, imageContentBox: imageContentBox,brandKey: brandKey, mapEmbedUrl: mapEmbedUrl, showroomInfo: showroomInfo, showroomDetails: showroomDetails, loadCoverPhotos: loadCoverPhotos,
    loadPublishedCars: loadPublishedCars, loadVideos: loadVideos, mainContacts: mainContacts, data: data,
    compare: compare, ICONS: ICONS, actionBtn: actionBtn, setWaMessage: setWaMessage, coverColor: coverColor,
    socialLinks: socialLinks, carCard: carCard, carTiles: carTiles, fitLogos: fitLogos, fitStripLogos: fitStripLogos, showroomPicture: showroomPicture, isJustArrived: isJustArrived, brandLogo: brandLogo,
    serviceCards: serviceCards, afterSales: afterSales, videoItems: videoItems, stateBox: stateBox,
    toast: toast, rangeOf: rangeOf, waShareLink: waShareLink, carStatusLabel: carStatusLabel, energyFull: energyFull, allColoursSold: allColoursSold,
    videoThumb: videoThumb, playVideo: playVideo, videoFileUrl: videoFileUrl, filesFirst: filesFirst
  };
})();
