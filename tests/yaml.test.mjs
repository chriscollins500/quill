import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import '../js/yaml.js';
import '../js/legacy.js';
import '../js/card.js';
import '../js/codec.js';
import '../js/package.js';
import '../js/upgrade.js';
import '../js/migrate.js';

const parse = (s) => LegacyYaml.parse(Buffer.from(s));
const start = 'name: Aoife\ngreeting: Welcome\n';
test('the reviewed YAML browser bundle contains its ISC license', () => {
  const code = readFileSync('js/yaml.js', 'utf8').replaceAll('\r\n', '\n');
  assert.match(code, /Permission to use, copy, modify/);
  assert.equal(
    createHash('sha256').update(code).digest('hex'),
    'a1dac98c5adaa5b4f20718c71e81e8211e37034bb41845c2e185a7357549daae'
  );
});
test('YAML preserves Unicode, whitespace, folded messages, quoted keys and opaque data', async () => {
  const raw = parse(
    '\uFEFF---\nname: Zoë\ncontext: |-\n  *Turns.*\n  {{char}}:  青空\ngreeting: >-\n  Hello,\n  {{user}}! # keep\nextra: { "1": [true, false, 0, null, 0.5, -2] }\nextensions:\n  opaque: yes\n...\n'
  );
  assert.deepEqual(raw, {
    name: 'Zoë',
    description: '*Turns.*\n{{char}}:  青空',
    first_mes: 'Hello, {{user}}! # keep',
    extra: { 1: [true, false, 0, null, 0.5, -2] },
    extensions: { opaque: 'yes' },
  });
  assert(LegacyYaml.isSource(raw));
  assert(!LegacyYaml.isSource(structuredClone(raw)));
  const output = await CardIO.export({ card: Cards.normalize(raw) }, 'json');
  const data = JSON.parse(new TextDecoder().decode(output)).data;
  assert.deepEqual(data.extra, raw.extra);
  assert.equal(data.extensions.opaque, 'yes');
  assert.equal(data.first_mes, raw.first_mes);
  assert.equal(data.description, raw.description);
  assert.equal(parse(start + 'context: null').description, '');
  assert.equal(parse(start + 'first_mes: Welcome').first_mes, 'Welcome');
  for (const name of ['test.yml', 'test.yaml']) {
    const source = Buffer.from(start + 'context: Dark forest\nextra: [0, false]');
    const doc = await CardIO.open(source, name);
    assert.equal(Upgrade.inspect(doc.raw, doc.card).label, 'Legacy YAML');
    assert.equal(doc.card.data.description, 'Dark forest');
    const item = await Migration.prepare(new File([source], name), 0);
    assert.equal(item.format, 'json');
    assert.equal(item.report.label, 'Legacy YAML');
    const wire = JSON.parse(new TextDecoder().decode(item.result));
    assert.equal(wire.spec, 'chara_card_v3');
    assert.equal(wire.data.first_mes, 'Welcome');
    assert.deepEqual(wire.data.extra, [0, false]);
  }
});
test('reject ambiguous card fields, duplicate and unsafe keys, unsupported YAML features and lossy numbers', () => {
  for (const appended of [
    'name: Second',
    '"name": Second',
    'x: {y: 1, y: 2}',
    'x: {1: bad}',
    'x: {false: bad}',
    '? [a,b]\n: bad',
    'x: &a [*a]',
    'x: &a hi',
    'x: *a',
    'x: !!str abc',
    'x: !custom abc',
    'x: !!binary YWJj',
    'x: {<<: {a: b}}',
    'x: {__proto__: hi}',
    'x: {constructor: hi}',
    'x: {prototype: hi}',
    'x: .inf',
    'x: .NaN',
    'x: 9007199254740993',
    'x: -9007199254740993',
    'x: 1e+999',
    '---\nname: Second\ngreeting: Hi',
    'x: [unclosed',
    'first_mes: conflict',
    'data: {}',
    'spec: unrelated',
    'context: true',
    'context: [text]',
    'x: "bad\\u0000text"',
    'x: "\\uD800"',
  ])
    assert.throws(() => parse(start + appended), undefined, appended);
  for (const s of [
    '',
    'name: Solo',
    'name: 42\ncontext: Hello',
    'greeting: missing',
    '[hello]',
    '%YAML 1.1\n---\n' + start,
  ])
    assert.throws(() => parse(s));
  assert.throws(() => LegacyYaml.parse(new Uint8Array([0xff])), /UTF-8/);
});
test('YAML budgets apply to bytes, tokens, depth and values', () => {
  const prefix = start + 'context: ';
  assert.equal(parse(prefix + 'a'.repeat(524288 - prefix.length)).description.length, 524288 - prefix.length);
  assert.throws(() => parse(prefix + 'é'.repeat(262144)), /512/);
  assert.throws(() => parse(start + 'x: ' + '['.repeat(50000)), /deep/);
  assert.throws(() => parse(start + 'x: [' + '0,'.repeat(18000) + ']'), /values/);
  assert.throws(() => parse(start + '# hi\n'.repeat(36000)), /tokens/);
});
