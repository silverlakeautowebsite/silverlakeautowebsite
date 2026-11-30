// Contact page: WhatsApp enquiry form, branch numbers, email and social, branches.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t, has = SL.has;
  var cars = [];
  var loaded = false;
  var wantedCar = (new URLSearchParams(location.search).get('car') || '').trim();

  var f = {
    form: document.getElementById('contact-form'),
    name: document.getElementById('cf-name'),
    phone: document.getElementById('cf-phone'),
    car: document.getElementById('cf-car'),
    branch: document.getElementById('cf-branch'),
    message: document.getElementById('cf-message'),
    submit: document.getElementById('cf-submit-box'),
    note: document.getElementById('cf-note')
  };

  function branches() { return SL.data.branches || []; }

  function branchById(id) {
    var b = branches();
    for (var i = 0; i < b.length; i++) if (String(b[i].id) === id) return b[i];
    return null;
  }

  // The branch's own WhatsApp if a branch is chosen and has one, otherwise the main number.
  function targetNumber() {
    var b = branchById(f.branch.value);
    if (b && SL.waLink(b.whatsapp)) return b.whatsapp;
    return SL.mainContacts().wa;
  }

  /* ---------- Form ---------- */

  function renderSelects() {
    var carVal = f.car.value || '';
    var brVal = f.branch.value || '';
    if (!carVal && wantedCar) {
      cars.forEach(function (c) { if (c.slug === wantedCar) carVal = c.id; });
    }
    f.car.innerHTML = '<option value="">' + esc(t('f_any_car')) + '</option>' + cars.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === carVal ? ' selected' : '') + '>' + esc(SL.carFullName(c)) + '</option>';
    }).join('');

    var list = branches().filter(function (b) { return has(SL.pick(b, 'name')); });
    // The branch field only appears when there are branches to choose from.
    f.branch.closest('.field').hidden = !list.length;
    f.branch.innerHTML = '<option value="">' + esc(t('f_any_branch')) + '</option>' + list.map(function (b) {
      return '<option value="' + esc(b.id) + '"' + (String(b.id) === brVal ? ' selected' : '') + '>' + esc(SL.pick(b, 'name')) + '</option>';
    }).join('');
  }

  function renderSubmit() {
    var ok = loaded && (!!SL.waLink(SL.mainContacts().wa) ||
      branches().some(function (b) { return !!SL.waLink(b.whatsapp); }));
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

  function buildMessage() {
    var lines = [t('wa_general_msg'), '', t('f_name') + ': ' + f.name.value.trim(), t('f_phone') + ': ' + f.phone.value.trim()];
    var car = cars.filter(function (c) { return c.id === f.car.value; })[0];
    if (car) lines.push(t('f_car') + ': ' + SL.carFullName(car));
    var b = branchById(f.branch.value);
    if (b) lines.push(t('f_branch') + ': ' + SL.pick(b, 'name'));
    var msg = f.message.value.trim();
    if (msg) lines.push('', msg);
    return lines.join('\n');
  }

  f.form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!validate()) return;
    var link = SL.waLink(targetNumber(), buildMessage());
    if (!link) { renderSubmit(); return; }
    var w = window.open(link, '_blank', 'noopener');
    if (!w) location.href = link;
  });

  [f.name, f.phone].forEach(function (i) {
    i.addEventListener('input', function () { if (i.getAttribute('aria-invalid') === 'true') setError(i, ''); });
  });

  /* ---------- Side cards and branches ---------- */

  // Main number (site_settings.lead_phone / lead_whatsapp) shown above the branch numbers.
  function mainNumberHtml() {
    var c = SL.mainContacts();
    var wa = SL.waLink(c.wa, t('wa_general_msg'));
    var tel = SL.telLink(c.phone);
    if (!wa && !tel) return '';
    var shown = [];
    if (has(c.phone)) shown.push(SL.displayPhone(c.phone));
    if (has(c.wa) && SL.displayPhone(c.wa) !== shown[0]) shown.push(SL.displayPhone(c.wa));
    return '<ul class="number-list"><li class="main-number"><div><strong>' + esc(t('main_number')) + '</strong>' +
      shown.map(function (n) { return '<span class="number-big" dir="ltr">' + esc(n) + '</span>'; }).join('') + '</div>' +
      '<div class="number-actions">' +
        SL.actionBtn({ href: wa, label: t('whatsapp'), icon: 'wa', cls: 'btn-wa btn-sm', external: true }) +
        SL.actionBtn({ href: tel, label: t('call'), icon: 'phone', cls: 'btn-silver btn-sm' }) +
      '</div></li></ul>';
  }

  function renderSide() {
    var main = SL.mainContacts();
    // A branch row is only listed when it adds a number that differs from the main one.
    var list = branches().filter(function (b) {
      var tel = SL.telLink(b.phone), wa = SL.waLink(b.whatsapp);
      return (tel && tel !== SL.telLink(main.phone)) || (wa && wa !== SL.waLink(main.wa));
    });
    var numbers = mainNumberHtml() + (list.length
      ? '<ul class="number-list">' + list.map(function (b) {
          var tel = SL.telLink(b.phone);
          return '<li><div><strong>' + esc(SL.pick(b, 'name') || t('nav_branches')) + '</strong>' +
            (has(b.phone) ? '<span dir="ltr">' + esc(SL.displayPhone(b.phone)) + '</span>' : '') + '</div>' +
            '<div class="number-actions">' +
              SL.actionBtn({ href: SL.waLink(b.whatsapp, t('wa_general_msg')), label: t('whatsapp'), icon: 'wa', cls: 'btn-wa btn-sm', external: true }) +
              SL.actionBtn({ href: tel, label: t('call'), icon: 'phone', cls: 'btn-silver btn-sm' }) +
            '</div></li>';
        }).join('') + '</ul>'
      : '');
    document.getElementById('branch-numbers').innerHTML = numbers;
    document.getElementById('numbers-card').hidden = !numbers;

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
    var cards = SL.branchCards(branches());
    document.getElementById('branches-grid').innerHTML = cards;
    document.getElementById('branches').hidden = !cards;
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

  Promise.all([SL.loadSettings(), SL.loadBranches()]).then(function () { loaded = true; renderAll(); });
  SL.loadPublishedCars()
    .then(function (list) { cars = list.filter(function (c) { return c.status !== 'sold'; }); renderSelects(); })
    .catch(function (e) { console.error('[SL] contact cars', e); });
})();
