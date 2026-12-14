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
//   expireOnce       the next database call fails with "JWT expired" (401), like a token that ran out while the laptop slept
//   refreshFails     auth.refreshSession() fails and signs out (the sign-in really ended); FAKE.emitAuth(event) calls the auth listeners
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
      if (F.expireOnce || (F.signedOut && /^crm_/.test(self.table))) {
        F.expireOnce = false;
        return { data: null, error: { code: 'PGRST303', message: 'JWT expired', details: null, hint: null }, status: 401 };
      }
      var rows = F.db[self.table] || (F.db[self.table] = []);
      var match = function (r) { return self.filters.every(function (f) { return f(r); }); };
      var out;
      if (self.op === 'insert' || self.op === 'upsert') {
        var list = Array.isArray(self.payload) ? self.payload : [self.payload];
        for (var i = 0; i < list.length; i++) {
          // FAKE.noStoragePathColumn: the database before supabase/migrations/20261214120000_car_video_files.sql.
          if (F.noStoragePathColumn && self.table === 'car_videos' && list[i] && list[i].storage_path !== undefined) {
            return { data: null, error: { code: 'PGRST204', message: "Could not find the 'storage_path' column of 'car_videos' in the schema cache", details: null, hint: null }, status: 400 };
          }
          var why = F.failInsert(self.table, list[i]);
          if (why === 'permission') return { data: null, error: pgPermission(self.table), status: 403 };
          if (why === 'network') return { data: null, error: pgNetwork(), status: 0 };
        }
        out = list.map(function (r) {
          // upsert: a row with the same key (crm_settings) or id is replaced, like ON CONFLICT DO UPDATE.
          var pk = r.key !== undefined ? 'key' : 'id';
          var old = self.op === 'upsert' && r[pk] !== undefined && rows.filter(function (x) { return x[pk] === r[pk]; })[0];
          if (old) return Object.assign(old, clone(r));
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
      F.files[path] = { size: size, type: (opts && opts.contentType) || body.type, blob: /^site\/brands\//.test(path) ? body : undefined };   // logos kept so the tests can read them back (photos not: memory)
      return { data: { path: path, id: uuid(), fullPath: this.name + '/' + path }, error: null };
    }.bind(this));
  };
  Bucket.prototype.remove = function (paths) {
    var bucket = this.name;
    return wait(F.latencyMs).then(function () {
      var gone = [];
      (paths || []).forEach(function (p) { if (F.files[p]) { delete F.files[p]; gone.push({ name: p }); } });
      F.log.push('remove ' + (paths || []).length);
      (F.removed = F.removed || []).push({ bucket: bucket, paths: (paths || []).slice() });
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

  /* ---------- Storage uploads by XMLHttpRequest (the admin's video files, which need a progress bar) ----------
     A POST to <anything>/storage/v1/object/<bucket>/<path> never leaves the browser: it answers like the Storage API,
     with upload progress events at FAKE.uploadKBps. FAKE.videoBucketMissing: the bucket does not exist yet
     (before the migration). FAKE.videoBucketLimit: the bucket's size limit (default 50 MB). FAKE.xhrUploads lists them. */
  var RX = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (RX) {
    var pOpen = RX.open, pSend = RX.send, pSet = RX.setRequestHeader, pAbort = RX.abort;
    var answer = function (x, status, body) {
      Object.defineProperty(x, 'status', { value: status, configurable: true });
      Object.defineProperty(x, 'readyState', { value: 4, configurable: true });
      Object.defineProperty(x, 'responseText', { value: JSON.stringify(body), configurable: true });
      if (x.onload) x.onload({ type: 'load' });
    };
    RX.open = function (method, url) {
      var m = /\/storage\/v1\/object\/([^/?#]+)\/([^?#]+)/.exec(String(url));
      if (String(method).toUpperCase() === 'POST' && m && ['public', 'sign', 'list', 'move', 'copy'].indexOf(m[1]) < 0) {
        this.__fake = { bucket: decodeURIComponent(m[1]), path: m[2].split('/').map(decodeURIComponent).join('/'), headers: {} };
        return;
      }
      return pOpen.apply(this, arguments);
    };
    RX.setRequestHeader = function (k, v) { if (this.__fake) { this.__fake.headers[String(k).toLowerCase()] = String(v); return; } return pSet.apply(this, arguments); };
    RX.abort = function () {
      if (!this.__fake) return pAbort.apply(this, arguments);
      this.__fake.aborted = true;
      F.log.push('xhr-abort ' + this.__fake.path);
      if (this.onabort) this.onabort({ type: 'abort' });
    };
    RX.send = function (body) {
      var x = this, fk = x.__fake;
      if (!fk) return pSend.apply(this, arguments);
      var size = (body && body.size) || 0, total = F.uploadBaseMs + size / 1024 / F.uploadKBps * 1000, t0 = Date.now();
      F.xhrUploads = F.xhrUploads || [];
      F.xhrUploads.push({ bucket: fk.bucket, path: fk.path, size: size, type: fk.headers['content-type'], auth: !!fk.headers.authorization, upsert: fk.headers['x-upsert'] });
      F.log.push('xhr-upload ' + fk.bucket + ' ' + fk.path + ' ' + size);
      if (F.videoBucketMissing && fk.bucket === 'car-videos') {
        setTimeout(function () { if (!fk.aborted) answer(x, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }); }, F.latencyMs);
        return;
      }
      var tick = function () {
        if (fk.aborted) return;
        var done = Math.min(1, (Date.now() - t0) / total);
        if (x.upload && x.upload.onprogress) x.upload.onprogress({ lengthComputable: true, loaded: Math.round(size * done), total: size });
        if (done < 1) { setTimeout(tick, 60); return; }
        if (!fk.headers.authorization) return answer(x, 400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
        if (size > (F.videoBucketLimit || 50 * 1024 * 1024)) return answer(x, 400, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
        if (F.files[fk.path]) return answer(x, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
        F.files[fk.path] = { size: size, type: fk.headers['content-type'], bucket: fk.bucket };
        answer(x, 200, { Key: fk.bucket + '/' + fk.path, Id: uuid() });
      };
      setTimeout(tick, 30);
    };
  }

  /* ---------- Auth (signed in, unless FAKE.signedOut; FAKE.anonymous = an anonymous session) ---------- */

  var USER = { id: 'u-test', email: 'tester@example.com', is_anonymous: !!F.anonymous };
  var listeners = [];
  F.emitAuth = function (event) { listeners.forEach(function (fn) { fn(event, event === 'SIGNED_OUT' ? null : { user: USER }); }); };
  var auth = {
    getSession: function () {
      return Promise.resolve({ data: { session: F.signedOut ? null : { user: USER, access_token: 'x' } }, error: null });
    },
    getUser: function () { return Promise.resolve({ data: { user: F.signedOut ? null : USER }, error: null }); },
    signInWithPassword: function (o) {
      F.log.push('signin ' + (o && o.email));
      if (o && o.password === 'wrong') return wait(F.latencyMs).then(function () { return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } }; });
      F.signedOut = false;
      return Promise.resolve({ data: { user: USER, session: {} }, error: null });
    },
    signOut: function () { F.signedOut = true; return Promise.resolve({ error: null }); },
    refreshSession: function () {
      F.log.push('refresh');
      return wait(F.latencyMs).then(function () {
        if (F.refreshFails || F.signedOut) { F.signedOut = true; return { data: { session: null, user: null }, error: { message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 } }; }
        return { data: { session: { user: USER, access_token: 'y' }, user: USER }, error: null };
      });
    },
    onAuthStateChange: function (fn) { listeners.push(fn); return { data: { subscription: { unsubscribe: function () {} } } }; }
  };

  /* ---------- rpc('submit_lead'): the same rules as the SQL function in supabase/migrations/20261210150000_crm.sql ----------
     FAKE.failRpc = 'network' | 'server' makes the call fail; FAKE.rpcCalls lists every call. */

  function cairoDay() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  function submitLead(a) {
    var name = String(a.p_name || '').replace(/\s+/g, ' ').trim(), raw = String(a.p_phone || '').trim();
    var car = String(a.p_car_interest || '').replace(/\s+/g, ' ').trim() || null, notes = String(a.p_notes || '').trim();
    var source = a.p_source || 'website_contact', lang = a.p_language || 'en';
    if (String(a.p_website || '').trim()) return true;
    if (name.length < 2 || name.length > 80 || notes.length > 1000 || (car && car.length > 160)) return false;
    if (['website_contact', 'website_car'].indexOf(source) < 0 || ['en', 'ar'].indexOf(lang) < 0) return false;
    if (raw.length > 25 || !/^[0-9٠-٩۰-۹+()\s.\-]+$/.test(raw)) return false;
    var p = raw.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x660); }).replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x6F0); }).replace(/\D/g, '');
    if (/^0020/.test(p)) p = '0' + p.slice(4); else if (/^20/.test(p) && p.length === 12) p = '0' + p.slice(2); else if (/^1/.test(p) && p.length === 10) p = '0' + p;
    if (!/^01[0125]\d{8}$/.test(p)) return false;
    var db = F.db, hour = Date.now() - 36e5;
    db.crm_leads = db.crm_leads || []; db.crm_calls = db.crm_calls || []; db.crm_tasks = db.crm_tasks || [];
    var mine = db.crm_leads.filter(function (l) { return l.phone === p; });
    var recent = mine.filter(function (l) { return /^website_/.test(l.source) && Date.parse(l.created_at) > hour; }).length +
      db.crm_calls.filter(function (c) { return c.created_by === 'website' && Date.parse(c.created_at) > hour && mine.some(function (l) { return l.id === c.lead_id; }); }).length;
    if (recent >= 3) return true;
    var now = new Date().toISOString();
    var open = mine.filter(function (l) { return l.stage !== 'closed'; }).sort(function (x, y) { return x.updated_at < y.updated_at ? 1 : -1; })[0];
    if (open) {
      db.crm_calls.push({ id: uuid(), lead_id: open.id, created_at: now, created_by: 'website', kind: 'note', outcome: 'contacted_again',
        notes: 'Contacted us again from the website.' + (car ? ' Car: ' + car + '.' : '') + (notes ? '\n' + notes : ''), next_action: null, next_date: null });
      if (open.stage === 'lost') { open.stage = 'new'; open.lost_reason = null; open.stage_changed_at = now; }
      open.updated_at = now;
      if (!open.next_followup_at || open.next_followup_at > now) open.next_followup_at = now;
      if (!open.car_interest) open.car_interest = car;
      if (!db.crm_tasks.some(function (t) { return t.lead_id === open.id && !t.done && t.kind === 'follow_up' && t.due_date <= cairoDay(); })) {
        db.crm_tasks.push({ id: uuid(), lead_id: open.id, created_at: now, kind: 'follow_up', due_date: cairoDay(), done: false, done_at: null, note: 'Contacted us again from the website', is_demo: false });
      }
      return true;
    }
    db.crm_leads.push({ id: uuid(), created_at: now, updated_at: now, stage_changed_at: now, name: name, phone: p, email: null, car_interest: car,
      budget: null, source: source, stage: 'new', lost_reason: null, assigned_to: null, notes: notes, language: lang,
      next_followup_at: null, closed_at: null, is_demo: false });
    return true;
  }

  function rpc(fn, args) {
    F.rpcCalls = F.rpcCalls || [];
    F.rpcCalls.push({ fn: fn, args: clone(args) });
    F.log.push('rpc ' + fn);
    return wait(F.latencyMs).then(function () {
      if (F.failRpc === 'network') return { data: null, error: pgNetwork() };
      if (F.failRpc === 'server') return { data: null, error: { code: '500', message: 'Internal Server Error' }, status: 500 };
      if (fn === 'submit_lead') return { data: submitLead(args || {}), error: null };
      return { data: null, error: null };
    });
  }

  window.supabase = {
    createClient: function (url, key, opts) {
      F.clientOpts = opts || null;          // the tests check where the sign-in is kept (opts.auth.storage)
      return {
        auth: auth,
        from: function (t) { return new Query(t); },
        storage: { from: function (b) { return new Bucket(b); } },
        rpc: rpc
      };
    }
  };
})();
