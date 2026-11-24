// Minimal static file server for the demo site (no dependencies).
// Usage: node scripts/serve.mjs <root> <port>
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';

// Several roots can be joined with '+': the first root that has the file wins
// (e.g. `extension/dist+site` serves the dev harness next to the demo pages on one origin).
const roots = (process.argv[2] ?? 'site').split('+').map((r) => resolve(r));
const port = Number(process.argv[3] ?? 4173);

async function locate(pathname) {
  for (const root of roots) {
    let path = normalize(join(root, pathname));
    if (!path.startsWith(root)) continue;
    const info = await stat(path).catch(() => null);
    if (info?.isDirectory()) path = join(path, 'index.html');
    if (await stat(path).then((s) => s.isFile()).catch(() => false)) return path;
  }
  return null;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.ics': 'text/calendar; charset=utf-8',
  '.woff2': 'font/woff2',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = await locate(decodeURIComponent(url.pathname));
    if (!path) throw new Error('not found');
    const body = await readFile(path);
    res.writeHead(200, {
      'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}).listen(port, () => {
  console.log(`Serving ${roots.join(" + ")} at http://localhost:${port}`);
});
