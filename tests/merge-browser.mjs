// node tests/merge-browser.mjs [--http]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { makeServer } from '../server.mjs';
import '../js/codec.js';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const html = new URL('../Quill.html', import.meta.url);
const http = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
try {
  if (http) await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  const url = http ? 'http://127.0.0.1:' + http.address().port + '/' : html.href;
  const page = await browser.newPage({
    acceptDownloads: true,
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  if (!http) await page.context().setOffline(true);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(file:|blob:|data:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push('Nonlocal request');
  });
  page.setDefaultTimeout(6000);
  console.log(
    browser.version(),
    url,
    hash(await readFile(http ? new URL('../js/lore.js', import.meta.url) : html))
  );
  await page.goto(url);
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const tab = () => page.locator('nav').getByText('Lorebook', { exact: true }).click();
  const exported = async () => {
    const pending = page.waitForEvent('download');
    await page.locator('#export').click();
    return CardCodec.readPng(await readFile(await (await pending).path())).card.data.character_book;
  };
  const upload = async (value) => {
    const chooser = page.waitForEvent('filechooser');
    await btn('Import lorebook').click();
    await (
      await chooser
    ).setFiles({
      name: 'Tide.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    });
  };
  await saved();
  await tab();
  const book = await exported();
  const source = {
    spec: 'lorebook_v3',
    data: {
      name: 'Seaside',
      description: 'New settings',
      extensions: { a: 2 },
      token_budget: 60,
      entries: [
        {
          ...book.entries[0],
          comment: 'Tides',
          content: 'Waves sweep the bay.',
          extensions: { custom: { id: 1, nil: null } },
        },
        { ...book.entries[0], id: 'dup' },
        { ...book.entries[0], id: '1', comment: 'Clouds', enabled: false },
      ],
    },
  };
  await upload(source);
  await page.locator('dialog[open]').waitFor();
  assert.equal(await btn('Merge entries').count(), 1, 'Offer merge on existing book');
  assert.match(await page.locator('#panel').innerText(), /2 to add.+1 duplicate.+1 ID change/);
  assert.match(await page.locator('#panel').innerText(), /entries only/);
  await page.locator('#panel summary').filter({ hasText: 'ID changes' }).click();
  assert.match(await page.locator('#panel').innerText(), /0 → 2/);
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth
    )
  );
  await btn('Cancel').click();
  assert.deepEqual(await exported(), book);
  assert(await btn('Undo').isDisabled());
  await upload(source);
  await btn('Merge entries').click();
  await saved();
  const merged = {
    ...book,
    entries: [...book.entries, { ...source.data.entries[0], id: 2 }, source.data.entries[2]],
  };
  assert.deepEqual(await exported(), merged);
  await btn('Undo').click();
  await saved();
  assert.deepEqual(await exported(), book);
  assert(await btn('Undo').isDisabled());
  await btn('Redo').click();
  await saved();
  await page.reload();
  await saved();
  await tab();
  assert.deepEqual(await exported(), merged);
  await upload(source);
  assert(await btn('Merge entries').isDisabled());
  await page.getByLabel('Include duplicates', { exact: true }).check();
  assert(await btn('Merge entries').isEnabled());
  await btn('Merge entries').click();
  await saved();
  assert.equal((await exported()).entries.length, 6);
  await btn('Undo').click();
  await saved();
  await upload({ ...source.data, entries: [book.entries[0], book.entries[0]] });
  await page.getByText(/unique, safe ID/).waitFor();
  assert.deepEqual(await exported(), merged);
  await page.setViewportSize({ width: 1280, height: 800 });
  await upload(source);
  await btn('Replace lorebook').click();
  await saved();
  assert.deepEqual(await exported(), source.data);
  await btn('Undo').click();
  await saved();
  assert.deepEqual(await exported(), merged);
  // A native World Info file with an ID collision and a custom entry field.
  const world = {
    entries: {
      0: {
        uid: 0,
        key: ['hawthorn'],
        content: 'Under the hawthorn.',
        order: 0,
        disable: true,
        custom: { tags: ['x'] },
      },
    },
  };
  await upload(world);
  await btn('Merge entries').click();
  await saved();
  const converted = await exported();
  assert.equal(converted.entries.at(-1).id, 3);
  assert.equal(converted.entries.at(-1).enabled, false);
  assert.equal(converted.entries.at(-1).insertion_order, 0);
  assert.deepEqual(converted.entries.at(-1).extensions.quill_world_info.custom, world.entries[0].custom);
  await btn('Undo').click();
  await saved();
  assert.deepEqual(await exported(), merged);
  // A merge into an oversized book must stay a preview. Replacement remains
  // available as a separate deliberate action.
  const big = {
    extensions: {},
    entries: Array.from({ length: 10000 }, (_, i) => ({
      keys: [],
      content: String(i),
      enabled: false,
      extensions: {},
      use_regex: false,
      insertion_order: 0,
    })),
  };
  await upload(big);
  await page.getByText(/cannot exceed 10,000/).waitFor();
  assert(await btn('Merge entries').isDisabled());
  assert(await btn('Replace lorebook').isEnabled());
  await btn('Cancel').click();
  assert.deepEqual(await exported(), merged);
  // No existing book still takes the original single-step import path.
  await btn('Remove lorebook').first().click();
  await page.locator('dialog').getByRole('button', { name: 'Remove lorebook', exact: true }).click();
  await saved();
  await upload(source);
  await page.getByText('Imported 3 lore entries.').waitFor();
  assert.deepEqual(await exported(), source.data);
  assert.deepEqual(errors, []);
  console.log(
    'PASS merge preview, retained metadata, mobile, cancellation, undo/redo, reload, duplicates, rejected malformed import, replace, PNG export'
  );
} finally {
  await browser.close();
  http?.close();
}
