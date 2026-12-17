// News from CarNewsChina (data/news.json, refreshed every 3 hours by .github/workflows/news.yml, see scripts/news.mjs).
//   news.html            list: brand filter (news.html?brand=<key>), 24 cards at a time, "Show more"
//   news.html?id=<id>    one item: title, date, brand chips, summary, link to the full article, 3 more items
//                        (opened from a card without reloading; Back returns to the list with the same filter)
//   index.html           #news-strip: the 3 latest items, hidden when there are none
// Headlines and summaries are English and stay English in Arabic (marked dir="ltr" lang="en"); only labels change.
(function () {
  'use strict';
  var SL = window.SL;
  var esc = SL.esc, t = SL.t;
  var PAGE = 24, STRIP = 3, RELATED = 3;
  var FILE = 'data/news.json';
  var ID_RE = /^[0-9a-f]{6,40}$/, KEY_RE = /^[a-z0-9-]{1,60}$/;
  var NEWS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 5h13v13a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2Z"/><path d="M17 9h3v9a2 2 0 0 1-4 0"/><path d="M7.5 9h6M7.5 12.5h6M7.5 16h4"/></g></svg>';

  /* ---------- Data ---------- */

  // The file changes at most every 3 hours. "no-cache" makes the browser ask the server whether it changed (a small
  // 304 when not), and ?v= changes every 10 minutes for caches in between that ignore that.
  function loadNews() {
    var url = FILE + '?v=' + Math.floor(Date.now() / 6e5);
    return fetch(url, { cache: 'no-cache', credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function (e) { console.warn('[SL] news', e); return null; })
      .then(clean);
  }

  function clean(j) {
    var seen = {};
    var list = (j && Array.isArray(j.items) ? j.items : []).filter(function (it) {
      if (!it || typeof it.title !== 'string' || !it.title.trim() || !ID_RE.test(String(it.id)) || seen[it.id]) return false;
      var link = SL.safeUrl(it.link), at = Date.parse(it.date);
      if (!link || !(at > 0)) return false;
      seen[it.id] = 1;
      it.link = link;
      it.at = at;
      it.summary = typeof it.summary === 'string' ? it.summary : '';
      it.brands = (Array.isArray(it.brands) ? it.brands : []).filter(function (k) { return typeof k === 'string' && KEY_RE.test(k); });
      return true;
    });
    return list.sort(function (a, b) { return b.at - a.at; });
  }

  // Our brand list by key ({ name, logo }); a brand an item names that is not in our list is not shown.
  function brandMap(list) {
    var m = {};
    (list || []).forEach(function (b) { if (b && b.key) m[b.key] = b; });
    return m;
  }

  /* ---------- Pieces ---------- */

  // "17 Dec 2026" / "17 ديسمبر 2026", the day in Cairo.
  function fmtDate(at) {
    var d = new Date(at), p = { day: d.getUTCDate(), month: d.getUTCMonth() + 1, year: d.getUTCFullYear() };
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric', month: 'numeric', day: 'numeric' })
        .formatToParts(d).forEach(function (x) { if (p[x.type] !== undefined) p[x.type] = Number(x.value); });
    } catch (e) { /* UTC date */ }
    return p.day + ' ' + t('news_months').split(',')[p.month - 1] + ' ' + p.year;
  }

  function itemBrands(it, brands) {
    return it.brands.map(function (k) { return brands[k]; }).filter(Boolean)
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function itemUrl(it) { return 'news.html?id=' + encodeURIComponent(it.id); }
  function listUrl(brand) { return 'news.html' + (brand ? '?brand=' + encodeURIComponent(brand) : ''); }

  function logoTag(b) {
    var src = b.logo ? SL.photoUrl(b.logo) : '';
    return src ? '<span class="cc-logo"><img src="' + esc(src) + '" alt="' + esc(b.name) + '" data-brand-logo="' + esc(b.name) + '" decoding="async"></span>'
      : '<span class="nc-brand">' + esc(b.name) + '</span>';
  }

  // One short text card: brand logo (or a neutral news icon), date, title (3 lines), summary (2 lines).
  function card(it, brands) {
    var b = itemBrands(it, brands)[0];
    return '<a class="news-card" href="' + esc(itemUrl(it)) + '" data-id="' + esc(it.id) + '">' +
      '<span class="nc-top">' + (b ? logoTag(b) : '<span class="nc-icon">' + NEWS_ICON + '</span>') +
        '<time datetime="' + esc(new Date(it.at).toISOString()) + '">' + esc(fmtDate(it.at)) + '</time></span>' +
      '<h3 class="nc-title" dir="ltr" lang="en">' + esc(it.title) + '</h3>' +
      (it.summary ? '<p class="nc-sum" dir="ltr" lang="en">' + esc(it.summary) + '</p>' : '') +
      '</a>';
  }

  function cards(list, brands) { return list.map(function (it) { return card(it, brands); }).join(''); }

  function setMeta(title, description) {
    document.title = title;
    var m = document.querySelector('meta[name="description"]');
    if (m) m.setAttribute('content', description);
  }

  /* ---------- Home strip ---------- */

  function homeStrip() {
    var sec = document.getElementById('news-strip'), grid = document.getElementById('news-strip-grid');
    if (!sec || !grid) return;
    var items = null, brands = {};
    function render() {
      sec.hidden = !(items && items.length);
      grid.innerHTML = sec.hidden ? '' : cards(items.slice(0, STRIP), brands);
      SL.fitLogos(grid);
    }
    Promise.all([loadNews(), SL.loadBrandList().catch(function () { return []; })]).then(function (r) {
      items = r[0];
      brands = brandMap(r[1]);
      render();
    });
    SL.onLang(render);
  }

  /* ---------- News page ---------- */

  function newsPage() {
    var el = {
      hero: document.getElementById('news-hero'), list: document.getElementById('news-list-view'),
      notice: document.getElementById('news-notice'), filters: document.getElementById('news-filters'),
      chips: document.getElementById('news-brands'), grid: document.getElementById('news-grid'),
      more: document.getElementById('news-more'), detail: document.getElementById('news-detail')
    };
    var S = { items: null, brands: {}, shown: PAGE, gone: false };

    function query() {
      var p = new URLSearchParams(location.search);
      return { id: p.get('id') || '', brand: SL.brandKey(p.get('brand') || '') };
    }

    // Brands with at least one item, in our brand list's order (A to Z).
    function usedBrands() {
      var count = {};
      S.items.forEach(function (it) { it.brands.forEach(function (k) { if (S.brands[k]) count[k] = (count[k] || 0) + 1; }); });
      return Object.keys(count).map(function (k) { return S.brands[k]; })
        .sort(function (a, b) { return a.name.localeCompare(b.name); });
    }

    function render() {
      if (S.items === null) {
        el.grid.innerHTML = SL.stateBox('loading', t('loading'));
        return;
      }
      var q = query();
      if (q.id) {
        var it = S.items.filter(function (x) { return x.id === q.id; })[0];
        if (it) { renderDetail(it); return; }
        // An old link: the list, with a short note.
        S.gone = true;
        try { history.replaceState(null, '', listUrl(q.brand)); } catch (e) { /* ignore */ }
      }
      renderList(q.brand);
    }

    function renderList(brand) {
      el.hero.hidden = false;
      el.list.hidden = false;
      el.detail.hidden = true;
      el.detail.innerHTML = '';
      setMeta(t('news_title') + ' | ' + t('brand_name'), t('news_desc'));
      el.notice.hidden = !S.gone;
      el.notice.textContent = S.gone ? t('news_gone') : '';

      var used = usedBrands();
      if (brand && !used.some(function (b) { return b.key === brand; })) {
        brand = '';
        try { history.replaceState(history.state, '', listUrl('')); } catch (e) { /* ignore */ }
      }
      el.filters.hidden = !S.items.length || !used.length;
      el.chips.innerHTML = el.filters.hidden ? '' :
        '<button type="button" class="fchip' + (!brand ? ' on' : '') + '" data-brand="" aria-pressed="' + !brand + '">' + esc(t('all')) + '</button>' +
        used.map(function (b) {
          var on = b.key === brand;
          return '<button type="button" class="fchip news-fchip' + (on ? ' on' : '') + '" data-brand="' + esc(b.key) + '" aria-pressed="' + on + '"' +
            ' title="' + esc(b.name) + '">' + logoTag(b) + '</button>';
        }).join('');

      var list = brand ? S.items.filter(function (it) { return it.brands.indexOf(brand) >= 0; }) : S.items;
      if (!list.length) {
        el.grid.innerHTML = SL.stateBox('empty', t('news_empty'));
        el.more.hidden = true;
        return;
      }
      el.grid.innerHTML = cards(list.slice(0, S.shown), S.brands);
      el.more.hidden = list.length <= S.shown;
      SL.fitLogos(el.list);
    }

    function renderDetail(it) {
      var from = history.state && history.state.news === 'detail' ? history.state.from : '';
      var bs = itemBrands(it, S.brands);
      var related = S.items.filter(function (x) { return x !== it; });
      var same = related.filter(function (x) { return x.brands.some(function (k) { return it.brands.indexOf(k) >= 0 && S.brands[k]; }); });
      var more = same.concat(related.filter(function (x) { return same.indexOf(x) < 0; })).slice(0, RELATED);

      el.hero.hidden = true;
      el.list.hidden = true;
      el.detail.hidden = false;
      setMeta(it.title + ' | ' + t('brand_name'), it.summary || t('news_desc'));
      el.detail.innerHTML =
        '<nav class="crumbs"><a class="news-back" href="' + esc(listUrl(from)) + '">' + SL.ICONS.chevron + '<span>' + esc(t('news_back')) + '</span></a></nav>' +
        '<header class="news-head">' +
          '<p class="news-date"><time datetime="' + esc(new Date(it.at).toISOString()) + '">' + esc(fmtDate(it.at)) + '</time></p>' +
          '<h1 class="news-title" id="news-title" tabindex="-1" dir="ltr" lang="en">' + esc(it.title) + '</h1>' +
          (bs.length ? '<div class="chips news-chips">' + bs.map(function (b) {
            return '<a class="fchip news-chip" href="' + esc(listUrl(b.key)) + '" data-brand="' + esc(b.key) + '" aria-label="' + esc(t('news_brand_aria', { brand: b.name })) + '">' + esc(b.name) + '</a>';
          }).join('') + '</div>' : '') +
        '</header>' +
        (it.summary ? '<p class="news-summary" dir="ltr" lang="en">' + esc(it.summary) + '</p>' : '') +
        '<p class="news-actions"><a class="btn btn-primary news-read" href="' + esc(it.link) + '" target="_blank" rel="noopener nofollow">' + esc(t('news_read')) + '</a></p>' +
        '<p class="news-source">' + esc(t('news_source')) + '</p>' +
        (more.length ? '<section class="news-related" aria-labelledby="news-related-h"><h2 id="news-related-h">' + esc(t('news_more_h')) + '</h2>' +
          '<div class="news-grid">' + cards(more, S.brands) + '</div></section>' : '');
      SL.fitLogos(el.detail);
    }

    function plainClick(e) { return !(e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey); }

    // Same page, new address. From the list, the list's entry first keeps where it was (filter, cards shown, scroll)
    // and the item gets a new entry; from an item, the next item replaces it, so Back still leads to the list.
    function openItem(id) {
      var url = 'news.html?id=' + encodeURIComponent(id), cur = history.state || {}, q = query();
      var state = q.id ? { news: 'detail', from: cur.from || '', fromList: !!cur.fromList } : { news: 'detail', from: q.brand, fromList: true };
      try {
        if (q.id) history.replaceState(state, '', url);
        else {
          history.replaceState({ news: 'list', shown: S.shown, y: window.scrollY }, '', location.href);
          history.pushState(state, '', url);
        }
      } catch (e) { location.href = url; return; }
      S.gone = false;
      render();
      window.scrollTo(0, 0);
      var h = document.getElementById('news-title');
      if (h) h.focus({ preventScroll: true });
    }

    function openList(brand) {
      try { history.pushState({ news: 'list', shown: PAGE, y: 0 }, '', listUrl(brand)); } catch (e) { location.href = listUrl(brand); return; }
      S.shown = PAGE;
      S.gone = false;
      render();
      window.scrollTo(0, 0);
    }

    document.getElementById('main').addEventListener('click', function (e) {
      var a = e.target.closest('a.news-card');
      if (a && plainClick(e)) { e.preventDefault(); openItem(a.getAttribute('data-id')); return; }
      var chip = e.target.closest('a.news-chip');
      if (chip && plainClick(e)) { e.preventDefault(); openList(chip.getAttribute('data-brand')); return; }
      var back = e.target.closest('a.news-back');
      if (back && plainClick(e)) {
        e.preventDefault();
        // Came from the list on this page: really go back (filter, cards shown and scroll come back too).
        if (history.state && history.state.news === 'detail' && history.state.fromList) history.back();
        else openList((history.state && history.state.from) || '');
        return;
      }
      var f = e.target.closest('#news-brands .fchip');
      if (f) {
        S.shown = PAGE;
        S.gone = false;
        var k = f.getAttribute('data-brand');
        try { history.replaceState({ news: 'list', shown: PAGE, y: window.scrollY }, '', listUrl(k)); } catch (err) { /* ignore */ }
        render();
        var on = el.chips.querySelector('.fchip[data-brand="' + k + '"]');
        if (on) on.focus();
      }
    });

    el.more.addEventListener('click', function () {
      var first = S.shown;
      S.shown += PAGE;
      render();
      var next = el.grid.children[first];
      if (next) next.focus({ preventScroll: true });
    });

    window.addEventListener('popstate', function (e) {
      var st = e.state || {};
      S.gone = false;
      if (st.news === 'list') S.shown = st.shown || PAGE;
      render();
      if (st.news === 'list') window.scrollTo(0, st.y || 0);
      else window.scrollTo(0, 0);
    });

    SL.onLang(render);
    render();
    Promise.all([loadNews(), SL.loadBrandList().catch(function () { return []; })]).then(function (r) {
      S.items = r[0];
      S.brands = brandMap(r[1]);
      render();
    });
  }

  var page = document.body && document.body.getAttribute('data-page');
  if (page === 'news') newsPage();
  else homeStrip();

  window.SLNews = { loadNews: loadNews, card: card, fmtDate: fmtDate };
})();
