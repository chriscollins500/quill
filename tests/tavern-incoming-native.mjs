// Running native client -> linked Quill draft -> verified save -> same tab.
import assert from 'node:assert/strict';
import { withSession } from './session.mjs';
import { profile, seed, snapshot, compare, avatar, jsonl, sha } from './tavern-native.mjs';
import { commit } from './tavern-live-native.mjs';
import {
  install,
  state,
  waitFor,
  choose,
  unsent,
  notify,
  stable,
  scope,
  compareDisk,
  scene,
} from './tavern-auto-native.mjs';
import { profileSource } from '../lib/tavern-files.mjs';
import '../js/tavern-live.js';

const baseline = process.argv.includes('--baseline');
const diskCache = !process.argv.includes('--memory-only');
if (!baseline) {
  await import('../js/tavern-merge.js');
  await import('../js/tavern-watch.js');
}
const journal = 'extensions/Quill-Live/changes.json';
const message = 'Are the tide tables still in the observatory?';
const later = 'One more question before we leave.';
const localScene = 'By the east aperture of the old observatory.';
const localPersonality = 'Checks every date against the tide tables.';
const nativePrompt = 'Speak in short questions.';
const opaque = { keep: [null, 0, '', false], nested: { new: true } };
const sceneByName = (doc, name) => Byaf.workspace(doc).scenarios.find((s) => s.title === name);
const card = (bytes) => CardCodec.readPng(bytes, { inspectFallback: true });
const plan = async (dir, doc) => TavernSave.plan(await profileSource(dir), doc, { live: true });
const watch = async (dir, base) => TavernWatch.read(await profileSource(dir), base.tavern);
const entries = (files) => JSON.parse(files.get(journal).toString()).events;

// Compare non-library data too, including opaque files and empty directories.
// Native settings, thumbnails, logs and host backups are managed separately.
function audited(dir) {
  const { files, dirs } = snapshot(dir);
  const keep = (p) => !/^(?:settings\.json$|(?:thumbnails|backups|logs)(?:\/|$))/.test(p);
  return { files: new Map([...files].filter(([p]) => keep(p))), dirs: dirs.filter(keep) };
}
function untouched(before, dir, changed = []) {
  const after = audited(dir);
  assert.deepEqual(after.dirs, before.dirs);
  const expected = new Map(before.files);
  for (const p of changed) {
    assert(before.files.has(p) && after.files.has(p), p);
    assert.notEqual(sha(before.files.get(p)), sha(after.files.get(p)), p + ' unchanged');
    expected.set(p, after.files.get(p));
  }
  compare(expected, after.files);
  return after;
}
async function response(page, path, op) {
  const [r] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/' + path, { timeout: 6500 }),
    op(),
  ]);
  assert.equal(r.status(), 200, path);
}
async function typeDescription(page, text) {
  const field = page.locator('#description_textarea');
  if (!(await field.isVisible())) await page.locator('#rightNavDrawerIcon').click({ timeout: 2500 });
  await response(page, 'characters/edit', () => field.fill(text, { timeout: 4500 }));
  await waitFor(
    page,
    (s) => s.summary.find((c) => c.avatar === s.who)?.description === text,
    'native character form autosave'
  );
}
async function send(page, text) {
  await response(page, 'chats/save', () =>
    page.evaluate(
      async ({ text, nativePrompt, opaque }) => {
        const a = await import('/script.js');
        a.updateChatMetadata({
          system_prompt: nativePrompt,
          mes_examples_optional: false,
          byaf_model_settings: { ...a.chat_metadata.byaf_model_settings, temperature: 0 },
          incoming_test: opaque,
        });
        await a.sendMessageAsUser(text);
      },
      { text, nativePrompt, opaque }
    )
  );
  await waitFor(page, (s) => s.visible.at(-1)?.includes(text), 'native appended message');
}
async function roundTrip(page, dir, stem) {
  const file = stem + '.png';
  const path = avatar(stem);
  const selected = await choose(page, file);
  const title = selected.filename;
  const chatPath = 'chats/' + stem + '/' + title + '.jsonl';
  await unsent(page);
  const source = await profileSource(dir);
  const base = await TavernSave.open(source, path);
  const local = structuredClone(base);
  await scene(local, title, (s) => (s.narrative = localScene));
  local.card.data.personality = localPersonality;
  const initial = audited(dir);
  const titles = (doc) => Byaf.workspace(doc).scenarios.map((scene) => scene.title);
  const beforeTurns = jsonl(initial.files.get(chatPath));
  // A freshly imported BYAF can omit the integrity token until its first
  // native save. The host generates a UUID in memory when opening it.
  if (beforeTurns[0].chat_metadata.integrity === undefined) {
    assert.match(selected.token, /^[a-f0-9-]{36}$/i);
    beforeTurns[0].chat_metadata.integrity = selected.token;
  }
  compareDisk(selected, beforeTurns);

  const description = stem + ' records the direction of the wind.';
  await send(page, message);
  await typeDescription(page, description);
  await unsent(page);
  let visible = await state(page);
  let saved = untouched(initial, dir, [path, chatPath]);
  const hostRows = jsonl(saved.files.get(chatPath));
  assert.equal(hostRows[0].chat_metadata.integrity, selected.token);
  assert.equal(hostRows.length, beforeTurns.length + 1);
  assert.equal(hostRows.at(-1).mes, message);
  assert.deepEqual(hostRows[0].chat_metadata.incoming_test, opaque);
  assert.equal(card(saved.files.get(path)).card.data.description, description);
  compareDisk(visible, hostRows);
  await assert.rejects(plan(dir, local), /original changed/i);
  untouched(saved, dir);
  console.log('PASS original stale-save guard after native edits', stem, 'turns', hostRows.length - 1);
  if (baseline) return;

  const readAndMerge = async (latestText) => {
    const remote = await watch(dir, base);
    assert.notEqual(base.tavern.signature, remote.tavern.signature);
    assert.equal(remote.card.data.description, description);
    assert.notEqual(remote.card.data.personality, localPersonality);
    const result = await TavernMerge.reconcile(base, local, remote);
    assert.deepEqual(result.conflicts, []);
    assert(result.dirty);
    const merged = result.doc;
    assert.equal(merged.tavern.signature, remote.tavern.signature);
    assert.equal(merged.card.data.personality, localPersonality);
    assert.equal(merged.card.data.description, description);
    assert.deepEqual(titles(merged), titles(base));
    const talk = sceneByName(merged, title);
    assert.equal(talk.narrative, localScene);
    assert.equal(talk.formattingInstructions, nativePrompt);
    assert.equal(talk.temperature, 0);
    assert.equal(talk.canDeleteExampleMessages, false);
    assert.equal(talk.messages.at(-1).text, latestText);
    assert.deepEqual(talk.messages, sceneByName(remote, title).messages);
    assert.equal(base.card.data.description, local.card.data.description);
    assert.notEqual(base.card.data.description, description);
    assert.notEqual(sceneByName(base, title).narrative, localScene);
    assert.notEqual(sceneByName(remote, title).narrative, localScene);
    const review = await plan(dir, merged);
    assert.deepEqual(review.paths, [chatPath, path]);
    stable(visible, await state(page));
    untouched(saved, dir);
    return review;
  };
  let review = await readAndMerge(message);
  if (stem === 'Seraphina') {
    await send(page, later);
    await unsent(page);
    visible = await state(page);
    saved = untouched(saved, dir, [chatPath]);
    await assert.rejects(commit(dir, review, { notify: (e) => notify(dir, e) }), /original changed/i);
    untouched(saved, dir);
    review = await readAndMerge(later);
    console.log('PASS actual new native turn after review blocked the stale commit, then merged');
  }

  const result = await commit(dir, review, { notify: (e) => notify(dir, e) });
  const host = saved.files;
  const rows = jsonl(result.get(chatPath));
  const expected = jsonl(host.get(chatPath));
  assert.notEqual(rows[0].chat_metadata.integrity, expected[0].chat_metadata.integrity);
  expected[0].chat_metadata.integrity = rows[0].chat_metadata.integrity;
  expected[0].chat_metadata.scenario = localScene;
  assert.deepEqual(rows, expected);
  assert.equal(sha(CardIO.clean(result.get(path))), sha(CardIO.clean(host.get(path))));
  const after = card(result.get(path)),
    before = card(host.get(path));
  for (const key of ['card', 'legacy']) {
    const prior = structuredClone(before[key] ?? before.card);
    prior.data.personality = prior.personality = localPersonality;
    if (!before[key]) {
      prior.spec = after[key].spec;
      prior.spec_version = after[key].spec_version;
    }
    assert.deepEqual(after[key], prior);
  }
  const seen = await waitFor(
    page,
    (s) => s.scenario === localScene && s.token === rows[0].chat_metadata.integrity,
    'merged changes in same running tab'
  );
  compareDisk(seen, rows);
  assert.equal(seen.form, description);
  assert.equal(JSON.parse(seen.json).data.personality, localPersonality);
  stable({ ...visible, scenario: localScene, token: seen.token }, seen);
  const complete = untouched(saved, dir, [path, chatPath, journal]);
  assert.equal(entries(complete.files).length, entries(host).length + 1);
  compare(result, scope(dir));
  console.log(
    'PASS native form, user turns, settings, Quill personality and scenario, unchanged composer and disk',
    stem
  );

  // Updating the native form can schedule a new settings save. Drain it
  // after checking draft survival, before snapshotting a fresh source.
  await unsent(page);
  const current = await TavernSave.open(await profileSource(dir), path);
  const same = await watch(dir, current);
  const unchanged = await TavernMerge.reconcile(current, structuredClone(current), same);
  assert.deepEqual(unchanged.conflicts, []);
  assert(!unchanged.dirty);
  assert.deepEqual((await plan(dir, unchanged.doc)).paths, []);
  untouched(complete, dir);
  console.log('PASS no-op after publication', stem);
  return unchanged.doc;
}
async function resolveConflict(page, dir, base) {
  const file = 'Noor Shepard.png',
    path = 'characters/' + file;
  const selected = await state(page);
  assert.equal(selected.who, file);
  const title = selected.filename;
  const chatPath = 'chats/Noor Shepard/' + title + '.jsonl';
  // Keep using the verified, unchanged linked draft from the preceding
  // publication, as the editor does while the native tab stays open.
  assert.equal(base.tavern.path, path);
  const local = structuredClone(base);
  const left = 'A chart maker in training.';
  const right = 'A chart maker on sabbatical.';
  const west = 'Return on the western path.';
  const east = 'Return on the eastern path.';
  const query = 'Which compass should I pack?';
  local.card.data.description = left;
  await scene(local, title, (s) => (s.narrative = west));
  const before = audited(dir);
  await typeDescription(page, right);
  await page.evaluate(
    async (scenario) => (await import('/script.js')).updateChatMetadata({ scenario }),
    east
  );
  await send(page, query);
  await unsent(page);
  const saved = untouched(before, dir, [path, chatPath]);
  const visible = await state(page);
  const remote = await watch(dir, base);
  assert.equal(remote.card.data.description, right);
  assert.equal(sceneByName(remote, title).narrative, east);
  const reconcile = (choices) => TavernMerge.reconcile(base, local, remote, choices);
  const pending = await reconcile();
  assert.equal(pending.conflicts.length, 2);
  const description = pending.conflicts.find((c) => c.local === left);
  const narrative = pending.conflicts.find((c) => c.local === west);
  assert(description?.canKeep && narrative?.canKeep);
  assert.equal(description.remote, right);
  assert.equal(narrative.remote, east);
  assert.notEqual(description.key, narrative.key);
  const choices = { [description.key]: 'remote' };
  const partial = await reconcile(choices);
  assert.deepEqual(partial.conflicts, [narrative]);
  const accept = await reconcile({ ...choices, [narrative.key]: 'remote' });
  assert.deepEqual(accept.conflicts, []);
  assert(!accept.dirty);
  assert.deepEqual((await plan(dir, accept.doc)).paths, []);
  const mixed = await reconcile({ ...choices, [narrative.key]: 'local' });
  assert.deepEqual(mixed.conflicts, []);
  assert(mixed.dirty);
  assert.equal(mixed.doc.card.data.description, right);
  const merged = sceneByName(mixed.doc, title);
  assert.equal(merged.narrative, west);
  assert.equal(merged.messages.at(-1).text, query);
  stable(visible, await state(page));
  const review = await plan(dir, mixed.doc);
  assert.deepEqual(review.paths, [chatPath]);
  untouched(saved, dir);
  const result = await commit(dir, review, { notify: (e) => notify(dir, e) });
  const rows = jsonl(result.get(chatPath));
  const expected = jsonl(saved.files.get(chatPath));
  assert.equal(expected[0].chat_metadata.scenario, east);
  assert.notEqual(expected[0].chat_metadata.integrity, rows[0].chat_metadata.integrity);
  expected[0].chat_metadata.integrity = rows[0].chat_metadata.integrity;
  expected[0].chat_metadata.scenario = west;
  assert.deepEqual(rows, expected);
  const live = await waitFor(
    page,
    (s) => s.scenario === west && s.token === rows[0].chat_metadata.integrity,
    'chosen version of the conflicting scenario'
  );
  assert.equal(live.form, right);
  stable({ ...visible, scenario: west, token: live.token }, live);
  compareDisk(live, rows);
  const final = untouched(saved, dir, [chatPath, journal]);
  assert.equal(entries(final.files).length, entries(saved.files).length + 1);
  compare(result, scope(dir));
  console.log(
    'PASS both conflicts, partial decision, take both host versions, then mixed resolution with all messages intact'
  );
}
// Hold an old autosave before its readback, then type a newer value in the same
// field. Release the old reply while the newer request is still in flight.
async function overlappingEdits(page, dir) {
  const file = 'Seraphina.png',
    path = avatar('Seraphina');
  const selected = await choose(page, file);
  await unsent(page);
  const chatPath = 'chats/Seraphina/' + selected.filename + '.jsonl';
  const field = page.locator('#description_textarea');
  if (!(await field.isVisible())) await page.locator('#rightNavDrawerIcon').click({ timeout: 2500 });
  const first = 'She studies river deltas.';
  const second = 'She studies river deltas.\nShe loves green tea.';
  const narrative = 'Beside the estuary.';
  const gate = async (route) => {
    let resume;
    const pending = new Promise((r) => {
      resume = r;
    });
    await page.route(
      route,
      async (r) => {
        await pending;
        await r.fallback();
      },
      { times: 1 }
    );
    return resume;
  };
  const get = '**/api/characters/get',
    edit = '**/api/characters/edit';
  const old = await gate(get);
  let latest;
  try {
    await Promise.all([
      page.waitForRequest(get, { timeout: 5000 }),
      response(page, 'characters/edit', () => field.fill(first, { timeout: 3000 })),
    ]);
    latest = await gate(edit);
    await Promise.all([page.waitForRequest(edit, { timeout: 5000 }), field.fill(second, { timeout: 3000 })]);
    old();
    const pending = await waitFor(
      page,
      (s) => s.summary.find((c) => c.avatar === file)?.description === first,
      'first autosave read back while newer edit is pending'
    );
    assert.equal(pending.form, second);
    const local = await TavernSave.open(await profileSource(dir), path);
    await scene(local, selected.filename, (s) => (s.narrative = narrative));
    const review = await plan(dir, local);
    assert.deepEqual(review.paths, [chatPath]);
    const saved = await commit(dir, review, { notify: (e) => notify(dir, e) });
    for (let i = 0; i < 2; i++)
      await page.waitForResponse((r) => r.url().endsWith('/Quill-Live/changes.json'), { timeout: 5000 });
    const deferred = await state(page);
    assert.equal(deferred.form, second, 'An earlier acknowledgment released an unsaved character field');
    stable(pending, deferred);
    compare(saved, scope(dir));
    await response(page, 'characters/edit', () => latest());
    const updated = await waitFor(
      page,
      (s) => s.scenario === narrative && s.form === second,
      'queued update after matching autosave'
    );
    compareDisk(updated, jsonl(saved.get(chatPath)));
    const actual = scope(dir);
    assert.equal(card(actual.get(path)).card.data.description.replace(/\r\n?/g, '\n'), second);
    const expected = new Map(saved);
    expected.set(path, actual.get(path));
    compare(expected, actual);
    console.log('PASS stale native acknowledgment never releases a newer unsaved edit');
  } finally {
    old();
    latest?.();
  }
}
await withSession(
  async (page, version, browser, root) => {
    const dir = profile(root);
    let navigations = 0;
    const errors = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    page.on('pageerror', (err) => errors.push(err.message));
    await waitFor(page, (s) => s.ready === 'ready', 'native companion active');
    await seed(page, dir);
    await page.evaluate(async () => (await import('/script.js')).getCharacters());
    const writes = [];
    page.on('request', (req) => {
      const p = new URL(req.url()).pathname;
      if (
        req.method() === 'POST' &&
        /^\/api\/(characters\/(edit|merge|import|create)|chats\/(group\/)?save|groups\/edit)/.test(p)
      )
        writes.push(p);
    });
    const raceOnly = process.argv.includes('--race-only');
    if (!raceOnly) {
      await roundTrip(page, dir, 'Seraphina');
      const noor = await roundTrip(page, dir, 'Noor Shepard');
      if (!baseline) await resolveConflict(page, dir, noor);
    }
    if (!baseline) await overlappingEdits(page, dir);
    const chat = '/api/chats/save',
      edit = '/api/characters/edit';
    assert.deepEqual(
      writes,
      raceOnly
        ? [edit, edit]
        : baseline
          ? [chat, edit, chat, edit]
          : [chat, edit, chat, chat, edit, edit, chat, edit, edit]
    );
    assert.equal(navigations, 0);
    assert.deepEqual(errors, []);
    console.log('PASS', baseline ? 'control' : 'return sync', version, browser, 'diskCache', diskCache);
  },
  { diskCache, quillLive: true, nativeMessages: true, prepare: install }
);
