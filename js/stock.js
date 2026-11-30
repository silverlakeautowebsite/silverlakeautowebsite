// Stock page: list, filters (brand, energy, body) and compare up to MAX_COMPARE cars.
(function () {
  'use strict';
  var SL = window.SL;
  var MAX = window.SL_CONFIG.MAX_COMPARE;
  var CMP_KEY = 'sl_compare';
  var ENERGY = ['EV', 'PHEV', 'REEV'];
  var STATUS_ORDER = { just_arrived: 0, in_stock: 1, arriving_soon: 2, sold: 3 };

  var cars = null;
  var covers = {};
  var error = false;
  var filters = readFiltersFromUrl();
  var compare = readCompare();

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
    dialogBody: document.getElementById('compare-body'),
    toast: document.getElementById('toast')
  };
  document.getElementById('compare-close').innerHTML = SL.ICONS.close;

  /* ---------- State helpers ---------- */

  function readFiltersFromUrl() {
    var p = new URLSearchParams(location.search);
    return { brand: p.get('brand') || '', energy: p.get('energy') || '', body: p.get('body') || '' };
  }

  function writeFiltersToUrl() {
    var p = new URLSearchParams();
    Object.keys(filters).forEach(function (k) { if (filters[k]) p.set(k, filters[k]); });
    var q = p.toString();
    try { history.replaceState(null, '', location.pathname + (q ? '?' + q : '')); } catch (e) { /* ignore */ }
  }

  function readCompare() {
    try {
      var v = JSON.parse(sessionStorage.getItem(CMP_KEY) || '[]');
      return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }).slice(0, MAX) : [];
    } catch (e) { return []; }
  }

  function saveCompare() {
    try { sessionStorage.setItem(CMP_KEY, JSON.stringify(compare)); } catch (e) { /* ignore */ }
  }

  function uniq(field) {
    var seen = {};
    var out = [];
    cars.forEach(function (c) {
      var v = c[field];
      if (SL.has(v) && !seen[v]) { seen[v] = true; out.push(String(v)); }
    });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }

  function byId(id) {
    for (var i = 0; i < cars.length; i++) if (cars[i].id === id) return cars[i];
    return null;
  }

  /* ---------- Filters ---------- */

  function options(values, current, labelFn) {
    var html = '<option value="">' + SL.esc(SL.t('all')) + '</option>';
    values.forEach(function (v) {
      html += '<option value="' + SL.esc(v) + '"' + (v === current ? ' selected' : '') + '>' + SL.esc(labelFn ? labelFn(v) : v) + '</option>';
    });
    return html;
  }

  function renderFilters() {
    var brands = uniq('brand');
    var bodies = uniq('body_type');
    var energies = ENERGY.filter(function (e) { return cars.some(function (c) { return c.energy_type === e; }); });
    // Drop filters that no longer match any value (e.g. stale URL).
    if (filters.brand && brands.indexOf(filters.brand) < 0) filters.brand = '';
    if (filters.body && bodies.indexOf(filters.body) < 0) filters.body = '';
    if (filters.energy && energies.indexOf(filters.energy) < 0) filters.energy = '';
    el.brand.innerHTML = options(brands, filters.brand);
    el.energy.innerHTML = options(energies, filters.energy, SL.energyLabel);
    el.body.innerHTML = options(bodies, filters.body, SL.bodyLabel);
    el.reset.hidden = !(filters.brand || filters.energy || filters.body);
  }

  function filtered() {
    return cars.filter(function (c) {
      return (!filters.brand || c.brand === filters.brand) &&
        (!filters.energy || c.energy_type === filters.energy) &&
        (!filters.body || c.body_type === filters.body);
    }).sort(function (a, b) {
      var sa = STATUS_ORDER[a.status] !== undefined ? STATUS_ORDER[a.status] : 1;
      var sb2 = STATUS_ORDER[b.status] !== undefined ? STATUS_ORDER[b.status] : 1;
      if ((sa === 3) !== (sb2 === 3)) return sa === 3 ? 1 : -1; // sold last
      return (a.sort_order || 0) - (b.sort_order || 0);
    });
  }

  ['brand', 'energy', 'body'].forEach(function (k) {
    el[k].addEventListener('change', function () {
      filters[k] = this.value;
      writeFiltersToUrl();
      renderFilters();
      renderGrid();
    });
  });

  el.reset.addEventListener('click', function () {
    filters = { brand: '', energy: '', body: '' };
    writeFiltersToUrl();
    renderFilters();
    renderGrid();
  });

  /* ---------- Grid ---------- */

  function renderGrid() {
    if (error) { el.grid.innerHTML = SL.stateBox('error', SL.t('error_load')); el.count.textContent = ''; return; }
    if (cars === null) { el.grid.innerHTML = SL.stateBox('loading', SL.t('loading')); return; }
    var list = filtered();
    el.count.textContent = list.length === 1 ? SL.t('results_one') : SL.t('results_count', { n: list.length });
    if (!list.length) {
      el.grid.innerHTML = SL.stateBox('empty', cars.length ? SL.t('no_results') : SL.t('empty_cars'));
      return;
    }
    el.grid.innerHTML = list.map(function (c) {
      return SL.carCard(c, covers[c.id], { compare: true, compareOn: compare.indexOf(c.id) >= 0 });
    }).join('');
  }

  el.grid.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-compare]');
    if (!btn) return;
    toggleCompare(btn.getAttribute('data-compare'));
  });

  /* ---------- Compare ---------- */

  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
  }

  function toggleCompare(id) {
    var i = compare.indexOf(id);
    if (i >= 0) {
      compare.splice(i, 1);
    } else {
      if (compare.length >= MAX) { toast(SL.t('compare_max', { max: MAX })); return; }
      compare.push(id);
    }
    saveCompare();
    renderGrid();
    renderBar();
    if (el.dialog.open) renderCompareTable();
  }

  function renderBar() {
    if (!cars) { el.bar.hidden = true; return; }
    compare = compare.filter(function (id) { return byId(id); });
    el.bar.hidden = compare.length === 0;
    document.body.classList.toggle('has-compare-bar', compare.length > 0);
    el.barCount.textContent = SL.t('compare_selected', { n: compare.length, max: MAX });
    el.barThumbs.innerHTML = compare.map(function (id) {
      var c = byId(id);
      var img = SL.photoUrl(covers[id]);
      return '<span class="compare-thumb" title="' + SL.esc(SL.carName(c)) + '">' +
        (img ? '<img src="' + SL.esc(img) + '" alt="">' : SL.ICONS.car) + '</span>';
    }).join('');
    document.getElementById('compare-open').disabled = compare.length < 2;
  }

  document.getElementById('compare-clear').addEventListener('click', function () {
    compare = [];
    saveCompare();
    renderGrid();
    renderBar();
  });

  document.getElementById('compare-open').addEventListener('click', function () {
    if (compare.length < 2) { toast(SL.t('compare_need2')); return; }
    renderCompareTable();
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  });

  document.getElementById('compare-close').addEventListener('click', closeDialog);
  el.dialog.addEventListener('click', function (e) {
    if (e.target === el.dialog) closeDialog();
    var rm = e.target.closest('[data-remove]');
    if (rm) {
      toggleCompare(rm.getAttribute('data-remove'));
      if (compare.length < 2) closeDialog();
    }
  });

  function closeDialog() {
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else el.dialog.removeAttribute('open');
  }

  var ROWS = [
    ['spec_energy', function (c) { return SL.energyLabel(c.energy_type); }],
    ['spec_body', function (c) { return SL.bodyLabel(c.body_type); }],
    ['spec_year', function (c) { return c.year; }],
    ['spec_status', function (c) { return SL.statusLabel(c.status); }],
    ['spec_price', function (c) { return SL.price(c.price); }],
    ['spec_power', function (c) { return SL.withUnit(c.power_hp, 'u_hp'); }],
    ['spec_torque', function (c) { return SL.withUnit(c.torque_nm, 'u_nm'); }],
    ['spec_accel', function (c) { return SL.withUnit(c.accel_0_100, 'u_s'); }],
    ['spec_top_speed', function (c) { return SL.withUnit(c.top_speed_kmh, 'u_kmh'); }],
    ['spec_ev_range', function (c) { return SL.withUnit(c.ev_range_km, 'u_km'); }],
    ['spec_total_range', function (c) { return SL.withUnit(c.total_range_km, 'u_km'); }],
    ['spec_battery', function (c) { return SL.withUnit(c.battery_kwh, 'u_kwh'); }],
    ['spec_drive', function (c) { return c.drive; }],
    ['spec_transmission', function (c) { return c.transmission; }],
    ['spec_length', function (c) { return SL.withUnit(c.length_mm, 'u_mm'); }],
    ['spec_width', function (c) { return SL.withUnit(c.width_mm, 'u_mm'); }],
    ['spec_height', function (c) { return SL.withUnit(c.height_mm, 'u_mm'); }],
    ['spec_wheelbase', function (c) { return SL.withUnit(c.wheelbase_mm, 'u_mm'); }],
    ['spec_weight', function (c) { return SL.withUnit(c.weight_kg, 'u_kg'); }]
  ];

  function renderCompareTable() {
    var list = compare.map(byId).filter(Boolean);
    var head = '<tr><th scope="col" class="cmp-label"></th>' + list.map(function (c) {
      var img = SL.photoUrl(covers[c.id]);
      var href = 'car.html?slug=' + encodeURIComponent(c.slug || '');
      return '<th scope="col"><div class="cmp-car">' +
        '<span class="cmp-img">' + (img ? '<img src="' + SL.esc(img) + '" alt="">' : SL.ICONS.car) + '</span>' +
        '<a href="' + href + '">' + SL.esc(SL.carName(c)) + '</a>' +
        (SL.has(c.trim_name) ? '<small>' + SL.esc(c.trim_name) + '</small>' : '') +
        '<button type="button" class="link-btn" data-remove="' + SL.esc(c.id) + '">' + SL.esc(SL.t('remove')) + '</button>' +
      '</div></th>';
    }).join('') + '</tr>';

    var body = ROWS.map(function (r) {
      var vals = list.map(function (c) { var v = r[1](c); return SL.has(v) ? String(v) : ''; });
      if (!vals.some(SL.has)) return '';
      var differs = vals.some(function (v) { return v !== vals[0]; });
      return '<tr' + (differs ? ' class="differs"' : '') + '><th scope="row" class="cmp-label">' + SL.esc(SL.t(r[0])) + '</th>' +
        vals.map(function (v) { return '<td>' + (SL.has(v) ? SL.esc(v) : '<span class="muted">–</span>') + '</td>'; }).join('') + '</tr>';
    }).join('');

    el.dialogBody.innerHTML = '<div class="table-scroll"><table class="cmp-table cols-' + list.length + '"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
  }

  /* ---------- Boot ---------- */

  function renderAll() {
    el.toast.hidden = true;
    if (cars) renderFilters();
    renderGrid();
    renderBar();
    if (el.dialog.open) renderCompareTable();
  }

  renderGrid();
  SL.onLang(renderAll);

  if (!SL.sb) { error = true; renderGrid(); return; }

  SL.loadPublishedCars()
    .then(function (list) {
      cars = list;
      renderFilters();
      renderGrid();
      return SL.loadCoverPhotos(list.map(function (c) { return c.id; }));
    })
    .then(function (map) { covers = map; renderGrid(); renderBar(); })
    .catch(function (e) { console.error('[SL] stock', e); error = true; renderGrid(); });
})();
