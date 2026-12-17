// Two unmodified pages sharing a real, disposable profile directory.
// No Quill Live, picker substitution, loopback bridge or injected watcher.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { withSession } from './session.mjs';
import { profile, seed, compare, sha } from './tavern-native.mjs';
import { state, waitFor, choose, unsent, scope, stable } from './tavern-auto-native.mjs';

const bundle = new URL('../Quill.html', import.meta.url);
const draft = 'Sees a map in every cloud.';
const description = 'Wind traces the cliffs at dusk.';
const turn = 'Do you still have my nautical chart?';
const other = 'A different description from Quill.';

async function drop(editor, dir) {
  assert.equal(realpathSync(dir), dir);
  await editor.locator('#tavern').click();
  const target = editor.locator('.st-source');
  const point = await target.boundingBox();
  const cdp = await editor.context().newCDPSession(editor);
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x: point.x + 14,
        y: point.y + 14,
        data: { items: [], files: [dir], dragOperationsMask: 1 },
      });
  } finally {
    await cdp.detach();
  }
  const open = editor.getByRole('button', { name: 'Open Seraphina.png', exact: true });
  try {
    await open.click({ timeout: 9000 });
  } catch (e) {
    console.log(await editor.locator('#panel').innerText());
    throw e;
  }
  await editor.locator('#tavern-sync').filter({ hasText: 'Following SillyTavern' }).waitFor();
}
async function change(host, text) {
  const input = host.locator('#description_textarea');
  if (!(await input.isVisible())) await host.locator('#rightNavDrawerIcon').click();
  const reply = host.waitForResponse((r) => r.url().endsWith('/api/characters/edit'));
  await input.fill(text);
  assert((await reply).ok());
  await waitFor(
    host,
    (s) => s.summary.find((c) => c.avatar === s.who)?.description === text,
    'native form edit'
  );
}
await withSession(
  async (host, version, browser, root) => {
    const dir = profile(root);
    await seed(host, dir);
    await host.evaluate(async () => (await import('/script.js')).getCharacters());
    const selected = await choose(host, 'Seraphina.png');
    await unsent(host);
    const editor = await host.context().browser().newPage({ serviceWorkers: 'block' });
    editor.setDefaultTimeout(12000);
    const errors = [],
      requests = [];
    for (const page of [host, editor]) page.on('pageerror', (e) => errors.push(e.message));
    await editor.route('**/*', (route) => {
      if (route.request().url() === bundle.href) return route.continue();
      requests.push(route.request().url());
      return route.abort();
    });
    await editor.goto(bundle.href);
    let navigations = 0;
    for (const page of [host, editor])
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
    await drop(editor, dir);
    const personality = editor.getByLabel('Personality', { exact: true });
    const desc = editor.getByLabel('Description', { exact: true });
    const saved = () =>
      editor.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
    const writes = [];
    host.on('request', (request) => {
      const pathname = new URL(request.url()).pathname;
      if (
        request.method() === 'POST' &&
        /^\/api\/(characters\/(edit|merge|import|create)|chats\/(group\/)?save|groups\/edit)/.test(pathname)
      )
        writes.push(pathname);
    });
    await personality.fill(draft);
    await personality.evaluate((el) => el.setSelectionRange(4, 11, 'backward'));
    await saved();
    const added = host.waitForResponse((r) => r.url().endsWith('/api/chats/save'));
    await host.evaluate(async (text) => (await import('/script.js')).sendMessageAsUser(text), turn);
    assert((await added).ok());
    await change(host, description);
    await unsent(host);
    const start = await state(host);
    assert.equal(start.who, selected.who);
    assert.equal(start.filename, selected.filename);
    assert.equal(start.chat.at(-1).text, turn);
    const after = scope(dir);
    await editor.waitForFunction(
      (text) => document.querySelector('[aria-label="Description"]')?.value === text,
      description
    );
    await saved();
    const snapshot = await editor.evaluate(async (title) => {
      const doc = await Drafts.read(localStorage.getItem('quill.current'));
      const chat = Byaf.workspace(doc).scenarios.find((s) => s.title === title);
      return [doc.card.data.description, doc.card.data.personality, chat.messages.at(-1).text];
    }, selected.filename);
    assert.deepEqual(snapshot, [description, draft, turn]);
    assert.deepEqual(
      await personality.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection]),
      [4, 11, 'backward']
    );
    stable(start, await state(host));
    compare(after, scope(dir));
    console.log(
      'PASS actual directory drop, host chat and card edits reached standalone Quill while preserving both drafts'
    );
    await desc.fill(other);
    await saved();
    const different = 'Competing description from the native tab.';
    await change(host, different);
    await unsent(host);
    const before = await state(host);
    const bytes = scope(dir);
    await editor.locator('#tavern-sync').getByRole('button', { name: 'Review changes' }).click();
    assert.equal(await desc.inputValue(), other);
    await editor.getByRole('radio', { name: 'Keep mine' }).check();
    await editor.getByRole('button', { name: 'Apply choices' }).click();
    await editor.locator('#modal').waitFor({ state: 'hidden' });
    await saved();
    assert.equal(await desc.inputValue(), other);
    assert.equal(await personality.inputValue(), draft);
    assert.equal(before.form, different);
    stable(before, await state(host));
    compare(bytes, scope(dir));
    await editor.locator('nav').getByRole('button', { name: 'Lorebook', exact: true }).click();
    const add = editor.getByRole('button', { name: 'Add entry', exact: true });
    const content = editor.locator('.lore-entry[open]').getByLabel('Content', { exact: true });
    await add.click();
    await content.fill('First entry stays here.');
    await add.click();
    await content.fill('Second entry');
    await saved();
    const another = 'There is a compass on the table.';
    const replied = host.waitForResponse((r) => r.url().endsWith('/api/chats/save'));
    await host.evaluate(async (text) => (await import('/script.js')).sendMessageAsUser(text), another);
    assert((await replied).ok());
    await unsent(host);
    const latest = scope(dir);
    await editor.waitForFunction(
      async (text) => {
        const doc = await Drafts.read(localStorage.getItem('quill.current'));
        return Byaf.workspace(doc).scenarios.some((scene) => scene.messages.at(-1)?.text === text);
      },
      another,
      { polling: 350 }
    );
    assert((await content.inputValue()) === 'Second entry', 'Sync moved editing to the wrong lore entry');
    await editor.keyboard.type(' continued');
    await saved();
    const entries = await editor.evaluate(async () =>
      (await Drafts.read(localStorage.getItem('quill.current'))).card.data.character_book.entries
        .slice(-2)
        .map((e) => e.content)
    );
    assert.deepEqual(entries, ['First entry stays here.', 'Second entry continued']);
    compare(latest, scope(dir));
    console.log('PASS active lore entry and new keystrokes stay together on an incoming native turn');
    assert.deepEqual(writes, [
      '/api/chats/save',
      '/api/characters/edit',
      '/api/characters/edit',
      '/api/chats/save',
    ]);
    assert.equal(navigations, 0);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log(
      'PASS conflict choice local, no page navigations, no editor network requests, no extra writes',
      version,
      browser,
      sha(readFileSync(bundle))
    );
    await editor.close();
  },
  { diskCache: true, nativeMessages: true }
);
