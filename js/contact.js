// Contact page: WhatsApp enquiry form, showroom details, email and social.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t;
  var cars = [];
  var loaded = false;
  var wantedCar = (new URLSearchParams(location.search).get('car') || '').trim();

  // Payment options: value stored in the select, label key for both languages.
  var PAYMENTS = [['cash', 'pay_cash'], ['finance', 'pay_finance'], ['unsure', 'pay_unsure']];

  var f = {
    form: document.getElementById('contact-form'),
    name: document.getElementById('cf-name'),
    phone: document.getElementById('cf-phone'),
    car: document.getElementById('cf-car'),
    payment: document.getElementById('cf-payment'),
    message: document.getElementById('cf-message'),
    submit: document.getElementById('cf-submit-box'),
    note: document.getElementById('cf-note')
  };

  /* ---------- Form (only Name and Phone are required) ---------- */

  function renderSelects() {
    var carVal = f.car.value || '';
    if (!carVal && wantedCar) {
      cars.forEach(function (c) { if (c.slug === wantedCar) carVal = c.id; });
    }
    f.car.innerHTML = '<option value="">' + esc(t('f_any_car')) + '</option>' + cars.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === carVal ? ' selected' : '') + '>' + esc(SL.carFullName(c)) + '</option>';
    }).join('');

    var payVal = f.payment.value || '';
    f.payment.innerHTML = '<option value="">' + esc(t('f_pick')) + '</option>' + PAYMENTS.map(function (p) {
      return '<option value="' + p[0] + '"' + (p[0] === payVal ? ' selected' : '') + '>' + esc(t(p[1])) + '</option>';
    }).join('');
  }

  function renderSubmit() {
    var ok = loaded && !!SL.waLink(SL.mainContacts().wa);
    f.submit.innerHTML = ok
      ? '<button type="submit" class="btn btn-wa btn-block">' + SL.ICONS.wa + '<span>' + esc(t('whatsapp')) + '</span></button>'
      : '';
    f.note.textContent = ok ? t('f_note') : (loaded ? t('f_no_number') : '');
  }

  function setError(input, key) {
    var err = document.getElementById(input.id + '-err');
    err.textContent = key ? t(key) : '';
    err.hidden = !key;
    input.setAttribute('aria-invalid', key ? 'true' : 'false');
    if (key) input.setAttribute('aria-describedby', err.id); else input.removeAttribute('aria-describedby');
  }

  function validate() {
    var name = f.name.value.trim();
    var digits = f.phone.value.replace(/\D/g, '');
    var nameBad = name.length < 2;
    var phoneBad = digits.length < 7 || digits.length > 15 || /[^\d\s+()\-]/.test(f.phone.value);
    setError(f.name, nameBad ? 'f_err_name' : '');
    setError(f.phone, phoneBad ? 'f_err_phone' : '');
    if (nameBad) f.name.focus(); else if (phoneBad) f.phone.focus();
    return !nameBad && !phoneBad;
  }

  // Every filled field goes into the WhatsApp message; empty optional fields are left out.
  function buildMessage() {
    var lines = [t('wa_general_msg'), '', t('f_name') + ': ' + f.name.value.trim(), t('f_phone') + ': ' + f.phone.value.trim()];
    var car = cars.filter(function (c) { return c.id === f.car.value; })[0];
    if (car) lines.push(t('f_car_label') + ': ' + SL.carFullName(car));
    var pay = PAYMENTS.filter(function (p) { return p[0] === f.payment.value; })[0];
    if (pay) lines.push(t('f_payment_label') + ': ' + t(pay[1]));
    var msg = f.message.value.trim();
    if (msg) lines.push('', msg);
    return lines.join('\n');
  }

  // Also keeps the enquiry in the CRM (public.submit_lead, the only thing visitors may call). It never blocks the visitor
  // and never shows an error: whatever happens, WhatsApp opens as before. Resolves when saved, failed, or after 1.5 s.
  function saveLead() {
    var trap = document.getElementById('cf-website');
    if (!SL.sb || (trap && trap.value)) return Promise.resolve();   // robots fill the hidden box: nothing is sent
    var car = cars.filter(function (c) { return c.id === f.car.value; })[0];
    var pay = PAYMENTS.filter(function (p) { return p[0] === f.payment.value; })[0];
    var notes = [pay ? t('f_payment_label') + ': ' + t(pay[1]) : '', f.message.value.trim()].filter(Boolean).join('\n').slice(0, 1000);
    try {
      var call = SL.sb.rpc('submit_lead', {
        p_name: f.name.value.trim().slice(0, 80),
        p_phone: f.phone.value.trim(),
        p_car_interest: car ? SL.carFullName(car) : null,
        p_notes: notes || null,
        p_source: wantedCar ? 'website_car' : 'website_contact',
        p_language: SL.lang() === 'ar' ? 'ar' : 'en',
        p_website: ''
      });
      var done = function () {};
      return Promise.race([Promise.resolve(call).then(done, done), new Promise(function (r) { setTimeout(r, 1500); })]);
    } catch (err) { return Promise.resolve(); }
  }

  f.form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!validate()) return;
    var link = SL.waLink(SL.mainContacts().wa, buildMessage());
    if (!link) { renderSubmit(); return; }
    var saving = saveLead();
    // A new tab, opened in the same tap (so pop-up blockers allow it); this page stays and the CRM save finishes here
    // (up to 1.5 s). "noopener" is not passed: with it the browser returns null even when the tab opened, which used to
    // send this page to WhatsApp as well.
    var w = window.open(link, '_blank');
    if (w) { try { w.opener = null; } catch (x) { /* other origin */ } return; }
    // No new tab at all (blocked, or an in-app browser): this page goes to WhatsApp once the save has had its moment.
    saving.then(function () { location.href = link; });
  });

  [f.name, f.phone].forEach(function (i) {
    i.addEventListener('input', function () { if (i.getAttribute('aria-invalid') === 'true') setError(i, ''); });
  });

  /* ---------- Side cards: showroom details, email and social ---------- */

  function renderSide() {
    var details = SL.showroomDetails();
    var name = SL.showroomInfo().name;
    document.getElementById('showroom-title').textContent = name ? t('showroom_name', { name: name }) : t('showroom_title_c');
    document.getElementById('showroom-details').innerHTML = details;
    document.getElementById('showroom-card').hidden = !details;

    // Map: only the checked https Google Maps embed address is used, never pasted HTML. No link = no map card.
    var mapSrc = SL.mapEmbedUrl(SL.siteInfo().mapEmbed);
    var frame = document.getElementById('map-frame');
    if (mapSrc && frame.getAttribute('data-src') !== mapSrc) {
      frame.innerHTML = '<iframe src="' + esc(mapSrc) + '" loading="lazy" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>';
      frame.setAttribute('data-src', mapSrc);
    }
    if (!mapSrc) { frame.innerHTML = ''; frame.removeAttribute('data-src'); }
    var ifr = frame.querySelector('iframe');
    if (ifr) ifr.title = t('map_title');
    document.getElementById('map-card').hidden = !mapSrc;

    var s = SL.data.settings || {};
    var mail = SL.mailLink(s.email);
    var social = SL.socialLinks(s);
    document.getElementById('contact-email').innerHTML = mail
      ? '<a class="email-link" href="' + esc(mail) + '">' + SL.ICONS.mail + '<span dir="ltr">' + esc(s.email) + '</span></a>' : '';
    document.getElementById('email-title').hidden = !mail;
    document.getElementById('contact-social').innerHTML = social;
    document.getElementById('social-title').hidden = !social;
    document.getElementById('social-title').classList.toggle('mt', !!mail);
    document.getElementById('email-card').hidden = !mail && !social;
  }

  function renderAll() {
    renderSelects();
    renderSubmit();
    if (loaded) renderSide();
    // Re-translate any visible validation messages.
    [f.name, f.phone].forEach(function (i) {
      if (i.getAttribute('aria-invalid') === 'true') setError(i, i === f.name ? 'f_err_name' : 'f_err_phone');
    });
  }

  renderAll();
  SL.onLang(renderAll);

  // The settings file (map, extra numbers) is optional: the page shows the database values first and adds it when it arrives.
  Promise.all([SL.loadSettings(), SL.loadShowroom()]).then(function () {
    loaded = true;
    renderAll();
    return SL.loadSiteFile().then(function () { renderAll(); });
  });
  SL.loadPublishedCars()
    .then(function (list) { cars = list.filter(function (c) { return c.status !== 'sold'; }); renderSelects(); })
    .catch(function (e) { console.error('[SL] contact cars', e); });
})();
