// Compare the direct native import of legacy files with the upgraded wire data.
// Only shipped assets and constructed test inputs enter the disposable profile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/upgrade.js';
import '../js/migrate.js';
import { withSession, st } from './session.mjs';

const native = (file) => import(pathToFileURL(path.join(st, file)));
const { read, write } = await native('src/character-card-parser.js');
const { TavernCardValidator } = await native('src/validator/TavernCardValidator.js');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const portrait = readFileSync('assets/blank.png');
for (const extra of [{}, { description: null }]) {
  const oldCard = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'A',
      first_mes: 'Hello',
      talkativeness: 0,
      world: 'Oasis',
      depth_prompt: { depth: 5, prompt: 'Remember' },
      ...extra,
    },
  };
  const json = JSON.stringify(oldCard);
  const [file, wrapped] = await Promise.all([
    Migration.prepare(new File([json], 'legacy.json'), 0),
    Migration.prepare(new File([write(portrait, json)], 'legacy.png'), 1),
  ]);
  const fromJson = JSON.parse(new TextDecoder().decode(file.result)).data;
  const fromPng = JSON.parse(read(wrapped.result)).data;
  delete fromJson.modification_date;
  delete fromPng.modification_date;
  assert.equal(fromJson.extensions.talkativeness, 0);
  assert.deepEqual(fromPng, fromJson);
  assert.match(wrapped.report.changes.join(' '), /V2.*V3/);
  assert.match(wrapped.report.warnings.join(' '), /World Info/);
}
console.log('PASS native V2 JSON and synthetic V3 PNG wrapper agree in both batch upgrade cases.');
const stock = readFileSync(path.join(st, 'default/content/default_Seraphina.png'));
const old = CardCodec.readPng(stock, { verifyExport: true }).legacy;
const stockCheck = new TavernCardValidator(old);
// This shipped V2 chunk lacks a required book property. Recheck this
// expectation when SillyTavern changes its stock character.
assert.equal(stockCheck.validateV2(), false);
assert.equal(stockCheck.lastValidationError, 'data.character_book.extensions');
assert.equal(old.spec, 'chara_card_v2');
assert.equal(old.data.name, 'Seraphina');
const v1 = {
  name: 'Rook',
  description: 'A singer',
  first_mes: '{{user}}, are you here?',
  personality: 'Direct',
  scenario: 'Dawn',
  mes_example: '<START>\n{{char}}: Hi',
  creatorcomment: 'Lark',
  avatar: 'none',
  tags: 'Song, Nature',
  talkativeness: 0.2,
};
const gradio = {
  char_name: 'Finn',
  char_persona: 'Blue eyes',
  char_greeting: 'Good morning, {{user}}.',
  world_scenario: 'Night',
  example_dialogue: '<START>\n{{char}}: Goodnight',
  creator: 'Aster',
};
const payload = structuredClone(old);
payload.name = payload.data.name = 'Willow';
payload.data.extensions.custom = { enabled: false, unknown: [null, 0] };
const fixtures = [
  { file: 'v1.png', bytes: CardCodec.writePng(portrait, v1, null) },
  { file: 'gradio.json', bytes: Buffer.from(JSON.stringify(gradio)) },
  { file: 'native-v2.png', bytes: CardCodec.writePng(stock, old, null) },
  { file: 'custom-v2.json', bytes: Buffer.from(JSON.stringify(payload)) },
];
const converted = [];
for (const { bytes, file } of fixtures) {
  const doc = await CardIO.open(bytes, file);
  const review = Upgrade.inspect(doc.raw, doc.card);
  assert.equal(review.legacy, true, file);
  const output = await CardIO.export({ ...doc, portrait: doc.portrait ?? portrait }, 'png');
  const decoded = JSON.parse(read(output)),
    compatibility = CardCodec.readPng(output, { verifyExport: true }).legacy;
  assert(new TavernCardValidator(decoded).validateV3());
  assert(new TavernCardValidator(compatibility).validateV2());
  assert.deepEqual(Cards.validate(decoded).errors, []);
  assert.deepEqual(Cards.validate(compatibility).errors, []);
  assert.equal(Upgrade.inspect(decoded).legacy, false);
  assert.deepEqual(CardIO.clean(output), CardIO.clean(doc.portrait ?? portrait));
  converted.push({ file: 'modern.png', bytes: output, decoded });
}
async function importIntoHost(sources) {
  return withSession(async (page, version, chrome) => {
    const nativeFiles = await page.evaluate(
      async (list) => {
        const st = await import('/script.js');
        const loaded = [];
        for (const { file, content } of list) {
          const form = new FormData();
          form.append(
            'avatar',
            new File([Uint8Array.fromBase64(content)], file, {
              type: file.endsWith('.json') ? 'application/json' : 'image/png',
            })
          );
          form.append('file_type', file.split('.').pop());
          form.append('user_name', st.name1);
          const response = await fetch('/api/characters/import', {
            method: 'POST',
            body: form,
            headers: st.getRequestHeaders({ omitContentType: true }),
          });
          if (!response.ok) throw Error('Import failed ' + response.status);
          const result = await response.json();
          if (!result.file_name) throw Error('No character imported');
          const png = await fetch('/characters/' + encodeURIComponent(result.file_name) + '.png');
          if (!png.ok) throw Error('Read-back failed ' + png.status);
          loaded.push(new Uint8Array(await png.arrayBuffer()).toBase64());
        }
        return loaded;
      },
      sources.map(({ file, bytes }) => ({ file, content: Buffer.from(bytes).toString('base64') }))
    );
    return { version, chrome, cards: nativeFiles.map((b) => JSON.parse(read(Buffer.from(b, 'base64')))) };
  });
}
const reference = await importIntoHost(fixtures),
  candidate = await importIntoHost(converted);
assert.equal(reference.version, candidate.version);
assert.equal(reference.chrome, candidate.chrome);
const sameFields = (a, b) => {
  for (const key of [
    'name',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'creator_notes',
    'creator',
    'character_version',
    'system_prompt',
    'post_history_instructions',
    'tags',
    'alternate_greetings',
  ])
    assert.deepEqual(a[key], b[key], key);
  assert.equal(Number(a.extensions.talkativeness), b.extensions.talkativeness);
  assert.deepEqual(a.extensions.depth_prompt, b.extensions.depth_prompt);
  assert.deepEqual(a.extensions.world, b.extensions.world);
  assert.deepEqual(a.extensions.custom, b.extensions.custom);
  if (a.character_book) {
    assert.deepEqual(a.character_book.entries, b.character_book.entries);
    assert.equal(a.character_book.name, b.character_book.name);
  }
};
for (const [i, fixture] of fixtures.entries()) {
  const a = reference.cards[i].data,
    b = candidate.cards[i].data;
  assert.deepEqual(b, converted[i].decoded.data);
  sameFields(a, b);
  assert.throws(() => sameFields(a, { ...b, first_mes: '<dropped>' }), /first_mes/);
  console.log(
    'PASS',
    fixture.file,
    'source SHA-256',
    digest(fixture.bytes),
    'upgraded PNG SHA-256',
    digest(converted[i].bytes)
  );
}
console.log(
  'PASS',
  reference.version,
  reference.chrome,
  'four paired imports, native read-back, both version validators and deliberate greeting omissions.'
);
