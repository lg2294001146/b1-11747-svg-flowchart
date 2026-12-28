// Zero-dependency static server for the reference app.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = dirname(fileURLToPath(import.meta.url));
const inputsDir = resolve(appDir, '..', '02-inputs');
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/** Maps a URL path to a file inside the app or inputs directory, or null if it escapes both. */
function toFile(pathname) {
  let path = pathname.replace(/^\/03-reference-app(?=\/|$)/, '') || '/';
  let base = appDir;
  if (path.startsWith('/02-inputs/')) {
    base = inputsDir;
    path = path.slice('/02-inputs'.length);
  }
  if (path.endsWith('/')) path += 'index.html';
  const file = resolve(join(base, path));
  return file.startsWith(base + sep) ? file : null;
}

const server = createServer(async (request, response) => {
  const send = (status, type, body) => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : body);
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    send(405, 'text/plain', 'Method Not Allowed');
    return;
  }
  try {
    const { pathname } = new URL(request.url, 'resolve://local');
    // Without the trailing slash, relative asset paths would resolve against the parent.
    if (pathname === '/03-reference-app') {
      response.writeHead(301, { Location: '/03-reference-app/' });
      response.end();
      return;
    }
    const file = toFile(decodeURIComponent(pathname));
    if (!file) {
      send(403, 'text/plain', 'Forbidden');
      return;
    }
    send(200, TYPES[extname(file)] || 'application/octet-stream', await readFile(file));
  } catch {
    send(404, 'text/plain', 'Not Found');
  }
});

server.listen(port, host, () => {
  console.log(`Saga flowchart demo: serving on ${host} port ${server.address().port}`);
});
