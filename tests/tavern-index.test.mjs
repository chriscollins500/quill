import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/tavern-index.js';

const { TavernIndex: index } = globalThis;
const b = (text) => new TextEncoder().encode(text);
const json = (value) => b(JSON.stringify(value));
const lines = (...rows) => b('\uFEFF' + rows.map((v) => JSON.stringify(v)).join('\r\n') + '\r\n');
const art = new Uint8Array(readFileSync('assets/blank.png'));
function png(name, world = '', chat = '') {
  const card = Cards.blank();
  card.data.name = name;
  card.data.extensions.world = world;
  const out = Cards.serialize(card);
  out.chat = chat;
  return CardCodec.writePng(art, null, out);
}

test('mirrored third-party cards repair paired dialogue, a string note and talkativeness without clobbering source values', async () => {
  for (const collision of [false, true]) {
    const standard = Cards.blank();
    standard.data.name = 'Maple';
    standard.data.extensions.world = 'Atlas';
    const legacy = Cards.serialize(standard, 2);
    const original = {
      mes_example: { user: 'Which way?', char: 'North.' },
      depth_prompt: '',
      talkativeness: 10,
    };
    legacy.data.mes_example = legacy.mes_example = original.mes_example;
    Object.assign(legacy.data.extensions, { depth_prompt: '', talkativeness: 10 });
    legacy.talkativeness = 10;
    const existing = collision ? { quill_import: { custom: false }, quill_import_2: { n: 0 } } : {};
    Object.assign(legacy.data.extensions, existing);
    const raw = structuredClone({ ...legacy, spec: 'chara_card_v3', spec_version: '3.0' });
    const bytes = CardCodec.writePng(art, legacy, raw);
    const before = new Uint8Array(bytes);
    const pair = CardCodec.readPng(bytes, { inspectFallback: true });
    assert.throws(() => Cards.normalize(pair.card));
    const normalized = CardIO.normalizeImport(pair.card, pair.legacy);
    assert.deepEqual(pair.card, raw);
    assert.deepEqual(pair.legacy, legacy);
    const source = profile({ [avatar]: bytes, [alt]: art, 'worlds/Atlas.json': json({}) });
    const catalog = await index.scan(source);
    assert.deepEqual(catalog.warnings, []);
    assert.equal(catalog.characters[0].name, 'Maple');
    assert.equal(catalog.characters[0].iconCount, 1);
    assert.deepEqual((await index.collect(source, [avatar])).paths, [...source.paths].sort());
    const loaded = await CardIO.open(bytes, avatar);
    assert.deepEqual(loaded.raw, raw);
    assert.deepEqual(loaded.card, normalized);
    assert(CardIO.isV2Wrapper(loaded.raw, loaded.card));
    assert.equal(CardIO.importChanges(loaded.raw).length, 3);
    const recovered = await CardIO.open(await CardIO.export(loaded, 'png'), avatar);
    for (const {
      card: { data: d },
    } of [loaded, recovered]) {
      assert.equal(d.mes_example, '<START>\n{{user}}: Which way?\n{{char}}: North.');
      assert.equal(d.extensions.depth_prompt.prompt, '');
      assert.equal(d.extensions.talkativeness, 1);
      assert.deepEqual(d.extensions[collision ? 'quill_import_3' : 'quill_import'], original);
      for (const [key, value] of Object.entries(existing)) assert.deepEqual(d.extensions[key], value);
    }
    assert.deepEqual(bytes, before);
  }
});
function profile(entries) {
  const files = new Map(Object.entries(entries)),
    reads = [];
  function get(p) {
    assert(files.has(p), 'Tried to read unlisted file ' + p);
    return files.get(p);
  }
  return {
    paths: [...files.keys()],
    reads,
    files,
    size: (p) => get(p).length,
    async read(p) {
      reads.push(p);
      return get(p);
    },
  };
}

const avatar = 'characters/Maple Artist.png';
const alt = 'characters/Maple/smile.png';
const direct = 'chats/Maple Artist/Sunset.jsonl';
const branch = 'chats/Maple Artist/Branch.jsonl';
const scenario = 'The clock strikes midnight.';
const bg = 'user/images/Shared/old park.png';
const attachment = 'user/files/Research A.txt';
const header = {
  character_name: 'unused',
  user_name: 'unused',
  chat_metadata: {
    scenario,
    custom_background: 'url("/user/images/Shared/old%20park.png")',
    chat_backgrounds: ['backgrounds/Fog Bank.jpg', bg],
    persona: 'Guide.png',
    world_info: 'Forest',
    attachments: [{ url: '/user/files/Research%20A.txt' }],
    unknown: [null, false, 0],
  },
};
const message = {
  mes: 'Follow me.',
  swipes: ['Follow me.', 'Stay here.'],
  swipe_id: 0,
  swipe_info: [{}, { extra: { image_swipes: ['/user/images/inactive.png'] } }],
  extra: { media: [{ url: 'user/images/movie.webm' }], files: [{ url: attachment }] },
  force_avatar: '/thumbnail?type=persona&file=Historian%20A.png&t=10',
};
function base() {
  return {
    [avatar]: png('Maple', 'Atlas', 'Sunset'),
    [alt]: art,
    [direct]: lines(header, message),
    [branch]: lines({ chat_metadata: { main_chat: 'Sunset' } }, { mes: 'Branch begins' }),
    'characters/Maple/Weather/angry.webp': b('x'),
    'characters/Maple Artist/alternate.jpg': b('x'),
    'worlds/Atlas.json': json({}),
    'worlds/Forest.json': json({}),
    [bg]: art,
    'backgrounds/Fog Bank.jpg': b('fog'),
    [attachment]: b('record'),
    'User Avatars/Guide.png': art,
    'User Avatars/Historian A.png': art,
    'user/images/inactive.png': art,
    'user/images/movie.webm': b('movie'),
    'user/images/Maple Artist/Cover.jpg': b('user image'),
    'user/images/Maple/selfie.png': art,
  };
}
const unrelated = {
  'characters/Maple Artist 2.png': png('Sol'),
  'characters/Maple Artist 2/alt.png': art,
  'chats/Maple Artist 2/Another.jsonl': lines({ mes: 'unrelated' }),
  'groups/Other.json': json({ members: ['Maple Artist 2.png'], chats: ['Other'] }),
  'group chats/Other.jsonl': lines({ mes: 'private' }),
  'worlds/Other.json': json({}),
  'secrets.json': b('secret'),
  'user/files/unrelated.txt': b('unrelated'),
  'user/images/Someone/other.png': art,
  'extensions/executable.js': b('inert'),
};

test('profile library reads native PNG data and resolves distinct avatar, chat and internal sprite folders', async () => {
  const wanted = base(),
    source = profile({ ...wanted, ...unrelated });
  const catalog = await index.scan(source);
  assert.deepEqual(
    catalog.characters.map((c) => [c.name, c.avatar, c.chatCount, c.iconCount]),
    [
      ['Maple', 'Maple Artist.png', 2, 3],
      ['Sol', 'Maple Artist 2.png', 1, 1],
    ]
  );
  assert(source.reads.every((p) => /^characters\/[^/]+\.png$/.test(p)));
  assert.deepEqual(
    await index.gallery(source, avatar),
    [alt, 'characters/Maple/Weather/angry.webp', 'characters/Maple Artist/alternate.jpg'].sort()
  );
  const scenes = await index.scenes(source, avatar);
  assert.deepEqual(
    scenes.map((v) => v.path),
    [direct, branch]
  );
  assert.deepEqual(scenes[0], {
    path: direct,
    title: 'Sunset',
    scenario,
    messages: 1,
    swipes: 2,
    backgrounds: [bg, 'backgrounds/Fog Bank.jpg'],
    rows: [header, message],
  });
  const plan = await index.collect(source, [avatar]);
  assert.deepEqual(plan.paths, Object.keys(wanted).sort());
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.warnings, []);
  assert.equal(plan.counts.characters, 1);
  assert.equal(plan.counts.backgrounds, 2);
  assert.equal(plan.counts.attachments, 1);
  assert.equal(
    plan.bytes,
    Object.values(wanted).reduce((n, v) => n + v.length, 0)
  );
  assert.equal(plan.scenarios.length, 2);
  assert(plan.scenarios.every((v) => !Object.hasOwn(v, 'rows')));
  assert(
    !source.reads.some((p) => p.includes('secret') || p.includes('Another') || p.includes('Other.jsonl'))
  );
});

test('linked settings add only the referenced assets and worlds, excluding settings and unrelated identities', async () => {
  const wanted = {
    ...base(),
    'worlds/Guide Lore.json': json({}),
    'worlds/Extra.json': json({}),
    'user/files/map.txt': b('memo'),
    'user/images/Landscapes/photo.png': art,
    'characters/Advanced/Calm/good.png': art,
    'User Avatars/Linked.png': art,
  };
  const src = profile({
    ...wanted,
    ...unrelated,
    'settings.json': json({
      power_user: {
        persona_descriptions: {
          'Guide.png': { lorebook: 'Guide Lore' },
          'Linked.png': { connections: [{ type: 'character', id: 'Maple Artist.png' }] },
          'Else.png': { connections: [{ type: 'character', id: 'Other.png' }] },
        },
      },
      world_info_settings: { world_info: { charLore: [{ name: 'Maple Artist', extraBooks: ['Extra'] }] } },
      extension_settings: {
        gallery: { folders: { 'Maple Artist.png': 'Landscapes' } },
        expressionOverrides: [{ name: 'Maple Artist', path: 'Advanced/Calm' }],
        character_attachments: { 'Maple Artist.png': [{ url: 'user/files/map.txt' }] },
      },
      private: 'omitted settings marker',
    }),
    'characters/Advanced/Wild/bad.png': art,
    'User Avatars/Else.png': art,
  });
  const result = await index.collect(src, [avatar]);
  assert.deepEqual(result.paths, Object.keys(wanted).sort());
  assert.equal(JSON.stringify(result).includes('omitted settings marker'), false);
  assert((await index.gallery(src, avatar)).includes('characters/Advanced/Calm/good.png'));
});

test('group members, active and archived chats, gallery, metadata and missing links are resolved', async () => {
  const wanted = {
    ...base(),
    'characters/User.png': png('Guest'),
    'groups/team.json': json({
      id: 'team',
      members: ['Maple Artist.png', 'User.png', 'Missing.png'],
      disabled_members: ['User.png'],
      chats: ['Old', 'Lost'],
      chat_id: 'Latest',
      chat_metadata: { custom_background: 'url("backgrounds/Legacy%20sky.jpg")' },
    }),
    'group chats/Latest.jsonl': lines({
      chat_metadata: { scenario: 'Later', attachments: [{ url: '/user/files/Missing%20file.txt' }] },
    }),
    'group chats/Old.jsonl': lines({ chat_metadata: { scenario: 'Earlier' } }, { mes: 'First' }),
    'backgrounds/Legacy sky.jpg': b('sky'),
    'user/images/team/shared.png': art,
  };
  const plan = await index.collect(profile({ ...wanted, ...unrelated }), [avatar]);
  assert.deepEqual(plan.paths, Object.keys(wanted).sort());
  assert.deepEqual(plan.missing, [
    'characters/Missing.png',
    'group chats/Lost.jsonl',
    'user/files/Missing file.txt',
  ]);
  assert.equal(plan.counts.groupChats, 2);
  assert.equal(plan.counts.groups, 1);
  assert.equal(plan.counts.characters, 2);
  assert.equal(plan.scenarios.find((s) => s.title === 'Old').scenario, 'Earlier');
});

test('legacy native groups use the internal card name and group ID before SillyTavern migrates them', async () => {
  const wanted = {
    [avatar]: png('Maple'),
    'characters/User.png': png('Guest: One'),
    'groups/87.json': json({ id: 87, members: ['Maple', 'Guest: One'] }),
    'group chats/87.jsonl': lines({ chat_metadata: { scenario } }, { mes: 'Old group chat' }),
    'chats/User/Other.jsonl': lines({ mes: 'Guest solo' }),
  };
  const result = await index.collect(profile({ ...wanted, ...unrelated }), [avatar]);
  assert.deepEqual(result.paths, Object.keys(wanted).sort());
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.scenarios.find((s) => s.title === '87').scenario, scenario);
  const ambiguous = await index.collect(
    profile({ ...wanted, 'characters/Different.png': png('Guest: One') }),
    [avatar]
  );
  assert(!ambiguous.paths.includes('characters/Different.png'));
  assert(!ambiguous.paths.includes('characters/User.png'));
  assert.match(ambiguous.warnings.join(' '), /ambiguous/i);
});

test('all 64 four-character group graphs agree with independent reachability and preserve disconnected privacy', async () => {
  const paths = ['A', 'B', 'C', 'D'].map((k) => 'characters/' + k + '.png');
  const cards = Object.fromEntries(paths.map((p) => [p, png(p.slice(-5, -4))]));
  const edges = [
    [0, 1],
    [0, 2],
    [0, 3],
    [1, 2],
    [1, 3],
    [2, 3],
  ];
  for (let mask = 0; mask < 64; mask++) {
    const files = { ...cards },
      expected = [],
      link = paths.map((_, i) => paths.map((_, j) => i === j));
    for (const [i, [a, b]] of edges.entries())
      if (mask & (1 << i)) {
        files['groups/' + i + '.json'] = json({
          id: String(i),
          members: [paths[a].slice(11), paths[b].slice(11)],
          chats: [],
        });
        link[a][b] = link[b][a] = true;
      }
    for (let k = 0; k < 4; k++)
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) link[i][j] ||= link[i][k] && link[k][j];
    for (const [i, p] of paths.entries()) if (link[0][i]) expected.push(p);
    for (const [i, [a]] of edges.entries())
      if (mask & (1 << i) && link[0][a]) expected.push('groups/' + i + '.json');
    const result = await index.collect(profile(files), [paths[0]]);
    assert.deepEqual(result.paths, expected.sort(), 'graph mask ' + mask);
  }
});

test('unsafe primary selection and injected references cannot widen the readable trees', async () => {
  const excluded = [
    '../secrets.json',
    '/characters/Maple.png',
    'characters/../secrets.json',
    'characters/A/evil.js',
    'characters/A/evil.svg',
    'characters/A/NUL.png',
    'user/files/.config',
    'user/files/secrets.json',
    'user/files/../../secrets.json',
    'settings.json',
    'secrets.json',
    'extensions/other/index.js',
    'backups/chat_Maple_20260304-010101.jsonl',
  ];
  for (const path of excluded) assert.equal(index.allowed(path), false, path);
  const src = profile({
    ...unrelated,
    [avatar]: png('Pilot'),
    [direct]: lines(
      {
        chat_metadata: {
          world_info: '../secrets',
          custom_background: 'url("file:///secrets.json")',
          chat_backgrounds: ['//host/path.png', '../character.png', '/characters/Maple Artist 2.png'],
        },
      },
      {
        mes: '/user/files/unrelated.txt',
        force_avatar: '/thumbnail?type=avatar&file=Maple%20Artist%202.png',
        extra: {
          files: excluded
            .concat([
              'https://local.invalid/user/files/unrelated.txt',
              'user/files/%2e%2e/%2e%2e/settings.json',
              'chats/Maple Artist 2/Another.jsonl',
            ])
            .map((url) => ({ url })),
        },
      }
    ),
  });
  for (const path of [...excluded, 'user/files/unrelated.txt', 'characters/Unknown.png'])
    await assert.rejects(index.collect(src, [path]), /indexed character/);
  assert.equal(src.reads.length, 0);
  assert.deepEqual((await index.collect(src, [avatar])).paths, [avatar, direct].sort());
  assert(!src.reads.includes('secrets.json'));
});

test('damaged rows and over-budget chats fail preview explicitly, preserve originals and surface missing media', async () => {
  const src = profile({
    [avatar]: png('Maple'),
    [direct]: b('{"mes":"valid"}\n{invalid}'),
    [branch]: lines({ mes: 'Hello', extra: { media: [{ url: '/user/images/Unseen.png' }] } }),
  });
  const plan = await index.collect(src, [avatar]);
  assert.equal(plan.warnings.length, 1);
  assert(plan.paths.includes(direct));
  assert.deepEqual(plan.missing, ['user/images/Unseen.png']);
  await assert.rejects(index.scenes(src, avatar), /line 2/);
  const big = profile({ [avatar]: png('Maple'), [direct]: b('ignored') });
  big.size = (p) => (p === direct ? 64 * 1024 ** 2 + 1 : big.files.get(p).length);
  await assert.rejects(index.collect(big, [avatar]), /64 MiB/);
  assert(!big.reads.includes(direct));
  const changed = profile({ [avatar]: png('Maple'), [direct]: b('ignored') });
  changed.read = async (p) => (p === direct ? b('short') : changed.files.get(p));
  await assert.rejects(index.collect(changed, [avatar]), /changed/);
});

test('missing scene art is surfaced to the editable importer, with the remaining images in order', async () => {
  const data = base();
  delete data[bg];
  const source = profile(data);
  const [first] = await index.scenes(source, avatar);
  assert.deepEqual(first.missingBackgrounds, [bg]);
  assert.deepEqual(first.backgrounds, ['backgrounds/Fog Bank.jpg']);
  assert.deepEqual((await index.collect(source, [avatar])).missing, [bg]);
});
