// Photo upload test for the admin page (open tests/admin.html#/new from a local web server, then call from the console):
//   await PT.make(14)                         -> makes 14 synthetic 6000x4000 camera JPEGs (5-8 MB) in a worker
//   await PT.run({ key: 'general' })          -> adds them to the form like a person would, measures, resolves the report
// The report: total ms (pick -> every photo uploaded), first preview ms, longest main-thread task, output sizes and types.
(function () {
  'use strict';

  var GEN = [
    'self.onmessage = async function (e) {',
    '  var W = e.data.w, H = e.data.h, i = e.data.i, noise = e.data.noise, q = e.data.q;',
    '  var c = new OffscreenCanvas(W, H), x = c.getContext("2d");',
    '  var g = x.createLinearGradient(0, 0, W, H);',
    '  g.addColorStop(0, "hsl(" + (i * 37 % 360) + ",45%,35%)"); g.addColorStop(1, "hsl(" + (i * 37 + 160) % 360 + ",50%,70%)");',
    '  x.fillStyle = g; x.fillRect(0, 0, W, H);',
    '  for (var k = 0; k < 220; k++) { x.fillStyle = "hsla(" + (k * 53 % 360) + ",60%,50%,.5)"; x.fillRect((k * 7919) % W, (k * 104729) % H, 300 + k % 900, 200 + k % 600); }',
    '  var T = 512, t = new OffscreenCanvas(T, T), tx = t.getContext("2d"), d = tx.createImageData(T, T);',
    '  for (var p = 0; p < d.data.length; p += 4) { var v = Math.random() * 255; d.data[p] = v; d.data[p + 1] = Math.random() * 255; d.data[p + 2] = v; d.data[p + 3] = 255; }',
    '  tx.putImageData(d, 0, 0);',
    '  x.globalAlpha = noise; x.globalCompositeOperation = "overlay";',
    '  for (var yy = 0; yy < H; yy += T) for (var xx = 0; xx < W; xx += T) x.drawImage(t, xx, yy);',
    '  x.globalAlpha = 1; x.globalCompositeOperation = "source-over";',
    '  x.fillStyle = "#fff"; x.font = "bold 400px sans-serif"; x.fillText("DSC0" + (4432 + i), 300, 800);',
    '  var b = await c.convertToBlob({ type: "image/jpeg", quality: q });',
    '  self.postMessage(b);',
    '};'
  ].join('\n');

  var PT = window.PT = { files: [] };

  function genOne(w, i, opts) {
    return new Promise(function (resolve) {
      w.onmessage = function (e) { resolve(e.data); };
      w.postMessage({ w: opts.w || 6000, h: opts.h || 4000, i: i, noise: opts.noise, q: opts.q });
    });
  }

  // Makes n JPEGs between 5 and 8 MB (noise strength is adjusted until the first one lands in that range).
  PT.make = async function (n, opts) {
    opts = Object.assign({ noise: 0.35, q: 0.92 }, opts || {});
    var url = URL.createObjectURL(new Blob([GEN], { type: 'text/javascript' }));
    var w = new Worker(url);
    var files = [];
    for (var i = 0; i < n; i++) {
      var b = await genOne(w, i, opts);
      if (i === 0 && !opts.w) {
        for (var tries = 0; tries < 6 && (b.size < 5.2e6 || b.size > 7.8e6); tries++) {
          opts.noise = Math.max(0.02, Math.min(1, opts.noise * (b.size < 5.2e6 ? 1.6 : 0.6)));
          b = await genOne(w, i, opts);
        }
      }
      files.push(new File([b], 'DSC0' + (4432 + i) + '.jpg', { type: 'image/jpeg', lastModified: Date.now() }));
    }
    w.terminate();
    PT.files = files;
    return files.map(function (f) { return f.name + ' ' + (f.size / 1048576).toFixed(1) + ' MB'; });
  };

  function input(key) { return document.querySelector('input[data-upload="' + (key || 'general') + '"]'); }

  PT.pick = function (files, key) {
    var dt = new DataTransfer();
    files.forEach(function (f) { dt.items.add(f); });
    var el = input(key);
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Long tasks (any main-thread task over 50 ms) and the longest gap between animation frames.
  function watchMainThread() {
    var w = { tasks: [], at: [], t0: performance.now(), maxGap: 0, stop: null };
    var obs = new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { w.tasks.push(Math.round(e.duration)); w.at.push(Math.round(e.startTime - w.t0) + 'ms:' + Math.round(e.duration)); }); });
    obs.observe({ type: 'longtask' });
    var last = performance.now(), on = true;
    (function frame(t) { if (!on) return; w.maxGap = Math.max(w.maxGap, t - last); last = t; requestAnimationFrame(frame); })(last);
    w.stop = function () { on = false; obs.disconnect(); };
    return w;
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  PT.state = function () {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.ad-job'));
    return {
      jobs: cards.length,
      failed: cards.filter(function (c) { return c.classList.contains('bad'); }).length,
      lines: cards.map(function (c) { var l = c.querySelector('.ad-job-line'); return l ? l.textContent : ''; }),
      reasons: cards.filter(function (c) { return c.classList.contains('bad'); }).map(function (c) { return c.querySelector('.ad-job-info small').textContent + ' | ' + c.title; }),
      photos: document.querySelectorAll('.ad-ph:not(.ad-job)').length,
      progress: (document.querySelector('.ad-progress-text') || {}).textContent || '',
      rows: FAKE.db.car_photos.length
    };
  };

  // Adds PT.files (or opts.files) and waits until no job card is still working, or opts.limitMs runs out.
  PT.run = async function (opts) {
    opts = opts || {};
    var files = opts.files || PT.files;
    var key = opts.key || 'general';
    var rowsBefore = FAKE.db.car_photos.length;
    var limit = opts.limitMs || 120000;
    var watch = watchMainThread();
    var t0 = performance.now(), firstThumb = 0, allThumbs = 0, seen = {}, states = {};
    PT.pick(files, key);
    var pickMs = performance.now() - t0;
    var done = false;
    while (performance.now() - t0 < limit) {
      await sleep(50);
      var thumbs = document.querySelectorAll('.ad-job img, .ad-ph-done img').length;
      if (thumbs && !firstThumb) firstThumb = performance.now() - t0;
      if (thumbs + document.querySelectorAll('.ad-ph:not(.ad-job)').length >= files.length && !allThumbs) allThumbs = performance.now() - t0;
      document.querySelectorAll('.ad-job .ad-job-line').forEach(function (l) { seen[l.textContent] = 1; });
      var s = PT.state();
      states = s;
      var working = s.jobs - s.failed;
      if (!working && (s.failed || FAKE.db.car_photos.length - rowsBefore >= files.length)) { done = true; break; }
    }
    var total = performance.now() - t0;
    watch.stop();
    await sleep(300);
    var newRows = FAKE.db.car_photos.slice(rowsBefore);
    var sizes = newRows.map(function (r) { return (FAKE.files[r.storage_path] || {}).size || 0; });
    var types = {};
    newRows.forEach(function (r) { var f = FAKE.files[r.storage_path]; if (f) types[f.type] = (types[f.type] || 0) + 1; });
    return {
      done: done, totalMs: Math.round(total), pickMs: Math.round(pickMs), firstPreviewMs: Math.round(firstThumb), allPreviewsMs: Math.round(allThumbs),
      longestTaskMs: watch.tasks.length ? Math.max.apply(null, watch.tasks) : 0, longTasks: watch.tasks.length, longTaskTimes: watch.at, maxFrameGapMs: Math.round(watch.maxGap),
      uploaded: newRows.length, failed: states.failed, types: types,
      avgKB: sizes.length ? Math.round(sizes.reduce(function (a, b) { return a + b; }, 0) / sizes.length / 1024) : 0,
      maxKB: sizes.length ? Math.round(Math.max.apply(null, sizes) / 1024) : 0,
      statesSeen: Object.keys(seen), progress: states.progress,
      cars: FAKE.db.cars.map(function (c) { return { slug: c.slug, published: c.is_published }; })
    };
  };
})();
