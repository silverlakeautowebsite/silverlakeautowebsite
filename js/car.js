// Car showroom page: car.html?slug=...&color=<car_colors.id>
(function () {
  'use strict';

  // Gallery timing in milliseconds.
  var AUTO_MS = 500;   // time between automatic photo changes
  var SLIDE_MS = 200;  // length of the slide animation
  var SWIPE_PX = 50;   // drag distance that counts as a swipe

  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var root = document.getElementById('car-root');
  var params = new URLSearchParams(location.search);
  var slug = (params.get('slug') || '').trim();
  var wantedColor = (params.get('color') || '').trim();

  // pos is the slide position in the track; the track repeats the first photo at the end for a seamless loop.
  var state = { status: 'loading', car: null, colors: [], photos: [], videos: [], colorId: null, pos: 0 };
  var gal = { hover: false, focus: false, touch: false, drag: false, x0: 0, y0: 0, dx: 0, id: null, timer: null };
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

  function goToPhoto(i) {
    clearTimeout(settleTimer);
    state.pos = i;
    place(true);
    syncGalleryUi();
  }

  function autoRunning() {
    return state.status === 'ready' && photosForColor().length > 1 && !gal.hover && !gal.focus && !gal.touch &&
      !document.hidden && !reduceMotion.matches;
  }

  function startAuto() {
    if (gal.timer) return;
    gal.timer = setInterval(function () { if (autoRunning()) step(1); }, AUTO_MS);
  }

  // After a manual change (swipe, drag, arrow, thumbnail, key) the next automatic step waits a full AUTO_MS.
  function restartAuto() {
    if (!gal.timer) return;
    clearInterval(gal.timer);
    gal.timer = null;
    startAuto();
  }

  function userStep(dir) { step(dir); restartAuto(); }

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

  /* ---------- Panel ---------- */

  function panelHtml() {
    var c = state.car;
    var c2 = SL.mainContacts();
    var inCompare = SL.compare.has(c.id);
    var sub = [c.trim_name, c.year].filter(has).map(esc).join(' · ');
    var pr = SL.price(c.price);
    var nums = [
      [SL.withUnit(c.power_hp, 'u_hp'), t('spec_power')],
      [SL.withUnit(c.accel_0_100, 'u_s'), t('spec_accel')],
      [SL.withUnit(c.ev_range_km, 'u_km'), t('spec_ev_range')],
      [SL.withUnit(c.total_range_km, 'u_km'), t('spec_total_range')]
    ].filter(function (n) { return has(n[0]); });
    var actions = SL.actionBtn({ href: SL.waLink(c2.wa, waMessage()), label: t('whatsapp'), icon: 'wa', cls: 'btn-wa', external: true }) +
      SL.actionBtn({ href: SL.telLink(c2.phone), label: t('call'), icon: 'phone', cls: 'btn-silver' });
    return '<div class="panel-top">' +
        (has(c.status) ? '<span class="badge badge-inline status-' + esc(c.status) + '">' + esc(SL.statusLabel(c.status)) + '</span>' : '') +
        (has(c.energy_type) ? '<span class="chip energy-' + esc(c.energy_type) + '">' + SL.ICONS.bolt + esc(SL.energyLabel(c.energy_type)) + '</span>' : '') +
      '</div>' +
      (has(c.brand) ? '<p class="car-brand car-brand-lg">' + esc(c.brand) + '</p>' : '') +
      '<h1 class="car-name">' + esc(c.model || SL.carName(c)) + '</h1>' +
      (sub ? '<p class="car-sub">' + sub + '</p>' : '') +
      (pr ? '<p class="price price-lg">' + esc(pr) + '</p>' : '') +
      '<div class="panel-tools">' +
        '<button type="button" class="btn btn-ghost btn-sm" id="share-btn">' + SL.ICONS.share + '<span>' + esc(t('share')) + '</span></button>' +
        '<button type="button" class="btn btn-ghost btn-sm' + (inCompare ? ' on' : '') + '" id="compare-btn" aria-pressed="' + inCompare + '">' + SL.ICONS.columns + '<span>' + esc(t('compare')) + '</span></button>' +
      '</div>' +
      (nums.length ? '<ul class="key-numbers">' + nums.map(function (n) {
        return '<li><strong>' + esc(n[0]) + '</strong><span>' + esc(n[1]) + '</span></li>';
      }).join('') + '</ul>' : '') +
      '<div id="swatch-box">' + swatchesHtml() + '</div>' +
      (actions ? '<div class="panel-actions">' + actions + '</div>' : '');
  }

  /* ---------- Technical specifications (rows without a value are left out) ---------- */

  function specsHtml(c) {
    var groups = [
      ['group_perf', [
        ['spec_power', SL.withUnit(c.power_hp, 'u_hp')],
        ['spec_accel', SL.withUnit(c.accel_0_100, 'u_s')],
        ['spec_ev_range', SL.withUnit(c.ev_range_km, 'u_km')],
        ['spec_total_range', SL.withUnit(c.total_range_km, 'u_km')],
        ['spec_torque', SL.withUnit(c.torque_nm, 'u_nm')],
        ['spec_top_speed', SL.withUnit(c.top_speed_kmh, 'u_kmh')]
      ]],
      ['group_power', [
        ['spec_energy', SL.energyLabel(c.energy_type)],
        ['spec_battery', SL.withUnit(c.battery_kwh, 'u_kwh')],
        ['spec_transmission', c.transmission],
        ['spec_drive', c.drive]
      ]]
    ].map(function (g) { return [g[0], g[1].filter(function (r) { return has(r[1]); })]; })
     .filter(function (g) { return g[1].length; });
    if (!groups.length) return '';
    return '<section class="car-section" id="specs"><h2>' + esc(t('tech_specs')) + '</h2><div class="spec-groups">' +
      groups.map(function (g) {
        return '<div class="spec-group"><h3>' + esc(t(g[0])) + '</h3><dl>' + g[1].map(function (r) {
          return '<div><dt>' + esc(t(r[0])) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
        }).join('') + '</dl></div>';
      }).join('') + '</div></section>';
  }

  /* ---------- Dimensions (original line drawing) ---------- */

  function dimLabel(key, v) { return has(v) ? t(key) + ' ' + SL.withUnit(v, 'u_mm') : t(key); }

  function dimsSvg(c) {
    var L = esc(dimLabel('spec_length', c.length_mm));
    var W = esc(dimLabel('spec_width', c.width_mm));
    var H = esc(dimLabel('spec_height', c.height_mm));
    var WB = esc(dimLabel('spec_wheelbase', c.wheelbase_mm));
    var tick = function (x1, y1, x2, y2) { return '<line class="dim-tick" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>'; };

    var front = '<svg class="dim-svg dim-front" viewBox="0 0 270 240" role="img" aria-label="' + esc(t('front_view')) + ': ' + W + ', ' + H + '" direction="ltr">' +
      '<line class="ground" x1="20" y1="176" x2="230" y2="176"/>' +
      '<path class="body" d="M40 150 L40 118 C40 108 46 102 56 100 L74 66 C78 58 86 54 96 54 L164 54 C174 54 182 58 186 66 L204 100 C214 102 220 108 220 118 L220 150 Z"/>' +
      '<path class="glass" d="M82 96 L96 64 L164 64 L178 96 Z"/>' +
      '<path class="body" d="M36 98 L28 96 L28 88 L40 90 Z M224 98 L232 96 L232 88 L220 90 Z"/>' +
      '<rect class="light" x="50" y="112" width="34" height="9" rx="4"/><rect class="light" x="176" y="112" width="34" height="9" rx="4"/>' +
      '<rect class="detail" x="100" y="124" width="60" height="12" rx="4"/>' +
      '<rect class="tyre" x="48" y="150" width="28" height="26" rx="5"/><rect class="tyre" x="184" y="150" width="28" height="26" rx="5"/>' +
      '<line class="dim" x1="40" y1="204" x2="220" y2="204"/>' + tick(40, 196, 40, 212) + tick(220, 196, 220, 212) +
      '<text class="dim-text" x="130" y="228" text-anchor="middle">' + W + '</text>' +
      '<line class="dim" x1="244" y1="54" x2="244" y2="176"/>' + tick(236, 54, 252, 54) + tick(236, 176, 252, 176) +
      '<text class="dim-text" x="262" y="115" text-anchor="middle" transform="rotate(-90 262 115)">' + H + '</text>' +
      '</svg>';

    var side = '<svg class="dim-svg dim-side" viewBox="0 0 460 240" role="img" aria-label="' + esc(t('side_view')) + ': ' + L + ', ' + WB + ', ' + H + '" direction="ltr">' +
      '<line class="ground" x1="16" y1="176" x2="424" y2="176"/>' +
      '<path class="body" d="M40 150 L40 128 C40 116 48 110 62 108 L120 100 C142 78 168 62 200 58 L292 56 C322 58 346 78 368 100 L392 106 C404 109 410 118 410 130 L410 150 Z"/>' +
      '<path class="glass" d="M136 100 C154 82 174 70 202 67 L250 66 L250 100 Z M258 66 L290 66 C314 68 332 82 350 100 L258 100 Z"/>' +
      '<line class="detail-line" x1="254" y1="100" x2="254" y2="148"/><line class="detail-line" x1="170" y1="118" x2="186" y2="118"/><line class="detail-line" x1="280" y1="118" x2="296" y2="118"/>' +
      '<rect class="light" x="396" y="114" width="12" height="8" rx="3"/><rect class="light rear" x="40" y="114" width="10" height="8" rx="3"/>' +
      '<circle class="tyre" cx="110" cy="150" r="26"/><circle class="hub" cx="110" cy="150" r="11"/>' +
      '<circle class="tyre" cx="340" cy="150" r="26"/><circle class="hub" cx="340" cy="150" r="11"/>' +
      '<line class="dim" x1="110" y1="194" x2="340" y2="194"/>' + tick(110, 186, 110, 202) + tick(340, 186, 340, 202) +
      '<text class="dim-text" x="225" y="189" text-anchor="middle">' + WB + '</text>' +
      '<line class="dim" x1="40" y1="216" x2="410" y2="216"/>' + tick(40, 208, 40, 224) + tick(410, 208, 410, 224) +
      '<text class="dim-text" x="225" y="236" text-anchor="middle">' + L + '</text>' +
      '<line class="dim" x1="432" y1="56" x2="432" y2="176"/>' + tick(424, 56, 440, 56) + tick(424, 176, 440, 176) +
      '<text class="dim-text" x="450" y="116" text-anchor="middle" transform="rotate(-90 450 116)">' + H + '</text>' +
      '</svg>';

    return { front: front, side: side };
  }

  function dimensionsHtml(c) {
    var list = [['spec_length', c.length_mm], ['spec_width', c.width_mm], ['spec_height', c.height_mm], ['spec_wheelbase', c.wheelbase_mm]]
      .filter(function (r) { return has(r[1]); });
    if (!list.length) return '';
    var s = dimsSvg(c);
    return '<section class="car-section" id="dimensions"><h2>' + esc(t('dimensions')) + '</h2>' +
      '<div class="dims">' +
        '<figure class="dim-view"><figcaption>' + esc(t('front_view')) + '</figcaption>' + s.front + '</figure>' +
        '<figure class="dim-view dim-view-wide"><figcaption>' + esc(t('side_view')) + '</figcaption>' + s.side + '</figure>' +
      '</div>' +
      '<dl class="dim-list">' + list.map(function (r) {
        return '<div><dt>' + esc(t(r[0])) + '</dt><dd>' + esc(SL.withUnit(r[1], 'u_mm')) + '</dd></div>';
      }).join('') + '</dl></section>';
  }

  /* ---------- Key features ---------- */

  function featureGroups(c) {
    var own = SL.lang() === 'ar' ? c.features_ar : c.features_en;
    var other = SL.lang() === 'ar' ? c.features_en : c.features_ar;
    var list = (Array.isArray(own) ? own : []).filter(has);
    if (!list.length) list = (Array.isArray(other) ? other : []).filter(has);
    var order = [], groups = {};
    list.forEach(function (f) {
      var m = String(f).match(/^\s*([^:：]{1,40}?)\s*[:：]\s*(.+)$/);
      var cat = m ? m[1] : t('features_general');
      var text = m ? m[2] : String(f).trim();
      if (!groups[cat]) { groups[cat] = []; order.push(cat); }
      groups[cat].push(text);
    });
    return order.map(function (k) { return [k, groups[k]]; });
  }

  function featuresHtml(c) {
    var groups = featureGroups(c);
    if (!groups.length) return '';
    return '<section class="car-section" id="features"><h2>' + esc(t('key_features')) + '</h2>' +
      '<div class="feature-groups">' + groups.map(function (g) {
        return '<div class="feature-group"><h3>' + esc(g[0]) + '</h3><ul>' + g[1].map(function (f) {
          return '<li>' + SL.ICONS.check + '<span>' + esc(f) + '</span></li>';
        }).join('') + '</ul></div>';
      }).join('') + '</div></section>';
  }

  function videosHtml() {
    var items = SL.videoItems(state.videos);
    return items ? '<section class="car-section" id="car-videos"><h2>' + esc(t('videos_title')) + '</h2>' +
      '<div class="video-row">' + items + '</div></section>' : '';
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
      specsHtml(c) + dimensionsHtml(c) + featuresHtml(c) + videosHtml();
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

  function share() {
    var url = location.href;
    var title = SL.carFullName(state.car);
    if (navigator.share) {
      navigator.share({ title: title, url: url }).catch(function () { /* user cancelled */ });
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { SL.toast(t('share_copied')); }, function () { SL.toast(t('share_failed')); });
      return;
    }
    SL.toast(t('share_failed'));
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
    if (th) { goToPhoto(Number(th.getAttribute('data-idx')) || 0); restartAuto(); return; }
    var st = e.target.closest('[data-step]');
    if (st) { userStep(Number(st.getAttribute('data-step'))); return; }
    if (e.target.closest('#share-btn')) { share(); return; }
    if (e.target.closest('#compare-btn')) toggleCompare();
  });

  // Hover pause (mouse only, so a tap on a phone does not leave the gallery paused).
  root.addEventListener('pointerover', function (e) {
    if (e.pointerType === 'mouse') gal.hover = !!e.target.closest('#gallery');
  });
  root.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') gal.hover = false; });
  root.addEventListener('focusin', function (e) { gal.focus = !!e.target.closest('#gallery'); });
  root.addEventListener('focusout', function (e) { if (!e.relatedTarget || !e.relatedTarget.closest('#gallery')) gal.focus = false; });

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
      restartAuto();
    }
  }
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);

  document.addEventListener('keydown', function (e) {
    if (state.status !== 'ready' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    var forward = (e.key === 'ArrowRight') !== isRtl();
    userStep(forward ? 1 : -1);
  });

  render();
  SL.onLang(render);

  if (!slug) { state.status = 'notfound'; render(); return; }
  if (!SL.sb) { state.status = 'error'; render(); return; }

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
        SL.loadBranches()
      ]).then(function (res) {
        state.colors = res[0].error ? [] : (res[0].data || []);
        state.photos = (res[1].error ? [] : (res[1].data || [])).filter(function (p) { return has(p.storage_path); });
        state.videos = res[2].error ? [] : (res[2].data || []);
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
