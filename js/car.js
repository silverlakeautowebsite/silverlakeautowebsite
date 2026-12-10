// Car showroom page: car.html?slug=...&color=<car_colors.id>
(function () {
  'use strict';

  // Gallery timing in milliseconds.
  var AUTO_MS = 2000;    // time between automatic photo changes
  var RESUME_MS = 2000;  // pause after a thumbnail press, swipe, arrow or closing the full-screen view
  var SLIDE_MS = 200;    // length of the slide animation
  var SWIPE_PX = 50;     // drag distance that counts as a swipe

  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var root = document.getElementById('car-root');
  var params = new URLSearchParams(location.search);
  var slug = (params.get('slug') || '').trim();
  var wantedColor = (params.get('color') || '').trim();

  // pos is the slide position in the track; the track repeats the first photo at the end for a seamless loop.
  var state = { status: 'loading', car: null, colors: [], photos: [], videos: [], colorId: null, pos: 0, sharePages: null };
  var gal = { touch: false, drag: false, x0: 0, y0: 0, dx: 0, id: null, timer: null, justDragged: false };
  var reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /* ---------- Helpers ---------- */

  function currentColor() {
    for (var i = 0; i < state.colors.length; i++) if (state.colors[i].id === state.colorId) return state.colors[i];
    return null;
  }

  // The selected colour's photos first, then photos without a colour (e.g. interiors).
  function photosForColor() {
    var all = state.photos;
    if (!state.colors.length || state.colorId === null) return all;
    var mine = all.filter(function (p) { return p.color_id === state.colorId; });
    var general = all.filter(function (p) { return !p.color_id; });
    var list = mine.concat(general);
    return list.length ? list : all;
  }

  function waMessage() {
    var c = currentColor();
    var name = c ? SL.pick(c, 'name') : '';
    var car = SL.carFullName(state.car);
    if (SL.isSold(state.car)) return t('wa_similar_msg', { car: car });
    return name ? t('wa_car_colour_msg', { car: car, colour: name }) : t('wa_car_msg', { car: car });
  }

  function isRtl() { return document.documentElement.dir === 'rtl'; }

  /* ---------- Gallery ---------- */

  function galleryHtml() {
    var list = photosForColor();
    if (!list.length) return '';
    var n = list.length;
    var many = n > 1;
    if (state.pos > n) state.pos = 0;
    var idx = state.pos % n;
    var slides = many ? list.concat([list[0]]) : list;
    var name = SL.carName(state.car);
    return '<div class="gallery" id="gallery">' +
      '<div class="gallery-main' + (many ? ' is-many' : '') + '" id="gal-main" aria-roledescription="carousel" aria-label="' + esc(name) + '">' +
        '<div class="gal-track" id="gal-track">' + slides.map(function (p, i) {
          var clone = many && i === n;
          return '<div class="gal-slide"' + (clone ? ' aria-hidden="true"' : '') + '>' +
            '<img src="' + esc(SL.photoUrl(p.storage_path)) + '" alt="' + (clone ? '' : esc(name)) + '" draggable="false"' +
              (i === 0 ? '' : ' loading="lazy"') + ' decoding="async"></div>';
        }).join('') + '</div>' +
        '<button type="button" class="gal-expand" id="gal-expand" aria-label="' + esc(t('photo_open')) + '">' + SL.ICONS.expand + '</button>' +
        (many
          ? '<button type="button" class="gal-nav prev" data-step="-1" aria-label="' + esc(t('photo_prev')) + '">' + SL.ICONS.chevron + '</button>' +
            '<button type="button" class="gal-nav next" data-step="1" aria-label="' + esc(t('photo_next')) + '">' + SL.ICONS.chevron + '</button>' +
            '<span class="gal-count" id="gal-count">' + (idx + 1) + ' / ' + n + '</span>'
          : '') +
      '</div>' +
      (many ? '<div class="gallery-thumbs">' + list.map(function (p, i) {
        var on = i === idx;
        return '<button type="button" class="thumb' + (on ? ' active' : '') + '" data-idx="' + i + '" aria-label="' + esc(t('photo_n', { n: i + 1 })) + '"' + (on ? ' aria-current="true"' : '') + '>' +
          '<img src="' + esc(SL.photoUrl(p.storage_path)) + '" alt="" loading="lazy" draggable="false"></button>';
      }).join('') + '</div>' : '') +
    '</div>';
  }

  // Moves the track to state.pos, optionally animated, plus a live drag offset in pixels.
  function place(animate, px) {
    var tr = document.getElementById('gal-track');
    if (!tr) return;
    tr.style.transition = animate ? 'transform ' + SLIDE_MS + 'ms ease' : 'none';
    var off = (isRtl() ? 1 : -1) * state.pos * 100;
    tr.style.transform = 'translate3d(calc(' + off + '% + ' + (px || 0) + 'px), 0, 0)';
  }

  function syncGalleryUi() {
    var n = photosForColor().length;
    if (n < 2) return;
    var idx = state.pos % n;
    var count = document.getElementById('gal-count');
    if (count) count.textContent = (idx + 1) + ' / ' + n;
    root.querySelectorAll('.gallery-thumbs .thumb').forEach(function (b, i) {
      var on = i === idx;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }

  var settleTimer = null;
  // After sliding onto the copy of the first photo, jump back to the real first photo without animation.
  function settle() {
    var n = photosForColor().length;
    if (n > 1 && state.pos >= n) { state.pos = 0; place(false); }
  }

  function step(dir) {
    var n = photosForColor().length;
    if (n < 2 || !document.getElementById('gal-track')) return;
    clearTimeout(settleTimer);
    settle();
    if (dir < 0 && state.pos === 0) {
      state.pos = n;
      place(false);
      void document.getElementById('gal-track').offsetWidth;
    }
    state.pos += dir;
    place(true);
    syncGalleryUi();
    settleTimer = setTimeout(settle, SLIDE_MS + 30);
  }

  function goToPhoto(i, animate) {
    clearTimeout(settleTimer);
    state.pos = i;
    place(animate !== false);
    syncGalleryUi();
  }

  // Auto advance runs on a timer chain: every AUTO_MS, or RESUME_MS after something the visitor did.
  // It never runs while the full-screen view is open, while a finger is down, on a hidden tab or with reduced motion.
  function canAuto() {
    return state.status === 'ready' && photosForColor().length > 1 && !lb.open && !gal.touch &&
      !document.hidden && !reduceMotion.matches;
  }

  function scheduleAuto(delay) {
    clearTimeout(gal.timer);
    gal.timer = setTimeout(function () {
      gal.timer = null;
      if (lb.open) return; // closing the full-screen view schedules the next step
      if (canAuto()) step(1);
      scheduleAuto(AUTO_MS);
    }, delay);
  }

  function startAuto() { scheduleAuto(AUTO_MS); }
  function pauseAuto() { scheduleAuto(RESUME_MS); }

  function userStep(dir) { step(dir); pauseAuto(); }

  function renderGallery() {
    var box = document.getElementById('gallery-box');
    if (!box) return;
    var html = galleryHtml();
    box.innerHTML = html;
    box.hidden = !html;
    var showroom = root.querySelector('.showroom');
    if (showroom) showroom.classList.toggle('no-gallery', !html);
    place(false);
  }

  /* ---------- Full-screen photo view ---------- */

  var lb = { open: false, idx: 0, el: null, touch: false, drag: false, x0: 0, y0: 0, dx: 0, id: null, justDragged: false };

  function lbList() { return photosForColor(); }

  function lbPlace(animate, px) {
    var tr = document.getElementById('lb-track');
    if (!tr) return;
    tr.style.transition = animate ? 'transform ' + SLIDE_MS + 'ms ease' : 'none';
    tr.style.transform = 'translate3d(calc(' + ((isRtl() ? 1 : -1) * lb.idx * 100) + '% + ' + (px || 0) + 'px), 0, 0)';
    var n = lbList().length;
    var count = document.getElementById('lb-count');
    if (count) count.textContent = (lb.idx + 1) + ' / ' + n;
  }

  function lbGo(i) {
    var n = lbList().length;
    if (n < 2) { lbPlace(true); return; }
    var wrapped = i < 0 || i >= n;
    lb.idx = (i + n) % n;
    lbPlace(!wrapped);
  }

  function ensureLightbox() {
    if (lb.el) return lb.el;
    var d = document.createElement('dialog');
    d.className = 'lightbox';
    d.id = 'lightbox';
    document.body.appendChild(d);
    d.addEventListener('close', function () {
      lb.open = false;
      document.documentElement.classList.remove('no-scroll');
      // The page gallery continues from the photo seen last, after the usual pause.
      if (photosForColor().length > 1) goToPhoto(lb.idx, false);
      pauseAuto();
    });
    d.addEventListener('click', function (e) {
      if (lb.justDragged) { lb.justDragged = false; return; }
      if (e.target.closest('.lb-close')) { d.close(); return; }
      var s = e.target.closest('[data-lb-step]');
      if (s) lbGo(lb.idx + Number(s.getAttribute('data-lb-step')));
    });
    d.addEventListener('pointerdown', function (e) {
      if (!e.target.closest('.lb-stage') || e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      lb.touch = true; lb.drag = false; lb.dx = 0; lb.x0 = e.clientX; lb.y0 = e.clientY; lb.id = e.pointerId;
      try { e.target.closest('.lb-stage').setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
    });
    d.addEventListener('pointermove', function (e) {
      if (!lb.touch || e.pointerId !== lb.id || lbList().length < 2) return;
      lb.dx = e.clientX - lb.x0;
      if (!lb.drag && Math.abs(lb.dx) > 6 && Math.abs(lb.dx) > Math.abs(e.clientY - lb.y0)) lb.drag = true;
      if (lb.drag) { lbPlace(false, lb.dx); e.preventDefault(); }
    });
    function end(e) {
      if (!lb.touch || e.pointerId !== lb.id) return;
      var dragged = lb.drag, dx = lb.dx;
      lb.touch = false; lb.drag = false; lb.dx = 0;
      if (!dragged) return;
      lb.justDragged = e.type === 'pointerup';
      setTimeout(function () { lb.justDragged = false; }, 0);
      if (Math.abs(dx) >= SWIPE_PX) lbGo(lb.idx + ((dx < 0) !== isRtl() ? 1 : -1));
      else lbPlace(true);
    }
    d.addEventListener('pointerup', end);
    d.addEventListener('pointercancel', end);
    lb.el = d;
    return d;
  }

  function openLightbox() {
    var list = lbList();
    if (!list.length) return;
    var d = ensureLightbox();
    clearTimeout(gal.timer);
    clearTimeout(settleTimer);
    settle();
    var n = list.length;
    lb.idx = state.pos % n;
    var name = SL.carName(state.car);
    d.setAttribute('aria-label', t('photo_viewer') + ': ' + name);
    d.innerHTML = '<div class="lb-stage"><div class="lb-track" id="lb-track">' + list.map(function (p, i) {
        return '<div class="lb-slide"><img src="' + esc(SL.photoUrl(p.storage_path)) + '" alt="' + esc(name + ' – ' + t('photo_n', { n: i + 1 })) + '" draggable="false"' +
          (Math.abs(i - lb.idx) > 1 ? ' loading="lazy"' : '') + '></div>';
      }).join('') + '</div></div>' +
      '<button type="button" class="icon-btn lb-close" aria-label="' + esc(t('close')) + '">' + SL.ICONS.close + '</button>' +
      (n > 1 ? '<button type="button" class="gal-nav lb-nav prev" data-lb-step="-1" aria-label="' + esc(t('photo_prev')) + '">' + SL.ICONS.chevron + '</button>' +
        '<button type="button" class="gal-nav lb-nav next" data-lb-step="1" aria-label="' + esc(t('photo_next')) + '">' + SL.ICONS.chevron + '</button>' +
        '<span class="gal-count lb-count" id="lb-count"></span>' : '');
    lb.open = true;
    document.documentElement.classList.add('no-scroll');
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    lbPlace(false);
    var close = d.querySelector('.lb-close');
    if (close) close.focus();
  }

  /* ---------- Colours ---------- */

  function swatchesHtml() {
    if (!state.colors.length) return '';
    var cur = currentColor();
    var btns = state.colors.map(function (c) {
      var ext = SL.safeHex(c.exterior_hex), int = SL.safeHex(c.interior_hex);
      var label = SL.pick(c, 'name');
      var sold = c.is_sold === true;
      var on = c.id === state.colorId;
      var aria = label + (sold ? ' – ' + t('colour_sold') : '');
      return '<button type="button" class="swatch' + (on ? ' active' : '') + (sold ? ' is-sold' : '') + '" data-color="' + esc(c.id) + '" aria-pressed="' + on + '"' +
        (label ? ' title="' + esc(aria) + '"' : '') + '>' +
        '<span class="sw-ext"' + (ext ? ' style="background:' + ext + '"' : '') + '>' + (int ? '<span class="sw-int" style="background:' + int + '"></span>' : '') + '</span>' +
        (sold ? '<span class="sw-sold" aria-hidden="true"></span>' : '') +
        '<span class="sr-only">' + esc(aria) + '</span></button>';
    }).join('');
    var curSold = cur && cur.is_sold === true;
    return '<div class="colours"><div class="colours-head"><span class="h-xs">' + esc(t('colour')) + '</span>' +
      '<span class="colour-name" aria-live="polite">' + esc(cur ? SL.pick(cur, 'name') : '') +
        (curSold ? ' <span class="sold-badge">' + esc(t('colour_sold')) + '</span>' : '') + '</span></div>' +
      '<div class="swatches">' + btns + '</div></div>';
  }

  /* ---------- Reviews (videos), right under the WhatsApp and Call buttons ---------- */

  function initial(name) {
    var ch = Array.from(String(name).trim())[0] || '';
    return ch.toLocaleUpperCase();
  }

  function reviewsHtml() {
    var list = state.videos;
    if (!list.length) return '';
    return '<section class="reviews" aria-labelledby="reviews-title"><h2 class="h-xs reviews-title" id="reviews-title">' + esc(t('reviews_title')) + '</h2>' +
      '<ul class="review-list">' + list.map(function (v, i) {
        var thumb = SL.videoThumb(v);
        var title = has(v.title) ? v.title : SL.carName(state.car);
        return '<li class="review-box">' +
          '<button type="button" class="review-thumb" data-video="' + i + '" aria-label="' + esc(t('play_review', { title: title })) + '">' +
            (thumb ? '<img src="' + esc(thumb) + '" alt="" loading="lazy" decoding="async">' : '') +
            '<span class="review-play">' + SL.ICONS.play + '</span></button>' +
          '<div class="review-info">' +
            '<span class="review-tag">' + esc(t('review')) + '</span>' +
            '<p class="review-title">' + esc(title) + '</p>' +
            (has(v.creator) ? '<p class="review-creator"><span class="review-initial" aria-hidden="true">' + esc(initial(v.creator)) + '</span><span>' + esc(v.creator) + '</span></p>' : '') +
            '<button type="button" class="btn btn-silver btn-sm review-watch" data-video="' + i + '">' + SL.ICONS.play + '<span>' + esc(t('watch_review')) + '</span></button>' +
          '</div></li>';
      }).join('') + '</ul></section>';
  }

  /* ---------- Panel ---------- */

  function panelHtml() {
    var c = state.car;
    var c2 = SL.mainContacts();
    var inCompare = SL.compare.has(c.id);
    var sub = [c.trim_name, c.year].filter(has).map(esc).join(' · ');
    var sold = SL.isSold(c);
    var pr = sold ? '' : SL.price(c.price);
    var nums = [
      [SL.withUnit(c.power_hp, 'u_hp'), t('spec_power')],
      [SL.withUnit(c.accel_0_100, 'u_s'), t('spec_accel')],
      [SL.withUnit(c.ev_range_km, 'u_km'), t('spec_ev_range')],
      [SL.withUnit(c.total_range_km, 'u_km'), t('spec_total_range')]
    ].filter(function (n) { return has(n[0]); });
    var actions = SL.actionBtn({ href: SL.waLink(c2.wa, waMessage()), label: t('whatsapp'), icon: 'wa', cls: 'btn-wa', external: true }) +
      SL.actionBtn({ href: SL.telLink(c2.phone), label: t('call'), icon: 'phone', cls: 'btn-silver' });
    return '<div class="panel-top">' +
        (has(c.status) ? '<span class="badge badge-inline status-' + esc(c.status) + '">' + esc(SL.carStatusLabel(c, state.colors)) + '</span>' : '') +
        (has(c.energy_type) ? '<span class="chip energy-' + esc(c.energy_type) + '">' + SL.ICONS.bolt + esc(SL.energyLabel(c.energy_type)) + '</span>' : '') +
      '</div>' +
      (has(c.brand) ? '<p class="car-brand car-brand-lg">' + esc(c.brand) + '</p>' : '') +
      '<h1 class="car-name">' + esc(c.model || SL.carName(c)) + '</h1>' +
      (sub ? '<p class="car-sub">' + sub + '</p>' : '') +
      // Sold: no price, a WhatsApp link asking about similar cars. Otherwise the price, or (no price stored) a link
      // asking for today's price. Both are left out when there is no WhatsApp number.
      (sold ? SL.actionBtn({ href: SL.waLink(c2.wa, t('wa_similar_msg', { car: SL.carFullName(c) })), label: t('ask_similar'), icon: 'wa', cls: 'ask-price ask-similar', external: true })
        : pr ? '<p class="price price-lg">' + esc(pr) + '</p>'
        : SL.actionBtn({ href: SL.waLink(c2.wa, t('wa_price_msg', { car: SL.carFullName(c) })), label: t('ask_price'), icon: 'wa', cls: 'ask-price', external: true })) +
      '<div class="panel-tools">' +
        '<button type="button" class="btn btn-ghost btn-sm" id="share-btn">' + SL.ICONS.share + '<span>' + esc(t('share')) + '</span></button>' +
        '<button type="button" class="btn btn-ghost btn-sm' + (inCompare ? ' on' : '') + '" id="compare-btn" aria-pressed="' + inCompare + '">' + SL.ICONS.columns + '<span>' + esc(t('compare')) + '</span></button>' +
      '</div>' +
      (nums.length ? '<ul class="key-numbers">' + nums.map(function (n) {
        return '<li><strong>' + esc(n[0]) + '</strong><span>' + esc(n[1]) + '</span></li>';
      }).join('') + '</ul>' : '') +
      '<div id="swatch-box">' + swatchesHtml() + '</div>' +
      (actions ? '<div class="panel-actions">' + actions + '</div>' : '') +
      reviewsHtml();
  }

  /* ---------- Panel A: Technical specifications (stats, boxes, dimensions). Anything without a value is left out. ---------- */

  function statsHtml(c) {
    var stats = [
      ['bolt', 'spec_power', c.power_hp, 'u_hp'],
      ['timer', 'spec_accel', c.accel_0_100, 'u_sec'],
      ['battery', 'spec_ev_range', c.ev_range_km, 'u_km'],
      ['route', 'spec_total_range', c.total_range_km, 'u_km'],
      ['torque', 'spec_torque', c.torque_nm, 'u_nm'],
      ['gauge', 'spec_top_speed', c.top_speed_kmh, 'u_kmh']
    ].filter(function (r) { return has(r[2]); });
    if (!stats.length) return '';
    return '<ul class="stat-row" style="--n: ' + stats.length + '">' + stats.map(function (r) {
      return '<li class="stat"><span class="stat-icon">' + SL.ICONS[r[0]] + '</span>' +
        '<span class="stat-label">' + esc(t(r[1])) + '</span>' +
        '<strong class="stat-num">' + esc(SL.num(r[2])) + '</strong>' +
        '<span class="stat-unit">' + esc(t(r[3])) + '</span></li>';
    }).join('') + '</ul>';
  }

  function boxesHtml(c) {
    var boxes = [
      ['plug', 'spec_energy', SL.energyFull(c.energy_type)],
      ['engine', 'spec_battery_engine', [SL.withUnit(c.battery_kwh, 'u_kwh'), c.engine].filter(has).join(' · ')],
      ['gearbox', 'spec_transmission', c.transmission],
      ['wheel', 'spec_drive', c.drive],
      ['spring', 'spec_suspension', c.suspension]
    ].filter(function (r) { return has(r[2]); });
    if (!boxes.length) return '';
    return '<ul class="spec-boxes">' + boxes.map(function (r) {
      return '<li class="spec-box"><span class="spec-box-icon">' + SL.ICONS[r[0]] + '</span>' +
        '<div><span class="spec-box-label">' + esc(t(r[1])) + '</span><strong>' + esc(r[2]) + '</strong></div></li>';
    }).join('') + '</ul>';
  }

  function dimText(key, v, unit) { return t(key) + ' ' + SL.withUnit(v, unit); }

  function hLine(text, cls, style) {
    return '<div class="dim-h' + (cls ? ' ' + cls : '') + '"' + (style ? ' style="' + esc(style) + '"' : '') + '>' +
      '<span class="dim-line" aria-hidden="true"></span><span class="dim-val">' + esc(text) + '</span></div>';
  }

  // The wheelbase line is centred under the car and as long as the wheelbase is relative to the overall length.
  // Without a usable length it falls back to the CSS default inset.
  function wheelbaseStyle(c) {
    var wb = Number(c.wheelbase_mm), len = Number(c.length_mm);
    if (!(wb > 0 && len > 0 && wb < len)) return '';
    return '--wb-inset: ' + ((1 - wb / len) / 2 * 100).toFixed(2) + '%';
  }

  // Front drawing (width, weight) on the left and side drawing (height, length, wheelbase) on the right.
  // Values that no drawing shows are listed as plain text, so nothing is lost.
  function dimensionsHtml(c) {
    var front = SL.photoUrl(c.drawing_front_path);
    var side = SL.photoUrl(c.drawing_side_path);
    var shown = {};
    var figs = '';
    var name = SL.carName(c);

    if (front) {
      figs += '<figure class="dim-fig dim-fig-front"><figcaption>' + esc(t('front_view')) + '</figcaption>' +
        '<div class="dim-stack"><div class="dim-draw"><img src="' + esc(front) + '" alt="' + esc(name + ' – ' + t('front_view')) + '" loading="lazy" decoding="async"></div>' +
        (has(c.width_mm) ? hLine(dimText('spec_width', c.width_mm, 'u_mm')) : '') + '</div>' +
        (has(c.weight_kg) ? '<p class="dim-weight">' + SL.ICONS.weight + '<span>' + esc(dimText('spec_weight', c.weight_kg, 'u_kg')) + '</span></p>' : '') +
      '</figure>';
      shown.width = shown.weight = true;
    }
    if (side) {
      figs += '<figure class="dim-fig dim-fig-side"><figcaption>' + esc(t('side_view')) + '</figcaption>' +
        '<div class="dim-grid">' +
          '<div class="dim-draw"><img src="' + esc(side) + '" alt="' + esc(name + ' – ' + t('side_view')) + '" loading="lazy" decoding="async"></div>' +
          (has(c.height_mm) ? '<div class="dim-v"><span class="dim-line" aria-hidden="true"></span><span class="dim-val">' + esc(dimText('spec_height', c.height_mm, 'u_mm')) + '</span></div>' : '') +
          (has(c.length_mm) ? hLine(dimText('spec_length', c.length_mm, 'u_mm')) : '') +
          (has(c.wheelbase_mm) ? hLine(dimText('spec_wheelbase', c.wheelbase_mm, 'u_mm'), 'dim-wb', wheelbaseStyle(c)) : '') +
        '</div>' +
      '</figure>';
      shown.length = shown.wheelbase = shown.height = true;
    }

    var rest = [['length', 'spec_length', c.length_mm, 'u_mm'], ['width', 'spec_width', c.width_mm, 'u_mm'],
      ['height', 'spec_height', c.height_mm, 'u_mm'], ['wheelbase', 'spec_wheelbase', c.wheelbase_mm, 'u_mm'],
      ['weight', 'spec_weight', c.weight_kg, 'u_kg']]
      .filter(function (r) { return has(r[2]) && !shown[r[0]]; });
    if (!figs && !rest.length) return '';
    return '<div class="specs-dims" id="dimensions"><h3 class="specs-sub">' + esc(t('dimensions')) + '</h3>' +
      (figs ? '<div class="dims' + (front && side ? ' dims-two' : '') + '">' + figs + '</div>' : '') +
      (rest.length ? '<ul class="dim-values">' + rest.map(function (r) {
        return '<li><span>' + esc(t(r[1])) + '</span> <strong>' + esc(SL.withUnit(r[2], r[3])) + '</strong></li>';
      }).join('') + '</ul>' : '') +
    '</div>';
  }

  function specsHtml(c) {
    var body = statsHtml(c) + boxesHtml(c) + dimensionsHtml(c);
    if (!body) return '';
    return '<section class="car-section" id="specs"><div class="spec-panel">' +
      '<h2 class="panel-title">' + esc(t('tech_specs')) + '</h2>' + body + '</div></section>';
  }

  /* ---------- Panel B: Key features, grouped by keywords (the features stay one flat list in the database) ---------- */

  // Checked in this order; the first match wins. A "Category: text" prefix is checked before the text itself.
  var FEATURE_GROUPS = [
    ['feat_safety', 'shield', /airbag|\babs\b|\besc\b|camera|radar|parking|\bpark\b|assist|safety|collision|emergency|blind[- ]?spot|\blane\b|isofix|adas|وساد|وسائد|ايرباج|إيرباج|كاميرا|رادار|ركن|باركن|حساس|مساعد|أمان|امان|تصادم|طوارئ|النقطة العمياء|الحارة/i],
    ['feat_comfort', 'seat', /seat|\ba\/c\b|air[- ]?con|climate|armrest|mirror|steering wheel|massage|heated|ventilated|comfort|كرسي|كراسي|مقعد|مقاعد|تكييف|مسند|مراي|طارة|دركسيون|راحة|مساج|تدفئة|تهوية/i],
    ['feat_tech', 'chip', /screen|display|speaker|audio|sound|bluetooth|carplay|android auto|\busb\b|\bapps?\b|wi-?fi|\bkey\b|keyless|\bnfc\b|navigation|head-up|\bhud\b|voice|wireless|\bota\b|technology|connectivity|infotainment|تكنولوجيا|اتصال|شاشة|سماع|صوت|بلوتوث|كاربلاي|كار بلاي|تطبيق|ابلكيشن|أبلكيشن|واي ?فاي|مفتاح|ملاحة|خرائط|لاسلكي/i],
    ['feat_exterior', 'lamp', /light|lamp|\bled\b|sunroof|panoramic|\broof\b|wiper|\bwheels?\b(?![- ]drive)|\brims?\b|alloy|spoiler|exterior|خارجي|فانوس|فوانيس|كشاف|إضاءة|اضاءة|ليد|فتحة سقف|بانوراما|مساحات|جنط|جنوط/i],
    ['feat_practical', 'box', /trunk|\bboot\b|storage|frunk|cargo|fuel tank|\btank\b|v2l|charg|towing|cup ?holder|practical|عملي|شنطة|تخزين|تانك|خزان|شحن|شاحن|سحب/i],
    ['feat_driving', 'steering', /brake|suspension|tyre|tire|battery|drive mode|driving mode|motor|engine|all-wheel|\bawd\b|\b4wd\b|performance|chassis|hybrid|regenerat|torque|differential|damper|\bdrive\b|driving|قيادة|فرامل|عفشة|تعليق|كاوتش|إطار|اطار|بطارية|أوضاع القيادة|موتور|دفع|أداء|اداء|هايبرد|شاسيه|عزم/i]
  ];

  function featureGroupOf(prefix, text) {
    var tries = prefix ? [prefix, text] : [text];
    for (var k = 0; k < tries.length; k++) {
      for (var i = 0; i < FEATURE_GROUPS.length; i++) if (FEATURE_GROUPS[i][2].test(tries[k])) return i;
    }
    return -1;
  }

  function featureGroups(c) {
    var own = SL.lang() === 'ar' ? c.features_ar : c.features_en;
    var other = SL.lang() === 'ar' ? c.features_en : c.features_ar;
    var list = (Array.isArray(own) ? own : []).filter(has);
    if (!list.length) list = (Array.isArray(other) ? other : []).filter(has);
    var buckets = FEATURE_GROUPS.map(function () { return []; });
    var more = [];
    list.forEach(function (f) {
      var m = String(f).match(/^\s*([^:：]{1,40}?)\s*[:：]\s*(.+)$/);
      var text = m ? m[2].trim() : String(f).trim();
      var g = featureGroupOf(m ? m[1] : '', text);
      (g < 0 ? more : buckets[g]).push(text);
    });
    var out = [];
    // Shown in this order; empty groups are skipped.
    ['feat_driving', 'feat_safety', 'feat_comfort', 'feat_tech', 'feat_exterior', 'feat_practical'].forEach(function (key) {
      for (var i = 0; i < FEATURE_GROUPS.length; i++) {
        if (FEATURE_GROUPS[i][0] === key && buckets[i].length) out.push([key, FEATURE_GROUPS[i][1], buckets[i]]);
      }
    });
    if (more.length) out.push(['feat_more', 'plus', more]);
    return out;
  }

  function featuresHtml(c) {
    var groups = featureGroups(c);
    if (!groups.length) return '';
    return '<section class="car-section" id="features"><div class="spec-panel">' +
      '<h2 class="panel-title">' + esc(t('key_features')) + '</h2>' +
      '<div class="feat-cols">' + groups.map(function (g) {
        return '<div class="feat-group"><h3 class="feat-head"><span class="feat-badge">' + SL.ICONS[g[1]] + '</span><span>' + esc(t(g[0])) + '</span></h3>' +
          '<ul class="feat-list">' + g[2].map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul></div>';
      }).join('') + '</div></div></section>';
  }

  /* ---------- Render ---------- */

  function render() {
    if (state.status === 'loading') { root.innerHTML = SL.stateBox('loading', t('loading')); return; }
    if (state.status === 'error') { root.innerHTML = SL.stateBox('error', t('error_load')); return; }
    if (state.status === 'notfound') {
      document.title = t('not_found_title') + ' | ' + t('brand_name');
      root.innerHTML = '<div class="state state-empty notfound"><h1>' + esc(t('not_found_title')) + '</h1><p>' + esc(t('not_found_text')) + '</p>' +
        '<a class="btn btn-silver" href="stock.html">' + esc(t('back_stock')) + '</a></div>';
      return;
    }
    var c = state.car;
    document.title = SL.carFullName(c) + ' | ' + t('brand_name');
    root.innerHTML =
      '<nav class="crumbs"><a href="stock.html">' + SL.ICONS.chevron + '<span>' + esc(t('back_stock')) + '</span></a></nav>' +
      '<div class="showroom">' +
        '<div class="showroom-gallery" id="gallery-box"></div>' +
        '<aside class="showroom-panel" id="panel-box">' + panelHtml() + '</aside>' +
      '</div>' +
      specsHtml(c) + featuresHtml(c);
    renderGallery();
    SL.setWaMessage(waMessage());
  }

  // A colour change redraws only the gallery and the panel; the page is not reloaded.
  function renderVisual() {
    renderGallery();
    document.getElementById('panel-box').innerHTML = panelHtml();
    SL.setWaMessage(waMessage());
  }

  function selectColor(id) {
    if (id === state.colorId) return;
    state.colorId = id;
    state.pos = 0;
    renderVisual();
    try {
      var p = new URLSearchParams(location.search);
      p.set('color', id);
      history.replaceState(null, '', location.pathname + '?' + p.toString());
    } catch (e) { /* history not available */ }
  }

  /* ---------- Share ---------- */

  // Emojis are written as escapes so the source encoding can never turn them into question marks.
  var EMOJI = { bolt: '⚡', flag: '🏁', battery: '🔋', palette: '🎨', pin: '📍' };

  // The share page (rich WhatsApp preview) when one was generated for this car, otherwise the car page itself.
  function shareLink() {
    var ar = SL.lang() === 'ar';
    var enc = encodeURIComponent(state.car.slug || slug);
    var path = state.sharePages && state.sharePages.indexOf(state.car.slug) >= 0
      ? 'share/' + (ar ? 'ar/' : '') + enc + '.html'
      : 'car.html?slug=' + enc + (ar ? '&lang=ar' : '');
    return new URL(path, location.href).href;
  }

  function shareText() {
    var c = state.car;
    var name = [c.brand, c.model, c.trim_name].filter(has).join(' ');
    var key = c.status === 'in_stock' ? 'share_stock' : c.status === 'arriving_soon' ? 'share_soon' : c.status === 'sold' ? 'share_sold' : 'share_other';
    var perf = [
      has(c.power_hp) ? t('share_hp', { n: SL.num(c.power_hp) }) : '',
      has(c.accel_0_100) ? t('share_accel', { n: SL.num(c.accel_0_100) }) : ''
    ].filter(has).join(' · ');
    var range = [
      has(c.ev_range_km) ? t('share_ev', { n: SL.num(c.ev_range_km) }) : '',
      has(c.total_range_km) ? t('share_total', { n: SL.num(c.total_range_km) }) : ''
    ].filter(has).join(' · ');
    var colours = SL.isSold(c) ? [] : state.colors.filter(function (x) { return x.is_sold !== true; })
      .map(function (x) { return SL.pick(x, 'name'); }).filter(has).join(SL.lang() === 'ar' ? '، ' : ', ');
    var place = SL.showroomInfo().name;
    return [
      t(key, { car: name }) + ' ' + EMOJI.bolt,
      perf ? EMOJI.flag + ' ' + perf : '',
      range ? EMOJI.battery + ' ' + range : '',
      colours ? EMOJI.palette + ' ' + t('share_colors', { list: colours }) : '',
      place ? EMOJI.pin + ' ' + t('share_place', { place: place }) : '',
      shareLink()
    ].filter(has).join('\n');
  }

  function isPhone() {
    var ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    // iPadOS reports itself as a Mac; a touch screen with a coarse pointer gives it away.
    return navigator.maxTouchPoints > 1 && !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  function openWhatsAppShare(text) {
    window.open(SL.waShareLink(text), '_blank', 'noopener');
  }

  function share() {
    var text = shareText();
    if (isPhone() && navigator.share) {
      navigator.share({ text: text }).catch(function (e) {
        if (e && e.name !== 'AbortError') openWhatsAppShare(text);
      });
      return;
    }
    openWhatsAppShare(text);
  }

  function toggleCompare() {
    var r = SL.compare.toggle(state.car.id);
    var n = SL.compare.get().length;
    if (r === 'full') {
      SL.toast(t('compare_max', { max: SL.compare.max }), '<a href="stock.html#compare">' + esc(t('compare')) + '</a>');
    } else if (r === 'added') {
      SL.toast(t('compare_added', { n: n, max: SL.compare.max }), n >= 2 ? '<a href="stock.html#compare">' + esc(t('compare')) + '</a>' : '');
    } else {
      SL.toast(t('compare_removed'));
    }
    var b = document.getElementById('compare-btn');
    if (b) { var on = SL.compare.has(state.car.id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  }

  /* ---------- Events (delegated on the page root, so redraws keep working) ---------- */

  root.addEventListener('click', function (e) {
    if (gal.justDragged) { gal.justDragged = false; e.preventDefault(); return; }
    var sw = e.target.closest('[data-color]');
    if (sw) { selectColor(sw.getAttribute('data-color')); return; }
    var th = e.target.closest('[data-idx]');
    if (th) { goToPhoto(Number(th.getAttribute('data-idx')) || 0); pauseAuto(); return; }
    var st = e.target.closest('[data-step]');
    if (st) { userStep(Number(st.getAttribute('data-step'))); return; }
    if (e.target.closest('#gal-main')) { openLightbox(); return; }
    var vd = e.target.closest('[data-video]');
    if (vd) { var v = state.videos[Number(vd.getAttribute('data-video'))]; if (v) SL.playVideo(v); return; }
    if (e.target.closest('#share-btn')) { share(); return; }
    if (e.target.closest('#compare-btn')) toggleCompare();
  });

  // Finger swipe and mouse drag on the main photo.
  root.addEventListener('pointerdown', function (e) {
    var main = e.target.closest('#gal-main');
    if (!main || e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    gal.touch = true; gal.drag = false; gal.dx = 0; gal.x0 = e.clientX; gal.y0 = e.clientY; gal.id = e.pointerId;
    if (photosForColor().length < 2) return;
    clearTimeout(settleTimer);
    settle();
    try { main.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
  });
  root.addEventListener('pointermove', function (e) {
    if (!gal.touch || e.pointerId !== gal.id || photosForColor().length < 2) return;
    gal.dx = e.clientX - gal.x0;
    if (!gal.drag && Math.abs(gal.dx) > 6 && Math.abs(gal.dx) > Math.abs(e.clientY - gal.y0)) gal.drag = true;
    if (gal.drag) { place(false, gal.dx); e.preventDefault(); }
  });
  function endDrag(e) {
    if (!gal.touch || (e && e.pointerId !== gal.id)) return;
    var dragged = gal.drag, dx = gal.dx;
    gal.touch = false; gal.drag = false; gal.dx = 0;
    if (!dragged) return;
    gal.justDragged = e && e.type === 'pointerup';
    setTimeout(function () { gal.justDragged = false; }, 0);
    if (Math.abs(dx) >= SWIPE_PX) {
      // Dragging toward the reading start brings the next photo: leftwards in English, rightwards in Arabic.
      userStep((dx < 0) !== isRtl() ? 1 : -1);
    } else {
      place(true);
      pauseAuto();
    }
  }
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);

  document.addEventListener('keydown', function (e) {
    if (state.status !== 'ready' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    var forward = (e.key === 'ArrowRight') !== isRtl();
    if (lb.open) { lbGo(lb.idx + (forward ? 1 : -1)); e.preventDefault(); return; }
    if (document.querySelector('dialog[open]')) return;
    userStep(forward ? 1 : -1);
  });

  render();
  SL.onLang(function () {
    render();
    if (lb.open && lb.el) lb.el.close();
  });

  if (!slug) { state.status = 'notfound'; render(); return; }
  if (!SL.sb) { state.status = 'error'; render(); return; }

  // List of cars that have a generated share page (share/manifest.json). Missing file: share the car page.
  var sharePages = fetch('share/manifest.json', { cache: 'no-cache' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { state.sharePages = j && Array.isArray(j.slugs) ? j.slugs : []; })
    .catch(function () { state.sharePages = []; });

  SL.sb.from('cars').select('*').eq('slug', slug).eq('is_published', true).maybeSingle()
    .then(function (r) {
      if (r.error) throw r.error;
      if (!r.data) { state.status = 'notfound'; render(); return null; }
      state.car = r.data;
      var id = r.data.id;
      return Promise.all([
        SL.sb.from('car_colors').select('*').eq('car_id', id).order('sort_order', { ascending: true }),
        SL.sb.from('car_photos').select('*').eq('car_id', id).order('sort_order', { ascending: true }),
        SL.sb.from('car_videos').select('*').eq('car_id', id).order('sort_order', { ascending: true }),
        SL.loadSettings(),
        SL.loadShowroom(),
        sharePages
      ]).then(function (res) {
        state.colors = res[0].error ? [] : (res[0].data || []);
        state.photos = (res[1].error ? [] : (res[1].data || [])).filter(function (p) { return has(p.storage_path); });
        state.videos = (res[2].error ? [] : (res[2].data || [])).filter(function (v) { return SL.safeUrl(v.url); });
        if (state.colors.length) {
          // A colour from the link (e.g. the home slider) wins; otherwise the first colour that has photos.
          var fromLink = state.colors.filter(function (c) { return c.id === wantedColor; })[0];
          var withPhotos = state.colors.filter(function (c) { return state.photos.some(function (p) { return p.color_id === c.id; }); });
          state.colorId = (fromLink || withPhotos[0] || state.colors[0]).id;
        }
        state.status = 'ready';
        render();
        startAuto();
      });
    })
    .catch(function (e) { console.error('[SL] car', e); state.status = 'error'; render(); });
})();
