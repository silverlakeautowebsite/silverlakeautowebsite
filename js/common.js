// Shared helpers for every public page.
(function () {
  'use strict';

  var C = window.SL_CONFIG;
  var I = window.SL_I18N;
  var LANG_KEY = 'sl_lang';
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

  function waLink(number, text) {
    if (!has(number)) return '';
    var digits = String(number).replace(/\D/g, '');
    if (digits.length < 8) return '';
    return 'https://wa.me/' + digits + (text ? '?text=' + encodeURIComponent(text) : '');
  }

  function telLink(phone) {
    if (!has(phone)) return '';
    var s = String(phone).trim();
    var plus = s.charAt(0) === '+' ? '+' : '';
    var digits = s.replace(/\D/g, '');
    if (digits.length < 4) return '';
    return 'tel:' + plus + digits;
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
  }

  function setLang(l) {
    lang = l === 'ar' ? 'ar' : 'en';
    try { localStorage.setItem(LANG_KEY, lang); } catch (e) { /* storage blocked */ }
    applyStatic();
    renderHeader();
    renderFooter();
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

  function carName(car) {
    return [car.brand, car.model].filter(has).join(' ');
  }

  function carFullName(car) {
    return [car.brand, car.model, car.trim_name, car.year].filter(has).join(' ');
  }

  function statusLabel(s) { return has(s) ? t('status_' + s) : ''; }
  function energyLabel(e) { return has(e) ? t('energy_' + e) : ''; }

  function bodyLabel(b) {
    if (!has(b)) return '';
    if (lang === 'ar') {
      var k = String(b).trim().toLowerCase();
      if (I.body_ar[k]) return I.body_ar[k];
    }
    return String(b);
  }

  /* ---------- Data ---------- */

  var settingsPromise = null;
  var settings = null;

  function loadSettings() {
    if (!sb) return Promise.resolve({});
    if (!settingsPromise) {
      settingsPromise = sb.from('site_settings').select('*').eq('id', 1).maybeSingle()
        .then(function (r) {
          if (r.error) throw r.error;
          settings = r.data || {};
          renderHeader();
          renderFooter();
          return settings;
        })
        .catch(function (e) {
          console.error('[SL] settings', e);
          settings = {};
          return settings;
        });
    }
    return settingsPromise;
  }

  // First photo per car (lowest sort_order), keyed by car_id.
  function loadCoverPhotos(carIds) {
    if (!carIds.length) return Promise.resolve({});
    return sb.from('car_photos').select('car_id,storage_path,sort_order')
      .in('car_id', carIds).order('sort_order', { ascending: true })
      .then(function (r) {
        if (r.error) throw r.error;
        var map = {};
        (r.data || []).forEach(function (p) {
          if (!map[p.car_id] && has(p.storage_path)) map[p.car_id] = p.storage_path;
        });
        return map;
      })
      .catch(function (e) {
        console.error('[SL] photos', e);
        return {};
      });
  }

  function loadPublishedCars() {
    return sb.from('cars').select('*').eq('is_published', true)
      .order('sort_order', { ascending: true }).order('created_at', { ascending: false })
      .then(function (r) {
        if (r.error) throw r.error;
        return r.data || [];
      });
  }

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
    arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7L8 5Z"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>'
  };

  /* ---------- Header & footer ---------- */

  function page() {
    return document.body.getAttribute('data-page') || '';
  }

  function renderHeader() {
    var el = document.getElementById('site-header');
    if (!el) return;
    var p = page();
    var links = [
      ['index.html', 'nav_home', 'home'],
      ['stock.html', 'nav_stock', 'stock'],
      ['contact.html', 'nav_contact', 'contact']
    ];
    var nav = links.map(function (l) {
      var active = (l[2] === p || (p === 'car' && l[2] === 'stock'));
      return '<a href="' + l[0] + '"' + (active ? ' class="active" aria-current="page"' : '') + '>' + esc(t(l[1])) + '</a>';
    }).join('');
    var wa = settings ? waLink(settings.lead_whatsapp, t('wa_general_msg')) : '';
    var wasOpen = el.querySelector('.site-nav.open') !== null;

    el.innerHTML =
      '<div class="container header-inner">' +
        '<a class="brand" href="index.html" aria-label="' + esc(t('brand_name')) + '">' +
          '<img src="assets/logo.jpg" alt="" width="44" height="44">' +
          '<span class="brand-text"><strong>SilverLake</strong><span>Auto</span></span>' +
        '</a>' +
        '<nav class="site-nav' + (wasOpen ? ' open' : '') + '" id="site-nav">' + nav + '</nav>' +
        '<div class="header-actions">' +
          (wa ? '<a class="icon-btn wa-btn" href="' + esc(wa) + '" target="_blank" rel="noopener" aria-label="' + esc(t('whatsapp')) + '">' + ICONS.wa + '</a>' : '') +
          '<button type="button" class="lang-btn" id="lang-btn" lang="' + (lang === 'ar' ? 'en' : 'ar') + '">' + ICONS.globe + '<span>' + esc(t('lang_switch')) + '</span></button>' +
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
  }

  function socialLinks(s) {
    if (!s) return '';
    return [
      ['instagram_url', 'instagram', 'Instagram'],
      ['facebook_url', 'facebook', 'Facebook'],
      ['tiktok_url', 'tiktok', 'TikTok']
    ].map(function (x) {
      var u = safeUrl(s[x[0]]);
      return u ? '<a class="social" href="' + esc(u) + '" target="_blank" rel="noopener" aria-label="' + x[2] + '">' + ICONS[x[1]] + '</a>' : '';
    }).join('');
  }

  function renderFooter() {
    var el = document.getElementById('site-footer');
    if (!el) return;
    var s = settings || {};
    var socials = socialLinks(s);
    var wa = waLink(s.lead_whatsapp, t('wa_general_msg'));
    var mail = mailLink(s.email);
    var contact = '';
    if (wa) contact += '<li><a href="' + esc(wa) + '" target="_blank" rel="noopener">' + ICONS.wa + '<span>' + esc(t('whatsapp')) + '</span></a></li>';
    if (mail) contact += '<li><a href="' + esc(mail) + '">' + ICONS.mail + '<span dir="ltr">' + esc(s.email) + '</span></a></li>';

    el.innerHTML =
      '<div class="container footer-grid">' +
        '<div class="footer-brand">' +
          '<a class="brand" href="index.html"><img src="assets/logo.jpg" alt="" width="44" height="44"><span class="brand-text"><strong>SilverLake</strong><span>Auto</span></span></a>' +
          '<p>' + esc(t('footer_tag')) + '</p>' +
          (socials ? '<div class="socials">' + socials + '</div>' : '') +
        '</div>' +
        '<div><h3>' + esc(t('footer_pages')) + '</h3><ul class="footer-links">' +
          '<li><a href="index.html">' + esc(t('nav_home')) + '</a></li>' +
          '<li><a href="stock.html">' + esc(t('nav_stock')) + '</a></li>' +
          '<li><a href="contact.html">' + esc(t('nav_contact')) + '</a></li>' +
        '</ul></div>' +
        (contact ? '<div><h3>' + esc(t('reach_us')) + '</h3><ul class="footer-links">' + contact + '</ul></div>' : '') +
      '</div>' +
      '<div class="container footer-bottom">© ' + new Date().getFullYear() + ' ' + esc(t('brand_name')) + '. ' + esc(t('footer_rights')) + '</div>';
  }

  /* ---------- Car card ---------- */

  function rangeOf(car) {
    if (car.energy_type === 'EV') return has(car.ev_range_km) ? car.ev_range_km : car.total_range_km;
    return has(car.total_range_km) ? car.total_range_km : car.ev_range_km;
  }

  function carCard(car, coverPath, opts) {
    opts = opts || {};
    var href = 'car.html?slug=' + encodeURIComponent(car.slug || '');
    var img = photoUrl(coverPath);
    var name = carName(car);
    var meta = [car.year, bodyLabel(car.body_type)].filter(has).map(esc).join(' · ');
    var specs = [];
    if (has(car.power_hp)) specs.push([num(car.power_hp), t('u_hp')]);
    if (has(car.accel_0_100)) specs.push([num(car.accel_0_100) + ' ' + t('u_s'), t('spec_accel')]);
    var r = rangeOf(car);
    if (has(r)) specs.push([num(r), t('u_km')]);
    var pr = price(car.price);

    var compareBtn = '';
    if (opts.compare) {
      var on = !!opts.compareOn;
      compareBtn = '<button type="button" class="compare-toggle' + (on ? ' on' : '') + '" data-compare="' + esc(car.id) + '" aria-pressed="' + on + '">' +
        '<span class="box">' + ICONS.check + '</span>' + esc(t('compare')) + '</button>';
    }

    return '<article class="car-card">' +
      '<a class="car-media" href="' + href + '" tabindex="-1" aria-hidden="true">' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : '<span class="car-ph">' + ICONS.car + '</span>') +
        (has(car.status) ? '<span class="badge status-' + esc(car.status) + '">' + esc(statusLabel(car.status)) + '</span>' : '') +
      '</a>' +
      '<div class="car-body">' +
        '<div class="car-meta">' +
          (has(car.energy_type) ? '<span class="chip energy-' + esc(car.energy_type) + '">' + ICONS.bolt + esc(energyLabel(car.energy_type)) + '</span>' : '') +
          (meta ? '<span class="muted">' + meta + '</span>' : '') +
        '</div>' +
        '<h3 class="car-title"><a href="' + href + '">' + esc(name) + '</a></h3>' +
        (has(car.trim_name) ? '<p class="car-trim">' + esc(car.trim_name) + '</p>' : '') +
        (specs.length ? '<ul class="car-specs">' + specs.map(function (s) {
          return '<li><strong>' + esc(s[0]) + '</strong><span>' + esc(s[1]) + '</span></li>';
        }).join('') + '</ul>' : '') +
        '<div class="car-foot">' +
          (pr ? '<span class="price">' + esc(pr) + '</span>' : '<span></span>') +
          '<a class="btn btn-ghost btn-sm" href="' + href + '">' + esc(t('details')) + ICONS.arrow + '</a>' +
        '</div>' +
        compareBtn +
      '</div>' +
    '</article>';
  }

  function stateBox(kind, text) {
    return '<div class="state state-' + kind + '">' + (kind === 'loading' ? '<span class="spinner" aria-hidden="true"></span>' : '') + '<p>' + esc(text) + '</p></div>';
  }

  /* ---------- Init ---------- */

  applyStatic();
  document.addEventListener('DOMContentLoaded', function () {
    renderHeader();
    renderFooter();
    if (sb) loadSettings();
  });

  window.SL = {
    sb: sb, esc: esc, safeUrl: safeUrl, safeHex: safeHex, has: has, waLink: waLink, telLink: telLink,
    mailLink: mailLink, photoUrl: photoUrl, t: t, pick: pick, lang: function () { return lang; },
    setLang: setLang, onLang: onLang, num: num, withUnit: withUnit, price: price, carName: carName,
    carFullName: carFullName, statusLabel: statusLabel, energyLabel: energyLabel, bodyLabel: bodyLabel,
    loadSettings: loadSettings, loadCoverPhotos: loadCoverPhotos, loadPublishedCars: loadPublishedCars,
    carCard: carCard, stateBox: stateBox, socialLinks: socialLinks, rangeOf: rangeOf, ICONS: ICONS
  };
})();
