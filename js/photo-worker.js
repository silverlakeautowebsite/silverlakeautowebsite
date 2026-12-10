// Photo worker for the admin page (js/admin.js). Runs off the page's main thread, so the page never freezes.
//   { kind: 'ping' }                                   -> { can: true } when this browser can do the work here
//   { kind: 'thumb', file, side }                      -> { url } a small JPEG preview (data: URL), longest side at most `side`
//   { kind: 'convert', file, maxSide, quality, keepBytes }
//        -> { keep: true }                  the file is already a small WebP: upload it as it is
//        -> { blob, type, ext, w, h }       WebP (JPEG only when this browser cannot make WebP)
// The photo is decoded straight to its final size with createImageBitmap(resizeWidth/resizeHeight): no full-size canvas.
'use strict';

var CAN = (function () {
  try { return typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function' && !!new OffscreenCanvas(1, 1).getContext('2d'); }
  catch (e) { return false; }
})();

self.onmessage = function (e) {
  var m = e.data || {};
  if (m.kind === 'ping') { self.postMessage({ id: m.id, ok: true, can: CAN }); return; }
  var job = m.kind === 'thumb' ? thumb(m) : convert(m);
  job.then(function (r) {
    r.id = m.id; r.ok = true;
    self.postMessage(r);
  }, function (err) {
    self.postMessage({ id: m.id, ok: false, decode: !!(err && err.decode), message: String((err && (err.message || err.decode)) || err) });
  });
};

/* ---------- Size and EXIF orientation from the file header (reads at most 1 MB, never the whole photo) ---------- */

function readInfo(file) {
  return file.slice(0, 1024 * 1024).arrayBuffer().then(function (buf) {
    var dv = new DataView(buf);
    var info = null;
    try { info = jpegInfo(dv) || pngInfo(dv) || webpInfo(dv); } catch (e) { info = null; }
    if (info && info.orient >= 5 && info.orient <= 8) info = { w: info.h, h: info.w, orient: info.orient };   // turned 90°
    return info && info.w > 0 && info.h > 0 ? info : null;
  });
}

function jpegInfo(dv) {
  if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
  var off = 2, orient = 1, len = dv.byteLength;
  while (off + 4 <= len) {
    if (dv.getUint8(off) !== 0xFF) return null;
    var mk = dv.getUint8(off + 1);
    if (mk === 0xFF) { off++; continue; }
    if (mk === 0x01 || (mk >= 0xD0 && mk <= 0xD8)) { off += 2; continue; }
    var size = dv.getUint16(off + 2);
    if (mk === 0xE1 && off + 10 < len && dv.getUint32(off + 4) === 0x45786966) orient = exifOrient(dv, off + 10, Math.min(len, off + 2 + size));
    if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) {
      if (off + 9 > len) return null;
      return { h: dv.getUint16(off + 5), w: dv.getUint16(off + 7), orient: orient };
    }
    if (mk === 0xDA) return null;
    off += 2 + size;
  }
  return null;
}

function exifOrient(dv, t, end) {
  if (t + 8 > end) return 1;
  var le = dv.getUint16(t) === 0x4949;
  var ifd = t + dv.getUint32(t + 4, le);
  if (ifd + 2 > end) return 1;
  var n = dv.getUint16(ifd, le);
  for (var i = 0; i < n; i++) {
    var e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    if (dv.getUint16(e, le) === 0x0112) { var o = dv.getUint16(e + 8, le); return o >= 1 && o <= 8 ? o : 1; }
  }
  return 1;
}

function pngInfo(dv) {
  if (dv.byteLength < 24 || dv.getUint32(0) !== 0x89504E47) return null;
  return { w: dv.getUint32(16), h: dv.getUint32(20), orient: 1 };
}

function webpInfo(dv) {
  if (dv.byteLength < 30 || dv.getUint32(0) !== 0x52494646 || dv.getUint32(8) !== 0x57454250) return null;
  var chunk = dv.getUint32(12);
  if (chunk === 0x56503820) return { w: dv.getUint16(26, true) & 0x3FFF, h: dv.getUint16(28, true) & 0x3FFF, orient: 1 };   // 'VP8 '
  if (chunk === 0x5650384C) {                                                                                            // 'VP8L'
    var b = dv.getUint32(21, true);
    return { w: (b & 0x3FFF) + 1, h: ((b >>> 14) & 0x3FFF) + 1, orient: 1 };
  }
  if (chunk === 0x56503858) {                                                                                            // 'VP8X'
    return { w: 1 + (dv.getUint8(24) | dv.getUint8(25) << 8 | dv.getUint8(26) << 16),
             h: 1 + (dv.getUint8(27) | dv.getUint8(28) << 8 | dv.getUint8(29) << 16), orient: 1 };
  }
  return null;
}

/* ---------- Decode at the final size ---------- */

function fit(w, h, maxSide) {
  var s = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), small: s >= 1 };
}

function cannotOpen() {
  return { decode: 'This photo cannot be opened. If it is an iPhone HEIC photo, send it as JPG (or set the camera to “Most Compatible”).' };
}

// Resolves { bmp, w, h, srcW, srcH }. With a known header the decoder shrinks while decoding; otherwise decode, then shrink.
function decodeAt(file, info, maxSide, quality) {
  if (info) {
    var t = fit(info.w, info.h, maxSide);
    var opts = { imageOrientation: 'from-image' };
    if (!t.small) { opts.resizeWidth = t.w; opts.resizeHeight = t.h; opts.resizeQuality = quality; }
    return createImageBitmap(file, opts).then(function (bmp) {
      return { bmp: bmp, w: bmp.width, h: bmp.height, srcW: info.w, srcH: info.h };
    }, function () { throw cannotOpen(); });
  }
  return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { throw cannotOpen(); }).then(function (full) {
    var t = fit(full.width, full.height, maxSide);
    if (t.small) return { bmp: full, w: full.width, h: full.height, srcW: full.width, srcH: full.height };
    return createImageBitmap(full, { resizeWidth: t.w, resizeHeight: t.h, resizeQuality: quality }).then(function (bmp) {
      var sw = full.width, sh = full.height;
      full.close();
      return { bmp: bmp, w: bmp.width, h: bmp.height, srcW: sw, srcH: sh };
    });
  });
}

function encode(bmp, w, h, type, quality) {
  var canvas = new OffscreenCanvas(w, h);
  var ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  return canvas.convertToBlob({ type: type, quality: quality });
}

// The preview comes back as a data: URL made here. A blob: URL would have to be made on the page, and Chrome makes
// those with a blocking call that waits while the workers read big photos (measured: up to 190 ms frozen).
function thumb(m) {
  return readInfo(m.file).then(function (info) { return decodeAt(m.file, info, m.side || 320, 'medium'); }).then(function (d) {
    return encode(d.bmp, d.w, d.h, 'image/jpeg', 0.72).then(function (blob) {
      d.bmp.close();
      return { url: new FileReaderSync().readAsDataURL(blob) };
    });
  });
}

function isWebp(file) { return file.type === 'image/webp' || (!file.type && /\.webp$/i.test(file.name || '')); }

function convert(m) {
  var file = m.file;
  return readInfo(file).then(function (info) {
    // Only an already small WebP is kept as it is. JPEG, PNG and HEIC are always made into WebP.
    if (isWebp(file) && info && file.size < m.keepBytes && Math.max(info.w, info.h) <= m.maxSide) return { keep: true, w: info.w, h: info.h };
    return decodeAt(file, info, m.maxSide, 'high').then(function (d) {
      return encode(d.bmp, d.w, d.h, 'image/webp', m.quality).then(function (blob) {
        if (blob && blob.type === 'image/webp') return blob;
        return encode(d.bmp, d.w, d.h, 'image/jpeg', 0.82);   // this browser cannot make WebP
      }).then(function (blob) {
        d.bmp.close();
        if (!blob) throw { decode: 'This photo could not be converted. Try another photo.' };
        var webp = blob.type === 'image/webp';
        return { blob: blob, type: webp ? 'image/webp' : 'image/jpeg', ext: webp ? '.webp' : '.jpg', w: d.w, h: d.h };
      });
    });
  });
}
