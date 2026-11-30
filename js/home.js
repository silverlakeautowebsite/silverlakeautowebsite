// Home: featured hero, brand strip, New arrivals, stock preview, Coming soon, videos, after-sales, services, branches.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var PREVIEW = 6;
  var d = { cars: null, covers: {}, videos: null, error: false };

  function byId(id) {
    for (var i = 0; i < d.cars.length; i++) if (d.cars[i].id === id) return d.cars[i];
    return null;
  }

  function keyNumbers(c) {
    var n = c ? [
      [SL.withUnit(c.power_hp, 'u_hp'), t('spec_power')],
      [SL.withUnit(c.accel_0_100, 'u_s'), t('spec_accel')],
      [SL.withUnit(c.ev_range_km, 'u_km'), t('spec_ev_range')],
      [SL.withUnit(c.total_range_km, 'u_km'), t('spec_total_range')]
    ] : [['', t('spec_power')], ['', t('spec_accel')], ['', t('spec_ev_range')], ['', t('spec_total_range')]];
    return '<ul class="key-numbers">' + n.map(function (x) {
      return '<li><strong>' + esc(x[0] || '—') + '</strong><span>' + esc(x[1]) + '</span></li>';
    }).join('') + '</ul>';
  }

  function renderHero() {
    var el = document.getElementById('hero');
    if (d.error) { el.innerHTML = '<div class="container">' + SL.stateBox('error', t('error_load')) + '</div>'; return; }
    if (d.cars === null) { el.innerHTML = '<div class="container">' + SL.stateBox('loading', t('loading')) + '</div>'; return; }

    var live = d.cars.filter(function (c) { return c.status !== 'sold'; });
    var car = live.filter(function (c) { return c.is_featured; })[0] || live[0] || null;

    if (!car) {
      el.innerHTML = '<div class="container hero-grid">' +
        '<div class="hero-copy"><p class="eyebrow">' + esc(t('hero_kicker')) + ' ' + SL.sampleTag() + '</p>' +
          '<h1>' + esc(t('hero_sample_title')) + '</h1><p class="hero-tagline">' + esc(t('hero_tagline')) + '</p>' +
          keyNumbers(null) +
          '<div class="hero-actions">' + SL.actionBtn({ label: t('hero_view'), cls: 'btn-silver' }) + SL.actionBtn({ label: t('whatsapp'), icon: 'wa', cls: 'btn-wa' }) + '</div></div>' +
        '<div class="hero-visual"><div class="hero-photo hero-ph">' + SL.ICONS.car + '</div></div></div>';
      return;
    }

    var href = 'car.html?slug=' + encodeURIComponent(car.slug || '');
    var img = SL.photoUrl(d.covers[car.id]);
    var wa = SL.waLink(SL.mainContacts().wa, t('wa_car_msg', { car: SL.carFullName(car) }));
    var sub = [car.trim_name, car.year].filter(has).map(esc).join(' · ');
    el.innerHTML = '<div class="container hero-grid">' +
      '<div class="hero-copy">' +
        '<p class="eyebrow">' + esc(t('hero_kicker')) +
          (has(car.status) ? ' <span class="badge badge-inline status-' + esc(car.status) + '">' + esc(SL.statusLabel(car.status)) + '</span>' : '') + '</p>' +
        (has(car.brand) ? '<p class="hero-brand">' + esc(car.brand) + '</p>' : '') +
        '<h1>' + esc(car.model || SL.carName(car)) + '</h1>' +
        (sub ? '<p class="hero-sub">' + sub + '</p>' : '') +
        '<p class="hero-tagline">' + esc(t('hero_tagline')) + '</p>' +
        keyNumbers(car) +
        '<div class="hero-actions">' +
          SL.actionBtn({ href: href, label: t('hero_view'), cls: 'btn-silver' }) +
          SL.actionBtn({ href: wa, label: t('whatsapp'), icon: 'wa', cls: 'btn-wa', external: true }) +
        '</div>' +
      '</div>' +
      '<a class="hero-visual" href="' + href + '" tabindex="-1" aria-hidden="true">' +
        (img ? '<img class="hero-photo" src="' + esc(img) + '" alt="">'
             : '<div class="hero-photo hero-ph">' + SL.ICONS.car + '<small>' + esc(t('no_photos')) + '</small></div>') +
      '</a>' +
    '</div>';
  }

  function renderBrands() {
    var el = document.getElementById('brand-list');
    if (d.cars === null) { el.innerHTML = ''; return; }
    var seen = {}, brands = [];
    d.cars.forEach(function (c) { if (has(c.brand) && !seen[c.brand]) { seen[c.brand] = 1; brands.push(c.brand); } });
    el.innerHTML = brands.length
      ? brands.map(function (b) { return '<a class="brand-chip" href="stock.html?brand=' + encodeURIComponent(b) + '">' + esc(b) + '</a>'; }).join('')
      : '<span class="brand-chip is-sample">' + esc(t('filter_brand')) + '</span>' + SL.sampleTag();
  }

  function grid(id, list, sampleStatus) {
    var el = document.getElementById(id);
    if (d.error) { el.innerHTML = SL.stateBox('error', t('error_load')); return; }
    if (d.cars === null) { el.innerHTML = SL.stateBox('loading', t('loading')); return; }
    el.innerHTML = list.length
      ? list.map(function (c) { return SL.carCard(c, d.covers[c.id]); }).join('')
      : SL.sampleCarCard(sampleStatus);
  }

  function renderCars() {
    var cars = d.cars || [];
    grid('new-grid', cars.filter(function (c) { return c.status === 'just_arrived'; }), 'just_arrived');
    grid('stock-grid', cars.filter(function (c) { return c.status !== 'sold'; }).slice(0, PREVIEW), 'in_stock');
    grid('coming-grid', cars.filter(function (c) { return c.status === 'arriving_soon'; }), 'arriving_soon');
  }

  function renderVideos() {
    var el = document.getElementById('video-row');
    if (d.videos === null) { el.innerHTML = SL.stateBox('loading', t('loading')); return; }
    el.innerHTML = SL.videoItems(d.videos, function (v) { var c = byId(v.car_id); return c ? SL.carName(c) : ''; });
  }

  function renderInfo() {
    document.getElementById('aftersales-box').innerHTML = SL.afterSales();
    document.getElementById('services-grid').innerHTML = SL.serviceCards((SL.data.settings || {}).services);
    document.getElementById('branches-grid').innerHTML = SL.branchCards(SL.data.branches);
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
