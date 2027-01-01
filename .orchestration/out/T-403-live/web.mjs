// Serves a finished build and passes /api on, like vite preview.
import http from 'node:http'; import { readFile } from 'node:fs/promises'; import path from 'node:path';
const [dir, port, api] = [process.argv[2], Number(process.argv[3]), new URL(process.argv[4])];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  if (req.url.startsWith('/api')) {
    const up = http.request({ host: api.hostname, port: api.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); }); res.on('close', () => up.destroy()); return void req.pipe(up);
  }
  const file = path.join(dir, path.normalize(new URL(req.url, 'http://x').pathname));
  const body = await readFile(file).catch(() => null); const name = body ? file : path.join(dir, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(name)] ?? 'application/octet-stream' }); res.end(body ?? await readFile(name));
}).listen(port, '127.0.0.1');
