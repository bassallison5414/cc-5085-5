import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    const pathname = url.pathname;
    if (pathname === '/api/examples') {
      res.writeHead(200, { 'content-type': MIME['.json'] });
      res.end(JSON.stringify([
        { id: 'small-01', file: 'examples/small-01.json' },
        { id: 'complex-01', file: 'examples/complex-01.json' },
        { id: 'full-branches-01', file: 'examples/full-branches-01.json' },
        { id: 'pull-out-01', file: 'examples/pull-out-01.json' },
      ]));
      return;
    }
    let filePath;
    if (pathname === '/') filePath = join(ROOT, 'public/index.html');
    else if (pathname.startsWith('/examples/')) filePath = join(ROOT, pathname);
    else if (pathname.startsWith('/src/')) filePath = join(ROOT, pathname);
    else filePath = join(ROOT, 'public', pathname.replace(/^\/+/, ''));
    filePath = normalize(filePath);
    if (!filePath.startsWith(ROOT)) throw new Error('path escaped root');
    const data = await readFile(filePath);
    const mime = MIME[extname(filePath)] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' });
    res.end(data);
  } catch (err) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`not found: ${err.message}`);
  }
});

server.listen(PORT, () => {
  console.log(`belt-forge sandbox: http://localhost:${PORT}/`);
});
