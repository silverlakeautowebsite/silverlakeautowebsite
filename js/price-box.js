// Car page: "Ask for today's price" (and "Ask about similar cars" on a sold car) opens a small box for name and mobile number. On Continue the enquiry is kept in the
// CRM (public.submit_lead, source website_car, the only thing visitors may call) and WhatsApp opens with the usual message.
// It never blocks the visitor and never shows a CRM error: a failed or slow save (1.5 s at most) still opens WhatsApp,
// and "Skip, open WhatsApp" is always there. Without this script the button is a plain WhatsApp link, as before.
// The name and number are remembered on this device only (localStorage) to fill the box in next time.
(function () {
  'use strict';
  var SL = window.SL;
  if (!SL) return;
  var esc = SL.esc, t = SL.t;
  var KEY = 'sl_price_box';
  var box = null, cur = null, sending = false;

  // Egyptian mobiles only, as 01XXXXXXXXX: Arabic digits, spaces, dashes, +20 / 0020 / 20 are fine. '' when not valid.
  function egMobile(raw) {
    var s = String(raw || '').trim();
    if (!s || s.length > 25 || /[^0-9٠-٩۰-۹+()\s.\-]/.test(s)) return '';
    s = s.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
         .replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x6F0); });
    var d = s.replace(/\D/g, '');
    if (/^0020/.test(d)) d = '0' + d.slice(4);
    else if (/^20\d{10}$/.test(d)) d = '0' + d.slice(2);
    else if (/^1\d{9}$/.test(d)) d = '0' + d;
    return /^01[0125]\d{8}$/.test(d) ? d : '';
  }

  function remembered() {
    try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
  }
  function remember(name, phone) {
    try { localStorage.setItem(KEY, JSON.stringify({ name: name, phone: phone })); } catch (e) { /* storage blocked: fine */ }
  }

  function el(id) { return document.getElementById(id); }

  // Built once, on the first click. A closed <dialog> takes no space, so nothing on the page moves.
  function build() {
    box = document.createElement('dialog');
    box.className = 'lead-dialog';
    box.id = 'price-box';
    box.setAttribute('aria-labelledby', 'pb-title');
    box.setAttribute('aria-describedby', 'pb-hint');
    box.innerHTML =
      '<form class="lead-box" id="pb-form" novalidate>' +
        '<div class="lead-head"><h2 id="pb-title"></h2>' +
          '<button type="button" class="icon-btn round-btn" id="pb-close">' + SL.ICONS.close + '</button></div>' +
        '<p class="lead-car" id="pb-car"></p>' +
        '<p class="lead-hint" id="pb-hint"></p>' +
        '<label class="lead-field" for="pb-name"><span id="pb-name-l"></span>' +
          '<input type="text" id="pb-name" name="name" autocomplete="name" maxlength="80" required></label>' +
        '<p class="lead-err" id="pb-name-err" hidden></p>' +
        '<label class="lead-field" for="pb-phone"><span id="pb-phone-l"></span>' +
          '<input type="tel" id="pb-phone" name="phone" autocomplete="tel" inputmode="tel" dir="ltr" maxlength="25" placeholder="010 1234 5678" required></label>' +
        '<p class="lead-err" id="pb-phone-err" hidden></p>' +
        // The same hidden box as the contact form: people never see or fill it, robots do.
        '<div aria-hidden="true" style="position:absolute;top:-9999px;left:0;width:1px;height:1px;overflow:hidden;opacity:0"><label>Website <input type="text" id="pb-website" name="website" tabindex="-1" autocomplete="off"></label></div>' +
        '<button type="submit" class="btn btn-wa btn-block" id="pb-send">' + SL.ICONS.wa + '<span id="pb-send-l"></span></button>' +
        '<p class="lead-skip"><a id="pb-skip" href="#" target="_blank" rel="noopener"></a></p>' +
        '<p class="lead-note" id="pb-note"></p>' +
      '</form>';
    document.body.appendChild(box);
    el('pb-form').addEventListener('submit', send);
    el('pb-close').addEventListener('click', function () { box.close(); });
    el('pb-skip').addEventListener('click', function () { setTimeout(function () { box.close(); }, 0); });
    box.addEventListener('click', function (e) { if (e.target === box) box.close(); });   // a tap outside the box
    box.addEventListener('close', function () {
      sending = false;
      if (cur && cur.trigger && cur.trigger.isConnected && (document.activeElement === document.body || !document.activeElement)) {
        try { cur.trigger.focus({ preventScroll: true }); } catch (e) { /* gone */ }
      }
    });
    ['pb-name', 'pb-phone'].forEach(function (id) {
      el(id).addEventListener('input', function () { if (el(id).getAttribute('aria-invalid') === 'true') setError(id, ''); });
    });
    SL.onLang(function () { if (box.open) words(); });
  }

  // Every word in the box, in the page language (redrawn when the language changes while it is open).
  function words() {
    el('pb-title').textContent = t(cur.similar ? 'ask_similar' : 'pb_title');
    el('pb-close').setAttribute('aria-label', t('close'));
    el('pb-car').textContent = cur.car;
    el('pb-hint').textContent = t(cur.similar ? 'pb_hint_similar' : 'pb_hint');
    el('pb-name-l').textContent = t('pb_name');
    el('pb-phone-l').textContent = t('pb_phone');
    el('pb-send-l').textContent = t('pb_send');
    el('pb-skip').textContent = t('pb_skip');
    el('pb-skip').href = cur.href;
    el('pb-note').textContent = t('pb_note');
    ['pb-name', 'pb-phone'].forEach(function (id) { var k = el(id).getAttribute('data-err'); if (k) setError(id, k); });
  }

  function setError(id, key) {
    var input = el(id), err = el(id + '-err');
    err.textContent = key ? t(key) : '';
    err.hidden = !key;
    input.setAttribute('aria-invalid', key ? 'true' : 'false');
    if (key) { input.setAttribute('aria-describedby', err.id); input.setAttribute('data-err', key); }
    else { input.removeAttribute('aria-describedby'); input.removeAttribute('data-err'); }
  }

  // o: { car: 'Brand Model Trim Year – Colour', href: the usual WhatsApp link, trigger: the button pressed, similar: a sold car }
  function open(o) {
    if (!box) build();
    cur = o;
    sending = false;
    var me = remembered();
    var name = el('pb-name'), phone = el('pb-phone');
    if (!name.value && me.name) name.value = String(me.name).slice(0, 80);
    if (!phone.value && me.phone) phone.value = String(me.phone).slice(0, 25);
    setError('pb-name', ''); setError('pb-phone', '');
    el('pb-send').disabled = false;
    words();
    if (typeof box.showModal === 'function') box.showModal(); else box.setAttribute('open', '');
    (!name.value ? name : !egMobile(phone.value) ? phone : el('pb-send')).focus();
  }

  // Keeps the enquiry in the CRM. Resolves when saved, failed, or after 1.5 s; never rejects.
  function save(name, phone) {
    var trap = el('pb-website');
    if (!SL.sb || (trap && trap.value)) return Promise.resolve();   // robots fill the hidden box: nothing is sent
    try {
      var call = SL.sb.rpc('submit_lead', {
        p_name: name, p_phone: phone, p_car_interest: (cur.car || '').slice(0, 160) || null,
        p_notes: cur.similar ? 'Asked about similar cars (this one is sold).' : null,
        p_source: 'website_car', p_language: SL.lang() === 'ar' ? 'ar' : 'en', p_website: ''
      });
      var done = function () {};
      return Promise.race([Promise.resolve(call).then(done, done), new Promise(function (r) { setTimeout(r, 1500); })]);
    } catch (err) { return Promise.resolve(); }
  }

  function send(e) {
    e.preventDefault();
    if (sending) return;
    var name = el('pb-name').value.trim().replace(/\s+/g, ' '), phone = egMobile(el('pb-phone').value);
    var nameBad = name.length < 2 || name.length > 80;
    setError('pb-name', nameBad ? 'f_err_name' : '');
    setError('pb-phone', phone ? '' : 'pb_err_phone');
    if (nameBad) { el('pb-name').focus(); return; }
    if (!phone) { el('pb-phone').focus(); return; }
    sending = true;
    el('pb-send').disabled = true;
    remember(name, el('pb-phone').value.trim());
    var saving = save(name, phone);
    // Opened straight from the tap (so no pop-up blocker); "noopener" is not passed because it makes the result null.
    var w = window.open(cur.href, '_blank');
    if (w) { try { w.opener = null; } catch (x) { /* other origin */ } box.close(); return; }
    // No new tab (blocked, or an in-app browser): this page goes to WhatsApp once the save has had its moment.
    saving.then(function () { location.href = cur.href; });
  }

  SL.priceBox = { open: open, egMobile: egMobile };
})();
