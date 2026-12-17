import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/card.js';
import '../js/sample.js';
import '../js/dialogue.js';
const { format, parse, prepare, result } = Dialogue;
test('canonical examples and alternate starters round trip through the guided composer', () => {
  const sample = exampleCard().data.mes_example;
  assert.equal(format(parse(sample)), sample);
  for (const first of ['char', 'user']) {
    for (let n = 1; n <= 50; n++) {
      const lines = Array.from({ length: n }, (_, i) => 'Δ ' + i + ' *waits*\n\n{{char}} sees {{user}}.');
      const scene = { first, lines };
      const next = { first: 'char', lines: ['Hi {{user}}.'] };
      const formatted = format([scene, next]);
      assert.equal(formatted.split('<START>').length, 3);
      const labels = [...formatted.matchAll(/^\{\{(user|char)\}\}: /gm)].map((m) => m[1]);
      assert.deepEqual(labels, [
        ...lines.map((_, i) => ((i % 2 === 0) === (first === 'user') ? 'user' : 'char')),
        'char',
      ]);
      assert.deepEqual(parse(formatted), [scene, next]);
    }
  }
});
test('paste recognizes explicit aliases and Unicode names, preserves literal markup and paragraph breaks', () => {
  const source =
    '你: Quoi?\r\nMaría 🌙: <em>Hello</em> {{user}}\r\n\r\n*looks up*\r\n<start>\r\nAssistant: https://example.org/';
  const opts = { name: 'María 🌙', reader: '你' };
  const expected =
    '<START>\n{{user}}: Quoi?\n{{char}}: <em>Hello</em> {{user}}\n\n*looks up*\n<START>\n{{char}}: https://example.org/';
  assert.equal(format(parse(source, opts)), expected);
  assert.equal(prepare('User: Hi\nBot: Morning', 'Mika').reformat, true);
  assert.equal(prepare(expected, 'Mika').reformat, false);
  assert.equal(prepare('', 'Mika').scenes[0].lines.length, 2);
});
test('unsupported originals remain byte-for-byte prefixes unless replacement is confirmed', () => {
  const additional = [{ first: 'char', lines: ['Welcome.'] }];
  const canonical = '<START>\n{{char}}: Welcome.';
  for (const raw of [
    'Narrator: yes\nGuest: no',
    'A line without speaker\r\n',
    '<START>\n',
    'You: Hey\nYou: Again',
    'User: Hi\nThird party: hello',
    'User: Inline <START> split',
  ]) {
    assert.ok(prepare(raw, 'Alice').issue);
    assert.equal(result(raw, additional, 'append'), raw + (raw.endsWith('\n') ? '' : '\n') + canonical);
    assert.throws(() => result(raw, additional, 'replace'), /confirm/);
    assert.equal(result(raw, additional, 'replace', true), canonical);
  }
  assert.throws(() => result('test', additional, 'other'), /Choose/);
});
test('reject ambiguous speaker names, missing turns, nested headings and marker injection', () => {
  assert.throws(() => parse('User: Hey\nGuest #2: Who are you?'), /recognized speaker/);
  assert.throws(() => parse('User: Hey\n🎈: Who are you?'), /recognized speaker/);
  assert.equal(parse('User: Time?\n09:30 sharp.')[0].lines[0], 'Time?\n09:30 sharp.');
  for (const text of ['', '<START>\n<START>\nYou: Hi', 'You:   ', 'You: Hi\n{{char}}:'])
    assert.throws(() => parse(text));
  assert.throws(() => parse('User: No', { name: 'User' }), /either/);
  assert.throws(() => parse('Mira: No', { name: 'Mira', reader: 'mira' }), /either/);
  assert.equal(parse('{{user}}: Yes', { name: 'User' })[0].first, 'user');
  for (const text of ['', '   ', 'Hi.\n{{char}}: bye', '{{USER}}: code', '<start> Extra'])
    assert.throws(() => format([{ first: 'char', lines: [text] }]));
});
test('composer limits reject oversized pastes, scenes and turn counts without truncating the text', () => {
  const scene = { first: 'char', lines: ['Hello'] };
  assert.throws(() => parse('y'.repeat(131073)), /131,072/);
  assert.throws(() => format([{ first: 'char', lines: ['y'.repeat(131072)] }]), /131,072/);
  assert.throws(() => parse('<START>\nUser: Hi\n'.repeat(81)), /80/);
  assert.throws(() => parse('User: Hi\nChar: Hello\n'.repeat(26)), /50/);
  assert.equal(parse(('<START>\n' + 'User: Hi\nChar: Hello\n'.repeat(16)).repeat(16)).length, 16);
  assert.throws(() => parse(('<START>\n' + 'User: Hi\nChar: Hello\n'.repeat(16)).repeat(17)), /512/);
  assert.throws(() => result('x'.repeat(131072), [scene], 'append'), /131,072/);
});
