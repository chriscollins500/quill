// Live SillyTavern observations only. No user profile or model connection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { st, withSession } from './session.mjs';

const { read } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')));
await import(pathToFileURL(path.join(st, 'src/fetch-patch.js')));
const { Jimp } = await import(pathToFileURL(path.join(st, 'src/jimp.js')));
export const hash = (b) => createHash('sha256').update(b).digest('hex');
async function pixels(b) {
  const {
    bitmap: { width, height, data },
  } = await Jimp.fromBuffer(Buffer.from(b));
  return [width, height, hash(data)];
}
const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
function checked(dir, name) {
  const file = path.join(dir, name);
  assert(
    file.startsWith(dir + path.sep) && fs.realpathSync(file) === file && !fs.lstatSync(file).isSymbolicLink()
  );
  return fs.readFileSync(file);
}

async function upload(page, bytes) {
  return page.evaluate(async (raw) => {
    const a = await import('/script.js');
    const form = new FormData();
    form.append('avatar', new File([Uint8Array.fromBase64(raw)], 'fixture.byaf'));
    form.append('file_type', 'byaf');
    form.append('user_name', a.name1);
    const r = await fetch('/api/characters/import', {
      method: 'POST',
      body: form,
      headers: a.getRequestHeaders({ omitContentType: true }),
    });
    if (!r.ok) throw Error('BYAF import returned ' + r.status);
    return r.json();
  }, Buffer.from(bytes).toString('base64'));
}

// Run the actual native share endpoint. Only the isolated browser knows the
// temporary capture token. Inspect each response with Quill's normal loader.
async function exportCards(page, name, card, portrait) {
  const expected = structuredClone(card);
  delete expected.chat;
  expected.fav = false;
  expected.data.extensions.fav = false;
  const result = {};
  for (const format of ['png', 'json']) {
    const encoded = await page.evaluate(
      async (body) => {
        const a = await import('/script.js');
        const r = await fetch('/api/characters/export', {
          method: 'POST',
          headers: a.getRequestHeaders(),
          body: JSON.stringify(body),
        });
        if (!r.ok) throw Error('ST ' + body.format + ' export returned ' + r.status);
        return new Uint8Array(await r.arrayBuffer()).toBase64();
      },
      { avatar_url: name + '.png', format }
    );
    const bytes = Buffer.from(encoded, 'base64');
    const doc = await CardIO.open(bytes, name + '.' + format);
    assert.deepEqual(doc.raw, expected, name + ' ' + format + ' changed the shared card record');
    assert.partialDeepStrictEqual(
      doc.card.data,
      expected.data,
      name + ' ' + format + ' lost fields on reopen'
    );
    assert(
      !Byaf.is(doc) && !doc.card.data.assets?.length && doc.files.size === 0,
      'Review native export coverage: ' + format + ' now includes attachments'
    );
    if (format === 'png') assert.deepEqual(await pixels(doc.portrait), portrait, name + ' exported portrait');
    else assert.equal(doc.portrait, null);
    result[format] = hash(bytes);
  }
  return result;
}

async function display(page, name, chats) {
  const observed = await page.evaluate(
    async ({ avatar, stems }) => {
      const a = await import('/script.js');
      await a.getCharacters();
      const index = a.characters.findIndex((c) => c.avatar === avatar);
      if (index < 0) throw Error('BYAF character unavailable in character picker');
      await a.selectCharacterById(String(index));
      const img = new Image();
      img.src = '/characters/' + encodeURIComponent(avatar);
      await img.decode();
      const views = [];
      for (const [i, stem] of stems.entries()) {
        if (i) await a.openCharacterChat(stem);
        const last = [...document.querySelectorAll('#chat .mes .mes_text')].at(-1);
        const {
          chat_backgrounds = [],
          custom_background = '',
          scenario = '',
          byaf_model_settings,
        } = a.chat_metadata;
        const images = [];
        for (const src of chat_backgrounds) {
          const bg = new Image();
          bg.src = src;
          await bg.decode();
          images.push([bg.naturalWidth, bg.naturalHeight]);
        }
        const applied = document.querySelector('#bg1')?.style.backgroundImage;
        const avatarImage = document.querySelector('#chat .mes[is_user="false"] .avatar img');
        if (avatarImage) await avatarImage.decode();
        views.push({
          stem: a.characters[index].chat,
          messages: a.chat.map((m) => m.mes),
          visible: !!last?.textContent?.trim(),
          scenario,
          byaf_model_settings,
          custom_background,
          images,
          applied,
          hasAvatar: !!avatarImage?.naturalWidth,
        });
      }
      return { dimensions: [img.naturalWidth, img.naturalHeight], views };
    },
    { avatar: name + '.png', stems: chats.map((c) => c.stem) }
  );
  for (const [i, view] of observed.views.entries()) {
    const { stem, metadata, rows } = chats[i];
    assert.equal(view.stem, stem);
    assert.equal(view.scenario, metadata.scenario);
    assert.deepEqual(view.byaf_model_settings, metadata.byaf_model_settings);
    assert.equal(view.custom_background, metadata.custom_background);
    assert.equal(view.images.length, metadata.chat_backgrounds.length);
    if (metadata.custom_background) assert.equal(view.applied, metadata.custom_background);
    assert(view.images.flat().every((n) => n > 0));
    assert.equal(view.messages.length, rows.length);
    assert.deepEqual(
      view.messages.slice(1),
      rows.slice(1).map((row) => row.mes)
    );
    if (rows.length < 30) assert(view.hasAvatar, stem + ' avatar absent in transcript');
    assert(view.visible, stem + ' has no visible text');
  }
  return observed.dimensions;
}

function history(s, rows, name) {
  const originals = [...s.messages];
  const users = originals.filter((row) => row.type === 'human'),
    replies = originals.filter((row) => row.type === 'ai');
  const order = users.length === replies.length ? users.flatMap((u, i) => [u, replies[i]]) : originals;
  const greeting = s.firstMessages?.[0]?.text;
  const opening = greeting ? 1 : 0;
  assert.equal(rows.length, order.length + opening);
  if (greeting) {
    assert.equal(rows[0].mes, greeting);
    assert.equal(rows[0].name, name);
    assert.equal(rows[0].is_user, false);
    if (!order.length) {
      assert(Number.isFinite(Date.parse(rows[0].send_date)));
      rows[0].send_date = '<generated>';
    } else assert.equal(rows[0].send_date, originals.find((m) => Object.hasOwn(m, 'createdAt')).createdAt);
  }
  order.forEach((message, i) => {
    const row = rows[i + opening];
    const user = message.type === 'human';
    const selected = user
      ? message
      : [...message.outputs].sort((a, b) => Date.parse(b.activeTimestamp) - Date.parse(a.activeTimestamp))[0];
    assert.equal(row.is_user, user);
    assert.equal(row.mes, selected.text);
    assert.equal(row.name, user ? 'Ari' : name);
    // ST 1.19.1 coerces ISO timestamps via Number(), writing null for these rows.
    assert.equal(row.send_date, Number.isFinite(+selected.createdAt) ? +selected.createdAt : null);
    if (!user) {
      assert.deepEqual(
        row.swipes,
        message.outputs.map((out) => out.text)
      );
      assert.equal(row.swipe_id, row.swipes.indexOf(selected.text));
    }
  });
}

async function observe(page, root, { id, bytes, files, manifest, character, scenarios, rejected }, share) {
  const characters = path.join(root, 'characters');
  assert(
    character.name &&
      character.name === path.basename(character.name) &&
      !['.', '..'].includes(character.name)
  );
  const alts = path.join(characters, character.name);
  const prior = names(alts);
  const info = await upload(page, bytes);
  if (rejected) {
    assert.deepEqual(info, { error: true }, id + ' changed upstream AI-only history behavior');
    return { rejected: true };
  }
  const name = info.file_name;
  assert(name && path.basename(name) === name, 'Native import failed for ' + id);
  const png = checked(characters, name + '.png');
  const card = JSON.parse(read(png));
  const main = path.posix.dirname(manifest.characters[0]);
  const gallery = character.images.map((i) => files.get(path.posix.join(main, i.path)));
  const portrait = await pixels(png);
  assert.deepEqual(portrait, await pixels(gallery[0]), id + ' changed main portrait pixels');
  const icons = Object.fromEntries(
    names(alts)
      .filter((n) => !prior.includes(n))
      .map((n) => [n, hash(checked(alts, n))])
  );
  assert.deepEqual(Object.values(icons).sort(), gallery.slice(1).map(hash).sort(), id + ' alternate icons');
  const chatDir = path.join(root, 'chats', name);
  const jsonls = names(chatDir).filter((n) => n.endsWith('.jsonl'));
  assert.equal(jsonls.length, scenarios.length, id + ' native chat count');
  const bgDir = path.join(root, 'user', 'images', name);
  const backgrounds = Object.fromEntries(names(bgDir).map((n) => [n, hash(checked(bgDir, n))]));
  const expectedBg = scenarios.flatMap((s) =>
    s.backgroundImage ? [hash(files.get(s.backgroundImage))] : []
  );
  assert.deepEqual(
    Object.values(backgrounds).sort(),
    Array.from(new Set(expectedBg)).sort(),
    id + ' background images'
  );
  const chats = scenarios.map((s, i) => {
    const prefix = (s.title || character.name) + ' - ';
    const index = jsonls.findIndex((n) => n.startsWith(prefix));
    assert(index >= 0, 'Missing chat ' + prefix);
    const [filename] = jsonls.splice(index, 1);
    const stem = filename.slice(0, -6);
    if (!i) assert.equal(card.chat, stem);
    const [header, ...rows] = checked(chatDir, filename)
      .toString()
      .trimEnd()
      .split('\n')
      .map((s) => JSON.parse(s));
    const metadata = header.chat_metadata;
    assert.equal(metadata.scenario, s.narrative);
    assert.equal(metadata.mes_examples_optional, s.canDeleteExampleMessages);
    if (s.backgroundImage) {
      const [src] = metadata.chat_backgrounds;
      assert.equal(hash(checked(root, src)), hash(files.get(s.backgroundImage)));
      assert.equal(metadata.custom_background, 'url("' + encodeURI(src) + '")');
    } else assert.deepEqual(metadata.chat_backgrounds, []);
    history(s, rows, character.name);
    return { stem, metadata, header, rows };
  });
  const exports = share ? await exportCards(page, name, card, portrait) : undefined;
  const dimensions = await display(page, name, chats);
  assert.deepEqual(dimensions, portrait.slice(0, 2));
  assert.equal(card.data.name, character.name);
  assert(Number.isFinite(Date.parse(card.create_date)));
  delete card.create_date;
  delete card.chat;
  return {
    name,
    card,
    portrait,
    icons,
    backgrounds,
    exports,
    chats: chats.map(({ header, rows }) => [header, ...rows]),
  };
}

export async function probe(cases, label, { share = false } = {}) {
  return withSession(async (page, version, chrome, root) => {
    const observations = new Map();
    for (const item of cases) {
      const observed = await observe(page, path.join(root, 'default-user'), item, share);
      observations.set(item.id, observed);
      if (observed.exports) console.log('ST export', item.id, JSON.stringify(observed.exports));
      console.log(
        label,
        item.id,
        hash(item.bytes),
        observed.rejected ? 'expected native rejection' : observed.chats.length + ' native chats'
      );
    }
    return { version, chrome, observations };
  });
}
