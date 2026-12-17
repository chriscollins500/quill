// node tests/groups.mjs [--record]. No account, credentials or model required.
import { compareCards, st } from './runtime.mjs';
import { probeGroup } from './group-probe.mjs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const sha = (data) => createHash('sha256').update(data).digest('hex');
const hashFile = (file) => sha(fs.readFileSync(file));
const names = ['Mira', 'Oren', 'Nilo'];
const data = names.map((name, i) => ({
  name,
  nickname: ['Northwind', 'Southwind', 'Eastwind'][i],
  description: '{{char}} carries the ' + ['bronze', 'silver', 'ivory'][i] + ' astrolabe.',
  personality: ['Talks quickly.', 'Asks careful questions.', 'Listens patiently.'][i],
  scenario: '{{user}} finds {{char}} by the ' + ['library', 'fountain', 'chapel'][i] + '.',
  mes_example: '<START>\n{{user}}: Your sign?\n{{char}}: ' + ['A lantern.', 'A candle.', 'A torch.'][i],
  first_mes: '{{char}} welcomes {{user}} upstairs.',
  alternate_greetings: ['{{char}} welcomes {{user}} downstairs.'],
  group_only_greetings: ['This V3 group opening belongs to ' + name + '.'],
  system_prompt: 'Write as {{char}}. Members ({{group}}). Unmuted ({{groupNotMuted}}).',
  post_history_instructions: 'Give {{char}} the final word.',
  creator: 'Stargazers',
  creator_notes: 'Quill group check.',
  character_version: '1.0',
  tags: ['Phases'],
  creation_date: 1755000000,
  modification_date: 0,
  extensions: {
    world: '',
    fav: false,
    talkativeness: [1, 0.35, 0][i],
    depth_prompt: {
      prompt: '{{char}} remembers ' + ['ruby', 'jade', 'opal'][i] + '.',
      depth: i + 1,
      role: ['user', 'system', 'assistant'][i],
    },
    custom: { order: i, missing: null, extra: [false, 0] },
  },
}));

const tests = [
  { id: 'swap', speakers: [0, 1, 2] },
  { id: 'join', mode: 'APPEND', speakers: [0, 1, 2] },
  { id: 'join-exclude-muted', mode: 'APPEND', muted: [2], speakers: [0, 1] },
  { id: 'join-include-muted', mode: 'APPEND_DISABLED', muted: [2], speakers: [0, 1] },
  { id: 'natural-high', strategy: 'NATURAL', speakers: [0] },
  { id: 'natural-low', strategy: 'NATURAL', roll: 0.25, speakers: [1, 0] },
  { id: 'natural-exact', strategy: 'NATURAL', roll: 0.35, speakers: [0, 1] },
  { id: 'natural-mention', strategy: 'NATURAL', input: 'Nilo, who goes first?', speakers: [2, 0] },
  {
    id: 'natural-muted-mention',
    strategy: 'NATURAL',
    input: 'Nilo, who goes first?',
    muted: [2],
    speakers: [0],
  },
  { id: 'natural-quiet-fallback', strategy: 'NATURAL', muted: [0, 1], speakers: [2] },
  { id: 'pooled-turn', strategy: 'POOLED', speakers: [2] },
  { id: 'pooled-muted', strategy: 'POOLED', muted: [2], speakers: [1] },
  { id: 'manual-random', strategy: 'MANUAL', automatic: true, roll: 0.25, speakers: [1] },
  { id: 'manual-forced', strategy: 'MANUAL', force: 2, speakers: [2] },
  {
    id: 'chat-overrides',
    strategy: 'MANUAL',
    mode: 'APPEND',
    force: 0,
    speakers: [0],
    overrides: {
      scenario: '{{user}} returns to the planetarium.',
      mes_example: '<START>\n{{user}}: A new sign?\n{{char}}: A compass.',
      system_prompt: 'A local instruction for {{char}}.',
    },
  },
  {
    id: 'manual-user-message',
    strategy: 'MANUAL',
    input: 'Mira, wait here.',
    waitForManual: true,
    speakers: [],
  },
].map((test) => ({
  mode: 'SWAP',
  strategy: 'LIST',
  input: 'Who goes first?',
  muted: [],
  roll: 0.75,
  ...test,
}));
const summary = (item) => ({
  id: item.id,
  turns: item.turns.map(({ speaker, messages }) => ({
    speaker,
    count: messages.length,
    sha256: sha(JSON.stringify(messages)),
  })),
});
const text = (template, card) => template.replaceAll('{{user}}', 'Ari').replaceAll('{{char}}', card.name);
function verify(item, test) {
  const { id, turns } = item;
  assert.equal(id, test.id);
  assert.deepEqual(
    turns.map((t) => t.speaker),
    test.speakers.map((i) => names[i]),
    id + ' speaker order'
  );
  for (const { speaker, messages } of turns) {
    const msg = (needle, present = true, role) => {
      const matching = messages.filter((m) => m.content.includes(needle));
      const label = id + ' speaking as ' + speaker + ' for ' + needle;
      assert.equal(matching.length, Number(present), label);
      if (present && role) assert.equal(matching[0].role, role, label);
    };
    const active = names.filter((_, i) => !test.muted.includes(i));
    msg(test.input, true, 'user');
    msg(
      'Members (' + names.join(', ') + '). Unmuted (' + active.join(', ') + ').',
      !test.overrides,
      'system'
    );
    msg('Ari returns to the planetarium.', !!test.overrides, 'system');
    msg(speaker + ': A compass.', !!test.overrides, 'system');
    msg('A local instruction for ' + speaker + '.', !!test.overrides, 'system');
    msg('[Write the next reply only as ' + speaker + '.]', true, 'system');
    for (const [i, card] of data.entries()) {
      const own = card.name === speaker;
      const included =
        test.mode === 'SWAP' ? own : test.mode === 'APPEND_DISABLED' || active.includes(card.name);
      const note = card.extensions.depth_prompt;
      msg(text(card.description, card), included, 'system');
      msg(text(card.personality, card), included, 'system');
      msg(text(card.scenario, card), included && !test.overrides, 'system');
      msg(card.name + ': ' + card.mes_example.split('{{char}}: ')[1], included && !test.overrides, 'system');
      msg(text(note.prompt, card), included && active.includes(card.name), note.role);
      if (included && active.includes(card.name)) {
        const noteAt = messages.findIndex((m) => m.content.includes(text(note.prompt, card)));
        const toInput = messages.slice(
          noteAt + 1,
          messages.findIndex((m) => m.role === 'user' && m.content === test.input) + 1
        );
        assert.equal(
          toInput.filter((m) => m.content.includes('welcomes Ari') || m.content === test.input).length,
          note.depth,
          id + ' depth ' + card.name
        );
      }
      msg('Write as ' + card.name + '.', own && !test.overrides, 'system');
      msg(text(card.post_history_instructions, card), own, 'system');
      msg(card.name + ': ' + text(card.alternate_greetings[0], card), true, 'assistant');
      msg(text(card.first_mes, card), false);
      for (const excluded of [card.nickname, card.creator_notes, card.group_only_greetings[0]])
        msg(excluded, false);
    }
  }
}
const report = path.resolve(import.meta.dirname, '../docs/groups.json');
if (process.argv.includes('--record')) {
  assert.equal(fs.realpathSync(path.dirname(report)), path.dirname(report));
  assert(!fs.existsSync(report), 'Results already recorded. Omit --record for verification.');
}
const {
  results: run,
  sha256,
  chrome,
  version,
} = await compareCards(data, async (page, indices, phase) => {
  const failures = [];
  page.on('pageerror', (e) => failures.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.includes('/generate')) failures.push('Model request attempted');
  });
  const response = await page.evaluate(probeGroup, { indices, tests });
  assert.deepEqual(failures, []);
  if (process.env.GROUP_DEBUG) {
    console.log(
      phase,
      response.openings,
      response.loaded,
      response.results.map((r) => [r.id, r.turns.map((t) => t.speaker)])
    );
    for (const r of response.results.filter((r) => process.env.GROUP_DEBUG.split(',').includes(r.id)))
      console.log(r.id, JSON.stringify(r.turns[0], null, 2));
  }
  return response;
});
const opening = (alternate = false) =>
  data.map((d, i) => [d.name, text(alternate ? d.alternate_greetings[0] : d.first_mes, d), i]);
assert.deepEqual(
  run.openings,
  [opening(), opening(true), opening(true)],
  'group primary, alternate and persisted greetings'
);
assert.deepEqual(
  run.loaded,
  data.map((d) => ({
    name: d.name,
    talkativeness: d.extensions.talkativeness,
    stored: d.extensions.talkativeness,
    greetings: d.group_only_greetings,
    nickname: d.nickname,
  }))
);
assert.equal(run.results.length, tests.length);
for (const [i, item] of run.results.entries()) {
  verify(item, tests[i]);
  console.log('PASS', item.id, item.turns.map((t) => t.speaker).join(', ') || 'no speaker');
}
// If a native setting changes in both imports, semantic controls must catch it.
const altered = structuredClone(run.results[0]);
altered.turns[0].messages = altered.turns[0].messages.filter((m) => !m.content.includes(data[0].personality));
assert.throws(() => verify(altered, tests[0]), /Talks quickly/);
const wrongSpeaker = structuredClone(run.results[4]);
wrongSpeaker.turns[0].speaker = names[2];
assert.throws(() => verify(wrongSpeaker, tests[4]), /speaker order/);
const evidence = {
  command: 'node tests/groups.mjs',
  node: process.version,
  chrome,
  version,
  sha256: {
    ...sha256,
    test: hashFile(import.meta.filename),
    probe: hashFile(path.resolve(import.meta.dirname, 'group-probe.mjs')),
    nativeGroup: hashFile(path.join(st, 'public/scripts/group-chats.js')),
  },
  openings: run.openings,
  stored: run.loaded,
  inputs: tests,
  identicalPrompts: run.results.map(summary),
  rejected: ['missing personality', 'unexpected speaker'],
};
console.log(
  'PASS',
  tests.length,
  'paired group conditions,',
  run.results.reduce((n, r) => n + r.turns.length, 0),
  'equal per-speaker prompts'
);
if (process.argv.includes('--record'))
  fs.writeFileSync(report, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
