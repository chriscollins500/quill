import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../js/card.js';
import '../js/lab.js';

const fixture = {
  first_mes: 'Hi',
  description: 'A spy',
  personality: 'Quick',
  scenario: 'Overseas',
  system_prompt: 'Calm',
  post_history_instructions: 'Ask for news.',
  mes_example: '<START>\n{{char}}: Yes.',
  extensions: { depth_prompt: { prompt: 'Weather', depth: 1, role: 'user' } },
  character_book: {
    entries: [
      { enabled: true, content: 'Old city', position: 'before_char' },
      { enabled: true, content: 'Grove' },
    ],
  },
};
const slot = (preset, id, options) => PromptLab.inspect(fixture, preset, options).find((v) => v.id === id);
const context = (story_string) => PromptLab.parse(JSON.stringify({ story_string }));
const chat = (entries, defs = [], other = {}) =>
  PromptLab.parse(
    JSON.stringify({
      prompts: defs,
      prompt_order: [
        {
          character_id: 100001,
          order: Object.entries(entries).map(([identifier, enabled]) => ({ identifier, enabled })),
        },
      ],
      ...other,
    })
  );
test('inspector distinguishes rendered fields from guards and comments without executing a template', () => {
  const original = structuredClone(fixture);
  const preset = context(
    '{{#if personality}}{{/if}}{{! {{scenario}} }}{{ description }}{{loreBefore}}{{wiAfter}}{{{system}}}'
  );
  assert.equal(slot(preset, 'personality').state, 'blocked');
  assert.equal(slot(preset, 'scenario').state, 'blocked');
  assert.equal(slot(preset, 'description').state, 'ready');
  for (const id of ['before', 'after', 'system', 'post']) assert.equal(slot(preset, id).state, 'ready');
  assert.equal(slot(context('{{#if persona}}{{description}}{{/if}}'), 'description').state, 'review');
  for (const text of [
    '{{#if test}}',
    '{{{missing',
    '{{#unless name}}{{description}}{{/unless}}',
    '{{> unsafe}}',
    '{{#if a}}'.repeat(66),
  ])
    assert.equal(slot(context(text), 'description').state, 'review');
  assert.equal(slot(context('{{mesExamples}}'), 'examples', { examples: false }).state, 'review');
  assert.equal(slot(context('{{system}}'), 'post', { enabled: false }).state, 'blocked');
  assert.equal(slot(context(''), 'post', { preferAfter: false }).state, 'blocked');
  assert.equal(slot(undefined, 'post', { enabled: false }).state, 'ready');
  assert.deepEqual(fixture, original);
});
test('chat settings honor disabled markers, override locks, history, unusual formats and normal triggers', () => {
  const p = chat(
    {
      charDescription: false,
      charPersonality: true,
      scenario: true,
      main: true,
      chatHistory: false,
      dialogueExamples: true,
      jailbreak: true,
    },
    [
      { identifier: 'main', forbid_overrides: true },
      { identifier: 'dialogueExamples', injection_trigger: ['quiet'] },
      { identifier: 'jailbreak', injection_trigger: ['normal'] },
    ],
    { personality_format: 'omitted', scenario_format: '' }
  );
  for (const id of ['opening', 'description', 'system', 'examples', 'note'])
    assert.equal(slot(p, id).state, 'blocked', id);
  for (const id of ['personality', 'before', 'after']) assert.equal(slot(p, id).state, 'review');
  for (const id of ['post', 'scenario']) assert.equal(slot(p, id).state, 'ready');
  assert.equal(slot(p, 'post', { preferAfter: false }).state, 'blocked');
  assert.equal(slot(chat({ main: true }), 'post').state, 'blocked');
  assert.equal(
    slot(chat({ jailbreak: true }, [{ identifier: 'jailbreak', forbid_overrides: true }]), 'post').state,
    'blocked'
  );
  assert.equal(
    slot(chat({ main: true }, [{ identifier: 'main', injection_position: 1 }]), 'system').state,
    'review'
  );
});
test('inspector rejects malformed, ambiguous and oversized input without exposing preset content', () => {
  for (const bad of [
    null,
    {},
    [],
    { name: 'Wrong', input_sequence: 'x' },
    { prompt_order: [], prompts: [] },
    { story_string: '', prompt_order: [] },
    { story_string: 'a'.repeat(65537) },
  ])
    assert.throws(() => PromptLab.parse(JSON.stringify(bad)), Error);
  assert.throws(() => PromptLab.parse('{"story_string":"{{description}}","__proto__": {}}'), /safely/);
  assert.throws(() => PromptLab.parse('a'.repeat(2 * 1024 * 1024 + 1)), /2 MiB/);
  assert.throws(() => chat({ main: true }, [{ identifier: 'main' }, { identifier: 'main' }]), /Duplicate/);
  assert.throws(() => chat({ main: 'true' }), /invalid/);
  const p = chat({ main: true }, [{ identifier: 'main', content: 'unused' }], { proxy_password: 'SECRET' });
  assert(!JSON.stringify(p).includes('SECRET'));
  assert(!Object.hasOwn(p.definitions.get('main'), 'content'));
});
test('inspector accepts a master Advanced Formatting export, reads the context alone and rejects ambiguous sources', () => {
  const preset = PromptLab.parse(
    JSON.stringify({ context: { story_string: '{{description}}' }, instruct: { name: 'custom' } })
  );
  assert.equal(slot(preset, 'description').state, 'ready');
  assert.equal(slot(preset, 'scenario').state, 'blocked');
  assert.throws(
    () => PromptLab.parse(JSON.stringify({ context: { story_string: '' }, story_string: '{{name}}' })),
    /combines/
  );
});
