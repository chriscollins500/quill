// Real SillyTavern profiles in disposable directories. See docs/testing.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { st, withSession } from './session.mjs';
import '../js/codec.js';
import '../js/card.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/package.js';

const baseline = process.argv.includes('--baseline');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const password = randomBytes(32).toString('base64url');
const groupPaths = ['The observatory', 'The bridge'];
const attachment = 'user/files/Survey File.txt';
const note = 'The compass has two needles.\n';
const world = 'The Atlas';
const targets = ['Noor Shepard', 'Edwin Evy', 'Lyra Vale', 'Seraphina'];
const sharedSky = 'user/images/Shared sky.png';
const selected = targets.slice(0, 2);
const avatar = (name) => 'characters/' + name + '.png';
const allPaths = (files, prefix) => [...files.keys()].filter((p) => p.startsWith(prefix));
const json = (bytes) => JSON.parse(bytes.toString('utf8'));
const jsonl = (bytes) =>
  bytes
    .toString('utf8')
    .trimEnd()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s));
const testDir = fs.realpathSync(import.meta.dirname);
const profile = (root) => {
  assert.equal(path.dirname(root), testDir);
  assert.match(path.basename(root), /^\.capture-[\w-]+$/);
  return path.join(root, 'default-user');
};

// Independent reference for every relative name, directory and byte. Inspect
// a restored profile before the host can regenerate caches or update a chat.
function snapshot(dir) {
  const files = new Map(),
    dirs = [];
  const descend = (prefix) => {
    const folder = path.resolve(dir, prefix);
    assert.equal(fs.realpathSync(folder), folder);
    for (const name of fs.readdirSync(folder).sort()) {
      const key = prefix + name;
      const file = path.join(dir, key),
        stat = fs.lstatSync(file);
      assert(!stat.isSymbolicLink() && file.startsWith(dir + path.sep) && fs.realpathSync(file) === file);
      if (stat.isDirectory()) {
        dirs.push(key);
        descend(key + '/');
      } else {
        assert(stat.isFile() && stat.nlink === 1);
        files.set(key, fs.readFileSync(file));
      }
    }
  };
  descend('');
  return { files, dirs: dirs.sort() };
}

function compare(reference, actual) {
  for (const [key, b] of reference) {
    assert(actual.has(key), 'Missing ' + key);
    assert.equal(sha(actual.get(key)), sha(b), 'Changed ' + key);
  }
  assert.equal(actual.size, reference.size, 'Unexpected file');
}

function fixture(name, digest) {
  const b = fs.readFileSync(name);
  assert.equal(sha(b), digest, 'Fixture drift: ' + name);
  return b;
}
const sources = await CardCodec.readZip(
  fixture(
    'tests/external/byaf/st-import-pr-4701.zip',
    '5782337a2cad2eee99890dac6f782de686f65c33f163d0faddb51d4a5c74377a'
  )
);
assert.equal(sources.size, 2);
const inputs = [];
for (const [filename, content] of sources) {
  const doc = await CardIO.open(content, filename);
  inputs.push(await CardIO.export(doc, 'stbyaf'));
}
inputs.push(
  fixture(
    'examples/Lyra Vale - SillyTavern.byaf',
    '021f6d229d8cd0d0cdcd3d3c540c078dd397c40875230077acccca315d408a75'
  )
);
inputs.push(
  fixture(
    path.join(st, 'default/content/default_Seraphina.png'),
    '8a71e8270f54fafbccf905b1bdf053a6a55f57bea89c01fcd8c0e87ee76a2d52'
  )
);

async function seed(page, dir) {
  for (const b of inputs) {
    const name = await page.evaluate(
      async ({ base64, type }) => {
        const a = await import('/script.js');
        const form = new FormData();
        form.append('avatar', new File([Uint8Array.fromBase64(base64)], 'sample.' + type));
        form.append('file_type', type);
        form.append('user_name', a.name1);
        const r = await fetch('/api/characters/import', {
          method: 'POST',
          body: form,
          headers: a.getRequestHeaders({ omitContentType: true }),
        });
        if (!r.ok) throw Error('ST import returned ' + r.status);
        return (await r.json()).file_name;
      },
      { base64: Buffer.from(b).toString('base64'), type: CardIO.extension(b) === 'png' ? 'png' : 'byaf' }
    );
    assert(targets.includes(name));
  }
  fs.writeFileSync(path.join(dir, attachment), note, { flag: 'wx' });
  fs.writeFileSync(path.join(dir, sharedSky), fs.readFileSync('assets/blank.png'), { flag: 'wx' });
  const eldoria = fixture(
    path.join(st, 'default/content/Eldoria.json'),
    'ff973568a3e97b016ee74155aee38346f4c28cbb165d542312038a48ea9af5bd'
  );
  fs.writeFileSync(path.join(dir, 'worlds/Eldoria.json'), eldoria, { flag: 'wx' });
  fs.mkdirSync(path.join(dir, 'chats', 'Seraphina'), { recursive: true });
  const seraphina = (await CardIO.open(fs.readFileSync(path.join(dir, avatar('Seraphina'))), 'Seraphina.png'))
    .raw;
  assert.equal(path.basename(seraphina.chat), seraphina.chat);
  fs.mkdirSync(path.join(dir, 'assets', 'offline', 'empty'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'offline', 'private.bin'), randomBytes(4 * 1024 * 1024 + 17), {
    flag: 'wx',
  });
  fs.writeFileSync(path.join(dir, 'assets', 'offline', 'empty.dat'), Buffer.alloc(0), { flag: 'wx' });
  const group = await page.evaluate(
    async ({ members, chats, attachment, world, note, main, sharedSky }) => {
      const a = await import('/script.js');
      const post = async (route, body) => {
        const r = await fetch('/api/' + route, {
          method: 'POST',
          headers: a.getRequestHeaders(),
          body: JSON.stringify(body),
        });
        if (!r.ok) throw Error(route + ' returned ' + r.status);
        return r.json();
      };
      for (const [i, file_name] of [main, 'Branch #2'].entries()) {
        const chat_metadata = {
          integrity: crypto.randomUUID(),
          scenario: i ? 'Archive branch' : 'Archive main',
          custom_background: 'url("' + encodeURI(sharedSky) + '")',
          ...(i ? { main_chat: main } : {}),
        };
        const chat = [
          { user_name: 'unused', character_name: 'unused', chat_metadata },
          { name: a.name1, is_user: true, mes: 'Where is the map?', send_date: 1700000003000, extra: {} },
          {
            name: 'Seraphina',
            is_user: false,
            mes: 'First drawer.',
            swipes: ['First drawer.', 'Second drawer.'],
            swipe_id: 0,
            send_date: 1700000004000,
            extra: {},
          },
        ];
        await post('chats/save', { avatar_url: 'Seraphina.png', file_name, chat });
      }
      await post('worldinfo/edit', {
        name: world,
        data: { entries: { 0: { uid: 0, key: ['Aurel'], content: 'The city turns.' } } },
      });
      const group = await post('groups/create', {
        name: 'Survey team',
        members,
        chats,
        chat_id: chats[0],
        disabled_members: [members[1]],
        fav: true,
      });
      for (const [i, id] of chats.entries()) {
        const metadata = {
          scenario: id,
          world_info: world,
          integrity: crypto.randomUUID(),
          attachments: [
            { name: 'Survey File.txt', url: attachment, size: note.length, created: 1700000000000 },
          ],
          fixture: { blank: '', off: false, zero: 0, unknown: null },
        };
        const turns = [
          { user_name: 'unused', character_name: 'unused', chat_metadata: metadata },
          {
            name: a.name1,
            is_user: true,
            is_system: false,
            mes: 'Where is the map?',
            send_date: 1700000001000,
            extra: {},
          },
          {
            name: i ? 'Edwin' : 'Noor',
            is_user: false,
            is_system: false,
            original_avatar: members[i],
            mes: 'Under ' + id,
            send_date: 1700000002000,
            extra: {},
            swipes: ['In the library', 'Under ' + id],
            swipe_id: 1,
          },
        ];
        await post('chats/group/save', { id, chat: turns });
      }
      return group;
    },
    {
      members: selected.map((name) => name + '.png'),
      chats: groupPaths,
      attachment,
      world,
      note,
      main: seraphina.chat,
      sharedSky,
    }
  );
  const file = await page.evaluate(async (avatar_url) => {
    const a = await import('/script.js');
    const r = await fetch('/api/characters/export', {
      method: 'POST',
      headers: a.getRequestHeaders(),
      body: JSON.stringify({ avatar_url, format: 'png' }),
    });
    if (!r.ok) throw Error('ST export returned ' + r.status);
    return new Uint8Array(await r.arrayBuffer()).toBase64();
  }, selected[0] + '.png');
  const png = await CardIO.open(Buffer.from(file, 'base64'), 'export.png');
  assert.equal(png.card.data.name, 'Noor');
  assert(png.portrait && !Byaf.is(png) && png.files.size === 0);
  return group;
}

function selectedFiles(files, group) {
  // Do not use the editor's dependency finder as the test oracle.
  const keys = [
    ...selected.map(avatar),
    ...['Noor', 'Edwin'].flatMap((n) => allPaths(files, 'characters/' + n + '/')),
    ...selected.flatMap((n) => allPaths(files, 'chats/' + n + '/')),
    ...selected.flatMap((n) => allPaths(files, 'user/images/' + n + '/')),
    'groups/' + group.id + '.json',
    ...groupPaths.map((k) => 'group chats/' + k + '.jsonl'),
    'worlds/' + world + '.json',
    attachment,
  ];
  for (const key of keys) assert(files.has(key), key);
  assert.equal(keys.length, 2 + 5 + 6 + 4 + 1 + 2 + 2);
  return new Map(keys.map((k) => [k, files.get(k)]));
}

// Exercise the official chat picker, mounted image routes and grouped chats.
// Match the actual record, not just a filename or a chat count.
async function view(page, files, group, names) {
  const cards = [];
  for (const name of names) {
    const card = (await CardIO.open(files.get(avatar(name)), avatar(name))).raw;
    const prefix = 'chats/' + name + '/';
    const chats = allPaths(files, prefix).map((p) => ({
      stem: p.slice(prefix.length, -6),
      turns: jsonl(files.get(p)),
    }));
    const i = chats.findIndex((c) => c.stem === card.chat);
    assert(i >= 0);
    chats.unshift(...chats.splice(i, 1));
    const icons = allPaths(files, 'characters/' + card.data.name + '/');
    cards.push({ name, icons, chats });
  }
  const actual = await page.evaluate(
    async ({ sources, group, attachment, world }) => {
      const a = await import('/script.js');
      const g = await import('/scripts/group-chats.js');
      await a.getCharacters();
      const image = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        if (!img.naturalWidth || !img.naturalHeight) throw Error('Image failed ' + src);
        return [img.naturalWidth, img.naturalHeight];
      };
      const cards = [];
      for (const source of sources) {
        const name = source.name + '.png';
        const index = a.characters.findIndex((c) => c.avatar === name);
        if (index < 0) throw Error('Character missing: ' + name);
        await a.selectCharacterById(String(index));
        const photos = await Promise.all(
          ['characters/' + name, ...source.icons].map((path) => image(encodeURI(path)))
        );
        const chats = [];
        for (const [i, stem] of source.stems.entries()) {
          if (i) await a.openCharacterChat(stem);
          const m = a.chat_metadata;
          const visible = !![...document.querySelectorAll('#chat .mes .mes_text')].at(-1)?.textContent.trim();
          const images = await Promise.all((m.chat_backgrounds ?? []).map(image));
          chats.push({
            stem: a.characters[index].chat,
            visible,
            scenario: m.scenario,
            model: m.byaf_model_settings,
            images,
            applied: m.custom_background ? document.querySelector('#bg1')?.style.backgroundImage : '',
            turns: a.chat.map((row) => ({
              mes: row.mes,
              is_user: row.is_user,
              swipes: row.swipes,
              swipe_id: row.swipe_id,
            })),
          });
        }
        cards.push({ name: source.name, photos, chats });
      }
      await g.getGroups();
      const groupViews = [];
      if (!(await g.openGroupById(group.id))) throw Error('Restored group did not open');
      const stored = g.groups.find((item) => item.id === group.id);
      if (
        !stored ||
        !stored.fav ||
        stored.chat_id !== group.chat_id ||
        JSON.stringify(stored.members) !== JSON.stringify(group.members) ||
        JSON.stringify(stored.disabled_members) !== JSON.stringify(group.disabled_members)
      )
        throw Error('Group members, favorite, active chat or disabled members changed.');
      for (const [i, id] of group.chats.entries()) {
        if (i) await g.openGroupChat(group.id, id);
        groupViews.push({
          scenario: a.chat_metadata.scenario,
          attachment: a.chat_metadata.attachments[0].url,
          world: a.chat_metadata.world_info,
          fixture: a.chat_metadata.fixture,
          turns: a.chat.map((m) => m.mes),
          swipes: a.chat[1].swipes,
          active: a.chat[1].swipe_id,
          visible: !!document.querySelector('#chat .mes .mes_text')?.textContent.trim(),
        });
      }
      const text = await (await fetch(encodeURI(attachment))).text();
      const lore = await (
        await fetch('/api/worldinfo/get', {
          method: 'POST',
          headers: a.getRequestHeaders(),
          body: JSON.stringify({ name: world }),
        })
      ).json();
      return { cards, groupViews, text, lore };
    },
    {
      sources: cards.map(({ name, icons, chats }) => ({ name, icons, stems: chats.map((c) => c.stem) })),
      group,
      attachment,
      world,
    }
  );
  for (const [i, { name, icons, chats }] of cards.entries()) {
    const seen = actual.cards[i];
    assert.equal(seen.name, name);
    assert.equal(seen.photos.length, icons.length + 1);
    for (const [
      n,
      {
        stem,
        turns: [header, ...rows],
      },
    ] of chats.entries()) {
      const metadata = header.chat_metadata;
      const chat = seen.chats[n];
      assert.equal(chat.stem, stem);
      assert(chat.visible);
      assert.equal(chat.scenario, metadata.scenario);
      assert.deepEqual(chat.model, metadata.byaf_model_settings);
      assert.equal(chat.images.length, metadata.chat_backgrounds?.length ?? 0);
      assert.equal(chat.applied, metadata.custom_background);
      assert.equal(chat.turns.length, rows.length);
      // SillyTavern expands macros in the initial greeting when opening it.
      for (const [i, raw] of rows.entries()) {
        if (!i && !raw.is_user) continue;
        const row = chat.turns[i];
        assert.equal(row.mes, raw.mes);
        assert.equal(row.is_user, raw.is_user);
        if (raw.swipes) {
          assert.deepEqual(row.swipes, raw.swipes);
          assert.equal(row.swipe_id, raw.swipe_id);
        }
      }
    }
  }
  assert.equal(actual.text, note);
  assert.deepEqual(actual.lore, json(files.get('worlds/' + world + '.json')));
  for (const [i, key] of groupPaths.entries()) {
    const [header, ...rows] = jsonl(files.get('group chats/' + key + '.jsonl'));
    const v = actual.groupViews[i];
    assert(v.visible);
    assert.equal(v.scenario, key);
    assert.equal(v.world, world);
    assert.equal(v.attachment, attachment);
    assert.deepEqual(v.fixture, header.chat_metadata.fixture);
    assert.deepEqual(
      v.turns,
      rows.map((m) => m.mes)
    );
    assert.deepEqual(v.swipes, rows[1].swipes);
    assert.equal(v.active, 1);
  }
  return actual;
}
async function backups(dir, reference, closure) {
  await import('../js/tavern-index.js');
  await import('../js/tavern-vault.js');
  const { profileSource } = await import('../lib/tavern-files.mjs');
  const source = await profileSource(dir);
  const scan = await TavernIndex.scan(source);
  assert.deepEqual(scan.characters.map((c) => c.path).sort(), targets.map(avatar).sort());
  await checkDirect(dir, reference.files, targets);
  const chosen = await TavernIndex.collect(source, [avatar(selected[0])]);
  assert.deepEqual(chosen.missing, []);
  assert.deepEqual(chosen.paths.slice().sort(), [...closure.keys()].sort());
  const solo = await TavernIndex.collect(source, [avatar('Seraphina')]);
  assert.deepEqual(solo.missing, []);
  assert.deepEqual(
    solo.paths.slice().sort(),
    [
      avatar('Seraphina'),
      ...allPaths(reference.files, 'chats/Seraphina/'),
      'worlds/Eldoria.json',
      sharedSky,
    ].sort()
  );
  const copies = [];
  for (const mode of ['profile', 'characters']) {
    const paths = mode === 'profile' ? null : [avatar(selected[0])];
    const files = paths ? closure : reference.files;
    const blob = await TavernVault.backup(source, { paths, password });
    const receipt = await TavernVault.inspect(blob, { password });
    assert.equal(receipt.mode, mode);
    assert.deepEqual(receipt.paths.slice().sort(), [...files.keys()].sort());
    const bytes = Buffer.from(await blob.arrayBuffer());
    assert(!bytes.includes(reference.files.get('assets/offline/private.bin').subarray(0, 64)));
    assert(!bytes.includes(Buffer.from(note)));
    assert(!bytes.includes(Buffer.from(avatar(selected[0]))));
    console.log(mode, files.size, 'files', blob.size, 'bytes SHA-256', sha(bytes));
    copies.push({ mode, blob, files });
  }
  compare(reference.files, snapshot(dir).files);
  return copies;
}

async function checkDirect(dir, files, names) {
  await import('../js/tavern-draft.js');
  const { profileSource } = await import('../lib/tavern-files.mjs');
  const source = await profileSource(dir);
  for (const name of names) {
    const doc = await TavernDraft.open(source, avatar(name));
    const original = await CardIO.open(files.get(avatar(name)), avatar(name));
    assert.partialDeepStrictEqual(doc.card.data, original.card.data, name + ' card defaults changed');
    assert.equal(sha(doc.portrait), sha(original.portrait));
    const ws = Byaf.workspace(doc);
    const prefix = 'chats/' + name + '/';
    const headers = allPaths(files, prefix).map((p) => jsonl(files.get(p)));
    assert.equal(ws.scenarios.length, headers.length, name + ' direct scenarios');
    assert.equal(ws.scenarios[0].title, original.raw.chat, name + ' initial chat');
    for (const s of ws.scenarios) {
      const [header, ...rows] = jsonl(files.get(prefix + s.title + '.jsonl'));
      const m = header.chat_metadata;
      assert.equal(s.narrative, m.scenario);
      if (m.byaf_model_settings) {
        const opts = m.byaf_model_settings;
        assert.equal(s.formattingInstructions, m.system_prompt);
        assert.equal(s.canDeleteExampleMessages, m.mes_examples_optional);
        assert.deepEqual(
          [
            s.model,
            s.temperature,
            s.topK,
            s.topP,
            s.minP,
            s.minPEnabled,
            s.repeatPenalty,
            s.repeatLastN,
            s.promptTemplate,
            s.grammar,
          ],
          [
            opts.model,
            opts.temperature,
            opts.top_k,
            opts.top_p,
            opts.min_p,
            opts.min_p_enabled,
            opts.repeat_penalty,
            opts.repeat_penalty_tokens,
            opts.by_prompt_template,
            opts.grammar,
          ]
        );
      }
      if (rows[0].is_user) assert.deepEqual(s.firstMessages, []);
      else assert.equal(s.firstMessages[0]?.text, rows.shift().mes);
      assert.equal(rows.length, s.messages.length, s.title);
      for (const [i, row] of rows.entries()) {
        const saved = s.messages[i];
        assert.equal(saved.type, row.is_user ? 'human' : 'ai');
        const reply = row.is_user
          ? saved
          : saved.outputs.reduce((a, b) =>
              Date.parse(a.activeTimestamp) >= Date.parse(b.activeTimestamp) ? a : b
            );
        assert.equal(reply.text, row.mes);
        assert.equal(Date.parse(reply.createdAt), row.send_date);
        if (row.swipes)
          assert.deepEqual(
            saved.outputs.map((o) => o.text),
            row.swipes
          );
      }
    }
    const icons = allPaths(files, 'characters/' + original.card.data.name + '/');
    assert.equal(ws.character.images.length, 1 + icons.length);
    assert.deepEqual(
      ws.character.images
        .slice(1)
        .map((img) => sha(ws.files.get(Byaf.imagePath(ws, img))))
        .sort(),
      icons.map((key) => sha(files.get(key))).sort()
    );
    assert.equal(
      ws.scenarios.reduce((n, s) => n + s.messages.length, 0),
      headers.reduce((n, rows) => n + rows.length - (rows[1].is_user ? 1 : 2), 0)
    );
    assert.deepEqual(
      ws.scenarios
        .filter((s) => s.backgroundImage)
        .map((s) => sha(ws.files.get(s.backgroundImage)))
        .sort(),
      headers
        .flatMap(([h]) =>
          (h.chat_metadata.chat_backgrounds ?? [sharedSky]).map((k) => {
            const b = files.get(k.replace(/^\//, ''));
            assert(b, 'No background ' + k);
            return sha(b);
          })
        )
        .sort()
    );
    for (const ext of ['charx', 'byaf']) {
      const roundtrip = await CardIO.open(await CardIO.export(doc, ext), 'draft.' + ext);
      assert.deepEqual(
        Byaf.workspace(roundtrip).scenarios,
        ws.scenarios,
        name + ' changed ' + ext + ' scenes'
      );
    }
  }
}

function negativeControls(files) {
  const pairs = [
    ['characters/Noor/', null],
    ['user/images/Edwin Evy/', (b) => b.subarray(1)],
    ['group chats/', (b) => Buffer.from(b.toString().replace('In the library', 'Lost'))],
    ['chats/Noor Shepard/', (b) => Buffer.from(b.toString().replace('"scenario":', '"missing":'))],
  ];
  for (const [prefix, mutation] of pairs) {
    const bad = new Map(files);
    const key = allPaths(files, prefix)[0];
    if (mutation) bad.set(key, mutation(bad.get(key)));
    else bad.delete(key);
    assert.throws(() => compare(files, bad), /Changed |Missing /);
  }
}

// The save-back check uses the same native inputs and an independent file
// oracle without running this module's backup and restore checks on import.
export {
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
};

if (import.meta.main) {
  const initial = await withSession(async (page, version, browser, root) => {
    const dir = profile(root);
    const group = await seed(page, dir);
    // The live client can queue settings writes after APP_READY. Freeze it
    // before taking the backup and use a separate cold start for the control.
    await page.close();
    const reference = snapshot(dir);
    const closure = selectedFiles(reference.files, group);
    negativeControls(closure);
    console.log(
      'Native seed',
      version,
      browser,
      reference.files.size,
      'files',
      reference.dirs.length,
      'folders',
      closure.size,
      'files in group-linked subset'
    );
    const copies = baseline ? [] : await backups(dir, reference, closure);
    return { group, reference, copies };
  });
  const original = await withSession((page) => view(page, initial.reference.files, initial.group, targets), {
    prepare: (root) => {
      const dir = profile(root);
      fs.mkdirSync(dir);
      for (const relative of initial.reference.dirs) fs.mkdirSync(path.join(dir, relative));
      for (const [relative, data] of initial.reference.files)
        fs.writeFileSync(path.join(dir, relative), data, { flag: 'wx' });
      compare(initial.reference.files, snapshot(dir).files);
    },
  });
  console.log(
    'PASS native source views, 4 cards, 10 chats, 2 group chats, linked files. Native PNG omitted external files as expected.'
  );

  for (const { mode, blob, files } of initial.copies) {
    const names = mode === 'profile' ? targets : selected;
    const { restoreProfile } = await import('../lib/tavern-files.mjs');
    await withSession(
      async (page, version, browser, root) => {
        const observed = await view(page, files, initial.group, names);
        const expected = structuredClone(original);
        expected.cards = expected.cards.filter((c) => names.includes(c.name));
        assert.deepEqual(observed, expected, mode + ' frontend changed');
        console.log(
          'PASS',
          mode,
          'exact bytes + live characters, chat histories, swipes, settings, scenarios, avatars, attachments, world, groups and backgrounds'
        );
      },
      {
        prepare: async (root) => {
          const dir = profile(root);
          // Both failures must occur before creating even an empty target.
          await assert.rejects(
            restoreProfile(blob, dir, { password: password + 'x' }),
            /authentication|passphrase/i
          );
          assert(!fs.existsSync(dir));
          const damaged = new Uint8Array(await blob.arrayBuffer());
          damaged[damaged.length - 1] ^= 1;
          await assert.rejects(
            restoreProfile(new Blob([damaged]), dir, { password }),
            /authentication|damaged/i
          );
          assert(!fs.existsSync(dir));
          await restoreProfile(blob, dir, { password });
          const actual = snapshot(dir);
          compare(files, actual.files);
          if (mode === 'profile') assert.deepEqual(actual.dirs, initial.reference.dirs);
          await assert.rejects(restoreProfile(blob, dir, { password }), /empty destination|not be replaced/i);
          await checkDirect(dir, files, names);
          compare(files, snapshot(dir).files);
        },
      }
    );
  }
}
