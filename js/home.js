// Home page: hero, featured, new & arriving, services, branches.
(function () {
  'use strict';
  var SL = window.SL;
  var data = { cars: null, covers: {}, branches: [], settings: {}, error: false };

  function serviceText(item, field) {
    if (typeof item === 'string') return field === 'title' ? item : '';
    if (!item || typeof item !== 'object') return '';
    var keys = field === 'title' ? ['title', 'name'] : ['description', 'desc', 'text'];
    for (var i = 0; i < keys.length; i++) {
      var v = SL.pick(item, keys[i]);
      if (SL.has(v)) return v;
      if (SL.has(item[keys[i]]) && typeof item[keys[i]] === 'string') return item[keys[i]];
    }
    return '';
  }

  function renderServices() {
    var list = Array.isArray(data.settings.services) ? data.settings.services : [];
    var html = list.map(function (s, i) {
      var title = serviceText(s, 'title');
      var desc = serviceText(s, 'desc');
      if (!SL.has(title) && !SL.has(desc)) return '';
      return '<article class="service-card"><span class="service-num">' + String(i + 1).padStart(2, '0') + '</span>' +
        (SL.has(title) ? '<h3>' + SL.esc(title) + '</h3>' : '') +
        (SL.has(desc) ? '<p>' + SL.esc(desc) + '</p>' : '') + '</article>';
    }).join('');
    document.getElementById('services-grid').innerHTML = html;
    document.getElementById('services-section').hidden = !html;
  }

  function renderCars() {
    var state = document.getElementById('home-state');
    if (data.error) {
      state.innerHTML = SL.stateBox('error', SL.t('error_load'));
      return;
    }
    if (data.cars === null) {
      state.innerHTML = SL.stateBox('loading', SL.t('loading'));
      return;
    }
    state.innerHTML = '';
    var featured = data.cars.filter(function (c) { return c.is_featured && c.status !== 'sold'; });
    var fresh = data.cars.filter(function (c) { return c.status === 'just_arrived' || c.status === 'arriving_soon'; });

    document.getElementById('featured-grid').innerHTML = featured.map(function (c) { return SL.carCard(c, data.covers[c.id]); }).join('');
    document.getElementById('featured-section').hidden = !featured.length;
    document.getElementById('new-grid').innerHTML = fresh.map(function (c) { return SL.carCard(c, data.covers[c.id]); }).join('');
    document.getElementById('new-section').hidden = !fresh.length;

    if (!featured.length && !fresh.length) {
      state.innerHTML = SL.stateBox('empty', SL.t('empty_cars'));
    }
  }

  function renderHeroWa() {
    var a = document.getElementById('hero-wa');
    var wa = SL.waLink(data.settings.lead_whatsapp, SL.t('wa_general_msg'));
    a.hidden = !wa;
    if (wa) {
      a.href = wa;
      a.innerHTML = SL.ICONS.wa + '<span>' + SL.esc(SL.t('hero_cta_wa')) + '</span>';
    }
  }

  function renderBranches() {
    var html = data.branches.map(function (b) { return SL.branchCard(b, { compact: true }); }).join('');
    document.getElementById('branches-grid').innerHTML = html;
    document.getElementById('branches-section').hidden = !html;
  }

  function renderAll() {
    renderCars();
    renderServices();
    renderHeroWa();
    renderBranches();
  }

  renderCars();
  SL.onLang(renderAll);

  if (!SL.sb) {
    data.error = true;
    renderCars();
    return;
  }

  SL.loadPublishedCars()
    .then(function (cars) {
      data.cars = cars;
      return SL.loadCoverPhotos(cars.map(function (c) { return c.id; }));
    })
    .then(function (covers) { data.covers = covers; renderCars(); })
    .catch(function (e) { console.error('[SL] cars', e); data.error = true; renderCars(); });

  SL.loadSettings().then(function (s) { data.settings = s || {}; renderServices(); renderHeroWa(); });
  SL.loadBranches().then(function (b) { data.branches = b; renderBranches(); });
})();
