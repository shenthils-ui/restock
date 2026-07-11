// Static server that simulates GitHub Pages for verification:
//  - the site lives under a subpath (e.g. /restock/),
//  - unknown paths return HTTP 404 with the contents of 404.html (this is
//    exactly how Pages serves SPA deep links on a first visit),
//  - no directory listings, no fallbacks other than 404.html.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

export function startPagesServer({ dir, base = '/', port = 0 }) {
  const notFoundPage = path.join(dir, '404.html');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let pathname = decodeURIComponent(url.pathname);

    const send404 = () => {
      if (fs.existsSync(notFoundPage)) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(notFoundPage));
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404');
      }
    };

    if (!pathname.startsWith(base)) {
      // Pages would show the site-wide 404 here too.
      return send404();
    }
    let rel = pathname.slice(base.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.join(dir, rel);
    if (!file.startsWith(path.resolve(dir))) return send404();
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send404();
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

// Run directly: node scripts/pages-server.mjs [dir] [base] [port]
if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir = 'dist-standalone', base = '/restock/', port = '8931'] = process.argv.slice(2);
  startPagesServer({ dir: path.resolve(dir), base, port: parseInt(port, 10) }).then(({ port: p }) => {
    console.log(`Simulated GitHub Pages at http://127.0.0.1:${p}${base}`);
  });
}
