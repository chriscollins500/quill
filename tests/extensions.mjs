// node tests/extensions.mjs [--record]
// No external cards or script arguments. Only the synthetic rules below are authorized.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compareCards, st } from './runtime.mjs';
import { extensionProbe } from './extension-probe.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const local = (file) => fs.readFileSync(path.join(st, file));
const joy = local('default/content/user-default.png');
const surprise = local('public/img/ai4.png');
const script = (slot, scriptName, findRegex, replaceString, placement, overrides = {}) => ({
  id: 'acb00000-cccc-4aaa-8888-' + String(slot).padStart(12, '0'),
  scriptName,
  findRegex,
  replaceString,
  trimStrings: [],
  placement: [placement],
  disabled: false,
  markdownOnly: false,
  promptOnly: false,
  runOnEdit: false,
  substituteRegex: 0,
  minDepth: null,
  maxDepth: null,
  ...overrides,
});
const scripts = [
  script(1, 'Signal receiver', '/Signal\\[(.*?)\\]/g', '{{char}} reads $1', 1, {
    promptOnly: true,
    trimStrings: ['  '],
    minDepth: 0,
    maxDepth: 0,
  }),
  script(2, 'Stone', '/quartz/g', 'agate', 2),
  script(3, 'Color', '/cobalt/g', 'azure', 2, { markdownOnly: true }),
  script(4, 'Escaped speaker', '/{{char}}/g', 'navigator', 3, { substituteRegex: 2 }),
  script(5, 'Raw visitor', '/{{user}}/g', 'passenger', 5, { substituteRegex: 1 }),
  script(6, 'Acoustics', '/echo/g', 'soft {{match}}', 6, { minDepth: 2, maxDepth: 2, runOnEdit: true }),
  script(7, 'Dormant', '/daylight/g', 'midnight', 1, { disabled: true }),
];
const defaults = {
  talkativeness: 0.5,
  fav: false,
  world: '',
  depth_prompt: { prompt: '', depth: 4, role: 'system' },
};
const image = { positive: 'wool cap, indigo jacket', negative: 'haze, stripes' };
const foreign = { switches: [false, null, 0], options: { units: 'stars' } };
const form = {
  name: 'Mira + Finch',
  description: '{{char}} tends the harbor beacon.',
  personality: 'Polite and direct.',
  scenario: 'A ship arrives at dusk.',
  first_mes: 'The tide is high, {{user}}.',
  mes_example: '',
  alternate_greetings: [],
  group_only_greetings: [],
  creator: 'Probe',
  creator_notes: 'Offline fixture',
  character_version: '1',
  tags: [],
  system_prompt: '',
  post_history_instructions: '',
  modification_date: 0,
  extensions: {
    ...defaults,
    sd_character_prompt: image,
    regex_scripts: scripts,
    local_test: foreign,
    chub: { full_path: 'fixture/beacon', extra: 'keep' },
    pygmalion_id: 'fixture-24',
    github_repo: 'fixture/port',
    source_url: 'https://example.org/demo',
    perchance_data: { slug: 'harbor-34' },
    risuai: {
      source: ['risurealm:abc123', 'other'],
      emotions: [['joy', joy.toString('base64')]],
      additionalAssets: [['surprise', surprise.toString('base64')]],
    },
  },
};
const control = { ...form, name: 'Mira Control', extensions: { ...defaults, sd_character_prompt: null } };
const report = new URL('../docs/extensions.json', import.meta.url);
const record = process.argv.includes('--record');
if (record) assert(!fs.existsSync(report), 'Evidence exists. Run without --record to recheck.');
const { results, sha256, ...environment } = await compareCards(
  [form, control],
  async (page, indices, phase) => {
    const observed = await extensionProbe(page, indices, scripts);
    assertEffects(observed);
    console.log(
      'PASS',
      phase,
      'regex controls, prefixes, null unshare, sprite extraction and display, source precedence'
    );
    return observed;
  }
);
function assertEffects({ active, regex, savedNull, sprites, shown }) {
  assert.deepEqual(active.shared, { ...image, share: true, macros: image.positive + '|' + image.negative });
  assert.deepEqual(active.unshared, { positive: '', negative: '', share: false, macros: '|' });
  assert.equal(active.local, 'local cotton jacket|local fog');
  assert.equal(active.fallback, active.shared.macros);
  assert.equal(active.storedNull, true);
  assert.equal(savedNull, true);
  assert.deepEqual(active.sources, [
    'https://chub.ai/characters/fixture/beacon',
    'https://pygmalion.chat/fixture-24',
    'https://github.com/fixture/port',
    'https://example.org/demo',
    'https://realm.risuai.net/character/abc123',
    'https://perchance.org/ai-character-chat?data=harbor-34',
    '',
  ]);
  assert.deepEqual(active.custom, foreign);
  assert.deepEqual(active.risuai, { source: form.extensions.risuai.source });
  assert.deepEqual(sprites, { joy: digest(joy), surprise: digest(surprise) });
  assert.deepEqual(shown, ['surprise.png', 'joy.png']);
  assert.deepEqual(
    regex.labels,
    scripts.map((s) => s.scriptName)
  );
  assert.deepEqual(regex.denied, { allowed: false, ids: [] });
  assert.deepEqual(regex.revoked, regex.denied);
  assert.deepEqual(regex.enabled, { allowed: true, ids: scripts.map((s) => s.id) });
  const raw = 'Signal[blue  moon]',
    applied = 'Mira + Finch reads bluemoon';
  assert.deepEqual(regex.outputs, {
    rawUser: raw,
    promptUser: applied,
    deep: raw,
    wrongPlacement: raw,
    rawOutput: 'agate',
    editedOutput: 'quartz',
    rawDisplay: 'cobalt',
    markdown: 'azure',
    displayInPrompt: 'cobalt',
    slash: 'navigator',
    escaped: 'Mira  Finch',
    rawMacro: 'passenger',
    reasoning: 'soft echo',
    tooShallow: 'echo',
    tooDeep: 'echo',
    disabled: 'daylight',
    extensionOff: 'quartz',
  });
  assert.equal(regex.before.at(-1).content, raw);
  assert.equal(regex.before.at(-1).role, 'user');
  const expected = structuredClone(regex.before);
  expected.at(-1).content = applied;
  assert.deepEqual(regex.during, expected);
  assert.deepEqual(regex.after, regex.before);
}
// Equal direct and exported results alone cannot detect a broken probe.
for (const change of [
  (x) => (x.regex.outputs.markdown = 'cobalt'),
  (x) => (x.active.shared.negative = ''),
  (x) => (x.sprites.surprise = x.sprites.joy),
  (x) => x.active.sources.shift(),
]) {
  const copy = structuredClone(results);
  change(copy);
  assert.throws(() => assertEffects(copy), assert.AssertionError);
}
const { active, regex, savedNull, sprites, shown } = results;
const evidence = {
  command: 'node tests/extensions.mjs',
  node: process.version,
  ...environment,
  sha256: {
    ...sha256,
    test: digest(fs.readFileSync(import.meta.filename)),
    probe: digest(fs.readFileSync(new URL('extension-probe.mjs', import.meta.url))),
    native: Object.fromEntries(
      [
        'public/script.js',
        'src/endpoints/sprites.js',
        ...['regex/index.js', 'regex/engine.js', 'expressions/index.js', 'stable-diffusion/index.js'].map(
          (s) => 'public/scripts/extensions/' + s
        ),
      ].map((f) => [f, digest(local(f))])
    ),
  },
  pairedResultsIdentical: true,
  sourceOrder: active.sources,
  unknownFieldsPreserved: true,
  imageGeneration: {
    shared: active.shared,
    unshared: active.unshared,
    localOverride: active.local,
    sharedFallback: active.fallback,
    savedNull,
  },
  expressions: { sprites, shown },
  regex: {
    scripts: regex.labels,
    controls: regex.outputs,
    prompts: Object.fromEntries(
      ['before', 'during', 'after'].map((k) => [
        k,
        { last: regex[k].at(-1).content, sha256: digest(JSON.stringify(regex[k])) },
      ])
    ),
  },
  rejectedMutations: [
    'markdown skipped',
    'negative prompt removed',
    'sprite duplicated',
    'source precedence changed',
  ],
};
console.log(JSON.stringify(evidence, null, 2));
if (record) {
  const dir = path.resolve(import.meta.dirname, '../docs');
  assert.equal(fs.realpathSync(dir), dir);
  fs.writeFileSync(report, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
}
