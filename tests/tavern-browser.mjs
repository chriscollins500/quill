// --http uses Chromium's origin-private filesystem. Only picker decisions are
// simulated. The standalone path drives a real webkitdirectory input, file
// download and re-open. Neither path opens a personal SillyTavern profile.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeServer } from '../server.mjs';
import { avifBase64 } from './tavern-art.mjs';
import '../js/codec.js';
import '../js/card.js';
import '../js/tavern-index.js';
import '../js/tavern-vault.js';

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const bundle = process.argv.includes('--bundle');
const http = bundle || process.argv.includes('--http');
const server = http ? makeServer(randomBytes(32).toString('hex')) : null;
const password = 'browser-test-only';
const stamp = Date.parse('2026-01-01T00:00:00Z');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const card = fs.readFileSync('examples/Lyra Vale.png');
const art = fs.readFileSync('assets/blank.png');
const partner = Cards.blank();
const defaults = {
  first_mes: 'The public greeting.',
  alternate_greetings: ['A public alternative.'],
  scenario: 'A bright morning in the garden.',
  mes_example: '<START>\nIris: A public example.',
  system_prompt: 'Stay curious.',
};
Object.assign(partner.data, defaults, { name: 'Iris' });
const privateOpening = 'A private reply in the observatory.';
const privateScene = 'Standing by the telescope.';
const iris = Buffer.from(CardCodec.writePng(art, Cards.serialize(partner, 2), Cards.serialize(partner, 3)));
const json = (s) => Buffer.from(JSON.stringify(s));
const rows = (list) => Buffer.from(list.map((o) => JSON.stringify(o)).join('\r\n') + '\r\n');
const scene = 'Across the glass bridge.';
const background = 'user/images/Lyra Vale/Night sky.png';
const shared = {
  'characters/Lyra Vale.png': card,
  'characters/Lyra Vale/Night.png': art,
  'characters/Iris.png': iris,
  // Only firstMessages gets populated. Hiding the export toggle whenever
  // messages is empty would make this saved turn impossible to exclude.
  'chats/Iris/Dawn.jsonl': rows([
    { chat_metadata: { scenario: privateScene, system_prompt: 'Follow the stars.' } },
    { name: 'Iris', is_user: false, mes: privateOpening, send_date: stamp },
  ]),
  'chats/Lyra Vale/Evening.jsonl': rows([
    {
      user_name: 'unused',
      character_name: 'unused',
      chat_metadata: {
        scenario: scene,
        world_info: 'Aurel',
        chat_backgrounds: ['/user/images/Lyra%20Vale/Night%20sky.png'],
        custom_background: 'url("/user/images/Lyra%20Vale/Night%20sky.png")',
      },
    },
    { name: 'Lyra Vale', is_user: false, mes: 'The bridge is turning.', send_date: stamp },
    { name: 'Ari', is_user: true, mes: 'Where?', send_date: stamp + 50 },
    {
      name: 'Lyra Vale',
      is_user: false,
      mes: 'West.',
      swipes: ['East.', 'West.'],
      swipe_id: 1,
      send_date: stamp + 100,
    },
  ]),
  [background]: art,
  'worlds/Aurel.json': json({ entries: {} }),
  'groups/73.json': json({
    id: '73',
    members: ['Lyra Vale.png', 'Iris.png'],
    chats: ['group-1', 'group-absent'],
    chat_id: 'group-1',
  }),
  'group chats/group-1.jsonl': rows([
    { name: 'Iris', is_user: false, mes: '<img src="https://example.invalid/trap">', send_date: stamp },
  ]),
};
const complete = {
  ...shared,
  'settings.json': json({ test: false }),
  'secrets.json': json({ example: 'fixture-only-private-value' }),
  'extensions/mock/index.js': Buffer.from('throw Error("fixture is data only")'),
  'backgrounds/Unused.png': art,
  'unrecognized/empty.bin': Buffer.alloc(0),
};
const emptyDir = 'empty';
const digests = (files) => Object.fromEntries(Object.entries(files).map(([p, v]) => [p, sha(v)]));
function scratch(files) {
  const base = fs.realpathSync(import.meta.dirname);
  const root = fs.mkdtempSync(path.join(base, '.tavern-browser-'));
  const identity = fs.lstatSync(root);
  const dirs = new Set();
  for (const [p, b] of Object.entries(files)) {
    const file = path.join(root, p);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (let dir = path.dirname(file); dir !== root; dir = path.dirname(dir)) dirs.add(dir);
    fs.writeFileSync(file, b, { flag: 'wx' });
  }
  return {
    root,
    cleanup() {
      assert.equal(path.dirname(root), base);
      assert.match(path.basename(root), /^\.tavern-browser-[\w-]+$/);
      const now = fs.lstatSync(root);
      assert(now.dev === identity.dev && now.ino === identity.ino);
      for (const dir of [root, ...dirs]) {
        assert.equal(fs.realpathSync(dir), dir);
        assert(!fs.lstatSync(dir).isSymbolicLink());
      }
      const verified = Object.entries(files).map(([p, b]) => {
        const file = path.join(root, p);
        const stat = fs.lstatSync(file);
        assert(
          stat.isFile() &&
            stat.nlink === 1 &&
            fs.realpathSync(file) === file &&
            file.startsWith(root + path.sep)
        );
        assert.equal(sha(fs.readFileSync(file)), sha(b));
        return file;
      });
      for (const file of verified) fs.unlinkSync(file);
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) fs.rmdirSync(dir);
      fs.rmdirSync(root);
    },
  };
}
async function setPickers(page) {
  await page.evaluate(
    async ({ contents, empty }) => {
      const storage = await navigator.storage.getDirectory();
      const get = async (name) => storage.getDirectoryHandle(name, { create: true });
      const install = await get('SillyTavern');
      const data = await install.getDirectoryHandle('data', { create: true });
      const source = await data.getDirectoryHandle('default-user', { create: true });
      window.testSource = source;
      await data.getDirectoryHandle('_cache', { create: true });
      await (
        await data.getDirectoryHandle('other', { create: true })
      ).getDirectoryHandle('characters', { create: true });
      for (const [path, raw] of Object.entries(contents)) {
        let d = source;
        const parts = path.split('/');
        const name = parts.pop();
        for (const bit of parts) d = await d.getDirectoryHandle(bit, { create: true });
        const writer = await (await d.getFileHandle(name, { create: true })).createWritable();
        await writer.write(Uint8Array.fromBase64(raw));
        await writer.close();
      }
      await source.getDirectoryHandle(empty, { create: true });
      const occupied = await get('occupied');
      const sentinel = await (await occupied.getFileHandle('keep.txt', { create: true })).createWritable();
      await sentinel.write('unchanged');
      await sentinel.close();
      window.actions = [];
      window.target = 'occupied';
      window.saveTarget = 'selected.qst';
      window.showDirectoryPicker = async ({ mode }) => {
        window.actions.push(mode);
        if (window.pickerError) throw new DOMException('Simulated cancel', window.pickerError);
        return mode === 'read' ? (window.pickInstall ? install : source) : get(window.target);
      };
      window.showSaveFilePicker = async ({ suggestedName }) => {
        window.actions.push(suggestedName);
        if (window.pickerError) throw new DOMException('Simulated cancel', window.pickerError);
        if (window.saveTarget === 'in-source') return source.getFileHandle('secrets.json');
        return storage.getFileHandle(window.saveTarget, { create: true });
      };
      window.recovered = async (folder) => {
        const files = {},
          dirs = [];
        async function walk(dir, path) {
          for await (const child of dir.values()) {
            const key = path + child.name;
            if (child.kind === 'directory') {
              dirs.push(key);
              await walk(child, key + '/');
            } else {
              const file = await child.getFile();
              const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
              files[key] = new Uint8Array(digest).toHex();
            }
          }
        }
        await walk(folder === 'default-user' ? source : await storage.getDirectoryHandle(folder), '');
        return { files, dirs };
      };
    },
    {
      contents: Object.fromEntries(Object.entries(complete).map(([k, v]) => [k, v.toString('base64')])),
      empty: emptyDir,
    }
  );
}
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const files = http ? null : scratch(complete);
try {
  if (server) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = http
    ? 'http://127.0.0.1:' + server.address().port + '/'
    : new URL('../Quill.html', import.meta.url).href;
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 832 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(?:blob:|data:|file:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push('External request');
  });
  page.setDefaultTimeout(8000);
  if (!http) await page.context().setOffline(true);
  // OPFS is unavailable on opaque file origins. Serve the exact standalone
  // bytes from the isolated loopback origin for real filesystem writes.
  if (bundle)
    await page.route(url, (route) =>
      route.fulfill({ path: 'Quill.html', contentType: 'text/html; charset=utf-8' })
    );
  await page.goto(url);
  if (!http) assert(await page.evaluate(() => typeof window.showDirectoryPicker === 'function'));
  await page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  if (http) await setPickers(page);
  const panel = page.locator('.st-panel');
  const btn = (name) => panel.getByRole('button', { name, exact: true });
  const field = (name) => panel.getByLabel(name, { exact: true });
  const alert = panel.locator('.st-alert');
  const open = async () => {
    await page.locator('#tavern').click();
    await btn('Choose profile folder').waitFor();
  };
  const wait = async () =>
    page.waitForFunction(() => !!document.querySelector('.st-panel .st-working:empty'));
  // The first restore write creates the marker. An accidental close must leave
  // the panel active so the explicit stop can communicate how to recover.
  const cancelOnWrite = () =>
    page.evaluate(() => {
      const proto = FileSystemWritableFileStream.prototype,
        write = proto.write;
      proto.write = async function (chunk) {
        proto.write = write;
        await write.call(this, chunk);
        document.querySelector('#close').click();
        document.querySelector('.st-working button').click();
      };
    });
  const fit = async (width, name) => {
    await page.setViewportSize({ width, height: 790 });
    assert(
      await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth),
      'Overflow at ' + width + ' in ' + name
    );
    if (process.argv.includes('--screenshots'))
      await page.screenshot({
        path: '.validation/tavern-' + name + '-' + width + '.png',
        animations: 'disabled',
      });
  };
  const choose = async () => {
    if (http) await btn('Choose profile folder').click();
    else await field('SillyTavern profile files').setInputFiles(files.root);
    await btn('Open Lyra Vale.png').waitFor();
    assert.equal(await panel.locator('.st-card').count(), 2);
  };
  const passwords = async () => {
    const submit = btn(http ? 'Save backup' : 'Download backup');
    await field('Backup passphrase').fill(password);
    await field('Confirm passphrase').fill('mismatch');
    assert(await submit.isDisabled());
    await field('Confirm passphrase').fill(password);
    assert(await submit.isEnabled());
    return submit;
  };

  const verify = async () => {
    await field('Backup passphrase').fill('wrong-passphrase');
    await btn('Verify backup').click();
    await alert.waitFor();
    assert.match(await alert.innerText(), /incorrect passphrase|authentication failed/i);
    await field('Backup passphrase').fill(password);
    await btn('Verify backup').click();
    await panel.getByText('Backup verified', { exact: true }).waitFor();
    assert.equal(await panel.locator('input[type=password]').count(), 0);
  };
  const checkMissingReference = async () => {
    const details = panel.locator('details').filter({ hasText: 'Missing references' });
    await details.locator('summary').click();
    await details.getByText('group chats/group-absent.jsonl', { exact: true }).waitFor();
    await details.locator('summary').click();
  };
  const backup = async (full) => {
    const mode = full ? 'full' : 'selection';
    if (full) await btn('Back up full profile').click();
    else {
      await field('Search characters').fill('LYRA');
      assert.equal(await panel.locator('.st-card').count(), 1);
      await field('Select Lyra Vale.png').check();
      await field('Search characters').fill('');
      await btn('Back up selection').click();
      await panel.getByText(/additional character/).waitFor();
      await checkMissingReference();
      await panel.getByText('Chats and scenarios', { exact: false }).click();
      await panel.getByText(scene, { exact: false }).waitFor();
      await panel.getByText('Chats and scenarios', { exact: false }).click();
    }
    await panel.getByText('Files to include', { exact: false }).click();
    const included = panel.locator('details').filter({ hasText: 'Files to include' }).locator('.st-list li');
    await included.first().waitFor();
    assert.deepEqual((await included.allTextContents()).sort(), Object.keys(full ? complete : shared).sort());
    await panel.getByText('Files to include', { exact: false }).click();
    const submit = await passwords();
    await fit(320, mode);
    await fit(1280, mode);
    if (!http) {
      const file = page.waitForEvent('download');
      await submit.click();
      const dl = await file;
      const bytes = fs.readFileSync(await dl.path());
      assert.match(dl.suggestedFilename(), /\.qst$/);
      assert(!bytes.includes('The bridge is turning.'));
      const info = await TavernVault.inspect(new Blob([bytes]), { password });
      assert.deepEqual(info.paths.sort(), Object.keys(shared).sort());
      await field('Quill backup').setInputFiles({
        name: 'test.qst',
        mimeType: 'application/octet-stream',
        buffer: bytes,
      });
      await verify();
      await checkMissingReference();
      await btn('Back').click();
      return;
    }
    if (!full) {
      await page.evaluate(() => (window.saveTarget = 'in-source'));
      await submit.click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /outside the profile/);
      await page.evaluate(() => (window.pickerError = 'AbortError'));
      await submit.click();
      await wait();
      assert(!(await alert.isVisible()));
      assert(await submit.isEnabled());
      await page.evaluate(() => (window.pickerError = ''));
      // Force cancellation between writes to a disposable OPFS stream.
      await page.evaluate(() => (window.saveTarget = 'cancelled.qst'));
      await cancelOnWrite();
      await submit.click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /cancelled/i);
      assert.equal(
        await page.evaluate(async () => {
          const storage = await navigator.storage.getDirectory();
          return (await (await storage.getFileHandle('cancelled.qst')).getFile()).size;
        }),
        0
      );
      // Simulate corruption after the encryption layer has verified its bytes.
      await page.evaluate(() => {
        window.saveTarget = 'damaged.qst';
        const proto = FileSystemWritableFileStream.prototype,
          write = proto.write;
        proto.write = function (chunk) {
          proto.write = write;
          const damage = chunk.slice();
          damage[0] ^= 1;
          return write.call(this, damage);
        };
      });
      await submit.click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /verification did not finish/i);
      await submit.click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /existing file intact/i);
    }
    await page.evaluate((target) => (window.saveTarget = target), mode + '.qst');
    await submit.click();
    await panel.getByText('Backup verified', { exact: true }).waitFor();
    assert.equal(await panel.locator('input[type=password]').count(), 0);
    await btn('Open backup').click();
    await verify();
    if (!full) await checkMissingReference();
    await fit(320, mode + '-verified');
    await fit(1280, mode + '-verified');
    if (!full) {
      await btn('Restore to empty folder').click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /empty destination/);
      assert.deepEqual((await page.evaluate(() => window.recovered('occupied'))).files, {
        'keep.txt': sha('unchanged'),
      });
      await page.evaluate(() => (window.target = 'cancelled'));
      await cancelOnWrite();
      await btn('Restore to empty folder').click();
      await alert.waitFor();
      assert.match(await alert.innerText(), /Restore cancelled.*incomplete/);
      assert.deepEqual(Object.keys((await page.evaluate(() => window.recovered('cancelled'))).files), [
        'quill-restore-incomplete.txt',
      ]);
    }
    await page.evaluate((name) => (window.target = name), mode);
    await btn('Restore to empty folder').click();
    await panel.getByText('Restore complete', { exact: true }).waitFor();
    const target = await page.evaluate((name) => window.recovered(name), mode);
    assert.deepEqual(target.files, digests(full ? complete : shared));
    assert.equal(target.dirs.includes(emptyDir), full);
    assert.deepEqual((await page.evaluate(() => window.recovered('default-user'))).files, digests(complete));
    await btn('Open restored folder').click();
    await btn('Open Lyra Vale.png').waitFor();
    await btn('Back').click();
  };
  await open();
  await fit(320, 'welcome');
  await fit(1280, 'welcome');
  if (http) {
    await page.evaluate(() => (window.pickerError = 'AbortError'));
    await btn('Choose profile folder').click();
    await wait();
    assert(!(await alert.isVisible()));
    await page.evaluate(() => (window.pickerError = ''));
    await page.evaluate(() => (window.pickInstall = true));
    await btn('Choose profile folder').click();
    await btn('default-user').waitFor();
    assert.equal(await btn('other').count(), 1);
    assert.equal(await btn('_cache').count(), 0);
    await btn('default-user').click();
    await btn('Open Lyra Vale.png').waitFor();
    await btn('Back').click();
    await page.evaluate(() => (window.pickInstall = false));
  }
  await choose();
  assert.equal(await btn('Back up full profile').count(), Number(http));
  await panel.locator('.st-thumb img').first().waitFor();
  await fit(320, 'library');
  await fit(1280, 'library');
  await backup(false);
  if (http) {
    await choose();
    await backup(true);
  }
  await choose();
  await btn('Open Lyra Vale.png').click();
  await page.getByText('Imported as a new draft', { exact: true }).waitFor();
  await page.locator('#migration').getByRole('button', { name: 'Scenarios & images' }).click();
  await page.getByLabel('Scenario title', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Scenario title', { exact: true }).inputValue(), 'Evening');
  assert.equal(await page.getByLabel('Narrative', { exact: true }).inputValue(), scene);
  const editor = page.locator('.backyard-editor');
  await editor
    .locator('.byaf-preview img')
    .first()
    .evaluate((img) => img.decode());
  await editor.getByRole('button', { name: 'History' }).click();
  assert.equal(await editor.locator('.byaf-speech').last().innerText(), 'West.');
  await editor.getByLabel('Message 2 swipe').selectOption('0');
  assert.equal(await editor.locator('.byaf-speech').last().innerText(), 'East.');
  await editor.getByRole('button', { name: 'Images' }).click();
  assert.equal(await editor.locator('.byaf-thumb, .byaf-card img').count(), 2);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await open();
  await choose();
  await field('Open card only').check();
  await btn('Open Iris.png').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#title').innerText(), 'Iris');
  const scenes = page.locator('#migration').getByRole('button', { name: 'Scenarios & images' });
  assert(!(await scenes.isVisible()));
  await open();
  await choose();
  await btn('Open Iris.png').click();
  await scenes.click();
  const narrative = editor.getByLabel('Narrative', { exact: true });
  assert.equal(await narrative.inputValue(), privateScene);
  assert.equal(await editor.getByLabel('First message', { exact: true }).inputValue(), privateOpening);
  const edited = 'Watching the sunrise from the telescope.';
  await narrative.fill(edited);
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await editor.waitFor({ state: 'detached' });
  for (const format of ['CHARX package', 'BYAF archive', 'SillyTavern BYAF']) {
    // Export without history first. The next full download must still have the
    // opening, proving the opt-out only affected that one copy.
    for (const include of [false, true]) {
      await page.locator('#formats').click();
      const formats = page.locator('#panel');
      const toggle = formats.getByLabel('Include saved chats and swipes', { exact: true });
      assert(await toggle.isVisible(), format + ' must offer to remove a lone opening');
      assert(await toggle.isChecked());
      assert.match(await formats.innerText(), /1 saved message\b/);
      if (!include) await toggle.uncheck();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        formats.getByText(format, { exact: true }).click(),
      ]);
      const bytes = fs.readFileSync(await download.path());
      const archive = await CardCodec.readZip(bytes);
      if (!include) {
        assert(!bytes.includes(privateOpening), format + ' leaked an opening in the raw download');
        for (const [name, data] of archive)
          assert(!Buffer.from(data).includes(privateOpening), format + ' leaked an opening in ' + name);
      }
      const read = (name) => JSON.parse(Buffer.from(archive.get(name)).toString('utf8'));
      const charx = format === 'CHARX package';
      const prefix = charx ? 'quill-byaf/' : '';
      const manifest = read(prefix + 'manifest.json');
      assert.equal(manifest.scenarios.length, 1);
      const scenario = read(prefix + manifest.scenarios[0]);
      assert.equal(scenario.narrative, edited);
      assert.equal(scenario.formattingInstructions, 'Follow the stars.');
      assert.deepEqual(scenario.messages, []);
      assert.deepEqual(
        scenario.firstMessages.map((turn) => turn.text),
        include ? [privateOpening] : []
      );
      const { data } = read(charx ? 'card.json' : 'quill-v1/v3.json');
      for (const [key, value] of Object.entries(defaults))
        assert.deepEqual(data[key], value, format + ' changed the card default for ' + key);
    }
  }
  console.log(
    'PASS isolated scenario edit and lone saved turn inclusion/exclusion in both BYAF formats and CHARX'
  );
  if (http) {
    const save = page.locator('#migration').getByRole('button', { name: 'Save to SillyTavern' });
    const description = page.getByLabel('Description', { exact: true });
    await description.fill('A cartographer of the night sky.');
    await page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
    await page.reload();
    await save.waitFor();
    await setPickers(page);
    await page.evaluate(() => {
      window.showDirectoryPicker = async ({ id }) =>
        id === 'quill-library' || window.badFolder
          ? window.testSource
          : (await navigator.storage.getDirectory()).getDirectoryHandle('automatic', { create: true });
    });
    await save.click();
    await btn('Choose original profile').click();
    await btn('Backup folder').waitFor();
    await page.evaluate(() => (window.badFolder = true));
    await btn('Backup folder').click();
    await alert.waitFor();
    assert.match(await alert.innerText(), /outside/);
    await page.evaluate(() => (window.badFolder = false));
    await btn('Backup folder').click();
    const confirm = btn('Back up and save');
    await field('Backup passphrase').fill(password);
    await field('Confirm passphrase').fill('mismatch');
    assert(await confirm.isDisabled());
    await field('Confirm passphrase').fill(password);
    await fit(320, 'save');
    await fit(1280, 'save');
    assert.deepEqual((await page.evaluate(() => window.recovered('default-user'))).files, digests(complete));
    // Refuse the final PNG write after one complete JSONL publication.
    await page.evaluate(() => {
      const impl = FileSystemWritableFileStream.prototype;
      const original = impl.write;
      impl.write = async function (bytes) {
        if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
          impl.write = original;
          throw Error('Simulated disk error');
        }
        return original.call(this, bytes);
      };
    });
    await confirm.click();
    await panel.getByText(/rolled back.*Simulated disk error/).waitFor();
    assert.deepEqual((await page.evaluate(() => window.recovered('default-user'))).files, digests(complete));
    await btn('Close').click();
    await save.click();
    await btn('Choose original profile').click();
    await btn('Backup folder').click();
    await field('Backup passphrase').fill(password);
    await field('Confirm passphrase').fill(password);
    await confirm.click();
    await panel.getByText('Saved to SillyTavern', { exact: true }).waitFor();
    await btn('Done').click();
    const after = await page.evaluate(async (pass) => {
      const backup = await (await navigator.storage.getDirectory()).getDirectoryHandle('automatic');
      const names = [];
      for await (const name of backup.keys()) names.push(name);
      names.sort();
      await TavernVault.inspect(await (await backup.getFileHandle(names[0])).getFile(), { password: pass });
      const saved = await (await backup.getFileHandle(names[1])).getFile();
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('readback', { create: true });
      await TavernVault.restore(saved, dir, { password: pass });
      const profile = await TavernVault.directory(window.testSource);
      const card = await CardIO.open(await profile.read('characters/Iris.png'), 'Iris.png');
      const text = new TextDecoder().decode(await profile.read('chats/Iris/Dawn.jsonl'));
      return {
        names,
        desc: card.card.data.description,
        chat: text
          .trim()
          .split('\n')
          .map((x) => JSON.parse(x)),
        before: (await window.recovered('readback')).files,
        after: (await window.recovered('default-user')).files,
      };
    }, password);
    assert.deepEqual(after.before, digests(shared));
    assert.equal(after.names.length, 2);
    assert.equal(after.desc, 'A cartographer of the night sky.');
    assert.equal(after.chat[0].chat_metadata.scenario, edited);
    assert.match(after.chat[0].chat_metadata.integrity, /^[0-9a-f-]{36}$/i);
    assert.equal(after.chat[1].mes, privateOpening);
    const old = digests(complete);
    assert.deepEqual(
      Object.keys(after.after)
        .filter((k) => old[k] !== after.after[k])
        .sort(),
      ['characters/Iris.png', 'chats/Iris/Dawn.jsonl']
    );
    await save.click();
    await panel.getByText(/No changes to save/).waitFor();
    await btn('Done').click();
    console.log(
      'PASS reconnected profile, refused nested backup, automatic backup restored before-image, exact two-file edit and clean reopen'
    );
    // Exercise the ordinary UI all the way from a blank draft, the importer
    // and the migration panel to a verified save and a second linked review.
    const finish = async (filename, expected, first = false) => {
      if (first) {
        await page.evaluate(() => {
          const picker = window.showDirectoryPicker;
          window.showDirectoryPicker = async (opts) =>
            opts.id === 'quill-library'
              ? (await navigator.storage.getDirectory()).getDirectoryHandle('SillyTavern')
              : picker(opts);
        });
        await btn('Choose profile folder').click();
        await btn('default-user').click();
        await btn('Backup folder').click();
      } else await btn('Use default-user').click();
      await panel.getByText('characters/' + filename, { exact: true }).waitFor();
      await field('Backup passphrase').fill(password);
      await field('Confirm passphrase').fill(password);
      if (first) {
        await fit(320, 'add');
        await fit(1280, 'add');
      }
      await confirm.click();
      await panel.getByText(/Refresh the SillyTavern tab/).waitFor();
      await btn('Done').click();
      await save.waitFor();
      const readback = await page.evaluate(async (filename) => {
        const profile = await TavernVault.directory(window.testSource);
        const result = CardCodec.readPng(await profile.read('characters/' + filename), {
          inspectFallback: true,
        });
        return {
          spec: result.card.spec,
          legacy: result.legacy.spec,
          name: result.card.data.name,
          description: result.card.data.description,
          scenario: result.card.data.scenario,
          first_mes: result.card.data.first_mes,
          chats: profile.paths.filter((p) => p.startsWith('chats/' + filename.slice(0, -4) + '/')).length,
        };
      }, filename);
      assert.equal(readback.spec, 'chara_card_v3');
      assert.equal(readback.legacy, 'chara_card_v2');
      for (const [k, v] of Object.entries(expected)) assert.equal(readback[k], v, k);
      await save.click();
      await panel.getByText(/No changes to save/).waitFor();
      await btn('Done').click();
    };
    await page.locator('#new').click();
    const name = page.getByLabel('Character name', { exact: true });
    await page.waitForFunction(() => document.querySelector('[aria-label="Character name"]').value === '');
    await name.fill('Mira');
    await description.fill('The harbor pilot.');
    await open();
    await btn('Save to SillyTavern').click();
    await finish('Mira.png', { name: 'Mira', description: 'The harbor pilot.', chats: 0 }, true);
    // A warm host has already made a thumbnail. A linked cover update
    // invalidates only that derived file and retains the original portrait.
    const thumb = 'thumbnails/avatar/Mira.png';
    await page.evaluate(async (base64) => {
      const folder = await window.testSource.getDirectoryHandle('thumbnails', { create: true });
      const dir = await folder.getDirectoryHandle('avatar', { create: true });
      const stream = await (await dir.getFileHandle('Mira.png', { create: true })).createWritable();
      await stream.write(Uint8Array.fromBase64(base64));
      await stream.close();
    }, art.toString('base64'));
    await page.locator('#picture').setInputFiles('assets/lyra.png');
    await page.getByText('Portrait updated', { exact: true }).waitFor();
    await save.click();
    await panel.getByText(/clear the cached thumbnail/).waitFor();
    await field('Backup passphrase').fill(password);
    await field('Confirm passphrase').fill(password);
    await confirm.click();
    await panel.getByText(/Refresh the SillyTavern tab/).waitFor();
    await btn('Done').click();
    const portrait = (await page.evaluate(() => window.recovered('default-user'))).files;
    assert(!Object.hasOwn(portrait, thumb));
    assert(Object.entries(portrait).some(([k, v]) => k.startsWith('characters/Mira/') && v === sha(art)));
    await save.click();
    await panel.getByText(/No changes to save/).waitFor();
    await btn('Done').click();
    console.log(
      'PASS updated linked cover, retired just the old thumbnail and recovered the original portrait'
    );
    await page.locator('#load').setInputFiles({ name: 'Iris.png', mimeType: 'image/png', buffer: iris });
    await page.waitForFunction(() => document.querySelector('#title').innerText === 'Iris');
    await page.locator('#formats').click();
    await page.locator('.choice').filter({ hasText: 'Save to SillyTavern' }).click();
    await finish('Iris (2).png', { name: 'Iris', scenario: defaults.scenario, chats: 0 });
    await page.keyboard.press('Control+k');
    await page.getByLabel('Search tools and fields').fill('upgrade');
    await page.keyboard.press('Enter');
    await page.getByLabel('Cards to upgrade').setInputFiles({
      name: 'Ada.yml',
      mimeType: 'application/yaml',
      buffer: Buffer.from('name: Ada\ncontext: A poet\ngreeting: Hello there\n'),
    });
    await page.locator('.upgrade-row').getByRole('button', { name: 'Save to SillyTavern' }).click();
    await finish('Ada.png', { name: 'Ada', description: 'A poet', first_mes: 'Hello there' });
    const avifCard = Cards.blank();
    const uri = 'data:image/avif;base64,' + avifBase64;
    avifCard.data.name = 'Teal';
    avifCard.data.assets = [{ type: 'icon', name: 'main', uri, ext: 'avif' }];
    await page
      .locator('#load')
      .setInputFiles({ name: 'Teal.json', mimeType: 'application/json', buffer: json(avifCard) });
    await page.waitForFunction(() => document.querySelector('#title').innerText === 'Teal');
    await open();
    await btn('Save to SillyTavern').click();
    await finish('Teal.png', { name: 'Teal', chats: 0 });
    const rendered = await page.evaluate(async () => {
      const profile = await TavernVault.directory(window.testSource);
      const bytes = await profile.read('characters/Teal.png');
      const png = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const size = [png.width, png.height];
      png.close();
      return { size, uri: CardCodec.readPng(bytes).card.data.assets[0].uri };
    });
    assert.deepEqual(rendered, { size: [2, 2], uri });
    console.log('PASS browser AVIF decoding, native PNG rendering and lossless original retention');
    const fixtures = 'tests/external/byaf/st-import-pr-4701.zip';
    if (fs.existsSync(fixtures)) {
      const examples = await CardCodec.readZip(fs.readFileSync(fixtures));
      const [filename, bytes] = [...examples].find(([p]) => /Noor/i.test(p));
      await page
        .locator('#load')
        .setInputFiles({ name: filename, mimeType: 'application/zip', buffer: Buffer.from(bytes) });
      await page.waitForFunction(() => document.querySelector('#title').innerText.includes('Noor'));
      const title = await name.inputValue();
      await open();
      await btn('Save to SillyTavern').click();
      await finish(title + '.png', { name: title, chats: 4 });
      console.log('PASS real BYAF through importer, direct save and linked clean reopen');
    }
    const result = (await page.evaluate(() => window.recovered('default-user'))).files;
    for (const [path, hash] of Object.entries(after.after)) assert.equal(result[path], hash, path);
    console.log(
      'PASS blank, duplicate PNG and upgraded YAML saved through Quill with all prior files unchanged'
    );
  }
  await page.setViewportSize({ width: 375, height: 790 });
  await page.locator('#tools').click();
  await page.locator('#panel').getByText('SillyTavern backups').first().click();
  await btn('Choose profile folder').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#modal').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log(
    'PASS',
    bundle ? 'bundle + OPFS' : http ? 'served + OPFS' : 'standalone + webkitdirectory',
    browser.version(),
    sha(fs.readFileSync(http && !bundle ? 'js/tavern-panel.js' : 'Quill.html')),
    'profile chooser, both open modes, images, scenarios, swipes, search, encrypted selection, invalid password, responsive layout'
  );
  if (http)
    console.log(
      'PASS full backup, interrupted backup and restore, corrupted save, picker cancellation, rejected source and nonempty destination, empty directory retention, original and restored file digests'
    );
} finally {
  await browser.close();
  server?.close();
  files?.cleanup();
}
