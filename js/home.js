// Home: featured car slider, brand strip, Just arrived, stock tiles, showroom box, Arriving soon, videos, after-sales, services.
// Any block without data is hidden completely; nothing is filled with placeholder content.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var PREVIEW = 6;  // stock cards on the home page (2 rows of 3 on wide screens)
  var d = { cars: null, covers: {}, videos: null, error: false };

  function showSection(id, on) {
    var el = document.getElementById(id);
    if (el) el.hidden = !on;
  }

  function byId(id) {
    for (var i = 0; i < d.cars.length; i++) if (d.cars[i].id === id) return d.cars[i];
    return null;
  }

  // One car per model in each list (the first in that list): two cars of one model share one page.
  function oneEach(list) {
    var seen = {};
    return list.filter(function (c) { var k = SL.modelKey(c); if (seen[k]) return false; seen[k] = 1; return true; });
  }

  /* ---------- Hero slider: published + featured cars, by sort_order ---------- */

  var SLIDE_MS = 6000;
  var hs = { idx: 0, n: 0, focus: false, bound: false };

  function heroStats(c) {
    var n = [
      [SL.withUnit(c.power_hp, 'u_hp'), t('spec_power')],
      [SL.withUnit(c.accel_0_100, 'u_s'), t('spec_accel')],
      [SL.withUnit(c.total_range_km, 'u_km'), t('spec_total_range')]
    ].filter(function (x) { return has(x[0]); });
    return n.length ? '<ul class="hs-stats">' + n.map(function (x) {
      return '<li><strong>' + esc(x[0]) + '</strong><span>' + esc(x[1]) + '</span></li>';
    }).join('') + '</ul>' : '';
  }

  function slideHtml(c, i, total) {
    var active = i === hs.idx;
    var attrs = ' role="group" aria-roledescription="slide" aria-label="' + esc(t('slide_of', { n: i + 1, total: total })) + '"' +
      (active ? '' : ' aria-hidden="true" inert');
    // Open the car page on the colour of the photo shown in this slide.
    var col = SL.coverColor(c.id);
    var href = 'car.html?slug=' + encodeURIComponent(c.slug || '') + (col ? '&color=' + encodeURIComponent(col) : '');
    var img = SL.photoUrl(d.covers[c.id]);
    var wa = SL.waLink(SL.mainContacts().wa, t('wa_car_msg', { car: SL.carFullName(c) }));
    var line = [c.brand, c.model, c.trim_name].filter(has).map(esc).join(' <span aria-hidden="true">·</span> ');
    var head = SL.pick(c, 'headline'), accent = SL.pick(c, 'headline_accent'), blurb = SL.pick(c, 'blurb');
    if (!has(head) && !has(accent)) head = SL.carName(c);
    var pill = [SL.statusLabel(c.status), c.year].filter(has).map(esc).join(' · ');
    return '<article class="hs-slide' + (active ? ' is-active' : '') + '"' + attrs + '>' +
      (img ? '<img class="hs-bg" src="' + esc(img) + '" alt="' + esc(SL.carName(c)) + '"' +
               (i === 0 ? ' fetchpriority="high"' : ' loading="lazy"') + ' decoding="async">'
           : '<div class="hs-bg hs-ph"></div>') +
      '<div class="hs-shade"></div>' +
      '<div class="container hs-content">' +
        (pill ? '<p class="hs-pill status-' + esc(c.status || '') + '"><span class="hs-dot" aria-hidden="true"></span>' + pill + '</p>' : '') +
        (line ? '<p class="hs-line">' + line + '</p>' : '') +
        '<h2 class="hs-title">' + esc(head) + (has(accent) ? ' <span class="hs-accent">' + esc(accent) + '</span>' : '') + '</h2>' +
        (has(blurb) ? '<p class="hs-blurb">' + esc(blurb) + '</p>' : '') +
        heroStats(c) +
        '<div class="hero-actions">' +
          SL.actionBtn({ href: href, label: t('full_specs'), cls: 'btn-wa' }) +
          SL.actionBtn({ href: wa, label: t('whatsapp'), icon: 'wa', cls: 'btn-silver', external: true }) +
        '</div>' +
      '</div>' +
    '</article>';
  }

  // Showroom slides come first. Their photos are the ones uploaded in the admin (site settings file); with none,
  // or before the file has loaded, it is the stand-in photo shipped with the site, so the hero is never empty.
  var STANDIN_PICTURE =
    '<source media="(max-width: 799px)" srcset="assets/dealership-1800.webp 1x, assets/dealership.webp 2x" width="1800" height="1013">';

  function dealerPicture(photo, first) {
    var prio = first ? ' fetchpriority="high"' : ' loading="lazy"';
    if (photo) {
      var big = SL.photoUrl(photo.desktop), small = SL.photoUrl(photo.mobile);
      var size = photo.w && photo.h ? ' width="' + photo.w + '" height="' + photo.h + '"' : '';
      if (big) {
        return '<picture>' +
          (small && small !== big ? '<source media="(max-width: 799px)" srcset="' + esc(small) + '">' : '') +
          '<img class="hs-dealer-img is-upload" src="' + esc(big) + '" alt="' + esc(t('dealer_alt')) + '"' + size + prio + ' decoding="async">' +
        '</picture>';
      }
    }
    return '<picture>' + STANDIN_PICTURE +
      '<img class="hs-dealer-img" src="assets/dealership.webp" alt="' + esc(t('dealer_alt')) + '" width="2400" height="1350"' + prio + ' decoding="async">' +
    '</picture>';
  }

  function dealerSlideHtml(i, total, photo) {
    var active = i === hs.idx;
    var attrs = ' role="group" aria-roledescription="slide" aria-label="' + esc(t('slide_of', { n: i + 1, total: total })) + '"' +
      (active ? '' : ' aria-hidden="true" inert');
    var c = SL.mainContacts();
    var wa = SL.waLink(c.wa, t('wa_general_msg'));
    var tel = SL.telLink(c.phone);
    var round = function (href, icon, label, external) {
      return href ? '<a class="hs-round" href="' + esc(href) + '" aria-label="' + esc(label) + '" title="' + esc(label) + '"' +
        (external ? ' target="_blank" rel="noopener"' : '') + '>' + SL.ICONS[icon] + '</a>' : '';
    };
    return '<article class="hs-slide hs-dealer' + (active ? ' is-active' : '') + '"' + attrs + '>' +
      dealerPicture(photo, i === 0) +
      '<div class="hs-shade"></div>' +
      '<div class="container hs-content">' +
        '<p class="hs-line">' + esc(t('dealer_label')) + '</p>' +
        '<h2 class="hs-title">' + esc(t('dealer_title')) + ' <span class="hs-accent">' + esc(t('dealer_accent')) + '</span></h2>' +
        '<p class="hs-blurb">' + esc(t('dealer_blurb')) + '</p>' +
        '<div class="hero-actions hs-dealer-actions">' +
          SL.actionBtn({ href: 'stock.html', label: t('browse_stock'), cls: 'btn-wa' }) +
          round(wa, 'wa', t('whatsapp'), true) +
          round(tel, 'phone', t('call'), false) +
        '</div>' +
      '</div>' +
    '</article>';
  }

  // Waits at most HERO_WAIT ms for the settings file before drawing the stand-in, so uploaded photos
  // do not appear only after the stand-in has flashed. A file that arrives later still replaces it.
  var HERO_WAIT = 1500;
  var heroReady = false;
  function heroPhotos() {
    var site = SL.data.site;
    return site && site.hero && site.hero.length ? site.hero : [null];
  }

  function renderHero() {
    var el = document.getElementById('hero');
    if (!heroReady) return;
    // The showroom slide is always first; featured cars follow once loaded (none while loading or on a load error).
    var cars = oneEach((d.cars || []).filter(function (c) { return c.is_featured; })
      .sort(function (a, b) { return (a.sort_order == null ? 1e9 : a.sort_order) - (b.sort_order == null ? 1e9 : b.sort_order); }));
    el.hidden = false;
    var list = heroPhotos().map(function (p) { return { dealer: true, photo: p }; }).concat(cars);
    var stepName = function (c) { return c.dealer ? t('dealer_step') : SL.carName(c); };
    hs.n = list.length;
    if (hs.idx >= hs.n) hs.idx = 0;
    el.setAttribute('aria-label', t('slider_label'));
    el.style.setProperty('--hs-dur', SLIDE_MS + 'ms');

    var controls = '';
    if (hs.n > 1) {
      controls = '<div class="container hs-controls">' +
        '<div class="hs-progress">' + list.map(function (c, i) {
          return '<button type="button" class="hs-step' + (i === hs.idx ? ' is-active' : '') + '" data-go="' + i + '"' +
            ' aria-label="' + esc(t('slide_go', { car: stepName(c) })) + '"' + (i === hs.idx ? ' aria-current="true"' : '') + '>' +
            '<span class="hs-bar"><i></i></span><span class="hs-step-name">' + esc(stepName(c)) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="hs-arrows">' +
          '<button type="button" class="icon-btn hs-arrow hs-prev" data-step="-1" aria-label="' + esc(t('slide_prev')) + '">' + SL.ICONS.chevron + '</button>' +
          '<button type="button" class="icon-btn hs-arrow hs-next" data-step="1" aria-label="' + esc(t('slide_next')) + '">' + SL.ICONS.chevron + '</button>' +
        '</div></div>';
    }
    el.innerHTML = '<div class="hs-track">' + list.map(function (c, i) {
      return c.dealer ? dealerSlideHtml(i, hs.n, c.photo) : slideHtml(c, i, hs.n);
    }).join('') + '</div>' + controls;
    el.classList.toggle('is-paused', hs.focus);
    bindHero(el);
  }

  function goTo(i) {
    var el = document.getElementById('hero');
    if (hs.n < 2) return;
    hs.idx = (i + hs.n) % hs.n;
    el.querySelectorAll('.hs-slide').forEach(function (s, k) {
      var on = k === hs.idx;
      s.classList.toggle('is-active', on);
      if (on) { s.removeAttribute('aria-hidden'); s.removeAttribute('inert'); }
      else { s.setAttribute('aria-hidden', 'true'); s.setAttribute('inert', ''); }
    });
    el.querySelectorAll('.hs-step').forEach(function (b, k) {
      var on = k === hs.idx;
      // Re-adding the class restarts the fill animation from zero.
      b.classList.remove('is-active');
      if (on) { void b.offsetWidth; b.classList.add('is-active'); b.setAttribute('aria-current', 'true'); }
      else b.removeAttribute('aria-current');
    });
  }

  // The slider pauses only while keyboard focus is inside it. The mouse resting over it, or a click or tap
  // on an arrow, indicator or button, does not pause it.
  function setPaused() {
    document.getElementById('hero').classList.toggle('is-paused', hs.focus);
  }

  // Keyboard focus shows :focus-visible; focus left by a mouse click or a tap does not.
  function isKeyboardFocus(target) {
    try { return target.matches(':focus-visible'); } catch (e) { return true; } // very old browsers: pause as before
  }

  // Listeners live on the stable <section>, so re-rendering slides does not duplicate them.
  function bindHero(el) {
    if (hs.bound) return;
    hs.bound = true;
    var rtl = function () { return document.documentElement.dir === 'rtl'; };

    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-go],[data-step]');
      if (!b || !el.contains(b)) return;
      if (b.hasAttribute('data-go')) goTo(+b.getAttribute('data-go'));
      else goTo(hs.idx + (+b.getAttribute('data-step')));
    });
    // The active bar's fill animation drives auto-advance, so pausing the animation pauses the slider.
    // With reduced motion the animation is off, animationend never fires and slides change only on request.
    el.addEventListener('animationend', function (e) {
      if (e.animationName === 'hs-fill' && e.target.closest('.hs-step.is-active')) goTo(hs.idx + 1);
    });
    el.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.classList.contains('is-upload')) return;
      var pic = img.parentNode;
      if (pic && pic.tagName === 'PICTURE') pic.outerHTML = dealerPicture(null, false);
    }, true);
    el.addEventListener('focusin', function (e) { hs.focus = isKeyboardFocus(e.target); setPaused(); });
    el.addEventListener('focusout', function (e) {
      if (!e.relatedTarget || !el.contains(e.relatedTarget)) { hs.focus = false; setPaused(); }
    });
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.target.closest('input,textarea,select')) return;
      var forward = (e.key === 'ArrowRight') !== rtl();
      goTo(hs.idx + (forward ? 1 : -1));
      e.preventDefault();
    });

    var x0 = null, y0 = 0;
    el.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { x0 = null; return; }
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    }, { passive: true });
    el.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
      // Swiping toward the reading start brings the next car: leftwards in English, rightwards in Arabic.
      var forward = (dx < 0) !== rtl();
      goTo(hs.idx + (forward ? 1 : -1));
    }, { passive: true });
  }

  /* ---------- Moving brands strip (not clickable; brand filtering lives on stock.html) ---------- */

  // Brands come from the one brand list kept in the admin (SL.loadBrandList), plus any brand a car uses that is
  // not in it. Without the list file the old way is used: logos from assets/brands/logos.json and car brand names.
  // A brand without a logo, or whose logo fails to load, is shown as its name.
  var BM_SPEED = 45; // px per second
  var bm = { key: '', reps: 0, width: 0, timer: 0 };

  function brandList() {
    return SL.mergeBrands(d.brands || [], oneEach(d.cars || []));
  }

  // Logos are sized to the same area rather than the same height, so a wide wordmark and a tall emblem
  // look equally heavy. Tall emblems are capped so the strip stays thin. Values are at desktop scale (CSS --bm-scale).
  var LOGO_AREA = 1750, LOGO_MAX_H = 42;

  function brandItem(b) {
    var src = b.logo ? SL.photoUrl(b.logo) : '';
    return '<li class="bm-item">' + (src
      ? '<span class="bm-logo"><img src="' + esc(src) + '" alt="" data-brand-logo="' + esc(b.name) + '" loading="eager" decoding="async"></span>'
      : '<span>' + esc(b.name) + '</span>') + '</li>';
  }

  // Where the drawing is inside each logo file (SL.imageContentBox), measured once per file. Many uploaded logos
  // sit in a big empty square (e.g. a wide wordmark in 400x400): sized by the file they look wrong, so they are
  // sized by the drawing and the empty border is cropped away. The pixels are read from a second copy loaded
  // with CORS, so the logo on screen never depends on it; if that read fails or is late, the whole file is used.
  var LOGO_MEASURE_MS = 2500;
  var logoBoxes = {};   // src -> { box, waiting: [callbacks] }

  function measureLogo(src, cb) {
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
    timer = setTimeout(function () { finish(null); }, LOGO_MEASURE_MS);
    try {
      var probe = new Image();
      probe.crossOrigin = 'anonymous';
      probe.onload = function () { var b = null; try { b = SL.imageContentBox(probe); } catch (err) { b = null; } finish(b); };
      probe.onerror = function () { finish(null); };
      probe.src = src;
    } catch (err) { finish(null); }
  }

  // Height from the drawing's own proportions (equal visual area); width follows, so nothing is stretched.
  // With a content box the wrapper shows just the drawing: the image is scaled so that the drawing fills the
  // wrapper, and moved so its empty border falls outside it (overflow hidden). The item centres the wrapper.
  function sizeLogo(img, box) {
    var nw = img.naturalWidth, nh = img.naturalHeight, wrap = img.parentNode;
    if (!(nw > 0 && nh > 0) || !wrap) return;
    var crop = box && (box.w < 0.98 || box.h < 0.98);
    var cw = crop ? box.w * nw : nw, ch = crop ? box.h * nh : nh;
    var r = cw / ch;
    var h = Math.min(LOGO_MAX_H, Math.sqrt(LOGO_AREA / r));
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

  function prepLogo(img) {
    measureLogo(img.currentSrc || img.src, function (box) {
      if (!img.isConnected) return;
      sizeLogo(img, box);
      fitMarquee();
    });
  }

  // Two identical groups move left by exactly one group width, so the loop has no seam.
  // Each group repeats the brand list until it is at least as wide as the screen.
  function buildMarquee(brands, reps) {
    var el = document.getElementById('brand-marquee');
    var one = brands.map(brandItem).join(''), group = '';
    for (var i = 0; i < reps; i++) group += one;
    el.innerHTML =
      '<ul class="sr-only">' + brands.map(function (b) { return '<li>' + esc(b.name) + '</li>'; }).join('') + '</ul>' +
      '<div class="bm-track" dir="ltr" aria-hidden="true"><ul class="bm-group">' + group + '</ul><ul class="bm-group">' + group + '</ul></div>';
    bm.reps = reps;
    el.querySelectorAll('.bm-item img').forEach(function (img) {
      if (img.complete && img.naturalWidth) prepLogo(img);
      else img.addEventListener('load', function () { prepLogo(img); });
    });
  }

  function fitMarquee() {
    var el = document.getElementById('brand-marquee');
    var g = el.querySelector('.bm-group');
    if (!g) return;
    var brands = brandList();
    var oneW = g.getBoundingClientRect().width / bm.reps;
    if (!oneW) return;
    var need = Math.max(1, Math.ceil(el.clientWidth / oneW));
    if (need !== bm.reps) { buildMarquee(brands, need); g = el.querySelector('.bm-group'); }
    var w = g.getBoundingClientRect().width;
    if (Math.abs(w - bm.width) < 0.5) return;
    bm.width = w;
    el.querySelector('.bm-track').style.setProperty('--bm-dur', (w / BM_SPEED).toFixed(2) + 's');
  }

  function renderBrands() {
    // Waits for the list and for the cars (or their load error), so the strip is drawn once, not twice.
    if (d.brands === null || (d.cars === null && !d.error)) return;
    var brands = brandList();
    showSection('brands', brands.length > 0);
    var key = brands.map(function (b) { return b.name + '=' + b.logo; }).join('|');
    if (!brands.length || key === bm.key) return; // unchanged: keep the strip moving without a restart
    bm.key = key; bm.width = 0;
    buildMarquee(brands, 1);
    fitMarquee();
  }

  window.addEventListener('resize', function () {
    clearTimeout(bm.timer);
    bm.timer = setTimeout(fitMarquee, 150);
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitMarquee);

  // A logo that failed is swapped for the brand name (common.js); the strip is then measured again.
  document.getElementById('brand-marquee').addEventListener('error', function () { setTimeout(fitMarquee, 0); }, true);

  d.brands = null;
  SL.loadBrandList().then(function (list) { d.brands = list; renderBrands(); renderCars(); });

  // Fills a car list and hides its whole section when the list is empty.
  function grid(sectionId, gridId, list, tiles) {
    var el = document.getElementById(gridId);
    if (d.error) { showSection(sectionId, true); el.innerHTML = SL.stateBox('error', t('error_load')); return; }
    if (d.cars === null) { showSection(sectionId, true); el.innerHTML = SL.stateBox('loading', t('loading')); return; }
    showSection(sectionId, list.length > 0);
    el.innerHTML = tiles ? SL.carTiles(list, d.covers) : cards(list);
    SL.fitLogos(el);
  }

  // The shared car card (as on the stock page): Compare works here too (the choice is kept for the stock page,
  // where the comparison opens), Review plays the car's first video.
  function carVideos(id) { return (d.videos || []).filter(function (v) { return v.car_id === id && has(v.url); }); }
  function cards(list) {
    var sel = SL.compare.get();
    return list.map(function (c) {
      return SL.carCard(c, d.covers[c.id], { compare: true, compareOn: sel.indexOf(c.id) >= 0, video: carVideos(c.id).length > 0, brands: d.brands || undefined });
    }).join('');
  }

  document.querySelector('main').addEventListener('click', function (e) {
    var rv = e.target.closest('[data-review]');
    if (rv) { var v = carVideos(rv.getAttribute('data-review'))[0]; if (v) SL.playVideo(v, { poster: SL.photoUrl(d.covers[v.car_id]) }); return; }
    var cb = e.target.closest('[data-compare]');
    if (!cb) return;
    // Same messages as the car page's Compare button.
    var r = SL.compare.toggle(cb.getAttribute('data-compare'));
    var n = SL.compare.get().length, link = '<a href="stock.html#compare">' + esc(t('compare')) + '</a>';
    if (r === 'full') { SL.toast(t('compare_max', { max: SL.compare.max }), link); return; }
    renderCars();
    if (r === 'added') SL.toast(t('compare_added', { n: n, max: SL.compare.max }), n >= 2 ? link : '');
    else SL.toast(t('compare_removed'));
  });

  // "Just arrived": the in-stock cars whose card says so (SL.isJustArrived: tagged in the admin, or added in the last
  // 14 days). The whole section stays hidden while loading, on a load error (the Stock section shows that message)
  // and when there is none.
  function renderNew() {
    var list = oneEach((d.cars || []).filter(SL.isJustArrived));
    var on = !d.error && list.length > 0;
    showSection('just-arrived', on);
    var el = document.getElementById('new-grid');
    el.innerHTML = on ? cards(list) : '';
    SL.fitLogos(el);
  }

  function renderCars() {
    var cars = d.cars || [];
    var status = function (s) { return oneEach(cars.filter(function (c) { return s.indexOf(c.status) >= 0; })); };
    renderNew();
    grid('stock-preview', 'stock-grid', oneEach(cars.filter(function (c) { return c.status !== 'sold'; })).slice(0, PREVIEW), false);
    grid('coming', 'coming-grid', status(['arriving_soon']), false);
    grid('showroom-more', 'showroom-tiles', status(['in_stock']), true);
  }

  function renderVideos() {
    var el = document.getElementById('video-row');
    if (d.videos === null) { showSection('videos', false); el.innerHTML = ''; return; }
    var html = SL.videoItems(d.videos, function (v) { var c = byId(v.car_id); return c ? SL.carName(c) : ''; },
      function (v) { return SL.photoUrl(d.covers[v.car_id]); });
    showSection('videos', !!html);
    el.innerHTML = html;
  }

  function renderInfo() {
    document.getElementById('aftersales-box').innerHTML = SL.afterSales();
    var services = SL.data.settings ? SL.serviceCards(SL.data.settings.services) : '';
    showSection('services', !!services);
    document.getElementById('services-grid').innerHTML = services;
  }

  function renderAll() {
    renderHero(); renderBrands(); renderCars(); renderVideos(); renderInfo();
  }

  renderAll();
  SL.onLang(renderAll);

  SL.loadPublishedCars()
    .then(function (cars) {
      // The home page only promotes cars you can buy: sold cars are left out of the slider, Just arrived, the stock
      // tiles, the brand strip and the videos. They stay on stock.html and on their own page.
      d.cars = cars.filter(function (c) { return !SL.isSold(c); });
      var ids = d.cars.map(function (c) { return c.id; });
      renderAll();
      return Promise.all([SL.loadCoverPhotos(ids), SL.loadVideos(ids)]);
    })
    .then(function (r) { d.covers = r[0]; d.videos = r[1]; renderAll(); })
    .catch(function (e) { console.error('[SL] home', e); d.error = true; d.videos = []; renderAll(); });

  Promise.all([SL.loadSettings(), SL.loadShowroom()]).then(function () { renderInfo(); renderHero(); });

  var heroTimer = setTimeout(function () { heroReady = true; hs.photoKey = JSON.stringify(heroPhotos()); renderHero(); }, HERO_WAIT);
  SL.loadSiteFile().then(function () {
    clearTimeout(heroTimer);
    var key = JSON.stringify(heroPhotos());
    if (heroReady && key === hs.photoKey) return;
    hs.photoKey = key;
    heroReady = true;
    renderHero();
  });
})();
