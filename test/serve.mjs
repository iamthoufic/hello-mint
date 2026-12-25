// Tiny static server for local development: npm run dev
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const root = join(import.meta.dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
http.createServer(async (q, r) => {
  const p = normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^([/\\]|\.\.)+/, '') || 'index.html';
  try { const b = await readFile(join(root, p)); r.writeHead(200, { 'content-type': types[extname(p)] || 'text/plain', 'cache-control': 'no-store' }); r.end(b); }
  catch { r.writeHead(404); r.end('not found'); }
}).listen(4173, '127.0.0.1', () => console.log('http://localhost:4173'));
