// Branch helpers (shared with the home page) and the contact page.
(function () {
  'use strict';
  var SL = window.SL;

  function loadBranches() {
    if (!SL.sb) return Promise.resolve([]);
    return SL.sb.from('branches').select('*').order('sort_order', { ascending: true })
      .then(function (r) {
        if (r.error) throw r.error;
        return r.data || [];
      })
      .catch(function (e) {
        console.error('[SL] branches', e);
        return [];
      });
  }

  function multiline(s) {
    return SL.esc(s).replace(/\r?\n/g, '<br>');
  }

  function branchCard(b, opts) {
    opts = opts || {};
    var name = SL.pick(b, 'name');
    var address = SL.pick(b, 'address');
    var hours = SL.pick(b, 'hours');
    var map = SL.safeUrl(b.map_url);
    var tel = SL.telLink(b.phone);
    var wa = SL.waLink(b.whatsapp, SL.t('wa_general_msg'));
    if (!SL.has(name) && !SL.has(address) && !map && !tel && !wa) return '';

    var rows = '';
    if (SL.has(address)) rows += '<li>' + SL.ICONS.pin + '<div><span class="label">' + SL.esc(SL.t('address')) + '</span><span>' + multiline(address) + '</span></div></li>';
    if (SL.has(hours)) rows += '<li>' + SL.ICONS.clock + '<div><span class="label">' + SL.esc(SL.t('hours')) + '</span><span>' + multiline(hours) + '</span></div></li>';
    if (tel && !opts.compact) rows += '<li>' + SL.ICONS.phone + '<div><span class="label">' + SL.esc(SL.t('call')) + '</span><a href="' + SL.esc(tel) + '" dir="ltr">' + SL.esc(b.phone) + '</a></div></li>';

    var actions = '';
    if (map) actions += '<a class="btn btn-ghost btn-sm" href="' + SL.esc(map) + '" target="_blank" rel="noopener">' + SL.ICONS.pin + '<span>' + SL.esc(SL.t('open_map')) + '</span></a>';
    if (tel) actions += '<a class="btn btn-ghost btn-sm" href="' + SL.esc(tel) + '">' + SL.ICONS.phone + '<span>' + SL.esc(SL.t('call')) + '</span></a>';
    if (wa) actions += '<a class="btn btn-wa btn-sm" href="' + SL.esc(wa) + '" target="_blank" rel="noopener">' + SL.ICONS.wa + '<span>' + SL.esc(SL.t('whatsapp')) + '</span></a>';

    return '<article class="branch-card">' +
      (SL.has(name) ? '<h3>' + SL.esc(name) + '</h3>' : '') +
      (rows ? '<ul class="branch-info">' + rows + '</ul>' : '') +
      (actions ? '<div class="branch-actions">' + actions + '</div>' : '') +
    '</article>';
  }

  SL.loadBranches = loadBranches;
  SL.branchCard = branchCard;

  if (document.body.getAttribute('data-page') !== 'contact') return;

  /* ---------- Contact page ---------- */

  var data = { branches: null, settings: null };

  function renderDirect() {
    var el = document.getElementById('contact-direct');
    var s = data.settings;
    if (!s) { el.innerHTML = ''; return; }
    var wa = SL.waLink(s.lead_whatsapp, SL.t('wa_general_msg'));
    var mail = SL.mailLink(s.email);
    var socials = SL.socialLinks(s);
    var html = '';
    if (wa) html += '<a class="contact-tile" href="' + SL.esc(wa) + '" target="_blank" rel="noopener">' + SL.ICONS.wa + '<span><strong>' + SL.esc(SL.t('whatsapp')) + '</strong><small dir="ltr">+' + SL.esc(String(s.lead_whatsapp).replace(/\D/g, '')) + '</small></span></a>';
    if (mail) html += '<a class="contact-tile" href="' + SL.esc(mail) + '">' + SL.ICONS.mail + '<span><strong>' + SL.esc(SL.t('email')) + '</strong><small dir="ltr">' + SL.esc(s.email) + '</small></span></a>';
    if (socials) html += '<div class="contact-tile contact-social"><span><strong>' + SL.esc(SL.t('follow_us')) + '</strong></span><div class="socials">' + socials + '</div></div>';
    el.innerHTML = html;
    el.hidden = !html;
  }

  function renderBranchList() {
    var el = document.getElementById('contact-branches');
    if (data.branches === null) { el.innerHTML = SL.stateBox('loading', SL.t('loading')); return; }
    var html = data.branches.map(function (b) { return branchCard(b); }).join('');
    el.innerHTML = html || '';
    document.getElementById('branches-head').hidden = !html;
    renderEmpty();
  }

  function renderEmpty() {
    var el = document.getElementById('contact-empty');
    if (data.branches === null || data.settings === null) { el.innerHTML = ''; return; }
    var nothing = !document.getElementById('contact-branches').innerHTML && document.getElementById('contact-direct').hidden;
    el.innerHTML = nothing ? SL.stateBox('empty', SL.t('no_contact')) : '';
  }

  function renderAll() { renderDirect(); renderBranchList(); }

  renderBranchList();
  SL.onLang(renderAll);
  SL.loadSettings().then(function (s) { data.settings = s || {}; renderDirect(); renderEmpty(); });
  loadBranches().then(function (b) { data.branches = b; renderBranchList(); });
})();
