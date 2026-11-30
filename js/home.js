// Home: featured car slider, brand strip, New arrivals, stock tiles, Coming soon, showroom box, videos, after-sales, services, branches.
// Any block without data is hidden completely; nothing is filled with placeholder content.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var PREVIEW = 16; // stock tiles on the home page (2 rows of 8 on wide screens)
  var d = { cars: null, covers: {}, videos: null, error: false };

  function showSection(id, on) {
    var el = document.getElementById(id);
    if (el) el.hidden = !on;
  }

  function byId(id) {
    for (var i = 0; i < d.cars.length; i++) if (d.cars[i].id === id) return d.cars[i];
    return null;
  }

  /* ---------- Hero slider: published + featured cars, by sort_order ---------- */

  var SLIDE_MS = 6000;
  var hs = { idx: 0, n: 0, paused: false, hover: false, focus: false, bound: false };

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

  function renderHero() {
    var el = document.getElementById('hero');
    if (d.error) { el.innerHTML = '<div class="container hs-state">' + SL.stateBox('error', t('error_load')) + '</div>'; return; }
    if (d.cars === null) { el.innerHTML = '<div class="container hs-state">' + SL.stateBox('loading', t('loading')) + '</div>'; return; }

    var cars = d.cars.filter(function (c) { return c.is_featured; })
      .sort(function (a, b) { return (a.sort_order == null ? 1e9 : a.sort_order) - (b.sort_order == null ? 1e9 : b.sort_order); });
    // No featured cars: the slider is hidden rather than filled with placeholder content.
    el.hidden = !cars.length;
    if (!cars.length) { el.innerHTML = ''; return; }
    var list = cars;
    hs.n = list.length;
    if (hs.idx >= hs.n) hs.idx = 0;
    el.setAttribute('aria-label', t('slider_label'));
    el.style.setProperty('--hs-dur', SLIDE_MS + 'ms');

    var controls = '';
    if (hs.n > 1) {
      controls = '<div class="container hs-controls">' +
        '<div class="hs-progress">' + list.map(function (c, i) {
          return '<button type="button" class="hs-step' + (i === hs.idx ? ' is-active' : '') + '" data-go="' + i + '"' +
            ' aria-label="' + esc(t('slide_go', { car: SL.carName(c) })) + '"' + (i === hs.idx ? ' aria-current="true"' : '') + '>' +
            '<span class="hs-bar"><i></i></span><span class="hs-step-name">' + esc(SL.carName(c)) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="hs-arrows">' +
          '<button type="button" class="icon-btn hs-arrow hs-prev" data-step="-1" aria-label="' + esc(t('slide_prev')) + '">' + SL.ICONS.chevron + '</button>' +
          '<button type="button" class="icon-btn hs-arrow hs-next" data-step="1" aria-label="' + esc(t('slide_next')) + '">' + SL.ICONS.chevron + '</button>' +
        '</div></div>';
    }
    el.innerHTML = '<div class="hs-track">' + list.map(function (c, i) { return slideHtml(c, i, hs.n); }).join('') + '</div>' + controls;
    el.classList.toggle('is-paused', hs.hover || hs.focus);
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

  function setPaused() {
    document.getElementById('hero').classList.toggle('is-paused', hs.hover || hs.focus);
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
    el.addEventListener('mouseenter', function () { hs.hover = true; setPaused(); });
    el.addEventListener('mouseleave', function () { hs.hover = false; setPaused(); });
    el.addEventListener('focusin', function () { hs.focus = true; setPaused(); });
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

  function renderBrands() {
    var el = document.getElementById('brand-list');
    if (d.cars === null) { el.innerHTML = ''; return; }
    var seen = {}, brands = [];
    d.cars.forEach(function (c) { if (has(c.brand) && !seen[c.brand]) { seen[c.brand] = 1; brands.push(c.brand); } });
    showSection('brands', brands.length > 0);
    el.innerHTML = brands.map(function (b) { return '<a class="brand-chip" href="stock.html?brand=' + encodeURIComponent(b) + '">' + esc(b) + '</a>'; }).join('');
  }

  // Fills a car list and hides its whole section when the list is empty.
  function grid(sectionId, gridId, list, tiles) {
    var el = document.getElementById(gridId);
    if (d.error) { showSection(sectionId, true); el.innerHTML = SL.stateBox('error', t('error_load')); return; }
    if (d.cars === null) { showSection(sectionId, true); el.innerHTML = SL.stateBox('loading', t('loading')); return; }
    showSection(sectionId, list.length > 0);
    el.innerHTML = tiles ? SL.carTiles(list, d.covers)
      : list.map(function (c) { return SL.carCard(c, d.covers[c.id]); }).join('');
  }

  function renderCars() {
    var cars = d.cars || [];
    var status = function (s) { return cars.filter(function (c) { return s.indexOf(c.status) >= 0; }); };
    grid('new', 'new-grid', status(['just_arrived']), false);
    grid('stock-preview', 'stock-grid', cars.filter(function (c) { return c.status !== 'sold'; }).slice(0, PREVIEW), true);
    grid('coming', 'coming-grid', status(['arriving_soon']), false);
    grid('showroom-more', 'showroom-tiles', status(['in_stock', 'just_arrived']), true);
  }

  function renderVideos() {
    var el = document.getElementById('video-row');
    if (d.videos === null) { showSection('videos', false); el.innerHTML = ''; return; }
    var html = SL.videoItems(d.videos, function (v) { var c = byId(v.car_id); return c ? SL.carName(c) : ''; });
    showSection('videos', !!html);
    el.innerHTML = html;
  }

  function renderInfo() {
    document.getElementById('aftersales-box').innerHTML = SL.afterSales();
    var services = SL.data.settings ? SL.serviceCards(SL.data.settings.services) : '';
    var branches = SL.data.branches ? SL.branchCards(SL.data.branches) : '';
    showSection('services', !!services);
    showSection('branches', !!branches);
    document.getElementById('services-grid').innerHTML = services;
    document.getElementById('branches-grid').innerHTML = branches;
  }

  function renderAll() {
    renderHero(); renderBrands(); renderCars(); renderVideos(); renderInfo();
  }

  renderAll();
  SL.onLang(renderAll);

  SL.loadPublishedCars()
    .then(function (cars) {
      d.cars = cars;
      var ids = cars.map(function (c) { return c.id; });
      renderAll();
      return Promise.all([SL.loadCoverPhotos(ids), SL.loadVideos(ids)]);
    })
    .then(function (r) { d.covers = r[0]; d.videos = r[1]; renderAll(); })
    .catch(function (e) { console.error('[SL] home', e); d.error = true; d.videos = []; renderAll(); });

  Promise.all([SL.loadSettings(), SL.loadBranches()]).then(function () { renderInfo(); renderHero(); });
})();
