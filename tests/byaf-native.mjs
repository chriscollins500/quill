// Usage and exact fixture provenance are in docs/testing.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../js/codec.js';
import '../js/card.js';
import { st } from './session.mjs';
import { hash, probe } from './byaf-probe.mjs';

const baseline = process.argv.includes('--baseline');
if (!baseline) {
  await import('../js/byaf.js');
}
await import('../js/package.js');

const stock = fs.readFileSync(path.join(st, 'default/content/default_Seraphina.png'));
const lyra = fs.readFileSync('examples/Lyra Vale.png');
const encode = (v) => new TextEncoder().encode(JSON.stringify(v));

function handmade() {
  const createdAt = '2025-06-05T09:45:19.481Z',
    updatedAt = '2025-06-05T09:45:21.459Z';
  const author = { name: 'Archivist', backyardURL: 'https://backyard.ai/creator/archivist' };
  const character = {
    schemaVersion: 1,
    id: 'sora',
    createdAt,
    updatedAt,
    name: 'Sora',
    displayName: 'Sora Azure',
    isNSFW: true,
    persona: '{character} is a cartographer known to {user}.',
    loreItems: [{ key: 'map, atlas', value: '{character} charted the ice.' }],
    images: [
      { path: 'images/day.png', label: 'Day' },
      { path: 'images/night.png', label: 'Night' },
    ],
  };
  const files = new Map();
  const characters = ['characters/sora/character.json'];
  const scenarios = ['North', 'East', 'West'].map((title, i) => {
    const file = 'scenarios/' + title + '.json';
    const scenario = {
      title,
      schemaVersion: 1,
      narrative: '{user} travels ' + title,
      model: 'Map-' + i,
      formattingInstructions: 'Be {character} facing ' + title + '.',
      temperature: 0.68 + i / 10,
      topK: 28 + i,
      topP: 0.94,
      minP: 0.03,
      minPEnabled: i !== 1,
      repeatPenalty: 1.14,
      repeatLastN: 127 + i,
      promptTemplate: i ? 'general' : 'ChatML',
      grammar: i ? null : 'root ::= "yes"',
      exampleMessages: [{ characterID: 'sora', text: '#{user}: Where?\n#{character}: ' + title + '.' }],
      canDeleteExampleMessages: i === 1,
      firstMessages: [{ characterID: 'sora', text: 'Look ' + title + ', {user}.' }],
      backgroundImage: 'scenarios/' + title + '.png',
      messages: i
        ? []
        : [
            { type: 'human', text: 'Where now?', createdAt, updatedAt },
            {
              type: 'ai',
              outputs: [
                { text: 'Hidden reply', createdAt, updatedAt, activeTimestamp: createdAt },
                { text: 'The harbor.', createdAt, updatedAt, activeTimestamp: updatedAt },
              ],
            },
          ],
    };
    files.set(file, encode(scenario));
    files.set(scenario.backgroundImage, fs.readFileSync(i === 1 ? 'assets/lyra.png' : 'assets/blank.png'));
    return file;
  });
  files.set('manifest.json', encode({ schemaVersion: 1, createdAt, author, characters, scenarios }));
  files.set(characters[0], encode(character));
  files.set('characters/sora/images/day.png', CardIO.clean(lyra));
  files.set('characters/sora/images/night.png', CardIO.clean(stock));
  return CardCodec.writeZip(files);
}

async function inspect(id, bytes, rejected = false) {
  const files = await CardCodec.readZip(bytes);
  const read = (key) => JSON.parse(new TextDecoder().decode(files.get(key)));
  const manifest = read('manifest.json');
  const character = read(manifest.characters[0]);
  return { id, bytes, rejected, files, manifest, character, scenarios: manifest.scenarios.map(read) };
}

const cases = [await inspect('handmade', handmade())];
const hashes = {
  'backyard-v1.byaf': '2af4a49b7287ee91d16609728a33cb3348aa592997066ba95892aaba6d5a217f',
  'backyard-v1-2.byaf': '49947368e67d61629cce100d622f574a0f45434019135465ddfc2c01327b93b9',
  'backyard-v1-3.byaf': '3da32ca92112d6dd371309257503c95567d374d2f0371e762b14e058342779eb',
  'st-import-pr-4701.zip': '5782337a2cad2eee99890dac6f782de686f65c33f163d0faddb51d4a5c74377a',
};
function source(name) {
  const bytes = fs.readFileSync(path.join('tests/external/byaf', name));
  assert.equal(hash(bytes), hashes[name], name + ' fixture drift');
  return bytes;
}
const outer = await CardCodec.readZip(source('st-import-pr-4701.zip'));
for (const [name, bytes] of outer) cases.push(await inspect(name.split('-')[0], bytes));
for (const name of ['backyard-v1', 'backyard-v1-2', 'backyard-v1-3'])
  cases.push(await inspect(name, source(name + '.byaf'), name === 'backyard-v1-3'));
assert.equal(cases.length, 6);
const stockSources = new Map();
if (!baseline) {
  for (const [id, bytes] of [
    ['Lyra Vale', lyra],
    ['Seraphina', stock],
  ]) {
    const doc = await CardIO.open(bytes, id + '.png');
    const card = structuredClone(doc.card);
    const converted = await inspect(id, await CardIO.export(doc, 'byaf'));
    assert.deepEqual(doc.card, card, 'Writing a BYAF should not edit the draft');
    assert.equal(converted.scenarios.length, 1 + card.data.alternate_greetings.length);
    const restored = await CardIO.open(converted.bytes, id + '.byaf');
    assert.equal(hash(restored.portrait), hash(doc.portrait), id + ' BYAF portrait');
    for (const [key, value] of Object.entries(card.data)) {
      if (key === 'modification_date' && value !== 0) {
        assert(Number.isSafeInteger(restored.card.data[key]) && restored.card.data[key] > 0);
        continue;
      }
      assert.deepEqual(restored.card.data[key], value, id + ' lost original field ' + key);
    }
    stockSources.set(id, card);
    cases.push(converted);
  }
}

function checks({ observations }) {
  const {
    card: { data },
    chats,
    icons,
  } = observations.get('handmade');
  assert.equal(data.name, 'Sora');
  assert.equal(data.description, '{{char}} is a cartographer known to {{user}}.');
  assert.equal(data.scenario, '{{user}} travels North');
  assert.equal(data.first_mes, 'Look North, {{user}}.');
  assert.equal(data.system_prompt, 'Be {{char}} facing North.');
  assert.equal(data.mes_example, '<START>\n{{user}}: Where?\n{{char}}: North.');
  assert.deepEqual(data.alternate_greetings, ['Look East, {{user}}.', 'Look West, {{user}}.']);
  assert.deepEqual(data.character_book.entries, [
    {
      keys: ['map', 'atlas'],
      content: '{{char}} charted the ice.',
      extensions: {},
      enabled: true,
      insertion_order: 0,
    },
  ]);
  assert.equal(data.creator, 'Archivist');
  assert.equal(data.creator_notes, 'https://backyard.ai/creator/archivist');
  assert.equal(data.extensions.display_name, 'Sora Azure');
  assert.deepEqual(data.tags, ['nsfw']);
  assert.match(Object.keys(icons)[0], /^Night /);
  assert.equal(chats[0][3].swipe_id, 1);
  assert.equal(chats[0][3].send_date, null);
  assert.equal(chats[0][1].mes, 'Look North, {user}.');
  for (const [i, title] of ['North', 'East', 'West'].entries()) {
    const meta = chats[i][0].chat_metadata;
    assert.equal(meta.scenario, '{user} travels ' + title);
    assert.equal(meta.mes_example, '<START>\n{{user}}: Where?\n{{char}}: ' + title + '.');
    assert.equal(meta.system_prompt, 'Be {{char}} facing ' + title + '.');
    assert.deepEqual(meta.byaf_model_settings, {
      model: 'Map-' + i,
      temperature: 0.68 + i / 10,
      top_k: 28 + i,
      top_p: 0.94,
      min_p: 0.03,
      min_p_enabled: i !== 1,
      repeat_penalty: 1.14,
      repeat_penalty_tokens: 127 + i,
      by_prompt_template: i ? 'general' : 'ChatML',
      grammar: i ? null : 'root ::= "yes"',
    });
  }
  for (const [id, { data: d }] of stockSources) {
    const observed = observations.get(id).card.data;
    assert.equal(observed.name, d.name);
    assert(observed.description.includes(d.description));
    assert(observed.description.includes(d.personality));
    assert.equal(observed.scenario, d.scenario);
    assert.equal(observed.first_mes, d.first_mes);
    assert.equal(observed.mes_example, d.mes_example);
    assert.deepEqual(observed.alternate_greetings, d.alternate_greetings);
    const lore = (book) => book.entries.map(({ keys, content }) => ({ keys, content }));
    assert.deepEqual(lore(observed.character_book), lore(d.character_book));
  }
}

function preserved(before, after) {
  for (const [key, bytes] of before.files) {
    const value = after.files.get(key);
    assert(value, before.id + ': missing ' + key);
    if (key === 'quill-v1/v3.json' && stockSources.has(before.id)) {
      // V3 serialization refreshes the optional modification timestamp.
      const initial = JSON.parse(new TextDecoder().decode(bytes)),
        restored = JSON.parse(new TextDecoder().decode(value));
      const assets = restored.data.assets;
      if (assets) {
        // CHARX embeds the original card PNG as the named main icon.
        const uri = 'embeded://assets/icon/images/main.png';
        assert.deepEqual(assets, [{ type: 'icon', name: 'main', ext: 'png', uri }]);
        const portrait = after.files.get('quill-v1/assets/assets/icon/images/main.png');
        const source = path.posix.join(
          path.posix.dirname(before.manifest.characters[0]),
          before.character.images[0].path
        );
        assert.equal(hash(portrait), hash(before.files.get(source)));
      }
      Cards.verifyExport(initial, restored, 3, assets);
      continue;
    }
    assert.equal(hash(value), hash(bytes), before.id + ': changed ' + key);
  }
}

async function roundtrip(item, viaCharx) {
  let doc = await CardIO.open(item.bytes, item.id + '.byaf');
  if (viaCharx) {
    const charx = await CardIO.export(doc, 'charx');
    const archive = await CardCodec.readCharx(charx);
    assert.equal(archive.card.spec, 'chara_card_v3');
    doc = await CardIO.open(charx, 'upgraded.charx');
  }
  const bytes = await CardIO.export(doc, 'byaf');
  const output = await inspect(item.id, bytes, item.rejected);
  preserved(item, output);
  return output;
}

// Use the native JSONL files to check the host-specific projection,
// independently from Quill's archive reader and UI preview.
function hostChecks(original, compatible, observed) {
  const project = (text) =>
    text.replace(/(?<!\{)#?\{(user|character)\}(?!\})/gi, (_, key) =>
      key.toLowerCase() === 'user' ? '{{user}}' : '{{char}}'
    );
  assert.equal(observed.chats.length, original.scenarios.length);
  assert.equal(
    new Set(compatible.scenarios.map((s) => s.title || compatible.character.name)).size,
    original.scenarios.length
  );
  for (const [i, s] of original.scenarios.entries()) {
    const [header, ...rows] = observed.chats[i];
    assert.equal(header.chat_metadata.scenario, project(s.narrative));
    if (s.firstMessages?.[0]?.text) assert.equal(rows.shift().mes, project(s.firstMessages[0].text));
    // Unlike generic BYAF on this host, the explicit compatibility export
    // must preserve the original role sequence, even with equal counts.
    assert.equal(rows.length, s.messages.length);
    for (const [j, m] of s.messages.entries()) {
      assert.equal(rows[j].is_user, m.type === 'human');
      const selected =
        m.type === 'human'
          ? m
          : [...m.outputs].sort((a, b) => Date.parse(b.activeTimestamp) - Date.parse(a.activeTimestamp))[0];
      assert.equal(rows[j].send_date, Date.parse(selected.createdAt));
      assert.equal(rows[j].mes, project(selected.text));
      if (m.type === 'ai')
        assert.deepEqual(
          rows[j].swipes,
          m.outputs.map((out) => project(out.text))
        );
    }
  }
}

// Edit a secondary scene in the real four-scenario card without rebuilding
// its siblings. A different main portrait must also reach the native PNG.
async function editNoor(original) {
  const doc = await CardIO.open(original.bytes, 'Noor.byaf');
  const initial = structuredClone(doc.card);
  const ws = Byaf.workspace(doc);
  ws.character.displayName = 'Noor Revised';
  ws.character.images.unshift(ws.character.images.pop());
  ws.character.images[1].label = 'Former cover';
  const scene = ws.scenarios[1];
  scene.firstMessages[0].text = 'At the observatory, {user}.';
  scene.title = 'Observatory';
  scene.narrative = '{character} meets {user} among the telescopes.';
  scene.temperature = 0.625;
  scene.backgroundImage = ws.scenarios[0].backgroundImage;
  const expected = structuredClone(ws);
  const changed = await Byaf.apply(doc, ws);
  assert.deepEqual(doc.card, initial);
  const charx = await CardIO.export(changed, 'charx');
  const reopened = await CardIO.open(charx, 'Revised.charx');
  const item = await inspect('Revised', await CardIO.export(reopened, 'byaf'));
  assert.deepEqual(item.scenarios, expected.scenarios);
  assert.deepEqual(item.character, expected.character);
  assert.deepEqual(item.manifest, expected.manifest);
  const untouched = new Map(original.files);
  untouched.delete(item.manifest.characters[0]);
  untouched.delete(item.manifest.scenarios[1]);
  preserved({ id: item.id, files: untouched }, item);
  return item;
}

const result = await probe(cases, 'original');
checks(result);
console.log('Original native imports complete', result.version, result.chrome);
// Negative controls ensure the checker notices silent loss even in a
// non-default scenario and an inactive swipe the UI never displays.
const sample = cases[0];
for (const key of ['scenarios/East.json', 'scenarios/North.json', 'characters/sora/images/night.png']) {
  const changed = structuredClone(sample);
  if (key.endsWith('.png')) changed.files.delete(key);
  else {
    const value = JSON.parse(new TextDecoder().decode(changed.files.get(key)));
    if (key.includes('East')) value.minPEnabled = true;
    else value.messages[1].outputs.shift();
    changed.files.set(key, encode(value));
  }
  assert.throws(() => preserved(sample, changed), /handmade: (missing|changed)/);
}
if (!baseline) {
  for (const viaCharx of [false, true]) {
    const converted = [];
    for (const item of cases) converted.push(await roundtrip(item, viaCharx));
    const candidate = await probe(converted, viaCharx ? 'via CHARX' : 're-export');
    checks(candidate);
    for (const [id, original] of result.observations)
      assert.deepEqual(candidate.observations.get(id), original, id + ' changed after native import');
  }
  console.log('PASS archive contents and native SillyTavern records agree for both export paths.');
  await import('../js/byaf-host.js');
  cases.push(await editNoor(cases.find((item) => item.id === 'Noor')));
  const compatible = [];
  for (const item of cases) {
    const doc = await CardIO.open(item.bytes, item.id + '.byaf');
    const projected = await CardIO.export(doc, 'stbyaf');
    compatible.push(await inspect(item.id, projected));
    const restored = await CardIO.open(projected, 'visible.byaf');
    const original = await inspect(item.id, await CardIO.export(restored, 'byaf'));
    preserved(item, original);
  }
  const host = await probe(compatible, 'ST-compatible', { share: true });
  const excluded = { chats: 0, history: 0, alternateIcons: 0, backgrounds: 0 };
  for (const [i, item] of cases.entries()) {
    const original = result.observations.get(item.id);
    const observed = host.observations.get(item.id);
    hostChecks(item, compatible[i], observed);
    assert(observed.exports.png && observed.exports.json);
    excluded.chats += observed.chats.length;
    excluded.history += item.scenarios.reduce((total, scene) => total + scene.messages.length, 0);
    excluded.alternateIcons += Object.keys(observed.icons).length;
    excluded.backgrounds += Object.keys(observed.backgrounds).length;
    if (item.id === 'Revised') {
      assert.equal(observed.card.data.alternate_greetings[0], 'At the observatory, {{user}}.');
      assert.equal(observed.chats[1][0].chat_metadata.byaf_model_settings.temperature, 0.625);
      assert.notDeepEqual(observed.portrait, host.observations.get('Noor').portrait);
    } else if (!original.rejected) {
      for (const key of ['card', 'portrait', 'icons', 'backgrounds'])
        assert.deepEqual(observed[key], original[key], item.id + ' changed ' + key);
    }
  }
  console.log(
    'PASS host-compatible scenarios, dates, images, active and inactive responses including AI-only histories.'
  );
  console.log(
    'PASS Quill reopened',
    compatible.length,
    'native PNG and JSON pairs. Only PNG carries the portrait. Both omit',
    excluded
  );
}
