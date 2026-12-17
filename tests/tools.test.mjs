import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../js/card.js';
import '../js/sample.js';
import '../js/proof.js';
import '../js/tools.js';
const key = (p) => JSON.stringify(p.path);
const choose = (plan) => new Set(plan.map(key));

test('literal matches protect syntax, support translations and preserve every unselected field', () => {
  const card = exampleCard();
  const d = card.data;
  d.description = '🌀 Vale Vales vale {{Vale}} {{if::{{Vale}}}} <Vale> `Vale` https://example.org/Vale';
  d.creator_notes_multilingual = { fr: 'Vale', en: 'Vale' };
  d.group_only_greetings = ['The Vale'];
  d.character_book.entries[0].keys = ['Vale', '/Vale/i'];
  d.character_book.entries[0].content = 'Vale';
  d.extensions.regex_scripts = [
    {
      id: 'x',
      scriptName: 'Vale',
      placement: [2],
      findRegex: '/Vale/',
      replaceString: 'Vale',
      disabled: true,
      trimStrings: [],
    },
  ];
  const old = structuredClone(card);
  const plan = CardTools.find(card, 'Vale', '$&', false, true);
  const chosen = choose(plan.filter((x) => x.label !== 'Group greeting 1'));
  const out = CardTools.apply(card, plan, chosen);
  assert.equal(
    out.data.description,
    '🌀 $& Vales $& {{Vale}} {{if::{{Vale}}}} <Vale> `Vale` https://example.org/Vale'
  );
  assert.deepEqual(out.data.creator_notes_multilingual, { fr: '$&', en: '$&' });
  assert.deepEqual(out.data.group_only_greetings, d.group_only_greetings);
  assert.deepEqual(out.data.character_book.entries[0].keys, d.character_book.entries[0].keys);
  assert.deepEqual(out.data.extensions, d.extensions);
  assert.equal(out.data.character_book.entries[0].content, '$&');
  assert.deepEqual(card, old);
  assert.equal(CardTools.find(card, 'Vale', 'X', true, true)[0].hits, 1);
  assert.deepEqual(CardTools.find(card, '{{Vale}}', 'X'), []);
});
test('empty replacement, punctuation, exact case and placeholders are literal and bounded', () => {
  const card = exampleCard();
  card.data.description = '[a]+ [a]+';
  let plan = CardTools.find(card, '[a]+', '{{user}}');
  assert.equal(CardTools.apply(card, plan, choose(plan)).data.description, '{{user}} {{user}}');
  plan = CardTools.find(card, '[a]+', '');
  assert.equal(CardTools.apply(card, plan, choose(plan)).data.description, ' ');
  card.data.description = 'x'.repeat(20001);
  assert.throws(() => CardTools.find(card, 'x', 'q'), /Too many/);
  card.data.description = 'x {{user}}';
  assert.throws(() => CardTools.find(card, 'x', '{{'), /protected/);
});
test('field comparison includes differences at the far end of text, distinguishes zero and absence, and excludes attachments', () => {
  const card = exampleCard(),
    draft = structuredClone(card);
  card.data.extensions.custom = { a: false };
  draft.data.extensions.talkativeness = 0;
  draft.data.assets = [{ name: 'main', ext: 'png', uri: 'ccdefault:', type: 'icon' }];
  draft.data.scenario += 'Long addition'.repeat(300);
  draft.data.extensions.sd_character_prompt = null;
  const plan = CardTools.compare(card, draft);
  assert(plan.some((x) => x.label === 'Asset references' && !x.allowed));
  assert(plan.some((x) => x.label === 'Other extensions' && !x.allowed));
  assert.throws(() => CardTools.apply(card, plan, choose(plan)), /out of date/);
  const chosen = choose(plan.filter((x) => x.allowed));
  const out = CardTools.apply(card, plan, chosen);
  assert.equal(out.data.extensions.talkativeness, 0);
  assert.equal(out.data.extensions.sd_character_prompt, null);
  assert.equal(out.data.scenario, draft.data.scenario);
  assert(!out.data.assets);
  assert.equal(out.data.extensions.custom.a, false);
  card.data.scenario = 'later change';
  assert.throws(() => CardTools.apply(card, plan, chosen), /out of date/);
  assert.equal(card.data.extensions.talkativeness, 0.5);
});
