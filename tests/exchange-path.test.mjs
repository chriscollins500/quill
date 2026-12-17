import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Problem, readInput, readPublic, writeOutput } from '../lib/exchange.mjs';

const refused = status => error => error instanceof Problem && error.status === status;

test('public routes serve the exact editor dependency graph and runtime assets', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url));
  assert.deepEqual(await readPublic('/'), page);
  const routes = new Set(['/index.html', '/assets/blank.png', '/assets/lyra.png', '/assets/quill-live.zip']);
  for (const [, file] of page.toString().matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.match(file, /^(?:js\/|assets\/)?[a-z0-9_-]+\.(?:js|css|svg)$/);
    routes.add('/' + file);
  }
  for (const route of routes) {
    const bytes = await readFile(new URL('..' + route, import.meta.url));
    assert.deepEqual(await readPublic(route), bytes, route);
  }
});

test('unknown public files and aliases fail at routing, before filesystem lookup', async () => {
  for (const route of [
    '/assets/private.png', '/js/private.js', '/assets/backup.zip', '/assets/quill-live.zip.pending',
    '/exchange/portrait.png', '/assets/../exchange/portrait.png', '/js/../js/card.js',
    '/js/%2e%2e/assets/lyra.png', '/js%2fcard.js', '/js//card.js', '/js\\card.js',
    '/index.html/..', '//index.html', '/js/card.js:stream', '/js/card.js\0', '/js/card.js\n',
    '/assets/C:/portrait.png', '/js/con.js', '/.git/config', '/server.mjs', '/lib/exchange.mjs',
  ]) {
    await assert.rejects(async () => readPublic(route), refused(404), route);
  }
});

test('exchange rejects ambiguous paths and suffixes before opening or staging a file', async () => {
  // An abort precludes writes even if a future validation regression accepts a name.
  const signal = AbortSignal.abort();
  for (const name of [
    '../x.json', '..\\x.json', '/tmp/x.json', 'C:x.json', 'C:\\x.json', '\\\\server\\share\\x.json',
    'part/../x.json', 'part\\..\\x.json', 'x.json:stream.json', 'x\0.json', 'x.json\n',
    'NUL.any.json', 'Com¹.json', 'LPT9 .json', 'x.jſon', 'x.json.pending', 'x'.repeat(124) + '.json',
  ]) {
    await assert.rejects(async () => readInput(name), refused(400), name);
    await assert.rejects(writeOutput(name, '.json', new Uint8Array(), signal), refused(400), name);
  }
  await assert.rejects(async () => readInput('image.json', '.png'), refused(400));
});

test('simple Unicode filenames, internal dots, and mixed-case supported suffixes still resolve', async () => {
  for (const ext of ['PNG', 'Json', 'BYAF', 'charx', 'yml', 'YAML']) {
    const name = 'Lýra 星 (version 1.2) ' + randomUUID() + '.' + ext;
    await assert.rejects(async () => readInput(name), { code: 'ENOENT' }, name);
  }
});
