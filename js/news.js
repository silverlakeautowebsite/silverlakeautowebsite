// News from CarNewsChina, shown in full on our site under our marketing contract with them (data/news.json and
// data/news/<id>.json, refreshed every 3 hours by .github/workflows/news.yml, see scripts/news.mjs).
// Visitors are never sent to CarNewsChina's site: nothing here links there.
//   news.html            list: brand filter (news.html?brand=<key>), 24 cards at a time, "Show more"
//   news.html?id=<id>    the whole article: title, date, author, brand chips, main image, text, source line, 3 more
//                        (opened from a card without reloading; Back returns to the list with the same filter);
//                        an item without its article ("full": false) shows its summary in the same layout
//   index.html           #news-strip: the 3 latest items, hidden when there are none
// Headlines and articles are English and stay English in Arabic (marked dir="ltr" lang="en"); only labels change.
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
  function getJson(url) {
    return fetch(url + '?v=' + Math.floor(Date.now() / 6e5), { cache: 'no-cache', credentials: 'omit' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function loadNews() { return getJson(FILE).then(clean); }

  // One article file (data/news/<id>.json), or null when it is missing or not this item's.
  var articles = {};
  function loadArticle(id) {
    if (!articles[id]) {
      articles[id] = getJson('data/news/' + id + '.json').then(function (a) {
        return a && a.id === id && typeof a.html === 'string' && a.html.trim() ? a : null;
      });
    }
    return articles[id];
  }

  // A picture address we show: https, or this site's own (the test pages). Never data:, javascript: and the like.
  function imgSrc(u) {
    if (typeof u !== 'string' || !u.trim()) return '';
    try {
      var p = new URL(u.trim(), location.href);
      return p.protocol === 'https:' || p.origin === location.origin ? p.href : '';
    } catch (e) { return ''; }
  }

  function clean(j) {
    var seen = {};
    var list = (j && Array.isArray(j.items) ? j.items : []).filter(function (it) {
      if (!it || typeof it.title !== 'string' || !it.title.trim() || !ID_RE.test(String(it.id)) || seen[it.id]) return false;
      var at = Date.parse(it.date);
      if (!(at > 0)) return false;
      seen[it.id] = 1;
      it.image = imgSrc(it.image);
      it.full = it.full === true;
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

  // The picture of a card or an article ('' = none). It loads lazily and sends no Referer.
  function pictureTag(src, cls, eager) {
    return '<img class="' + cls + '" src="' + esc(src) + '" alt="" ' + (eager ? 'fetchpriority="high"' : 'loading="lazy"') +
      ' decoding="async" referrerpolicy="no-referrer">';
  }

  // One card: the article's picture (16/9) with the brand logo in a corner (a neutral placeholder without a picture),
  // then date, title (3 lines) and summary (2 lines).
  function card(it, brands) {
    var b = itemBrands(it, brands)[0];
    return '<a class="news-card" href="' + esc(itemUrl(it)) + '" data-id="' + esc(it.id) + '">' +
      '<span class="nc-media">' + (it.image ? pictureTag(it.image, 'nc-img') : '') +
        '<span class="nc-ph"' + (it.image ? ' hidden' : '') + '>' + NEWS_ICON + '</span>' +
        (b ? '<span class="nc-badge">' + logoTag(b) + '</span>' : '') + '</span>' +
      '<span class="nc-body">' +
        '<time datetime="' + esc(new Date(it.at).toISOString()) + '">' + esc(fmtDate(it.at)) + '</time>' +
        '<h3 class="nc-title" dir="ltr" lang="en">' + esc(it.title) + '</h3>' +
        (it.summary ? '<p class="nc-sum" dir="ltr" lang="en">' + esc(it.summary) + '</p>' : '') +
      '</span></a>';
  }

  function cards(list, brands) { return list.map(function (it) { return card(it, brands); }).join(''); }

  // A picture that does not load gives way to the placeholder (card) or goes away (article), never a broken image.
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    if (img.classList.contains('nc-img')) {
      var ph = img.parentNode && img.parentNode.querySelector('.nc-ph');
      if (ph) ph.hidden = false;
      img.remove();
    } else if (img.closest && img.closest('.news-hero-img, .news-body')) {
      var fig = img.closest('.news-hero-img');
      if (fig) fig.remove(); else img.remove();
    }
  }, true);

  // The article's HTML (already cleaned by scripts/news.mjs) checked again here with the same allow-list: only these
  // tags, no attributes but picture size and table spans, pictures https only, and links only to news.html?id=<id>.
  var A_TAGS = { p: 1, h2: 1, h3: 1, h4: 1, ul: 1, ol: 1, li: 1, strong: 1, em: 1, b: 1, i: 1, blockquote: 1, figure: 1, figcaption: 1,
    table: 1, thead: 1, tbody: 1, tr: 1, th: 1, td: 1 };
  var A_DROP = /^(script|style|iframe|frame|frameset|object|embed|form|input|button|select|textarea|svg|math|template|link|meta|base|noscript|video|audio|canvas)$/;
  function articleHtml(html) {
    var root;
    try { root = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html').body.firstChild; }  // inert: nothing runs or loads
    catch (e) { return ''; }
    function walk(n) {
      if (n.nodeType === 3) return esc(n.textContent);
      if (n.nodeType !== 1) return '';
      var tag = n.tagName.toLowerCase();
      if (A_DROP.test(tag)) return '';
      if (tag === 'br') return '<br>';
      if (tag === 'img') {
        var src = imgSrc(n.getAttribute('src'));
        if (!src) return '';
        var size = ['width', 'height'].map(function (a) { var v = n.getAttribute(a); return /^\d{1,5}$/.test(v || '') ? ' ' + a + '="' + v + '"' : ''; }).join('');
        return '<img src="' + esc(src) + '" alt="' + esc(n.getAttribute('alt') || '') + '"' + size + ' loading="lazy" decoding="async" referrerpolicy="no-referrer">';
      }
      var inner = Array.prototype.map.call(n.childNodes, walk).join('');
      if (tag === 'a') {
        var m = /^news\.html\?id=([0-9a-f]{6,40})$/.exec(n.getAttribute('href') || '');
        return m ? '<a class="news-link" href="news.html?id=' + m[1] + '" data-id="' + m[1] + '">' + inner + '</a>' : inner;
      }
      if (!A_TAGS[tag]) return inner;
      var attrs = tag === 'td' || tag === 'th' ? ['colspan', 'rowspan'].map(function (a) { var v = n.getAttribute(a); return /^\d{1,2}$/.test(v || '') ? ' ' + a + '="' + v + '"' : ''; }).join('') : '';
      var out = '<' + tag + attrs + '>' + inner + '</' + tag + '>';
      return tag === 'table' ? '<div class="news-table">' + out + '</div>' : out;
    }
    return walk(root);
  }

  function setMeta(title, description, image) {
    document.title = title;
    var set = function (sel, v) { var m = document.querySelector(sel); if (m) m.setAttribute('content', v); };
    set('meta[name="description"]', description);
    set('meta[property="og:title"]', title);
    set('meta[property="og:description"]', description);
    set('meta[property="og:image"]', image || new URL('assets/logo.jpg', location.href).href);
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
      setMeta(it.title + ' | ' + t('brand_name'), it.summary || t('news_desc'), it.image);
      var summary = it.summary ? '<p>' + esc(it.summary) + '</p>' : '';
      el.detail.innerHTML =
        '<nav class="crumbs"><a class="news-back" href="' + esc(listUrl(from)) + '">' + SL.ICONS.chevron + '<span>' + esc(t('news_back')) + '</span></a></nav>' +
        '<header class="news-head">' +
          '<p class="news-date"><time datetime="' + esc(new Date(it.at).toISOString()) + '">' + esc(fmtDate(it.at)) + '</time>' +
            '<span class="news-author" hidden></span></p>' +
          '<h1 class="news-title" id="news-title" tabindex="-1" dir="ltr" lang="en">' + esc(it.title) + '</h1>' +
          (bs.length ? '<div class="chips news-chips">' + bs.map(function (b) {
            return '<a class="fchip news-chip" href="' + esc(listUrl(b.key)) + '" data-brand="' + esc(b.key) + '" aria-label="' + esc(t('news_brand_aria', { brand: b.name })) + '">' + esc(b.name) + '</a>';
          }).join('') + '</div>' : '') +
        '</header>' +
        (it.image ? '<figure class="news-hero-img">' + pictureTag(it.image, '', true) + '</figure>' : '') +
        '<div class="news-body' + (it.full ? ' is-loading' : ' is-summary') + '" id="news-body" dir="ltr" lang="en" data-id="' + esc(it.id) + '">' +
          (it.full ? SL.stateBox('loading', t('loading')) : summary) + '</div>' +
        '<p class="news-source">' + esc(t('news_source')) + '</p>' +
        (more.length ? '<section class="news-related" aria-labelledby="news-related-h"><h2 id="news-related-h">' + esc(t('news_more_h')) + '</h2>' +
          '<div class="news-grid">' + cards(more, S.brands) + '</div></section>' : '');
      SL.fitLogos(el.detail);
      if (!it.full) return;
      // The whole article; if its file is missing, the summary (still no outside link).
      loadArticle(it.id).then(function (a) {
        var body = document.getElementById('news-body');
        if (!body || body.getAttribute('data-id') !== it.id) return;   // another item is open by now
        var html = a ? articleHtml(a.html) : '';
        body.innerHTML = html || summary;
        body.className = 'news-body' + (html ? ' is-full' : ' is-summary');
        if (a && typeof a.author === 'string' && a.author.trim()) {
          var au = el.detail.querySelector('.news-author');
          au.textContent = t('news_by', { name: a.author.trim().slice(0, 80) });
          au.hidden = false;
        }
        var pic = a && imgSrc(a.image);
        if (pic && !it.image) {
          var fig = document.createElement('figure');
          fig.className = 'news-hero-img';
          fig.innerHTML = pictureTag(pic, '', true);
          body.parentNode.insertBefore(fig, body);
          setMeta(document.title, it.summary || t('news_desc'), pic);
        }
      });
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
      var a = e.target.closest('a.news-card, a.news-link');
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
