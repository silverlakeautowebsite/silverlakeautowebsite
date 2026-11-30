// Car details page: car.html?slug=...
(function () {
  'use strict';
  var SL = window.SL;
  var root = document.getElementById('car-root');
  var sticky = document.getElementById('sticky-cta');
  var slug = (new URLSearchParams(location.search).get('slug') || '').trim();

  var state = { status: 'loading', car: null, colors: [], photos: [], videos: [], settings: {}, colorId: null, photoIdx: 0 };

  /* ---------- Photos by colour ---------- */

  function photosForColor() {
    var all = state.photos;
    if (!state.colors.length || state.colorId === null) return all;
    var mine = all.filter(function (p) { return p.color_id === state.colorId; });
    if (mine.length) return mine;
    // No photos tagged with this colour: fall back to untagged photos, then everything.
    var generic = all.filter(function (p) { return !p.color_id; });
    return generic.length ? generic : all;
  }

  function galleryHtml() {
    var list = photosForColor();
    var name = SL.carName(state.car);
    if (!list.length) {
      return '<div class="gallery"><div class="gallery-main gallery-empty">' + SL.ICONS.car + '<p>' + SL.esc(SL.t('no_photos')) + '</p></div></div>';
    }
    if (state.photoIdx >= list.length) state.photoIdx = 0;
    var main = SL.photoUrl(list[state.photoIdx].storage_path);
    var nav = list.length > 1
      ? '<button type="button" class="gal-nav prev" data-step="-1" aria-label="' + SL.esc(SL.t('photo_prev')) + '">' + SL.ICONS.chevron + '</button>' +
        '<button type="button" class="gal-nav next" data-step="1" aria-label="' + SL.esc(SL.t('photo_next')) + '">' + SL.ICONS.chevron + '</button>' +
        '<span class="gal-count">' + (state.photoIdx + 1) + ' / ' + list.length + '</span>'
      : '';
    var thumbs = list.length > 1
      ? '<div class="gallery-thumbs">' + list.map(function (p, i) {
          return '<button type="button" class="thumb' + (i === state.photoIdx ? ' active' : '') + '" data-idx="' + i + '" aria-label="' + SL.esc(SL.t('photo_n', { n: i + 1 })) + '"' + (i === state.photoIdx ? ' aria-current="true"' : '') + '>' +
            '<img src="' + SL.esc(SL.photoUrl(p.storage_path)) + '" alt="" loading="lazy"></button>';
        }).join('') + '</div>'
      : '';
    return '<div class="gallery"><div class="gallery-main"><img src="' + SL.esc(main) + '" alt="' + SL.esc(name) + '">' + nav + '</div>' + thumbs + '</div>';
  }

  function colorsHtml() {
    if (!state.colors.length) return '';
    var current = null;
    var btns = state.colors.map(function (c) {
      var ext = SL.safeHex(c.exterior_hex);
      var int = SL.safeHex(c.interior_hex);
      var label = SL.pick(c, 'name');
      var on = c.id === state.colorId;
      if (on) current = c;
      return '<button type="button" class="swatch' + (on ? ' active' : '') + '" data-color="' + SL.esc(c.id) + '" aria-pressed="' + on + '"' + (label ? ' title="' + SL.esc(label) + '"' : '') + '>' +
        '<span class="sw-ext"' + (ext ? ' style="background:' + ext + '"' : '') + '>' +
          (int ? '<span class="sw-int" style="background:' + int + '"></span>' : '') +
        '</span>' +
        '<span class="sr-only">' + SL.esc(label) + '</span>' +
      '</button>';
    }).join('');
    var curName = current ? SL.pick(current, 'name') : '';
    var detail = '';
    if (current) {
      var ext = SL.safeHex(current.exterior_hex), int = SL.safeHex(current.interior_hex);
      if (ext) detail += '<span><i style="background:' + ext + '"></i>' + SL.esc(SL.t('exterior')) + '</span>';
      if (int) detail += '<span><i style="background:' + int + '"></i>' + SL.esc(SL.t('interior')) + '</span>';
    }
    return '<div class="colours"><div class="colours-head"><h2 class="h-sm">' + SL.esc(SL.t('colours')) + '</h2>' +
      (curName ? '<span class="colour-name">' + SL.esc(curName) + '</span>' : '') + '</div>' +
      '<div class="swatches">' + btns + '</div>' +
      (detail ? '<div class="colour-detail">' + detail + '</div>' : '') + '</div>';
  }

  /* ---------- Specs ---------- */

  function specGroups(c) {
    return [
      ['group_performance', [
        ['spec_power', SL.withUnit(c.power_hp, 'u_hp')],
        ['spec_torque', SL.withUnit(c.torque_nm, 'u_nm')],
        ['spec_accel', SL.withUnit(c.accel_0_100, 'u_s')],
        ['spec_top_speed', SL.withUnit(c.top_speed_kmh, 'u_kmh')],
        ['spec_drive', c.drive],
        ['spec_transmission', c.transmission]
      ]],
      ['group_battery', [
        ['spec_battery', SL.withUnit(c.battery_kwh, 'u_kwh')],
        ['spec_ev_range', SL.withUnit(c.ev_range_km, 'u_km')],
        ['spec_total_range', SL.withUnit(c.total_range_km, 'u_km')]
      ]],
      ['group_dimensions', [
        ['spec_length', SL.withUnit(c.length_mm, 'u_mm')],
        ['spec_width', SL.withUnit(c.width_mm, 'u_mm')],
        ['spec_height', SL.withUnit(c.height_mm, 'u_mm')],
        ['spec_wheelbase', SL.withUnit(c.wheelbase_mm, 'u_mm')],
        ['spec_weight', SL.withUnit(c.weight_kg, 'u_kg')]
      ]],
      ['group_general', [
        ['spec_year', c.year],
        ['spec_energy', SL.energyLabel(c.energy_type)],
        ['spec_body', SL.bodyLabel(c.body_type)]
      ]]
    ];
  }

  function specsHtml(c) {
    var groups = specGroups(c).map(function (g) {
      var rows = g[1].filter(function (r) { return SL.has(r[1]); });
      if (!rows.length) return '';
      return '<div class="spec-group"><h3>' + SL.esc(SL.t(g[0])) + '</h3><dl>' + rows.map(function (r) {
        return '<div><dt>' + SL.esc(SL.t(r[0])) + '</dt><dd>' + SL.esc(r[1]) + '</dd></div>';
      }).join('') + '</dl></div>';
    }).join('');
    return groups ? '<section class="car-section"><h2>' + SL.esc(SL.t('specs')) + '</h2><div class="spec-groups">' + groups + '</div></section>' : '';
  }

  function featuresHtml(c) {
    var own = SL.lang() === 'ar' ? c.features_ar : c.features_en;
    var other = SL.lang() === 'ar' ? c.features_en : c.features_ar;
    var list = (Array.isArray(own) && own.filter(SL.has).length) ? own : (Array.isArray(other) ? other : []);
    list = list.filter(SL.has);
    if (!list.length) return '';
    return '<section class="car-section"><h2>' + SL.esc(SL.t('features')) + '</h2><ul class="feature-list">' +
      list.map(function (f) { return '<li>' + SL.ICONS.check + '<span>' + SL.esc(f) + '</span></li>'; }).join('') + '</ul></section>';
  }

  /* ---------- Videos ---------- */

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

  function videosHtml() {
    var items = state.videos.map(function (v) {
      var url = SL.safeUrl(v.url);
      if (!url) return '';
      var title = SL.has(v.title) ? v.title : '';
      var emb = videoEmbed(url);
      var media;
      if (emb && emb.type === 'iframe') {
        media = '<div class="video-frame"><iframe src="' + SL.esc(emb.src) + '" title="' + SL.esc(title || SL.t('videos')) + '" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>';
      } else if (emb && emb.type === 'video') {
        media = '<div class="video-frame"><video src="' + SL.esc(emb.src) + '" controls preload="metadata"></video></div>';
      } else {
        media = '<a class="video-link" href="' + SL.esc(url) + '" target="_blank" rel="noopener">' + SL.ICONS.play + '<span>' + SL.esc(SL.t('watch_video')) + '</span></a>';
      }
      return '<figure class="video-item">' + media + (title ? '<figcaption>' + SL.esc(title) + '</figcaption>' : '') + '</figure>';
    }).join('');
    return items ? '<section class="car-section"><h2>' + SL.esc(SL.t('videos')) + '</h2><div class="video-grid">' + items + '</div></section>' : '';
  }

  /* ---------- Page ---------- */

  function waHref() {
    var msg = SL.t('wa_car_msg', { car: SL.carFullName(state.car) });
    return SL.waLink(state.settings.lead_whatsapp, msg);
  }

  function keyStats(c) {
    var stats = [];
    if (SL.has(c.power_hp)) stats.push([SL.num(c.power_hp), SL.t('u_hp')]);
    if (SL.has(c.accel_0_100)) stats.push([SL.num(c.accel_0_100) + ' ' + SL.t('u_s'), SL.t('spec_accel')]);
    if (SL.has(c.ev_range_km)) stats.push([SL.num(c.ev_range_km) + ' ' + SL.t('u_km'), SL.t('spec_ev_range')]);
    if (SL.has(c.total_range_km) && c.energy_type !== 'EV') stats.push([SL.num(c.total_range_km) + ' ' + SL.t('u_km'), SL.t('spec_total_range')]);
    if (!stats.length) return '';
    return '<ul class="key-stats">' + stats.map(function (s) {
      return '<li><strong>' + SL.esc(s[0]) + '</strong><span>' + SL.esc(s[1]) + '</span></li>';
    }).join('') + '</ul>';
  }

  function render() {
    if (state.status === 'loading') { root.innerHTML = SL.stateBox('loading', SL.t('loading')); sticky.hidden = true; return; }
    if (state.status === 'error') { root.innerHTML = SL.stateBox('error', SL.t('error_load')); sticky.hidden = true; return; }
    if (state.status === 'notfound') {
      document.title = SL.t('not_found_title') + ' | SilverLake Auto';
      root.innerHTML = '<div class="state state-empty notfound"><h1>' + SL.esc(SL.t('not_found_title')) + '</h1><p>' + SL.esc(SL.t('not_found_text')) + '</p>' +
        '<a class="btn btn-primary" href="stock.html">' + SL.esc(SL.t('back_stock')) + '</a></div>';
      sticky.hidden = true;
      return;
    }

    var c = state.car;
    var name = SL.carName(c);
    document.title = SL.carFullName(c) + ' | SilverLake Auto';
    var pr = SL.price(c.price);
    var wa = waHref();
    var meta = [c.year, SL.bodyLabel(c.body_type)].filter(SL.has).map(SL.esc).join(' · ');

    root.innerHTML =
      '<nav class="crumbs"><a href="stock.html">' + SL.ICONS.chevron + '<span>' + SL.esc(SL.t('back_stock')) + '</span></a></nav>' +
      '<div class="car-layout">' +
        '<div class="car-visual" id="car-visual">' + galleryHtml() + colorsHtml() + '</div>' +
        '<aside class="car-summary">' +
          '<div class="car-meta">' +
            (SL.has(c.energy_type) ? '<span class="chip energy-' + SL.esc(c.energy_type) + '">' + SL.ICONS.bolt + SL.esc(SL.energyLabel(c.energy_type)) + '</span>' : '') +
            (SL.has(c.status) ? '<span class="badge badge-inline status-' + SL.esc(c.status) + '">' + SL.esc(SL.statusLabel(c.status)) + '</span>' : '') +
          '</div>' +
          '<h1 class="car-name">' + SL.esc(name) + '</h1>' +
          (SL.has(c.trim_name) ? '<p class="car-trim">' + SL.esc(c.trim_name) + '</p>' : '') +
          (meta ? '<p class="muted">' + meta + '</p>' : '') +
          (pr ? '<p class="price price-lg">' + SL.esc(pr) + '</p>' : '') +
          keyStats(c) +
          (wa ? '<a class="btn btn-wa btn-block" href="' + SL.esc(wa) + '" target="_blank" rel="noopener">' + SL.ICONS.wa + '<span>' + SL.esc(SL.t('wa_car')) + '</span></a>' : '') +
        '</aside>' +
      '</div>' +
      specsHtml(c) + featuresHtml(c) + videosHtml();

    if (wa) {
      sticky.innerHTML = '<div class="sticky-name"><strong>' + SL.esc(name) + '</strong>' + (pr ? '<span>' + SL.esc(pr) + '</span>' : '') + '</div>' +
        '<a class="btn btn-wa btn-sm" href="' + SL.esc(wa) + '" target="_blank" rel="noopener">' + SL.ICONS.wa + '<span>' + SL.esc(SL.t('wa_car_short')) + '</span></a>';
    }
    sticky.hidden = !wa;
    document.body.classList.toggle('has-sticky-cta', !!wa);
  }

  function renderVisual() {
    var v = document.getElementById('car-visual');
    if (v) v.innerHTML = galleryHtml() + colorsHtml();
  }

  root.addEventListener('click', function (e) {
    var sw = e.target.closest('[data-color]');
    if (sw) { state.colorId = sw.getAttribute('data-color'); state.photoIdx = 0; renderVisual(); return; }
    var th = e.target.closest('[data-idx]');
    if (th) { state.photoIdx = Number(th.getAttribute('data-idx')) || 0; renderVisual(); return; }
    var st = e.target.closest('[data-step]');
    if (st) {
      var n = photosForColor().length;
      var dir = Number(st.getAttribute('data-step'));
      state.photoIdx = (state.photoIdx + dir + n) % n;
      renderVisual();
    }
  });

  document.addEventListener('keydown', function (e) {
    if (state.status !== 'ready' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    var n = photosForColor().length;
    if (n < 2) return;
    var forward = (e.key === 'ArrowRight') !== (document.documentElement.dir === 'rtl');
    state.photoIdx = (state.photoIdx + (forward ? 1 : -1) + n) % n;
    renderVisual();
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
        SL.loadSettings()
      ]).then(function (res) {
        state.colors = res[0].error ? [] : (res[0].data || []);
        state.photos = (res[1].error ? [] : (res[1].data || [])).filter(function (p) { return SL.has(p.storage_path); });
        state.videos = res[2].error ? [] : (res[2].data || []);
        state.settings = res[3] || {};
        if (state.colors.length) {
          // Start on the first colour that actually has photos, otherwise the first colour.
          var withPhotos = state.colors.filter(function (c) { return state.photos.some(function (p) { return p.color_id === c.id; }); });
          state.colorId = (withPhotos[0] || state.colors[0]).id;
        }
        state.status = 'ready';
        render();
      });
    })
    .catch(function (e) { console.error('[SL] car', e); state.status = 'error'; render(); });
})();
