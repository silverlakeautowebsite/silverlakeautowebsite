// Admin panel, served from /admin/ (admin/index.html). Site files are one folder up: see SITE_ROOT.
//
// Rules this file keeps:
// - Every write is a normal insert/update/delete under the database rules (RLS): signed-in users write, visitors only read.
// - A new car is saved as a draft (is_published = false) and only appears on the website after "Publish".
// - Deleting a colour, photo, video, drawing or car only happens from its own button after an "are you sure" box.
//   Saving details never deletes anything.
// - Everything shown is HTML-escaped; every network call has a time limit; every error is shown in plain words.
(function () {
  'use strict';

  var C = window.SL_CONFIG;
  var SITE_ROOT = '../';                 // admin/index.html -> site root
  var BUCKET = C.PHOTO_BUCKET;
  var PHOTO_MAX_SIDE = 1600, PHOTO_QUALITY = 0.75, DRAWING_QUALITY = 0.8, THUMB_MAX_SIDE = 800;
  var MAX_INPUT_BYTES = 40 * 1024 * 1024;   // largest photo we try to open
  var MAX_OUTPUT_BYTES = 5 * 1024 * 1024;   // storage bucket limit
  var DB_MS = 20000, UPLOAD_MS = 90000, CONVERT_MS = 45000;
  var PHOTO_JOBS = 3;                       // photos converted at once, and photos uploaded at once
  var THUMB_SIDE = 320;                     // the quick preview on each card
  var KEEP_WEBP_BYTES = 400 * 1024;         // a WebP this small (and at most PHOTO_MAX_SIDE) is uploaded as it is
  var THUMB_MS = 20000;
  // Uploaded car videos: their own public bucket (see supabase/migrations/20261214120000_car_video_files.sql).
  var VIDEO_BUCKET = C.VIDEO_BUCKET || 'car-videos';
  var VIDEO_MAX_MB = Number(C.VIDEO_MAX_MB) || 50;
  var VIDEO_MAX_BYTES = VIDEO_MAX_MB * 1024 * 1024;   // = the bucket's file_size_limit
  var VIDEO_MIGRATION = '20261214120000_car_video_files.sql';

  var STATUS = [['in_stock', 'In stock'], ['arriving_soon', 'Arriving soon'], ['sold', 'Sold']];
  var ENERGY = [
    ['EV', 'Fully electric. Only a battery, no petrol.'],
    ['PHEV', 'Plug-in hybrid. Battery you can charge + petrol engine.'],
    ['REEV', 'Electric car with a small petrol engine that only charges the battery.'],
    ['DM-i', "BYD's own plug-in hybrid (DM-i)."]
  ];

  // Detail fields: [column, label, kind ('int' | 'num' | 'text' | 'area'), unit, min, max, example]
  var F_NAME = [
    ['trim_name', 'Version', 'text', '', 0, 60, 'Performance AWD'],
    ['body_type', 'Body type', 'text', '', 0, 30, 'SUV, Sedan, Hatchback…']
  ];
  var F_WORDS_EN = [
    ['headline_en', 'Big title (English)', 'text', '', 0, 60, 'Quiet outside.'],
    ['headline_accent_en', 'Coloured end of the title (English)', 'text', '', 0, 60, 'Quick inside.'],
    ['blurb_en', 'Short text (English)', 'area', '', 0, 400, '']
  ];
  var F_WORDS_AR = [
    ['headline_ar', 'Big title (Arabic)', 'text', '', 0, 60, ''],
    ['headline_accent_ar', 'Coloured end of the title (Arabic)', 'text', '', 0, 60, ''],
    ['blurb_ar', 'Short text (Arabic)', 'area', '', 0, 400, '']
  ];
  var F_STATS = [
    ['power_hp', 'Power', 'int', 'hp', 20, 2500, '530'],
    ['accel_0_100', '0–100 km/h', 'num', 'seconds', 1.5, 30, '3.8'],
    ['ev_range_km', 'Electric range', 'int', 'km', 10, 1500, '520'],
    ['total_range_km', 'Total range (with petrol)', 'int', 'km', 100, 3000, '1100'],
    ['torque_nm', 'Torque', 'int', 'Nm', 50, 3000, '670'],
    ['top_speed_kmh', 'Top speed', 'int', 'km/h', 60, 450, '180']
  ];
  var F_BOXES = [
    ['battery_kwh', 'Battery', 'num', 'kWh', 5, 250, '82.5'],
    ['engine', 'Petrol engine', 'text', '', 0, 60, '1.5L turbo (leave empty for EV)'],
    ['transmission', 'Gearbox', 'text', '', 0, 60, 'Single-speed automatic'],
    ['drive', 'Drive', 'text', '', 0, 20, 'AWD, FWD or RWD'],
    ['suspension', 'Suspension', 'text', '', 0, 80, 'Double wishbone / multi-link']
  ];
  var F_DIMS = [
    ['length_mm', 'Length', 'int', 'mm', 2500, 6500, '4800'],
    ['width_mm', 'Width', 'int', 'mm', 1400, 2500, '1875'],
    ['height_mm', 'Height', 'int', 'mm', 1000, 2500, '1460'],
    ['wheelbase_mm', 'Wheelbase', 'int', 'mm', 1800, 4500, '2920'],
    ['weight_kg', 'Weight', 'int', 'kg', 600, 4500, '2185']
  ];
  var ALL_FIELDS = [].concat(F_NAME, F_WORDS_EN, F_WORDS_AR, F_STATS, F_BOXES, F_DIMS);
  var SPEC_FIELDS = [].concat(F_NAME, F_STATS, F_BOXES, F_DIMS);

  // Feature groups. The prefix ("Safety: …") is how the car page sorts features into its groups.
  var FEATURE_GROUPS = [
    ['driving', 'Driving', 'القيادة', /^(driving|drive|performance|powertrain|chassis|engine|motor|battery|handling)$/],
    ['safety', 'Safety', 'الأمان', /^(safety|adas|assistance|driver assistance|security)$/],
    ['comfort', 'Comfort', 'الراحة', /^(comfort|seats?|seating|interior|climate)$/],
    ['tech', 'Technology', 'التكنولوجيا', /^(tech|technology|connectivity|infotainment|multimedia|entertainment)$/],
    ['exterior', 'Exterior', 'الشكل الخارجي', /^(exterior|lighting|lights|design|wheels)$/],
    ['practical', 'Practical', 'العملية', /^(practical|practicality|storage|charging|cargo|convenience)$/]
  ];

  var app = document.getElementById('app');
  var signoutBtn = document.getElementById('signout');

  var S = {
    user: null, cars: [], covers: {}, brands: [], logos: null,
    car: null, colors: [], photos: [], videos: [],
    vup: null, vsize: {}, vlocal: {},  // video file: the upload in progress; known file sizes and local previews by path
    order: {}, coverId: null,          // photos per block (colour id or 'general'), and the cover photo id
    form: null, dirty: false, jobs: [], converting: 0, uploading: 0, prog: {}, coverAuto: false, draftP: null, jobDone: {}, draw: {},
    sel: {},                           // photo id -> true: photos ticked for "Delete selected" (across every colour block)
    hash: '', ignoreHash: false, busy: false,
    search: '', colorNames: {}, orderList: [], dupOk: false
  };

  // The sign-in lasts only while this tab is open (sessionStorage): closing the tab or the browser means typing the
  // email and password again. Sign-ins saved for good in localStorage by older versions are removed, so they stop working.
  // While the tab stays open the sign-in is still renewed quietly (autoRefreshToken).
  var tabStore = null;
  try { tabStore = window.sessionStorage; tabStore.getItem('sl_probe'); } catch (e) { tabStore = null; }
  try {
    for (var li = localStorage.length - 1; li >= 0; li--) {
      var lk = localStorage.key(li);
      if (lk && (/^sb-.*-auth-token/.test(lk) || /^sl_admin_auth/.test(lk))) localStorage.removeItem(lk);
    }
  } catch (e) { /* storage blocked: nothing saved there anyway */ }

  var sb = null;
  try {
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
      auth: { persistSession: !!tabStore, storage: tabStore || undefined, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sl_admin_auth' }
    });
  } catch (e) {
    console.error('[admin] Supabase client failed to start', e);
  }

  /* =========================================================================
     Helpers
     ========================================================================= */

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }
  function has(v) { return v !== null && v !== undefined && String(v).trim() !== ''; }
  function byId(id) { return document.getElementById(id); }
  function rand() { return Math.random().toString(36).slice(2, 8); }

  function withTimeout(p, ms) {
    var timer;
    return Promise.race([
      Promise.resolve(p),
      new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error('timeout')); }, ms || DB_MS); })
    ]).finally(function () { clearTimeout(timer); });
  }

  // Runs a Supabase query with a time limit and throws its error, so callers only need one catch.
  function q(builder, ms) {
    return withTimeout(builder, ms).then(function (r) {
      if (r && r.error) return withBody(r.error).then(function (e) { throw e; });
      return r ? r.data : null;
    });
  }

  /* ---------- Storage errors as the real client gives them ----------
     Checked against the live project on 2026-12-09 with supabase-js 2.45.4: a missing file comes back as
       StorageUnknownError { name: 'StorageUnknownError', message: '{}', originalError: Response { status: 400 } }
     with the body {"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}.
     So the HTTP status and the body (not the message) say what happened. */

  var NOT_FOUND_BODY = /"statusCode"\s*:\s*"?404\b|"error"\s*:\s*"not_found"|Object not found|NoSuchKey/i;

  function storageStatus(e) {
    var o = e && e.originalError;
    return Number((o && typeof o.status === 'number' && o.status) || (e && (e.status || e.statusCode)) || 0) || 0;
  }

  // Reads the body of the Response inside a storage error once (time-limited), so it can be checked and shown.
  function withBody(e) {
    var o = e && e.originalError;
    if (!o || e.__body !== undefined || typeof o.clone !== 'function' || o.bodyUsed) return Promise.resolve(e);
    var read;
    try { read = o.clone().text(); } catch (x) { return Promise.resolve(e); }
    return withTimeout(read, 5000).then(function (t) { e.__body = String(t || '').slice(0, 400); return e; }, function () { return e; });
  }

  // Asks the public address of the file directly (never cached). True only for 404, or 400 whose body says not found.
  function publicSaysMissing(path) {
    var url = C.SUPABASE_URL + '/storage/v1/object/public/' + BUCKET + '/' + path.split('/').map(encodeURIComponent).join('/') + '?check=' + Date.now();
    return withTimeout(fetch(url, { cache: 'no-store', credentials: 'omit' }), DB_MS).then(function (r) {
      if (r.status === 404) return true;
      if (r.status !== 400) return false;
      return r.text().then(function (t) { return NOT_FOUND_BODY.test(t); });
    }).catch(function () { return false; });
  }

  // True only when the error clearly means "this file does not exist". Network errors, time-outs, 401/403,
  // 5xx and anything unclear are false, so the page stops instead of starting empty (and later overwriting).
  function isMissingFile(e, path) {
    if (!e) return Promise.resolve(false);
    return withBody(e).then(function (err) {
      var st = storageStatus(err);
      var o = err.originalError;
      if (o && typeof o.status === 'number') {
        if (st === 404) return true;
        if (st !== 400) return false;
        if (err.__body) return NOT_FOUND_BODY.test(err.__body);
        return path ? publicSaysMissing(path) : false;   // body could not be read: ask the public address
      }
      // Other shapes (newer clients): StorageApiError { message: 'Object not found', statusCode: '404' }.
      var text = [err.message, err.error, err.code].filter(Boolean).join(' ');
      return String(err.statusCode) === '404' || st === 404 || /object not found|not_found|NoSuchKey/i.test(text);
    });
  }

  // The technical text behind an error, for the small "Show details" line.
  function techText(e) {
    if (!e) return '';
    if (typeof e !== 'object') return String(e).slice(0, 600);
    var o = e.originalError, parts = [];
    if (e.name) parts.push(e.name);
    if (e.message !== undefined && e.message !== '') parts.push('message: ' + e.message);
    if (e.code) parts.push('code: ' + e.code);
    if (e.status || e.statusCode) parts.push('status: ' + (e.status || e.statusCode));
    if (o) parts.push('originalError: ' + ((o.constructor && o.constructor.name) || typeof o) +
      (o.status ? ' ' + o.status + (o.statusText ? ' ' + o.statusText : '') : '') + (o.message ? ' ' + o.message : ''));
    if (e.__body) parts.push('body: ' + e.__body);
    if (e.details) parts.push('details: ' + e.details);
    if (e.hint) parts.push('hint: ' + e.hint);
    if (!parts.length) { try { parts.push(JSON.stringify(e)); } catch (x) { parts.push(String(e)); } }
    return parts.join(' · ').slice(0, 600);
  }

  function detailsHtml(e) {
    var t = techText(e);
    return t ? '<details class="ad-details"><summary>Show details</summary><code>' + esc(t) + '</code></details>' : '';
  }

  function friendly(err, what) {
    var m = String((err && (err.message || err.error_description || err.error)) || err || '').toLowerCase();
    var code = err && (err.code || err.statusCode);
    if (navigator.onLine === false) return 'You are offline. Check the internet and try again.';
    if (m === 'timeout') return 'This is taking too long. Check the internet and try again.';
    if (m.indexOf('invalid login') >= 0 || m.indexOf('invalid credentials') >= 0) return 'Wrong email or password. Please try again.';
    if (m.indexOf('jwt') >= 0 || m.indexOf('not authenticated') >= 0 || code === 'PGRST301') return 'You were signed out. Please refresh the page and sign in again.';
    if (code === '42501' || m.indexOf('row-level security') >= 0 || m.indexOf('permission') >= 0) return 'This account is not allowed to change the website.';
    if (code === '23505' || m.indexOf('duplicate') >= 0) return 'A car with this name already exists. Change the model name a little.';
    if (m.indexOf('payload too large') >= 0 || m.indexOf('maximum allowed size') >= 0) return 'This photo is too big even after making it smaller. Try another photo.';
    if (m.indexOf('failed to fetch') >= 0 || m.indexOf('network') >= 0 || m.indexOf('load failed') >= 0) return 'Cannot reach the server. Check the internet and try again.';
    var st = storageStatus(err);
    if (st === 401) return 'You were signed out. Please refresh the page and sign in again.';
    if (st === 403) return 'This account is not allowed to change the website.';
    if (st === 413) return 'This photo is too big even after making it smaller. Try another photo.';
    if (st >= 500) return (what ? what + ' ' : '') + 'The server had a problem. Please try again in a minute.';
    return (what ? what + ' ' : '') + 'Something went wrong. Please try again.';
  }

  function fmtBytes(n) {
    if (!(n > 0)) return '0 KB';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function isStoragePath(p) { return has(p) && !/^https?:\/\//i.test(p) && !/^assets\//i.test(String(p).replace(/^\/+/, '')); }

  function photoUrl(path) {
    if (!has(path)) return '';
    var s = String(path).trim();
    if (/^https:\/\//i.test(s)) return s;
    if (/^http:\/\//i.test(s)) return '';
    s = s.replace(/^\/+/, '');
    var parts = s.split('/');
    if (parts.some(function (p) { return p === '..' || p === '.' || p === ''; })) return '';
    if (/^assets\//i.test(s)) return SITE_ROOT + parts.map(encodeURIComponent).join('/');
    return C.SUPABASE_URL + '/storage/v1/object/public/' + BUCKET + '/' + parts.map(encodeURIComponent).join('/');
  }

  function safeHex(v) {
    if (!has(v)) return '';
    var s = String(v).trim();
    if (s.charAt(0) !== '#') s = '#' + s;
    if (/^#[0-9a-f]{3}$/i.test(s)) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : '';
  }

  function carTitle(c) { return [c.brand, c.model].filter(has).join(' ') || 'New car'; }
  function carSub(c) { return [c.trim_name, c.year].filter(has).join(' · '); }
  function statusLabel(s) { for (var i = 0; i < STATUS.length; i++) if (STATUS[i][0] === s) return STATUS[i][1]; return ''; }

  function slugify(s) {
    return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  }

  var ICON = {
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9L12 3Z" fill="currentColor"/></svg>',
    starLine: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9L12 3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    move: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="m20 20-4-4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z"/><circle cx="7.5" cy="7.5" r="1.5"/></g></svg>',
    gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></g></svg>',
    car: '<svg viewBox="0 0 64 32" aria-hidden="true"><path fill="currentColor" d="M10 22c0-1 .3-2 .8-2.8L15 12c1.2-2 3.3-3 5.6-3h18.6c2 0 3.8.8 5 2.4l4.3 5.6 6.3 1.4c2 .4 3.2 2.2 3.2 4.1V24a2 2 0 0 1-2 2h-3.1a6 6 0 0 0-11.8 0H22.9a6 6 0 0 0-11.8 0H10a2 2 0 0 1-2-2v-2h2Z"/><circle cx="17" cy="26" r="4" fill="currentColor"/><circle cx="48" cy="26" r="4" fill="currentColor"/></svg>'
  };

  /* ---------- Toast and "are you sure" box ---------- */

  var toastTimer = null;
  function toast(msg, bad) {
    var el = byId('toast');
    el.textContent = msg;
    el.classList.toggle('bad', !!bad);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, bad ? 6000 : 2600);
  }

  // Resolves true only when the person presses the "yes" button.
  function ask(o) {
    return new Promise(function (resolve) {
      var d = byId('ask');
      d.innerHTML = '<form method="dialog" class="ask-box">' +
        '<h2>' + esc(o.title) + '</h2>' +
        (o.text ? '<p>' + esc(o.text) + '</p>' : '') +
        '<div class="ask-btns">' +
          '<button type="submit" value="no" class="btn btn-ghost ad-big">' + esc(o.no || 'No, go back') + '</button>' +
          '<button type="submit" value="yes" class="btn ' + (o.danger ? 'ad-btn-danger' : 'btn-wa') + ' ad-big">' + esc(o.yes || 'Yes') + '</button>' +
        '</div></form>';
      d.returnValue = '';
      d.addEventListener('close', function done() {
        d.removeEventListener('close', done);
        resolve(d.returnValue === 'yes');
      });
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
      var noBtn = d.querySelector('button[value="no"]');
      if (noBtn) noBtn.focus();
    });
  }

  function setBusy(btn, text) {
    if (!btn) return function () {};
    var old = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = text || 'Saving…';
    return function () { btn.disabled = false; btn.innerHTML = old; };
  }

  /* =========================================================================
     Sign in
     ========================================================================= */

  function showLogin(msg) {
    S.user = null;
    signoutBtn.hidden = true;
    app.innerHTML =
      '<section class="ad-card ad-login">' +
        '<h1>Sign in</h1>' +
        '<p class="ad-hint">Only for SilverLake Auto staff.</p>' +
        '<form id="login-form" novalidate>' +
          '<label class="ad-field"><span>Email</span>' +
            '<input type="email" id="login-email" autocomplete="username" inputmode="email" required></label>' +
          '<label class="ad-field"><span>Password</span>' +
            '<input type="password" id="login-pass" autocomplete="current-password" required></label>' +
          '<p class="ad-error" id="login-error" role="alert"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</p>' +
          '<button type="submit" class="btn btn-wa ad-big" id="login-btn">Sign in</button>' +
        '</form>' +
      '</section>';

    byId('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = byId('login-email').value.trim();
      var pass = byId('login-pass').value;
      var errEl = byId('login-error');
      var btn = byId('login-btn');
      if (!email || !pass) { errEl.textContent = 'Please type your email and password.'; errEl.hidden = false; return; }
      var done = setBusy(btn, 'Signing in…');
      errEl.hidden = true;
      withTimeout(sb.auth.signInWithPassword({ email: email, password: pass }))
        .then(function (r) {
          if (r.error) throw r.error;
          return startSignedIn(r.data.user);
        })
        .catch(function (err) {
          errEl.textContent = friendly(err);
          errEl.hidden = false;
          done();
        });
    });
  }

  // Any signed-in account may use the panel (the database rules allow every signed-in, non-anonymous user).
  // Anonymous sessions are refused here too.
  function checkAdmin() {
    return withTimeout(sb.auth.getUser()).then(function (r) {
      var u = r && r.data && r.data.user;
      return !!(u && !u.is_anonymous);
    });
  }

  function startSignedIn(user) {
    S.user = user;
    app.innerHTML = '<p class="ad-loading">Loading…</p>';
    return checkAdmin().then(function (ok) {
      if (!ok) {
        S.user = null;
        return withTimeout(sb.auth.signOut()).catch(function () {}).then(function () {
          showLogin('This account is not allowed to change the website. Ask the owner for the right account.');
        });
      }
      signoutBtn.hidden = false;
      route();
    });
  }

  signoutBtn.addEventListener('click', function () {
    if (S.dirty) {
      ask({ title: 'Sign out without saving?', text: 'You have changes that are not saved yet.', yes: 'Sign out', no: 'Stay here' })
        .then(function (yes) { if (yes) doSignOut(); });
    } else doSignOut();
  });
  function doSignOut() {
    S.dirty = false;
    S.user = null;
    withTimeout(sb.auth.signOut()).catch(function () {}).then(function () { location.hash = ''; showLogin(); });
  }

  /* =========================================================================
     Files in storage (used to find all of a car's files when the car is deleted)
     ========================================================================= */

  function listAll(prefix, out, bucket) {
    out = out || [];
    bucket = bucket || BUCKET;
    var PAGE = 1000;
    function page(offset) {
      return q(sb.storage.from(bucket).list(prefix, { limit: PAGE, offset: offset, sortBy: { column: 'name', order: 'asc' } }))
        .then(function (items) {
          items = items || [];
          var subs = [];
          items.forEach(function (it) {
            var full = (prefix ? prefix + '/' : '') + it.name;
            if (it.id === null || !it.metadata) subs.push(full);   // a folder
            else out.push({ path: full, size: Number(it.metadata.size) || 0 });
          });
          return subs.reduce(function (p, s) { return p.then(function () { return listAll(s, out, bucket); }); }, Promise.resolve())
            .then(function () { return items.length === PAGE ? page(offset + PAGE) : out; });
        });
    }
    return page(0);
  }

  /* =========================================================================
     Router: #/  |  #/new  |  #/order  |  #/brands  |  #/settings  |  #/car/<id>   (old links #/car/<id>/<n> still open the car)
     ========================================================================= */

  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var m = h.match(/^car\/([0-9a-f-]{36})(?:\/[1-4])?$/i);
    if (m) return { view: 'car', id: m[1] };
    if (h === 'order') return { view: 'order' };
    if (h === 'settings') return { view: 'settings' };
    if (h === 'brands') return { view: 'brands' };
    if (h === 'new') return { view: 'new' };
    return { view: 'list' };
  }

  function go(hash) {
    if (location.hash === hash) route(); else location.hash = hash;
  }

  window.addEventListener('hashchange', function () {
    if (S.ignoreHash) { S.ignoreHash = false; return; }
    if (!S.user) return;
    if (S.dirty) {
      var target = location.hash;
      S.ignoreHash = true;
      location.hash = S.hash;
      ask({ title: 'Leave without saving?', text: 'You have changes on this page that are not saved yet.', yes: 'Leave without saving', no: 'Stay and save', danger: true })
        .then(function (yes) {
          if (!yes) return;
          S.dirty = false;
          location.hash = target;
        });
      return;
    }
    route();
  });

  window.addEventListener('beforeunload', function (e) {
    if (S.dirty || S.colorDirty || S.jobs.length || S.draftP || drawBusy() || (S.vup && S.vup.state === 'upload')) { e.preventDefault(); e.returnValue = ''; }
  });

  function route() {
    S.hash = location.hash || '#/';
    var r = parseHash();
    window.scrollTo(0, 0);
    if (r.view !== 'settings') SET = null;
    if (r.view === 'settings') return showSettings();
    if (r.view === 'brands') return showBrands();
    if (r.view === 'list') return showList();
    if (r.view === 'order') return showOrder();
    // Photos chosen for a new car that was never saved are dropped when the form is left.
    S.jobs = S.jobs.filter(function (j) { if (j.car === null) { j.cancel = true; revokeThumb(j.thumb); } return j.car !== null; });
    if (r.view === 'new') {
      S.car = null; S.colors = []; S.photos = []; S.videos = [];
      S.dupOk = false;
      // Fresh list, so the duplicate check sees every car.
      return loadCars().catch(function () {}).then(function () { showEditor(); });
    }
    return loadCar(r.id).then(function (ok) { if (ok) showEditor(); });
  }

  /* =========================================================================
     Brand names from a logo file name (used for the starting brand list)
     ========================================================================= */

  function brandName(file) {
    var base = String(file).replace(/\.[a-z0-9]+$/i, '');
    if (base.length <= 3) return base.toUpperCase();
    return base.split('-').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // Brand names for the "Add a car" dropdown: the brand list from the Brands tab (read fresh each time).
  // If the list cannot be read, the old way is used (logos.json + car brands) and "Another brand…" then
  // does not touch the list, so it can never be overwritten by mistake.
  function loadBrands() {
    return loadBrandList().then(function (list) { B.broken = false; return list; }).catch(function () {
      B.broken = true;
      B.list = null;
      return loadLogoFiles().then(function (files) {
        var seen = {}, list = [];
        files.forEach(function (f) { var n = brandName(f), k = brandKey(n); if (k && !seen[k]) { seen[k] = 1; list.push({ name: n, logo: '', key: k }); } });
        return sortBrands(addCarBrands(list));
      });
    }).then(function (list) {
      S.brandTiles = list;   // { name, logo } for the brand tiles in the car form
      S.brands = list.map(function (b) { return b.name; });
      return S.brands;
    });
  }

  /* =========================================================================
     Cars list (home of the panel)
     ========================================================================= */

  function loadCars() {
    return Promise.all([
      q(sb.from('cars').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false })),
      q(sb.from('car_photos').select('car_id,storage_path,sort_order').order('sort_order', { ascending: true })),
      q(sb.from('car_colors').select('car_id,name_en,name_ar'))
    ]).then(function (r) {
      S.cars = r[0] || [];
      S.colorNames = {};
      (r[2] || []).forEach(function (k) { S.colorNames[k.car_id] = (S.colorNames[k.car_id] || '') + ' ' + (k.name_en || '') + ' ' + (k.name_ar || ''); });
      S.covers = {};
      (r[1] || []).forEach(function (p) { if (!S.covers[p.car_id] && has(p.storage_path)) S.covers[p.car_id] = p.storage_path; });
    });
  }

  function showList() {
    S.dirty = false;
    app.innerHTML = '<p class="ad-loading">Loading cars…</p>';
    loadCars().then(renderList).catch(function (e) {
      app.innerHTML = '<section class="ad-card"><h1>Cannot load the cars</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
        '<button type="button" class="btn btn-wa ad-big" data-act="reload">Try again</button></section>';
    });
  }

  function switchHtml(on, label, attrs) {
    return '<button type="button" class="ad-switch" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" ' + attrs + '>' +
      '<span class="ad-knob" aria-hidden="true"></span><span>' + esc(label) + '</span></button>';
  }

  // One row per car: photo, name, status, Featured and Sold ticks, Edit, Delete.
  function carRowHtml(c) {
    var img = photoUrl(S.covers[c.id]);
    return '<li class="ad-car" data-car="' + esc(c.id) + '">' +
      '<a class="ad-car-img" href="#/car/' + esc(c.id) + '" tabindex="-1" aria-hidden="true">' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : ICON.car) + '</a>' +
      '<div class="ad-car-main">' +
        '<p class="ad-car-name">' + esc(carTitle(c)) + '</p>' +
        (carSub(c) ? '<p class="ad-car-sub">' + esc(carSub(c)) + '</p>' : '') +
        '<p class="ad-chips"><span class="ad-chip st-' + esc(c.status) + '">' + esc(statusLabel(c.status)) + '</span>' +
          (c.is_published ? '<span class="ad-chip live">On the website</span>' : '<span class="ad-chip draft">Draft: not on the website yet</span>') +
          (c.is_new ? '<span class="ad-chip">Just arrived</span>' : '') +
          (c.is_featured ? '<span class="ad-chip">Featured</span>' : '') + '</p>' +
      '</div>' +
      '<div class="ad-car-actions">' +
        '<div class="ad-switches">' +
          switchHtml(c.is_featured, 'Featured', 'data-act="featured-row" data-id="' + esc(c.id) + '" aria-label="Featured: ' + esc(carTitle(c)) + '"') +
          switchHtml(c.status === 'sold', 'Sold', 'data-act="sold-row" data-id="' + esc(c.id) + '" aria-label="Sold: ' + esc(carTitle(c)) + '"') +
        '</div>' +
        '<div class="ad-row-btns">' +
          '<a class="btn btn-silver" href="#/car/' + esc(c.id) + '">Edit</a>' +
          '<button type="button" class="btn ad-btn-danger-line" data-act="del-car" data-id="' + esc(c.id) + '">' + ICON.trash + '<span>Delete</span></button>' +
        '</div>' +
      '</div>' +
    '</li>';
  }

  function renderList() {
    app.innerHTML = tabsHtml('cars') +
      '<div class="ad-list-top">' +
        '<a class="btn btn-wa ad-big" href="#/new">' + ICON.plus + '<span>Add a car</span></a>' +
        '<a class="btn btn-ghost ad-big" href="#/order">' + ICON.move + '<span>Home order</span></a>' +
      '</div>' +
      '<h1 class="ad-h1">Your cars <span class="ad-count" id="car-count">' + S.cars.length + '</span></h1>' +
      (S.cars.length
        ? '<label class="ad-search">' + ICON.search + '<span class="sr-only">Search cars</span>' +
            '<input type="search" id="car-search" autocomplete="off" enterkeyhint="search" value="' + esc(S.search) + '"' +
            ' placeholder="Search brand or model · ابحث بالماركة أو الموديل"></label>' +
          '<ul class="ad-cars">' + S.cars.map(carRowHtml).join('') + '</ul>' +
          '<p class="ad-empty" id="no-match" hidden></p>'
        : '<p class="ad-empty">No cars yet. Press “Add a car” to start.</p>');
    var box = byId('car-search');
    if (box) {
      box.addEventListener('input', function () { S.search = box.value; applySearch(); });
      applySearch();
    }
  }

  /* ---------- Search (brand or model, English or Arabic, instant) ---------- */

  // Brand and model names are stored in English only, so common Arabic spellings of brands are listed here.
  // The car's Arabic texts and Arabic colour names are searched too.
  var BRAND_AR = {
    byd: 'بي واي دي بيوايدي', tesla: 'تسلا تيسلا', zeekr: 'زيكر زيكير', deepal: 'ديبال', xpeng: 'اكس بنج اكسبنج',
    nio: 'نيو', 'li-auto': 'لي اوتو', geely: 'جيلي', chery: 'شيري', mg: 'ام جي', toyota: 'تويوتا', hyundai: 'هيونداي',
    kia: 'كيا', volkswagen: 'فولكس فاجن', avatr: 'افاتر', changan: 'شانجان', jetour: 'جيتور', leapmotor: 'ليب موتور',
    voyah: 'فوياه', hongqi: 'هونشي', bmw: 'بي ام دبليو', mercedes: 'مرسيدس', 'mercedes-benz': 'مرسيدس', audi: 'اودي',
    porsche: 'بورش', lotus: 'لوتس', smart: 'سمارت', 'lynk-co': 'لينك', polestar: 'بولستار', aito: 'ايتو', denza: 'دينزا',
    'great-wall': 'جريت وول', haval: 'هافال', ora: 'اورا', exeed: 'اكسيد', baic: 'بايك', gac: 'جاك', aion: 'ايون'
  };

  // Lower case; Arabic without diacritics and with the usual letter variants made the same (أ إ آ -> ا, ة -> ه, ى -> ي).
  function normSearch(v) {
    return String(v || '').toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A')
      .replace(/\u0624/g, '\u0648').replace(/\u0626/g, '\u064A')
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  function carHaystack(c) {
    return normSearch([c.brand, c.model, c.trim_name, c.year, c.slug, BRAND_AR[slugify(c.brand || '')],
      c.headline_ar, c.headline_accent_ar, c.blurb_ar, S.colorNames[c.id]].filter(has).join(' '));
  }

  function carMatches(c, query) {
    var qn = normSearch(query);
    if (!qn) return true;
    var hay = carHaystack(c);
    if (hay.replace(/ /g, '').indexOf(qn.replace(/ /g, '')) >= 0) return true;
    return qn.split(' ').every(function (t) { return hay.indexOf(t) >= 0; });
  }

  function applySearch() {
    var shown = 0;
    app.querySelectorAll('.ad-car[data-car]').forEach(function (li) {
      var c = findCar(li.dataset.car);
      var ok = !!c && carMatches(c, S.search);
      li.hidden = !ok;
      if (ok) shown++;
    });
    var count = byId('car-count');
    if (count) count.textContent = normSearch(S.search) ? shown + ' of ' + S.cars.length : String(S.cars.length);
    var none = byId('no-match');
    if (none) {
      none.hidden = shown > 0;
      none.textContent = 'No car matches “' + S.search.trim() + '”.';
    }
  }

  /* ---------- Home order: drag published cars into the order the website shows them ---------- */

  // The website orders cars by cars.sort_order everywhere (home slider, home tiles and Stock). This screen renumbers
  // the published cars 1, 2, 3 … in the order chosen here. Drafts are not changed.
  function showOrder() {
    S.dirty = false;
    app.innerHTML = '<p class="ad-loading">Loading cars…</p>';
    loadCars().then(function () {
      S.orderList = S.cars.filter(function (c) { return c.is_published; });
      renderOrder();
    }).catch(function (e) {
      app.innerHTML = '<section class="ad-card"><h1>Cannot load the cars</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
        '<button type="button" class="btn btn-wa ad-big" data-act="reload">Try again</button></section>';
    });
  }

  function orderRowHtml(c, i, n) {
    var img = photoUrl(S.covers[c.id]);
    return '<li class="ad-ord" data-item="' + esc(c.id) + '">' +
      '<button type="button" class="ad-ord-move" data-drag aria-label="Drag to move">' + ICON.move + '</button>' +
      '<span class="ad-ord-n">' + (i + 1) + '</span>' +
      '<span class="ad-ord-img">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" draggable="false">' : ICON.car) + '</span>' +
      '<span class="ad-ord-name"><strong>' + esc(carTitle(c)) + '</strong>' +
        '<small>' + esc([carSub(c), statusLabel(c.status)].filter(has).join(' · ')) + '</small>' +
        (c.is_featured ? '<span class="ad-chip live">Featured</span>' : '') + '</span>' +
      '<span class="ad-ord-btns">' +
        '<button type="button" class="ad-ord-btn" data-act="ord-up" data-id="' + esc(c.id) + '" aria-label="Move up"' + (i === 0 ? ' disabled' : '') + '>' + ICON.up + '</button>' +
        '<button type="button" class="ad-ord-btn" data-act="ord-down" data-id="' + esc(c.id) + '" aria-label="Move down"' + (i === n - 1 ? ' disabled' : '') + '>' + ICON.down + '</button>' +
      '</span></li>';
  }

  function renderOrder() {
    var list = S.orderList;
    app.innerHTML =
      '<a class="ad-back" href="#/">' + ICON.back + '<span>All cars</span></a>' +
      '<h1 class="ad-h1">Home order</h1>' +
      '<p class="ad-hint">Drag the cars, or use the arrows. The car at the top comes first on the home page (and in Stock). ' +
        'Cars marked <b>Featured</b> are the ones in the big slider at the top of the home page.</p>' +
      (list.length
        ? '<ol class="ad-order" data-list="order">' + list.map(function (c, i) { return orderRowHtml(c, i, list.length); }).join('') + '</ol>' +
          '<p class="ad-error" id="ord-error" role="alert" hidden></p>' +
          '<button type="button" class="btn btn-wa ad-big ad-sticky-save" data-act="save-order" id="ord-save">Save this order</button>'
        : '<p class="ad-empty">No cars are on the website yet. Publish a car first.</p>');
  }

  function moveInOrder(id, dir, btn) {
    var list = S.orderList;
    var i = -1;
    list.forEach(function (c, k) { if (c.id === id) i = k; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var c = list.splice(i, 1)[0];
    list.splice(j, 0, c);
    S.dirty = true;
    renderOrder();
    // Keep the finger on the same car: focus its arrow again after the redraw.
    var again = app.querySelector('[data-act="' + (btn && btn.dataset.act) + '"][data-id="' + id + '"]');
    if (again && !again.disabled) again.focus();
  }

  function saveHomeOrder(btn) {
    var errEl = byId('ord-error');
    errEl.hidden = true;
    var changes = [];
    S.orderList.forEach(function (c, i) { if (c.sort_order !== i + 1) changes.push([c, i + 1]); });
    if (!changes.length) { S.dirty = false; toast('Order saved.'); return; }
    var done = setBusy(btn);
    changes.reduce(function (p, ch) {
      return p.then(function () {
        return q(sb.from('cars').update({ sort_order: ch[1], updated_at: new Date().toISOString() }).eq('id', ch[0].id).select('id'))
          .then(function (rows) { if (!rows || !rows.length) throw { code: '42501' }; ch[0].sort_order = ch[1]; });
      });
    }, Promise.resolve())
      .then(function () {
        S.dirty = false;
        done();
        toast('Order saved. The website shows it now.');
      })
      .catch(function (e) {
        done();
        errEl.textContent = friendly(e, 'Not everything was saved.') + ' Press “Save this order” again.';
        errEl.hidden = false;
      });
  }

  function findCar(id) { for (var i = 0; i < S.cars.length; i++) if (S.cars[i].id === id) return S.cars[i]; return null; }

  function quickUpdate(id, patch, btn, okMsg) {
    var c = findCar(id);
    if (!c) return;
    var old = {};
    Object.keys(patch).forEach(function (k) { old[k] = c[k]; c[k] = patch[k]; });
    if (btn) btn.disabled = true;
    patch.updated_at = new Date().toISOString();
    q(sb.from('cars').update(patch).eq('id', id).select('id'))
      .then(function (rows) {
        if (!rows || !rows.length) throw { code: '42501' };
        toast(okMsg);
        replaceRow(c);
      })
      .catch(function (e) {
        Object.keys(old).forEach(function (k) { c[k] = old[k]; });
        replaceRow(c);
        toast(friendly(e, 'Not saved.'), true);
      });
  }

  function replaceRow(c) {
    var li = app.querySelector('.ad-car[data-car="' + c.id + '"]');
    if (!li) return;
    var tmp = document.createElement('ul');
    tmp.innerHTML = carRowHtml(c);
    li.replaceWith(tmp.firstChild);
  }

  // Deletes one car: the car row (its colours, photos and videos rows go with it through the database's own
  // ON DELETE CASCADE), then its files in storage.
  function deleteCar(id, btn) {
    var c = findCar(id) || S.car;
    if (!c) return;
    ask({
      title: 'Delete “' + carTitle(c) + '”?',
      text: 'The car, all its photos, colours and videos will be removed from the website and from storage. This cannot be undone.',
      yes: 'Yes, delete the car', no: 'No, keep it', danger: true
    }).then(function (yes) {
      if (!yes) return;
      var done = setBusy(btn, 'Deleting…');
      var paths = [], vpaths = [];
      Promise.all([
        q(sb.from('car_photos').select('storage_path').eq('car_id', id)),
        q(sb.from('car_videos').select('*').eq('car_id', id)),   // '*': storage_path exists only after the video migration
        listAll('cars/' + id).catch(function () { return []; }),
        listAll('cars/' + id, null, VIDEO_BUCKET).catch(function () { return []; })   // no bucket yet: nothing to find
      ]).then(function (r) {
        (r[0] || []).forEach(function (p) { paths.push(p.storage_path); });
        (r[1] || []).forEach(function (v) { paths.push(v.thumbnail_path); vpaths.push(videoFilePath(v)); });
        (r[2] || []).forEach(function (f) { paths.push(f.path); });
        (r[3] || []).forEach(function (f) { vpaths.push(f.path); });
        paths.push(c.drawing_front_path, c.drawing_side_path);
        return q(sb.from('cars').delete().eq('id', id).select('id'));
      }).then(function (rows) {
        if (!rows || !rows.length) throw { code: '42501' };
        return Promise.all([removeFiles(paths), removeFiles(vpaths, VIDEO_BUCKET)]).then(function (oks) { return oks[0] && oks[1]; }).then(function (ok) {
          toast(ok ? 'Car deleted.' : 'Car deleted. Some photo files could not be removed; they are not shown anywhere.', !ok);
          if (parseHash().view === 'car') go('#/'); else showList();
        });
      }).catch(function (e) {
        done();
        toast(friendly(e, 'The car was not deleted.'), true);
      });
    });
  }

  // Removes files from storage (only real storage paths, never files shipped in assets/). Resolves true on success.
  function removeFiles(paths, bucket) {
    var list = [];
    (paths || []).forEach(function (p) { if (isStoragePath(p) && list.indexOf(p) < 0) list.push(String(p).replace(/^\/+/, '')); });
    if (!list.length) return Promise.resolve(true);
    return q(sb.storage.from(bucket || BUCKET).remove(list)).then(function () { return true; })
      .catch(function (e) { console.warn('[admin] remove files', e); return false; });
  }

  /* =========================================================================
     Add / Edit a car: ONE form, one scroll, one Save. The same form for a new car and an existing one.
     Brand, model … → Gemini box → photos → drawings → status → Save as draft / Publish → "More options" (colours, videos).
     ========================================================================= */

  function loadCar(id) {
    app.innerHTML = '<p class="ad-loading">Loading the car…</p>';
    return Promise.all([
      q(sb.from('cars').select('*').eq('id', id).maybeSingle()),
      q(sb.from('car_colors').select('*').eq('car_id', id).order('sort_order', { ascending: true })),
      q(sb.from('car_photos').select('*').eq('car_id', id).order('sort_order', { ascending: true })),
      q(sb.from('car_videos').select('*').eq('car_id', id).order('sort_order', { ascending: true })),
      S.cars.length ? null : loadCars()
    ]).then(function (r) {
      if (!r[0]) {
        app.innerHTML = '<section class="ad-card"><h1>Car not found</h1><p class="ad-hint">It may have been deleted.</p>' +
          '<a class="btn btn-wa ad-big" href="#/">Back to all cars</a></section>';
        return false;
      }
      S.car = r[0];
      S.colors = r[1] || [];
      S.photos = r[2] || [];
      S.videos = r[3] || [];
      buildOrder();
      return true;
    }).catch(function (e) {
      app.innerHTML = '<section class="ad-card"><h1>Cannot load the car</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
        '<button type="button" class="btn btn-wa ad-big" data-act="reload">Try again</button></section>';
      return false;
    });
  }

  function sectionHead(n, title) {
    return '<h2 class="ad-h2"><span class="ad-num">' + n + '</span>' + esc(title) + '</h2>';
  }

  function showEditor() {
    S.dirty = false;
    S.dupOk = false;
    S.prog = {};
    S.draw = {};
    S.sel = {};
    var auto = isAutoDraft(S.car);   // made by the first photo: its brand, model and energy type were not chosen yet
    var c = S.car || { brand: '', model: '', trim_name: '', year: null, energy_type: '', status: 'in_stock', is_new: false, is_featured: false };
    S.brandPick = c.brand || '';
    S.form = formFromCar(S.car);
    if (!S.car) buildOrder();
    var thisYear = new Date().getFullYear();
    var years = '<option value="">Choose the year</option>';
    for (var y = thisYear + 1; y >= 2015; y--) years += '<option value="' + y + '"' + (Number(c.year) === y ? ' selected' : '') + '>' + y + '</option>';
    var cleaned = S.car ? cleanModel(c.brand, c.model) : c.model;

    app.innerHTML =
      '<a class="ad-back" href="#/">' + ICON.back + '<span>All cars</span></a>' +
      '<div class="ad-ed-head"><h1 class="ad-h1" id="car-title"></h1><span id="car-state"></span></div>' +
      '<div class="ad-card ad-carform" id="car-form">' +

        // 1. The car
        '<section class="ad-fsec" id="sec-car">' + sectionHead(1, 'The car') +
          '<div class="ad-field"><span class="ad-label" id="brand-label">Brand</span>' +
            '<div class="ad-brandtiles" id="brand-tiles" role="group" aria-labelledby="brand-label"><p class="ad-loading">Loading brands…</p></div>' +
            '<label class="ad-field" id="brand-other-wrap" hidden><span>Brand name</span>' +
              '<input type="text" id="f-brand-other" maxlength="40" placeholder="e.g. Xpeng"></label>' +
          '</div>' +
          '<div class="ad-grid2">' +
            '<label class="ad-field"><span>Model</span><input type="text" id="f-model" maxlength="60" value="' + esc(cleaned || '') + '" placeholder="e.g. Seal"></label>' +
            '<label class="ad-field"><span>Version <em>(optional)</em></span><input type="text" id="f-trim" maxlength="60" value="' + esc(c.trim_name || '') + '" placeholder="e.g. Performance AWD"></label>' +
          '</div>' +
          '<p class="ad-hint" id="same-model-hint">Same brand and model as another car? The website joins them on one page automatically, as extra colours or trims.</p>' +
          (S.car && cleaned !== c.model ? '<p class="ad-note" id="model-clean">The model name had the brand in front. It is now “' + esc(cleaned) + '”. Press Save to keep it.</p>' : '') +
          '<label class="ad-field ad-year"><span>Year</span><select id="f-year">' + years + '</select></label>' +
          '<fieldset class="ad-field"><legend>Energy type</legend><div class="ad-choices">' +
            ENERGY.map(function (e) {
              return '<label class="ad-choice"><input type="radio" name="f-energy" value="' + esc(e[0]) + '"' + (c.energy_type === e[0] && !auto ? ' checked' : '') + '>' +
                '<span><strong>' + esc(e[0]) + '</strong><small>' + esc(e[1]) + '</small></span></label>';
            }).join('') + '</div></fieldset>' +
          '<div id="car-dup" role="alert" hidden></div>' +
        '</section>' +

        // 2. Gemini
        '<section class="ad-fsec" id="sec-gemini">' + sectionHead(2, 'Details from Gemini') + geminiHtml() + '</section>' +

        // 3. Photos
        '<section class="ad-fsec" id="sec-photos">' + sectionHead(3, 'Photos') +
          '<div id="blocks-main"></div>' +
          '<p class="ad-hint">Photos are made smaller automatically. Tap the <b>star</b> to choose the main photo. Drag the <b>arrows</b> to change the order.</p>' +
        '</section>' +

        // 4. Drawings (like photos, they work on a new car: the first one saves a draft)
        '<section class="ad-fsec" id="sec-drawings">' + sectionHead(4, 'Drawings (front and side, made in Gemini)') +
          '<div class="ad-drawgrid" id="drawings-area"></div>' +
          '<p class="ad-hint">Made with the prompt in <b>admin-prompts/car-drawings-prompt.txt</b>. Front 3:2, side 3:1.</p>' +
        '</section>' +

        // 5. Status
        '<section class="ad-fsec" id="sec-status">' + sectionHead(5, 'Status') +
          '<div class="ad-statusrow">' +
            '<div class="ad-choices ad-choices-3" role="radiogroup" aria-label="Status">' +
              STATUS.map(function (s) {
                return '<label class="ad-choice st-' + s[0] + '"><input type="radio" name="f-status" value="' + s[0] + '"' + (c.status === s[0] ? ' checked' : '') + '>' +
                  '<span><strong>' + esc(s[1]) + '</strong></span></label>';
              }).join('') +
            '</div>' +
            '<div class="ad-switches">' +
              switchHtml(c.is_new, 'Just arrived', 'id="f-new" data-act="form-switch"') +
              switchHtml(c.is_featured, 'Featured on home page', 'id="f-featured" data-act="form-switch"') +
            '</div>' +
          '</div>' +
        '</section>' +

        // 6. Save
        '<section class="ad-fsec ad-savesec" id="sec-save"><div id="car-actions"></div><div id="missing"></div></section>' +

        // 7. More options
        '<details class="ad-group ad-moreopts" id="more-opts"><summary>More options <em>(optional: colours, videos)</em></summary>' +
          '<div class="ad-sub"><h3 class="ad-h3">Colours</h3><div id="colors-area"></div></div>' +
          '<div id="extras"></div>' +
        '</details>' +
      '</div>';

    renderHead();
    renderBrandTiles();
    renderBlocks();
    renderColorsArea();
    renderDrawings();
    renderExtras();
    renderActions();
    wireGemini();

    var form = byId('car-form');
    form.addEventListener('input', onFormEdit);
    form.addEventListener('change', onFormEdit);
  }

  // Any typing or choosing in the form: remember it is not saved, ask the duplicate question again, refresh "What is missing".
  function onFormEdit(e) {
    var t = e.target;
    if (t.dataset && (t.dataset.cedit || t.dataset.upload || t.dataset.drawing || t.dataset.cinside) || (t.hasAttribute && t.hasAttribute('data-vfile')) ||
      /^(oc-|v-)/.test(t.id || '') || t.id === 'gemini') return;   // these save themselves (video file included)
    if (t.dataset && t.dataset.f) S.form.fields[t.dataset.f] = t.value;
    else if (t.dataset && t.dataset.ff) { S.form[t.dataset.ff] = t.value; countFeatures(); }
    if (/^f-(brand-other|model|trim|year)$/.test(t.id)) resetDup();
    S.dirty = true;
    renderMissingSoon();
  }

  function resetDup() {
    S.dupOk = false;
    var d = byId('car-dup');
    if (d) d.hidden = true;
  }

  var missingTimer = null;
  function renderMissingSoon() { clearTimeout(missingTimer); missingTimer = setTimeout(renderMissing, 250); }

  function renderHead() {
    var t = byId('car-title'), st = byId('car-state');
    if (!t) return;
    t.textContent = S.car ? carTitle(S.car) : 'Add a car';
    st.innerHTML = !S.car ? '' : (S.car.is_published
      ? '<span class="ad-chip live">On the website</span>'
      : '<span class="ad-chip draft">Draft: not on the website yet</span>');
  }

  /* ---------- Brand tiles (from the Brands tab list) ---------- */

  function renderBrandTiles() {
    loadBrands().then(function () {
      var wrap = byId('brand-tiles');
      if (!wrap) return;
      var list = S.brandTiles || [];
      var pick = S.brandPick;
      var known = !has(pick) || list.some(function (b) { return brandKey(b.name) === brandKey(pick); });
      if (has(pick) && !known) { byId('f-brand-other').value = pick; S.brandPick = '__other'; }
      else if (has(pick)) S.brandPick = list.filter(function (b) { return brandKey(b.name) === brandKey(pick); })[0].name;
      wrap.innerHTML = list.map(function (b) {
        var on = S.brandPick === b.name;
        var logo = photoUrl(b.logo);
        return '<button type="button" class="ad-brandtile' + (on ? ' on' : '') + '" data-act="pick-brand" data-brand="' + esc(b.name) + '" aria-pressed="' + on + '">' +
          '<span class="ad-brandtile-logo">' + (logo ? '<img src="' + esc(logo) + '" alt="" loading="lazy" data-tile-logo>' : '<b>' + esc(initials(b.name)) + '</b>') + '</span>' +
          '<span class="ad-brandtile-name">' + esc(b.name) + '</span></button>';
      }).join('') +
        '<button type="button" class="ad-brandtile ad-brandtile-other' + (S.brandPick === '__other' ? ' on' : '') + '" data-act="pick-brand" data-brand="__other" aria-pressed="' + (S.brandPick === '__other') + '">' +
          '<span class="ad-brandtile-logo">' + ICON.plus + '</span><span class="ad-brandtile-name">Another brand</span></button>';
      byId('brand-other-wrap').hidden = S.brandPick !== '__other';
      renderMissing();
    });
  }

  function initials(name) {
    return String(name || '').split(/[\s-]+/).filter(Boolean).slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('') || '?';
  }

  function pickBrand(name) {
    S.brandPick = name;
    app.querySelectorAll('.ad-brandtile').forEach(function (b) {
      var on = b.dataset.brand === name;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    byId('brand-other-wrap').hidden = name !== '__other';
    if (name === '__other') byId('f-brand-other').focus();
    S.dirty = true;
    resetDup();
    renderMissing();
  }

  // What the top of the form says right now.
  function basics() {
    function clean(v) { return String(v || '').replace(/\s+/g, ' ').trim(); }
    var other = S.brandPick === '__other';
    var brand = clean(other ? (byId('f-brand-other') || {}).value : S.brandPick);
    return {
      brand: brand, newBrand: other && !!brand,
      model: cleanModel(brand, clean((byId('f-model') || {}).value)),
      trim: clean((byId('f-trim') || {}).value),
      year: (byId('f-year') || {}).value || '',
      energy: (document.querySelector('input[name="f-energy"]:checked') || {}).value || '',
      status: (document.querySelector('input[name="f-status"]:checked') || {}).value || 'in_stock',
      isNew: !!byId('f-new') && byId('f-new').getAttribute('aria-checked') === 'true',
      featured: !!byId('f-featured') && byId('f-featured').getAttribute('aria-checked') === 'true'
    };
  }

  /* ---------- Save as draft / Publish / Save changes ---------- */

  function renderActions() {
    var el = byId('car-actions');
    if (!el) return;
    var c = S.car;
    var live = c && c.is_published;
    var oldErr = byId('save-error');
    var keep = oldErr && !oldErr.hidden ? oldErr.textContent : '';   // a message just shown stays after the redraw
    el.innerHTML = '<p class="ad-error" id="save-error" role="alert"' + (keep ? '' : ' hidden') + '>' + esc(keep) + '</p>' +
      (live
        ? '<div class="ad-savebtns ad-savebtns-1">' +
            '<button type="button" class="btn btn-wa ad-big ad-huge" data-act="save-car" data-mode="keep">' + ICON.check + '<span>Save changes</span></button></div>' +
          '<p class="ad-live-line">' + ICON.check + '<span>This car is on the website.</span> ' +
            '<a href="' + esc(SITE_ROOT + 'car.html?slug=' + encodeURIComponent(c.slug)) + '" target="_blank" rel="noopener">See it</a></p>' +
          '<button type="button" class="btn btn-ghost" data-act="unpublish">Hide from the website (back to draft)</button>'
        : '<div class="ad-savebtns">' +
            '<button type="button" class="btn btn-silver ad-big ad-huge" data-act="save-car" data-mode="draft">Save as draft</button>' +
            '<button type="button" class="btn btn-wa ad-big ad-huge" data-act="save-car" data-mode="publish">Publish</button>' +
          '</div>' +
          '<p class="ad-hint ad-center">A draft is saved but not on the website yet.</p>');
    renderMissing();
  }

  // The plain "What is missing" list under the buttons. must = needed before publishing.
  function missingList() {
    var b = basics(), out = [];
    if (!b.brand) out.push({ must: true, go: 'sec-car', text: 'Choose the brand.' });
    if (!b.model) out.push({ must: true, go: 'f-model', text: 'Type the model.' });
    if (!b.energy) out.push({ must: true, go: 'sec-car', text: 'Choose the energy type.' });
    var n = countOf(S.form);
    if (!n.specs) out.push({ go: 'gemini', text: 'No details from Gemini yet.' });
    else if (!has(S.form.fields.power_hp)) out.push({ go: 'gemini', text: 'No power figure yet.' });
    if (!n.features) out.push({ go: 'gemini', text: 'No features yet.' });
    var pending = myJobs().filter(function (j) { return j.state !== 'error'; }).length;
    if (!S.photos.length && !pending) out.push({ must: true, go: 'sec-photos', text: 'No photos yet.' });
    // Drawings are nice to have, never needed to publish (soft, yellow).
    var c = S.car || {};
    if (!has(c.drawing_front_path) && !has(c.drawing_side_path) && !drawBusy()) out.push({ go: 'sec-drawings', text: 'No drawings yet.' });
    S.colors.forEach(function (col) {
      if (!photosOfColor(col.id).length && !jobsFor(col.id).length) out.push({ go: 'more-opts', text: '“' + (col.name_en || 'A colour') + '” has no photos yet.' });
    });
    return out;
  }

  function renderMissing() {
    var el = byId('missing');
    if (!el || !S.form) return;
    var list = missingList();
    el.innerHTML = list.length
      ? '<div class="ad-checklist"><h3 class="ad-h3">What is missing</h3><ul>' + list.map(function (m) {
          return '<li class="' + (m.must ? 'must' : '') + '"><button type="button" class="ad-linkbtn" data-act="goto" data-target="' + m.go + '">' + esc(m.text) + '</button></li>';
        }).join('') + '</ul></div>'
      : '<p class="ad-ok-line">' + ICON.check + '<span>Nothing is missing.</span></p>';
  }

  function gotoTarget(id) {
    if (id === 'more-opts') byId('more-opts').open = true;
    if (id === 'gemini') { var m = byId('sec-gemini'); if (m) m.scrollIntoView({ block: 'start', behavior: 'smooth' }); var g = byId('gemini'); if (g) g.focus({ preventScroll: true }); return; }
    var el = byId(id);
    if (!el) return;
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) el.focus({ preventScroll: true });
  }

  function saveError(msg, focusId) {
    var errEl = byId('save-error');
    if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    if (focusId) gotoTarget(focusId);
    else if (errEl) errEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return false;
  }

  // mode: 'draft' (new car or draft), 'publish' (save, then put on the website), 'keep' (a live car: save, stays live).
  function saveCar(mode, btn) {
    if (S.saving) return Promise.resolve(false);
    // The first photo is saving the draft right now: wait for it, so the car is not made twice.
    if (!S.car && S.draftP) return S.draftP.then(function () { return saveCar(mode, btn); }, function () { return saveCar(mode, btn); });
    var errEl = byId('save-error');
    if (errEl) errEl.hidden = true;
    var b = basics();
    if (!b.brand) return Promise.resolve(saveError(S.brandPick === '__other' ? 'Please type the brand name.' : 'Please tap the brand.', S.brandPick === '__other' ? 'f-brand-other' : 'sec-car'));
    if (b.newBrand) {
      if (b.brand.length > BRAND_NAME_MAX || /[<>]/.test(b.brand)) return Promise.resolve(saveError('Please use a shorter brand name without < or >.', 'f-brand-other'));
      var already = B.list && brandBy(brandKey(b.brand));
      if (already) { b.brand = already.name; b.newBrand = false; }   // typed an existing brand: use the list's spelling
    }
    if (!b.model) return Promise.resolve(saveError('Please type the model, for example “Seal”.', 'f-model'));
    if (!b.energy) return Promise.resolve(saveError('Please choose the energy type (EV, PHEV, REEV or DM-i).', 'sec-car'));
    if (!slugify(b.brand + ' ' + b.model)) return Promise.resolve(saveError('Please use English letters or numbers in the brand and model.', 'f-model'));
    var v = validateForm();
    if (v.error) { openField(v.field); return Promise.resolve(saveError(v.error)); }
    var auto = isAutoDraft(S.car);
    if ((!S.car || auto) && !S.dupOk) {
      var dup = findDuplicate(b.brand, b.model, b.trim, b.year, S.car && S.car.id);
      if (dup) { S.dupMode = mode; showDuplicate(dup); return Promise.resolve(false); }
    }

    var row = Object.assign({}, v.patch, { brand: b.brand, model: b.model, trim_name: b.trim || null, year: b.year ? Number(b.year) : null,
      energy_type: b.energy, status: b.status, is_new: b.isNew, is_featured: b.featured });
    S.saving = true;
    var busy = setBusy(btn, mode === 'publish' ? 'Publishing…' : 'Saving…');
    var wasNew = !S.car;
    var save;
    if (S.car) {
      row.updated_at = new Date().toISOString();
      var carId = S.car.id;
      // A draft made by the first photo gets its real web address now (it was never on the website, so no link breaks).
      save = (auto ? pickSlug(row, carId).then(function (r) { row.slug = r.slug; }) : Promise.resolve())
        .then(function () { return q(sb.from('cars').update(row).eq('id', carId).select('*').single()); });
    } else save = createCar(row);

    return save.then(function (car) {
      S.car = car;
      S.dirty = false;
      if (b.newBrand) rememberBrand(b.brand);
      if (wasNew) {
        // The address of the form becomes the car's own, without loading the page again.
        S.ignoreHash = true;
        location.hash = '#/car/' + car.id;
        S.hash = location.hash;
        S.jobs.forEach(function (j) {   // photos whose draft could not be saved earlier
          if (j.car !== null) return;
          j.car = car.id;
          if (j.state === 'error' && j.retry) { j.state = j.out ? 'ready' : 'queued'; updateJob(j); }
        });
        renderColorsArea();
        renderExtras();
        pump();
      }
      var note = byId('model-clean');
      if (note) note.remove();
      byId('f-model').value = car.model;
      renderHead();
      if (mode !== 'publish') {
        busy(); S.saving = false;
        renderActions();
        toast(car.is_published ? 'Saved. The website shows the change now.' : 'Saved as draft. It is not on the website yet.');
        return true;
      }
      return publishNow().then(function (ok) { busy(); S.saving = false; renderActions(); return ok; });
    }).catch(function (e) {
      busy(); S.saving = false;
      return saveError(friendly(e, 'Not saved.') + ' Your typing is still here; press the button again.');
    });
  }

  // Waits for the photos still uploading, then puts the car on the website (only with at least one photo).
  function publishNow() {
    return waitJobs().then(function () {
      if (myJobs().some(function (j) { return j.state === 'error'; })) return saveError('Saved as draft, but some photos did not upload. Press “Try again” on them, then Publish.', 'sec-photos');
      if (!S.photos.length) return saveError('Saved as draft. Add at least one photo, then press Publish.', 'sec-photos');
      return q(sb.from('cars').update({ is_published: true, updated_at: new Date().toISOString() }).eq('id', S.car.id).select('*').single())
        .then(function (car) { S.car = car; renderHead(); toast('Published! The car is on the website now.'); return true; })
        .catch(function (e) { return saveError(friendly(e, 'Saved, but not published.') + ' The car is still a draft.'); });
    });
  }

  function myJobs() { var id = S.car ? S.car.id : null; return S.jobs.filter(function (j) { return j.car === id; }); }

  function waitJobs() {
    return new Promise(function (resolve) {
      (function check() {
        var busy = !!S.draftP || myJobs().some(function (j) { return j.state !== 'error'; });
        if (!busy) resolve(); else setTimeout(check, 250);
      })();
    });
  }

  function unpublish(btn) {
    ask({ title: 'Hide this car from the website?', text: 'It stays here as a draft. You can publish it again any time.', yes: 'Yes, hide it', no: 'No, keep it on the website' })
      .then(function (yes) {
        if (!yes) return;
        var done = setBusy(btn, 'Hiding…');
        q(sb.from('cars').update({ is_published: false, updated_at: new Date().toISOString() }).eq('id', S.car.id).select('*').single())
          .then(function (car) { S.car = car; renderHead(); renderActions(); toast('Hidden. The car is a draft again.'); })
          .catch(function (e) { done(); toast(friendly(e, 'Not changed.'), true); });
      });
  }

  // Removes the brand from the start of the model: brand "Mercedes", model "Mercedes-Benz EQS" -> "EQS";
  // brand "BYD", model "BYD Seal" -> "Seal". "MG4" for brand "MG" stays, and a model is never made empty.
  function cleanModel(brand, model) {
    var m = String(model || '').replace(/\s+/g, ' ').trim();
    var b = String(brand || '').replace(/\s+/g, ' ').trim();
    if (!b || m.toLowerCase().indexOf(b.toLowerCase()) !== 0) return m;
    var rest = m.slice(b.length);
    if (/^\s/.test(rest)) rest = rest.replace(/^[\s:,–—-]+/, '');                    // "BYD Seal", "BYD - Seal"
    else if (/^[-–—][A-Za-z]+(\s|$)/.test(rest)) rest = rest.replace(/^\S*\s*/, '');  // "Mercedes-Benz EQS"
    else return m;
    rest = rest.trim();
    return rest || m;
  }

  // Same brand, model, version and year (ignoring capital letters and extra spaces; an empty version matches an empty one).
  function findDuplicate(brand, model, trim, year, exceptId) {
    function n(v) { return String(v === null || v === undefined ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); }
    for (var i = 0; i < S.cars.length; i++) {
      var c = S.cars[i];
      if (c.id === exceptId) continue;
      if (n(c.brand) === n(brand) && n(c.model) === n(model) && n(c.trim_name) === n(trim) && n(c.year) === n(year)) return c;
    }
    return null;
  }

  function showDuplicate(c) {
    var box = byId('car-dup');
    var info = [carSub(c), statusLabel(c.status), c.is_published ? 'on the website' : 'draft'].filter(has).join(' · ');
    box.innerHTML = '<div class="ad-dup"><strong>This car already exists. Edit it instead?</strong>' +
      '<span>' + esc(carTitle(c)) + (info ? ' · ' + esc(info) : '') + '</span>' +
      '<div class="ad-dup-btns">' +
        '<button type="button" class="btn btn-wa ad-big" data-act="dup-edit" data-id="' + esc(c.id) + '">Edit it</button>' +
        '<button type="button" class="btn btn-ghost ad-big" data-act="dup-add">Add anyway</button>' +
      '</div></div>';
    box.hidden = false;
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // New cars are always drafts. The web address (slug) is made once from brand + model and never changes,
  // so links already shared keep working.
  function createCar(row) {
    return pickSlug(row).then(function (r) {
      var ins = Object.assign({}, row, { slug: r.slug, is_published: false, sort_order: r.maxSort + 1 });
      return q(sb.from('cars').insert(ins).select('*').single());
    });
  }

  // A free web address from brand + model (+ year, or -2, -3 …), and the highest sort_order so far.
  function pickSlug(row, exceptId) {
    return q(sb.from('cars').select('id,slug,sort_order')).then(function (all) {
      var taken = {}, maxSort = 0;
      (all || []).forEach(function (c) { if (c.id !== exceptId) taken[c.slug] = 1; maxSort = Math.max(maxSort, Number(c.sort_order) || 0); });
      var base = slugify(row.brand + ' ' + row.model) || 'car';
      var slug = base;
      if (taken[slug] && row.year) slug = base + '-' + row.year;
      for (var i = 2; taken[slug]; i++) slug = base + '-' + i;
      return { slug: slug, maxSort: maxSort };
    });
  }

  /* ---------- Draft made by the first photo ----------
     Photos for a new car start uploading at once: the first photo saves the car as a draft (never published),
     with whatever the form says so far. Its web address is a stand-in ("draft-…") until the first real Save. */

  var DRAFT_SLUG = /^draft-[a-z0-9]+$/;
  function isAutoDraft(c) { return !!(c && !c.is_published && DRAFT_SLUG.test(c.slug || '')); }

  function ensureDraft() {
    if (S.car) return Promise.resolve(S.car);
    if (S.draftP) return S.draftP;
    var b = basics();
    var row = { brand: b.brand || '', model: b.model || '', trim_name: b.trim || null, year: b.year ? Number(b.year) : null,
      status: b.status, is_new: b.isNew, is_featured: b.featured, is_published: false,
      slug: 'draft-' + Date.now().toString(36) + rand().replace(/[^a-z0-9]/g, '') };
    if (b.energy) row.energy_type = b.energy;
    S.draftP = q(sb.from('cars').select('sort_order')).then(function (all) {
      row.sort_order = (all || []).reduce(function (m, c) { return Math.max(m, Number(c.sort_order) || 0); }, 0) + 1;
      return q(sb.from('cars').insert(row).select('*').single());
    }).then(function (car) {
      S.draftP = null;
      var waiting = S.jobs.filter(function (j) { return j.car === null; });
      if (S.car || parseHash().view !== 'new') return car;   // the form was left meanwhile
      S.car = car;
      S.cars.push(car);
      S.ignoreHash = true;
      location.hash = '#/car/' + car.id;
      S.hash = location.hash;
      waiting.forEach(function (j) { j.car = car.id; });
      renderHead();
      renderColorsArea();
      renderDrawings();
      renderExtras();
      renderActions();
      toast('Saved as a draft so the ' + (waiting.length ? 'photos' : 'drawing') + ' can upload. It is not on the website.');
      pump();
      return car;
    }, function (e) {
      S.draftP = null;
      S.jobs.forEach(function (j) {
        if (j.car !== null || j.state === 'error') return;
        j.state = 'error'; j.retry = true;
        j.msg = friendly(e, 'The draft could not be saved, so the photo is waiting.');
        updateJob(j);
      });
      updateProgress('general');
      throw e;
    });
    return S.draftP;
  }

  /* =========================================================================
     Details from Gemini (paste the answer; every box can still be checked and changed by hand)
     ========================================================================= */

  function formFromCar(c) {
    c = c || {};
    var f = {};
    ALL_FIELDS.forEach(function (d) { f[d[0]] = has(c[d[0]]) ? String(c[d[0]]) : ''; });
    return {
      fields: f,
      features_en: (c.features_en || []).join('\n'),
      features_ar: (c.features_ar || []).join('\n')
    };
  }

  // (Named carFieldHtml: the Settings page has its own fieldHtml further down, and the later one would win.)
  function carFieldHtml(d, value) {
    var id = 'f-' + d[0];
    var ar = /_ar$/.test(d[0]);
    var numeric = d[2] === 'int' || d[2] === 'num';
    var input = d[2] === 'area'
      ? '<textarea id="' + id + '" data-f="' + d[0] + '" rows="3" maxlength="' + d[5] + '"' + (ar ? ' dir="rtl" lang="ar"' : '') + '>' + esc(value) + '</textarea>'
      : '<input type="text" id="' + id + '" data-f="' + d[0] + '" value="' + esc(value) + '"' +
        (numeric ? ' inputmode="decimal"' : ' maxlength="' + d[5] + '"') + (ar ? ' dir="rtl" lang="ar"' : '') +
        (d[6] ? ' placeholder="' + esc('e.g. ' + d[6]) + '"' : '') + '>';
    return '<label class="ad-field' + (numeric ? ' ad-num-field' : '') + '"><span>' + esc(d[1]) + (d[3] ? ' <em>(' + esc(d[3]) + ')</em>' : '') + '</span>' +
      (numeric && d[3] ? '<span class="ad-unit-wrap">' + input + '<i>' + esc(d[3]) + '</i></span>' : input) + '</label>';
  }

  // The Gemini box: one paste box and a short result. Every detail box is inside "See or change the details", closed.
  // The version name is the "Version" box at the top of the form, so it is not repeated here.
  function geminiHtml() {
    var f = S.form.fields;
    function group(title, list, cls) {
      return '<div class="ad-sub"><h4 class="ad-h4">' + esc(title) + '</h4><div class="' + (cls || 'ad-grid2') + '">' +
        list.filter(function (d) { return d[0] !== 'trim_name'; }).map(function (d) { return carFieldHtml(d, f[d[0]]); }).join('') + '</div></div>';
    }
    return '<div class="ad-paste">' +
        '<label class="ad-field"><span class="ad-paste-label">Paste the answer from Gemini here</span>' +
          '<textarea id="gemini" rows="5" spellcheck="false" placeholder="{ … }"></textarea></label>' +
        '<p class="ad-hint">Use the prompt in <b>admin-prompts/car-details-prompt.txt</b>. Copy Gemini’s whole answer and paste it here. That is all.</p>' +
        '<div id="gemini-result" role="status" aria-live="polite">' + savedSummaryHtml() + '</div>' +
      '</div>' +
      '<details class="ad-group ad-more" id="s2-more"><summary>See or change the details</summary>' +
        '<div id="s2-form">' +
          group('Body', F_NAME) +
          group('Words for the home page (English)', F_WORDS_EN, 'ad-grid1') +
          group('Words for the home page (Arabic)', F_WORDS_AR, 'ad-grid1') +
          group('6 big numbers', F_STATS, 'ad-grid3') +
          group('5 boxes', F_BOXES) +
          group('Size and weight', F_DIMS, 'ad-grid3') +
          '<div class="ad-sub"><h4 class="ad-h4">Key features <span class="ad-count" id="feat-count"></span></h4>' +
            '<p class="ad-hint">One feature per line. Start each line with its group: Driving:, Safety:, Comfort:, Technology:, Exterior: or Practical:</p>' +
            '<div class="ad-grid2">' +
              '<label class="ad-field"><span>English</span><textarea id="feat-en" data-ff="features_en" rows="10">' + esc(S.form.features_en) + '</textarea></label>' +
              '<label class="ad-field"><span>Arabic</span><textarea id="feat-ar" data-ff="features_ar" rows="10" dir="rtl" lang="ar">' + esc(S.form.features_ar) + '</textarea></label>' +
            '</div></div>' +
        '</div>' +
      '</details>';
  }

  function wireGemini() {
    countFeatures();
    var gem = byId('gemini');
    var gemTimer = null;
    gem.addEventListener('paste', function () { setTimeout(readGemini, 0); });
    gem.addEventListener('input', function () { clearTimeout(gemTimer); gemTimer = setTimeout(readGemini, 700); });
  }

  function countOf(form) {
    return {
      specs: SPEC_FIELDS.filter(function (d) { return has(form.fields[d[0]]); }).length,
      features: featureLines(form.features_en).length
    };
  }

  // What is still missing, in plain words. Each line opens the box to type it.
  function problemsOf(form) {
    var out = [];
    var f = form.fields;
    if (!has(f.power_hp)) out.push(['power_hp', 'No power figure was found. Please type it.']);
    if (!has(f.headline_en)) out.push(['headline_en', 'No big title for the home page was found. Please type it.']);
    if (!featureLines(form.features_en).length) out.push(['feat-en', 'No features were found. Please type them, or ask Gemini again.']);
    else if (!featureLines(form.features_ar).length) out.push(['feat-ar', 'No Arabic features were found. Please type them, or ask Gemini again.']);
    return out;
  }

  function problemsHtml(list) {
    if (!list.length) return '';
    return '<ul class="ad-warns">' + list.map(function (p) {
      return p[0]
        ? '<li><button type="button" class="ad-linkbtn" data-act="fix-field" data-field="' + esc(p[0]) + '">' + esc(p[1]) + '</button></li>'
        : '<li>' + esc(p[1]) + '</li>';
    }).join('') + '</ul>';
  }

  function resultHtml(title, problems) {
    return '<div class="ad-ok"><strong>' + ICON.check + esc(title) + '</strong>' + problemsHtml(problems) + '</div>';
  }

  // Before anything is pasted: what this car already has.
  function savedSummaryHtml() {
    var n = countOf(S.form);
    if (!n.specs && !n.features) return '';
    return resultHtml('Saved: ' + n.specs + ' specs, ' + n.features + ' features', problemsOf(S.form));
  }

  // Opens "See or change the details" and puts the cursor in the box that needs typing.
  function openField(id) {
    var el = byId(id) || byId('f-' + id);
    var more = byId('s2-more');
    if (more) more.open = true;
    if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }

  function featureLines(text) { return String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); }
  function countFeatures() {
    var n = featureLines(S.form.features_en).length;
    var el = byId('feat-count');
    if (el) el.textContent = n || '';
  }

  /* ---------- Reading Gemini's answer ---------- */

  function readGemini() {
    var box = byId('gemini-result');
    if (!box) return;
    var raw = byId('gemini').value;
    if (!raw.trim()) { box.innerHTML = savedSummaryHtml(); return; }
    var r = parseGemini(raw);
    if (!r.ok) {
      box.innerHTML = '<div class="ad-error"><strong>I could not read this answer.</strong><br>' + esc(r.msg) + '</div>';
      return;
    }
    applyParsed(r);
    // Problems: what Gemini gave that looked wrong, then what is still missing.
    var problems = r.warnings.map(function (w) { return ['', w]; });
    problemsOf(S.form).forEach(function (p) { if (!problems.some(function (x) { return x[1] === p[1]; })) problems.push(p); });
    box.innerHTML = resultHtml('Done: ' + r.counts.specs + ' specs, ' + r.counts.features + ' features', problems);
  }

  var SECTION_RE = /^(car|text|texts|words|copy|stats|big_stats|six_stats|boxes|five_boxes|spec_boxes|specs|specifications|dimensions|size|details|technical)$/i;

  function parseGemini(raw) {
    var text = String(raw).trim().replace(/^```[a-z]*\s*/i, '').replace(/\s*```\s*$/, '');
    var a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0) return { ok: false, msg: 'This does not look like Gemini’s answer. The answer must start with {. Ask Gemini again with the prompt from the admin-prompts folder.' };
    var opens = (text.match(/{/g) || []).length, closes = (text.match(/}/g) || []).length;
    if (b < a || closes < opens) return { ok: false, msg: 'The answer is cut off at the end. Go back to Gemini and copy it again, all the way down to the last }.' };
    var body = text.slice(a, b + 1);
    var data = tryJson(body);
    if (data.error) {
      var fixed = body.replace(/[“”„‟″]/g, '"').replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1');
      var again = tryJson(fixed);
      if (again.error) return { ok: false, msg: brokenMsg(fixed, again.error) };
      data = again;
    }
    data = data.value;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, msg: 'The answer must be one block that starts with { and ends with }. Ask Gemini again with the prompt.' };

    var flat = {};
    Object.keys(data).forEach(function (k) {
      var v = data[k];
      if (v && typeof v === 'object' && !Array.isArray(v) && SECTION_RE.test(k)) {
        Object.keys(v).forEach(function (kk) { if (!(kk in flat)) flat[kk] = v[kk]; });
      } else if (!(k in flat)) flat[k] = v;
    });
    // {"headline": {"en": "...", "ar": "..."}} is accepted too.
    ['headline', 'headline_accent', 'blurb'].forEach(function (k) {
      var v = flat[k];
      if (v && typeof v === 'object') { if (!has(flat[k + '_en'])) flat[k + '_en'] = v.en; if (!has(flat[k + '_ar'])) flat[k + '_ar'] = v.ar; }
    });

    // Colours are never read from Gemini: the owner adds them under “More options”. Old answers with "colors" still work;
    // that part is simply ignored.
    var out = { ok: true, fields: {}, warnings: [], features_en: [], features_ar: [], counts: {} };
    ALL_FIELDS.forEach(function (d) {
      var v = flat[d[0]];
      if (v === null || v === undefined) return;
      if (d[2] === 'int' || d[2] === 'num') {
        var n = toNumber(v);
        if (n === null) { if (has(v) && !/^(n\/?a|none|null|-|—|unknown)$/i.test(String(v).trim())) out.warnings.push('“' + d[1] + '” was not a number (' + String(v).slice(0, 30) + '). I left it empty.'); return; }
        if (n < d[4] || n > d[5]) { out.warnings.push('“' + d[1] + '” looks wrong (' + n + ' ' + d[3] + '). I left it empty. Please check it.'); return; }
        out.fields[d[0]] = String(d[2] === 'int' ? Math.round(n) : Math.round(n * 100) / 100);
      } else {
        var s = String(v).trim();
        if (/^(n\/?a|none|null|-|—)$/i.test(s)) return;
        if (d[0] === 'drive') s = normDrive(s);
        out.fields[d[0]] = s.slice(0, d[5]);
      }
    });

    var e = normEnergy(flat.energy_type);
    var top = basics();
    if (has(flat.energy_type) && !e) out.warnings.push('Energy type “' + String(flat.energy_type).slice(0, 20) + '” is not EV, PHEV, REEV or DM-i. Please tap the energy type at the top.');
    else if (e && top.energy && e !== top.energy) out.warnings.push('Gemini says this car is ' + e + ', but the energy type at the top is ' + top.energy + '. Please check it.');
    out.energy = e;
    var yr = toNumber(flat.year);
    if (yr && top.year && Math.round(yr) !== Number(top.year)) out.warnings.push('Gemini says year ' + Math.round(yr) + ', but the year at the top is ' + top.year + '. Please check it.');
    out.year = yr ? Math.round(yr) : null;

    readFeatures(flat, out);

    out.counts.specs = SPEC_FIELDS.filter(function (d) { return has(out.fields[d[0]]); }).length;
    out.counts.features = out.features_en.length;
    var words = ALL_FIELDS.some(function (d) { return has(out.fields[d[0]]); });
    if (!out.counts.specs && !out.counts.features && !words) {
      return { ok: false, msg: 'I could read the answer, but it has none of the expected boxes (like power_hp or features). Use the prompt from the admin-prompts folder and ask Gemini again.' };
    }
    return out;
  }

  function tryJson(s) {
    try { return { value: JSON.parse(s) }; } catch (e) { return { error: e }; }
  }

  function brokenMsg(text, err) {
    var m = String(err && err.message || '');
    var pos = null;
    var p1 = m.match(/position (\d+)/i);
    var p2 = m.match(/line (\d+) column (\d+)/i);
    var line;
    if (p1) { pos = Number(p1[1]); line = text.slice(0, pos).split('\n').length; }
    else if (p2) { line = Number(p2[1]); var lines = text.split('\n'); pos = lines.slice(0, line - 1).join('\n').length + Number(p2[2]); }
    var where = '';
    if (pos !== null) {
      var near = text.slice(Math.max(0, pos - 25), pos + 25).replace(/\s+/g, ' ').trim();
      where = ' It breaks on line ' + line + ', near: “' + near + '”.';
    }
    return 'Something in the answer is broken (often a missing comma or quote mark).' + where +
      ' Go back to Gemini and write: “Send the same JSON again, complete and valid, with nothing else.” Then paste the new answer here.';
  }

  function toNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (!has(v)) return null;
    var s = String(v).replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); }).replace(/,/g, '');
    var m = s.match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  }

  function normEnergy(v) {
    if (!has(v)) return '';
    var s = String(v).toUpperCase().replace(/[\s_]/g, '');
    if (/^(EV|BEV|ELECTRIC|FULLYELECTRIC|BATTERYELECTRIC)$/.test(s)) return 'EV';
    if (/^(PHEV|PLUG-?INHYBRID)$/.test(s)) return 'PHEV';
    if (/^(REEV|EREV|RANGEEXTENDER|RANGE-?EXTENDED(EV)?)$/.test(s)) return 'REEV';
    if (/^DM-?I$/.test(s)) return 'DM-i';
    return '';
  }

  function normDrive(s) {
    var u = s.toUpperCase();
    if (/\b(AWD|ALL[- ]WHEEL)/.test(u)) return 'AWD';
    if (/\b(4WD|4X4|FOUR[- ]WHEEL)/.test(u)) return '4WD';
    if (/\b(RWD|REAR[- ]WHEEL)/.test(u)) return 'RWD';
    if (/\b(FWD|FRONT[- ]WHEEL)/.test(u)) return 'FWD';
    return s;
  }

  function groupOf(name) {
    var k = String(name || '').trim().toLowerCase();
    for (var i = 0; i < FEATURE_GROUPS.length; i++) if (FEATURE_GROUPS[i][0] === k || FEATURE_GROUPS[i][3].test(k)) return FEATURE_GROUPS[i];
    return null;
  }

  function cleanFeature(s) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200); }

  function readFeatures(flat, out) {
    var list = flat.features || flat.key_features;
    if (Array.isArray(list)) {
      list.slice(0, 80).forEach(function (it) {
        if (typeof it === 'string') { var s = cleanFeature(it); if (s) out.features_en.push(s); return; }
        if (!it || typeof it !== 'object') return;
        var g = groupOf(it.group || it.category);
        var en = cleanFeature(it.en || it.text_en || it.name_en);
        var ar = cleanFeature(it.ar || it.text_ar || it.name_ar);
        if (!g && (it.group || it.category)) out.warnings.push('Feature group “' + String(it.group || it.category).slice(0, 20) + '” is unknown; the feature goes under “More features”.');
        if (en) out.features_en.push(g ? g[1] + ': ' + en : en);
        if (ar) out.features_ar.push(g ? g[2] + ': ' + ar : ar);
      });
    }
    ['features_en', 'features_ar'].forEach(function (k) {
      if (!out[k].length && Array.isArray(flat[k])) out[k] = flat[k].map(cleanFeature).filter(Boolean).slice(0, 80);
    });
  }

  // Fills the form with what Gemini gave. Boxes Gemini left out keep what was there.
  function applyParsed(r) {
    Object.keys(r.fields).forEach(function (k) {
      S.form.fields[k] = r.fields[k];
      var el = byId('f-' + k);
      if (el) el.value = r.fields[k];
    });
    if (r.features_en.length) { S.form.features_en = r.features_en.join('\n'); byId('feat-en').value = S.form.features_en; }
    if (r.features_ar.length) { S.form.features_ar = r.features_ar.join('\n'); byId('feat-ar').value = S.form.features_ar; }
    countFeatures();
    // The boxes at the top are filled only when they are still empty: what the owner chose always wins.
    var trim = byId('f-trim'), year = byId('f-year');
    if (trim && !trim.value.trim() && has(r.fields.trim_name)) trim.value = r.fields.trim_name;
    if (year && !year.value && r.year && year.querySelector('option[value="' + r.year + '"]')) year.value = String(r.year);
    if (r.energy && !document.querySelector('input[name="f-energy"]:checked')) {
      var radio = document.querySelector('input[name="f-energy"][value="' + r.energy + '"]');
      if (radio) radio.checked = true;
    }
    S.dirty = true;
    renderMissing();
  }

  /* ---------- Checking the detail boxes before saving (saving never deletes anything) ---------- */

  function validateForm() {
    var f = S.form.fields, patch = {}, i, d;
    for (i = 0; i < ALL_FIELDS.length; i++) {
      d = ALL_FIELDS[i];
      var v = String(f[d[0]] || '').trim();
      if (!v) { patch[d[0]] = null; continue; }
      if (d[2] === 'int' || d[2] === 'num') {
        var n = Number(v.replace(/,/g, ''));
        if (!isFinite(n)) return { error: '“' + d[1] + '” must be a number, like ' + d[6] + '.', field: d[0] };
        if (n < d[4] || n > d[5]) return { error: '“' + d[1] + '” looks wrong (' + v + ' ' + d[3] + '). It should be between ' + d[4] + ' and ' + d[5] + '.', field: d[0] };
        patch[d[0]] = d[2] === 'int' ? Math.round(n) : Math.round(n * 100) / 100;
      } else {
        if (v.length > d[5]) return { error: '“' + d[1] + '” is too long. Please make it shorter.', field: d[0] };
        patch[d[0]] = v;
      }
    }
    var fe = featureLines(S.form.features_en), fa = featureLines(S.form.features_ar);
    if (fe.length > 80 || fa.length > 80) return { error: 'Too many features. Keep at most 80 lines.', field: 'feat-en' };
    if (fe.concat(fa).some(function (s) { return s.length > 200; })) return { error: 'One feature line is too long. Keep each line short.', field: 'feat-en' };
    patch.features_en = fe.map(cleanFeature);
    patch.features_ar = fa.map(cleanFeature);
    return { patch: patch };
  }

  /* =========================================================================
     Photos, and colours with their own photos (the owner adds the colours)
     ========================================================================= */

  function blockKeys() { return S.colors.map(function (c) { return c.id; }).concat(['general']); }
  function keyOf(p) { return p.color_id || 'general'; }
  function findPhoto(id) { for (var i = 0; i < S.photos.length; i++) if (S.photos[i].id === id) return S.photos[i]; return null; }

  // S.order[key] holds each block in display order: saved photos, and photo jobs still on their way (they keep
  // their place, so finishing never moves anything). The cover is the photo with the lowest sort_order.
  function buildOrder() {
    S.order = {};
    blockKeys().forEach(function (k) { S.order[k] = []; });
    var sorted = S.photos.slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); });
    sorted.forEach(function (p) { var k = keyOf(p); (S.order[k] || (S.order[k] = [])).push(p); });
    myJobs().forEach(function (j) { (S.order[j.key] || (S.order[j.key] = [])).push(j); });
    S.coverId = sorted.length ? sorted[0].id : null;
    S.coverAuto = false;
  }

  function isJob(x) { return !!(x && x.isJob); }
  function findJob(id) { for (var i = 0; i < S.jobs.length; i++) if (S.jobs[i].id === id) return S.jobs[i]; return null; }
  function itemById(id) { return findPhoto(id) || findJob(id) || S.jobDone[id] || null; }

  // The block's cards in order; a job that is somehow not in the list yet goes at the end.
  function blockItems(k) {
    var list = S.order[k] || [];
    return list.concat(jobsFor(k).filter(function (j) { return list.indexOf(j) < 0; }));
  }

  // Writes sort_order: the cover first (the website uses it on cards and the home slider), then every block in
  // colour order. Only rows whose number changes are written.
  function saveOrder() {
    var all = [];
    blockKeys().forEach(function (k) { all = all.concat((S.order[k] || []).filter(function (p) { return !isJob(p); })); });
    var cover = findPhoto(S.coverId);
    if (cover) all = [cover].concat(all.filter(function (p) { return p !== cover; }));
    var changes = [];
    all.forEach(function (p, i) { if (p.sort_order !== i) changes.push([p, i]); });
    if (!changes.length) return Promise.resolve();
    return Promise.all(changes.map(function (c) {
      return q(sb.from('car_photos').update({ sort_order: c[1] }).eq('id', c[0].id).select('id')).then(function () { c[0].sort_order = c[1]; });
    })).catch(function (e) {
      toast(friendly(e, 'The new order was not saved.'), true);
      return q(sb.from('car_photos').select('*').eq('car_id', S.car.id).order('sort_order', { ascending: true }))
        .then(function (rows) { S.photos = rows || []; buildOrder(); renderBlocks(); }).catch(function () {});
    });
  }

  // Common colours: English name, Egyptian Arabic name, colour dot. One tap adds the colour.
  var COMMON_COLORS = [
    ['Black', 'أسود', '#111111'], ['White', 'أبيض', '#F4F4F4'], ['Silver', 'فضي', '#C0C0C0'], ['Grey', 'رصاصي', '#7A7A7A'],
    ['Blue', 'أزرق', '#1F4E9C'], ['Red', 'أحمر', '#C0262D'], ['Green', 'أخضر', '#2E7D32'], ['Brown', 'بني', '#6B4A2F'],
    ['Beige', 'بيج', '#D9C7A7'], ['Orange', 'برتقاني', '#E8701A'], ['Yellow', 'أصفر', '#F2C500'], ['Gold', 'دهبي', '#B8963E'],
    ['Purple', 'موف', '#6A3D9A']
  ];

  function colorByName(name) {
    var k = String(name || '').trim().toLowerCase();
    return S.colors.filter(function (c) { return String(c.name_en || '').trim().toLowerCase() === k; })[0] || null;
  }
  function photosOfColor(id) { return S.photos.filter(function (p) { return p.color_id === id; }); }

  // The colours part of "More options". Colours need a saved car, so a new car first asks for one Save.
  function renderColorsArea() {
    var el = byId('colors-area');
    if (!el) return;
    if (!S.car) {
      el.innerHTML = '<p class="ad-note">Press <b>Save as draft</b> once. Then you can add colours and videos here.</p>';
      return;
    }
    el.innerHTML =
      '<p class="ad-hint">Only if the car comes in more than one colour. Tap a colour: a box for its photos appears under it. ' +
        'On the website, pressing a colour dot shows that colour’s photos.</p>' +
      '<div class="ad-tapcolors" id="tapcolors"></div>' +
      '<details class="ad-other" id="other-color"><summary>' + ICON.plus + '<span>Another colour</span></summary>' +
        '<div class="ad-other-body">' +
          '<label class="ad-field"><span>Colour name (English)</span><input type="text" id="oc-name" maxlength="40" placeholder="e.g. Aurora Green"></label>' +
          '<label class="ad-field"><span>Colour name (Arabic) <em>(optional)</em></span><input type="text" id="oc-name-ar" maxlength="40" dir="rtl" lang="ar"></label>' +
          '<label class="ad-field"><span>Pick the colour</span><span class="ad-picker"><input type="color" id="oc-hex" value="#3A6B5A"></span></label>' +
          '<p class="ad-error" id="oc-error" role="alert" hidden></p>' +
          '<button type="button" class="btn btn-silver ad-big" data-act="add-other">' + ICON.plus + '<span>Add this colour</span></button>' +
        '</div></details>' +
      '<div id="unused"></div>' +
      '<div id="blocks"></div>';
    renderBlocks();
  }

  function renderTapColors() {
    var el = byId('tapcolors');
    if (!el) return;
    el.innerHTML = COMMON_COLORS.map(function (c, i) {
      var added = !!colorByName(c[0]);
      return '<button type="button" class="ad-tapcolor' + (added ? ' added' : '') + '" data-act="add-common" data-i="' + i + '" aria-pressed="' + added + '">' +
        '<span class="ad-dot" style="background:' + c[2] + '"></span><span>' + esc(c[0]) + '</span>' +
        (added ? '<span class="ad-tap-ok" aria-label="added">' + ICON.check + '</span>' : '') + '</button>';
    }).join('');
  }

  function renderUnused() {
    var el = byId('unused');
    if (!el) return;
    var n = S.colors.filter(function (c) { return !photosOfColor(c.id).length && !jobsFor(c.id).length; }).length;
    el.innerHTML = n && S.colors.length > 1
      ? '<button type="button" class="btn ad-btn-danger-line ad-unused" data-act="del-unused">' + ICON.trash +
        '<span>Delete all colours I did not add photos to (' + n + ')</span></button>'
      : '';
  }

  function colorEditHtml(col) {
    var id = esc(col.id);
    var inside = !!safeHex(col.interior_hex);
    return '<details class="ad-color-edit"><summary>Change the name or colour</summary><div class="ad-grid2">' +
      '<label class="ad-field"><span>Name (English)</span><input type="text" maxlength="40" data-cedit="name_en" data-id="' + id + '" value="' + esc(col.name_en) + '"></label>' +
      '<label class="ad-field"><span>Name (Arabic)</span><input type="text" maxlength="40" dir="rtl" lang="ar" data-cedit="name_ar" data-id="' + id + '" value="' + esc(col.name_ar) + '"></label>' +
      '<label class="ad-field"><span>Outside colour</span><span class="ad-picker"><input type="color" data-cedit="exterior_hex" data-id="' + id + '" value="' + esc(safeHex(col.exterior_hex) || '#000000') + '"></span></label>' +
      '<div class="ad-field"><label class="ad-check-line"><input type="checkbox" data-cinside="' + id + '"' + (inside ? ' checked' : '') + '><span>It has an inside colour <em>(optional)</em></span></label>' +
        '<span class="ad-picker"' + (inside ? '' : ' hidden') + '><input type="color" data-cedit="interior_hex" data-id="' + id + '" value="' + esc(safeHex(col.interior_hex) || '#1C1C1C') + '" aria-label="Inside colour"></span></div>' +
    '</div></details>';
  }

  // The main photo box (photos without a colour; always there) and, under "More options", one box per colour.
  function itemHtml(x) { return isJob(x) ? jobHtml(x) : photoHtml(x); }

  function renderBlocks() {
    if (drag) { S.renderAfterDrag = true; return; }   // never redraw under a finger that is dragging
    var main = byId('blocks-main');
    if (main) {
      var list = blockItems('general');
      main.innerHTML = '<section class="ad-block ad-block-main" data-block="general">' +
        '<label class="ad-bigdrop">' +
          '<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple data-upload="general" class="sr-only">' +
          ICON.plus + '<strong>Click to add the car photos</strong><span>(you can choose many)</span>' +
          (S.colors.length ? '<small>These photos show with every colour. Each colour’s own photos are under “More options”.</small>' : '') +
        '</label>' +
        pasteZoneHtml('photos:general', 'Paste a photo') +
        progressHtml('general') +
        selBarHtml() +
        (list.length ? '<div class="ad-photos" data-grid="general">' + list.map(itemHtml).join('') + '</div>' : '') +
      '</section>';
    }
    var wrap = byId('blocks');
    if (wrap) {
      renderTapColors();
      renderUnused();
      wrap.innerHTML = S.colors.map(function (col) {
        var k = col.id;
        var items = blockItems(k);
        var photos = items.filter(function (x) { return !isJob(x); });
        return '<section class="ad-block ad-block-color" data-block="' + esc(k) + '">' +
          '<div class="ad-block-head">' +
            '<span class="ad-dot" style="background:' + esc(safeHex(col.exterior_hex) || '#000000') + '"></span>' +
            '<h3>' + esc(col.name_en || 'Colour') + ' <span class="ad-count">' + photos.length + '</span></h3>' +
          '</div>' +
          pasteZoneHtml('photos:' + k, 'Paste a photo of this colour') +
          progressHtml(k) +
          '<div class="ad-photos" data-grid="' + esc(k) + '">' + items.map(itemHtml).join('') + addTileHtml(k) + '</div>' +
          '<div class="ad-color-tools">' +
            switchHtml(col.is_sold, 'Mark this colour as sold', 'data-act="color-sold" data-id="' + esc(col.id) + '"') +
            '<button type="button" class="btn btn-sm ad-btn-danger-line" data-act="del-color" data-id="' + esc(col.id) + '">' + ICON.trash + '<span>Delete colour</span></button>' +
          '</div>' +
          colorEditHtml(col) +
        '</section>';
      }).join('');
    }
    renderMissing();
  }

  /* ---------- Colours: added, changed and deleted straight away ---------- */

  function addColor(nameEn, nameAr, hex, btn) {
    nameEn = String(nameEn || '').replace(/\s+/g, ' ').trim();
    var have = colorByName(nameEn);
    if (have) { toast('“' + have.name_en + '” is already added.'); scrollToBlock(have.id); return Promise.resolve(false); }
    var sort = S.colors.reduce(function (m, c) { return Math.max(m, Number(c.sort_order) || 0); }, -1) + 1;
    var row = { car_id: S.car.id, name_en: nameEn, name_ar: has(nameAr) ? String(nameAr).trim() : null,
      exterior_hex: safeHex(hex) || '#000000', interior_hex: null, is_sold: false, sort_order: sort };
    if (btn) btn.disabled = true;
    return q(sb.from('car_colors').insert(row).select('*').single())
      .then(function (col) {
        S.colors.push(col);
        S.order[col.id] = [];
        renderBlocks();
        toast('“' + col.name_en + '” added. Now add its photos.');
        scrollToBlock(col.id);
        return true;
      })
      .catch(function (e) { toast(friendly(e, 'The colour was not added.'), true); return false; })
      .finally(function () { if (btn) btn.disabled = false; });
  }

  function scrollToBlock(id) {
    var el = app.querySelector('[data-block="' + id + '"]');
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function addOtherColor(btn) {
    var err = byId('oc-error');
    var name = byId('oc-name').value.replace(/\s+/g, ' ').trim();
    err.hidden = true;
    if (!name) { err.textContent = 'Please type the colour name.'; err.hidden = false; byId('oc-name').focus(); return; }
    if (/[<>]/.test(name)) { err.textContent = 'Please do not use < or > in the name.'; err.hidden = false; return; }
    addColor(name, byId('oc-name-ar').value, byId('oc-hex').value, btn).then(function (ok) {
      if (!ok) return;
      byId('oc-name').value = '';
      byId('oc-name-ar').value = '';
      byId('other-color').open = false;
    });
  }

  // Name or colour changed: saved as soon as the box is left (or the colour picked). Next waits for it.
  S.colorSaving = Promise.resolve(true);
  function saveColorField(id, field, value) {
    var col = S.colors.filter(function (c) { return c.id === id; })[0];
    if (!col) return;
    var v = field === 'name_en' || field === 'name_ar' ? String(value || '').replace(/\s+/g, ' ').trim() : (value === null ? null : safeHex(value));
    if (field === 'name_en' && !v) { toast('A colour needs an English name. The old name is kept.', true); renderBlocks(); return; }
    if ((field === 'name_en' || field === 'name_ar') && /[<>]/.test(v)) { toast('Please do not use < or > in the name.', true); return; }
    if ((col[field] || null) === (v || null)) { S.colorDirty = false; return; }
    var patch = {};
    patch[field] = v || null;
    S.colorDirty = true;
    S.colorSaving = S.colorSaving.then(function () {
      return q(sb.from('car_colors').update(patch).eq('id', id).eq('car_id', S.car.id).select('*'))
        .then(function (rows) {
          if (!rows || !rows.length) throw { code: '42501' };
          col[field] = patch[field];
          if (field === 'name_en' || field === 'exterior_hex') {
            var block = app.querySelector('[data-block="' + id + '"]');
            if (block && field === 'name_en') block.querySelector('h3').firstChild.textContent = col.name_en + ' ';
            if (block && field === 'exterior_hex') block.querySelector('.ad-block-head .ad-dot').style.background = col.exterior_hex;
            renderTapColors();
          }
          toast('Colour saved.');
          return true;
        })
        .catch(function (e) { toast(friendly(e, 'The colour change was not saved.'), true); return false; });
    });
    S.colorSaving.then(function () { S.colorDirty = false; });
  }



  // "Delete colour": its own button with an "are you sure" box. Removes the colour, its photos and their files.
  function deleteColor(id, btn) {
    var k = S.colors.filter(function (c) { return c.id === id; })[0];
    if (!k) return;
    var name = k.name_en || 'this colour';
    var photos = photosOfColor(k.id);
    ask({
      title: 'Delete the colour “' + name + '”?',
      text: (photos.length ? 'Its ' + photos.length + ' photo' + (photos.length === 1 ? '' : 's') + ' will be deleted too. ' : '') + 'This cannot be undone.',
      yes: 'Yes, delete the colour', no: 'No, keep it', danger: true
    }).then(function (yes) {
      if (!yes) return;
      var done = setBusy(btn, 'Deleting…');
      removeColors([k]).then(function () { toast('Colour deleted.'); })
        .catch(function (e) { done(); toast(friendly(e, 'The colour was not deleted.'), true); });
    });
  }

  // Removes colours one by one: first their photo rows, then the colour row, then the photo files.
  function removeColors(list) {
    var carId = S.car.id;
    return list.reduce(function (p, k) {
      return p.then(function () {
        return q(sb.from('car_photos').delete().eq('car_id', carId).eq('color_id', k.id).select('id,storage_path'))
          .then(function (rows) {
            return q(sb.from('car_colors').delete().eq('id', k.id).eq('car_id', carId).select('id')).then(function (r) {
              if (!r || !r.length) throw { code: '42501' };
              S.colors = S.colors.filter(function (c) { return c.id !== k.id; });
              S.photos = S.photos.filter(function (ph) { return ph.color_id !== k.id; });
              return removeFiles((rows || []).map(function (ph) { return ph.storage_path; }));
            });
          });
      });
    }, Promise.resolve()).finally(function () {
      buildOrder();
      renderBlocks();
    });
  }

  // "Delete all colours I did not add photos to": checks the photos again first, so a colour with photos is never removed.
  function deleteUnusedColors(btn) {
    var done = setBusy(btn, 'Checking…');
    q(sb.from('car_photos').select('id,color_id').eq('car_id', S.car.id)).then(function (rows) {
      done();
      var used = {};
      (rows || []).forEach(function (p) { if (p.color_id) used[p.color_id] = 1; });
      var list = S.colors.filter(function (c) { return !used[c.id] && !jobsFor(c.id).length; });
      if (!list.length) { toast('Every colour has photos. Nothing to delete.'); renderBlocks(); return; }
      return ask({
        title: 'Delete ' + list.length + ' colour' + (list.length === 1 ? '' : 's') + ' with no photos?',
        text: list.map(function (c) { return c.name_en || '?'; }).join(', ') + '. Colours with photos stay. This cannot be undone.',
        yes: 'Yes, delete ' + (list.length === 1 ? 'it' : 'them'), no: 'No, keep them', danger: true
      }).then(function (yes) {
        if (!yes) return;
        var b2 = byId('unused') && byId('unused').querySelector('button');
        if (b2) setBusy(b2, 'Deleting…');
        return removeColors(list).then(function () { toast(list.length + ' colour' + (list.length === 1 ? '' : 's') + ' deleted.'); });
      });
    }).catch(function (e) { done(); toast(friendly(e, 'Nothing was deleted.'), true); });
  }

  function addTileHtml(k) {
    return '<label class="ad-add-tile">' +
      '<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple data-upload="' + esc(k) + '" class="sr-only">' +
      ICON.plus + '<span>Add photos</span><small>or drop them here</small></label>';
  }

  // A photo uploaded in this visit shows its small local preview (no download, no flicker); others load from storage.
  function photoHtml(p, justDone) {
    var cover = p.id === S.coverId, sel = !!S.sel[p.id];
    return '<div class="ad-ph' + (cover ? ' is-cover' : '') + (sel ? ' is-sel' : '') + (justDone ? ' ad-ph-done' : '') + '" data-pid="' + esc(p.id) + '" data-item="' + esc(p.id) + '">' +
      '<img src="' + esc(p._thumb || photoUrl(p.storage_path)) + '" alt="" loading="lazy" decoding="async" draggable="false">' +
      '<label class="ad-ph-sel" title="Select"><input type="checkbox" data-sel="' + esc(p.id) + '"' + (sel ? ' checked' : '') + ' aria-label="Select this photo"></label>' +
      (justDone ? '<span class="ad-ph-tick" aria-label="Uploaded">' + ICON.check + '</span>' : '') +
      '<button type="button" class="ad-ph-star" data-act="cover" data-id="' + esc(p.id) + '" aria-pressed="' + cover + '" aria-label="' + (cover ? 'This is the main photo' : 'Make this the main photo') + '">' +
        (cover ? ICON.star : ICON.starLine) + '</button>' +
      (cover ? '<span class="ad-ph-main">Main photo</span>' : '') +
      '<div class="ad-ph-tools">' +
        '<button type="button" class="ad-ph-btn" data-act="left" data-id="' + esc(p.id) + '" aria-label="Move left">' + ICON.left + '</button>' +
        '<button type="button" class="ad-ph-btn ad-ph-move" data-drag aria-label="Drag to move">' + ICON.move + '</button>' +
        '<button type="button" class="ad-ph-btn" data-act="right" data-id="' + esc(p.id) + '" aria-label="Move right">' + ICON.right + '</button>' +
        '<button type="button" class="ad-ph-btn danger" data-act="del-photo" data-id="' + esc(p.id) + '" aria-label="Delete photo">' + ICON.trash + '</button>' +
      '</div></div>';
  }

  /* ---------- Upload jobs ----------
     Each photo goes: queued → convert (in a worker) → ready → upload → a normal photo card with a tick.
     Up to PHOTO_JOBS photos are converted at once and up to PHOTO_JOBS upload at once; each one uploads as soon as it
     is converted. A quick preview is made first for every photo, so the cards show at once.
     Each job remembers its car (null only for a new car whose draft is being saved by the first photo). */

  function jobsFor(k) { var id = S.car ? S.car.id : null; return S.jobs.filter(function (j) { return j.key === k && j.car === id; }); }

  function jobLine(j) {
    switch (j.state) {
      case 'queued': return j.car ? 'Waiting…' : 'Saving the draft…';
      case 'convert': return 'Making smaller…';
      case 'ready': return 'Waiting to upload…';
      case 'upload': return 'Uploading…';
      default: return j.msg || 'Not uploaded.';
    }
  }

  function jobHtml(j) {
    var bad = j.state === 'error';
    var size = j.after && !bad ? fmtBytes(j.before) + ' → ' + fmtBytes(j.after) : (j.name || '');
    // A failed card stays short enough for a phone: "Failed", a few words why, Try again. The full sentence is its tooltip.
    var full = j.msg || 'Not uploaded.';
    return '<div class="ad-ph ad-job' + (bad ? ' bad' : '') + '" data-job="' + esc(j.id) + '" data-item="' + esc(j.id) + '"' +
        (bad ? ' title="' + esc(full) + '" role="group" aria-label="' + esc((j.name || 'Photo') + ': ' + full) + '"' : '') + '>' +
      (j.thumb ? '<img src="' + esc(j.thumb) + '" alt="" decoding="async" draggable="false">' : '') +
      '<div class="ad-job-info">' +
        (bad ? '' : '<span class="spinner" aria-hidden="true"></span>') +
        '<span class="ad-job-line">' + (bad ? '<span class="ad-job-bad" aria-hidden="true">!</span>Failed' : esc(jobLine(j))) + '</span>' +
        '<small>' + esc(bad ? shortReason(full) : size) + '</small>' +
        (bad && j.retry ? '<span class="ad-job-btns"><button type="button" class="btn btn-sm btn-silver" data-act="job-retry" data-job="' + esc(j.id) + '">Try again</button></span>' : '') +
      '</div>' +
      '<button type="button" class="ad-job-x" data-act="job-dismiss" data-job="' + esc(j.id) + '" aria-label="Remove this photo">×</button>' +
      '<button type="button" class="ad-job-move" data-drag aria-label="Drag to move">' + ICON.move + '</button>' +
    '</div>';
  }

  // A few words for a failed card (the whole sentence from friendly() is on the card's tooltip and label).
  function shortReason(msg) {
    var m = String(msg || '').toLowerCase();
    if (/offline|reach the server/.test(m)) return 'No connection';
    if (/too long/.test(m)) return 'Too slow';
    if (/not allowed/.test(m)) return 'Not allowed';
    if (/signed out/.test(m)) return 'Signed out';
    if (/heic|cannot be opened|could not be converted/.test(m)) return 'Cannot open. Use JPG';
    if (/not a photo/.test(m)) return 'Not a photo';
    if (/too big/.test(m)) return 'Too big';
    if (/draft could not be saved/.test(m)) return 'Draft not saved';
    if (/server had a problem/.test(m)) return 'Server problem';
    return 'Not uploaded';
  }

  function jobEl(j) { return app.querySelector('.ad-job[data-job="' + j.id + '"]'); }

  // Redraws one card in place: nothing else on the page moves.
  function updateJob(j) {
    var el = jobEl(j);
    if (el && !(drag && drag.card === el) && !patchJob(el, j)) swapCard(el, jobHtml(j));
    updateProgress(j.key);
  }

  // Between working states only the words change: set them in place (the card is a layout boundary, so the rest of
  // the page is not measured again). Returns false when the card must be redrawn (failed, or its preview arrived).
  function patchJob(el, j) {
    var bad = j.state === 'error';
    var img = el.querySelector('img');
    if (bad || el.classList.contains('bad') || (j.thumb || '') !== (img ? img.getAttribute('src') : '')) return false;
    var line = el.querySelector('.ad-job-line'), small = el.querySelector('.ad-job-info small');
    if (!line || !small) return false;
    var text = jobLine(j), size = j.after ? fmtBytes(j.before) + ' → ' + fmtBytes(j.after) : (j.name || '');
    if (line.textContent !== text) line.textContent = text;
    if (small.textContent !== size) small.textContent = size;
    return true;
  }

  // Puts the new card in the old one's place. The preview <img> already on screen is kept (same picture), so it
  // never flashes empty while it decodes again.
  function swapCard(el, html) {
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    var card = tmp.firstChild;
    var oldImg = el.querySelector('img'), newImg = card.querySelector('img');
    if (oldImg && newImg && oldImg.getAttribute('src') === newImg.getAttribute('src')) {
      oldImg.className = newImg.className;
      newImg.replaceWith(oldImg);
    }
    el.replaceWith(card);
  }

  /* One calm line above each grid: "5 of 14 done". */

  function progressText(k) {
    var p = S.prog[k];
    if (!p || !p.total) return null;
    var jobs = jobsFor(k);
    var failed = jobs.filter(function (j) { return j.state === 'error'; }).length;
    var active = jobs.length - failed;
    var t = active ? p.done + ' of ' + p.total + ' done'
      : failed ? p.done + ' of ' + p.total + ' uploaded'
      : (p.total === 1 ? 'The photo is uploaded.' : 'All ' + p.total + ' photos are uploaded.');
    if (failed) t += ' · ' + failed + ' failed';
    return { text: t, active: active, failed: failed, pct: Math.round(100 * p.done / p.total) };
  }

  function progressInner(k) {
    var r = progressText(k);
    if (!r) return '';
    return '<span class="ad-progress-text">' + (r.active ? '<span class="spinner" aria-hidden="true"></span>' : r.failed ? '' : ICON.check) +
      '<span>' + esc(r.text) + '</span></span>' +
      '<span class="ad-progress-bar" aria-hidden="true"><i style="width:' + r.pct + '%"></i></span>';
  }

  function progressHtml(k) {
    var inner = progressInner(k);
    return '<div class="ad-progress' + (inner ? '' : ' empty') + '" data-prog="' + esc(k) + '" role="status">' + inner + '</div>';
  }

  function updateProgress(k) {
    var el = app.querySelector('.ad-progress[data-prog="' + k + '"]');
    if (!el) return;
    var inner = progressInner(k);
    el.innerHTML = inner;
    el.classList.toggle('empty', !inner);
  }

  var IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

  function addFiles(key, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var carId = S.car ? S.car.id : null;
    // A new batch starts a new count once the last batch is finished.
    if (!jobsFor(key).some(function (j) { return j.state !== 'error'; })) S.prog[key] = { total: 0, done: 0 };
    var prog = S.prog[key] || (S.prog[key] = { total: 0, done: 0 });
    var order = S.order[key] || (S.order[key] = []);
    var bad = 0, added = [];
    list.forEach(function (file) {
      var okType = /^image\//.test(file.type) || IMAGE_EXT.test(file.name);
      var j = { isJob: true, id: 'j' + rand() + rand(), car: carId, key: key, file: file, name: file.name || 'photo', state: 'queued',
        before: file.size, after: 0, retry: true };
      if (!okType) { j.state = 'error'; j.msg = 'This is not a photo. Use JPG, PNG or WebP.'; j.retry = false; bad++; }
      else if (file.size > MAX_INPUT_BYTES) { j.state = 'error'; j.msg = 'This photo is too big (' + fmtBytes(file.size) + '). The limit is 40 MB.'; j.retry = false; bad++; }
      else added.push(j);
      prog.total++;
      S.jobs.push(j);
      order.push(j);
    });
    renderBlocks();
    if (bad) toast(bad + ' file' + (bad === 1 ? ' was' : 's were') + ' skipped.', true);
    added.forEach(makeThumb);
    if (!S.car && added.length) ensureDraft().catch(function () {});
    pump();
  }

  // Starts conversions and uploads while there is room. Jobs start in the order they were chosen.
  function pump() {
    var j;
    while (S.uploading < PHOTO_JOBS && (j = nextJob('ready'))) startUpload(j);
    while (S.converting < PHOTO_JOBS && (j = nextJob('queued'))) startConvert(j);
  }
  function nextJob(state) {
    for (var i = 0; i < S.jobs.length; i++) if (S.jobs[i].state === state && S.jobs[i].car) return S.jobs[i];
    return null;
  }

  function failJob(j, e) {
    j.state = 'error';
    j.msg = e && e.decode ? e.decode : friendly(e, 'Not uploaded.');
    j.retry = !(e && e.decode);
    updateJob(j);
  }

  function startConvert(j) {
    S.converting++;
    j.state = 'convert';
    updateJob(j);
    makePhoto(j.file).then(function (out) {
      if (j.cancel) return;
      j.out = out;
      j.after = out.blob.size;
      j.state = 'ready';
      updateJob(j);
    }, function (e) { if (!j.cancel) failJob(j, e); })
      .finally(function () { S.converting--; pump(); });
  }

  function startUpload(j) {
    S.uploading++;
    var carId = j.car, out = j.out;
    j.state = 'upload';
    updateJob(j);
    var path = 'cars/' + carId + '/' + (j.key === 'general' ? 'general' : j.key) + '/' + Date.now() + '-' + rand() + out.ext;
    var stored = false;
    q(sb.storage.from(BUCKET).upload(path, out.blob, { contentType: out.type, cacheControl: '31536000', upsert: false }), UPLOAD_MS)
      .then(function () {
        stored = true;
        if (j.cancel) throw { cancelled: true };
        var top = S.photos.reduce(function (m, p) { return Math.max(m, p.sort_order || 0); }, 0);
        var row = { car_id: carId, color_id: j.key === 'general' ? null : j.key, storage_path: path, sort_order: top + 1 };
        return q(sb.from('car_photos').insert(row).select('*').single());
      })
      .then(function (row) {
        if (!j.cancel) return finishJob(j, row);
        // Removed while it was being saved: take it away again.
        return q(sb.from('car_photos').delete().eq('id', row.id).select('id')).catch(function () {})
          .then(function () { throw { cancelled: true }; });
      })
      .catch(function (e) {
        // A time-out may still finish on the server: remove the file so nothing is left behind (a retry uses a new name).
        if (stored || (e && e.message === 'timeout')) removeFiles([path]);
        if (!j.cancel && !(e && e.cancelled)) failJob(j, e);
      })
      .finally(function () { S.uploading--; pump(); });
  }

  // The job's card turns into a normal photo card in the same place (star, arrows and delete work at once).
  function finishJob(j, row) {
    S.jobs = S.jobs.filter(function (x) { return x !== j; });
    j.out = null;
    j.rowId = row.id;
    S.jobDone[j.id] = row;   // a card dragged while it finished still finds its photo
    if (!S.car || S.car.id !== j.car) return;   // another car is open now: it loads its photos itself
    row._thumb = j.thumb;
    if (!findPhoto(row.id)) S.photos.push(row);
    var list = S.order[j.key] || (S.order[j.key] = []);
    var i = list.indexOf(j);
    if (i >= 0) list[i] = row; else list.push(row);
    if (S.prog[j.key]) S.prog[j.key].done++;
    var coverMoved = autoCover();
    var el = jobEl(j);
    if (drag || !el || coverMoved) renderBlocks();
    else swapCard(el, photoHtml(row, true));
    updateSelBar();   // "Select all (N)" counts the new photo
    updateProgress(j.key);
    renderMissingSoon();
    if (!myJobs().length) { toast('Photos uploaded.'); saveOrder(); }
  }

  // Until someone taps a star, the main photo is the first photo in the order.
  function autoCover() {
    if (S.coverId && !S.coverAuto) return false;
    var first = null;
    blockKeys().forEach(function (k) { (S.order[k] || []).forEach(function (p) { if (!first && !isJob(p)) first = p; }); });
    var id = first ? first.id : null;
    S.coverAuto = true;
    if (id === S.coverId) return false;
    var had = !!S.coverId;
    S.coverId = id;
    return had;   // a card that already shows the star must be redrawn
  }

  function removeJob(id) {
    var j = findJob(id);
    if (!j) return;
    j.cancel = true;
    S.jobs = S.jobs.filter(function (x) { return x !== j; });
    var list = S.order[j.key] || [];
    if (list.indexOf(j) >= 0) list.splice(list.indexOf(j), 1);
    var p = S.prog[j.key];
    if (p && p.total > 0) p.total--;
    revokeThumb(j.thumb);
    var el = jobEl(j);
    if (el && !drag) el.remove(); else renderBlocks();
    if (!blockItems(j.key).length) renderBlocks();   // the empty grid goes away
    updateProgress(j.key);
    renderMissingSoon();
    if (S.car && !myJobs().length && list.length) saveOrder();
  }

  function retryJob(id) {
    var j = findJob(id);
    if (!j || !j.retry) return;
    j.msg = '';
    j.state = j.out ? 'ready' : 'queued';
    updateJob(j);
    if (!j.car) { ensureDraft().catch(function () {}); return; }
    pump();
  }

  /* ---------- Photo worker pool (decode, shrink and encode off the main thread) ----------
     Falls back to the main thread when this browser has no OffscreenCanvas in workers. */

  var POOL = { slots: [], queue: [], ready: null, seq: 0 };
  var WORKER_URL = SITE_ROOT + 'js/photo-worker.js';

  function poolReady() {
    if (POOL.ready) return POOL.ready;
    POOL.ready = new Promise(function (resolve) {
      var w;
      try { w = new Worker(WORKER_URL); } catch (e) { resolve(false); return; }
      var t = setTimeout(function () { w.terminate(); resolve(false); }, 5000);
      w.onmessage = function (e) {
        clearTimeout(t);
        if (e.data && e.data.can) { POOL.slots.push(newSlot(w)); resolve(true); }
        else { w.terminate(); resolve(false); }
      };
      w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); clearTimeout(t); w.terminate(); resolve(false); };
      w.postMessage({ kind: 'ping', id: 0 });
    });
    return POOL.ready;
  }

  function newSlot(w) {
    var s = { w: w, task: null };
    w.onmessage = function (e) { taskDone(s, e.data || {}); };
    w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); taskDone(s, { id: s.task && s.task.msg.id, ok: false, message: 'The photo could not be converted.' }); };
    return s;
  }

  // Resolves the worker's answer, or null when there is no worker (the caller then works on the main thread).
  function workerTask(msg, ms) {
    return poolReady().then(function (ok) {
      if (!ok) return null;
      return new Promise(function (resolve, reject) {
        var t = { msg: msg, ms: ms, resolve: resolve, reject: reject };
        if (msg.kind === 'thumb') {   // previews go first: they are quick and make the cards show at once
          var i = 0;
          while (i < POOL.queue.length && POOL.queue[i].msg.kind === 'thumb') i++;
          POOL.queue.splice(i, 0, t);
        } else POOL.queue.push(t);
        dispatch();
      });
    });
  }

  function dispatch() {
    while (POOL.queue.length) {
      var s = POOL.slots.filter(function (x) { return !x.task; })[0];
      if (!s && POOL.slots.length < PHOTO_JOBS) {
        try { s = newSlot(new Worker(WORKER_URL)); POOL.slots.push(s); } catch (e) { s = null; }
      }
      if (!s) return;
      var t = POOL.queue.shift();
      t.msg.id = ++POOL.seq;
      s.task = t;
      t.timer = setTimeout(taskTimeout.bind(null, s, t), t.ms);
      s.w.postMessage(t.msg);
    }
  }

  function taskDone(s, data) {
    var t = s.task;
    if (!t || data.id !== t.msg.id) return;
    clearTimeout(t.timer);
    s.task = null;
    if (data.ok) t.resolve(data);
    else t.reject(data.decode ? { decode: data.message } : new Error(data.message || 'convert failed'));
    dispatch();
  }

  // A stuck worker is stopped and replaced; the photo shows "taking too long" with Try again.
  function taskTimeout(s, t) {
    if (s.task !== t) return;
    s.w.terminate();
    POOL.slots = POOL.slots.filter(function (x) { return x !== s; });
    t.reject(new Error('timeout'));
    dispatch();
  }

  function makeThumb(j) {
    workerTask({ kind: 'thumb', file: j.file, side: THUMB_SIDE }, THUMB_MS)
      // The worker sends a data: URL (no blocking blob: URL on the page); without a worker the page makes a blob: URL.
      .then(function (r) { return r ? r.url : mainThumb(j.file).then(function (blob) { return URL.createObjectURL(blob); }); })
      .then(function (url) {
        if (!url) return;
        if (j.cancel) { revokeThumb(url); return; }
        j.thumb = url;
        var el = jobEl(j);
        if (el) updateJob(j);
        else { var p = findPhoto(j.rowId); if (p) p._thumb = j.thumb; }
      })
      .catch(function () { /* no preview: the card still shows its state */ });
  }

  function revokeThumb(url) { if (url && url.indexOf('blob:') === 0) URL.revokeObjectURL(url); }

  function mainThumb(file) {
    return withTimeout(convertImage(file, THUMB_SIDE, 0.72), THUMB_MS).then(function (out) { return out.blob; });
  }

  function isWebpFile(file) { return file.type === 'image/webp' || (!file.type && /\.webp$/i.test(file.name || '')); }

  // The upload copy: WebP, longest side at most PHOTO_MAX_SIDE. Only a WebP that is already that small and under
  // KEEP_WEBP_BYTES is sent as it is. JPEG is used only where the browser cannot make WebP.
  function makePhoto(file) {
    return workerTask({ kind: 'convert', file: file, maxSide: PHOTO_MAX_SIDE, quality: PHOTO_QUALITY, keepBytes: KEEP_WEBP_BYTES }, CONVERT_MS)
      .then(function (r) {
        if (!r) return mainPhoto(file);
        if (r.keep) return { blob: file, type: 'image/webp', ext: '.webp', kept: true };
        return { blob: r.blob, type: r.type, ext: r.ext };
      }, function (e) {
        // The worker could not open it (some browsers open HEIC only on the page): try once on the main thread.
        if (e && e.decode) return mainPhoto(file).catch(function () { throw e; });
        throw e;
      })
      .then(function (out) {
        if (out.blob.size > MAX_OUTPUT_BYTES) throw { decode: 'This photo is still too big after making it smaller. Try another photo.' };
        return out;
      });
  }

  function mainPhoto(file) {
    var small = isWebpFile(file) && file.size < KEEP_WEBP_BYTES;
    var check = small ? decodeImage(file).then(function (img) {
      var fits = Math.max(img.w, img.h) <= PHOTO_MAX_SIDE;
      img.done();
      return fits;
    }).catch(function () { return false; }) : Promise.resolve(false);
    return check.then(function (keep) {
      if (keep) return { blob: file, type: 'image/webp', ext: '.webp', kept: true };
      return withTimeout(convertImage(file, PHOTO_MAX_SIDE, PHOTO_QUALITY), CONVERT_MS);
    });
  }

  /* ---------- Image conversion in the browser (WebP, longest side at most maxSide) ---------- */

  function decodeImage(file) {
    function viaImg() {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { resolve({ src: img, w: img.naturalWidth, h: img.naturalHeight, done: function () { URL.revokeObjectURL(url); } }); };
        img.onerror = function () { URL.revokeObjectURL(url); reject({ decode: 'This photo cannot be opened. If it is an iPhone HEIC photo, send it as JPG (or set the camera to “Most Compatible”).' }); };
        img.src = url;
      });
    }
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' })
        .then(function (bmp) { return { src: bmp, w: bmp.width, h: bmp.height, done: function () { if (bmp.close) bmp.close(); } }; })
        .catch(viaImg);
    }
    return viaImg();
  }

  function canvasBlob(canvas, type, quality) {
    return new Promise(function (resolve) { canvas.toBlob(function (b) { resolve(b); }, type, quality); });
  }

  function convertImage(file, maxSide, quality) {
    return decodeImage(file).then(function (img) {
      var scale = Math.min(1, maxSide / Math.max(img.w, img.h));
      var w = Math.max(1, Math.round(img.w * scale)), h = Math.max(1, Math.round(img.h * scale));
      var src = img.src, sw = img.w, sh = img.h;
      // Halve step by step for big reductions; it keeps the photo sharper.
      while (sw / 2 > w * 1.2) {
        var tmp = document.createElement('canvas');
        tmp.width = Math.round(sw / 2); tmp.height = Math.round(sh / 2);
        var tctx = tmp.getContext('2d');
        tctx.imageSmoothingQuality = 'high';
        tctx.drawImage(src, 0, 0, tmp.width, tmp.height);
        src = tmp; sw = tmp.width; sh = tmp.height;
      }
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, w, h);
      img.done();
      return canvasBlob(canvas, 'image/webp', quality).then(function (blob) {
        if (blob && blob.type === 'image/webp') return { blob: blob, type: 'image/webp', ext: '.webp' };
        // Browsers that cannot make WebP (older Safari) send a JPEG instead.
        return canvasBlob(canvas, 'image/jpeg', 0.82).then(function (jpg) {
          if (!jpg) throw { decode: 'This photo could not be converted. Try another photo.' };
          return { blob: jpg, type: 'image/jpeg', ext: '.jpg' };
        });
      });
    }).then(function (out) {
      if (out.blob.size > MAX_OUTPUT_BYTES) throw { decode: 'This photo is still too big after making it smaller. Try another photo.' };
      return out;
    });
  }

  /* ---------- Photo actions ---------- */

  function setCover(id) {
    S.coverAuto = false;   // chosen by hand: new photos never move it
    if (S.coverId === id) return;
    S.coverId = id;
    renderBlocks();
    saveOrder().then(function () { toast('Main photo chosen.'); });
  }

  function movePhoto(id, dir) {
    var p = findPhoto(id);
    if (!p) return;
    var list = S.order[keyOf(p)];
    var i = list.indexOf(p), j = i + dir;
    if (j < 0 || j >= list.length) return;
    list.splice(i, 1);
    list.splice(j, 0, p);
    renderBlocks();
    saveOrder();
  }

  function deletePhoto(id, btn) {
    var p = findPhoto(id);
    if (!p) return;
    ask({ title: 'Delete this photo?', text: 'It will be removed from the website and from storage. This cannot be undone.', yes: 'Yes, delete the photo', no: 'No, keep it', danger: true })
      .then(function (yes) {
        if (!yes) return;
        var done = setBusy(btn, '…');
        q(sb.from('car_photos').delete().eq('id', id).eq('car_id', S.car.id).select('id'))
          .then(function (rows) {
            if (!rows || !rows.length) throw { code: '42501' };
            return removeFiles([p.storage_path]);
          })
          .then(function () {
            S.photos = S.photos.filter(function (x) { return x !== p; });
            var list = S.order[keyOf(p)] || [];
            if (list.indexOf(p) >= 0) list.splice(list.indexOf(p), 1);
            if (S.coverId === id) { S.coverId = null; S.coverAuto = true; autoCover(); }
            renderBlocks();
            toast('Photo deleted.');
            return saveOrder();
          })
          .catch(function (e) { done(); toast(friendly(e, 'The photo was not deleted.'), true); });
      });
  }

  /* ---------- Many photos at once: tick boxes, Select all / Clear, Delete selected ----------
     The selection covers every block (main photos and each colour); one "are you sure", then the rows and their files go. */

  function selCount() { return S.photos.filter(function (p) { return S.sel[p.id]; }).length; }

  function selBarHtml() {
    if (!S.photos.length) return '<div class="ad-selbar" id="sel-bar" hidden></div>';
    var n = selCount();
    return '<div class="ad-selbar" id="sel-bar" role="group" aria-label="Select photos">' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="sel-all">Select all (' + S.photos.length + ')</button>' +
      (n ? '<button type="button" class="btn btn-sm btn-ghost" data-act="sel-clear">Clear</button>' +
           '<button type="button" class="btn btn-sm ad-btn-danger-line" data-act="del-selected">' + ICON.trash + '<span>Delete selected (' + n + ')</span></button>'
         : '<span class="ad-selbar-hint">Tick photos to delete many at once.</span>') +
    '</div>';
  }

  function updateSelBar() { var el = byId('sel-bar'); if (el) el.outerHTML = selBarHtml(); }

  function selectPhoto(id, on) {
    if (on) S.sel[id] = true; else delete S.sel[id];
    app.querySelectorAll('.ad-ph[data-pid="' + id + '"]').forEach(function (el) { el.classList.toggle('is-sel', !!on); });
    updateSelBar();
  }

  function selectAll(on) {
    S.sel = {};
    if (on) S.photos.forEach(function (p) { S.sel[p.id] = true; });
    renderBlocks();
  }

  function deleteSelected(btn) {
    var list = S.photos.filter(function (p) { return S.sel[p.id]; });
    var n = list.length;
    if (!n || !S.car) return;
    var what = n === 1 ? '1 photo' : n + ' photos';
    ask({ title: 'Delete ' + what + '?', text: 'This cannot be undone. They will be removed from the website and from storage.', yes: 'Yes, delete ' + what, no: 'No, keep them', danger: true })
      .then(function (yes) {
        if (!yes) return;
        var done = setBusy(btn, 'Deleting…');
        var ids = list.map(function (p) { return p.id; });
        q(sb.from('car_photos').delete().in('id', ids).eq('car_id', S.car.id).select('id'))
          .then(function (rows) {
            var gone = (rows || []).map(function (r) { return r.id; });
            if (!gone.length) throw { code: '42501' };
            var goneP = list.filter(function (p) { return gone.indexOf(p.id) >= 0; });
            return removeFiles(goneP.map(function (p) { return p.storage_path; })).then(function () { return goneP; });
          })
          .then(function (goneP) {
            S.photos = S.photos.filter(function (p) { return goneP.indexOf(p) < 0; });
            Object.keys(S.order).forEach(function (k) { S.order[k] = S.order[k].filter(function (x) { return goneP.indexOf(x) < 0; }); });
            goneP.forEach(function (p) { delete S.sel[p.id]; });
            if (goneP.some(function (p) { return p.id === S.coverId; })) { S.coverId = null; S.coverAuto = true; autoCover(); }
            renderBlocks();
            toast((goneP.length === 1 ? '1 photo' : goneP.length + ' photos') + ' deleted.' + (goneP.length < n ? ' ' + (n - goneP.length) + ' could not be deleted.' : ''), goneP.length < n);
            return saveOrder();   // numbers the photos that are left 0, 1, 2… again
          })
          .catch(function (e) { done(); toast(friendly(e, 'The photos were not deleted.'), true); });
      });
  }

  function toggleColorSold(btn) {
    var id = btn.dataset.id;
    var col = S.colors.filter(function (c) { return c.id === id; })[0];
    if (!col) return;
    var val = !(col.is_sold === true);
    btn.disabled = true;
    q(sb.from('car_colors').update({ is_sold: val }).eq('id', id).eq('car_id', S.car.id).select('id'))
      .then(function (rows) {
        if (!rows || !rows.length) throw { code: '42501' };
        col.is_sold = val;
        btn.setAttribute('aria-checked', String(val));
        toast(val ? '“' + col.name_en + '” is marked as sold.' : '“' + col.name_en + '” is available again.');
      })
      .catch(function (e) { toast(friendly(e, 'Not saved.'), true); })
      .finally(function () { btn.disabled = false; });
  }

  /* ---------- Drag to reorder (finger and mouse, on the arrows handle) ----------
     Works for photos (grid with data-grid) and for the home order (list with data-list="order"). */

  var drag = null;
  app.addEventListener('pointerdown', function (e) {
    var h = e.target.closest('[data-drag]');
    if (!h || (e.pointerType === 'mouse' && e.button !== 0)) return;
    var card = h.closest('[data-item]');
    if (!card) return;
    drag = { card: card, grid: card.parentNode, id: e.pointerId, moved: false };
    card.classList.add('dragging');
    try { h.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
    e.preventDefault();
  });
  app.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var under = document.elementFromPoint(e.clientX, e.clientY);
    var over = under && under.closest('[data-item]');
    if (!over || over === drag.card || over.parentNode !== drag.grid) return;
    var cards = Array.prototype.slice.call(drag.grid.children).filter(function (el) { return el.hasAttribute('data-item'); });
    var a = cards.indexOf(drag.card), b = cards.indexOf(over);
    drag.grid.insertBefore(drag.card, a < b ? over.nextSibling : over);
    drag.moved = true;
  });
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    var d = drag;
    drag = null;
    d.card.classList.remove('dragging');
    var pending = S.renderAfterDrag;
    S.renderAfterDrag = false;
    if (!d.moved) { if (pending) renderBlocks(); return; }
    var ids = Array.prototype.slice.call(d.grid.children).filter(function (el) { return el.hasAttribute('data-item'); })
      .map(function (el) { return el.dataset.item; });
    if (d.grid.dataset.list === 'order') {
      S.orderList = ids.map(findCar).filter(Boolean);
      S.dirty = true;
      renderOrder();
      return;
    }
    var key = d.grid.dataset.grid;
    var moved = ids.map(itemById).filter(Boolean);
    // Jobs that finished or were removed during the drag keep their new state.
    (S.order[key] || []).forEach(function (x) { if (moved.indexOf(x) < 0) moved.push(x); });
    S.order[key] = moved.filter(function (x) { return isJob(x) ? S.jobs.indexOf(x) >= 0 : !!findPhoto(x.id); });
    if (S.coverAuto) autoCover();
    renderBlocks();
    saveOrder();
  }
  app.addEventListener('pointerup', endDrag);
  app.addEventListener('pointercancel', endDrag);

  // Dropping files from the computer (or a picture dragged from a browser tab) onto a photo block or a drawing box.
  // Both go through takeImages, the same path as a paste.
  // The video file box takes a dropped WebM / MP4 (target 'video').
  function dropTarget(el) {
    var z = el.closest('[data-vdrop], [data-paste], [data-block]');
    if (z && z.hasAttribute('data-vdrop')) return { el: z, target: 'video' };
    return z ? { el: z, target: z.dataset.paste || 'photos:' + z.dataset.block } : null;
  }
  app.addEventListener('dragover', function (e) {
    var z = dropTarget(e.target);
    if (!z || !e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
    e.preventDefault();
    z.el.classList.add('drop');
  });
  app.addEventListener('dragleave', function (e) {
    var z = dropTarget(e.target);
    if (z && !z.el.contains(e.relatedTarget)) z.el.classList.remove('drop');
  });
  app.addEventListener('drop', function (e) {
    var z = dropTarget(e.target);
    if (!z) return;
    e.preventDefault();
    z.el.classList.remove('drop');
    if (z.target === 'video') { chooseVideoFile(e.dataTransfer.files && e.dataTransfer.files[0]); return; }
    var files = imageFiles(e.dataTransfer);
    // A photo block keeps its old behaviour: every dropped file is listed, and one that is not a photo says so.
    if (/^photos:/.test(z.target)) addFiles(z.target.slice(7), e.dataTransfer.files && e.dataTransfer.files.length ? e.dataTransfer.files : files);
    else takeImages(z.target, files);
  });

  /* =========================================================================
     Drawings (section 4) and, under More options, video links
     ========================================================================= */

  function videoSite(url) {
    var u;
    try { u = new URL(url); } catch (e) { return ''; }
    if (u.protocol !== 'https:') return '';
    var h = u.hostname.replace(/^(www|m|vm|vt)\./, '');
    if (h === 'youtube.com' || h === 'youtu.be' || h === 'youtube-nocookie.com') return 'YouTube';
    if (h === 'tiktok.com') return 'TikTok';
    if (h === 'instagram.com') return 'Instagram';
    if (h === 'facebook.com' || h === 'fb.watch') return 'Facebook';
    return '';
  }

  function youtubeThumb(url) {
    try {
      var u = new URL(url), h = u.hostname.replace(/^(www|m)\./, ''), id = '';
      if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (h === 'youtube.com') id = u.pathname === '/watch' ? (u.searchParams.get('v') || '') : ((u.pathname.match(/^\/(embed|shorts|live)\/([^/?#]+)/) || [])[2] || '');
      return /^[\w-]{6,20}$/.test(id) ? 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' : '';
    } catch (e) { return ''; }
  }

  /* ---------- Drawings (section 4) ----------
     Like photos they work on a new car: the first drawing saves the car as a draft (never published), then uploads.
     S.draw[which] = { state: draft | convert | upload | done | error, file, thumb (instant preview), before, after, msg }. */

  var DRAW_LINE = { draft: 'Saving the draft…', convert: 'Making smaller…', upload: 'Uploading…' };
  function drawWorking(d) { return !!(d && DRAW_LINE[d.state]); }
  function drawBusy() { var d = S.draw || {}; return drawWorking(d.front) || drawWorking(d.side); }

  function drawingHtml(which, label) {
    var d = S.draw[which] || {};
    var url = photoUrl((S.car || {})['drawing_' + which + '_path']);
    var busy = drawWorking(d), bad = d.state === 'error';
    var src = d.thumb || url;   // the chosen file shows at once and stays after Done (no blank flash while the saved one loads)
    var state = busy ? '<p class="ad-draw-state" role="status"><span class="ad-draw-spin" aria-hidden="true"></span>' + DRAW_LINE[d.state] + '</p>'
      : bad ? '<p class="ad-draw-state bad" role="alert"><b><span class="ad-job-bad" aria-hidden="true">!</span>Failed</b> <small>' + esc(d.msg || 'Not uploaded.') + '</small></p>'
      : d.state === 'done' ? '<p class="ad-draw-state ok" role="status">' + ICON.check + '<b>Done</b> <small>' + esc(fmtBytes(d.before) + ' → ' + fmtBytes(d.after)) + '</small></p>'
      : '';
    // The picture area is also the paste zone: click it, press Ctrl+V (or drop a picture on the box).
    return '<div class="ad-draw' + (busy ? ' is-busy' : '') + (bad ? ' is-bad' : '') + '" data-draw="' + which + '" data-paste="draw:' + which + '">' +
      '<h4>' + esc(label) + '</h4>' +
      '<div class="ad-draw-img ad-paste-zone" tabindex="0" aria-label="' + esc(label + ': click here, then press Ctrl+V to paste a picture') + '">' +
        (src ? '<img src="' + esc(src) + '" alt="' + esc(label) + '">' : '<span>No drawing yet</span>') +
        (busy ? '' : '<small class="ad-paste-hint">Click here, then <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste · or drop a picture</small>') +
      '</div>' +
      state +
      '<div class="ad-draw-btns">' +
        (bad && d.file ? '<button type="button" class="btn btn-wa" data-act="draw-retry" data-which="' + which + '">Try again</button>' : '') +
        '<label class="btn btn-silver' + (busy ? ' busy' : '') + '"><input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" data-drawing="' + which + '"' + (busy ? ' disabled' : '') + '>' +
          (url ? 'Replace' : 'Choose drawing') + '</label>' +
        (busy ? '' : '<button type="button" class="btn btn-ghost" data-act="clip-paste" data-target="draw:' + which + '">Paste from clipboard</button>') +
        (url && !busy ? '<button type="button" class="btn ad-btn-danger-line" data-act="del-drawing" data-which="' + which + '">' + ICON.trash + '<span>Remove</span></button>' : '') +
      '</div></div>';
  }

  function renderDrawings() {
    var el = byId('drawings-area');
    if (!el) return;
    el.innerHTML = drawingHtml('front', 'Front drawing') + drawingHtml('side', 'Side drawing');
  }

  function videoRowHtml(v) {
    var thumb = has(v.thumbnail_path) ? photoUrl(v.thumbnail_path) : youtubeThumb(v.url);
    return '<li class="ad-video">' +
      '<span class="ad-video-img">' + (thumb ? '<img src="' + esc(thumb) + '" alt="" loading="lazy">' : '<b>' + esc(videoSite(v.url) || 'Video') + '</b>') + '</span>' +
      '<div class="ad-video-info"><strong>' + esc(videoSite(v.url) || 'Video') + (has(v.creator) ? ' · ' + esc(v.creator) : '') + '</strong>' +
        '<a href="' + esc(v.url) + '" target="_blank" rel="noopener">' + esc(v.url) + '</a></div>' +
      '<button type="button" class="btn btn-sm ad-btn-danger-line" data-act="del-video" data-id="' + esc(v.id) + '">' + ICON.trash + '<span>Delete</span></button>' +
    '</li>';
  }

  /* ---------- Video files (WebM / MP4), directly above the video link ----------
     The file goes to its own public bucket (VIDEO_BUCKET) at cars/<car_id>/videos/<time>-<random>.<ext>, with an
     upload progress bar (XMLHttpRequest: supabase-js has no progress). It is saved as a car_videos row whose url is the
     file's public address (so pages that only know links still play it) and, once the migration is applied, whose
     storage_path is the path. Without that column the row is saved without it; the path is then read from the url.
     A car has one video file: a new one replaces the old one (row and file). On the website a file plays first. */

  var VIDEO_PUBLIC = C.SUPABASE_URL + '/storage/v1/object/public/' + VIDEO_BUCKET + '/';
  function encPath(p) { return String(p).split('/').map(encodeURIComponent).join('/'); }
  function videoPublicUrl(path) { return VIDEO_PUBLIC + encPath(path); }

  // The file's path in VIDEO_BUCKET, or '' for a link video.
  function videoFilePath(v) {
    if (!v) return '';
    if (has(v.storage_path)) return String(v.storage_path);
    var u = String(v.url || '');
    if (u.indexOf(VIDEO_PUBLIC) !== 0) return '';
    try { return u.slice(VIDEO_PUBLIC.length).split('?')[0].split('/').map(decodeURIComponent).join('/'); } catch (e) { return ''; }
  }
  function isFileVideo(v) { return !!videoFilePath(v); }
  function fileVideos() { return S.videos.filter(isFileVideo); }
  function linkVideos() { return S.videos.filter(function (v) { return !isFileVideo(v); }); }

  // English line + Arabic line (the Arabic right-to-left).
  function bi(en, ar) { return { en: en, ar: ar }; }
  function biHtml(m) { return typeof m === 'string' ? esc(m) : esc(m.en) + '<span class="ad-ar" dir="rtl" lang="ar">' + esc(m.ar) + '</span>'; }
  function biText(m) { return typeof m === 'string' ? m : m.en + ' / ' + m.ar; }

  // '' when the file can be uploaded, else what to tell the owner (EN + AR).
  function badVideo(file) {
    if (!file) return bi('Please choose a video file.', 'من فضلك اختار ملف فيديو.');
    var okType = /^video\/(webm|mp4)$/i.test(file.type || '') || (!file.type && /\.(webm|mp4)$/i.test(file.name || ''));
    if (!okType) return bi('Please choose a WebM or MP4 video.', 'من فضلك اختار فيديو WebM أو MP4.');
    if (file.size > VIDEO_MAX_BYTES) {
      return bi('This video is ' + fmtBytes(file.size) + '. The limit is ' + VIDEO_MAX_MB + ' MB. Make it shorter or smaller (for example 720p) and try again.',
        'الفيديو ده حجمه ' + fmtBytes(file.size) + '. الحد الأقصى ' + VIDEO_MAX_MB + ' ميجا. قصّره أو صغّره (مثلاً 720p) وجرب تاني.');
    }
    if (!(file.size > 0)) return bi('This video file is empty.', 'ملف الفيديو ده فاضي.');
    return '';
  }

  function videoExt(file) {
    var m = /^video\/(webm|mp4)$/i.exec(file.type || '') || /\.(webm|mp4)$/i.exec(file.name || '');
    return m ? m[1].toLowerCase() : 'mp4';
  }

  // Uploads one file with progress. Resolves when stored; rejects with { message, status, statusCode, body, code }.
  function uploadVideoFile(path, file, onProgress, job) {
    return withTimeout(sb.auth.getSession()).then(function (r) {
      var token = r && r.data && r.data.session && r.data.session.access_token;
      if (!token) throw { message: 'not authenticated' };
      return new Promise(function (resolve, reject) {
        var x = new XMLHttpRequest();
        job.xhr = x;
        x.open('POST', C.SUPABASE_URL + '/storage/v1/object/' + VIDEO_BUCKET + '/' + encPath(path));
        x.setRequestHeader('Authorization', 'Bearer ' + token);
        x.setRequestHeader('apikey', C.SUPABASE_KEY);
        x.setRequestHeader('x-upsert', 'false');
        x.setRequestHeader('cache-control', 'max-age=31536000');
        x.setRequestHeader('Content-Type', file.type || ('video/' + videoExt(file)));
        x.timeout = 30 * 60 * 1000;   // a big file on a slow line: the progress bar shows it is moving
        if (x.upload) x.upload.onprogress = function (e) { if (e.lengthComputable && e.total) onProgress(e.loaded / e.total); };
        x.onload = function () {
          if (x.status >= 200 && x.status < 300) { onProgress(1); resolve(); return; }
          var body = String(x.responseText || '').slice(0, 400), j = {};
          try { j = JSON.parse(body) || {}; } catch (e) { /* not JSON */ }
          reject({ name: 'StorageApiError', message: j.message || j.error || ('HTTP ' + x.status), error: j.error, code: j.code,
            statusCode: String(j.statusCode || x.status), status: x.status, __body: body });
        };
        x.onerror = function () { reject({ message: 'Failed to fetch' }); };
        x.ontimeout = function () { reject({ message: 'timeout' }); };
        x.onabort = function () { reject({ aborted: true }); };
        x.send(file);
      });
    });
  }

  // What went wrong with a video upload, in plain words (EN + AR).
  function videoUploadError(e) {
    var all = [e && e.message, e && e.error, e && e.code, e && e.__body].filter(Boolean).join(' ');
    var sc = String((e && e.statusCode) || '');
    if (/bucket not found/i.test(all) || (sc === '404' && /bucket/i.test(all))) {
      return bi('Video files are not switched on yet: the database update ' + VIDEO_MIGRATION + ' must be applied first. Video links still work.',
        'رفع ملفات الفيديو لسه مش متفعّل: لازم تحديث قاعدة البيانات ' + VIDEO_MIGRATION + ' يتطبّق الأول. لينكات الفيديو شغالة عادي.');
    }
    if (sc === '413' || (e && e.status === 413) || /maximum allowed size|payload too large|too large/i.test(all)) {
      return bi('The server refused this video: it is bigger than the ' + VIDEO_MAX_MB + ' MB limit.', 'السيرفر رفض الفيديو: حجمه أكبر من الحد (' + VIDEO_MAX_MB + ' ميجا).');
    }
    if (/mime|invalid_mime_type|not supported/i.test(all) || sc === '415') return bi('The server only takes WebM or MP4 videos.', 'السيرفر بيقبل فيديو WebM أو MP4 بس.');
    return friendly(e, 'The video was not uploaded.');
  }

  // Saves the car_videos row; before the migration (no storage_path column) it saves the row without it.
  function insertVideoRow(row) {
    return q(sb.from('car_videos').insert(row).select('*').single()).catch(function (e) {
      var m = [e && e.message, e && e.details, e && e.hint].filter(Boolean).join(' ');
      if (row.storage_path !== undefined && (/storage_path/i.test(m) || (e && e.code === 'PGRST204') || (e && e.code === '42703'))) {
        var r2 = Object.assign({}, row);
        delete r2.storage_path;
        return q(sb.from('car_videos').insert(r2).select('*').single());
      }
      throw e;
    });
  }

  function posterUrl() {
    var p = (S.photos || []).filter(function (x) { return has(x.storage_path); })[0];
    return p ? (p._thumb || photoUrl(p.storage_path)) : '';
  }

  function vfileName(path) { return String(path || '').split('/').pop(); }

  function vfileHtml() {
    var job = S.vup && S.car && S.vup.carId === S.car.id ? S.vup : null;
    var files = fileVideos(), poster = posterUrl();
    var busy = job && job.state === 'upload';
    var out = '<div class="ad-vfile' + (busy ? ' is-busy' : '') + '" id="vfile" data-vdrop>' +
      '<p class="ad-vfile-label"><b>Video file</b> <em>(optional — WebM or MP4, up to ' + VIDEO_MAX_MB + ' MB; it plays first on the website)</em>' +
        '<span class="ad-ar" dir="rtl" lang="ar">ملف فيديو (اختياري — WebM أو MP4، لحد ' + VIDEO_MAX_MB + ' ميجا)</span></p>';
    if (job && (job.state === 'upload' || job.state === 'error')) {
      out += '<div class="ad-vfile-item" data-vjob>' +
        '<video class="ad-vfile-player" src="' + esc(job.local) + '" controls playsinline preload="metadata" muted' + (poster ? ' poster="' + esc(poster) + '"' : '') + '></video>' +
        '<div class="ad-vfile-info"><strong class="ad-vfile-name">' + esc(job.file.name || 'video') + '</strong><small class="ad-vfile-size">' + esc(fmtBytes(job.file.size)) + '</small>' +
          (busy
            ? '<div class="ad-vfile-progress" role="status"><progress max="100" value="' + Math.round(job.pct * 100) + '" id="vfile-bar"></progress>' +
              '<span id="vfile-pct">Uploading… ' + Math.round(job.pct * 100) + '%</span></div>'
            : '<p class="ad-error" role="alert">' + biHtml(job.msg) + '</p>') +
        '</div>' +
        '<div class="ad-vfile-btns">' +
          (job.state === 'error' ? '<button type="button" class="btn btn-wa btn-sm" data-act="vfile-retry">Try again</button>' : '') +
          '<button type="button" class="btn btn-sm ad-btn-danger-line" data-act="vfile-cancel">' + ICON.trash + '<span>' + (busy ? 'Stop and remove' : 'Remove') + '</span></button>' +
        '</div></div>';
    }
    out += files.map(function (v) {
      var path = videoFilePath(v), size = S.vsize[path];
      var src = (S.vlocal && S.vlocal[path]) || videoPublicUrl(path);
      return '<div class="ad-vfile-item" data-vsaved="' + esc(v.id) + '">' +
        '<video class="ad-vfile-player" src="' + esc(src) + '" controls playsinline preload="metadata"' + (poster ? ' poster="' + esc(poster) + '"' : '') + '></video>' +
        '<div class="ad-vfile-info"><strong class="ad-vfile-name">' + esc(vfileName(path)) + '</strong>' +
          '<small class="ad-vfile-size" data-vsize="' + esc(path) + '">' + (size ? esc(fmtBytes(size)) : '') + '</small>' +
          '<span class="ad-vfile-ok">' + ICON.check + 'Saved</span></div>' +
        '<div class="ad-vfile-btns"><button type="button" class="btn btn-sm ad-btn-danger-line" data-act="del-video" data-id="' + esc(v.id) + '">' + ICON.trash + '<span>Remove</span></button></div>' +
      '</div>';
    }).join('');
    if (!busy) {
      out += '<div class="ad-vfile-pick">' +
        '<label class="btn btn-silver"><input type="file" class="sr-only" data-vfile accept="video/webm,video/mp4,.webm,.mp4">' +
          (files.length ? 'Replace video file' : 'Choose video file') + '</label>' +
        '<small>or drop a WebM / MP4 file here</small></div>';
    }
    out += '<p class="ad-error" id="vfile-error" role="alert" hidden></p></div>';
    return out;
  }

  function renderVfile() {
    var el = byId('vfile');
    if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = vfileHtml();
    el.replaceWith(tmp.firstChild);
    fillVideoSizes();
  }

  // Sizes of saved files that this visit did not upload: asked once from the public address (HEAD).
  function fillVideoSizes() {
    fileVideos().forEach(function (v) {
      var path = videoFilePath(v);
      if (S.vsize[path] !== undefined) return;
      S.vsize[path] = 0;
      withTimeout(fetch(videoPublicUrl(path), { method: 'HEAD', cache: 'no-store', credentials: 'omit' }), DB_MS).then(function (r) {
        var n = r.ok ? Number(r.headers.get('content-length')) || 0 : 0;
        if (!n) return;
        S.vsize[path] = n;
        var el = app.querySelector('[data-vsize="' + (window.CSS && CSS.escape ? CSS.escape(path) : path) + '"]');
        if (el) el.textContent = fmtBytes(n);
      }).catch(function () {});
    });
  }

  function vfileError(m) {
    var el = byId('vfile-error');
    if (el) { el.innerHTML = biHtml(m); el.hidden = false; } else toast(biText(m), true);
  }

  function chooseVideoFile(file) {
    if (!S.car) return;
    if (S.vup && S.vup.state === 'upload') { vfileError(bi('Please wait: a video is still uploading.', 'استنى شوية: فيه فيديو لسه بيترفع.')); return; }
    var bad = badVideo(file);
    if (bad) { vfileError(bad); return; }
    startVideoUpload(file);
  }

  function startVideoUpload(file) {
    var car = S.car;
    if (S.vup && S.vup.local) URL.revokeObjectURL(S.vup.local);
    var job = S.vup = { carId: car.id, file: file, local: URL.createObjectURL(file), pct: 0, state: 'upload' };
    var path = 'cars/' + car.id + '/videos/' + Date.now() + '-' + rand() + '.' + videoExt(file);
    var mine = function () { return S.vup === job; };
    var old = fileVideos().filter(function (v) { return v.car_id === car.id; });
    renderVfile();
    uploadVideoFile(path, file, function (f) {
      job.pct = f;
      if (!mine()) return;
      var bar = byId('vfile-bar'), pct = byId('vfile-pct');
      if (bar) bar.value = Math.round(f * 100);
      if (pct) pct.textContent = 'Uploading… ' + Math.round(f * 100) + '%';
    }, job).then(function () {
      if (job.cancelled) { removeFiles([path], VIDEO_BUCKET); throw { aborted: true }; }
      var top = S.videos.reduce(function (m, v) { return Math.min(m, v.sort_order || 0); }, 1);
      var row = { car_id: car.id, url: videoPublicUrl(path), title: null, creator: null, sort_order: top - 1, thumbnail_path: null, storage_path: path };
      return insertVideoRow(row).catch(function (e) { return removeFiles([path], VIDEO_BUCKET).then(function () { throw e; }); });
    }).then(function (v) {
      S.vsize[path] = file.size;
      S.vlocal[path] = job.local;   // the preview keeps playing the local copy (no download right after the upload)
      if (S.car && S.car.id === car.id) S.videos.push(v);
      // One file per car: the one it replaces goes (row and file).
      return Promise.all(old.map(function (o) {
        return q(sb.from('car_videos').delete().eq('id', o.id).eq('car_id', car.id).select('id'))
          .then(function () {
            S.videos = S.videos.filter(function (x) { return x.id !== o.id; });
            return Promise.all([removeFiles([videoFilePath(o)], VIDEO_BUCKET), removeFiles([o.thumbnail_path])]);
          })
          .catch(function (e) { console.warn('[admin] old video', e); });
      })).then(function () {
        job.state = 'done';
        if (mine()) S.vup = null;
        toast(old.length ? 'Video file replaced.' : 'Video file saved.');
        renderVfile();
      });
    }).catch(function (e) {
      if (e && e.aborted) return;
      job.state = 'error';
      job.msg = videoUploadError(e);
      if (mine()) renderVfile();
    });
  }

  function cancelVideoUpload() {
    var job = S.vup;
    if (!job) return;
    job.cancelled = true;
    if (job.xhr && job.state === 'upload') { try { job.xhr.abort(); } catch (e) { /* already finished */ } }
    if (job.local) URL.revokeObjectURL(job.local);
    S.vup = null;
    renderVfile();
  }

  function retryVideoUpload() {
    var job = S.vup;
    if (job && job.state === 'error' && job.file) startVideoUpload(job.file);
  }

  // Video file and links under "More options". They need a saved car (the colours part says so for a new car).
  function renderExtras() {
    var el = byId('extras');
    if (!el) return;
    if (!S.car) { el.innerHTML = ''; return; }
    el.innerHTML =
      '<div class="ad-sub"><h3 class="ad-h3">Videos</h3>' +
        '<ul class="ad-videos" id="videos">' + linkVideos().map(videoRowHtml).join('') + '</ul>' +
        vfileHtml() +
        '<div class="ad-video-form">' +
          '<label class="ad-field"><span>Video link (YouTube, TikTok, Instagram or Facebook)</span>' +
            '<input type="url" id="v-url" inputmode="url" placeholder="https://…"></label>' +
          '<label class="ad-field"><span>Creator name <em>(optional)</em></span><input type="text" id="v-creator" maxlength="60"></label>' +
          '<label class="ad-field"><span>Cover picture <em>(optional — YouTube adds its own)</em></span>' +
            '<input type="file" id="v-thumb" accept="image/jpeg,image/png,image/webp"></label>' +
          '<p class="ad-error" id="v-error" role="alert" hidden></p>' +
          '<button type="button" class="btn btn-silver ad-big" id="v-add" data-act="add-video">' + ICON.plus + '<span>Add video</span></button>' +
        '</div>' +
      '</div>';
    fillVideoSizes();
  }

  // '' when the file can be used, else what to tell the owner.
  function badImage(file) {
    if (!(/^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name))) return 'Please choose a JPG, PNG or WebP picture.';
    if (file.size > MAX_INPUT_BYTES) return 'This picture is too big. The limit is 40 MB.';
    return '';
  }

  // opt.car: the car it belongs to (default S.car); opt.onUpload: called once it is made smaller and starts uploading.
  function uploadSmall(file, folder, maxSide, quality, opt) {
    if (!file) return Promise.resolve(null);
    opt = opt || {};
    var bad = badImage(file);
    if (bad) return Promise.reject({ decode: bad });
    var carId = (opt.car || S.car).id;
    return withTimeout(convertImage(file, maxSide, quality), CONVERT_MS).then(function (out) {
      if (opt.onUpload) opt.onUpload();
      var path = 'cars/' + carId + '/' + folder + '/' + Date.now() + '-' + rand() + out.ext;
      return q(sb.storage.from(BUCKET).upload(path, out.blob, { contentType: out.type, cacheControl: '31536000', upsert: false }), UPLOAD_MS)
        .then(function () { return { path: path, before: file.size, after: out.blob.size }; });
    });
  }

  function uploadDrawing(which, input) {
    var file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    var bad = badImage(file);
    if (bad) { toast(bad, true); return; }   // a wrong file never makes a draft
    startDrawing(which, file);
  }

  function startDrawing(which, file) {
    var prev = S.draw[which];
    if (prev && prev.thumb) URL.revokeObjectURL(prev.thumb);
    var d = S.draw[which] = { state: S.car ? 'convert' : 'draft', file: file, thumb: URL.createObjectURL(file), before: file.size };
    var col = 'drawing_' + which + '_path';
    function show() { if (S.draw[which] === d) { renderDrawings(); renderMissingSoon(); } }
    show();
    ensureDraft().then(function (car) {
      d.state = 'convert'; show();
      return uploadSmall(file, 'drawings', PHOTO_MAX_SIDE, DRAWING_QUALITY, { car: car, onUpload: function () { d.state = 'upload'; show(); } })
        .then(function (up) {
          d.after = up.after;
          var old = (S.car && S.car.id === car.id ? S.car : car)[col];
          var patch = { updated_at: new Date().toISOString() };
          patch[col] = up.path;
          return q(sb.from('cars').update(patch).eq('id', car.id).select('*').single())
            .catch(function (e) { return removeFiles([up.path]).then(function () { throw e; }); })
            .then(function (row) {
              if (S.car && S.car.id === row.id) S.car = row;
              // The drawing it replaces is no longer used anywhere; its file is removed.
              return removeFiles([old]);
            });
        });
    }).then(function () {
      d.state = 'done'; d.file = null;
      show();
    }, function (e) {
      d.state = 'error';
      d.msg = e && e.decode ? e.decode : friendly(e, 'The drawing was not saved.');
      show();
    });
  }

  /* ---------- Paste and drop pictures: one helper for drawings and car photos ----------
     A target is "draw:front" / "draw:side" or "photos:<block key>". A pasted or dropped picture goes through the
     same path as a chosen file (startDrawing / addFiles: same WebP conversion, size limits and upload).
     Ways in: click a paste zone and press Ctrl+V; "Paste from clipboard" (navigator.clipboard.read); drag and drop. */

  function pasteZoneHtml(target, label) {
    return '<div class="ad-pastewrap" data-paste="' + esc(target) + '">' +
      '<div class="ad-paste-zone ad-paste-line" tabindex="0" aria-label="' + esc(label + ': click here, then press Ctrl+V') + '">' +
        '<b>' + esc(label) + '</b><small>Click here, then <kbd>Ctrl</kbd>+<kbd>V</kbd> · or drop pictures here</small></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-act="clip-paste" data-target="' + esc(target) + '">Paste from clipboard</button>' +
    '</div>';
  }

  // The pictures in a paste or drop (clipboardData / dataTransfer); anything that is not a picture is left out.
  function imageFiles(dt) {
    if (!dt) return [];
    var files = Array.prototype.slice.call(dt.files || []);
    if (!files.length && dt.items) {
      Array.prototype.forEach.call(dt.items, function (it) { if (it.kind === 'file') { var f = it.getAsFile(); if (f) files.push(f); } });
    }
    return files.filter(function (f) { return /^image\//.test(f.type) || IMAGE_EXT.test(f.name || ''); });
  }

  function takeImages(target, files) {
    var m = /^(draw|photos):(.+)$/.exec(target || '');
    if (!m) return;
    if (!files.length) { toast('There is no picture to paste. Copy a picture first (right-click it → Copy image), then paste.', true); return; }
    if (m[1] === 'photos') { addFiles(m[2], files); return; }
    var which = m[2];
    if (drawWorking(S.draw[which])) { toast('Please wait: this drawing is still being saved.', true); return; }
    var bad = badImage(files[0]);
    if (bad) { toast(bad, true); return; }
    startDrawing(which, files[0]);
  }

  // The button: reads pictures from the clipboard. A browser may block this (no permission, Firefox, http):
  // the message then points to Ctrl+V, which always works.
  function pasteFromClipboard(target) {
    var blocked = 'The browser did not let this button read the clipboard. Click the paste area and press Ctrl+V instead.';
    if (!navigator.clipboard || !navigator.clipboard.read) { toast(blocked, true); return; }
    navigator.clipboard.read().then(function (items) {
      return Promise.all(items.map(function (it) {
        var type = (it.types || []).filter(function (t) { return /^image\//.test(t); })[0];
        if (!type) return null;
        return it.getType(type).then(function (blob) {
          return new File([blob], 'pasted-' + Date.now() + '.' + (type.split('/')[1] || 'png').replace('jpeg', 'jpg'), { type: type });
        });
      }));
    }).then(function (files) { takeImages(target, files.filter(Boolean)); }, function () { toast(blocked, true); });
  }

  document.addEventListener('paste', function (e) {
    var from = (e.target && e.target.closest) ? e.target : document.activeElement;
    var zone = from && from.closest && from.closest('[data-paste]');
    if (!zone || !app.contains(zone) || /^(INPUT|TEXTAREA)$/.test(from.tagName)) return;
    e.preventDefault();
    takeImages(zone.dataset.paste, imageFiles(e.clipboardData));
  });

  function retryDrawing(which) {
    var d = S.draw[which];
    if (d && d.file && d.state === 'error') startDrawing(which, d.file);
  }

  function deleteDrawing(which, btn) {
    var col = 'drawing_' + which + '_path';
    ask({ title: 'Remove the ' + which + ' drawing?', text: 'It will be removed from the website. This cannot be undone.', yes: 'Yes, remove it', no: 'No, keep it', danger: true })
      .then(function (yes) {
        if (!yes) return;
        var done = setBusy(btn, 'Removing…');
        var old = S.car[col];
        var patch = { updated_at: new Date().toISOString() };
        patch[col] = null;
        q(sb.from('cars').update(patch).eq('id', S.car.id).select('*').single())
          .then(function (car) { S.car = car; return removeFiles([old]); })
          .then(function () { if (S.draw[which] && S.draw[which].thumb) URL.revokeObjectURL(S.draw[which].thumb); S.draw[which] = null; toast('Drawing removed.'); renderDrawings(); renderMissing(); })
          .catch(function (e) { done(); toast(friendly(e, 'Not removed.'), true); });
      });
  }

  function addVideo() {
    var errEl = byId('v-error');
    function fail(msg) { errEl.textContent = msg; errEl.hidden = false; }
    errEl.hidden = true;
    var url = byId('v-url').value.trim().replace(/^http:\/\//i, 'https://');
    if (url && !/^https:\/\//i.test(url)) url = 'https://' + url;
    var creator = byId('v-creator').value.trim();
    var file = byId('v-thumb').files[0];
    if (!url) return fail('Please paste the video link.');
    if (!videoSite(url)) return fail('This link is not from YouTube, TikTok, Instagram or Facebook. Copy the link again from the app’s Share button.');
    if (S.videos.some(function (v) { return v.url === url; })) return fail('This video is already added.');
    var done = setBusy(byId('v-add'), 'Adding…');
    uploadSmall(file, 'videos', THUMB_MAX_SIDE, PHOTO_QUALITY)
      .then(function (up) {
        var sort = S.videos.reduce(function (m, v) { return Math.max(m, v.sort_order || 0); }, 0) + 1;
        var row = { car_id: S.car.id, url: url, creator: creator || null, title: null, sort_order: sort, thumbnail_path: up ? up.path : null };
        return q(sb.from('car_videos').insert(row).select('*').single())
          .catch(function (e) { return removeFiles([up && up.path]).then(function () { throw e; }); });
      })
      .then(function (v) {
        S.videos.push(v);
        toast('Video added.');
        renderExtras();
      })
      .catch(function (e) { done(); fail(e && e.decode ? e.decode : friendly(e, 'The video was not added.')); });
  }

  function deleteVideo(id, btn) {
    var v = S.videos.filter(function (x) { return x.id === id; })[0];
    if (!v) return;
    var file = videoFilePath(v);
    ask(file
      ? { title: 'Remove this video file?', text: 'It will be removed from the car page and the file deleted from storage. This cannot be undone.', yes: 'Yes, remove it', no: 'No, keep it', danger: true }
      : { title: 'Delete this video?', text: 'It will be removed from the car page. The video itself stays on ' + (videoSite(v.url) || 'its site') + '.', yes: 'Yes, delete it', no: 'No, keep it', danger: true })
      .then(function (yes) {
        if (!yes) return;
        var done = setBusy(btn, '…');
        q(sb.from('car_videos').delete().eq('id', id).eq('car_id', S.car.id).select('id'))
          .then(function (rows) {
            if (!rows || !rows.length) throw { code: '42501' };
            return Promise.all([removeFiles([v.thumbnail_path]), removeFiles([file], VIDEO_BUCKET)]);
          })
          .then(function () {
            S.videos = S.videos.filter(function (x) { return x !== v; });
            if (S.vlocal[file]) { URL.revokeObjectURL(S.vlocal[file]); delete S.vlocal[file]; }
            toast(file ? 'Video file removed.' : 'Video deleted.');
            renderExtras();
          })
          .catch(function (e) { done(); toast(friendly(e, 'Not deleted.'), true); });
      });
  }

  /* =========================================================================
     Brands (#/brands). The one brand list, kept in storage as site/brands.json; logos in site/brands/.
     Used by: the home logo strip, the Stock brand buttons and the "Add a car" brand dropdown.
     Before the file exists, the list is made from assets/brands/logos.json + the brands the cars use, and it is
     saved with the first change. Every button saves straight away. No database structure is changed: only
     renaming touches the cars (their brand text), and only after an "are you sure" box that says how many.
     ========================================================================= */

  var BRANDS_FILE = 'site/brands.json';
  var BRAND_DIR = 'site/brands/';
  var BRAND_LOGO = /^(site|assets)\/brands\/[A-Za-z0-9._-]{1,120}\.(webp|png|jpe?g|svg)$/i;
  var LOGO_W = 400, BRAND_NAME_MAX = 40, BRANDS_MAX = 200;
  var B = { list: null, saved: false, extra: {}, busy: false, renaming: '', typed: '', msg: {}, det: {} };

  function brandKey(v) { return slugify(v || ''); }

  function cleanBrandName(v) { return String(v || '').replace(/\s+/g, ' ').trim(); }

  // Checks a new or changed brand name. Returns '' when fine, or the problem in plain words.
  function brandNameProblem(name, exceptKey) {
    if (!name) return 'Please type the brand name.';
    if (name.length > BRAND_NAME_MAX) return 'The name is too long (' + BRAND_NAME_MAX + ' letters at most).';
    if (/[<>]/.test(name)) return 'Please do not use < or > in the name.';
    if (!brandKey(name)) return 'Please use English letters or numbers in the brand name.';
    var k = brandKey(name);
    var dup = (B.list || []).filter(function (b) { return b.key === k && b.key !== exceptKey; })[0];
    if (dup) return '“' + dup.name + '” is already in the list.';
    return '';
  }

  function brandFromFile(b) {
    if (!b || typeof b.name !== 'string') return null;
    var name = cleanBrandName(b.name);
    if (!name || name.length > BRAND_NAME_MAX || /[<>]/.test(name) || !brandKey(name)) return null;
    var logo = typeof b.logo === 'string' && BRAND_LOGO.test(b.logo.trim()) && b.logo.indexOf('..') < 0 ? b.logo.trim() : '';
    return { name: name, logo: logo, key: brandKey(name) };
  }

  function sortBrands(list) { return list.sort(function (a, b) { return a.name.localeCompare(b.name); }); }

  // Adds brands that cars use but the list does not have yet (e.g. a car saved while the list could not be saved).
  function addCarBrands(list) {
    var have = {};
    list.forEach(function (b) { have[b.key] = 1; });
    S.cars.forEach(function (c) {
      var name = cleanBrandName(c.brand), k = brandKey(name);
      if (k && !have[k] && name.length <= BRAND_NAME_MAX && !/[<>]/.test(name)) { have[k] = 1; list.push({ name: name, logo: '', key: k }); }
    });
    return list;
  }

  // Loads the brand list (needs S.cars). A missing file gives the starting list; any other failure is an error,
  // so a list that simply did not load is never overwritten.
  function loadBrandList() {
    return readJsonFile(BRANDS_FILE).then(function (r) {
      var f = r.file;
      if (r.found && Array.isArray(f.brands)) {
        var seen = {}, list = [];
        f.brands.forEach(function (b) { var o = brandFromFile(b); if (o && !seen[o.key] && list.length < BRANDS_MAX) { seen[o.key] = 1; list.push(o); } });
        B.extra = {};
        Object.keys(f).forEach(function (k) { if (['version', 'updated_at', 'brands'].indexOf(k) < 0) B.extra[k] = f[k]; });
        B.saved = true;
        B.list = sortBrands(addCarBrands(list));
        return B.list;
      }
      // Starting list: the logos that came with the website, then the brands the cars use.
      return loadLogoFiles().then(function (files) {
        var seen = {}, list = [];
        files.forEach(function (file) {
          var name = brandName(file), k = brandKey(name);
          if (k && !seen[k]) { seen[k] = 1; list.push({ name: name, logo: 'assets/brands/' + file, key: k }); }
        });
        B.extra = {};
        B.saved = false;
        B.list = sortBrands(addCarBrands(list));
        return B.list;
      });
    });
  }

  function loadLogoFiles() {
    if (S.logos) return Promise.resolve(S.logos);
    return withTimeout(fetch(SITE_ROOT + 'assets/brands/logos.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : []; }))
      .catch(function () { return []; })
      .then(function (list) {
        S.logos = (Array.isArray(list) ? list : []).filter(function (f) { return typeof f === 'string' && /^[a-z0-9._-]{1,80}\.(svg|png|webp|jpe?g)$/i.test(f); });
        return S.logos;
      });
  }

  function saveBrandList(list) {
    var file = {};
    Object.keys(B.extra).forEach(function (k) { file[k] = B.extra[k]; });
    file.version = 1;
    file.updated_at = new Date().toISOString();
    file.brands = sortBrands(list.slice()).map(function (b) { return { name: b.name, logo: b.logo || '' }; });
    var json = JSON.stringify(file, null, 2);
    return uploadBlob(BRANDS_FILE, new Blob([json], { type: 'application/json' }), 'application/json', '60', true)
      .then(function () { B.list = sortBrands(list); B.saved = true; });
  }

  function carsOfBrand(key) { return S.cars.filter(function (c) { return brandKey(c.brand) === key; }); }

  /* ---------- Logo: empty border trimmed, WebP, at most 400 px wide, transparent background kept ---------- */

  // The drawing's box inside a logo: transparent pixels are empty border, and near-white pixels too when the
  // picture has a white background (most of its outer edge is opaque near-white); a white logo on a transparent
  // background keeps its white. The same rule as contentBox in js/common.js.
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

  // A working copy (at most LOGO_TRIM_MAX px on its long side) cut down to the drawing, so a wordmark saved
  // in a big empty square is stored as just the wordmark. If the pixels cannot be read, the whole picture is kept.
  var LOGO_TRIM_MAX = 1600;
  function trimLogo(img) {
    var k = Math.min(1, LOGO_TRIM_MAX / Math.max(img.w, img.h));
    var ww = Math.max(1, Math.round(img.w * k)), wh = Math.max(1, Math.round(img.h * k));
    var work = drawScaled(img.src, img.w, img.h, ww, wh);
    var box = null;
    try { box = contentBox(work.getContext('2d').getImageData(0, 0, ww, wh).data, ww, wh); } catch (e) { box = null; }
    if (!box || (box.w === ww && box.h === wh)) return { src: work, w: ww, h: wh, trimmed: false };
    var cut = document.createElement('canvas');
    cut.width = box.w; cut.height = box.h;
    cut.getContext('2d').drawImage(work, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return { src: cut, w: box.w, h: box.h, trimmed: true };
  }

  function convertLogo(file) {
    return decodeImage(file).then(function (img) {
      if (!(img.w > 0 && img.h > 0)) { img.done(); throw { decode: 'This logo cannot be opened. Use a PNG, JPG or WebP picture.' }; }
      var cut = trimLogo(img);
      img.done();
      var scale = Math.min(1, LOGO_W / cut.w);
      var w = Math.max(1, Math.round(cut.w * scale)), h = Math.max(1, Math.round(cut.h * scale));
      var canvas = drawScaled(cut.src, cut.w, cut.h, w, h);   // a new canvas is transparent, so transparency stays
      return canvasBlob(canvas, 'image/webp', 0.9).then(function (b) {
        if (b && b.type === 'image/webp') return { blob: b, type: 'image/webp', ext: '.webp', w: w, h: h };
        // No WebP in this browser (older Safari): PNG, which also keeps the transparent background.
        return canvasBlob(canvas, 'image/png').then(function (p) { return { blob: p, type: 'image/png', ext: '.png', w: w, h: h }; });
      });
    }).then(function (out) {
      if (!out.blob) throw { decode: 'This logo could not be converted. Try another picture.' };
      if (out.blob.size > MAX_OUTPUT_BYTES) throw { decode: 'This logo is too big even after making it smaller. Try another picture.' };
      return out;
    });
  }

  function logoFileProblem(file) {
    if (!file) return '';
    if (!(/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type) || /\.(png|jpe?g|webp|svg)$/i.test(file.name))) return 'Please choose a PNG, JPG, WebP or SVG picture.';
    if (file.size > MAX_INPUT_BYTES) return 'This picture is too big. The limit is 40 MB.';
    return '';
  }

  // Converts and uploads a logo. Resolves the new storage path.
  function uploadLogo(file, name) {
    return withTimeout(convertLogo(file), CONVERT_MS).then(function (out) {
      var path = BRAND_DIR + (brandKey(name) || 'brand') + '-' + Date.now() + '-' + rand() + out.ext;
      return uploadBlob(path, out.blob, out.type, '31536000').then(function () { return path; });
    });
  }

  function isOwnLogo(path) { return /^site\/brands\//.test(path || '') && BRAND_LOGO.test(path); }

  /* ---------- Page ---------- */

  function showBrands() {
    S.dirty = false;
    B.list = null; B.renaming = ''; B.typed = ''; B.msg = {}; B.det = {};
    app.innerHTML = tabsHtml('brands') + '<p class="ad-loading">Loading brands…</p>';
    loadCars().then(loadBrandList).then(function () {
      if (parseHash().view === 'brands') renderBrands();
    }).catch(function (e) {
      if (parseHash().view !== 'brands') return;
      app.innerHTML = tabsHtml('brands') +
        '<section class="ad-card"><h1>Cannot load the brands</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
        '<p class="ad-hint">Nothing was changed. The website keeps showing the current brands.</p>' +
        '<button type="button" class="btn btn-wa ad-big" data-act="reload">Try again</button></section>';
    });
  }

  function logoBox(b) {
    var src = b.logo ? photoUrl(b.logo) : '';
    return '<span class="ad-logo">' + (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" data-brand-logo="' + esc(b.name) + '">' : '<span>' + esc(b.name.slice(0, 2).toUpperCase()) + '</span>') + '</span>';
  }

  function brandRowHtml(b) {
    var n = carsOfBrand(b.key).length;
    var used = n ? 'Used by ' + n + ' car' + (n === 1 ? '' : 's') : 'No cars yet';
    var k = esc(b.key);
    var main = B.renaming === b.key
      ? '<form class="ad-rename" data-rename="' + k + '" novalidate>' +
          '<label class="ad-field"><span>New name for “' + esc(b.name) + '”</span>' +
          '<input type="text" id="rn-' + k + '" maxlength="' + BRAND_NAME_MAX + '" value="' + esc(B.typed || b.name) + '" autocomplete="off" spellcheck="false"></label>' +
          '<div class="ad-rename-btns"><button type="submit" class="btn btn-wa">Save name</button>' +
          '<button type="button" class="btn btn-ghost" data-bact="rename-cancel">Cancel</button></div></form>'
      : '<p class="ad-brand-name">' + esc(b.name) + '</p><p class="ad-brand-sub">' + esc(used) + (b.logo ? '' : ' · no logo (the name is shown)') + '</p>';
    return '<li class="ad-brand" data-bk="' + k + '">' + logoBox(b) +
      '<div class="ad-brand-main">' + main + '</div>' +
      (B.msg[b.key] ? '<div class="ad-error ad-brand-msg" role="alert">' + esc(B.msg[b.key]) + (B.det[b.key] ? detailsHtml(B.det[b.key]) : '') + '</div>' : '') +
      (B.renaming === b.key ? '' :
        '<div class="ad-brand-btns">' +
          '<button type="button" class="btn btn-silver" data-bact="rename" data-bk="' + k + '">Rename</button>' +
          '<label class="btn btn-ghost ad-file-btn"><input type="file" class="sr-only" accept="image/png,image/jpeg,image/webp,image/svg+xml" data-logo-for="' + k + '">' +
            '<span>' + (b.logo ? 'Change logo' : 'Add logo') + '</span></label>' +
          '<button type="button" class="btn ad-btn-danger-line" data-bact="delete" data-bk="' + k + '">' + ICON.trash + '<span>Delete</span></button>' +
        '</div>') +
    '</li>';
  }

  function renderBrands() {
    var list = B.list || [];
    app.innerHTML = tabsHtml('brands') +
      '<h1 class="ad-h1">Brands <span class="ad-count">' + list.length + '</span></h1>' +
      '<p class="ad-hint">This list is used for the moving logos on the home page, the brand buttons on the Stock page and the brand list in “Add a car”. Every button here saves straight away.</p>' +
      (B.saved ? '' : '<p class="ad-note">This list was made from the logos that came with the website and the brands your cars use. It is saved the first time you change something.</p>') +
      '<section class="ad-card ad-brand-add">' +
        '<h2 class="ad-h2">Add a brand</h2>' +
        '<form id="brand-add" novalidate>' +
          '<label class="ad-field"><span>Brand name</span><input type="text" id="ba-name" maxlength="' + BRAND_NAME_MAX + '" autocomplete="off" spellcheck="false" placeholder="e.g. Xpeng"></label>' +
          '<label class="ad-field"><span>Logo <em>(optional)</em></span><input type="file" id="ba-logo" accept="image/png,image/jpeg,image/webp,image/svg+xml">' +
            '<small class="ad-help">A PNG with a transparent background looks best. It is made smaller automatically (WebP, 400 px wide).</small></label>' +
          '<p class="ad-error" id="ba-error" role="alert" hidden></p>' +
          '<button type="submit" class="btn btn-wa ad-big" id="ba-save">' + ICON.plus + '<span>Add brand</span></button>' +
        '</form>' +
      '</section>' +
      (list.length ? '<ul class="ad-brands">' + list.map(brandRowHtml).join('') + '</ul>' : '<p class="ad-empty">No brands yet. Add the first one above.</p>');
  }

  function redrawBrands(focusSel) {
    var y = window.scrollY;
    renderBrands();
    window.scrollTo(0, y);
    if (focusSel) { var el = app.querySelector(focusSel); if (el) el.focus(); }
  }

  function brandBy(key) { return (B.list || []).filter(function (b) { return b.key === key; })[0] || null; }

  function startBusy() {
    if (B.busy) { toast('Please wait: the last change is still being saved.', true); return false; }
    B.busy = true;
    app.querySelectorAll('.ad-brand button, .ad-brand input, #brand-add button').forEach(function (x) { x.disabled = true; });
    return true;
  }
  function endBusy() { B.busy = false; }

  /* ---------- Actions ---------- */

  function addBrand() {
    var errEl = byId('ba-error');
    var name = cleanBrandName(byId('ba-name').value);
    var file = byId('ba-logo').files && byId('ba-logo').files[0];
    var problem = brandNameProblem(name) || logoFileProblem(file);
    errEl.hidden = !problem;
    errEl.textContent = problem;
    if (problem || !startBusy()) return;
    var done = setBusy(byId('ba-save'), file ? 'Making the logo ready…' : 'Saving…');
    var path = '';
    (file ? uploadLogo(file, name) : Promise.resolve('')).then(function (p) {
      path = p;
      return saveBrandList(B.list.concat([{ name: name, logo: path, key: brandKey(name) }]));
    }).then(function () {
      endBusy();
      redrawBrands();
      toast('“' + name + '” added. It shows on the website within about a minute.');
    }).catch(function (e) {
      endBusy();
      if (path) removeFiles([path]);   // the list was not saved, so the new logo is not used anywhere
      done();
      errEl.innerHTML = esc((e && e.decode) || friendly(e, 'Not saved.')) + (e && e.decode ? '' : detailsHtml(e));
      errEl.hidden = false;
      app.querySelectorAll('.ad-brand button, .ad-brand input').forEach(function (x) { x.disabled = false; });
    });
  }

  function renameBrand(key) {
    var b = brandBy(key);
    var input = byId('rn-' + key);
    if (!b || !input) return;
    var name = cleanBrandName(input.value);
    B.typed = name;   // kept if the page is redrawn (e.g. after an error), so nothing typed is lost
    if (name === b.name) { B.renaming = ''; redrawBrands('[data-bact="rename"][data-bk="' + key + '"]'); return; }
    var problem = brandNameProblem(name, key);
    if (problem) { B.msg[key] = problem; B.det[key] = null; redrawBrands('#rn-' + key); return; }
    var cars = carsOfBrand(key);
    var names = cars.slice(0, 5).map(carTitle).join(', ') + (cars.length > 5 ? ' and ' + (cars.length - 5) + ' more' : '');
    ask({
      title: 'Rename “' + b.name + '” to “' + name + '”?',
      text: cars.length
        ? cars.length + ' car' + (cars.length === 1 ? '' : 's') + ' will change to the new name: ' + names + '. Their web addresses stay the same.'
        : 'No car uses this brand, so no car changes.',
      yes: cars.length ? 'Yes, rename and change ' + cars.length + ' car' + (cars.length === 1 ? '' : 's') : 'Yes, rename it', no: 'No, go back'
    }).then(function (yes) {
      if (!yes || !startBusy()) return;
      // Cars first: if this stops halfway, pressing Rename again finishes the cars that still have the old name.
      cars.reduce(function (p, c) {
        return p.then(function () {
          return q(sb.from('cars').update({ brand: name, updated_at: new Date().toISOString() }).eq('id', c.id).select('id'))
            .then(function (rows) { if (!rows || !rows.length) throw { code: '42501' }; c.brand = name; });
        });
      }, Promise.resolve()).then(function () {
        var list = B.list.map(function (x) { return x.key === key ? { name: name, logo: x.logo, key: brandKey(name) } : x; });
        return saveBrandList(list);
      }).then(function () {
        endBusy();
        B.renaming = ''; B.typed = ''; delete B.msg[key]; delete B.det[key];
        redrawBrands('[data-bact="rename"][data-bk="' + brandKey(name) + '"]');
        toast('Renamed to “' + name + '”' + (cars.length ? '; ' + cars.length + ' car' + (cars.length === 1 ? '' : 's') + ' changed.' : '.'));
      }).catch(function (e) {
        endBusy();
        var changed = cars.filter(function (c) { return c.brand === name; }).length;
        B.det[key] = e;
        B.msg[key] = 'Not renamed. ' + friendly(e) + (changed ? ' ' + changed + ' of ' + cars.length + ' cars already have the new name; press “Save name” again to finish.' : '');
        redrawBrands('#rn-' + key);
      });
    });
  }

  function changeLogo(key, file) {
    var b = brandBy(key);
    if (!b) return;
    var problem = logoFileProblem(file);
    if (problem) { B.msg[key] = problem; B.det[key] = null; redrawBrands(); return; }
    if (!startBusy()) return;
    var row = app.querySelector('.ad-brand[data-bk="' + key + '"] .ad-file-btn span');
    if (row) row.textContent = 'Making it ready…';
    var path = '', old = b.logo;
    uploadLogo(file, b.name).then(function (p) {
      path = p;
      return saveBrandList(B.list.map(function (x) { return x.key === key ? { name: x.name, logo: path, key: x.key } : x; }));
    }).then(function () {
      endBusy();
      delete B.msg[key]; delete B.det[key];
      if (isOwnLogo(old)) removeFiles([old]);   // logos shipped with the website (assets/) are never deleted
      redrawBrands();
      toast('Logo changed for “' + b.name + '”.');
    }).catch(function (e) {
      endBusy();
      if (path) removeFiles([path]);
      B.msg[key] = (e && e.decode) || friendly(e, 'The logo was not changed.');
      B.det[key] = e && e.decode ? null : e;
      redrawBrands();
    });
  }

  function deleteBrand(key) {
    var b = brandBy(key);
    if (!b) return;
    var cars = carsOfBrand(key);
    if (cars.length) {
      B.det[key] = null;
      B.msg[key] = '“' + b.name + '” cannot be deleted: ' + cars.length + ' car' + (cars.length === 1 ? ' uses' : 's use') + ' it (' +
        cars.slice(0, 5).map(carTitle).join(', ') + (cars.length > 5 ? ' …' : '') + '). Change ' + (cars.length === 1 ? 'that car' : 'those cars') + ' to another brand first, or rename the brand.';
      redrawBrands();
      return;
    }
    ask({ title: 'Delete “' + b.name + '”?', text: 'It is removed from the brand list and from the website' + (isOwnLogo(b.logo) ? ', together with its logo' : '') + '. No car uses it.', yes: 'Yes, delete it', no: 'No, keep it', danger: true })
      .then(function (yes) {
        if (!yes || !startBusy()) return;
        saveBrandList(B.list.filter(function (x) { return x.key !== key; })).then(function () {
          endBusy();
          if (isOwnLogo(b.logo)) removeFiles([b.logo]);
          redrawBrands('#ba-name');
          toast('“' + b.name + '” deleted.');
        }).catch(function (e) {
          endBusy();
          B.msg[key] = friendly(e, 'Not deleted.');
          B.det[key] = e;
          redrawBrands();
        });
      });
  }

  app.addEventListener('click', function (e) {
    var b = e.target.closest('[data-bact]');
    if (!b || b.disabled || !B.list || parseHash().view !== 'brands') return;
    var key = b.dataset.bk;
    switch (b.dataset.bact) {
      case 'rename': B.renaming = key; B.typed = ''; delete B.msg[key]; delete B.det[key]; redrawBrands('#rn-' + key); { var i = byId('rn-' + key); if (i) i.select(); } break;
      case 'rename-cancel': { var was = B.renaming; B.renaming = ''; B.typed = ''; delete B.msg[was]; delete B.det[was]; redrawBrands('[data-bact="rename"][data-bk="' + was + '"]'); break; }
      case 'delete': deleteBrand(key); break;
    }
  });

  app.addEventListener('submit', function (e) {
    if (parseHash().view !== 'brands' || !B.list) return;
    if (e.target.id === 'brand-add') { e.preventDefault(); addBrand(); }
    else if (e.target.dataset.rename) { e.preventDefault(); renameBrand(e.target.dataset.rename); }
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.dataset.logoFor || parseHash().view !== 'brands' || !B.list) return;
    var file = t.files && t.files[0];
    t.value = '';
    if (file) changeLogo(t.dataset.logoFor, file);
  });

  // A logo that fails to load shows the first letters of the brand instead of a broken picture.
  app.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-brand-logo')) return;
    var span = document.createElement('span');
    span.textContent = String(img.getAttribute('data-brand-logo')).slice(0, 2).toUpperCase();
    img.replaceWith(span);
  }, true);

  /* ---------- "Another brand…" in Add a car: adds the brand to the list ---------- */

  // Called after a car was saved. Uses the list's own spelling when the brand is already there (e.g. "byd" -> "BYD").
  function rememberBrand(name) {
    var k = brandKey(name);
    if (!k || !B.list || B.broken) return Promise.resolve();
    if (brandBy(k)) return Promise.resolve();
    return saveBrandList(B.list.concat([{ name: name, logo: '', key: k }]))
      .then(function () { toast('“' + name + '” was added to the brand list.'); })
      .catch(function () { toast('The car is saved, but “' + name + '” could not be added to the brand list. Add it in Brands.', true); });
  }

  /* =========================================================================
     Settings (#/settings): one page of boxes and ONE "Save all settings" button at the bottom.
     Where each value is kept (no database structure is changed):
       site_settings row 1 ......... email, Instagram / Facebook / TikTok, Services, main WhatsApp (lead_whatsapp), main phone (lead_phone)
       branches, first row ......... address, opening hours, Google Maps pin link (map_url), main phone and WhatsApp
       storage site/settings.json .. every WhatsApp and phone number, the map embed link, the showroom photos for the home slider
       storage site/hero/ .......... the showroom photos themselves (WebP, 2400 px and 1000 px wide)
     Nothing is uploaded, changed or deleted before "Save all settings". Photos that were removed or replaced are deleted
     from storage only after the new list is saved. Pasted HTML is never stored or shown: only a checked https address.
     ========================================================================= */

  var SITE_FILE = 'site/settings.json';
  var HERO_DIR = 'site/hero/';
  var HERO_PATH = /^site\/hero\/[A-Za-z0-9._-]{1,120}\.(webp|jpe?g)$/i;
  var HERO_W = 2400, HERO_MOBILE_W = 1000, HERO_QUALITY = 0.8, HERO_MAX = 8, HERO_SMALL = 1600;
  var NUM_MAX = 6, SERVICES_MAX = 30;
  var FILE_KEYS = ['version', 'updated_at', 'whatsapp', 'phones', 'map_embed_url', 'hero'];
  var SET = null;
  var setSaving = false;

  function tabsHtml(active) {
    function tab(href, key, icon, label) {
      return '<a href="' + href + '"' + (active === key ? ' class="on" aria-current="page"' : '') + '>' + icon + '<span>' + label + '</span></a>';
    }
    return '<nav class="ad-tabs" aria-label="Admin sections">' +
      tab('#/', 'cars', ICON.car, 'Cars') + tab('#/brands', 'brands', ICON.tag, 'Brands') + tab('#/settings', 'settings', ICON.gear, 'Settings') + '</nav>';
  }

  /* ---------- Checks (same rules as the public site uses when it reads them) ---------- */

  // Digits and a leading + only. Arabic-Indic digits typed on an Arabic keyboard become 0-9.
  function cleanNum(v) {
    return String(v || '')
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x6F0); })
      .replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  }
  function numOk(v) { return /^\+?\d{8,15}$/.test(v); }
  function numKey(v) {
    var d = String(v || '').replace(/\D/g, '').replace(/^00/, '');
    if (/^0\d{8,10}$/.test(d)) d = '20' + d.slice(1);
    return d;
  }

  function parseHttps(s) {
    var u;
    try { u = new URL(s); } catch (e) { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return null;
    return u;
  }

  // Social links: any full https link, or empty (= hidden on the website).
  function checkHttps(raw) {
    var s = String(raw || '').trim();
    if (!s) return { url: '' };
    if (/[\s<>"'`]/.test(s) || s.length > 500) return { err: 'Paste only the link, starting with https://' };
    var u = parseHttps(s);
    if (!u) return { err: /^http:/i.test(s) ? 'Only safe links that start with https:// are allowed.' : 'This is not a full link. It must start with https://' };
    return { url: u.href };
  }

  function isGoogleHost(h) { return /^(www\.|maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(h); }

  // Google Maps embed: accepts the link, or the whole <iframe …> code from Google Maps → Share → Embed a map.
  // Only the src address is taken from pasted code (read as text, never put into the page), then checked.
  function checkEmbed(raw) {
    var s = String(raw || '').trim();
    if (!s) return { url: '' };
    var fromCode = false;
    if (/<\s*iframe\b/i.test(s)) {
      var m = s.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
      if (!m) return { err: 'No map address found in this code. In Google Maps press Share → Embed a map → Copy HTML, and paste it here.' };
      s = (m[1] || m[2] || m[3] || '').replace(/&amp;/gi, '&').replace(/&#0*38;/g, '&').trim();
      fromCode = true;
    } else if (/[<>]/.test(s)) {
      return { err: 'Paste the embed link, or the full code that starts with <iframe.' };
    }
    if (s.length > 4000) return { err: 'This link is too long.' };
    var u = parseHttps(s);
    if (!u) return { err: 'This is not a safe https link.' };
    var host = u.hostname.toLowerCase();
    var okHost = host === 'www.google.com' || host === 'google.com' || host === 'maps.google.com';
    var okPath = /^\/maps\/embed(\/|$)/.test(u.pathname) || (/^\/maps\/?$/.test(u.pathname) && u.searchParams.get('output') === 'embed');
    if (!okHost || !okPath) {
      return { err: 'This is not a Google Maps embed link. In Google Maps press Share → Embed a map, and copy that. (The normal map link goes in the box above.)' };
    }
    return { url: u.href, fromCode: fromCode };
  }

  // Pin / share link for the "Directions" button: a Google Maps link only.
  function checkPin(raw) {
    var r = checkHttps(raw);
    if (r.err || !r.url) return r;
    var u = new URL(r.url), h = u.hostname.toLowerCase();
    var ok = h === 'maps.app.goo.gl' || h === 'g.page' || h === 'share.google' ||
      (h === 'goo.gl' && /^\/maps(\/|$)/.test(u.pathname)) ||
      (isGoogleHost(h) && (h.indexOf('maps.') === 0 || /^\/maps(\/|$)/.test(u.pathname)));
    if (!ok) return { err: 'This is not a Google Maps link. In Google Maps open your showroom, press Share → Copy link, and paste it here.' };
    if (/^\/maps\/embed/.test(u.pathname)) return { err: 'This is the embed link. It goes in the “map on the Contact page” box below; here paste the normal Share link.' };
    return r;
  }

  function emailOk(v) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v); }

  /* ---------- Load ---------- */

  // A missing file just means nothing was saved yet. Any other failure stops the page, so saving can never
  // wipe photos or numbers that simply did not load.
  // Reads a JSON file from storage. { found: false } when it does not exist yet; { broken: true } when it cannot be read.
  function readJsonFile(path) {
    return withTimeout(sb.storage.from(BUCKET).download(path), DB_MS).then(function (r) {
      if (r && r.error) {
        return isMissingFile(r.error, path).then(function (missing) {
          if (missing) return { file: {}, found: false };
          throw r.error;
        });
      }
      return withTimeout(r.data.text(), DB_MS).then(function (txt) {
        try {
          var j = JSON.parse(txt);
          if (j && typeof j === 'object' && !Array.isArray(j)) return { file: j, found: true };
        } catch (e) { /* broken file */ }
        return { file: {}, found: true, broken: true };
      });
    });
  }

  function readSiteFile() {
    return readJsonFile(SITE_FILE).then(function (r) {
      return { file: r.file, note: r.broken ? 'The saved settings file could not be read, so the extra numbers, the map embed link and the showroom photos start empty here. Saving writes a fresh file.' : '' };
    });
  }

  function txt(v) { return typeof v === 'string' ? v : (v === null || v === undefined ? '' : String(v)); }

  function serviceFrom(item) {
    if (typeof item === 'string') return { title_en: item, title_ar: '', description_en: '', description_ar: '' };
    item = item && typeof item === 'object' ? item : {};
    function first(keys) { for (var i = 0; i < keys.length; i++) if (has(item[keys[i]])) return txt(item[keys[i]]); return ''; }
    return {
      title_en: first(['title_en', 'name_en', 'title', 'name']), title_ar: first(['title_ar', 'name_ar']),
      description_en: first(['description_en', 'desc_en', 'text_en', 'description', 'desc', 'text']),
      description_ar: first(['description_ar', 'desc_ar', 'text_ar'])
    };
  }

  function initSettings(s, b, f) {
    var file = f.file || {};
    // Numbers: what the database uses today first (main number), then any extra ones from the settings file.
    function numbers(main, alt, saved) {
      var out = [];
      [main, alt].concat(Array.isArray(saved) ? saved : []).forEach(function (n) {
        if (typeof n !== 'string' || !has(n) || out.length >= NUM_MAX) return;
        n = n.trim();
        if (!out.some(function (x) { return numKey(x) === numKey(n); })) out.push(n);
      });
      return out;
    }
    var extra = {};
    Object.keys(file).forEach(function (k) { if (FILE_KEYS.indexOf(k) < 0) extra[k] = file[k]; });
    var hero = [];
    (Array.isArray(file.hero) ? file.hero : []).forEach(function (h) {
      if (!h || !HERO_PATH.test(txt(h.desktop)) || hero.length >= HERO_MAX) return;
      hero.push({ k: 'h' + rand(), desktop: h.desktop, mobile: HERO_PATH.test(txt(h.mobile)) ? h.mobile : h.desktop,
        w: Number(h.w) || 0, h: Number(h.h) || 0 });
    });
    return {
      wa: numbers(s.lead_whatsapp, b && b.whatsapp, file.whatsapp),
      phones: numbers(s.lead_phone, b && b.phone, file.phones),
      email: txt(s.email), instagram: txt(s.instagram_url), facebook: txt(s.facebook_url), tiktok: txt(s.tiktok_url),
      pin: txt(b && b.map_url), embed: txt(file.map_embed_url),
      address_en: txt(b && b.address_en), address_ar: txt(b && b.address_ar),
      hours_en: txt(b && b.hours_en), hours_ar: txt(b && b.hours_ar),
      services: (Array.isArray(s.services) ? s.services : []).map(function (x) { var o = serviceFrom(x); o.k = 's' + rand(); return o; }),
      hero: hero, removed: [], branch: b, hasRow: !!s.id, extra: extra, note: f.note || ''
    };
  }

  function showSettings() {
    S.dirty = false;
    SET = null;
    app.innerHTML = tabsHtml('settings') + '<p class="ad-loading">Loading settings…</p>';
    Promise.all([
      q(sb.from('site_settings').select('*').eq('id', 1).maybeSingle()),
      q(sb.from('branches').select('*').order('sort_order', { ascending: true }).limit(1)),
      readSiteFile()
    ]).then(function (r) {
      if (parseHash().view !== 'settings') return;
      SET = initSettings(r[0] || {}, (r[1] || [])[0] || null, r[2]);
      renderSettings();
    }).catch(function (e) {
      if (parseHash().view !== 'settings') return;
      app.innerHTML = tabsHtml('settings') +
        '<section class="ad-card"><h1>Cannot load the settings</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
        '<p class="ad-hint">Nothing was changed. The website keeps showing the current details.</p>' +
        '<button type="button" class="btn btn-wa ad-big" data-act="reload">Try again</button></section>';
    });
  }

  /* ---------- Page ---------- */

  function fieldHtml(id, label, value, o) {
    o = o || {};
    var common = ' id="' + id + '" ' + o.bind + (o.max ? ' maxlength="' + o.max + '"' : '') + (o.dir ? ' dir="' + o.dir + '"' : '') +
      (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + ' autocomplete="off" spellcheck="false" aria-describedby="err-' + id + (o.help ? ' help-' + id : '') + '"';
    var input = o.area
      ? '<textarea' + common + ' rows="' + (o.rows || 3) + '">' + esc(value) + '</textarea>'
      : '<input type="' + (o.type || 'text') + '"' + common + (o.mode ? ' inputmode="' + o.mode + '"' : '') + ' value="' + esc(value) + '">';
    return '<label class="ad-field" for="' + id + '"><span>' + esc(label) + (o.opt ? ' <em>' + esc(o.opt) + '</em>' : '') + '</span>' + input +
      (o.help ? '<small class="ad-help" id="help-' + id + '">' + esc(o.help) + '</small>' : '') +
      '<small class="ad-ferr" id="err-' + id + '" hidden></small>' + (o.after || '') + '</label>';
  }

  function moveBtns(act, key, i, n, what) {
    return '<button type="button" class="ad-ord-btn" data-sact="' + act + '-up" data-k="' + esc(key) + '" aria-label="Move ' + what + ' up"' + (i === 0 ? ' disabled' : '') + '>' + ICON.up + '</button>' +
      '<button type="button" class="ad-ord-btn" data-sact="' + act + '-down" data-k="' + esc(key) + '" aria-label="Move ' + what + ' down"' + (i === n - 1 ? ' disabled' : '') + '>' + ICON.down + '</button>';
  }

  function heroListHtml() {
    var list = SET.hero;
    var cards = list.map(function (h, i) {
      var src = h.preview || photoUrl(h.mobile || h.desktop);
      return '<li class="ad-hero" data-k="' + esc(h.k) + '">' +
        '<span class="ad-hero-img">' + (h.busy
          ? '<span class="ad-hero-busy"><span class="spinner" aria-hidden="true"></span>Making it ready…</span>'
          : (src ? '<img src="' + esc(src) + '" alt="" loading="lazy">' : '')) + '</span>' +
        '<span class="ad-hero-info"><strong>Slide ' + (i + 1) + (i === 0 ? ' · shown first' : '') + '</strong>' +
          (h.blob ? '<span class="ad-chip draft">New · goes live when you save</span>' : '') +
          (h.warn ? '<small class="ad-warn">' + esc(h.warn) + '</small>' : '') + '</span>' +
        '<span class="ad-hero-btns">' + moveBtns('hero', h.k, i, list.length, 'photo') +
          '<label class="btn btn-silver ad-hero-rep' + (h.busy ? ' busy' : '') + '"><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="sr-only" data-hero-replace="' + esc(h.k) + '"' + (h.busy ? ' disabled' : '') + '><span>Replace</span></label>' +
          '<button type="button" class="btn ad-btn-danger-line" data-sact="hero-del" data-k="' + esc(h.k) + '"' + (h.busy ? ' disabled' : '') + '>' + ICON.trash + '<span>Delete</span></button>' +
        '</span></li>';
    }).join('');
    var standin = list.length ? '' :
      '<div class="ad-hero-standin"><img src="' + SITE_ROOT + 'assets/dealership-1800.webp" alt="" loading="lazy">' +
      '<p>No showroom photos yet. The home page shows this stand-in photo until you add your own.</p></div>';
    var add = list.length < HERO_MAX
      ? '<label class="btn btn-wa ad-big ad-hero-add"><input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif" class="sr-only" data-hero-add>' +
          ICON.plus + '<span>Add showroom photos</span></label>'
      : '<p class="ad-hint">That is the most (' + HERO_MAX + ' photos). Delete one to add another.</p>';
    return (list.length ? '<ol class="ad-heroes">' + cards + '</ol>' : standin) + add;
  }

  function numListHtml(key, label) {
    var list = SET[key];
    var rows = list.map(function (n, i) {
      var id = 'f-' + key + '-' + i;
      var head = i === 0 ? 'Main ' + label + ' number' : label.charAt(0).toUpperCase() + label.slice(1) + ' number ' + (i + 1);
      return '<li class="ad-numrow">' +
        fieldHtml(id, head, n, { bind: 'data-n="' + key + '" data-i="' + i + '"', type: 'tel', mode: 'tel', dir: 'ltr', max: 16, ph: 'Digits and + only' }) +
        '<span class="ad-numbtns">' +
          (i > 0 ? '<button type="button" class="btn btn-ghost" data-sact="num-main" data-list="' + key + '" data-i="' + i + '">Make main</button>'
                 : '<span class="ad-chip live">Main</span>') +
          '<button type="button" class="btn ad-btn-danger-line" data-sact="num-del" data-list="' + key + '" data-i="' + i + '" aria-label="Remove ' + esc(head) + '">' + ICON.trash + '<span>Remove</span></button>' +
        '</span></li>';
    }).join('');
    return (list.length ? '<ol class="ad-nums">' + rows + '</ol>'
      : '<p class="ad-empty-line">No ' + label + ' number saved. The ' + (key === 'wa' ? 'WhatsApp buttons' : 'Call buttons') + ' stay hidden on the website until you add one.</p>') +
      (list.length < NUM_MAX ? '<button type="button" class="btn btn-ghost ad-add-line" data-sact="num-add" data-list="' + key + '">' + ICON.plus + '<span>Add a ' + label + ' number</span></button>' : '');
  }

  function servicesHtml() {
    var list = SET.services;
    var cards = list.map(function (sv, i) {
      var id = 'f-svc-' + i + '-';
      var b = function (k) { return 'data-svc="' + i + '" data-k="' + k + '"'; };
      return '<li class="ad-svc" data-k="' + esc(sv.k) + '">' +
        '<div class="ad-svc-head"><strong>Service ' + (i + 1) + '</strong>' +
          '<span class="ad-svc-btns">' + moveBtns('svc', sv.k, i, list.length, 'service') +
          '<button type="button" class="btn ad-btn-danger-line" data-sact="svc-del" data-k="' + esc(sv.k) + '">' + ICON.trash + '<span>Delete</span></button></span></div>' +
        '<div class="ad-grid2">' +
          fieldHtml(id + 'title_en', 'Title (English)', sv.title_en, { bind: b('title_en'), max: 80 }) +
          fieldHtml(id + 'title_ar', 'Title (Egyptian Arabic)', sv.title_ar, { bind: b('title_ar'), max: 80, dir: 'rtl' }) +
          fieldHtml(id + 'description_en', 'Short text (English)', sv.description_en, { bind: b('description_en'), max: 300, area: true, opt: '(optional)' }) +
          fieldHtml(id + 'description_ar', 'Short text (Egyptian Arabic)', sv.description_ar, { bind: b('description_ar'), max: 300, area: true, dir: 'rtl', opt: '(optional)' }) +
        '</div></li>';
    }).join('');
    return (list.length ? '<ol class="ad-svcs">' + cards + '</ol>' : '<p class="ad-empty-line">No services. The Services section stays hidden on the website until you add one.</p>') +
      (list.length < SERVICES_MAX ? '<button type="button" class="btn btn-ghost ad-add-line" data-sact="svc-add">' + ICON.plus + '<span>Add a service</span></button>' : '');
  }

  function embedPreviewHtml() {
    var r = checkEmbed(SET.embed);
    if (!r.url) return '';
    return '<div class="ad-map-preview"><p class="ad-ok-line">' + ICON.check + '<span>Map found. This is how it looks on the Contact page:</span></p>' +
      '<div class="ad-map-frame"><iframe src="' + esc(r.url) + '" title="Map preview" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div></div>';
  }

  function box(id, title, hint, body) {
    return '<section class="ad-card ad-set-box" id="box-' + id + '" aria-labelledby="h-' + id + '">' +
      '<h2 class="ad-h2" id="h-' + id + '">' + esc(title) + '</h2>' + (hint ? '<p class="ad-hint">' + hint + '</p>' : '') + body + '</section>';
  }

  function renderSettings() {
    var s = SET;
    var bind = function (k) { return 'data-s="' + k + '"'; };
    app.innerHTML = tabsHtml('settings') +
      '<h1 class="ad-h1">Settings</h1>' +
      '<p class="ad-hint">Change what you need, then press <b>Save all settings</b> at the bottom. Nothing changes on the website before that.</p>' +
      (s.note ? '<p class="ad-note">' + esc(s.note) + '</p>' : '') +
      // While saving, the whole form is locked (fieldset disabled), so nothing typed meanwhile can be lost.
      '<form id="set-form" novalidate><fieldset class="ad-set" id="set-fs">' +
        box('hero', 'Home page showroom photos',
          'The big photos at the top of the home page, before the featured cars. Photos are made smaller automatically (WebP, 2400 px for computers and 1000 px for phones). Wide, landscape photos look best.',
          '<div id="hero-list">' + heroListHtml() + '</div>') +
        box('showroom', 'Showroom address, opening hours and email', '',
          '<div class="ad-grid2">' +
            fieldHtml('f-address_en', 'Address (English)', s.address_en, { bind: bind('address_en'), area: true, max: 300, rows: 2 }) +
            fieldHtml('f-address_ar', 'Address (Egyptian Arabic)', s.address_ar, { bind: bind('address_ar'), area: true, max: 300, rows: 2, dir: 'rtl' }) +
            fieldHtml('f-hours_en', 'Opening hours (English)', s.hours_en, { bind: bind('hours_en'), area: true, max: 200, rows: 2 }) +
            fieldHtml('f-hours_ar', 'Opening hours (Egyptian Arabic)', s.hours_ar, { bind: bind('hours_ar'), area: true, max: 200, rows: 2, dir: 'rtl' }) +
          '</div>' +
          fieldHtml('f-email', 'Email', s.email, { bind: bind('email'), type: 'email', mode: 'email', dir: 'ltr', max: 120, opt: '(empty = hidden on the website)' })) +
        box('map', 'Location and map', '',
          fieldHtml('f-pin', 'Google Maps link for the “Directions” button', s.pin, { bind: bind('pin'), type: 'url', mode: 'url', dir: 'ltr', max: 500,
            help: 'In Google Maps open the showroom, press Share → Copy link, and paste it here.' }) +
          fieldHtml('f-embed', 'Map on the Contact page', s.embed, { bind: bind('embed'), area: true, rows: 3, dir: 'ltr', max: 6000, opt: '(empty = no map)',
            help: 'In Google Maps press Share → Embed a map → Copy HTML. Paste that code or just its link: only the map address is kept.',
            after: '<ol class="ad-help-steps" aria-label="How to get the map">' +
                '<li>Open <b>Google Maps</b>.</li>' +
                '<li>Find the showroom.</li>' +
                '<li>Press <b>Share</b>.</li>' +
                '<li>Press <b>Embed a map</b>.</li>' +
                '<li>Press <b>Copy HTML</b>.</li>' +
                '<li>Paste it here.</li>' +
              '</ol>' +
              '<div id="embed-preview">' + embedPreviewHtml() + '</div>' })) +
        box('numbers', 'WhatsApp and phone',
          'The <b>first</b> number in each list is the main one. The main WhatsApp number is used by the green WhatsApp button and every “Ask for today’s price” button. Digits and + only.',
          '<h3 class="ad-h3">WhatsApp</h3><div id="list-wa">' + numListHtml('wa', 'WhatsApp') + '</div>' +
          '<h3 class="ad-h3">Phone</h3><div id="list-phones">' + numListHtml('phones', 'phone') + '</div>') +
        box('social', 'Social links', 'Full links starting with https://. Leave a box empty to hide that network on the website.',
          fieldHtml('f-instagram', 'Instagram', s.instagram, { bind: bind('instagram'), type: 'url', mode: 'url', dir: 'ltr', max: 500 }) +
          fieldHtml('f-facebook', 'Facebook', s.facebook, { bind: bind('facebook'), type: 'url', mode: 'url', dir: 'ltr', max: 500 }) +
          fieldHtml('f-tiktok', 'TikTok', s.tiktok, { bind: bind('tiktok'), type: 'url', mode: 'url', dir: 'ltr', max: 500 })) +
        box('services', 'Services', 'These cards appear on the Services page of the website. Keep, edit or delete them.<br>' +
          'Shown on the home page and the Services page, in this order. Each service in English and Egyptian Arabic.',
          '<div id="svc-list">' + servicesHtml() + '</div>') +
        '<div class="ad-error" id="set-error" role="alert" hidden></div>' +
        '<button type="submit" class="btn btn-wa ad-big ad-huge" id="set-save">' + ICON.check + '<span>Save all settings</span></button>' +
      '</fieldset></form>';
  }

  function redraw(part) {
    if (part === 'hero') byId('hero-list').innerHTML = heroListHtml();
    else if (part === 'wa' || part === 'phones') byId('list-' + part).innerHTML = numListHtml(part, part === 'wa' ? 'WhatsApp' : 'phone');
    else if (part === 'svc') byId('svc-list').innerHTML = servicesHtml();
  }

  // After a redraw, put keyboard focus back on the same kind of control (or the nearest one).
  function refocus(sel, fallback) {
    var el = app.querySelector(sel);
    if (!el || el.disabled) el = fallback ? app.querySelector(fallback) : null;
    if (el) el.focus();
  }

  function setFieldError(id, msg) {
    var input = byId(id), err = byId('err-' + id);
    if (!input || !err) return;
    err.textContent = msg || '';
    err.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }

  function clearErrors() {
    app.querySelectorAll('.ad-set [aria-invalid="true"]').forEach(function (el) { setFieldError(el.id, ''); });
    var top = byId('set-error');
    if (top) top.hidden = true;
  }

  /* ---------- Showroom photos: convert in the browser, keep in memory until Save ---------- */

  function drawScaled(src, sw, sh, w, h) {
    // Halve step by step for big reductions; it keeps the photo sharper.
    while (sw / 2 > w * 1.2) {
      var tmp = document.createElement('canvas');
      tmp.width = Math.round(sw / 2); tmp.height = Math.round(sh / 2);
      var tctx = tmp.getContext('2d');
      tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(src, 0, 0, tmp.width, tmp.height);
      src = tmp; sw = tmp.width; sh = tmp.height;
    }
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return canvas;
  }

  function encodeWebp(canvas) {
    return canvasBlob(canvas, 'image/webp', HERO_QUALITY).then(function (blob) {
      if (blob && blob.type === 'image/webp' && blob.size <= MAX_OUTPUT_BYTES) return { blob: blob, type: 'image/webp', ext: '.webp' };
      if (blob && blob.type === 'image/webp') {
        return canvasBlob(canvas, 'image/webp', 0.65).then(function (b2) { return { blob: b2, type: 'image/webp', ext: '.webp' }; });
      }
      // Browsers that cannot make WebP (older Safari) send a JPEG instead.
      return canvasBlob(canvas, 'image/jpeg', 0.82).then(function (jpg) { return { blob: jpg, type: 'image/jpeg', ext: '.jpg' }; });
    }).then(function (out) {
      if (!out.blob) throw { decode: 'This photo could not be converted. Try another photo.' };
      if (out.blob.size > MAX_OUTPUT_BYTES) throw { decode: 'This photo is still too big after making it smaller. Try another photo.' };
      return out;
    });
  }

  // One decode, two sizes: up to 2400 px wide for computers and up to 1000 px wide for phones (never enlarged).
  function convertHero(file) {
    return decodeImage(file).then(function (img) {
      function size(maxW) {
        var scale = Math.min(1, maxW / img.w);
        return { w: Math.max(1, Math.round(img.w * scale)), h: Math.max(1, Math.round(img.h * scale)) };
      }
      var big = size(HERO_W), small = size(HERO_MOBILE_W);
      return encodeWebp(drawScaled(img.src, img.w, img.h, big.w, big.h)).then(function (b) {
        return encodeWebp(drawScaled(img.src, img.w, img.h, small.w, small.h)).then(function (m) {
          img.done();
          return { big: b, small: m, w: big.w, h: big.h, srcW: img.w };
        });
      }, function (e) { img.done(); throw e; });
    });
  }

  function photoFileOk(file) {
    if (!(/^image\//.test(file.type) || IMAGE_EXT.test(file.name))) return 'This is not a photo. Use JPG, PNG or WebP.';
    if (file.size > MAX_INPUT_BYTES) return 'This photo is too big (' + fmtBytes(file.size) + '). The limit is 40 MB.';
    return '';
  }

  function prepareHero(h, file, onFail) {
    h.busy = true;
    redraw('hero');
    return withTimeout(convertHero(file), CONVERT_MS).then(function (out) {
      if (SET && SET.hero.indexOf(h) >= 0) {
        if (h.preview) URL.revokeObjectURL(h.preview);
        if (h.desktop) SET.removed.push(h.desktop, h.mobile);   // replaced: the old files go after Save
        h.desktop = null; h.mobile = null;
        h.blob = out; h.w = out.w; h.h = out.h;
        h.preview = URL.createObjectURL(out.small.blob);
        h.warn = out.srcW < HERO_SMALL ? 'This photo is small (' + out.srcW + ' px wide). It may look soft on big screens.' : '';
        S.dirty = true;
      }
    }).catch(function (e) {
      toast(e && e.decode ? e.decode : friendly(e, 'The photo was not added.'), true);
      if (onFail) onFail();
    }).then(function () {
      h.busy = false;
      if (SET && parseHash().view === 'settings' && byId('hero-list')) redraw('hero');
    });
  }

  function addHeroFiles(files) {
    var list = Array.prototype.slice.call(files || []);
    var room = HERO_MAX - SET.hero.length;
    if (list.length > room) toast('Only ' + HERO_MAX + ' photos fit. ' + (list.length - room) + ' were left out.', true);
    list.slice(0, Math.max(0, room)).reduce(function (p, file) {
      var bad = photoFileOk(file);
      if (bad) { toast(bad, true); return p; }
      var h = { k: 'h' + rand(), busy: true };
      SET.hero.push(h);
      S.dirty = true;
      return p.then(function () {
        return prepareHero(h, file, function () { SET.hero = SET.hero.filter(function (x) { return x !== h; }); });
      });
    }, Promise.resolve(redraw('hero')));
  }

  function findHero(k) { for (var i = 0; i < SET.hero.length; i++) if (SET.hero[i].k === k) return i; return -1; }

  /* ---------- Clicks, typing and files on the Settings page ---------- */

  function moveItem(list, i, dir) {
    var j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return false;
    var x = list.splice(i, 1)[0];
    list.splice(j, 0, x);
    return true;
  }

  function settingsClick(b) {
    var act = b.dataset.sact, k = b.dataset.k;
    var listKey = b.dataset.list, i = Number(b.dataset.i);
    switch (act) {
      case 'hero-up': case 'hero-down': {
        if (moveItem(SET.hero, findHero(k), act === 'hero-up' ? -1 : 1)) { S.dirty = true; redraw('hero'); refocus('[data-sact="' + act + '"][data-k="' + k + '"]', '[data-k="' + k + '"] .ad-ord-btn:not([disabled])'); }
        break;
      }
      case 'hero-del': {
        var hi = findHero(k);
        if (hi < 0) return;
        ask({ title: 'Delete showroom photo ' + (hi + 1) + '?', text: 'It is removed from the home page when you press “Save all settings”.' + (SET.hero.length === 1 ? ' With no photos left, the home page shows the stand-in photo.' : ''), yes: 'Yes, delete it', no: 'No, keep it', danger: true })
          .then(function (yes) {
            if (!yes) return;
            var at = findHero(k);
            if (at < 0) return;
            var h = SET.hero.splice(at, 1)[0];
            if (h.desktop) SET.removed.push(h.desktop, h.mobile);
            if (h.preview) URL.revokeObjectURL(h.preview);
            S.dirty = true;
            redraw('hero');
            refocus('[data-sact="hero-del"]', '[data-hero-add]');
          });
        break;
      }
      case 'num-add': {
        if (SET[listKey].length >= NUM_MAX) return;
        SET[listKey].push('');
        S.dirty = true;
        redraw(listKey);
        refocus('#f-' + listKey + '-' + (SET[listKey].length - 1));
        break;
      }
      case 'num-main': {
        var n = SET[listKey].splice(i, 1)[0];
        SET[listKey].unshift(n);
        S.dirty = true;
        redraw(listKey);
        refocus('#f-' + listKey + '-0');
        break;
      }
      case 'num-del': {
        var val = SET[listKey][i];
        ask({ title: 'Remove ' + (has(val) ? val : 'this empty number') + '?',
          text: (i === 0 ? 'It is the main number. ' + (SET[listKey].length > 1 ? 'The next one becomes the main number. ' : '') : '') + 'The change happens on the website when you press “Save all settings”.',
          yes: 'Yes, remove it', no: 'No, keep it', danger: true })
          .then(function (yes) {
            if (!yes) return;
            SET[listKey].splice(i, 1);
            S.dirty = true;
            redraw(listKey);
            refocus('[data-sact="num-add"][data-list="' + listKey + '"]');
          });
        break;
      }
      case 'svc-add': {
        SET.services.push({ k: 's' + rand(), title_en: '', title_ar: '', description_en: '', description_ar: '' });
        S.dirty = true;
        redraw('svc');
        refocus('#f-svc-' + (SET.services.length - 1) + '-title_en');
        break;
      }
      case 'svc-up': case 'svc-down': {
        var si = -1;
        SET.services.forEach(function (x, idx) { if (x.k === k) si = idx; });
        if (moveItem(SET.services, si, act === 'svc-up' ? -1 : 1)) { S.dirty = true; redraw('svc'); refocus('[data-sact="' + act + '"][data-k="' + k + '"]', '[data-k="' + k + '"] .ad-ord-btn:not([disabled])'); }
        break;
      }
      case 'svc-del': {
        var di = -1;
        SET.services.forEach(function (x, idx) { if (x.k === k) di = idx; });
        if (di < 0) return;
        var name = SET.services[di].title_en || SET.services[di].title_ar || 'service ' + (di + 1);
        ask({ title: 'Delete “' + name + '”?', text: 'It is removed from the website when you press “Save all settings”.', yes: 'Yes, delete it', no: 'No, keep it', danger: true })
          .then(function (yes) {
            if (!yes) return;
            SET.services = SET.services.filter(function (x) { return x.k !== k; });
            S.dirty = true;
            redraw('svc');
            refocus('[data-sact="svc-add"]');
          });
        break;
      }
    }
  }

  app.addEventListener('click', function (e) {
    var b = e.target.closest('[data-sact]');
    if (!b || b.disabled || !SET || setSaving) return;
    settingsClick(b);
  });

  app.addEventListener('input', function (e) {
    if (!SET) return;
    var el = e.target, d = el.dataset;
    if (d.n) {
      var v = cleanNum(el.value);
      if (v !== el.value) el.value = v;
      SET[d.n][Number(d.i)] = v;
    } else if (d.svc) {
      var sv = SET.services[Number(d.svc)];
      if (sv) sv[d.k] = el.value;
    } else if (d.s) {
      SET[d.s] = el.value;
      if (d.s === 'embed') byId('embed-preview').innerHTML = embedPreviewHtml();
    } else return;
    S.dirty = true;
    if (el.getAttribute('aria-invalid') === 'true') setFieldError(el.id, '');
  });

  // Leaving the map box: pasted <iframe> code is replaced by the clean map address it contained.
  app.addEventListener('focusout', function (e) {
    if (!SET || e.target.id !== 'f-embed') return;
    var r = checkEmbed(SET.embed);
    if (r.err) setFieldError('f-embed', r.err);
    else if (r.url && r.url !== SET.embed) {
      SET.embed = r.url;
      e.target.value = r.url;
      if (r.fromCode) toast('Only the map address was kept from the code.');
    }
  });

  app.addEventListener('change', function (e) {
    if (!SET) return;
    var t = e.target;
    if (t.hasAttribute('data-hero-add')) { addHeroFiles(t.files); t.value = ''; }
    else if (t.dataset.heroReplace) {
      var at = findHero(t.dataset.heroReplace);
      var file = t.files && t.files[0];
      t.value = '';
      if (at < 0 || !file) return;
      var bad = photoFileOk(file);
      if (bad) { toast(bad, true); return; }
      prepareHero(SET.hero[at], file);
    }
  });

  app.addEventListener('submit', function (e) {
    if (e.target.id !== 'set-form') return;
    e.preventDefault();
    saveSettings(byId('set-save'));
  });

  /* ---------- Save ---------- */

  function collectSettings() {
    var errs = [];
    var out = {};
    function err(id, msg) { errs.push({ id: id, msg: msg }); }

    ['wa', 'phones'].forEach(function (key) {
      var seen = {};
      out[key] = [];
      SET[key].forEach(function (n, i) {
        n = cleanNum(n);
        if (!n) return;
        var id = 'f-' + key + '-' + i;
        if (!numOk(n)) { err(id, 'A number needs 8 to 15 digits (a + at the start is allowed).'); return; }
        if (seen[numKey(n)]) { err(id, 'This number is already in the list.'); return; }
        seen[numKey(n)] = 1;
        out[key].push(n);
      });
    });

    var email = SET.email.trim();
    if (email && !emailOk(email)) err('f-email', 'This email address does not look right.');
    out.email = email;

    ['instagram', 'facebook', 'tiktok'].forEach(function (k) {
      var r = checkHttps(SET[k]);
      if (r.err) err('f-' + k, r.err);
      out[k] = r.url || '';
    });

    var pin = checkPin(SET.pin);
    if (pin.err) err('f-pin', pin.err);
    out.pin = pin.url || '';
    var emb = checkEmbed(SET.embed);
    if (emb.err) err('f-embed', emb.err);
    out.embed = emb.url || '';

    ['address_en', 'address_ar', 'hours_en', 'hours_ar'].forEach(function (k) { out[k] = SET[k].trim(); });

    out.services = [];
    SET.services.forEach(function (sv, i) {
      var o = { title_en: sv.title_en.trim(), title_ar: sv.title_ar.trim(), description_en: sv.description_en.trim(), description_ar: sv.description_ar.trim() };
      if (!o.title_en && !o.title_ar && !o.description_en && !o.description_ar) return;   // empty card: left out
      if (!o.title_en && !o.title_ar) { err('f-svc-' + i + '-title_en', 'Type a title in English or Arabic.'); return; }
      out.services.push(o);
    });

    return { errs: errs, out: out };
  }

  function nullIf(v) { return has(v) ? v : null; }

  function uploadBlob(path, blob, type, cache, upsert) {
    return q(sb.storage.from(BUCKET).upload(path, blob, { contentType: type, cacheControl: cache, upsert: !!upsert }), UPLOAD_MS);
  }

  function saveSettings(btn) {
    if (!SET || setSaving) return;
    clearErrors();
    var top = byId('set-error');
    if (SET.hero.some(function (h) { return h.busy; })) { toast('Please wait: a photo is still being made ready.', true); return; }
    var c = collectSettings();
    if (c.errs.length) {
      c.errs.forEach(function (x) { setFieldError(x.id, x.msg); });
      top.textContent = c.errs.length === 1 ? 'One thing needs fixing (marked in red). Nothing was saved yet.' : c.errs.length + ' things need fixing (marked in red). Nothing was saved yet.';
      top.hidden = false;
      var first = byId(c.errs[0].id);
      if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
      return;
    }
    var o = c.out;
    setSaving = true;
    var done = setBusy(btn, 'Saving…');
    var fs = byId('set-fs');
    if (fs) fs.disabled = true;
    var stage = 'photos';
    var fresh = [];   // new photo files uploaded in this save

    // 1. New photos (each as a 2400 px and a 1000 px file).
    var uploads = SET.hero.filter(function (h) { return h.blob; }).reduce(function (p, h) {
      return p.then(function () {
        var base = HERO_DIR + Date.now() + '-' + rand();
        var big = base + '-' + HERO_W + h.blob.big.ext, small = base + '-' + HERO_MOBILE_W + h.blob.small.ext;
        return uploadBlob(big, h.blob.big.blob, h.blob.big.type, '31536000').then(function () {
          fresh.push(big);
          return uploadBlob(small, h.blob.small.blob, h.blob.small.type, '31536000');
        }).then(function () { fresh.push(small); h.newDesktop = big; h.newMobile = small; });
      });
    }, Promise.resolve());

    uploads.then(function () {
      // 2. The settings file (unknown keys written by something else are kept as they were).
      stage = 'file';
      var file = {};
      Object.keys(SET.extra).forEach(function (k) { file[k] = SET.extra[k]; });
      file.version = 1;
      file.updated_at = new Date().toISOString();
      file.whatsapp = o.wa;
      file.phones = o.phones;
      file.map_embed_url = o.embed;
      file.hero = SET.hero.map(function (h) {
        return { desktop: h.newDesktop || h.desktop, mobile: h.newMobile || h.mobile, w: h.w || 0, h: h.h || 0 };
      });
      var json = JSON.stringify(file, null, 2);
      return uploadBlob(SITE_FILE, new Blob([json], { type: 'application/json' }), 'application/json', '60', true);
    }).then(function () {
      // The new photo list is live: mark the photos saved and delete the files of removed or replaced photos.
      stage = 'db';
      SET.hero.forEach(function (h) {
        if (h.newDesktop) { h.desktop = h.newDesktop; h.mobile = h.newMobile; delete h.newDesktop; delete h.newMobile; }
        if (h.blob) { delete h.blob; }
        h.warn = '';
      });
      fresh = [];
      var gone = SET.removed.filter(function (p) { return HERO_PATH.test(p); });
      SET.removed = [];
      if (gone.length) removeFiles(gone);
      SET.embed = o.embed;

      // 3. site_settings row 1 (only these columns).
      var row = {
        lead_whatsapp: nullIf(o.wa[0]), lead_phone: nullIf(o.phones[0]), email: nullIf(o.email),
        instagram_url: nullIf(o.instagram), facebook_url: nullIf(o.facebook), tiktok_url: nullIf(o.tiktok), services: o.services
      };
      return q(sb.from('site_settings').update(row).eq('id', 1).select('id')).then(function (rows) {
        if (rows && rows.length) return;
        if (SET.hasRow) throw { code: '42501' };
        row.id = 1;
        return q(sb.from('site_settings').insert(row).select('id')).then(function () { SET.hasRow = true; });
      });
    }).then(function () {
      // 4. The showroom (first row of branches).
      var br = {
        address_en: nullIf(o.address_en), address_ar: nullIf(o.address_ar), hours_en: nullIf(o.hours_en), hours_ar: nullIf(o.hours_ar),
        map_url: nullIf(o.pin), phone: nullIf(o.phones[0]), whatsapp: nullIf(o.wa[0])
      };
      if (SET.branch && SET.branch.id) {
        return q(sb.from('branches').update(br).eq('id', SET.branch.id).select('*')).then(function (rows) {
          if (!rows || !rows.length) throw { code: '42501' };
          SET.branch = rows[0];
        });
      }
      br.name_en = 'Showroom'; br.name_ar = 'المعرض'; br.sort_order = 1;
      return q(sb.from('branches').insert(br).select('*').single()).then(function (r) { SET.branch = r; });
    }).then(function () {
      setSaving = false;
      S.dirty = false;
      ['wa', 'phones'].forEach(function (k) { SET[k] = o[k].slice(); });
      ['email', 'instagram', 'facebook', 'tiktok', 'pin', 'address_en', 'address_ar', 'hours_en', 'hours_ar'].forEach(function (k) { SET[k] = o[k]; });
      SET.services = o.services.map(function (x) { x.k = 's' + rand(); return x; });
      SET.hero.forEach(function (h) { if (h.preview) { URL.revokeObjectURL(h.preview); h.preview = null; } });
      SET.note = '';
      var y = window.scrollY;
      renderSettings();
      window.scrollTo(0, y);
      toast('Saved. The website shows the changes within about a minute.');
    }).catch(function (e) {
      setSaving = false;
      done();
      if (fs) fs.disabled = false;
      var msg = friendly(e, 'Not saved.');
      if (stage === 'photos' || stage === 'file') {
        // Nothing points to the new files yet: remove them, so a second try starts clean.
        if (fresh.length) removeFiles(fresh);
        SET.hero.forEach(function (h) { delete h.newDesktop; delete h.newMobile; });
        msg += ' Nothing was changed on the website. Press “Save all settings” again.';
      } else {
        redraw('hero');
        msg += ' The showroom photos and the number lists were saved; the other details were not. Press “Save all settings” again.';
      }
      top.innerHTML = esc(msg) + detailsHtml(e);
      top.hidden = false;
      top.scrollIntoView({ block: 'center' });
    });
  }

  /* =========================================================================
     One click handler for the whole page
     ========================================================================= */

  app.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    var act = b.dataset.act, id = b.dataset.id;
    switch (act) {
      case 'reload': route(); break;
      case 'status': {
        var c = findCar(id);
        if (c && c.status !== b.dataset.val) quickUpdate(id, { status: b.dataset.val }, b, 'Status: ' + statusLabel(b.dataset.val) + '.');
        break;
      }
      case 'new': {
        var c2 = findCar(id);
        if (c2) quickUpdate(id, { is_new: !c2.is_new }, b, c2.is_new ? 'Removed from “Just arrived”.' : 'Added to “Just arrived”.');
        break;
      }
      case 'del-car': deleteCar(id, b); break;
      case 'fix-field': openField(b.dataset.field); break;
      case 'add-common': {
        var cc = COMMON_COLORS[Number(b.dataset.i)];
        if (cc) addColor(cc[0], cc[1], cc[2], b);
        break;
      }
      case 'add-other': addOtherColor(b); break;
      case 'del-color': deleteColor(id, b); break;
      case 'del-unused': deleteUnusedColors(b); break;
      case 'cover': setCover(id); break;
      case 'left': movePhoto(id, -1); break;
      case 'right': movePhoto(id, 1); break;
      case 'del-photo': deletePhoto(id, b); break;
      case 'sel-all': selectAll(true); break;
      case 'sel-clear': selectAll(false); break;
      case 'del-selected': deleteSelected(b); break;
      case 'color-sold': toggleColorSold(b); break;
      case 'job-retry': retryJob(b.dataset.job); break;
      case 'job-dismiss': removeJob(b.dataset.job); break;
      case 'del-drawing': deleteDrawing(b.dataset.which, b); break;
      case 'draw-retry': retryDrawing(b.dataset.which); break;
      case 'clip-paste': pasteFromClipboard(b.dataset.target); break;
      case 'del-video': deleteVideo(id, b); break;
      case 'add-video': addVideo(); break;
      case 'vfile-cancel': cancelVideoUpload(); break;
      case 'vfile-retry': retryVideoUpload(); break;
      case 'featured-row': {
        var c3 = findCar(id);
        if (c3) quickUpdate(id, { is_featured: !c3.is_featured }, b, c3.is_featured ? 'Removed from the home page slider.' : 'Featured: it shows in the home page slider.');
        break;
      }
      case 'sold-row': {
        var c4 = findCar(id);
        if (c4) {
          var sold = c4.status === 'sold';
          quickUpdate(id, { status: sold ? 'in_stock' : 'sold' }, b, sold ? 'In stock again.' : 'Marked as sold.');
        }
        break;
      }
      case 'ord-up': moveInOrder(id, -1, b); break;
      case 'ord-down': moveInOrder(id, 1, b); break;
      case 'save-order': saveHomeOrder(b); break;
      case 'dup-edit': S.dirty = false; go('#/car/' + id); break;
      case 'dup-add': S.dupOk = true; byId('car-dup').hidden = true; saveCar(S.dupMode || 'draft', app.querySelector('[data-act="save-car"][data-mode="' + (S.dupMode || 'draft') + '"]')); break;
      case 'save-car': saveCar(b.dataset.mode, b); break;
      case 'unpublish': unpublish(b); break;
      case 'pick-brand': pickBrand(b.dataset.brand); break;
      case 'goto': gotoTarget(b.dataset.target); break;
      case 'form-switch':
        b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
        S.dirty = true;
        break;
    }
  });

  // A brand logo that cannot load shows the brand's first letters instead.
  app.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-tile-logo')) return;
    var tile = img.closest('.ad-brandtile');
    var b = document.createElement('b');
    b.textContent = initials(tile ? tile.dataset.brand : '');
    img.replaceWith(b);
  }, true);

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.upload) { addFiles(t.dataset.upload, t.files); t.value = ''; }
    else if (t.hasAttribute('data-vfile')) { var vf = t.files && t.files[0]; t.value = ''; if (vf) chooseVideoFile(vf); }
    else if (t.dataset.sel) selectPhoto(t.dataset.sel, t.checked);
    else if (t.dataset.drawing) uploadDrawing(t.dataset.drawing, t);
    else if (t.dataset.cedit) saveColorField(t.dataset.id, t.dataset.cedit, t.value);
    else if (t.dataset.cinside) {
      var pick = t.closest('.ad-field').querySelector('.ad-picker');
      pick.hidden = !t.checked;
      var inp = pick.querySelector('input');
      saveColorField(t.dataset.cinside, 'interior_hex', t.checked ? inp.value : null);
    }
  });

  // Typing in a colour name box: not saved yet (it saves when the box is left).
  app.addEventListener('input', function (e) { if (e.target.dataset && e.target.dataset.cedit) S.colorDirty = true; });

  /* =========================================================================
     Start
     ========================================================================= */

  if (!sb) {
    app.innerHTML = '<section class="ad-card"><h1>Cannot start</h1><p class="ad-error">The page could not load. Check the internet and refresh.</p></section>';
    return;
  }

  sb.auth.onAuthStateChange(function (event) {
    if (event === 'SIGNED_OUT' && S.user) showLogin('You were signed out. Please sign in again.');
  });

  withTimeout(sb.auth.getSession())
    .then(function (r) {
      var s = r && r.data && r.data.session;
      if (s && s.user) return startSignedIn(s.user);
      showLogin();
    })
    .catch(function (err) { showLogin(friendly(err)); });
})();
