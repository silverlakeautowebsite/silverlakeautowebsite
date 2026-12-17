// Local static server for the browser tests: node tests/serve.mjs  ->  http://127.0.0.1:8765/tests/admin.html#/new
// Serves only files inside this repository, only to this computer.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(join(fileURLToPath(import.meta.url), '..', '..'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  // Brand logos with empty borders for the 'brands' tests (pages opened with ?brands=test):
  //   pad-wordmark: a 290x41 wordmark in a 400x400 transparent square (like the uploaded Lynk & Co logo);
  //   pad-white:    a 120x120 emblem low on an opaque white 400x400 square;
  //   pad-nocors:   the same wordmark, but a CORS request (the size probe) is refused, so the page must fall back.
  const padded = /\/site\/brands\/(pad-wordmark|pad-white|pad-nocors)\.webp$/.exec(path);
  if (padded) {
    if (padded[1] === 'pad-nocors' && req.headers['sec-fetch-mode'] === 'cors') { res.writeHead(403).end(); return; }
    const svg = padded[1] === 'pad-white'
      ? '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#ffffff"/><rect x="40" y="240" width="120" height="120" fill="#c0102a"/></svg>'
      : '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect x="55" y="180" width="290" height="41" fill="#111111"/></svg>';
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }).end(svg);
    return;
  }
  if (path === '/__offline/storage/v1/object/public/car-photos/site/brands.json' && /[?&]brands=test/.test(req.headers.referer || '')) {
    // &slowbrands: the brand list arrives 1 s late, after the cars (as can happen on the live site).
    if (/[?&]slowbrands\b/.test(req.headers.referer || '')) await new Promise((r) => setTimeout(r, 1000));
    const brands = [{ name: 'BYD', logo: 'assets/brands/byd.webp' }, { name: 'Lynk & Co', logo: 'site/brands/pad-wordmark.webp' },
      { name: 'Hongqi', logo: 'site/brands/pad-white.webp' }, { name: 'Avatr', logo: 'site/brands/pad-nocors.webp' },
      { name: 'Tesla', logo: 'assets/brands/tesla.png' }, { name: 'Zeekr', logo: 'assets/brands/zeekr.png' }];
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ version: 1, brands }));
    return;
  }
  // ?brands=none: the admin brand list is saved and empty (the 'about' tests, with &cars=0 so no car adds a brand).
  if (path === '/__offline/storage/v1/object/public/car-photos/site/brands.json' && /[?&]brands=none/.test(req.headers.referer || '')) {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ version: 1, brands: [] }));
    return;
  }
  // News on the test pages: tests/fixtures/news.json (30 items), never the real data/news.json and never the network.
  // ?news=empty: no items; ?news=missing: the file does not exist (404).
  if (path === '/data/news.json' && /\/tests\/site\//.test(req.headers.referer || '')) {
    const ref = req.headers.referer || '';
    if (/[?&]news=missing\b/.test(ref)) { res.writeHead(404).end('not found'); return; }
    const body = /[?&]news=empty\b/.test(ref) ? JSON.stringify({ updatedAt: '2026-12-16T12:00:00.000Z', source: 'CarNewsChina', items: [] })
      : await readFile(join(ROOT, 'tests', 'fixtures', 'news.json'));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(body);
    return;
  }
  // Test articles (tests/fixtures/news/<id>.json, ids a000000001…). Matched by file, not by Referer: an item opened
  // from a card has moved the address to /news.html?id=… (the test pages have <base href="/">).
  const article = /^\/data\/news\/(a\d{9})\.json$/.exec(path);
  if (article) {
    try {
      const body = await readFile(join(ROOT, 'tests', 'fixtures', 'news', article[1] + '.json'));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end('not found'); }
    return;
  }
  // Stand-in photos for the public-page tests: a coloured picture with its file name, so screenshots show what is where.
  if (path.startsWith('/__offline/storage/v1/object/public/') && /\.(webp|jpe?g|png)$/i.test(path)) {
    const name = path.split('/').slice(-2).join('/');
    const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    const color = /red/.test(name) ? '#9b1c22' : /black/.test(name) ? '#202024' : /white/.test(name) ? '#d9d9d9' : /silver/.test(name) ? '#8d9299' : `hsl(${hue},35%,35%)`;
    // A name with "portrait" is 800x1200, with "square" 1000x1000 (the 'gallery' tests); everything else 1200x800.
    const [W, H] = /portrait/.test(name) ? [800, 1200] : /square/.test(name) ? [1000, 1000] : [1200, 800];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${color}"/>` +
      `<text x="${W / 2}" y="${H / 2 + 20}" font-family="sans-serif" font-size="48" fill="#fff" stroke="#000" stroke-width="2" text-anchor="middle">${name.replace(/[<&]/g, '')}</text></svg>`;
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }).end(svg);
    return;
  }
  // /tests/site/<page>.html: a public page on the fake database (tests/seed-public.js), and nothing fetched from Supabase.
  const site = /^\/tests\/site\/([a-z]+)\.html$/.exec(path);
  if (site) {
    try {
      let html = await readFile(join(ROOT, site[1] + '.html'), 'utf8');
      html = html.replace('<head>', '<head>\n  <base href="/">')
        .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/[^"]+"><\/script>/,
          '<script src="tests/seed-public.js"></script>\n  <script src="tests/fake-supabase.js"></script>')
        .replace('<script src="js/config.js"></script>',
          '<script src="js/config.js"></script>\n  <script>SL_CONFIG.SUPABASE_URL = location.origin + "/__offline";</script>');
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html);
    } catch { res.writeHead(404).end('not found'); }
    return;
  }
  // /tests/crm.html: the real crm/index.html on the fake database. ?signedout=1 starts signed out, ?anon=1 as an anonymous session.
  if (path === '/tests/crm.html') {
    try {
      const q = new URL(req.url, 'http://x').searchParams;
      let html = await readFile(join(ROOT, 'crm', 'index.html'), 'utf8');
      html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/[^"]+"><\/script>/,
        `<script>window.FAKE = { latencyMs: 30, signedOut: ${q.has('signedout')}, anonymous: ${q.has('anon')} };</script>\n  <script src="../tests/fake-supabase.js"></script>`);
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(html);
    } catch { res.writeHead(404).end('not found'); }
    return;
  }
  const file = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(8765, '127.0.0.1', () => console.log('http://127.0.0.1:8765/'));
