// Stock: filter chips (brand, energy type), in-stock cards, an "Arriving soon" group and Compare (up to MAX cars).
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var MAX = SL.compare.max;
  var ENERGY = ['EV', 'PHEV', 'REEV', 'DM-i'];

  var cars = null;
  var covers = {};
  var colours = {};   // car_id -> car_colors rows
  var videos = {};    // car_id -> car_videos rows
  var error = false;
  var brandList = [];  // the one brand list (admin Brands tab); until it loads, the cars' own brand names are used
  var filters = readFiltersFromUrl();

  var el = {
    brand: document.getElementById('f-brand'),
    energy: document.getElementById('f-energy'),
    reset: document.getElementById('f-reset'),
    grid: document.getElementById('stock-grid'),
    stockTitle: document.getElementById('stock-title'),
    groupStock: document.getElementById('group-stock'),
    groupSoon: document.getElementById('group-soon'),
    soonGrid: document.getElementById('soon-grid'),
    count: document.getElementById('results-count'),
    bar: document.getElementById('compare-bar'),
    barThumbs: document.getElementById('compare-thumbs'),
    barCount: document.getElementById('compare-count'),
    dialog: document.getElementById('compare-dialog'),
    dialogBody: document.getElementById('compare-body')
  };
  document.getElementById('compare-close').innerHTML = SL.ICONS.close;

  /* ---------- Filters ---------- */

  function readFiltersFromUrl() {
    var p = new URLSearchParams(location.search);
    return { brand: p.get('brand') || '', energy: p.get('energy') || '' };
  }

  function writeFiltersToUrl() {
    var p = new URLSearchParams();
    Object.keys(filters).forEach(function (k) { if (filters[k]) p.set(k, filters[k]); });
    var q = p.toString();
    try { history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); } catch (e) { /* ignore */ }
  }

  // labelFn gives the chip text; titleFn (optional) a longer tooltip.
  function chips(key, values, labelFn, titleFn) {
    var cur = filters[key];
    var all = '<button type="button" class="fchip' + (!cur ? ' on' : '') + '" data-f="' + key + '" data-v="" aria-pressed="' + !cur + '">' + esc(t('all')) + '</button>';
    return all + values.map(function (v) {
      var on = v === cur;
      var title = titleFn ? titleFn(v) : '';
      return '<button type="button" class="fchip' + (on ? ' on' : '') + '" data-f="' + key + '" data-v="' + esc(v) + '" aria-pressed="' + on + '"' +
        (title ? ' title="' + esc(title) + '" aria-label="' + esc(v + ' – ' + title) + '"' : '') + '>' + esc(labelFn ? labelFn(v) : v) + '</button>';
    }).join('');
  }

  function renderFilters() {
    if (!cars) {
      [el.brand, el.energy].forEach(function (x) { x.innerHTML = ''; });
      return;
    }
    // Brand buttons: every brand in the brand list (admin Brands tab), even one with no cars right now, plus any
    // car brand missing from the list. A brand without cars shows its own "none right now" message when tapped.
    // Also shown when the whole stock is empty.
    var brands = SL.mergeBrands(brandList, SL.groupModels(cars).map(function (m) { return m.lead; })).map(function (b) { return b.name; });
    // A link with ?brand=byd still selects "BYD".
    if (filters.brand) {
      var want = SL.brandKey(filters.brand);
      filters.brand = brands.filter(function (b) { return SL.brandKey(b) === want; })[0] || '';
    }
    if (filters.energy && ENERGY.indexOf(filters.energy) < 0) filters.energy = '';
    el.brand.innerHTML = chips('brand', brands);
    // The four energy types are always offered, shown by their short names.
    el.energy.innerHTML = chips('energy', ENERGY, null, SL.energyLabel);
    el.reset.hidden = !(filters.brand || filters.energy);
  }

  document.getElementById('filters').addEventListener('click', function (e) {
    var b = e.target.closest('[data-f]');
    if (!b) return;
    filters[b.getAttribute('data-f')] = b.getAttribute('data-v');
    writeFiltersToUrl();
    renderFilters();
    renderGrid();
  });

  el.reset.addEventListener('click', function () {
    filters = { brand: '', energy: '' };
    writeFiltersToUrl();
    renderFilters();
    renderGrid();
  });

  // One entry per model (SL.groupModels): the cars that match the filters, shown as the model's lead car (in stock
  // first, sold last). A model is sold only when all its matching cars are. Sold models last, then by first car.
  function filtered() {
    var match = cars.filter(function (c) {
      return (!filters.brand || SL.brandKey(c.brand) === SL.brandKey(filters.brand)) &&
        (!filters.energy || c.energy_type === filters.energy);
    });
    var models = SL.groupModels(match);
    // Shown with the spelling of the model's first car (as on the model page).
    models.forEach(function (m) { m.lead = Object.assign({}, m.lead, { brand: m.cars[0].brand, model: m.cars[0].model }); });
    return models.sort(function (a, b) {
      var sa = a.lead.status === 'sold', sb = b.lead.status === 'sold';
      if (sa !== sb) return sa ? 1 : -1;
      return (a.cars[0].sort_order || 0) - (b.cars[0].sort_order || 0);
    });
  }

  // "2 trims · 3 colors" for a model with more than one; colours still for sale (a car without colours counts once).
  function variantsText(m) {
    var open = 0, all = 0;
    m.cars.forEach(function (c) {
      var ks = colours[c.id] || [];
      var n = ks.length || 1;
      all += n;
      if (!SL.isSold(c)) open += ks.length ? ks.filter(function (k) { return k.is_sold !== true; }).length : 1;
    });
    var nColours = open || all;
    return [m.trims.length > 1 ? t('trims_n', { n: m.trims.length }) : '', nColours > 1 ? t('colors_n', { n: nColours }) : '']
      .filter(has).join(' · ');
  }

  // The cover of the lead car, else of the model's first car that has one.
  function modelCover(m) {
    if (covers[m.lead.id]) return covers[m.lead.id];
    for (var i = 0; i < m.cars.length; i++) if (covers[m.cars[i].id]) return covers[m.cars[i].id];
    return null;
  }

  /* ---------- Cards ---------- */

  function statusText(c) { return SL.carStatusLabel(c, colours[c.id]); }

  // Large card for a car that is on its way: photo with energy and status badges, optional Review button.
  function soonCard(m, compareOn) {
    var c = m.lead, variants = variantsText(m);
    var href = 'car.html?slug=' + encodeURIComponent(c.slug || '');
    var img = SL.photoUrl(modelCover(m));
    var vids = videos[c.id] || [];
    var name = SL.carName(c);
    var stats = [
      [c.year, t('spec_year')],
      [SL.withUnit(c.power_hp, 'u_hp'), t('spec_power')],
      [SL.withUnit(c.accel_0_100, 'u_s'), t('spec_accel')]
    ].filter(function (s) { return has(s[0]); });
    return '<article class="soon-card">' +
      '<div class="soon-media">' +
        '<a class="soon-photo" href="' + href + '" tabindex="-1" aria-hidden="true">' +
          (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">'
               : '<span class="car-ph">' + SL.ICONS.car + '<small>' + esc(t('no_photos')) + '</small></span>') +
        '</a>' +
        (has(c.energy_type) ? '<span class="soon-energy chip energy-' + esc(c.energy_type) + '">' + SL.ICONS.bolt + esc(c.energy_type) + '</span>' : '') +
        '<span class="badge soon-status status-' + esc(c.status) + (SL.allColoursSold(colours[c.id]) ? ' is-sold-out' : '') + '">' + esc(statusText(c)) + '</span>' +
        (vids.length ? '<button type="button" class="soon-review" data-review="' + esc(c.id) + '" aria-label="' + esc(t('play_review', { title: name })) + '">' +
          '<span class="soon-play">' + SL.ICONS.play + '</span><span>' + esc(t('review')) + '</span></button>' : '') +
      '</div>' +
      '<div class="soon-body">' +
        (has(c.brand) ? '<p class="car-brand">' + esc(c.brand) + '</p>' : '') +
        '<h3 class="soon-title"><a href="' + href + '">' + esc(c.model || name) + '</a>' +
          (variants ? ' <span class="soon-trim">' + esc(variants) + '</span>'
            : has(c.trim_name) ? ' <span class="soon-trim">' + esc(c.trim_name) + '</span>' : '') + '</h3>' +
        (stats.length ? '<ul class="soon-stats">' + stats.map(function (s) {
          return '<li><strong>' + esc(s[0]) + '</strong><span>' + esc(s[1]) + '</span></li>';
        }).join('') + '</ul>' : '') +
        '<button type="button" class="compare-toggle' + (compareOn ? ' on' : '') + '" data-compare="' + esc(c.id) + '" aria-pressed="' + compareOn + '">' +
          '<span class="box">' + SL.ICONS.check + '</span>' + esc(t('compare')) + '</button>' +
      '</div>' +
    '</article>';
  }

  /* ---------- Grid ---------- */

  function showGroups(stock, soon) {
    el.groupSoon.hidden = !soon;
    el.groupStock.hidden = !stock;
    el.stockTitle.hidden = !(stock && soon);
  }

  function renderGrid() {
    el.soonGrid.innerHTML = '';
    if (error) { showGroups(true, false); el.grid.innerHTML = SL.stateBox('error', t('error_load')); el.count.textContent = ''; return; }
    if (cars === null) { showGroups(true, false); el.grid.innerHTML = SL.stateBox('loading', t('loading')); return; }
    // A chosen brand with no cars at all (whatever the other filters) gets its own message.
    var brandEmpty = !!filters.brand && !cars.some(function (c) { return SL.brandKey(c.brand) === SL.brandKey(filters.brand); });
    if (brandEmpty) {
      showGroups(true, false); el.count.textContent = '';
      // With the showroom's WhatsApp number (site settings) the message carries an "ask us" button.
      var waHref = SL.waLink(SL.mainContacts().wa, t('wa_general_msg'));
      el.grid.innerHTML = SL.stateBox('empty', t('no_brand_cars', { brand: filters.brand }));
      if (waHref) el.grid.querySelector('.state').insertAdjacentHTML('beforeend', '<p>' + SL.actionBtn({ href: waHref, label: t('whatsapp'), icon: 'wa', cls: 'btn-wa btn-sm', external: true }) + '</p>');
      return;
    }
    if (!cars.length) { showGroups(true, false); el.count.textContent = ''; el.grid.innerHTML = SL.stateBox('empty', t('no_cars')); return; }
    var list = filtered();
    el.count.textContent = list.length === 1 ? t('results_one') : t('results_count', { n: list.length });
    if (!list.length) { showGroups(true, false); el.grid.innerHTML = SL.stateBox('empty', t('no_results')); return; }
    var sel = SL.compare.get();
    var soon = list.filter(function (m) { return m.lead.status === 'arriving_soon'; });
    var stock = list.filter(function (m) { return m.lead.status !== 'arriving_soon'; });
    showGroups(stock.length > 0, soon.length > 0);
    el.grid.innerHTML = stock.map(function (m) {
      var c = m.lead;
      return SL.carCard(c, modelCover(m), { compare: true, compareOn: sel.indexOf(c.id) >= 0, statusText: statusText(c), variants: variantsText(m) });
    }).join('');
    el.soonGrid.innerHTML = soon.map(function (m) { return soonCard(m, sel.indexOf(m.lead.id) >= 0); }).join('');
  }

  function onGridClick(e) {
    var btn = e.target.closest('[data-compare]');
    if (btn) { toggleCompare(btn.getAttribute('data-compare')); return; }
    var rv = e.target.closest('[data-review]');
    if (rv) { var v = (videos[rv.getAttribute('data-review')] || [])[0]; if (v) SL.playVideo(v); }
  }
  el.grid.addEventListener('click', onGridClick);
  el.soonGrid.addEventListener('click', onGridClick);

  /* ---------- Compare ---------- */

  function byId(id) {
    for (var i = 0; i < cars.length; i++) if (cars[i].id === id) return cars[i];
    return null;
  }

  function selected() {
    if (!cars) return [];
    var list = SL.compare.get().filter(byId);
    SL.compare.set(list);
    return list;
  }

  function toggleCompare(id) {
    var r = SL.compare.toggle(id);
    if (r === 'full') { SL.toast(t('compare_max', { max: MAX })); return; }
    renderGrid();
    renderBar();
    if (el.dialog.open) {
      if (selected().length < 2) closeDialog(); else renderCompareTable();
    }
  }

  function renderBar() {
    var list = selected();
    el.bar.hidden = list.length === 0;
    document.body.classList.toggle('has-compare-bar', list.length > 0);
    el.barCount.textContent = t('compare_selected', { n: list.length, max: MAX });
    el.barThumbs.innerHTML = list.map(function (id) {
      var c = byId(id), img = SL.photoUrl(covers[id]);
      return '<span class="compare-thumb" title="' + esc(SL.carName(c)) + '">' + (img ? '<img src="' + esc(img) + '" alt="">' : SL.ICONS.car) + '</span>';
    }).join('');
    document.getElementById('compare-open').disabled = list.length < 2;
  }

  document.getElementById('compare-clear').addEventListener('click', function () {
    SL.compare.set([]);
    renderGrid();
    renderBar();
  });

  function openDialog() {
    if (selected().length < 2) { SL.toast(t('compare_need2')); return; }
    renderCompareTable();
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  }

  function closeDialog() {
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else el.dialog.removeAttribute('open');
  }

  document.getElementById('compare-open').addEventListener('click', openDialog);
  document.getElementById('compare-close').addEventListener('click', closeDialog);
  el.dialog.addEventListener('click', function (e) {
    if (e.target === el.dialog) { closeDialog(); return; }
    var rm = e.target.closest('[data-remove]');
    if (rm) toggleCompare(rm.getAttribute('data-remove'));
  });

  function features(c) {
    var own = SL.lang() === 'ar' ? c.features_ar : c.features_en;
    var other = SL.lang() === 'ar' ? c.features_en : c.features_ar;
    var list = (Array.isArray(own) ? own : []).filter(has);
    return list.length ? list : (Array.isArray(other) ? other : []).filter(has);
  }

  function colourNames(c) {
    return (colours[c.id] || []).map(function (x) {
      var n = SL.pick(x, 'name');
      return has(n) ? n + (x.is_sold === true ? ' (' + t('status_sold') + ')' : '') : '';
    }).filter(has).join(', ');
  }

  // Rows in this order. Each returns plain text, or { html } for a list.
  var ROWS = [
    ['spec_energy', function (c) { return SL.energyFull(c.energy_type); }],
    ['spec_power', function (c) { return SL.withUnit(c.power_hp, 'u_hp'); }],
    ['spec_accel', function (c) { return SL.withUnit(c.accel_0_100, 'u_s'); }],
    ['spec_ev_range', function (c) { return SL.withUnit(c.ev_range_km, 'u_km'); }],
    ['spec_total_range', function (c) { return SL.withUnit(c.total_range_km, 'u_km'); }],
    ['spec_battery_engine', function (c) { return [SL.withUnit(c.battery_kwh, 'u_kwh'), c.engine].filter(has).join(' · '); }],
    ['spec_torque', function (c) { return SL.withUnit(c.torque_nm, 'u_nm'); }],
    ['spec_top_speed', function (c) { return SL.withUnit(c.top_speed_kmh, 'u_kmh'); }],
    ['spec_length', function (c) { return SL.withUnit(c.length_mm, 'u_mm'); }],
    ['spec_width', function (c) { return SL.withUnit(c.width_mm, 'u_mm'); }],
    ['spec_height', function (c) { return SL.withUnit(c.height_mm, 'u_mm'); }],
    ['spec_wheelbase', function (c) { return SL.withUnit(c.wheelbase_mm, 'u_mm'); }],
    ['spec_weight', function (c) { return SL.withUnit(c.weight_kg, 'u_kg'); }],
    ['spec_suspension', function (c) { return c.suspension; }],
    ['spec_transmission', function (c) { return c.transmission; }],
    ['spec_drive', function (c) { return c.drive; }],
    ['spec_colors', colourNames],
    ['spec_features', function (c) {
      var f = features(c);
      return f.length ? { html: '<ul class="cmp-features">' + f.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' } : '';
    }]
  ];

  function carLink(c) {
    return new URL('car.html?slug=' + encodeURIComponent(c.slug || ''), location.href).href;
  }

  function renderCompareTable() {
    var list = selected().map(byId);
    var wa = SL.mainContacts().wa;
    var head = '<tr><th scope="col" class="cmp-label"></th>' + list.map(function (c) {
      var img = SL.photoUrl(covers[c.id]);
      var href = 'car.html?slug=' + encodeURIComponent(c.slug || '');
      return '<th scope="col"><div class="cmp-car">' +
        '<span class="cmp-img">' + (img ? '<img src="' + esc(img) + '" alt="">' : SL.ICONS.car) + '</span>' +
        '<a href="' + href + '">' + esc(SL.carName(c)) + '</a>' +
        (has(c.trim_name) ? '<small>' + esc(c.trim_name) + '</small>' : '') +
        '<button type="button" class="link-btn" data-remove="' + esc(c.id) + '">' + esc(t('remove')) + '</button>' +
      '</div></th>';
    }).join('') + '</tr>';
    var body = ROWS.map(function (r) {
      var vals = list.map(function (c) { var v = r[1](c); return v && v.html ? v : (has(v) ? String(v) : ''); });
      if (!vals.some(function (v) { return v && (v.html || has(v)); })) return '';
      var plain = vals.map(function (v) { return v && v.html ? v.html : v; });
      var differs = !vals.some(function (v) { return v && v.html; }) && plain.some(function (v) { return v !== plain[0]; });
      return '<tr' + (differs ? ' class="differs"' : '') + '><th scope="row" class="cmp-label">' + esc(t(r[0])) + '</th>' +
        vals.map(function (v) {
          return '<td>' + (v && v.html ? v.html : (has(v) ? esc(v) : '<span class="muted">—</span>')) + '</td>';
        }).join('') + '</tr>';
    }).join('');
    var asks = list.map(function (c) {
      var link = SL.waLink(wa, t('wa_ask_msg', { car: SL.carFullName(c), link: carLink(c) }));
      return '<td>' + SL.actionBtn({ href: link, label: t('ask_car'), icon: 'wa', cls: 'btn-wa btn-sm cmp-ask', external: true }) + '</td>';
    }).join('');
    var foot = wa ? '<tfoot><tr><th scope="row" class="cmp-label"></th>' + asks + '</tr></tfoot>' : '';
    el.dialogBody.innerHTML = '<div class="table-scroll"><table class="cmp-table cols-' + list.length + '"><thead>' + head + '</thead><tbody>' + body + '</tbody>' + foot + '</table></div>';
  }

  /* ---------- Boot ---------- */

  function renderAll() {
    renderFilters();
    renderGrid();
    renderBar();
    if (el.dialog.open) renderCompareTable();
  }

  function groupBy(rows) {
    var map = {};
    rows.forEach(function (r) { (map[r.car_id] = map[r.car_id] || []).push(r); });
    return map;
  }

  function loadColours(ids) {
    if (!ids.length) return Promise.resolve([]);
    return SL.sb.from('car_colors').select('*').in('car_id', ids).order('sort_order', { ascending: true })
      .then(function (r) { if (r.error) throw r.error; return r.data || []; })
      .catch(function (e) { console.error('[SL] colours', e); return []; });
  }

  renderAll();
  SL.onLang(renderAll);
  // The Ask buttons need the WhatsApp number from settings.
  SL.loadSettings().then(function () { if (el.dialog.open) renderCompareTable(); });
  SL.loadBrandList().then(function (list) { brandList = list; renderAll(); });

  SL.loadPublishedCars()
    .then(function (list) {
      cars = list;
      renderAll();
      var ids = list.map(function (c) { return c.id; });
      return Promise.all([SL.loadCoverPhotos(ids), loadColours(ids), SL.loadVideos(ids), SL.loadSettings(), SL.loadShowroom()]);
    })
    .then(function (r) {
      covers = r[0];
      colours = groupBy(r[1]);
      videos = groupBy(r[2].filter(function (v) { return has(v.url); }));
      renderAll();
      // stock.html#compare opens the comparison straight away (used by the car page).
      if (location.hash === '#compare' && selected().length >= 2) openDialog();
    })
    .catch(function (e) { console.error('[SL] stock', e); error = true; renderAll(); });
})();
