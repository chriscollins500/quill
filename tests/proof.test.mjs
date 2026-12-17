// Offline comparison against the very same bundled Harper WASM and English dialect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/harper.js';
import '../js/proof.js';

const { Proof } = globalThis;
const data = (description) => ({ data: { description } });
const path = ['data', 'description'];
const sentence = '🧭 {{char}} is a cartogapher. She walk to Lurvareth.';
const literals = [
  '{{if {{getvar::speling}} }}',
  '{{user}}',
  '<START>',
  '<span title="speling > typo">',
  '</span>',
  '`speling`',
  '```js\nconst speling = "wrng";\n```',
  'https://example.org/speling?q=speling',
  'http://example.org/speling',
  'www.example.org/speling',
];
const fixture = [sentence, ...literals].join('\n\n');
const settings = { dialect: 'American', words: ['Lurvareth'] };

// Keep API, option and range comparisons independent of Proof's issue projection.
async function rawHarper(text) {
  globalThis.QuillHarper();
  const engine = globalThis.createQuillLinter('American');
  try {
    await engine.setup();
    const lints = await engine.lint(text, { language: 'markdown', dedup: true });
    try {
      return lints.map((lint) => {
        const original = lint.get_problem_text();
        const span = lint.span();
        const suggestions = lint.suggestions();
        try {
          return {
            original,
            start: span.start,
            end: span.end,
            replacements: suggestions.map((s) => s.get_replacement_text()),
          };
        } finally {
          span.free();
          for (const suggestion of suggestions) suggestion.free();
        }
      });
    } finally {
      for (const lint of lints) lint.free();
    }
  } finally {
    await engine.dispose();
  }
}

function expectedErrors(issues, text) {
  for (const [original, replacement] of [
    ['cartogapher', 'cartographer'],
    ['walk', 'walks'],
  ]) {
    const i = issues.find((issue) => issue.original === original);
    assert(i, 'Missing deliberate error ' + original + ' from ' + JSON.stringify(issues));
    assert.equal(i.start, text.indexOf(original), 'UTF-16 start after emoji for ' + original);
    assert.equal(i.end, i.start + original.length);
    assert(i.replacements.includes(replacement), 'Expected ' + replacement + ' in ' + JSON.stringify(i));
  }
}

test('raw Harper and Quill find the same spelling and agreement errors after an emoji', async (t) => {
  const source = data(fixture);
  const original = structuredClone(source);
  const baseline = await rawHarper(fixture);
  const actual = await Proof.review(source, settings);
  const terms = (issues) => issues.map((i) => i.original);
  t.diagnostic(
    'Harper ' + JSON.stringify(terms(baseline)) + ' vs Quill ' + JSON.stringify(terms(actual.issues))
  );
  expectedErrors(baseline, fixture);
  expectedErrors(actual.issues, fixture);
  assert.equal(actual.checked, 1);
  assert.equal(actual.truncated, false);
  for (const i of actual.issues) {
    assert.deepEqual(i.path, path);
    assert.equal(fixture.slice(i.start, i.end), i.original);
    assert(i.end <= sentence.length, 'Reported a protected literal: ' + i.original);
    assert.notEqual(i.original, 'Lurvareth');
  }
  assert.deepEqual(source, original, 'review must leave the card intact');
  const spelling = actual.issues.find((i) => i.original === 'cartogapher');
  const edited = Proof.corrected(source, spelling, 'cartographer', fixture);
  assert.equal(edited, fixture.replace('cartogapher', 'cartographer'));
  assert.deepEqual(source, original, 'the user owns the commit');
});

test('preserve each literal, nested macro and trailing incomplete construct, including UTF-16 positions', () => {
  for (const token of [...literals, '{{if {{char}} speling', '<a title="oops >', '`unfinished speling']) {
    const prefix = '📜 This is a test. ';
    const text = prefix + token;
    const masked = Proof.protect(text);
    assert.equal(masked.text.length, text.length);
    assert.equal(masked.text.slice(0, prefix.length), prefix);
    assert.deepEqual(masked.spans, [[prefix.length, text.length]], token);
    assert.throws(
      () =>
        Proof.corrected(
          data(text),
          {
            path,
            start: prefix.length,
            end: text.length,
            original: token,
            replacements: ['x'],
          },
          'x',
          text
        ),
      /out of date|protect/i
    );
  }
});

test('stale content, machine fields, out-of-bounds offsets and unoffered edits fail closed', () => {
  const source = data('speling here');
  source.data.tags = ['speling here'];
  source.data.extensions = { regex_scripts: [{ findRegex: 'speling here' }] };
  const original = structuredClone(source);
  const before = source.data.description;
  const issue = { path, start: 0, end: 7, original: 'speling', replacements: ['spelling'] };
  const apply = (patch, replacement = 'spelling', snapshot = before) =>
    Proof.corrected(source, { ...issue, ...patch }, replacement, snapshot);
  assert.equal(apply({}), 'spelling here');
  for (const badPath of [
    ['data', 'tags', 0],
    ['data', 'extensions', 'regex_scripts', 0, 'findRegex'],
    ['data', 'constructor'],
    ['__proto__'],
    [],
    'data.description',
  ])
    assert.throws(() => apply({ path: badPath }), /field/i);
  const wrong = [
    { start: -1 },
    { start: 0, end: -1 },
    { start: 0.5 },
    { end: Infinity },
    { end: before.length + 1 },
    { start: 5, end: 5, original: '' },
    { original: 'SPeLing' },
  ];
  for (const patch of wrong) assert.throws(() => apply(patch), /out of date/i);
  assert.throws(() => apply({}, 'invented'), /out of date/i);
  assert.throws(() => apply({}, 'spelling', 'speling there'), /out of date/i);
  // Strings also implement .includes(), and Array.includes(null) can otherwise allow "null".
  assert.throws(() => apply({ replacements: 'spellings' }), /out of date|replacement|suggestion/i);
  assert.throws(() => apply({ replacements: [null] }, null), /out of date|replacement|suggestion/i);
  for (const token of ['{{setvar::x::y}}', '<START>', '`payload`', 'https://example.org']) {
    assert.throws(() => apply({ replacements: [token] }, token), /protected/i);
  }
  assert.deepEqual(source, original);
});

test('roleplay examples and English prose are checked, machine fields and other languages stay out', async () => {
  const sample = '<START>\n{{user}}: Where is the map?\n{{char}}: *She turns.* “I am a cartogapher.”';
  const skip = 'speling';
  const card = {
    data: {
      name: 'Mira',
      creator: 'Maker',
      nickname: 'Mi',
      tags: [skip],
      source: [skip],
      character_version: skip,
      assets: [{ type: skip, name: skip, ext: skip, uri: skip }],
      description: 'A guide.',
      personality: 'Kind.',
      scenario: 'A town.',
      first_mes: 'Hello.',
      mes_example: sample,
      system_prompt: 'Stay kind.',
      post_history_instructions: 'Be brief.',
      creator_notes: 'A guide.',
      creator_notes_multilingual: { en: 'English.', fr: skip, ja: skip },
      alternate_greetings: ['Good morning.'],
      group_only_greetings: ['Welcome.'],
      extensions: {
        depth_prompt: { prompt: 'A reminder.' },
        world: skip,
        sd_character_prompt: { positive: skip },
        regex_scripts: [{ findRegex: skip, replaceString: skip }],
        custom: { story: skip },
      },
      character_book: {
        name: skip,
        description: 'The old town.',
        entries: [
          { comment: 'Location', keys: [skip], secondary_keys: [skip], content: 'A cartogapher lives here.' },
        ],
      },
    },
  };
  const expected = [
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'system_prompt',
    'post_history_instructions',
    'creator_notes',
    'alternate_greetings.0',
    'group_only_greetings.0',
    'extensions.depth_prompt.prompt',
    'creator_notes_multilingual.en',
    'character_book.description',
    'character_book.entries.0.content',
  ];
  const { entries, truncated } = Proof.project(card);
  assert.equal(truncated, false);
  assert.deepEqual(entries.map((item) => item.path.slice(1).join('.')).sort(), expected.sort());
  const report = await Proof.review(card);
  assert.equal(report.checked, expected.length);
  assert(!report.issues.some((i) => i.original === skip));
  for (const field of ['mes_example', 'character_book.entries.0.content']) {
    const i = report.issues.find((i) => i.path.slice(1).join('.') === field && i.original === 'cartogapher');
    assert(i, field + ' ' + JSON.stringify(report.issues));
    const snapshot = i.path.reduce((parent, key) => parent[key], card);
    assert.equal(
      Proof.corrected(card, i, 'cartographer', snapshot),
      snapshot.replace('cartogapher', 'cartographer')
    );
  }
  const scoped = await Proof.review(card, { only: ['data', 'mes_example'] });
  assert.equal(scoped.checked, 1);
  assert(scoped.issues.every((i) => i.path[1] === 'mes_example'));
  const denied = await Proof.review(card, { only: ['data', 'tags', 0] });
  assert.deepEqual(denied, { checked: 0, truncated: false, issues: [] });
});

test('custom terms and fictional names stay scoped to a single scan', async () => {
  const card = data('I live in Lurvareth.');
  const flagged = (report) => report.issues.some((i) => i.original === 'Lurvareth');
  assert(flagged(await Proof.review(card)));
  assert(!flagged(await Proof.review(card, settings)));
  const named = structuredClone(card);
  named.data.name = 'Lurvareth';
  assert(!flagged(await Proof.review(named)));
  const lore = structuredClone(card);
  lore.data.character_book = { entries: [{ keys: ['Lurvareth'] }] };
  assert(!flagged(await Proof.review(lore)));
  assert(flagged(await Proof.review(card)), 'dictionary leaked into the next review');
});

test('field, text, issue and option budgets are explicit', async () => {
  const project = (list) => Proof.project({ data: { alternate_greetings: list } });
  const full = project(Array(8).fill('x'.repeat(16384)));
  assert.equal(full.truncated, false);
  assert.equal(full.entries.length, 8);
  assert(project([...full.entries.map((i) => i.text), 'y']).truncated);
  const many = project(Array(513).fill('Hello.'));
  assert.equal(many.entries.length, 512);
  assert(many.truncated);
  const oversized = await Proof.review(data('x'.repeat(16385)));
  assert.deepEqual(oversized, { checked: 0, truncated: true, issues: [] });
  const noisy = await Proof.review({ data: { alternate_greetings: Array(110).fill('I am a cartogapher.') } });
  assert.equal(noisy.issues.length, 100);
  assert(noisy.truncated);
  await assert.rejects(Proof.review(data(sentence), { dialect: 'Unknown' }), /dialect/);
  for (const words of [['x'.repeat(65)], [{}], 'oops', Array(501).fill('name')])
    await assert.rejects(Proof.review(data(sentence), { words }), /dictionary/);
});
