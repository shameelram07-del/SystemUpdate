// Small HTTP server: serves the dashboard and a JSON API.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCache } from './aggregator.js';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
const REFRESH_MINUTES = Number(process.env.REFRESH_MINUTES ?? 10);
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const cache = createCache({ refreshMs: REFRESH_MINUTES * 60_000 });

function sendJson(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function serveStatic(res, pathname) {
  const rel = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
  const file = join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    sendJson(res, 404, { error: 'Not found' });
  }
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname === '/api/snapshot' && req.method === 'GET') return sendJson(res, 200, await cache.get());
    if (pathname === '/api/refresh' && req.method === 'POST') return sendJson(res, 200, await cache.refresh());
    if (req.method === 'GET') return serveStatic(res, pathname);
    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SystemUpdate running at http://${HOST}:${PORT} (refresh every ${REFRESH_MINUTES} min)`);
  cache.refresh().catch((err) => console.error('Initial refresh failed:', err));
});

setInterval(() => cache.refresh().catch((err) => console.error('Refresh failed:', err)), REFRESH_MINUTES * 60_000).unref();
