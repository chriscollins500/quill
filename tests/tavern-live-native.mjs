// The SillyTavern server and client stay running during every write.
// See docs/testing.md for controls and scope.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { withSession, st } from './session.mjs';
import { profile, seed, snapshot, sha, compare, avatar, jsonl, allPaths } from './tavern-native.mjs';
import { profileSource, restoreProfile } from '../lib/tavern-files.mjs';
import '../js/tavern-draft.js';
import '../js/tavern-card.js';
import '../js/tavern-scenes.js';
import '../js/tavern-save.js';
import '../js/upgrade.js';
import '../js/migrate.js';

const blank = new Uint8Array(fs.readFileSync('assets/blank.png'));
const password = randomBytes(32).toString('base64url');
const baselineOnly = process.argv.includes('--baseline');
const diskCache = !process.argv.includes('--memory-only');
const liveSession = (probe) => withSession(probe, { diskCache, gallery: true });
const fileBytes = (dir, p) => fs.readFileSync(path.join(dir, p));
const raw = (b) => CardCodec.readPng(b, { inspectFallback: true }).card;
const scope = (dir) => new Map([...snapshot(dir).files].filter(([p]) => TavernIndex.allowed(p)));
function checkCache(dir, p) {
  const cache = path.join(path.dirname(dir), '_cache', 'characters');
  if (!diskCache) return assert(!fs.existsSync(cache));
  const target = path.join(dir, p);
  const key = target + '-' + fs.statSync(target).mtimeMs;
  const rows = [...snapshot(cache).files.values()].map((bytes) => JSON.parse(bytes));
  const item = rows.find((r) => r.key === key);
  assert(item, 'Expected native character cache entry for ' + p);
  assert.deepEqual(JSON.parse(item.value), raw(fileBytes(dir, p)));
}
async function native(page, route, body = {}) {
  return page.evaluate(
    async ({ route, body }) => {
      const a = await import('/script.js');
      const r = await fetch('/api/' + route, {
        method: 'POST',
        headers: a.getRequestHeaders(),
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    },
    { route, body }
  );
}
async function image(page, src) {
  return page.evaluate(async (src) => {
    const response = await fetch(src, { cache: 'no-store' });
    if (!response.ok) throw Error('image ' + src);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return {
      size,
      sha: new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())).toHex(),
    };
  }, src);
}

// A narrow filesystem adapter for this disposable profile. Restore and
// compare each automatic backup independently, before allowing write #1.
export async function commit(dir, review, { create = false, thumbnail = false, notify } = {}) {
  const before = scope(dir);
  function target(p, make = false) {
    const file = path.join(dir, TavernVault.safe(p));
    assert(file.startsWith(dir + path.sep));
    if (make) {
      let parent = dir;
      for (const part of p.split('/').slice(0, -1)) {
        parent = path.join(parent, part);
        if (!fs.existsSync(parent)) fs.mkdirSync(parent);
        assert.equal(fs.realpathSync(parent), parent);
        assert(!fs.lstatSync(parent).isSymbolicLink());
      }
    }
    if (fs.existsSync(file)) {
      const stat = fs.lstatSync(file);
      assert(stat.isFile() && stat.nlink === 1 && !stat.isSymbolicLink());
      assert.equal(fs.realpathSync(file), file);
    }
    return file;
  }
  const read = async (p) => (fs.existsSync(target(p)) ? new Uint8Array(fileBytes(dir, p)) : null);
  let recovered,
    invalidated = false,
    receipt;
  const writes = [];
  await TavernSave.commit(review, {
    read,
    notify,
    async verifyVacant(paths) {
      for (const p of paths) assert(!fs.existsSync(path.join(dir, TavernVault.safe(p))));
    },
    password,
    async backup(blob) {
      assert(!recovered);
      compare(before, scope(dir));
      const slot = path.join(path.dirname(dir), 'uploads', randomBytes(10).toString('hex'));
      fs.mkdirSync(slot, { recursive: true });
      const file = path.join(slot, 'copy.qst');
      fs.writeFileSync(file, new Uint8Array(await blob.arrayBuffer()), { flag: 'wx' });
      const payload = fs.readFileSync(file);
      const archive = new Blob([payload]);
      const dest = path.join(slot, 'verified');
      await restoreProfile(archive, dest, { password });
      recovered = snapshot(dest).files;
      receipt = sha(payload);
      if (create) {
        assert.deepEqual([...recovered.keys()].sort(), review.paths.slice().sort());
        for (const p of review.paths) assert(!before.has(p));
      } else {
        const wanted = new Map(review.selection.paths.map((p) => [p, before.get(p)]));
        compare(wanted, recovered);
        for (const p of review.paths) if (before.has(p)) assert(recovered.has(p));
      }
      return archive;
    },
    async write(p, b, previous) {
      assert(recovered && review.paths.includes(p) && !writes.includes(p));
      const current = await read(p);
      assert(current === null ? previous === null : Byaf.equal(current, previous));
      if (create) assert(Byaf.equal(b, recovered.get(p)));
      fs.writeFileSync(target(p, true), b, { flag: previous ? 'w' : 'wx' });
      writes.push(p);
    },
    async invalidate(p, previous) {
      assert(thumbnail && !invalidated && writes.length === review.paths.length);
      assert.equal(p, 'thumbnails/avatar/Seraphina.png');
      assert(Byaf.equal(previous, await read(p)));
      fs.unlinkSync(target(p));
      invalidated = true;
    },
  });
  assert.equal(invalidated, thumbnail);
  assert.deepEqual(writes, review.paths);
  const after = scope(dir);
  for (const [p, b] of before)
    if (!writes.includes(p)) assert.equal(sha(after.get(p)), sha(b), 'changed ' + p);
  if (create) compare(recovered, new Map(writes.map((p) => [p, after.get(p)])));
  console.log(
    'Verified',
    review.path,
    recovered.size,
    'backup files;',
    writes.length,
    'writes; SHA-256',
    receipt
  );
  return after;
}

async function refresh(page, filename, select = false) {
  return page.evaluate(
    async ({ filename, select }) => {
      const a = await import('/script.js');
      await a.getCharacters();
      const index = a.characters.findIndex((c) => c.avatar === filename);
      if (index < 0) throw Error('Missing ' + filename);
      await a.getOneCharacter(filename);
      if (select) {
        if (String(a.this_chid) === String(index)) await a.reloadCurrentChat();
        else await a.selectCharacterById(index);
      }
      const c = a.characters[index];
      return {
        data: c.data,
        stem: c.chat,
        chat: select ? a.chat.map((m) => m.mes) : [],
        meta: select ? a.chat_metadata : {},
        visible: select ? !!document.querySelector('#chat .mes .mes_text')?.textContent.trim() : undefined,
      };
    },
    { filename, select }
  );
}

async function runningEdit(live) {
  await liveSession(async (page, version, browser, root) => {
    const dir = profile(root);
    await seed(page, dir);
    const name = 'Seraphina',
      p = avatar(name),
      file = name + '.png';
    const thumbURL = '/thumbnail?type=avatar&file=' + file;
    const prior = await refresh(page, file, true);
    assert(prior.visible);
    checkCache(dir, p);
    const thumb = await image(page, thumbURL);
    assert.equal(thumb.sha, sha(fileBytes(dir, 'thumbnails/avatar/' + file)));
    const req = { avatar_url: file, file_name: prior.stem };
    const chatpath = 'chats/' + name + '/' + prior.stem + '.jsonl';
    const stale = (await native(page, 'chats/get', req)).body;
    const token = stale[0].chat_metadata.integrity;
    assert(token && prior.meta.integrity === token);
    // Complete the native client's pending settings save before measuring
    // either mode. The original full-profile check refuses any background change.
    const pending = page.waitForResponse((r) => r.url().endsWith('/api/settings/save'));
    await page.evaluate(async () => (await import('/script.js')).saveSettingsDebounced());
    assert((await pending).ok());
    const source = await profileSource(dir);
    const doc = await TavernSave.open(source, p);
    const ws = Byaf.workspace(doc);
    const story = 'The telescope deck is closed.';
    ws.scenarios[0].narrative = story;
    Object.assign(doc, await Byaf.apply(doc, ws));
    doc.card.data.description = 'Live survey librarian.';
    doc.portrait = blank;
    const review = await TavernSave.plan(source, doc, { live });
    if (live) {
      const churn = page.waitForResponse((r) => r.url().endsWith('/api/settings/save'));
      await page.evaluate(async () => (await import('/script.js')).saveSettingsDebounced());
      assert((await churn).ok());
    }
    assert.deepEqual(
      review.paths.slice().sort(),
      [p, chatpath, 'characters/Seraphina/Original portrait.png'].sort()
    );
    const after = await commit(dir, review, { thumbnail: live });
    const changed = jsonl(after.get(chatpath));
    assert.equal(changed[0].chat_metadata.scenario, story);
    assert.deepEqual(changed.slice(1), stale.slice(1));
    assert.equal(changed[0].chat_metadata.integrity !== token, live);
    const result = (await native(page, 'characters/get', { avatar_url: file })).body;
    assert.equal(result.data.description, doc.card.data.description);
    assert.equal(result.chat, prior.stem);
    checkCache(dir, p);
    assert.equal(
      (await native(page, 'characters/all')).body.find((c) => c.avatar === file).data.description,
      result.data.description
    );
    const currentThumb = await image(page, thumbURL);
    assert.equal(currentThumb.sha !== thumb.sha, live);
    // The stock thumbnailer crops every avatar to 96×144, even square artwork.
    assert.deepEqual(currentThumb.size, [96, 144]);
    assert.equal(currentThumb.sha, sha(fileBytes(dir, 'thumbnails/avatar/' + file)));
    assert.equal(sha(CardIO.clean(after.get(p))), sha(CardIO.clean(blank)));
    const denial = await native(page, 'chats/save', { ...req, chat: stale });
    if (!live) {
      assert.equal(denial.status, 200);
      assert.deepEqual(jsonl(fileBytes(dir, chatpath)), stale);
      console.log('Control: stale thumbnail and accepted stale chat save, overwrote the newer scenario.');
      return;
    }
    assert.deepEqual(denial, { status: 400, body: { error: 'integrity' } });
    assert.equal(sha(fileBytes(dir, chatpath)), sha(after.get(chatpath)));
    const refreshed = await refresh(page, file, true);
    assert.equal(refreshed.data.description, doc.card.data.description);
    assert.equal(refreshed.meta.scenario, story);
    assert.equal(refreshed.meta.integrity, changed[0].chat_metadata.integrity);
    assert.deepEqual(refreshed.chat, prior.chat);
    assert(refreshed.visible);
    assert.equal((await native(page, 'chats/save', { ...req, chat: changed })).status, 200);
    assert.deepEqual(jsonl(fileBytes(dir, chatpath)), changed);
    // Reverse the race. After review the client saves a real new turn first.
    // Quill must stop before requesting its backup destination or writing a file.
    const latest = await profileSource(dir);
    const contender = await TavernSave.open(latest, p);
    contender.card.data.description = 'Should not appear.';
    const competing = await TavernSave.plan(latest, contender, { live: true });
    assert.deepEqual(competing.paths, [p]);
    const next = [
      ...changed,
      { name: 'Ari', mes: 'How about the south wind?', is_user: true, send_date: 1700000005000 },
    ];
    assert.equal((await native(page, 'chats/save', { ...req, chat: next })).status, 200);
    const contested = scope(dir);
    await assert.rejects(
      TavernSave.commit(competing, {
        read: async (key) => new Uint8Array(fileBytes(dir, key)),
        backup: () => assert.fail('Backup unexpectedly started'),
        write: () => assert.fail('Profile changed after a conflict'),
      }),
      /original changed|file changed/i
    );
    compare(contested, scope(dir));
    assert.deepEqual(jsonl(fileBytes(dir, chatpath)), next);
    console.log('PASS a competing native turn cancelled the review before backup or writes');
    console.log(
      'PASS running server and warm client: list, get, thumbnail, scenario, turns, integrity rejection and fresh save',
      version,
      browser
    );
  });
}

if (import.meta.main && !process.argv.includes('--create-only')) {
  await runningEdit(false);
  if (!baselineOnly) await runningEdit(true);
}

async function inputs() {
  const list = [];
  const zip = await CardCodec.readZip(fs.readFileSync('tests/external/byaf/st-import-pr-4701.zip'));
  assert.equal(zip.size, 2);
  for (const [name, b] of zip) list.push(await CardIO.open(b, name));
  for (const p of ['examples/Lyra Vale.png', path.join(st, 'default/content/default_Seraphina.png')])
    list.push(await CardIO.open(fs.readFileSync(p), path.basename(p)));
  const old = {
    char_name: 'Beacon',
    char_persona: 'Archive keeper',
    char_greeting: 'The bell is ringing.',
    world_scenario: 'The hill at noon.',
    example_dialogue: '<START>\n{{char}}: Up here!',
  };
  const migrated = await Migration.prepare(new File([JSON.stringify(old)], 'old.json'), 0);
  assert(migrated.report.legacy && !migrated.error);
  const modern = await CardIO.open(migrated.result, 'upgraded.json');
  assert.equal(modern.card.data.scenario, old.world_scenario);
  assert.equal(modern.card.data.first_mes, old.char_greeting);
  assert.equal(modern.card.data.description, old.char_persona);
  list.push(modern);
  const fresh = Cards.blank();
  Object.assign(fresh.data, {
    name: 'Sol',
    description: 'Archivist on second shift.',
    personality: 'Curious',
    first_mes: 'A bell rings.',
    scenario: 'Archive after hours',
    alternate_greetings: ['A second bell rings.'],
    group_only_greetings: ['Good evening, everyone.'],
  });
  fresh.data.extensions.example = { unknown: [0, null, false, {}] };
  // The same supplied sprites as tests/extensions.mjs, here bypassing the
  // native import route so the direct saver must populate the sprite folder.
  fresh.data.extensions.risuai = {
    source: ['risurealm:abc123', 'other'],
    emotions: [['joy', fileBytes(st, 'default/content/user-default.png').toString('base64')]],
    additionalAssets: [['surprise', fileBytes(st, 'public/img/ai4.png').toString('base64')]],
  };
  // Build a real CHARX from these public inputs. Alternate icon, both
  // sprite types and backdrop each use a different original image.
  const lyra = list.find((d) => d.card.data.name === 'Lyra Vale');
  const sera = list.find((d) => d.card.data.name === 'Seraphina');
  const noor = Byaf.workspace(list.find((d) => d.card.data.name === 'Noor'));
  const art = noor.character.images.map((img) => noor.files.get(Byaf.imagePath(noor, img)));
  const imageList = [
    ['icon', 'Side', art[0]],
    ['emotion', 'Joy', art[1]],
    ['expression', 'Sleep mode', art[2]],
    ['background', 'City', sera.portrait],
    ['other', 'Outlook', noor.files.get(noor.scenarios.find((s) => s.backgroundImage).backgroundImage)],
  ];
  const card = structuredClone(lyra.card);
  card.data.name = 'Vista';
  card.data.assets = [{ type: 'icon', name: 'main', uri: 'ccdefault:', ext: 'png' }];
  const files = new Map();
  for (const [type, name, b] of imageList) {
    const ext = CardIO.extension(b);
    const p = 'assets/' + type + '/' + name + '.' + ext;
    card.data.assets.push({ type, name, ext, uri: 'embedded://' + p });
    files.set(p, b);
  }
  files.set('notes.txt', new TextEncoder().encode('A note carried inside the package.'));
  const archive = await CardIO.export({ card, portrait: lyra.portrait, files }, 'charx');
  list.push(await CardIO.open(archive, 'Vista.charx'));
  list.push({ card: fresh, portrait: null, files: new Map() });
  return list;
}
async function checkRisu(page, files, risuai) {
  const stored = allPaths(files, 'characters/Sol/');
  assert.deepEqual(stored, ['characters/Sol/joy.png', 'characters/Sol/surprise.png']);
  for (const [label, data] of [...risuai.emotions, ...risuai.additionalAssets]) {
    const p = 'characters/Sol/' + label + '.png';
    const digest = sha(Buffer.from(data, 'base64'));
    assert.equal(sha(files.get(p)), digest);
    assert.equal((await image(page, '/' + p)).sha, digest);
  }
  await page.evaluate(async () => {
    const { extension_settings: settings } = await import('/scripts/extensions.js');
    Object.assign(settings.expressions, { api: 99, showDefault: false, fallback_expression: 'joy' });
    await (await import('/scripts/extensions/expressions/index.js')).init();
  });
  for (const [i, label] of ['joy', 'surprise', 'joy'].entries()) {
    if (i)
      await page.evaluate(async (label) => {
        const { name2 } = await import('/script.js');
        const panel = await import('/scripts/extensions/expressions/index.js');
        await panel.sendExpressionCall(name2, label, { force: true, vnMode: false });
      }, label);
    await page.waitForFunction(
      (label) => {
        const img = document.querySelector('#expression-image');
        return (
          img?.dataset.spriteFilename === label + '.png' &&
          img.complete &&
          img.naturalWidth > 0 &&
          !img.classList.contains('expression-animating')
        );
      },
      label,
      { timeout: 6000 }
    );
  }
  console.log('PASS RisuAI emotions and additionalAssets rendered by the native expression selector');
}
async function raster(page, bytes) {
  const base64 = await page.evaluate(async (source) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(source)]));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    const result = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await result.arrayBuffer()).toBase64();
  }, Buffer.from(bytes).toString('base64'));
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

async function galleryItems(page, doc, stem, files) {
  const gallery = allPaths(files, 'characters/' + stem + '/');
  const art = allPaths(files, 'user/images/' + stem + '/');
  const folder = doc.card.data.name;
  assert((await native(page, 'images/folders')).body.includes(folder));
  const images = (await native(page, 'images/list', { folder })).body;
  assert.deepEqual(images.sort(), art.map((p) => path.basename(p)).sort());
  const sprites = await page.evaluate(async (name) => {
    const res = await fetch('/api/sprites/get?name=' + encodeURIComponent(name));
    return res.json();
  }, folder);
  assert.deepEqual(sprites.map((s) => s.path.split('?')[0].slice(1)).sort(), gallery.slice().sort());
  for (const p of [...gallery, ...art])
    assert.equal((await image(page, '/' + encodeURI(p))).sha, sha(files.get(p)));
  return { gallery, art, sprites };
}
async function checkStories(page, dir, doc, stem, files) {
  const ws = Byaf.workspace(doc);
  const reopen = async () => Byaf.workspace(await TavernSave.open(await profileSource(dir), avatar(stem)));
  const revisited = await reopen();
  assert.equal(revisited.scenarios.length, ws.scenarios.length);
  function checkTimes(original, recovered) {
    for (const key of ['createdAt', 'updatedAt', 'activeTimestamp'])
      if (original[key] != null)
        assert.equal(Date.parse(recovered[key]), Date.parse(original[key]), 'Restored ' + key);
  }
  const { gallery, art } = await galleryItems(page, doc, stem, files);
  const chats = allPaths(files, 'chats/' + stem + '/');
  assert.equal(chats.length, ws.scenarios.length);
  assert.deepEqual(
    gallery.map((p) => sha(files.get(p))).sort(),
    ws.character.images.map((img) => sha(ws.files.get(Byaf.imagePath(ws, img)))).sort()
  );
  assert.deepEqual(
    art.map((p) => sha(files.get(p))).sort(),
    ws.scenarios
      .filter((s) => s.backgroundImage)
      .map((s) => sha(ws.files.get(s.backgroundImage)))
      .sort()
  );
  const ids = new Set();
  let choices = 0,
    turns = 0;
  const ordered = [];
  for (const s of ws.scenarios) {
    const matches = chats.filter(
      (p) =>
        jsonl(files.get(p))[1].mes === Byaf.toST(s.firstMessages[0].text) &&
        jsonl(files.get(p))[0].chat_metadata.byaf_model_settings.model === s.model
    );
    assert.equal(matches.length, 1, 'Scenario opening and model must identify a single chat.');
    const p = matches[0];
    const title = p.slice(('chats/' + stem + '/').length, -6);
    const scene = revisited.scenarios.find((x) => x.title === title);
    assert(scene && scene.messages.length === s.messages.length);
    checkTimes(s.firstMessages[0], scene.firstMessages[0]);
    const [header, ...rows] = jsonl(files.get(p));
    const m = header.chat_metadata;
    assert(m.integrity && !ids.has(m.integrity));
    ids.add(m.integrity);
    assert.equal(m.quill_byaf?.title ?? title, s.title);
    assert.equal(m.scenario, Byaf.toST(s.narrative));
    assert.equal(m.system_prompt, Byaf.toST(s.formattingInstructions));
    assert.equal(m.mes_example, s.exampleMessages.map((ex) => '<START>\n' + Byaf.toST(ex.text)).join('\n'));
    assert.equal(m.mes_examples_optional, s.canDeleteExampleMessages);
    assert.deepEqual(m.byaf_model_settings, {
      model: s.model,
      temperature: s.temperature,
      top_k: s.topK,
      top_p: s.topP,
      min_p: s.minP,
      min_p_enabled: s.minPEnabled,
      repeat_penalty: s.repeatPenalty,
      repeat_penalty_tokens: s.repeatLastN,
      by_prompt_template: s.promptTemplate,
      grammar: s.grammar,
    });
    if (s.backgroundImage) {
      const linked = m.chat_backgrounds[0];
      assert.equal(sha(files.get(linked)), sha(ws.files.get(s.backgroundImage)));
      assert.equal(m.custom_background, 'url("' + encodeURI(linked) + '")');
    } else assert.equal(m.custom_background, '');
    assert.equal(rows.length, s.messages.length + 1);
    turns += rows.length;
    for (const [i, item] of s.messages.entries()) {
      const row = rows[i + 1];
      assert.equal(row.is_user, item.type === 'human');
      if (row.is_user) {
        checkTimes(item, scene.messages[i]);
        assert.equal(row.mes, Byaf.toST(item.text));
        assert.equal(row.send_date, Date.parse(item.createdAt));
        assert.equal(row.name, 'Ari');
      } else {
        const active = item.outputs.reduce(
          (best, o, k) =>
            Date.parse(o.activeTimestamp) > Date.parse(item.outputs[best].activeTimestamp) ? k : best,
          0
        );
        choices += item.outputs.length;
        assert.equal(scene.messages[i].outputs.length, item.outputs.length);
        item.outputs.forEach((output, index) => checkTimes(output, scene.messages[i].outputs[index]));
        assert.equal(row.swipe_id, active);
        assert.equal(row.mes, Byaf.toST(item.outputs[active].text));
        assert.deepEqual(
          row.swipes,
          item.outputs.map((o) => Byaf.toST(o.text))
        );
        assert.deepEqual(
          row.swipe_info.map((x) => x.send_date),
          item.outputs.map((o) => Date.parse(o.createdAt))
        );
        assert.equal(row.name, doc.card.data.name);
      }
    }
    const hosted = await native(page, 'chats/get', { avatar_url: stem + '.png', file_name: title });
    assert.deepEqual(hosted.body, [header, ...rows]);
    ordered.push({ title, m, rows });
  }
  assert.equal(raw(files.get(avatar(stem))).chat, ordered[0].title);
  assert.equal(new Set(ordered.map((o) => o.title)).size, ordered.length);
  const opened = await refresh(page, stem + '.png', true);
  assert(opened.visible && opened.stem === ordered[0].title);
  for (const [index, { title, m, rows }] of ordered.entries()) {
    const seen = await page.evaluate(
      async ({ title, index }) => {
        const a = await import('/script.js');
        if (index) await a.openCharacterChat(title);
        return {
          visible: !!document.querySelector('#chat .mes .mes_text')?.textContent.trim(),
          meta: a.chat_metadata,
          turns: a.chat.map((r) => ({ mes: r.mes, id: r.swipe_id, swipes: r.swipes })),
          applied: document.querySelector('#bg1').style.backgroundImage,
        };
      },
      { title, index }
    );
    assert(seen.visible);
    assert.equal(seen.meta.scenario, m.scenario);
    assert.equal(seen.meta.integrity, m.integrity);
    if (m.custom_background) assert.equal(seen.applied, m.custom_background);
    assert.equal(seen.turns.length, rows.length);
    for (const [i, row] of rows.entries()) {
      if (i === 0) continue; // Native greeting macros may have been expanded.
      assert.equal(seen.turns[i].mes, row.mes);
      if (row.swipes) {
        assert.equal(seen.turns[i].id, row.swipe_id);
        assert.deepEqual(seen.turns[i].swipes, row.swipes);
      }
    }
  }
  // The user can change a selection in SillyTavern later. Its active index
  // must then take precedence over the archive's older selection dates.
  const trial = ordered.find(({ rows }) => rows.some((r) => r.swipes?.length > 1));
  if (trial) {
    const req = { avatar_url: stem + '.png', file_name: trial.title };
    const chat = (await native(page, 'chats/get', req)).body;
    const index = chat.findIndex((r) => r.swipes?.length > 1);
    const row = chat[index];
    row.swipe_id = (row.swipe_id + 1) % row.swipes.length;
    row.mes = row.swipes[row.swipe_id];
    assert.equal((await native(page, 'chats/save', { ...req, chat })).status, 200);
    const latest = (await reopen()).scenarios.find((s) => s.title === trial.title);
    const choices = latest.messages[index - 2].outputs;
    const times = choices.map((o) => Date.parse(o.activeTimestamp));
    assert.equal(times.indexOf(Math.max(...times)), row.swipe_id);
    console.log('PASS native swipe selection after the initial save', stem);
  }
  console.log('PASS native BYAF', stem, {
    chats: chats.length,
    turns,
    choices,
    portraits: gallery.length,
    backgrounds: art.length,
  });
}

async function runningCreate() {
  globalThis.UI ??= {}; // Reuse the standalone World Info converter without rendering its editor.
  await import('../js/lore.js');
  await import('../js/tavern-stories.js');
  await import('../js/tavern-create.js');
  const docs = await inputs();
  await liveSession(async (page, version, browser, root) => {
    const dir = profile(root);
    const created = [];
    assert.deepEqual((await native(page, 'characters/all')).body, []);
    const options = { raster: (bytes) => raster(page, bytes), neutral: blank, userName: 'Ari' };
    for (const doc of docs) {
      const source = await profileSource(dir);
      const review = await TavernSave.create(source, doc, options);
      if (doc.card.data.name === 'Seraphina') {
        // Same native route, before publication. A book inside the PNG
        // alone does not satisfy a pre-existing World Info link.
        const missing = await native(page, 'worldinfo/get', { name: 'Eldoria' });
        assert.equal(missing.status, 200);
        assert.deepEqual(missing.body.entries, {});
      }
      assert.equal(review.paths.at(-1), review.path);
      const files = await commit(dir, review, { create: true });
      const stem = path.basename(review.path, '.png');
      const file = stem + '.png';
      const png = files.get(review.path);
      const card = raw(png);
      if (stem === 'Seraphina') {
        const book = doc.card.data.character_book;
        const converted = await page.evaluate(async (book) => {
          const wi = await import('/scripts/world-info.js');
          return wi.convertCharacterBook(book);
        }, book);
        const world = (await native(page, 'worldinfo/get', { name: book.name })).body;
        assert.equal(Object.keys(world.entries).length, book.entries.length, 'Eldoria world entries missing');
        assert.deepEqual(world.entries, converted.entries);
        assert.deepEqual(world.originalData, converted.originalData);
        assert.deepEqual(JSON.parse(files.get('worlds/Eldoria.json')), world);
        assert(review.paths.includes('worlds/Eldoria.json'));
        const duplicate = await TavernSave.create(await profileSource(dir), doc, options);
        assert.deepEqual(duplicate.paths, ['characters/Seraphina (2).png']);
        assert(duplicate.warnings.some((note) => /existing world/i.test(note)));
        console.log(
          'PASS linked World Info matches the native converter and a duplicate review reserves only its own PNG'
        );
      }
      if (stem === 'Lyra Vale') {
        assert(doc.card.data.character_book.entries.length);
        assert(!card.data.extensions.world && !allPaths(files, 'worlds/').length);
        assert(review.warnings.some((note) => /import card lore/i.test(note)));
      }
      const expected = structuredClone(doc.card.data);
      if (Byaf.is(doc)) delete expected.assets;
      if (stem === 'Vista') {
        for (const a of expected.assets) a.uri = '__asset:' + CardIO.pathOf(a);
        const embedded = CardCodec.readPng(png).files;
        compare(doc.files, embedded);
        const { gallery, art, sprites } = await galleryItems(page, doc, stem, files);
        assert(art.includes('user/images/Vista/Outlook.jpg'));
        assert.deepEqual(sprites.map((s) => s.label).sort(), ['joy', 'side', 'sleep']);
        const assets = expected.assets.filter((a) => a.name !== 'main');
        for (const list of [art, gallery]) {
          const hashes = assets
            .filter((a) => ['background', 'other'].includes(a.type) === (list === art))
            .map((a) => sha(doc.files.get(CardIO.pathOf(a))))
            .sort();
          assert.deepEqual(list.map((p) => sha(files.get(p))).sort(), hashes);
        }
        const reopened = await TavernSave.open(await profileSource(dir), review.path);
        assert.equal(Byaf.workspace(reopened).character.images.length, 4);
        console.log('PASS imported CHARX, native gallery, sprites, attachment hashes and reopen');
      }
      delete expected.modification_date;
      assert.partialDeepStrictEqual(card.data, expected);
      assert(!JSON.stringify(card).includes('quill-byaf/'));
      const portrait = doc.portrait ?? blank;
      const wanted = CardIO.extension(portrait) === 'png' ? portrait : await raster(page, portrait);
      assert.equal(sha(CardIO.clean(png)), sha(CardIO.clean(wanted)));
      const list = (await native(page, 'characters/all')).body;
      assert.equal(list.length, created.length + 1);
      assert(list.some((c) => c.avatar === file));
      for (let count = 0; count < 2; count++) {
        const hosted = (await native(page, 'characters/get', { avatar_url: file })).body;
        assert.deepEqual(JSON.parse(hosted.json_data), card);
        assert.partialDeepStrictEqual(hosted.data, expected);
      }
      const refreshed = await refresh(page, file);
      assert.partialDeepStrictEqual(refreshed.data, expected);
      checkCache(dir, review.path);
      assert.equal((await image(page, '/characters/' + encodeURIComponent(file))).sha, sha(png));
      created.push({ doc, stem, files });
    }
    await page.evaluate(async () => (await import('/scripts/world-info.js')).updateWorldInfoList());
    for (const { doc, stem, files } of created) {
      if (Byaf.is(doc)) await checkStories(page, dir, doc, stem, files);
      else {
        const opened = await refresh(page, stem + '.png', true);
        assert(opened.visible);
        if (stem === 'Sol') await checkRisu(page, files, doc.card.data.extensions.risuai);
        const lore = await page.evaluate(async () => {
          const wi = await import('/scripts/world-info.js');
          return (await wi.getSortedEntries()).map(({ world, content }) => ({ world, content }));
        });
        if (stem === 'Seraphina') {
          assert.deepEqual(
            lore.map((e) => e.content).sort(),
            doc.card.data.character_book.entries.map((e) => e.content).sort()
          );
          assert(lore.every((e) => e.world === 'Eldoria'));
        } else assert.deepEqual(lore, []);
        assert.equal(
          opened.chat[0],
          doc.card.data.first_mes.replaceAll('{{user}}', 'Ari').replaceAll('{{char}}', doc.card.data.name)
        );
      }
    }
    console.log(
      'PASS seven direct creations and live frontend reads',
      version,
      browser,
      'diskCache',
      diskCache
    );
  });
}
if (import.meta.main && !baselineOnly && !process.argv.includes('--edit-only')) await runningCreate();
