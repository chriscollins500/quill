// Observe both sides of a Quill export in the isolated native host. No model calls.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { compareCards, st } from './runtime.mjs';
import { probeGroup } from './group-probe.mjs';
import '../js/card.js';
import '../js/lab.js';

const input = 'Which way do we go?';
const cards = ['Mira', 'Oren'].map((name, i) => {
  const data = Cards.blank().data;
  Object.assign(data, {
    name,
    description: i ? 'A ferryman.' : 'A lighthouse keeper.',
    first_mes: i ? 'All aboard, {{user}}.' : 'Mind the steps, {{user}}.',
    scenario: i ? '{{char}} waits at the pier.' : '{{char}} lights the beacon.',
    creation_date: 1700000000,
    modification_date: 0,
  });
  data.extensions.depth_prompt = {
    prompt: i ? 'Watch the tide.' : 'Check the lamp.',
    role: i ? 'user' : 'system',
    depth: i + 1,
  };
  return data;
});
const stock = JSON.parse(readFileSync(path.join(st, 'default/content/presets/openai/Default.json'), 'utf8'));
const hidden = structuredClone(stock);
const slot = (preset, key) => preset.prompt_order.find((x) => x.character_id === 100001)
  .order.find((x) => x.identifier === key);
assert.equal(slot(stock, 'scenario').enabled, true);
slot(hidden, 'scenario').enabled = false;
const presets = { Default: stock, 'No scenario': hidden };

async function applyPreset(name) {
  const chat = await import('/scripts/openai.js');
  const select = document.getElementById('settings_preset_openai');
  const option = [...select.options].find((o) => o.text === name);
  if (!option) throw Error('Missing preset ' + name);
  select.value = option.value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await chat.getPresetApplicationPromise();
  if (chat.oai_settings.preset_settings_openai !== name) throw Error('Preset not applied');
}

async function readSettings() {
  const { promptManager } = await import('/scripts/openai.js');
  const { prompt_order, scenario_format } = promptManager.serviceSettings;
  const order = prompt_order.find((x) => Number(x.character_id) === 100001).order;
  const active = (key) => order.find((x) => x.identifier === key)?.enabled;
  return { history: active('chatHistory'), scenario: active('scenario'), scenario_format };
}

async function solo({ index, input }) {
  const a = await import('/script.js');
  if (a.main_api !== 'openai') throw Error('Expected chat completion');
  await a.selectCharacterById(String(index));
  const { name, first_mes, scenario, extensions } = a.characters[index].data;
  const stored = { name, first_mes, scenario, depth_prompt: extensions.depth_prompt };
  if (a.chat.length !== 1 || a.chat[0].is_user) throw Error('Expected a fresh opening');
  a.chat.push({
    name: a.name1, is_user: true, is_system: false, mes: input, extra: {}, send_date: Date.now(),
  });
  const captured = [];
  const record = (data, dry) => {
    if (!dry) throw Error('Unexpected live generation');
    captured.push(structuredClone(data.prompt));
  };
  a.eventSource.on(a.event_types.GENERATE_AFTER_DATA, record);
  try {
    await a.Generate('normal', {}, true);
  } finally {
    a.eventSource.removeListener(a.event_types.GENERATE_AFTER_DATA, record);
  }
  if (captured.length !== 1) throw Error('Expected one dry prompt');
  return { stored, speaker: name, messages: captured[0] };
}

async function probe(page, indices, phase) {
  const requests = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname.includes('/generate')) requests.push('generation');
  });
  const turns = [];
  for (const group of [false, true]) {
    for (const name of Object.keys(presets)) {
      await page.evaluate(applyPreset, name);
      const settings = await page.evaluate(readSettings);
      assert.deepEqual(settings, { history: true, scenario: name === 'Default', scenario_format: '{{scenario}}' });
      if (group) {
        const tests = [{ id: name, strategy: 'LIST', mode: 'SWAP', input, muted: [], roll: 0.75 }];
        const { results, openings } = await page.evaluate(probeGroup, { indices, tests });
        const expected = cards.map((d, i) => [d.name, d.first_mes.replace('{{user}}', 'Ari'), i]);
        for (const history of openings) assert.deepEqual(history, expected);
        assert.deepEqual(results[0].turns.map((t) => t.speaker), cards.map((d) => d.name));
        for (const turn of results[0].turns) turns.push({ name, group, ...turn });
      } else {
        for (const [i, index] of indices.entries()) {
          const { stored, ...turn } = await page.evaluate(solo, { index, input });
          const d = cards[i];
          assert.deepEqual(stored, {
            name: d.name, first_mes: d.first_mes, scenario: d.scenario, depth_prompt: d.extensions.depth_prompt,
          });
          turns.push({ name, group, ...turn });
        }
      }
      assert.deepEqual(await page.evaluate(readSettings), settings);
    }
  }
  assert.deepEqual(requests, []);
  console.log('PASS', phase, turns.length, 'native prompts');
  return turns;
}

const { results, version, chrome, sha256 } = await compareCards(cards, probe, {
  presets: true,
  prepare(root) {
    const dir = path.join(root, 'default-user', 'OpenAI Settings');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'No scenario.json'), JSON.stringify(hidden), { flag: 'wx' });
  },
});
console.log('SillyTavern', version, 'Chrome', chrome, 'Quill.html SHA-256', sha256.standalone);
if (process.argv.includes('--show')) console.log(JSON.stringify(results, null, 2));

// Check roles and positions independently of agreement between the two imports.
// Never infer an intentional omission just because a string was absent.
function trace({ name, group, speaker, messages }) {
  const label = [name, group ? 'Swap' : 'Solo', speaker].join(' / ');
  const active = cards.find((d) => d.name === speaker);
  const members = group ? cards : [active];
  const scenarioOn = name === 'Default';
  const summary = { preset: name, chat: group ? 'Swap' : 'Solo', speaker };
  assert(Array.isArray(messages) && messages.length, label + ' not observed');
  const first = scenarioOn ? 5 : 4; // 1-based. The first history slot follows the chat boundary.
  const question = first + members.length + 1;
  const noteIndex = question - active.extensions.depth_prompt.depth;
  function match(field, role, content, at, skip, marker = content) {
    const hits = messages.flatMap((m, i) => (m.content.includes(marker) ? [i + 1] : []));
    const context = label + ' / ' + field;
    if (skip) {
      assert.deepEqual(hits, [], context + ' should be skipped by ' + skip);
      summary[field] = 'skip ' + skip;
      return;
    }
    assert(hits.length, context + ' not observed');
    assert.deepEqual(hits, [at], context + ' location');
    assert.equal(messages[at - 1].role, role, context + ' role');
    assert.equal(messages[at - 1].content, content, context + ' expansion');
    summary[field] = at;
  }
  for (const [i, d] of members.entries()) {
    const note = d.extensions.depth_prompt;
    const other = d !== active && 'Swap';
    const states = PromptLab.inspect(d, PromptLab.parse(JSON.stringify(presets[name])));
    for (const field of ['scenario', 'opening', 'note']) {
      const predicted = states.find((s) => s.id === field);
      assert.equal(predicted.state, field === 'scenario' && !scenarioOn ? 'blocked' : 'ready', label);
    }
    match(d.name + ' scene', 'system', d.scenario.replace('{{char}}', d.name), 3,
      other || (!scenarioOn && 'preset'), d.scenario.replace('{{char}}', ''));
    match(d.name + ' note', note.role, note.prompt, noteIndex, other);
    const index = first + i;
    match(d.name + ' opening', 'assistant', (group ? d.name + ': ' : '') + d.first_mes.replace('{{user}}', 'Ari'),
      index >= noteIndex ? index + 1 : index, false, d.first_mes.split('{{user}}')[0]);
  }
  match('question', 'user', input, question);
  if (group) assert.equal(messages.at(-1).content, '[Write the next reply only as ' + speaker + '.]');
  return summary;
}

assert.equal(results.length, 8);
const rows = results.map(trace);
for (const turn of results.filter((r) => r.name === 'Default')) {
  const other = results.find((r) => r.name === 'No scenario' && r.group === turn.group && r.speaker === turn.speaker);
  assert.deepEqual(turn.messages.filter((_, i) => i !== 2), other.messages, 'Only the scenario may change');
}
const mira = results.find((r) => r.group && r.name === 'Default' && r.speaker === 'Mira');
assert.throws(() => trace({ ...mira, messages: [] }), /not observed/);
assert.throws(() => trace({ ...mira, messages: mira.messages.filter((_, i) => i !== 6) }), /Mira note not observed/);
const wrongRole = structuredClone(mira);
wrongRole.messages[6].role = 'user';
assert.throws(() => trace(wrongRole), /Mira note role/);
const leaked = structuredClone(mira);
leaked.messages.push({ role: 'user', content: cards[1].extensions.depth_prompt.prompt });
assert.throws(() => trace(leaked), /Oren note should be skipped by Swap/);
assert.throws(() => trace({ ...mira, name: 'No scenario' }), /Mira scene should be skipped by preset/);
console.table(rows);
console.log('PASS 8 prompt pairs and five negative controls');
