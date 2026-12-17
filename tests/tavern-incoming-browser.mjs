// A second writer changes a private copy of the public Noor card and its
// native files. The picker targets OPFS. --poll removes FileSystemObserver.
// --screenshot writes a review frame to .validation for visual inspection.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import '../js/codec.js';

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const baseline = process.argv.includes('--baseline');
const polling = process.argv.includes('--poll');
const bundle = readFileSync('Quill.html');
const source = await CardCodec.readZip(readFileSync('tests/external/byaf/st-import-pr-4701.zip'));
const [filename, archive] = [...source].find(([n]) => n.startsWith('Noor-'));
const origin = 'http://127.0.0.1/';
const file = 'characters/Noor.png';
const active = 'chats/Noor/Chat 4.jsonl';
const pass = 'test only, not persisted';
const initialText = 'An astronomer watching from the pier.';
const initialScene = 'A city below the observatory.';
const remoteTurn = 'Did you see the comet?';
const remoteSwipes = ['Only the tail.', 'Yes. Watch the horizon.'];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function prepare(page, seed) {
  await page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  await page.evaluate(
    async ({ name, fixture }) => {
      const storage = await navigator.storage.getDirectory();
      const root = await storage.getDirectoryHandle('default-user', { create: true });
      const backups = await storage.getDirectoryHandle('backups', { create: true });
      window.showDirectoryPicker = async ({ id }) => (id === 'quill-save-backups' ? backups : root);
      async function location(path, create = false) {
        let dir = root;
        const parts = path.split('/');
        const leaf = parts.pop();
        for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
        return { dir, leaf };
      }
      const writes = [];
      const createWritable = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = async function (...args) {
        writes.push(this.name);
        return createWritable.apply(this, args);
      };
      const handle = async (path, create = false) => {
        const { dir, leaf } = await location(path, create);
        return dir.getFileHandle(leaf, { create });
      };
      async function read(path) {
        return new Uint8Array(await (await (await handle(path)).getFile()).arrayBuffer());
      }
      // Keep the independent host writer out of the browser's application write log.
      async function write(path, bytes) {
        const stream = await createWritable.call(await handle(path, true));
        await stream.write(bytes);
        await stream.close();
      }
      if (fixture) {
        const original = await CardIO.open(Uint8Array.fromBase64(fixture), name);
        const { changes } = await TavernCreate.plan({ paths: [], dirs: ['characters'] }, original, {
          userName: 'Test reader',
          async raster(bytes) {
            const img = await createImageBitmap(new Blob([bytes]));
            const canvas = new OffscreenCanvas(img.width, img.height);
            canvas.getContext('2d').drawImage(img, 0, 0);
            img.close();
            return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
          },
        });
        for (const [path, bytes] of changes) await write(path, bytes);
        await write('settings.json', '{"username":"Test reader"}');
        await write('secrets.json', '{"test":"fixture-only"}');
      }
      window.hostFixture = { root, backups, read, write, writes, location };
    },
    { name: filename, fixture: seed ? Buffer.from(archive).toString('base64') : null }
  );
}

async function hostEdit(page, fields, changes = {}, append = false) {
  return page.evaluate(
    async ({ fields, changes, png, chat, append, turn, swipes }) => {
      const { read, write } = window.hostFixture;
      if (Object.keys(changes).length || append) {
        const rows = new TextDecoder()
          .decode(await read(chat))
          .trim()
          .split('\n')
          .map((s) => JSON.parse(s));
        Object.assign(rows[0].chat_metadata, changes);
        if (append) {
          rows.push(
            {
              name: 'Test reader',
              is_user: true,
              mes: turn,
              send_date: 1780000000000,
              extra: { display_text: turn },
            },
            {
              name: 'Noor',
              is_user: false,
              mes: swipes[1],
              send_date: 1780000003000,
              swipes,
              swipe_id: 1,
              swipe_info: swipes.map((_, i) => ({
                send_date: 1780000002000 + i * 1000,
                extra: { model: 'test' },
              })),
            }
          );
        }
        await write(chat, rows.map((r) => JSON.stringify(r)).join('\n'));
      }
      if (Object.keys(fields).length) {
        const bytes = await read(png);
        const { card, legacy } = CardCodec.readPng(bytes, { inspectFallback: true });
        for (const copy of [card, legacy]) {
          Object.assign(copy.data, fields);
          Object.assign(copy, fields);
        }
        await write(png, CardCodec.writePng(bytes, legacy, card));
      }
    },
    { fields, changes, png: file, chat: active, append, turn: remoteTurn, swipes: remoteSwipes }
  );
}
async function snapshot(page, folder = 'default-user') {
  return page.evaluate(async (folder) => {
    const { writes } = window.hostFixture;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const files = {};
    async function list(folder, path) {
      for await (const h of folder.values()) {
        const p = path + h.name;
        if (h.kind === 'directory') await list(h, p + '/');
        else
          files[p] = new Uint8Array(
            await crypto.subtle.digest('SHA-256', await (await h.getFile()).arrayBuffer())
          ).toHex();
      }
    }
    await list(root, '');
    return { files, writes: writes.splice(0) };
  }, folder);
}
async function verifyBackup(page, prior) {
  await page.evaluate(async (password) => {
    const { backups } = window.hostFixture;
    const files = [];
    for await (const handle of backups.values()) files.push(handle);
    if (files.length !== 1 || !files[0].name.endsWith('.qst')) throw Error('Expected one original backup');
    const restore = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('restored', { create: true });
    await TavernVault.restore(await files[0].getFile(), restore, { password });
  }, pass);
  const expected = { ...prior.files };
  delete expected['secrets.json'];
  delete expected['settings.json'];
  assert.deepEqual(
    (await snapshot(page, 'restored')).files,
    expected,
    'Backup must contain the latest native files before save'
  );
}
async function checkTurns(page) {
  const turns = await page.evaluate(async () => {
    const doc = await Drafts.read(localStorage.getItem('quill.current'));
    return Byaf.workspace(doc).scenarios[0].messages.slice(-2);
  });
  assert.equal(turns[0].text, remoteTurn);
  const { outputs } = turns[1];
  assert.deepEqual(
    outputs.map((r) => r.text),
    remoteSwipes
  );
  assert(Date.parse(outputs[1].activeTimestamp) > Date.parse(outputs[0].activeTimestamp));
}
const draftIds = (page) => page.evaluate(async () => (await Drafts.list()).map((d) => d.id));
async function checkpointPair(page, oldIds) {
  return page.evaluate(async (oldIds) => {
    const latest = (await Drafts.list()).filter((d) => !oldIds.includes(d.id));
    if (latest.length !== 1 || !latest[0].checkpoint) throw Error('Expected one independent checkpoint');
    const inspect = async (id) => {
      const doc = await Drafts.read(id);
      return {
        description: doc.card.data.description,
        link: doc.tavern?.path ?? null,
        titles: Byaf.workspace(doc)
          .scenarios.map((s) => s.title)
          .sort(),
      };
    };
    return {
      prior: await inspect(latest[0].id),
      current: await inspect(localStorage.getItem('quill.current')),
    };
  }, oldIds);
}
async function checkMedia(page, native) {
  const projected = await page.evaluate(async () => {
    const doc = await Drafts.read(localStorage.getItem('quill.current'));
    const ws = Byaf.workspace(doc);
    const hashes = async (paths) =>
      (
        await Promise.all(
          paths.map(async (path) =>
            new Uint8Array(await crypto.subtle.digest('SHA-256', ws.files.get(path))).toHex()
          )
        )
      ).sort();
    return {
      portraits: await hashes(ws.character.images.slice(1).map((img) => Byaf.imagePath(ws, img))),
      backgrounds: await hashes([...ws.files.keys()].filter((p) => p.startsWith('backgrounds/'))),
    };
  });
  const hashes = (folder) =>
    Object.keys(native)
      .filter((p) => p.startsWith(folder))
      .map((p) => native[p])
      .sort();
  assert.deepEqual(projected.portraits, hashes('characters/Noor/'));
  assert.deepEqual(projected.backgrounds, hashes('user/images/Noor/'));
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
  if (polling)
    await page.addInitScript(() => {
      globalThis.FileSystemObserver = undefined;
    });
  const errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({ body: bundle, contentType: 'text/html; charset=utf-8' });
    if (url !== origin + 'favicon.ico') errors.push(url);
    return route.abort();
  });
  const button = (name, loc = page) => loc.getByRole('button', { name, exact: true });
  const input = (name, loc = page) => loc.getByLabel(name, { exact: true });
  const saved = async () =>
    page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  const panel = page.locator('.st-panel');
  const linked = page.locator('#migration');
  const save = button('Save to SillyTavern', linked);
  const sync = page.locator('#tavern-sync');
  const review = button('Review changes', sync);
  const desc = input('Description');
  const waitField = async (name, value) =>
    page.waitForFunction(
      ({ name, value }) => document.querySelector('[aria-label="' + name + '"]')?.value === value,
      { name, value }
    );
  const openLibrary = async () => {
    await page.locator('#tavern').click();
    await button('Choose profile folder', panel).click();
    await button('Open Noor.png', panel).waitFor();
  };
  async function inspectChat() {
    await button('Scenarios & images', linked).click();
    const dialog = page.locator('.backyard-editor');
    const scenario = await input('Narrative', dialog).inputValue();
    assert.equal(await input('Scenario title', dialog).inputValue(), 'Chat 4');
    await button('Cancel', dialog).click();
    await dialog.waitFor({ state: 'detached' });
    return scenario;
  }
  async function resolveConflict(choice) {
    await review.click();
    const dialog = page.locator('#modal');
    await dialog.getByRole('radio', { name: choice }).check();
    await button('Apply choices', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await review.waitFor({ state: 'hidden' });
    await saved();
  }
  async function reviewSave() {
    await save.click();
    await button('Backup folder', panel).click();
    await input('Backup passphrase', panel).fill(pass);
    await input('Confirm passphrase', panel).fill(pass);
  }
  async function watchLibrary() {
    const selected = input('Select Noor.png', panel);
    await selected.check();
    const added = button('Open Lyra Vale.png', panel);
    const lyra = readFileSync('examples/Lyra Vale.png').toString('base64');
    await page.evaluate(
      (s) => window.hostFixture.write('characters/Lyra Vale.png', Uint8Array.fromBase64(s)),
      lyra
    );
    await added.waitFor();
    assert(await selected.isChecked());
    const search = input('Search characters', panel);
    await search.fill('png');
    await page.evaluate(async () => {
      const { dir, leaf } = await window.hostFixture.location('characters/Lyra Vale.png');
      await dir.removeEntry(leaf);
    });
    await added.waitFor({ state: 'detached' });
    assert(await selected.isChecked());
    console.log('PASS library tracks added and removed cards without clearing backup selection');
  }
  await page.goto(origin);
  await prepare(page, true);
  await openLibrary();
  if (!baseline) await watchLibrary();
  await button('Open Noor.png', panel).click();
  await save.waitFor();
  await saved();
  const before = await desc.inputValue();
  const originalScene = await inspectChat();
  assert.notEqual(originalScene, initialScene);
  const initial = await snapshot(page);
  assert.equal(Object.keys(initial.files).filter((p) => p.startsWith('chats/Noor/')).length, 4);
  await hostEdit(page, { description: initialText }, { scenario: initialScene });
  const after = await snapshot(page);
  assert.deepEqual(initial.writes, []);
  assert.deepEqual(after.writes, []);
  assert.notEqual(initial.files[file], after.files[file]);
  assert.notEqual(initial.files[active], after.files[active]);
  if (baseline) {
    // Fixed observation window for the unmodified Quill 1.8 build.
    await page.waitForTimeout(6000);
    assert.equal(await desc.inputValue(), before);
    assert.equal(await inspectChat(), originalScene);
    assert.deepEqual(await snapshot(page), after);
    assert.deepEqual(errors, []);
    console.log('CONTROL 1.8 still showed stale card and active chat after six seconds');
    return;
  }
  await waitField('Description', initialText);
  await saved();
  assert.equal(await inspectChat(), initialScene);
  assert.deepEqual(await snapshot(page), after);
  assert.deepEqual(errors, []);
  console.log('PASS incoming native card and active chat without reload or profile writes');

  // Add an alternate portrait and replace a background without touching either
  // the card or a chat. This exercises folder additions as well as file changes.
  const edwin = await CardCodec.readZip([...source].find(([p]) => p.startsWith('Edwin-'))[1]);
  const portrait = [...edwin].find(([p]) => p.includes('/images/'))[1];
  const background = edwin.get('scenarios/scenario1-background.png');
  const icon = 'characters/Noor/Alternate.jpg';
  const bg = Object.keys(after.files).find((p) => p.startsWith('user/images/Noor/'));
  const status = await sync.locator('span').first().elementHandle();
  await page.evaluate(
    async (changes) => {
      for (const [path, data] of changes) await window.hostFixture.write(path, Uint8Array.fromBase64(data));
    },
    [
      [icon, Buffer.from(portrait).toString('base64')],
      [bg, Buffer.from(background).toString('base64')],
    ]
  );
  const artwork = { ...after.files, [icon]: sha(portrait), [bg]: sha(background) };
  assert.notEqual(after.files[bg], artwork[bg]);
  await status.waitForElementState('hidden');
  await saved();
  await checkMedia(page, artwork);
  assert.deepEqual(await snapshot(page), { files: artwork, writes: [] });
  console.log('PASS media-only changes update alternate portraits and scene backgrounds');

  const local = 'An astronomer with a silver telescope.';
  const personality = 'Curious, observant and very patient.';
  const scene = 'A skiff drifts past the pier.';
  await desc.fill(local);
  await desc.evaluate((el) => el.setSelectionRange(5, 13, 'backward'));
  await saved(); // A browser autosave does not make this a SillyTavern edit.
  await hostEdit(page, { personality }, { scenario: scene });
  const disjoint = await snapshot(page);
  assert.deepEqual(disjoint.writes, []);
  await waitField('Personality', personality);
  await saved();
  assert.equal(await desc.inputValue(), local);
  assert.deepEqual(
    await desc.evaluate((el) => [
      document.activeElement === el,
      el.selectionStart,
      el.selectionEnd,
      el.selectionDirection,
    ]),
    [true, 5, 13, 'backward']
  );
  assert.equal(await inspectChat(), scene);
  assert.deepEqual(await snapshot(page), disjoint);
  console.log('PASS disjoint updates preserve autosaved text, focus and selection');

  await hostEdit(page, { description: 'A conflicting description from SillyTavern.' });
  await review.waitFor();
  assert.equal(await desc.inputValue(), local);
  const firstReview = await review.elementHandle();
  await review.click();
  const modal = page.locator('#modal');
  await modal.getByRole('radio', { name: 'Keep mine' }).check();
  if (process.argv.includes('--screenshot'))
    await page.screenshot({ path: '.validation/incoming-review.png' });
  await hostEdit(page, { description: 'A new version saved during the conflict review.' });
  await button('Apply choices', modal).click();
  await modal.getByText(/changed again/i).waitFor();
  assert.equal(await desc.inputValue(), local);
  assert.equal(await page.evaluate(async () => (await Drafts.list()).filter((d) => d.checkpoint).length), 0);
  await page.locator('#close').click();
  await firstReview.waitForElementState('hidden');
  await review.waitFor();
  const pending = await snapshot(page);
  assert.deepEqual(pending.writes, []);
  await resolveConflict('Keep mine');
  assert.equal(await desc.inputValue(), local);
  assert.deepEqual(await snapshot(page), pending);
  await input('Personality').fill('Quill wrote this local personality.');
  await saved();
  const latest = 'Deliberate and eager to chart the heavens.';
  await hostEdit(page, { personality: latest });
  await review.waitFor();
  const prior = await snapshot(page);
  assert.deepEqual(prior.writes, []);
  await resolveConflict('Use SillyTavern');
  assert.equal(await input('Personality').inputValue(), latest);
  assert.equal(await desc.inputValue(), local);
  assert.deepEqual(await snapshot(page), prior);
  console.log('PASS same-field conflicts require review and honor both decisions without writing');

  const tag = input('Tags');
  const partialTag = 'midnight observatory';
  const creator = 'The Keeper';
  await tag.fill(partialTag);
  await hostEdit(page, { creator });
  // A tag is not in the document until Enter, comma, or blur. Hold focus
  // across a full 1.6 s polling interval plus the double-read delay.
  await page.waitForTimeout(2600);
  assert.equal(await tag.inputValue(), partialTag, 'Untouched in-progress tag');
  assert(await tag.evaluate((el) => el === document.activeElement));
  await tag.press('Tab');
  await waitField('Creator', creator);
  await saved();
  await button('Remove ' + partialTag).waitFor();
  assert.equal(await desc.inputValue(), local);
  console.log('PASS pending tag survives online update and commits intact on blur');

  const localScene = 'A lighthouse illuminates the pier.';
  await button('Scenarios & images', linked).click();
  const editor = page.locator('.backyard-editor');
  await input('Narrative', editor).fill(localScene);
  const newCreator = 'The Keeper of the Lens';
  await hostEdit(page, { creator: newCreator });
  await page.waitForTimeout(2600);
  assert.equal(await input('Narrative', editor).inputValue(), localScene);
  assert.equal(await input('Creator').inputValue(), creator);
  await button('Apply changes', editor).click();
  await editor.waitFor({ state: 'detached' });
  await waitField('Creator', newCreator);
  await saved();
  assert.equal(await inspectChat(), localScene);
  assert.deepEqual((await snapshot(page)).writes, []);
  console.log('PASS open scenario editor retains private edits and merges the pending update after Apply');
  await reviewSave();
  const submit = button('Back up and save', panel);
  // Simulate SillyTavern appending new history while a now-obsolete save is open.
  await hostEdit(page, {}, {}, true);
  const live = await snapshot(page);
  assert.deepEqual(live.writes, []);
  assert.notEqual(live.files[active], prior.files[active]);
  await submit.click();
  await panel.getByText(/original changed/i).waitFor();
  const pendingUpdate = await sync.locator('span').first().elementHandle();
  await button('Close', panel).click();
  await pendingUpdate.waitForElementState('hidden');
  assert.match(await sync.innerText(), /Updated from SillyTavern/i);
  await saved();
  assert.equal(await inspectChat(), localScene);
  await checkTurns(page);
  // Undo must roll back local edits only. A history entry from before the
  // merge would silently drop the two newest native turns on the next save.
  await page.locator('#undo').click();
  await saved();
  assert.equal(await inspectChat(), scene);
  await checkTurns(page);
  await page.locator('#redo').click();
  await saved();
  assert.equal(await desc.inputValue(), local);
  assert.equal(await inspectChat(), localScene);
  await checkTurns(page);
  assert.deepEqual(await snapshot(page), live);
  console.log('PASS stale save blocked, incoming messages and swipes survive a local scenario undo and redo');
  const readChat = () =>
    page.evaluate(
      async (path) =>
        new TextDecoder()
          .decode(await window.hostFixture.read(path))
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)),
      active
    );
  const latestRows = await readChat();
  await reviewSave();
  await submit.click();
  await panel.getByText('Saved to SillyTavern', { exact: true }).waitFor();
  await button('Done', panel).click();
  await saved();
  const written = await snapshot(page);
  assert.deepEqual(
    written.writes.map((n) => (n.endsWith('.qst') ? 'backup' : n)),
    ['backup', 'Chat 4.jsonl', 'Noor.png']
  );
  assert.notEqual(written.files[file], live.files[file]);
  assert.notEqual(written.files[active], live.files[active]);
  assert.deepEqual(written.files, {
    ...live.files,
    [file]: written.files[file],
    [active]: written.files[active],
  });
  const actualRows = await readChat();
  assert.deepEqual(actualRows.slice(1), latestRows.slice(1));
  const header = structuredClone(latestRows[0]);
  header.chat_metadata.scenario = localScene;
  assert.notEqual(header.chat_metadata.integrity, actualRows[0].chat_metadata.integrity);
  header.chat_metadata.integrity = actualRows[0].chat_metadata.integrity;
  assert.deepEqual(actualRows[0], header);
  const persisted = await page.evaluate(async (png) => {
    const { card, legacy } = CardCodec.readPng(await window.hostFixture.read(png), { inspectFallback: true });
    return [card, legacy].map(({ data }) => [data.description, data.personality, data.creator, data.tags]);
  }, file);
  for (const [description, trait, author, tags] of persisted) {
    assert.deepEqual([description, trait, author], [local, latest, newCreator]);
    assert(tags.includes(partialTag));
  }
  await verifyBackup(page, live);
  await save.click();
  await panel.getByText(/No changes to save/).waitFor();
  await button('Done', panel).click();
  assert.deepEqual(await snapshot(page), { files: written.files, writes: [] });
  console.log(
    'PASS save-back uses the latest native data, restores its encrypted backup and avoids repeat writes'
  );

  const offline = 'A draft description kept through reconnection.';
  const newTrait = 'Cautious around strangers.';
  await desc.fill(offline);
  await saved();
  await page.reload();
  await prepare(page, false);
  const reconnect = button('Reconnect', sync);
  await reconnect.waitFor();
  await hostEdit(page, { personality: newTrait });
  const disconnected = await snapshot(page);
  assert.deepEqual(disconnected.writes, []);
  await reconnect.click();
  await waitField('Personality', newTrait);
  await saved();
  assert.equal(await desc.inputValue(), offline);
  await checkTurns(page);
  await checkMedia(page, disconnected.files);
  assert.deepEqual(await snapshot(page), disconnected);
  console.log('PASS reconnect protects unsent browser edits and recovers changes made while disconnected');

  // A transient partial JSONL must never replace the complete draft.
  await page.evaluate(async (path) => {
    const { read, write } = window.hostFixture;
    const original = await read(path);
    window.hostFixture.complete = original;
    await write(path, new Blob([original, '\n{"mes":']));
  }, active);
  await sync.filter({ hasText: /waiting for a readable/i }).waitFor();
  assert.equal(await desc.inputValue(), offline);
  await checkTurns(page);
  await page.evaluate((path) => window.hostFixture.write(path, window.hostFixture.complete), active);
  const renamed = 'Noor, Observatory Keeper';
  await hostEdit(page, { name: renamed });
  await waitField('Character name', renamed);
  await saved();
  assert.equal(await desc.inputValue(), offline);
  const oldIds = await draftIds(page);
  const latestDesc = 'SillyTavern kept this description.';
  await hostEdit(page, { description: latestDesc });
  await review.click();
  await button('Keep both copies', page.locator('#modal')).click();
  await waitField('Description', latestDesc);
  await saved();
  const split = await checkpointPair(page, oldIds);
  const beforeRemoval = await snapshot(page);
  const chats = Object.keys(beforeRemoval.files)
    .filter((p) => p.startsWith('chats/Noor/'))
    .sort();
  const title = (p) => p.slice('chats/Noor/'.length, -'.jsonl'.length);
  const titles = chats.map(title);
  assert.equal(titles.length, 4);
  assert.deepEqual(split.prior, { description: offline, link: null, titles });
  assert.deepEqual(split.current, { description: latestDesc, link: file, titles });
  assert.deepEqual(beforeRemoval.writes, []);
  console.log(
    'PASS recovered partial chat, display rename and keep-both preserve an independent local draft'
  );

  const beforeDeletion = await draftIds(page);
  const priorStatus = await sync.locator('span').first().elementHandle();
  const removed = chats.find((p) => p !== active);
  await page.evaluate(async (path) => {
    const { dir, leaf } = await window.hostFixture.location(path);
    await dir.removeEntry(leaf);
  }, removed);
  await priorStatus.waitForElementState('hidden');
  await saved();
  const deletion = await checkpointPair(page, beforeDeletion);
  assert.deepEqual(deletion.prior, { description: latestDesc, link: null, titles });
  assert.deepEqual(deletion.current, {
    description: latestDesc,
    link: file,
    titles: titles.filter((t) => t !== title(removed)),
  });
  await checkTurns(page);
  const remaining = { ...beforeRemoval.files };
  delete remaining[removed];
  assert.deepEqual(await snapshot(page), { files: remaining, writes: [] });
  console.log(
    'PASS host removal of an inactive chat checkpoints all four chats and follows the remaining three'
  );

  await page.evaluate(async (png) => {
    const { dir, leaf } = await window.hostFixture.location(png);
    await (await dir.getFileHandle(leaf)).move('Renamed.png');
  }, file);
  await sync.filter({ hasText: /missing or renamed/i }).waitFor();
  assert.equal(await desc.inputValue(), latestDesc);
  assert.match(await linked.innerText(), /Noor\.png/);
  const missing = await snapshot(page);
  assert(!missing.files[file] && missing.files['characters/Renamed.png']);
  assert.deepEqual(missing.writes, []);
  console.log('PASS missing source directory entry never silently retargets or recreates the card');
  assert.deepEqual(errors, []);
}
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
try {
  await run(browser);
  console.log('PASS', baseline ? 'control' : polling ? 'poll' : 'candidate', browser.version(), sha(bundle));
} finally {
  await browser.close();
}
