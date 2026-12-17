// A real running host, a read-only directory drop into the portable editor,
// and a native save adapter restricted to one synthetic chat. No BYAF fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { withSession } from './session.mjs';
import { profileSource, restoreProfile } from '../lib/tavern-files.mjs';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-draft.js';
import '../js/tavern-scenes.js';
import '../js/tavern-card.js';
import '../js/tavern-save.js';

const bundle = new URL('../Quill.html', import.meta.url);
const character = 'characters/Marin.png';
const chat = 'chats/Marin/Channel.jsonl';
const turns = 513;
const common = 'The ferry returns to the harbor at dawn. '.repeat(8);
const mine = common + 'West pier.\n' + common + 'Look for the blue flag.';
const theirs = common + 'East pier.\n' + common + 'Look for the red flag.';
const password = randomUUID();
const swipes = ['Not yet.', 'At the next bell.', 'After sunset.'];
const last = {
  name: 'Marin',
  is_user: false,
  is_system: false,
  mes: swipes[1],
  swipes,
  swipe_id: 1,
  send_date: 1700010000000,
  extra: { ledger: [0, false, null, ''] },
  swipe_info: swipes.map((_, i) => ({ send_date: 1700010000000 + i, extra: { index: i } })),
};
const profile = (root) => path.join(root, 'default-user');
const read = (dir, p) => fs.readFileSync(path.join(dir, p));
const rows = (dir) => read(dir, chat).toString().trimEnd().split(/\r?\n/).map((s) => JSON.parse(s));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function prepare(root) {
  const dir = profile(root);
  for (const p of [character, chat]) fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
  const card = Cards.blank();
  Object.assign(card.data, { name: 'Marin', description: 'A ferry captain.', first_mes: 'Ready?' });
  const png = CardCodec.writePng(
    fs.readFileSync('assets/blank.png'),
    Cards.serialize(card, 2),
    { ...Cards.serialize(card), chat: 'Channel' }
  );
  fs.writeFileSync(path.join(dir, character), png, { flag: 'wx' });
  const messages = Array.from({ length: turns }, (_, i) => ({
    name: i % 2 ? 'Ari' : 'Marin',
    is_user: Boolean(i % 2),
    is_system: false,
    mes: 'Entry ' + i + ' in the harbor log.',
    send_date: 1700000000000 + i * 1000,
    extra: {},
  }));
  const header = {
    user_name: 'unused',
    character_name: 'unused',
    chat_metadata: { integrity: randomUUID(), scenario: 'The ferry crosses at dusk.', marker: [0, '', false] },
  };
  const lines = [header, ...messages].map((row) => JSON.stringify(row)).join('\n');
  fs.writeFileSync(path.join(dir, chat), lines, { flag: 'wx' });
}

async function select(host) {
  await host.evaluate(async () => {
    const a = await import('/script.js');
    await a.getCharacters();
    const id = a.characters.findIndex((c) => c.avatar === 'Marin.png');
    if (id < 0) throw Error('Synthetic character missing');
    await a.selectCharacterById(String(id));
  });
}

async function publish(host, changes) {
  const saved = host.waitForResponse((r) => r.url().endsWith('/api/chats/save'), { timeout: 10000 });
  await host.evaluate(async ({ scenario, turn }) => {
    const a = await import('/script.js');
    if (scenario) a.updateChatMetadata({ scenario });
    if (turn) a.chat.push(turn);
    await a.saveChat();
  }, changes);
  assert((await saved).ok());
}

async function editorFor(host, dir) {
  const page = await host.context().browser().newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  await page.route('**/*', (r) => (r.request().url() === bundle.href ? r.continue() : r.abort()));
  await page.goto(bundle.href);
  await page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  await page.locator('#tavern').click();
  const target = page.locator('.st-source h3');
  await target.scrollIntoViewIfNeeded();
  const point = await target.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x: point.x + point.width / 2,
        y: point.y + point.height / 2,
        data: { items: [], files: [dir], dragOperationsMask: 1 },
      });
  } finally {
    await cdp.detach();
  }
  try {
    await page.getByRole('button', { name: 'Open Marin.png' }).click();
  } catch (e) {
    console.error(await page.locator('#panel').innerText());
    throw e;
  }
  await page.locator('#tavern-sync').filter({ hasText: 'Following SillyTavern' }).waitFor();
  return page;
}

async function resolve(host, dir) {
  const editor = await editorFor(host, dir);
  const modal = editor.locator('#modal');
  const button = (name) => editor.getByRole('button', { name, exact: true });
  const saved = () => editor.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  const review = button('Review changes');
  const apply = button('Apply choices');
  const radio = modal.getByRole('radio', { name: 'Keep mine' });
  const stale = modal.getByText(/changed again/i);
  await button('Scenarios & images').click();
  await editor.getByLabel('Narrative', { exact: true }).fill(mine);
  await button('Apply changes').click();
  await saved();
  await publish(host, { scenario: theirs });
  await review.click();
  await radio.check();
  const first = await review.elementHandle();
  await publish(host, {
    turn: {
      name: 'Ari',
      is_user: true,
      is_system: false,
      mes: 'When do we leave?',
      send_date: 1700009000000,
      extra: {},
    },
  });
  const before = read(dir, chat);
  await apply.click();
  await stale.waitFor();
  assert.deepEqual(read(dir, chat), before);
  assert.equal(await editor.evaluate(async () => (await Drafts.list()).filter((d) => d.checkpoint).length), 0);
  await editor.locator('#close').click();
  await first.waitForElementState('hidden');
  console.log('PASS native turn between choice and Apply invalidates the decision without writing');

  await review.click();
  assert(!(await radio.isChecked()));
  await radio.check();
  const second = await review.elementHandle();
  // Let IndexedDB actually commit the checkpoint. Hold only its acknowledgement.
  await editor.evaluate(() => {
    const original = Drafts;
    window.Drafts = {
      ...original,
      async save(input) {
        const receipt = await original.save(input);
        if (input.checkpoint) {
          window.Drafts = original;
          await new Promise((done) => {
            window.releaseCheckpoint = done;
          });
        }
        return receipt;
      },
    };
  });
  await apply.click();
  await editor.waitForFunction(() => Boolean(window.releaseCheckpoint));
  await publish(host, { turn: last });
  const latest = read(dir, chat);
  assert.deepEqual(rows(dir).at(-1), last);
  await editor.evaluate(() => window.releaseCheckpoint());
  await editor.waitForFunction(
    () => !document.querySelector('#modal').open || document.querySelector('#modal .error')
  );
  assert(await stale.isVisible(), 'A turn arriving during the checkpoint silently accepted an outdated choice');
  assert.deepEqual(read(dir, chat), latest);
  const checkpoint = await editor.evaluate(async () => {
    const saved = (await Drafts.list()).find((entry) => entry.checkpoint);
    const doc = await Drafts.read(saved.id);
    return [Byaf.workspace(doc).scenarios[0].narrative, Boolean(doc.tavern)];
  });
  assert.deepEqual(checkpoint, [mine, false]);
  await editor.locator('#close').click();
  await second.waitForElementState('hidden');
  console.log('PASS another native turn while checkpointing invalidates the decision');

  await review.click();
  assert(!(await radio.isChecked()));
  await modal.getByText('Compare full text', { exact: true }).press('Enter');
  await modal.locator('pre').nth(1).waitFor();
  for (const text of [mine, theirs])
    assert((await modal.locator('pre').allTextContents()).includes(text), 'Truncated conflict text');
  await radio.check();
  await apply.click();
  await modal.waitFor({ state: 'hidden' });
  await saved();
  assert.deepEqual(read(dir, chat), latest);
  const doc = await editor.evaluate(async () => {
    const { card, tavern, files, portrait } = await Drafts.read(localStorage.getItem('quill.current'));
    return { card, tavern, files: [...files].map(([p, b]) => [p, b.toBase64()]), portrait: portrait.toBase64() };
  });
  await editor.close();
  doc.files = new Map(doc.files.map(([p, b]) => [p, Uint8Array.fromBase64(b)]));
  doc.portrait = Uint8Array.fromBase64(doc.portrait);
  return doc;
}

function verifyDraft(doc, scenario) {
  const [scene] = Byaf.workspace(doc).scenarios;
  assert.equal(scene.narrative, scenario);
  assert.equal(scene.messages.length + scene.firstMessages.length, turns + 2);
  const choices = scene.messages.at(-1).outputs;
  assert.deepEqual(choices.map((c) => c.text), swipes);
  const active = Date.parse(choices[last.swipe_id].activeTimestamp);
  assert(choices.every((c, i) => i === last.swipe_id || Date.parse(c.activeTimestamp) < active));
}

async function verifyHost(host, scene) {
  const visible = await host.evaluate(async () => {
    const a = await import('/script.js');
    const m = a.chat.at(-1);
    return [a.chat_metadata.scenario, a.chat.length, m.mes, m.swipes, m.swipe_id];
  });
  assert.deepEqual(visible, [scene, turns + 2, last.mes, swipes, last.swipe_id]);
}

let original, archive;
await withSession(async (host, version, browser, root) => {
  console.log('Quill SHA-256', digest(fs.readFileSync(bundle)), version, browser);
  const dir = profile(root);
  await select(host);
  assert.equal(await host.evaluate(async () => (await import('/script.js')).chat.length), turns);
  const doc = await resolve(host, dir);
  verifyDraft(doc, mine);
  original = read(dir, chat);
  const expected = rows(dir);
  assert.equal(expected[0].chat_metadata.scenario, theirs);
  const source = await profileSource(dir);
  const plan = await TavernSave.plan(source, doc, { live: true });
  assert.deepEqual(plan.paths, [chat]);
  await TavernSave.commit(plan, {
    password,
    read: async (p) => (await profileSource(dir)).read(p),
    async backup(blob) {
      const file = path.join(root, 'uploads', 'original.qst');
      fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()), { flag: 'wx' });
      archive = new Blob([fs.readFileSync(file)]);
      return archive;
    },
    async write(p, bytes, previous) {
      assert.equal(p, chat);
      assert(archive && Byaf.equal(original, previous));
      assert.deepEqual(read(dir, p), original);
      fs.writeFileSync(path.join(dir, p), bytes, { flag: 'w' });
    },
  });
  const actual = rows(dir);
  assert.notEqual(actual[0].chat_metadata.integrity, expected[0].chat_metadata.integrity);
  Object.assign(expected[0].chat_metadata, { integrity: actual[0].chat_metadata.integrity, scenario: mine });
  assert.deepEqual(actual, expected);
  verifyDraft(await TavernSave.open(await profileSource(dir), character), mine);
  await host.evaluate(async () => (await import('/script.js')).reloadCurrentChat());
  await verifyHost(host, mine);
  console.log('PASS all 515 turns and original swipe metadata after save and reopen');
}, { prepare, nativeMessages: true });

await withSession(async (host, version, browser, root) => {
  const dir = profile(root);
  assert.deepEqual(read(dir, chat), original);
  verifyDraft(await TavernSave.open(await profileSource(dir), character), theirs);
  await select(host);
  await verifyHost(host, theirs);
  console.log('PASS byte-identical pre-save chat and active swipe in fresh restored SillyTavern session');
}, { prepare: (root) => restoreProfile(archive, profile(root), { password }), nativeMessages: true });
