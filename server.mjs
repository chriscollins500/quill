import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { Problem, problem, readPublic } from './lib/exchange.mjs';
import { parse, run, routes, messageLimit } from './lib/automation.mjs';
import { openapi } from './lib/openapi.mjs';

const host = '127.0.0.1';
const types = {
  '.zip': 'application/zip',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function body(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '') ||
      req.headers['content-encoding']) {
    throw new Problem(415, 'Send uncompressed application/json.');
  }
  const tooLarge = new Problem(413, 'JSON request exceeds 8 MiB. Use files in exchange/ for large inputs.');
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    // Drain a bounded final packet so Windows can deliver the HTTP error before closing.
    if (length > messageLimit + 65536) throw tooLarge;
    if (length > messageLimit) continue;
    chunks.push(chunk);
  }
  if (length > messageLimit) throw tooLarge;
  return parse(Buffer.concat(chunks, length));
}

function checkHost(req) {
  const target = host + ':' + req.socket.localPort;
  const headers = req.headersDistinct;
  if (headers.host?.length !== 1 || headers.host[0] !== target ||
      (headers.origin && (headers.origin.length !== 1 || headers.origin[0] !== 'http://' + target)) ||
      (headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) {
    throw new Problem(403, 'Use the local address shown at startup.');
  }
}

function authenticate(req, token) {
  const supplied = Buffer.from(req.headers.authorization ?? '');
  if (req.headersDistinct.authorization?.length !== 1 || supplied.length !== token.length ||
      !timingSafeEqual(supplied, token)) {
    throw new Problem(401, 'Supply the bearer token for this local server.');
  }
}

async function serve(req, res, token, signal) {
  const route = req.url;
  if (!route.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Problem(405, 'Use GET or HEAD.');
    const path = route.split('?')[0];
    const bytes = await readPublic(path);
    res.writeHead(200, {
      'Content-Type': types[path === '/' ? '.html' : extname(path).toLowerCase()],
      'Content-Length': bytes.length,
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(bytes);
    return;
  }
  authenticate(req, token);
  const catalog = route === '/api/v1/tools' ? { routes } : route === '/api/v1/openapi.json' ? openapi : null;
  const entry = routes.find(r => r.path === route);
  if (!catalog && !entry) throw new Problem(404, 'Use GET /api/v1/tools for available operations.');
  const method = catalog ? 'GET' : entry.method;
  if (req.method !== method) throw new Problem(405, 'Use ' + method + '.');
  if (catalog) return json(res, 200, catalog);
  const args = method === 'POST' ? await body(req) : {};
  const result = await run(route.split('/').at(-1), args, { http: true, signal });
  if (result.bytes) {
    res.writeHead(200, {
      'Content-Disposition': 'attachment; filename="card' + result.extension + '"',
      'Content-Type': result.type, 'Content-Length': result.bytes.length, 'X-Card-SHA256': result.sha256,
    });
    res.end(result.bytes);
  } else json(res, 200, result);
}

export function makeServer(secret) {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9._~-]{32,128}$/.test(secret)) {
    throw new Error('Use 32–128 random URL-safe characters for ST_CARD_TOKEN or leave it unset.');
  }
  const token = Buffer.from('Bearer ' + secret);
  let active = 0;
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, requireHostHeader: true }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const abort = new AbortController();
    res.once('close', () => abort.abort());
    let counted = false;
    try {
      checkHost(req);
      if (req.url.startsWith('/api/')) {
        if (active >= 2) throw new Problem(429, 'Two operations are active. Retry shortly.');
        active++;
        counted = true;
      }
      await serve(req, res, token, abort.signal);
    } catch (err) {
      if (res.destroyed || res.headersSent) return;
      const { status, message } = problem(err);
      if (!req.complete) res.setHeader('Connection', 'close');
      if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      json(res, status, { error: message });
    } finally {
      if (counted) active--;
    }
  });
  server.maxConnections = 32;
  server.setTimeout(45_000, socket => socket.destroy());
  return server;
}

if (import.meta.main) {
  const provided = process.env.ST_CARD_TOKEN;
  const secret = provided ?? randomBytes(32).toString('base64url');
  const server = makeServer(secret);
  server.listen(Number(process.env.PORT ?? 4198), host, () => {
    console.log('Editor    http://' + host + ':' + server.address().port + '/');
    console.log('REST API  /api/v1/tools');
    if (provided === undefined) console.log('Local session token (keep private)  ' + secret);
    else console.log('Using ST_CARD_TOKEN from this process.');
  });
}
