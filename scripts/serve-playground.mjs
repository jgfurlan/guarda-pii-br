#!/usr/bin/env node
// Local static server for playground/dist/, bound to 127.0.0.1 only.

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(ROOT, 'playground', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const portArgIndex = process.argv.indexOf('--port');
const port = Number(
  (portArgIndex !== -1 ? process.argv[portArgIndex + 1] : undefined) ?? process.env.PORT ?? 4173,
);

if (!existsSync(join(DIST_DIR, 'index.html'))) {
  console.error('playground/dist/index.html not found. Run: node scripts/build-playground.mjs');
  process.exit(1);
}

const server = createServer((req, res) => {
  const urlPath = (req.url ?? '/').split('?')[0];
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = resolve(DIST_DIR, rel);

  if (!filePath.startsWith(DIST_DIR) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const contentType = MIME[extname(filePath)] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(readFileSync(filePath));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`guarda-pii-br playground listening on http://127.0.0.1:${port}/`);
});
