// Fake Supabase client for browser tests of the admin page (tests/admin.html). Nothing leaves the browser.
// It answers like supabase-js 2.45.4: every call resolves { data, error }, never throws.
//
// window.FAKE settings (change them from the test at any time):
//   latencyMs        delay of every database call (default 80)
//   uploadKBps       upload speed per file in KB/s (default 400: three at once = ~10 Mbit/s up)
//   minUploadBytes   uploads are timed as at least this big (default 350 KB, a real 1600 px WebP; synthetic photos shrink smaller)
//   uploadBaseMs     fixed time added to every upload (default 150)
//   failUpload(path, n)  -> null | 'network' | 'permission' | 'timeout' | 'server'   (n = how many uploads so far)
//   failInsert(table, row) -> null | 'permission' | 'network'
// window.FAKE.db holds the tables, window.FAKE.files the stored files { path: { size, type } }, window.FAKE.log the calls.
(function () {
  'use strict';

  var F = window.FAKE = Object.assign({
    latencyMs: 80, uploadKBps: 400, uploadBaseMs: 150, minUploadBytes: 350 * 1024,
    failUpload: function () { return null; }, failInsert: function () { return null; },
    db: { cars: [], car_photos: [], car_colors: [], car_videos: [], branches: [], site_settings: [] },
    files: {}, log: [], uploads: 0
  }, window.FAKE || {});

  var seq = 1;
  function uuid() { return 'f' + (seq++).toString(16).padStart(7, '0') + '-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0'); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

  // Error shapes as supabase-js gives them.
  function pgPermission(table) {
    return { code: '42501', details: null, hint: null, message: 'new row violates row-level security policy for table "' + table + '"' };
  }
  function pgNetwork() { return { message: 'TypeError: Failed to fetch', details: 'TypeError: Failed to fetch', hint: '', code: '' }; }
  function storageNetwork() {
    var e = new Error('Failed to fetch'); e.name = 'StorageUnknownError'; e.originalError = new TypeError('Failed to fetch'); return e;
  }
  function storagePermission() {
    var e = new Error('new row violates row-level security policy'); e.name = 'StorageApiError'; e.status = 400; e.statusCode = '403'; return e;
  }
  function storageServer() {
    var e = new Error('{}'); e.name = 'StorageUnknownError';
    e.originalError = new Response('{"statusCode":"500","error":"internal","message":"Internal Server Error"}', { status: 500, statusText: 'Internal Server Error' });
    return e;
  }
  function storageNotFound() {
    var e = new Error('{}'); e.name = 'StorageUnknownError';
    e.originalError = new Response('{"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}', { status: 400, statusText: 'Bad Request' });
    return e;
  }

  /* ---------- Visitor rules (FAKE.visitor = true: the public site, role anon) ----------
     The same as the "visitors read" policies in supabase/migrations/20261210120000_visitors_see_sold_cars.sql:
     a published car is visible whatever its status (sold included); its colours, photos and videos follow it. */

  function visitorMaySee(table, r) {
    if (!F.visitor) return true;
    if (table === 'cars') return r.is_published === true;
    if (table === 'car_colors' || table === 'car_photos' || table === 'car_videos') {
      return (F.db.cars || []).some(function (c) { return c.id === r.car_id && c.is_published === true; });
    }
    return true;
  }

  /* ---------- Tables ---------- */

  function Query(table) {
    this.table = table; this.op = 'select'; this.filters = []; this.orders = []; this.max = null;
    this.one = null; this.payload = null; this.ret = false;
  }
  Query.prototype.select = function () { if (this.op !== 'select') this.ret = true; return this; };
  Query.prototype.insert = function (rows) { this.op = 'insert'; this.payload = rows; return this; };
  Query.prototype.update = function (obj) { this.op = 'update'; this.payload = obj; return this; };
  Query.prototype.upsert = function (rows) { this.op = 'upsert'; this.payload = rows; return this; };
  Query.prototype.delete = function () { this.op = 'delete'; return this; };
  Query.prototype.eq = function (c, v) { this.filters.push(function (r) { return String(r[c]) === String(v); }); return this; };
  Query.prototype.neq = function (c, v) { this.filters.push(function (r) { return String(r[c]) !== String(v); }); return this; };
  Query.prototype.in = function (c, vs) { this.filters.push(function (r) { return vs.map(String).indexOf(String(r[c])) >= 0; }); return this; };
  Query.prototype.is = function (c, v) { this.filters.push(function (r) { return (r[c] === undefined ? null : r[c]) === v; }); return this; };
  Query.prototype.match = function (o) { var self = this; Object.keys(o).forEach(function (k) { self.eq(k, o[k]); }); return this; };
  Query.prototype.order = function (c, o) { this.orders.push([c, !(o && o.ascending === false)]); return this; };
  Query.prototype.limit = function (n) { this.max = n; return this; };
  Query.prototype.range = function () { return this; };
  Query.prototype.single = function () { this.one = 'single'; return this; };
  Query.prototype.maybeSingle = function () { this.one = 'maybe'; return this; };
  Query.prototype.then = function (ok, bad) { return this.run().then(ok, bad); };

  Query.prototype.run = function () {
    var self = this;
    F.log.push(self.op + ' ' + self.table);
    return wait(F.latencyMs).then(function () {
      var rows = F.db[self.table] || (F.db[self.table] = []);
      var match = function (r) { return self.filters.every(function (f) { return f(r); }); };
      var out;
      if (self.op === 'insert' || self.op === 'upsert') {
        var list = Array.isArray(self.payload) ? self.payload : [self.payload];
        for (var i = 0; i < list.length; i++) {
          var why = F.failInsert(self.table, list[i]);
          if (why === 'permission') return { data: null, error: pgPermission(self.table), status: 403 };
          if (why === 'network') return { data: null, error: pgNetwork(), status: 0 };
        }
        out = list.map(function (r) {
          var row = Object.assign({ id: uuid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString() }, clone(r));
          rows.push(row);
          return row;
        });
      } else if (self.op === 'update') {
        out = rows.filter(match);
        out.forEach(function (r) { Object.assign(r, clone(self.payload)); });
      } else if (self.op === 'delete') {
        out = rows.filter(match);
        F.db[self.table] = rows.filter(function (r) { return !match(r); });
      } else {
        out = rows.filter(match).filter(function (r) { return visitorMaySee(self.table, r); });
      }
      if (self.op === 'select' || self.ret) {
        out = out.slice();
        self.orders.slice().reverse().forEach(function (o) {
          out.sort(function (a, b) { var x = a[o[0]], y = b[o[0]]; return (x > y ? 1 : x < y ? -1 : 0) * (o[1] ? 1 : -1); });
        });
        if (self.max !== null) out = out.slice(0, self.max);
        out = clone(out);
      } else out = null;
      if (self.one === 'single') {
        if (!out || out.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
        out = out[0];
      } else if (self.one === 'maybe') out = out && out.length ? out[0] : null;
      return { data: out, error: null };
    });
  };

  /* ---------- Storage ---------- */

  function Bucket(name) { this.name = name; }
  Bucket.prototype.upload = function (path, body, opts) {
    var n = ++F.uploads;
    var size = (body && body.size) || 0;
    F.log.push('upload ' + path + ' ' + size);
    var why = F.failUpload(path, n);
    if (why === 'timeout') return new Promise(function () {});   // the server never answers
    return wait(F.uploadBaseMs + Math.max(size, F.minUploadBytes) / 1024 / F.uploadKBps * 1000).then(function () {
      if (why === 'network') return { data: null, error: storageNetwork() };
      if (why === 'permission') return { data: null, error: storagePermission() };
      if (why === 'server') return { data: null, error: storageServer() };
      if (F.files[path] && !(opts && opts.upsert)) {
        var e = new Error('The resource already exists'); e.name = 'StorageApiError'; e.statusCode = '409';
        return { data: null, error: e };
      }
      F.files[path] = { size: size, type: (opts && opts.contentType) || body.type };
      return { data: { path: path, id: uuid(), fullPath: this.name + '/' + path }, error: null };
    }.bind(this));
  };
  Bucket.prototype.remove = function (paths) {
    return wait(F.latencyMs).then(function () {
      var gone = [];
      (paths || []).forEach(function (p) { if (F.files[p]) { delete F.files[p]; gone.push({ name: p }); } });
      F.log.push('remove ' + (paths || []).length);
      return { data: gone, error: null };
    });
  };
  Bucket.prototype.list = function (prefix) {
    return wait(F.latencyMs).then(function () {
      var pre = prefix ? prefix.replace(/\/?$/, '/') : '';
      var seen = {}, out = [];
      Object.keys(F.files).forEach(function (p) {
        if (p.indexOf(pre) !== 0) return;
        var rest = p.slice(pre.length), name = rest.split('/')[0];
        if (seen[name]) return;
        seen[name] = 1;
        out.push(rest.indexOf('/') >= 0 ? { name: name, id: null, metadata: null } : { name: name, id: uuid(), metadata: { size: F.files[p].size } });
      });
      return { data: out, error: null };
    });
  };
  Bucket.prototype.download = function (path) {
    return wait(F.latencyMs).then(function () {
      var f = F.files[path];
      if (!f) return { data: null, error: storageNotFound() };
      return { data: new Blob([f.text || ''], { type: f.type }), error: null };
    });
  };
  Bucket.prototype.getPublicUrl = function (path) { return { data: { publicUrl: 'about:blank#' + path } }; };

  /* ---------- Auth (always signed in) ---------- */

  var USER = { id: 'u-test', email: 'tester@example.com', is_anonymous: false };
  var auth = {
    getSession: function () { return Promise.resolve({ data: { session: { user: USER, access_token: 'x' } }, error: null }); },
    getUser: function () { return Promise.resolve({ data: { user: USER }, error: null }); },
    signInWithPassword: function () { return Promise.resolve({ data: { user: USER, session: {} }, error: null }); },
    signOut: function () { return Promise.resolve({ error: null }); },
    onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; }
  };

  window.supabase = {
    createClient: function () {
      return {
        auth: auth,
        from: function (t) { return new Query(t); },
        storage: { from: function (b) { return new Bucket(b); } },
        rpc: function () { return Promise.resolve({ data: null, error: null }); }
      };
    }
  };
})();
