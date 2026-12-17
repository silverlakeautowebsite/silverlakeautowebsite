// About page, about the company (no stock band, no WhatsApp buttons): the owner card, fixed story and "why us" text
// (js/i18n.js), the showroom photo and details, and the brand logos, each opening the stock page filtered to its brand
// (stock.html?brand=key). Only what is filled in is shown: no empty
// labels, and the brands section only when there is at least one brand.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var d = { brands: null, cars: null, carsFailed: false, loaded: false, photoReady: false };

  /* ---------- Icons of the "why us" cards ---------- */

  document.querySelectorAll('[data-icon]').forEach(function (el) { el.innerHTML = SL.ICONS[el.getAttribute('data-icon')] || ''; });

  /* ---------- Owner card: the photo's alt text follows the language ---------- */

  function renderOwner() { document.getElementById('about-owner-img').alt = t('about_owner_alt'); }

  /* ---------- Showroom photo and details ---------- */

  // The same photo as the first showroom slide on the home page. Waits at most PHOTO_WAIT ms for the settings file,
  // so an uploaded photo does not replace a stand-in that has just been shown.
  var PHOTO_WAIT = 1500;
  function renderPhoto() {
    if (!d.photoReady) return;
    var site = SL.data.site;
    var photo = site && site.hero && site.hero.length ? site.hero[0] : null;
    var el = document.getElementById('about-photo');
    var key = JSON.stringify(photo);
    if (el.getAttribute('data-key') === key && el.firstChild) {
      var img = el.querySelector('img');
      if (img) img.alt = t('dealer_alt');
      return;
    }
    el.setAttribute('data-key', key);
    el.innerHTML = SL.showroomPicture(photo, false, 'about-photo-img');
  }

  // Address, opening hours and the map, from the showroom row (branches table) and the settings file. Nothing filled in:
  // no details box at all.
  function renderDetails() {
    var info = SL.showroomInfo();
    var rows = '';
    if (has(info.address)) rows += '<li>' + SL.ICONS.pin + '<div><span class="label">' + esc(t('address')) + '</span><span>' + esc(info.address).replace(/\r?\n/g, '<br>') + '</span></div></li>';
    if (has(info.hours)) rows += '<li>' + SL.ICONS.clock + '<div><span class="label">' + esc(t('hours')) + '</span><span>' + esc(info.hours).replace(/\r?\n/g, '<br>') + '</span></div></li>';
    var btn = SL.actionBtn({ href: info.map, label: t('directions'), icon: 'pin', cls: 'btn-silver btn-sm', external: true });
    document.getElementById('about-info').innerHTML = (rows ? '<ul class="showroom-info">' + rows + '</ul>' : '') +
      (btn ? '<div class="showroom-actions">' + btn + '</div>' : '');

    var mapSrc = SL.mapEmbedUrl(SL.siteInfo().mapEmbed);
    var map = document.getElementById('about-map');
    if (mapSrc && map.getAttribute('data-src') !== mapSrc) {
      map.innerHTML = '<iframe src="' + esc(mapSrc) + '" loading="lazy" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>';
      map.setAttribute('data-src', mapSrc);
    }
    if (!mapSrc) { map.innerHTML = ''; map.removeAttribute('data-src'); }
    var ifr = map.querySelector('iframe');
    if (ifr) ifr.title = t('map_title');
    map.hidden = !mapSrc;
    map.classList.toggle('mt', !!(rows || btn));
    document.getElementById('about-details').hidden = !(rows || btn || mapSrc);
  }

  /* ---------- Brands: the admin brand list plus any brand an unsold car uses (as on the home page) ---------- */

  var brandKeyShown = null;
  function renderBrands() {
    if (d.brands === null || (d.cars === null && !d.carsFailed)) return;
    var brands = SL.mergeBrands(d.brands, d.cars || []);
    document.getElementById('about-brands').hidden = !brands.length;
    var key = t('about_brand_aria') + '#' + brands.map(function (b) { return b.key + '=' + b.logo; }).join('|');
    if (key === brandKeyShown) return;
    brandKeyShown = key;
    var list = document.getElementById('about-brand-list');
    list.innerHTML = brands.map(function (b) {
      var src = b.logo ? SL.photoUrl(b.logo) : '';
      return '<li class="bm-item"><a class="about-brand" href="stock.html?brand=' + encodeURIComponent(b.key) + '" data-brand="' + esc(b.key) + '" aria-label="' + esc(t('about_brand_aria', { brand: b.name })) + '">' +
        (src ? '<span class="bm-logo"><img src="' + esc(src) + '" alt="" data-brand-logo="' + esc(b.name) + '" decoding="async"></span>'
             : '<span>' + esc(b.name) + '</span>') +
        '</a></li>';
    }).join('');
    SL.fitStripLogos(list);
  }

  function renderAll() {
    renderOwner();
    renderPhoto();
    if (d.loaded) renderDetails();
    renderBrands();
  }

  renderAll();
  SL.onLang(renderAll);

  Promise.all([SL.loadSettings(), SL.loadShowroom()]).then(function () {
    d.loaded = true;
    renderAll();
    return SL.loadSiteFile().then(function () { d.photoReady = true; renderAll(); });
  });
  setTimeout(function () { d.photoReady = true; renderPhoto(); }, PHOTO_WAIT);

  SL.loadBrandList().then(function (list) { d.brands = list || []; renderBrands(); });
  SL.loadPublishedCars()
    .then(function (cars) { d.cars = cars.filter(function (c) { return !SL.isSold(c); }); renderBrands(); })
    .catch(function (e) { console.error('[SL] about cars', e); d.carsFailed = true; renderBrands(); });
})();
