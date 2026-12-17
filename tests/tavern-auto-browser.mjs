// The actual standalone build runs on a loopback origin for access to Chromium's
// origin-private filesystem. Folder selection is simulated. Profile writes,
// encrypted backups, linkage, notification and the companion ZIP use Quill's UI.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import '../js/codec.js';

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const companion = 'extensions/Quill-Live/';
const journal = companion + 'changes.json';
const png = 'characters/Noor.png';
const chat = 'chats/Noor/Chat 4.jsonl';
const bundle = readFileSync('Quill.html');
const pass = 'temporary OPFS test';
const description = 'An astronomer tracking eclipses.';
const scene = 'A quiet evening beside the lighthouse.';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const archive = await CardCodec.readZip(readFileSync('tests/external/byaf/st-import-pr-4701.zip'));
const [name, bytes] = [...archive].find(([p]) => p.startsWith('Noor-'));
const changed = (a, b) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort();

async function prepare(page, installed) {
  const files = {
    'settings.json': Buffer.from('{"username":"Test reader"}'),
    'secrets.json': Buffer.from('{"sample":"never-send-01"}'),
    'characters/Lyra Vale.png': readFileSync('examples/Lyra Vale.png'),
    'chats/Lyra Vale/Away.jsonl': Buffer.from(
      '{"chat_metadata":{"scenario":"test"}}\n{"mes":"Another character"}'
    ),
    'extensions/other/changes.json': Buffer.from('{"test":"untouched"}'),
  };
  if (installed)
    for (const file of ['manifest.json', 'index.js', 'changes.json']) {
      files[companion + file] = readFileSync(companion + file);
    }
  await page.evaluate(
    async (files) => {
      const storage = await navigator.storage.getDirectory();
      const root = await storage.getDirectoryHandle('default-user', { create: true });
      const backups = await storage.getDirectoryHandle('backups', { create: true });
      window.showDirectoryPicker = async ({ id, mode }) => {
        if (mode === 'readwrite' && id === 'quill-library') return root;
        if (mode === 'readwrite' && id === 'quill-save-backups') return backups;
        throw Error('Unexpected picker ' + id);
      };
      for (const [path, data] of Object.entries(files)) {
        let dir = root;
        const parts = path.split('/');
        const leaf = parts.pop();
        for (const bit of parts) dir = await dir.getDirectoryHandle(bit, { create: true });
        const out = await (await dir.getFileHandle(leaf, { create: true })).createWritable();
        await out.write(Uint8Array.fromBase64(data));
        await out.close();
      }
      const open = FileSystemFileHandle.prototype.createWritable;
      window.attempts = [];
      FileSystemFileHandle.prototype.createWritable = async function (options) {
        window.attempts.push(this.name);
        if (this.name === window.denyFile)
          throw new DOMException('Synthetic lock on ' + this.name, 'NoModificationAllowedError');
        return open.call(this, options);
      };
      window.fixture = { root, backups };
    },
    Object.fromEntries(Object.entries(files).map(([p, b]) => [p, b.toString('base64')]))
  );
}

async function snapshot(page) {
  return page.evaluate(
    async ({ journal, png, chat }) => {
      const { root, backups } = window.fixture;
      const files = {},
        names = [];
      async function walk(folder, prefix) {
        for await (const h of folder.values()) {
          const path = prefix + h.name;
          if (h.kind === 'directory') await walk(h, path + '/');
          else {
            const bytes = await (await h.getFile()).arrayBuffer();
            files[path] = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex();
          }
        }
      }
      await walk(root, '');
      for await (const n of backups.keys()) names.push(n);
      const src = await TavernVault.directory(root);
      const text = async (p) => new TextDecoder().decode(await src.read(p));
      return {
        files,
        names,
        attempts: window.attempts.splice(0),
        changes: files[journal] ? JSON.parse(await text(journal)) : null,
        card: files[png] ? CardCodec.readPng(await src.read(png)).card.data.description : null,
        rows: files[chat]
          ? (await text(chat))
              .trim()
              .split('\n')
              .map((s) => JSON.parse(s))
          : [],
      };
    },
    { journal, png, chat }
  );
}

async function run(browser, installed) {
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const url = 'http://127.0.0.1/';
  await page.route('**/*', (route) => {
    const request = route.request().url();
    if (request === url) return route.fulfill({ body: bundle, contentType: 'text/html; charset=utf-8' });
    if (request !== url + 'favicon.ico') errors.push(request);
    return route.abort();
  });
  await page.goto(url);
  await page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  await prepare(page, installed);
  const panel = page.locator('.st-panel');
  const button = (name) => panel.getByRole('button', { name, exact: true });
  const linked = page.locator('#migration').getByRole('button', { name: 'Save to SillyTavern' });
  async function save(prior, expected, denied = '') {
    await page.evaluate((name) => (window.denyFile = name), denied);
    await panel.getByLabel('Backup passphrase', { exact: true }).fill(pass);
    await panel.getByLabel('Confirm passphrase', { exact: true }).fill(pass);
    await button('Back up and save').click();
    const rolledBack = denied === 'Noor.png';
    if (rolledBack) await panel.getByText(/rolled back/).waitFor();
    else await panel.getByText('Saved to SillyTavern', { exact: true }).waitFor();
    assert.match(await panel.innerText(), expected);
    await button(rolledBack ? 'Close' : 'Done').click();
    await linked.waitFor();
    const after = await snapshot(page);
    assert.equal(after.names.length, prior.names.length + 1);
    const name = after.names.find((n) => !prior.names.includes(n));
    assert.match(name, /\.qst$/);
    const paths = await page.evaluate(
      async ({ name, password }) => {
        const file = await (await window.fixture.backups.getFileHandle(name)).getFile();
        return (await TavernVault.inspect(file, { password })).paths;
      },
      { name, password: pass }
    );
    assert.equal(paths.length, 11);
    assert(paths.includes(png) && paths.includes(chat) && !paths.includes(journal));
    return after;
  }
  const initial = await snapshot(page);
  await page
    .locator('#load')
    .setInputFiles({ name, buffer: Buffer.from(bytes), mimeType: 'application/zip' });
  await page.locator('#title').filter({ hasText: 'Noor' }).waitFor();
  await page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  await page.locator('#tavern').click();
  if (installed) {
    await panel.locator('summary').filter({ hasText: 'Quill Live' }).click();
    const [zip] = await Promise.all([page.waitForEvent('download'), button('Get Quill Live').click()]);
    assert.equal(zip.suggestedFilename(), 'quill-live.zip');
    const payload = readFileSync(await zip.path());
    assert.deepEqual(payload, readFileSync('assets/quill-live.zip'));
    const files = await CardCodec.readZip(payload);
    assert.equal(files.size, 3);
    for (const [path, contents] of files) {
      assert.match(path, /^Quill-Live\/(manifest\.json|changes\.json|index\.js)$/);
      assert.deepEqual(Buffer.from(contents), readFileSync('extensions/' + path));
    }
  }
  await button('Save to SillyTavern').click();
  await button('Choose profile folder').click();
  await button('Backup folder').click();
  const ok = /Update sent to Quill Live/;
  const created = await save(initial, installed ? ok : /Refresh the SillyTavern tab/);
  for (const [p, digest] of Object.entries(initial.files))
    if (p !== journal) assert.equal(created.files[p], digest, p);
  assert.equal(changed(initial.files, created.files).length, installed ? 12 : 11);
  assert(created.rows.length > 1);
  if (installed) {
    const [first] = created.changes.events;
    assert.deepEqual(initial.changes, { version: 1, events: [] });
    assert.equal(created.changes.version, 1);
    assert.equal(created.changes.events.length, 1);
    assert.equal(first.avatar, 'Noor.png');
    assert.match(first.id, /^[\da-f-]{36}$/i);
    assert.deepEqual(first.chats, []);
    assert.equal(typeof first.world, 'boolean');
    assert(created.attempts.indexOf('Noor.png') < created.attempts.indexOf('changes.json'));
    const editor = page.locator('.backyard-editor');
    await page.locator('#migration').getByRole('button', { name: 'Scenarios & images' }).click();
    await editor.getByLabel('Narrative', { exact: true }).fill(scene);
    await editor.getByRole('button', { name: 'Apply changes' }).click();
    await editor.waitFor({ state: 'detached' });
    const desc = page.getByLabel('Description', { exact: true });
    await desc.fill(description);
    await linked.click();
    // Fail the PNG after the linked scene write. No subscriber should see
    // a notification for the rolled-back transaction, even briefly.
    const rolledBack = await save(created, /Synthetic lock on Noor\.png/, 'Noor.png');
    assert.deepEqual(rolledBack.files, created.files);
    assert.deepEqual(rolledBack.attempts.slice(1), ['Chat 4.jsonl', 'Noor.png', 'Chat 4.jsonl']);
    await linked.click();
    const edited = await save(rolledBack, ok);
    assert.deepEqual(changed(created.files, edited.files), [png, chat, journal].sort());
    assert.equal(edited.card, description);
    assert.equal(edited.rows[0].chat_metadata.scenario, scene);
    assert.deepEqual(edited.rows.slice(1), created.rows.slice(1));
    assert.equal(edited.changes.events.length, 2);
    assert.deepEqual(edited.changes.events[0], first);
    const update = edited.changes.events[1];
    assert.notEqual(update.id, first.id);
    assert.equal(update.avatar, first.avatar);
    assert.equal(update.chats.length, 1);
    const [delta] = update.chats;
    assert.equal(delta.key, hash('Chat 4'));
    assert.equal(delta.after, hash(edited.rows));
    assert.equal(delta.count, created.rows.length - 1);
    assert(!delta.inserted);
    assert.deepEqual(delta.rows, []);
    const previous = created.rows[0].chat_metadata;
    assert.equal(delta.meta.scenario, hash(previous.scenario));
    assert.equal(delta.meta.integrity, hash(previous.integrity));
    assert.notEqual(previous.integrity, edited.rows[0].chat_metadata.integrity);
    const raw = JSON.stringify(edited.changes);
    for (const token of [
      scene,
      description,
      pass,
      'never-send-01',
      created.rows[1].mes,
      previous.scenario,
      'Chat 4',
    ])
      if (token) assert(!raw.includes(token), 'Journal exposed private content');
    await desc.fill('A revised description during a notification outage.');
    await linked.click();
    const failed = await save(edited, /Quill Live could not be notified/, 'changes.json');
    assert(failed.attempts.includes('changes.json'));
    assert.deepEqual(changed(edited.files, failed.files), [png]);
    assert.equal(failed.card, await desc.inputValue());
    await linked.click();
    await panel.getByText(/No changes to save/).waitFor();
    await button('Done').click();
    console.log(
      'PASS companion ZIP, Noor BYAF save, silent rollback, linked chat update, two notices and notification failure isolation'
    );
  } else {
    assert.equal(created.changes, null);
    assert(!created.attempts.includes('changes.json'));
    console.log('PASS companion absent, native save completed without creating extension files');
  }
  assert.deepEqual(errors, []);
  await page.close();
}

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
try {
  await run(browser, false);
  if (!process.argv.includes('--absent-only')) await run(browser, true);
  console.log('PASS standalone Quill', browser.version(), createHash('sha256').update(bundle).digest('hex'));
} finally {
  await browser.close();
}
