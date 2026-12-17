// Save-back on native SillyTavern data, then relaunch the actual client.
// No personal profile access. See docs/testing.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { withSession } from './session.mjs';
import {
  sha,
  profile,
  snapshot,
  compare,
  selectedFiles,
  seed,
  avatar,
  allPaths,
  targets,
  selected,
  jsonl,
  view,
} from './tavern-native.mjs';
import { profileSource, restoreProfile } from '../lib/tavern-files.mjs';
import '../js/tavern-draft.js';

const baseline = process.argv.includes('--baseline');
const password = randomBytes(32).toString('base64url');
const noor = 'Noor Shepard',
  sera = 'Seraphina';
const cardEdits = {
  [noor]: {
    description: 'Quill field surveyor.',
    scenario: 'At the west end of the bridge.',
    first_mes: 'Is the compass working?',
    system_prompt: 'Use a concise field log.',
  },
  [sera]: { description: 'Quill research librarian.', scenario: 'The branch closes at midnight.' },
};
const branch = 'chats/Seraphina/Branch #2.jsonl';
const sky = 'user/images/Shared sky.png';
const extra = 'characters/Noor/Lantern.png',
  oldCover = 'characters/Noor/Original portrait.png';
const newBG = 'user/images/Noor Shepard/Quill background.png';
const greeting = 'The compass has two needles now.';
const override = 'The map case has been moved.';
const instructions = 'Survey notes only.';
const temperature = 0.681;
const branchText = 'The second drawer is open.';
const changedPaths = new Set([avatar(noor), avatar(sera), branch, extra, oldCover, newBG]);
const lantern = fs.readFileSync('assets/blank.png');
const png = (bytes) => CardCodec.readPng(bytes, { inspectFallback: true });
const active = (files) => 'chats/Noor Shepard/' + png(files.get(avatar(noor))).card.chat + '.jsonl';

function copy(dir, reference) {
  fs.mkdirSync(dir);
  for (const d of reference.dirs) fs.mkdirSync(path.join(dir, d));
  for (const [p, b] of reference.files) fs.writeFileSync(path.join(dir, p), b, { flag: 'wx' });
  compare(reference.files, snapshot(dir).files);
}

function checkedFile(dir, p) {
  const file = path.join(dir, TavernVault.safe(p));
  assert(file.startsWith(dir + path.sep));
  assert.equal(fs.realpathSync(path.dirname(file)), path.dirname(file));
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    assert(stat.isFile() && stat.nlink === 1 && !stat.isSymbolicLink());
    assert.equal(fs.realpathSync(file), file);
  }
  return file;
}

// Adapter for the disposable test directory only. Require that even the first
// write follows a complete independent restore of the captured automatic backup.
async function transact(dir, doc, files, wanted, fail = false) {
  const source = await profileSource(dir);
  const plan = await TavernSave.plan(source, doc);
  assert.deepEqual([...plan.paths].sort(), wanted.slice().sort());
  const writes = [];
  const read = async (p) => {
    const file = checkedFile(dir, p);
    return fs.existsSync(file) ? new Uint8Array(fs.readFileSync(file)) : null;
  };
  let archive;
  const before = snapshot(dir);
  const adapter = {
    password,
    read,
    async backup(blob) {
      assert.equal(archive, undefined);
      compare(before.files, snapshot(dir).files);
      const data = Buffer.from(await blob.arrayBuffer());
      assert(!data.includes(Buffer.from('characters/' + noor + '.png')));
      const slot = path.join(path.dirname(dir), 'uploads', randomBytes(10).toString('hex'));
      fs.mkdirSync(slot);
      const output = path.join(slot, 'original.qst');
      if (fail) data[data.length - 1] ^= 1;
      fs.writeFileSync(output, data, { flag: 'wx' });
      archive = new Blob([fs.readFileSync(output)]);
      if (!fail) {
        const dest = path.join(slot, 'restore');
        await restoreProfile(archive, dest, { password });
        compare(files, snapshot(dest).files);
        console.log(
          'Verified pre-write restore',
          files.size,
          'files',
          archive.size,
          'bytes SHA-256',
          sha(data)
        );
      }
      return archive;
    },
    async write(p, b, previous) {
      assert(archive && !fail && wanted.includes(p) && !writes.includes(p));
      const current = await read(p);
      assert(current === null ? previous === null : Byaf.equal(current, previous));
      fs.writeFileSync(checkedFile(dir, p), b, { flag: current === null ? 'wx' : 'w' });
      writes.push(p);
    },
  };
  if (fail) {
    await assert.rejects(
      TavernSave.commit(plan, adapter),
      /authentication|passphrase|damaged|backup|verify/i
    );
    assert(archive);
    assert.deepEqual(writes, []);
    compare(before.files, snapshot(dir).files);
    console.log('PASS corrupted saved backup blocked all writes');
    return;
  }
  await TavernSave.commit(plan, adapter);
  assert.deepEqual(writes.sort(), wanted.slice().sort());
  return archive;
}

async function editNoor(dir, files, closure, browser) {
  const doc = await TavernSave.open(await profileSource(dir), avatar(noor));
  const ws = Byaf.workspace(doc);
  const first = ws.scenarios[0];
  assert.equal(first.title, png(files.get(avatar(noor))).card.chat);
  assert.equal(ws.character.images.length, 3);
  first.narrative = override;
  first.formattingInstructions = instructions;
  first.temperature = temperature;
  first.firstMessages[0].text = greeting;
  const image = { path: 'images/' + crypto.randomUUID() + '.png', label: 'Lantern' };
  ws.character.images.push(image);
  ws.files.set(Byaf.imagePath(ws, image), new Uint8Array(lantern));
  // The BYAF extras have JPEG bytes despite their native .png filenames.
  ws.character.images.unshift(...ws.character.images.splice(1, 1));
  first.backgroundImage = 'backgrounds/' + crypto.randomUUID() + '.png';
  const background = (await CardIO.open(files.get(avatar(sera)), 'original.png')).portrait;
  ws.files.set(first.backgroundImage, background);
  Object.assign(doc, await Byaf.apply(doc, ws));
  Object.assign(doc.card.data, cardEdits[noor]);
  // Use a blank browser tab to perform the same conversion as Quill's
  // writer. Preserve both JPEG files in their original native folders.
  assert.equal(CardIO.extension(doc.portrait), 'jpg');
  const blank = await browser.newPage({ serviceWorkers: 'block' });
  await blank.route('**/*', (route) => route.abort());
  const encoded = await blank.evaluate(async (original) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(original)]));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer()).toBase64();
  }, Buffer.from(doc.portrait).toString('base64'));
  await blank.close();
  doc.portrait = new Uint8Array(Buffer.from(encoded, 'base64'));
  const paths = [active(files), avatar(noor), extra, oldCover, newBG];
  await transact(dir, doc, closure, paths, true);
  const archive = await transact(dir, doc, closure, paths);
  return { archive, background, portrait: doc.portrait };
}

async function editSera(dir, files) {
  const doc = await TavernSave.open(await profileSource(dir), avatar(sera));
  const ws = Byaf.workspace(doc);
  const s = ws.scenarios.find((x) => x.title === 'Branch #2');
  assert.equal(s.messages[0].type, 'human');
  assert.equal(s.messages[1].outputs.length, 2);
  s.messages[1].outputs[1].activeTimestamp = '2026-01-01T00:00:00Z';
  s.narrative = branchText;
  Object.assign(doc, await Byaf.apply(doc, ws));
  Object.assign(doc.card.data, cardEdits[sera]);
  const closure = new Map(
    [avatar(sera), ...allPaths(files, 'chats/Seraphina/'), sky, 'worlds/Eldoria.json'].map((p) => [
      p,
      files.get(p),
    ])
  );
  await transact(dir, doc, closure, [avatar(sera), branch]);
}

function verifyFiles(before, after, art) {
  const same = new Map(before);
  const expected = same.size + 3;
  for (const p of changedPaths) same.delete(p);
  assert.equal(after.size, expected, 'Wrong inventory size');
  compare(same, new Map([...after].filter(([p]) => !changedPaths.has(p))));
  for (const name of [noor, sera]) {
    const source = png(before.get(avatar(name)));
    const saved = png(after.get(avatar(name)));
    for (const key of ['card', 'legacy']) {
      const copy = structuredClone(source[key]);
      Object.assign(copy.data, cardEdits[name]);
      for (const [k, v] of Object.entries(cardEdits[name])) if (Object.hasOwn(copy, k)) copy[k] = v;
      assert.partialDeepStrictEqual(saved[key], copy, name + ' ' + key + ' lost native fields');
    }
    assert(!JSON.stringify(saved.card).includes('quill-byaf/'));
  }
  const cover = (bytes) => sha(CardIO.clean(bytes));
  assert.equal(cover(after.get(avatar(noor))), cover(art.portrait));
  assert.equal(cover(after.get(avatar(sera))), cover(before.get(avatar(sera))));
  assert.equal(cover(after.get(oldCover)), cover(before.get(avatar(noor))));
  assert.equal(sha(after.get(extra)), sha(lantern));
  assert.equal(sha(after.get(newBG)), sha(art.background));
  const key = active(before);
  const rows = jsonl(before.get(key));
  const m = rows[0].chat_metadata;
  m.scenario = override;
  m.system_prompt = instructions;
  m.byaf_model_settings.temperature = temperature;
  m.custom_background = 'url("' + encodeURI(newBG) + '")';
  m.chat_backgrounds.push(newBG);
  rows[1].mes = greeting;
  assert.deepEqual(jsonl(after.get(key)), rows);
  const branchRows = jsonl(before.get(branch));
  branchRows[0].chat_metadata.scenario = branchText;
  branchRows[2].swipe_id = 1;
  branchRows[2].mes = branchRows[2].swipes[1];
  branchRows[2].swipe_info = [
    { send_date: 1700000004000, extra: {} },
    { send_date: 1700000004000, extra: {} },
  ];
  assert.deepEqual(jsonl(after.get(branch)), branchRows);
  console.log('PASS', same.size, 'unchanged files, two edited PNGs, two edited chats, three new images');
}

// Seed using the installed application's import routes. Shut down its client
// before taking byte snapshots and editing. No page can rewrite a file mid-save.
const initial = await withSession(async (page, version, browser, root) => {
  const dir = profile(root);
  const group = await seed(page, dir);
  const runner = page.context().browser();
  await page.close();
  const before = snapshot(dir);
  const closure = selectedFiles(before.files, group);
  changedPaths.add(active(before.files));
  const card = await CardIO.open(before.files.get(avatar(noor)), avatar(noor));
  card.card.data.description = cardEdits[noor].description;
  const standard = await CardIO.export(card, 'png');
  assert(card.raw.chat && !png(standard).card.chat);
  console.log('Control: ordinary PNG drops the native active chat pointer', version, browser);
  if (baseline) return { group, before };
  await import('../js/tavern-card.js');
  await import('../js/tavern-scenes.js');
  await import('../js/tavern-save.js');
  const art = await editNoor(dir, before.files, closure, runner);
  await editSera(dir, before.files);
  const after = snapshot(dir);
  assert.deepEqual(after.dirs, before.dirs);
  verifyFiles(before.files, after.files, art);
  const broken = new Map(after.files);
  broken.set(branch, Buffer.from(broken.get(branch).toString().replace('First drawer.', 'Lost alternative')));
  assert.throws(() => verifyFiles(before.files, broken, art), assert.AssertionError);
  return { group, before, after, closure, archive: art.archive };
});

const { before, group, after, closure, archive } = initial;
const original = await withSession((page) => view(page, before.files, group, targets), {
  prepare: (root) => copy(profile(root), before),
});
console.log('PASS reference cold start, four cards and twelve native chat views');

if (!baseline) {
  await withSession(
    async (page) => {
      const seen = await view(page, after.files, group, targets);
      const edited = await page.evaluate(
        async (names) => {
          const a = await import('/script.js');
          return Object.fromEntries(
            names.map((n) => {
              const c = a.characters.find((x) => x.avatar === n + '.png');
              return [
                n,
                { data: c.data, description: c.description, scenario: c.scenario, first_mes: c.first_mes },
              ];
            })
          );
        },
        [noor, sera]
      );
      for (const [name, fields] of Object.entries(cardEdits)) {
        assert.partialDeepStrictEqual(edited[name].data, fields);
        for (const k of ['scenario', 'description', 'first_mes'])
          if (k in fields) assert.equal(edited[name][k], fields[k]);
      }
      const expected = structuredClone(original);
      const a = expected.cards.find((c) => c.name === noor);
      const size = (p) => [after.files.get(p).readUInt32BE(16), after.files.get(p).readUInt32BE(20)];
      const existing = allPaths(before.files, 'characters/Noor/');
      a.photos = [
        size(avatar(noor)),
        ...allPaths(after.files, 'characters/Noor/').map((p) =>
          p === oldCover ? a.photos[0] : p === extra ? size(extra) : a.photos[existing.indexOf(p) + 1]
        ),
      ];
      const first = a.chats[0];
      first.scenario = override;
      first.model.temperature = temperature;
      // On open, SillyTavern materializes a single greeting as swipe zero.
      // This array doesn't exist in the original JSONL record.
      assert.deepEqual(first.turns[0].swipes, [first.turns[0].mes]);
      first.turns[0].mes = greeting;
      first.turns[0].swipes = [greeting];
      first.images.push(size(newBG));
      first.applied = 'url("' + encodeURI(newBG) + '")';
      const switched = expected.cards.find((c) => c.name === sera).chats.find((c) => c.stem === 'Branch #2');
      switched.scenario = branchText;
      switched.turns[1].mes = 'Second drawer.';
      switched.turns[1].swipe_id = 1;
      assert.deepEqual(seen, expected);
      console.log(
        'PASS native edited card defaults, cover and gallery, active background, chat settings, first turn, branch, swipe and both group histories'
      );
    },
    { prepare: (root) => copy(profile(root), after) }
  );
  await withSession(
    async (page) => {
      const restored = await view(page, closure, group, selected);
      const subset = structuredClone(original);
      subset.cards = subset.cards.filter((c) => selected.includes(c.name));
      assert.deepEqual(restored, subset);
      console.log('PASS original 22-file automatic backup reopened in SillyTavern, 8 chat views');
    },
    {
      async prepare(root) {
        const dir = profile(root);
        await restoreProfile(archive, dir, { password });
        compare(closure, snapshot(dir).files);
      },
    }
  );
}
