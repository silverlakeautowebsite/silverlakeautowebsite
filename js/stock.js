// Stock: filter chips (brand, energy type, body type), card grid and Compare (up to MAX cars).
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t;
  var MAX = SL.compare.max;
  var ENERGY = ['EV', 'PHEV', 'REEV'];

  var cars = null;
  var covers = {};
  var error = false;
  var filters = readFiltersFromUrl();

  var el = {
    brand: document.getElementById('f-brand'),
    energy: document.getElementById('f-energy'),
    body: document.getElementById('f-body'),
    reset: document.getElementById('f-reset'),
    grid: document.getElementById('stock-grid'),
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
    return { brand: p.get('brand') || '', energy: p.get('energy') || '', body: p.get('body') || '' };
  }

  function writeFiltersToUrl() {
    var p = new URLSearchParams();
    Object.keys(filters).forEach(function (k) { if (filters[k]) p.set(k, filters[k]); });
    var q = p.toString();
    try { history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash); } catch (e) { /* ignore */ }
  }

  function uniq(field) {
    var seen = {}, out = [];
    cars.forEach(function (c) {
      var v = c[field];
      if (SL.has(v) && !seen[v]) { seen[v] = true; out.push(String(v)); }
    });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }

  function chips(key, values, labelFn) {
    var cur = filters[key];
    var all = '<button type="button" class="fchip' + (!cur ? ' on' : '') + '" data-f="' + key + '" data-v="" aria-pressed="' + !cur + '">' + esc(t('all')) + '</button>';
    return all + values.map(function (v) {
      var on = v === cur;
      return '<button type="button" class="fchip' + (on ? ' on' : '') + '" data-f="' + key + '" data-v="' + esc(v) + '" aria-pressed="' + on + '">' + esc(labelFn ? labelFn(v) : v) + '</button>';
    }).join('');
  }

  function renderFilters() {
    if (!cars) {
      [el.brand, el.energy, el.body].forEach(function (x) { x.innerHTML = ''; });
      return;
    }
    var brands = uniq('brand');
    var bodies = uniq('body_type');
    var energies = ENERGY.filter(function (e) { return cars.some(function (c) { return c.energy_type === e; }); });
    if (filters.brand && brands.indexOf(filters.brand) < 0) filters.brand = '';
    if (filters.body && bodies.indexOf(filters.body) < 0) filters.body = '';
    if (filters.energy && energies.indexOf(filters.energy) < 0) filters.energy = '';
    el.brand.innerHTML = chips('brand', brands);
    el.energy.innerHTML = chips('energy', energies, SL.energyLabel);
    el.body.innerHTML = chips('body', bodies, SL.bodyLabel);
    el.reset.hidden = !(filters.brand || filters.energy || filters.body);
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
    filters = { brand: '', energy: '', body: '' };
    writeFiltersToUrl();
    renderFilters();
    renderGrid();
  });

  function filtered() {
    return cars.filter(function (c) {
      return (!filters.brand || c.brand === filters.brand) &&
        (!filters.energy || c.energy_type === filters.energy) &&
        (!filters.body || c.body_type === filters.body);
    }).sort(function (a, b) {
      var sa = a.status === 'sold', sb = b.status === 'sold';
      if (sa !== sb) return sa ? 1 : -1; // sold last
      return (a.sort_order || 0) - (b.sort_order || 0);
    });
  }

  /* ---------- Grid ---------- */

  function renderGrid() {
    if (error) { el.grid.innerHTML = SL.stateBox('error', t('error_load')); el.count.textContent = ''; return; }
    if (cars === null) { el.grid.innerHTML = SL.stateBox('loading', t('loading')); return; }
    if (!cars.length) { el.count.textContent = ''; el.grid.innerHTML = SL.stateBox('empty', t('no_cars')); return; }
    var list = filtered();
    el.count.textContent = list.length === 1 ? t('results_one') : t('results_count', { n: list.length });
    if (!list.length) { el.grid.innerHTML = SL.stateBox('empty', t('no_results')); return; }
    var sel = SL.compare.get();
    el.grid.innerHTML = list.map(function (c) {
      return SL.carCard(c, covers[c.id], { compare: true, compareOn: sel.indexOf(c.id) >= 0 });
    }).join('');
  }

  el.grid.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-compare]');
    if (btn) toggleCompare(btn.getAttribute('data-compare'));
  });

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

  var ROWS = [
    ['spec_energy', function (c) { return SL.energyLabel(c.energy_type); }],
    ['spec_body', function (c) { return SL.bodyLabel(c.body_type); }],
    ['spec_year', function (c) { return c.year; }],
    ['spec_status', function (c) { return SL.statusLabel(c.status); }],
    ['spec_price', function (c) { return SL.price(c.price); }],
    ['spec_power', function (c) { return SL.withUnit(c.power_hp, 'u_hp'); }],
    ['spec_accel', function (c) { return SL.withUnit(c.accel_0_100, 'u_s'); }],
    ['spec_ev_range', function (c) { return SL.withUnit(c.ev_range_km, 'u_km'); }],
    ['spec_total_range', function (c) { return SL.withUnit(c.total_range_km, 'u_km'); }],
    ['spec_torque', function (c) { return SL.withUnit(c.torque_nm, 'u_nm'); }],
    ['spec_top_speed', function (c) { return SL.withUnit(c.top_speed_kmh, 'u_kmh'); }],
    ['spec_battery', function (c) { return SL.withUnit(c.battery_kwh, 'u_kwh'); }],
    ['spec_transmission', function (c) { return c.transmission; }],
    ['spec_drive', function (c) { return c.drive; }],
    ['spec_length', function (c) { return SL.withUnit(c.length_mm, 'u_mm'); }],
    ['spec_width', function (c) { return SL.withUnit(c.width_mm, 'u_mm'); }],
    ['spec_height', function (c) { return SL.withUnit(c.height_mm, 'u_mm'); }],
    ['spec_wheelbase', function (c) { return SL.withUnit(c.wheelbase_mm, 'u_mm'); }],
    ['spec_weight', function (c) { return SL.withUnit(c.weight_kg, 'u_kg'); }]
  ];

  function renderCompareTable() {
    var list = selected().map(byId);
    var head = '<tr><th scope="col" class="cmp-label"></th>' + list.map(function (c) {
      var img = SL.photoUrl(covers[c.id]);
      var href = 'car.html?slug=' + encodeURIComponent(c.slug || '');
      return '<th scope="col"><div class="cmp-car">' +
        '<span class="cmp-img">' + (img ? '<img src="' + esc(img) + '" alt="">' : SL.ICONS.car) + '</span>' +
        '<a href="' + href + '">' + esc(SL.carName(c)) + '</a>' +
        (SL.has(c.trim_name) ? '<small>' + esc(c.trim_name) + '</small>' : '') +
        '<button type="button" class="link-btn" data-remove="' + esc(c.id) + '">' + esc(t('remove')) + '</button>' +
      '</div></th>';
    }).join('') + '</tr>';
    var body = ROWS.map(function (r) {
      var vals = list.map(function (c) { var v = r[1](c); return SL.has(v) ? String(v) : ''; });
      if (!vals.some(SL.has)) return '';
      var differs = vals.some(function (v) { return v !== vals[0]; });
      return '<tr' + (differs ? ' class="differs"' : '') + '><th scope="row" class="cmp-label">' + esc(t(r[0])) + '</th>' +
        vals.map(function (v) { return '<td>' + (SL.has(v) ? esc(v) : '<span class="muted">—</span>') + '</td>'; }).join('') + '</tr>';
    }).join('');
    el.dialogBody.innerHTML = '<div class="table-scroll"><table class="cmp-table cols-' + list.length + '"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
  }

  /* ---------- Boot ---------- */

  function renderAll() {
    renderFilters();
    renderGrid();
    renderBar();
    if (el.dialog.open) renderCompareTable();
  }

  renderAll();
  SL.onLang(renderAll);

  SL.loadPublishedCars()
    .then(function (list) {
      cars = list;
      renderAll();
      return SL.loadCoverPhotos(list.map(function (c) { return c.id; }));
    })
    .then(function (map) {
      covers = map;
      renderAll();
      // stock.html#compare opens the comparison straight away (used by the car page).
      if (location.hash === '#compare' && selected().length >= 2) openDialog();
    })
    .catch(function (e) { console.error('[SL] stock', e); error = true; renderAll(); });
})();
