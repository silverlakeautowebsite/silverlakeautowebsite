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
  const file = normalize(join(ROOT, path.endsWith('/') ? path + 'index.html' : path));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(8765, '127.0.0.1', () => console.log('http://127.0.0.1:8765/'));
