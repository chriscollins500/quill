// Compare static Prompt Manager gates against real one-turn dry runs, with no model calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import '../js/card.js';
import '../js/lab.js';
import { st, withSession } from './session.mjs';
const { write } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')));
const card = Cards.blank(),
  d = card.data;
Object.assign(d, {
  name: 'Inspector fixture',
  first_mes: 'Blue shell',
  description: 'Linden roots',
  personality: 'Steady hand',
  scenario: 'Mountain shadow',
  mes_example: '<START>\n{{user}}: Green lamp\n{{char}}: Bronze urn',
  system_prompt: 'Five bells',
  post_history_instructions: 'Coral sand',
});
Object.assign(d.extensions.depth_prompt, { prompt: 'Silent pine', role: 'system', depth: 1 });
const marks = {
  description: d.description,
  personality: d.personality,
  scenario: d.scenario,
  examples: 'Bronze urn',
  opening: d.first_mes,
  system: d.system_prompt,
  post: d.post_history_instructions,
  note: d.extensions.depth_prompt.prompt,
};
const png = write(readFileSync(path.join(st, 'default/content/user-default.png')), JSON.stringify(card));
const cases = [
  ['default', null],
  ...[
    'charDescription',
    'charPersonality',
    'scenario',
    'chatHistory',
    'dialogueExamples',
    'main',
    'jailbreak',
  ].map((key) => ['disable', key]),
  ['forbid', 'main'],
  ['forbid', 'jailbreak'],
  ['quiet', 'jailbreak'],
  ['quiet', 'dialogueExamples'],
  ['restored', null],
];
const outputs = await withSession(
  async (page) =>
    page.evaluate(
      async ({ bytes, cases }) => {
        const a = await import('/script.js'),
          chat = await import('/scripts/openai.js');
        const form = new FormData();
        form.append('avatar', new File([Uint8Array.fromBase64(bytes)], 'lab.png', { type: 'image/png' }));
        form.append('file_type', 'png');
        form.append('user_name', a.name1);
        const r = await fetch('/api/characters/import', {
          method: 'POST',
          body: form,
          headers: a.getRequestHeaders({ omitContentType: true }),
        });
        if (!r.ok) throw Error('Could not import controlled fixture.');
        const name = (await r.json()).file_name + '.png';
        await a.getCharacters();
        const index = a.characters.findIndex((c) => c.avatar === name);
        if (index < 0) throw Error('Character not found');
        await a.selectCharacterById(String(index));
        const opening = structuredClone(a.chat[0]);
        const p = chat.promptManager.serviceSettings;
        const settings = () =>
          structuredClone({
            prompts: p.prompts,
            prompt_order: p.prompt_order,
            personality_format: p.personality_format,
            scenario_format: p.scenario_format,
            wi_format: p.wi_format,
          });
        const baseline = settings(),
          out = [];
        for (const [kind, key] of cases) {
          Object.assign(p, structuredClone(baseline));
          if (kind === 'disable')
            p.prompt_order
              .find((x) => String(x.character_id) === '100001')
              .order.find((x) => x.identifier === key).enabled = false;
          if (kind === 'forbid') p.prompts.find((x) => x.identifier === key).forbid_overrides = true;
          if (kind === 'quiet') p.prompts.find((x) => x.identifier === key).injection_trigger = ['quiet'];
          a.chat.splice(0, a.chat.length, structuredClone(opening), {
            name: a.name1,
            is_user: true,
            is_system: false,
            mes: 'How is the breeze?',
            extra: {},
            send_date: Date.now(),
          });
          let prompt;
          const capture = (data, dry) => {
            if (!dry) throw Error('Expected a dry run');
            prompt = structuredClone(data.prompt);
          };
          a.eventSource.on(a.event_types.GENERATE_AFTER_DATA, capture);
          try {
            await a.Generate('normal', {}, true);
          } finally {
            a.eventSource.removeListener(a.event_types.GENERATE_AFTER_DATA, capture);
          }
          if (!Array.isArray(prompt)) throw Error('Prompt capture failed');
          out.push({ name: [kind, key].join(' '), preset: settings(), prompt });
        }
        return out;
      },
      { bytes: png.toString('base64'), cases }
    ),
  { presets: true }
);
assert.equal(outputs.length, cases.length);
for (const { name, preset, prompt } of outputs) {
  const text = prompt.map((m) => m.content).join('\n');
  const lines = PromptLab.inspect(d, PromptLab.parse(JSON.stringify(preset)));
  assert.equal(lines.length, Object.keys(marks).length);
  for (const { id, state } of lines) {
    assert(['ready', 'blocked'].includes(state), name + ' ' + id);
    assert.equal(text.includes(marks[id]), state === 'ready', name + ' ' + id);
  }
}
assert.deepEqual(outputs[0].prompt, outputs.at(-1).prompt);
console.log(
  'PASS',
  outputs.length,
  'real Chat Completion dry runs against inspector predictions, including individual marker switches, override locks, quiet triggers and restoration. Inspector SHA-256',
  createHash('sha256')
    .update(readFileSync(new URL('../js/lab.js', import.meta.url)))
    .digest('hex')
);
