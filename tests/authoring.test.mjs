import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/card.js';
import '../js/codec.js';
import '../js/package.js';
import '../js/sample.js';

test('macro hints allow nested substitutions, scoped macros, literal braces and escaped delimiters', () => {
  const valid = [
    '',
    '{{char}}{{user}}\r\n{{{char}}}',
    '{{if {{getvar::ready}}}}Hi, {{user}}!{{else}}Wait.{{/if}}',
    '{{setvar::x::{{reverse::pre-{ {{user}} }-post}}}}',
    '{{random::{{char}}::{{user}}::{{getvar::last}}}}',
    'Custom extension {{>other_filter::value|upper}}',
    'Plain JSON {"identity":{"age":28}}',
    '\\{\\{example\\}\\} and \\{{example}}',
    '\\{{ and \\}}',
    '\\\\{{user}} and \\{{unfinished',
    'Text \x60{{unfinished\x60 and \x60\x60}}\x60\x60',
    '\x60\x60\x60js\nconst x = "{{";\n\x60\x60\x60\n{{char}}',
    '  ~~~md\n}} {{ {{\n  ~~~\n{{user}}',
    '~~~md\n{{missing',
    '{{fn::'.repeat(64) + 'x' + '}}'.repeat(64),
  ];
  for (const text of valid) assert.equal(Cards.macroIssue(text), '', text);
});

test('unmatched delimiters identify a line without including private text and stop at the nesting limit', () => {
  for (const [text, expected] of [
    ['One\nTwo\n{{private', /close.*line 3/i],
    ['\x60{{\x60\n{{unknown::{{char}}', /close.*line 2/i],
    ['Hello\nuser}} {{char}}', /extra.*line 2/i],
    ['\x60\x60\x60\n{{\n\x60\x60\x60\n}}', /extra.*line 4/i],
    ['{{name\\}}', /close.*line 1/i],
    ['\\\\{{private', /close.*line 1/i],
    ['{{arg::'.repeat(65000), /64 levels/],
  ]) {
    const hint = Cards.macroIssue(text);
    assert.match(hint, expected);
    assert(!hint.includes('private') && hint.length < 110);
  }
});

test('card validation warns about empty or repeated greetings, leaves intentional variants and bytes intact', async () => {
  const card = exampleCard();
  const d = card.data;
  d.first_mes = 'How are you?';
  d.alternate_greetings = [' How are you?\n', 'Hello\r\nfriend', 'Hello\nfriend', ' \n ', 'how are you?'];
  d.group_only_greetings = ['Welcome all.', 'Welcome all. ', '', 'Hello\nfriend', 'How  are you?'];
  const before = structuredClone(card);
  const { errors, warnings } = Cards.validate(card);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, [
    'Alternate greeting 1 repeats the first message.',
    'Alternate greeting 3 repeats alternate greeting 2.',
    'Alternate greeting 4 is empty.',
    'Group greeting 2 repeats group greeting 1.',
    'Group greeting 3 is empty.',
    'Group greeting 4 repeats alternate greeting 2.',
  ]);
  const bytes = await CardIO.export({ card }, 'json');
  const restored = Cards.parse(new TextDecoder().decode(bytes));
  for (const key of ['first_mes', 'alternate_greetings', 'group_only_greetings'])
    assert.deepEqual(restored.data[key], d[key]);
  assert.deepEqual(card, before);
});

test('card validation checks prose field boundaries without interpreting machine data', () => {
  const card = exampleCard();
  const d = card.data;
  d.character_book.entries[0].keys.push('{{ignored');
  d.extensions.private = { example: '}}' };
  d.source = ['{{ignored'];
  d.tags.push('}}');
  assert.deepEqual(Cards.validate(card).warnings, []);
  for (const key of [
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'system_prompt',
    'post_history_instructions',
    'creator_notes',
  ])
    d[key] = '{{bad';
  d.extensions.depth_prompt.prompt = '}}';
  d.alternate_greetings = ['Hi {{user'];
  d.group_only_greetings = ['Welcome }}'];
  d.creator_notes_multilingual = { en: '{{bad', fr: '{{char}} arrive.' };
  d.character_book.description = 'An unfinished {{tag';
  d.character_book.entries[0].content = 'The map {{';
  const { errors, warnings } = Cards.validate(card);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 14);
  for (const label of [
    'Description',
    'Personality',
    'Scenario',
    'First message',
    'Example dialogue',
    'System prompt',
    'Post-history instructions',
    'Creator notes',
    'Character’s note',
    'Alternate greeting 1',
    'Group greeting 1',
    'Creator notes · en',
    'Lorebook description',
    'Lore entry 1',
  ])
    assert(
      warnings.some((m) => m.startsWith(label) && m.includes('line 1')),
      label
    );
});

test('warnings are bounded and older card formats retain validation behavior', () => {
  const card = exampleCard();
  card.data.group_only_greetings = [...Array(20).fill(''), 'One welcome'];
  assert.equal(Cards.validate(card).warnings.at(-1), 'Group greeting 20 is empty.');
  card.data.group_only_greetings = Array(20000).fill('');
  const { errors, warnings } = Cards.validate(card);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 20);
  assert.match(warnings.at(-1), /more warnings/i);
  assert.deepEqual(Cards.validate(Cards.serialize(card, 2)).warnings, []);
  const flat = {
    name: 'Echo',
    description: '{{missing',
    personality: '',
    scenario: '',
    first_mes: 'Hey',
    mes_example: '',
    character_book: { entries: 'ignore' },
    alternate_greetings: 42,
  };
  assert.equal(Cards.validate(flat).warnings.length, 1);
});
