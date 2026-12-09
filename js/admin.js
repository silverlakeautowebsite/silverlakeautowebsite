// Admin panel, served from /admin/ (admin/index.html). Site files are one folder up: see SITE_ROOT.
// Stage 1: sign in and sign out only. Nothing is written to the database yet.
(function () {
  'use strict';

  var C = window.SL_CONFIG;
  var SITE_ROOT = '../';          // admin/index.html -> site root, for assets/ paths and public page links
  var DB_MS = 20000;              // time limit for every network call

  var app = document.getElementById('app');
  var signoutBtn = document.getElementById('signout');

  var sb = null;
  try {
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sl_admin_auth' }
    });
  } catch (e) {
    console.error('[admin] Supabase client failed to start', e);
  }

  /* ---------- Helpers ---------- */

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }

  // Rejects with a 'timeout' error when the call takes longer than ms.
  function withTimeout(p, ms) {
    var timer;
    return Promise.race([
      p,
      new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error('timeout')); }, ms || DB_MS); })
    ]).finally(function () { clearTimeout(timer); });
  }

  // Plain words for any failure; never a technical error.
  function friendly(err) {
    var m = String((err && (err.message || err.error_description)) || '').toLowerCase();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You are offline. Check the internet and try again.';
    if (m === 'timeout') return 'This is taking too long. Check the internet and try again.';
    if (m.indexOf('invalid login') >= 0 || m.indexOf('invalid credentials') >= 0) return 'Wrong email or password. Please try again.';
    if (m.indexOf('email not confirmed') >= 0) return 'This account is not confirmed yet.';
    if (m.indexOf('failed to fetch') >= 0 || m.indexOf('network') >= 0) return 'Cannot reach the server. Check the internet and try again.';
    return 'Something went wrong. Please try again.';
  }

  /* ---------- Views ---------- */

  function showLogin(msg) {
    signoutBtn.hidden = true;
    app.innerHTML =
      '<section class="ad-card ad-login">' +
        '<h1>Sign in</h1>' +
        '<p class="ad-hint">Only for SilverLake Auto staff.</p>' +
        '<form id="login-form" novalidate>' +
          '<label class="ad-field"><span>Email</span>' +
            '<input type="email" id="login-email" autocomplete="username" inputmode="email" required></label>' +
          '<label class="ad-field"><span>Password</span>' +
            '<input type="password" id="login-pass" autocomplete="current-password" required></label>' +
          '<p class="ad-error" id="login-error" role="alert"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</p>' +
          '<button type="submit" class="btn btn-wa ad-big" id="login-btn">Sign in</button>' +
        '</form>' +
      '</section>';

    var form = document.getElementById('login-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = document.getElementById('login-email').value.trim();
      var pass = document.getElementById('login-pass').value;
      var errEl = document.getElementById('login-error');
      var btn = document.getElementById('login-btn');
      if (!email || !pass) {
        errEl.textContent = 'Please type your email and password.';
        errEl.hidden = false;
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      errEl.hidden = true;
      withTimeout(sb.auth.signInWithPassword({ email: email, password: pass }))
        .then(function (r) {
          if (r.error) throw r.error;
          showHome(r.data.user);
        })
        .catch(function (err) {
          errEl.textContent = friendly(err);
          errEl.hidden = false;
          btn.disabled = false;
          btn.textContent = 'Sign in';
        });
    });
  }

  function showHome(user) {
    signoutBtn.hidden = false;
    app.innerHTML =
      '<section class="ad-card">' +
        '<h1>You are signed in</h1>' +
        '<p class="ad-hint">Signed in as ' + esc(user && user.email) + '. The car list is coming in the next step.</p>' +
        '<p><a class="btn btn-ghost" href="' + SITE_ROOT + 'index.html" target="_blank" rel="noopener">Open the website</a></p>' +
      '</section>';
  }

  signoutBtn.addEventListener('click', function () {
    signoutBtn.disabled = true;
    withTimeout(sb.auth.signOut()).catch(function () { /* signed out locally anyway */ })
      .then(function () { signoutBtn.disabled = false; showLogin(); });
  });

  /* ---------- Start ---------- */

  if (!sb) {
    app.innerHTML = '<section class="ad-card"><h1>Cannot start</h1><p class="ad-error">The page could not load. Check the internet and refresh.</p></section>';
    return;
  }
  withTimeout(sb.auth.getSession())
    .then(function (r) {
      var s = r && r.data && r.data.session;
      if (s && s.user) showHome(s.user); else showLogin();
    })
    .catch(function (err) { showLogin(friendly(err)); });
})();
