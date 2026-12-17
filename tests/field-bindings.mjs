// Exercise user-facing controls, then have the installed SillyTavern reader check the saved PNG.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, st } from './session.mjs';
import '../js/card.js';
import '../js/sample.js';
const { read, write } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')));
const standalone = new URL('../Quill.html', import.meta.url);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const card = exampleCard(),
  d = card.data,
  x = d.extensions,
  book = d.character_book,
  e = book.entries[0],
  wi = e.extensions;
const rule = {
  id: 'r1',
  scriptName: 'Dormant',
  findRegex: '/red/g',
  replaceString: 'blue',
  placement: [2],
  trimStrings: [],
  disabled: true,
  markdownOnly: false,
  promptOnly: false,
  runOnEdit: false,
  substituteRegex: 0,
  minDepth: null,
  maxDepth: null,
  custom: { opaque: 1 },
};
Object.assign(x, {
  regex_scripts: [rule],
  risuai: { source: ['risurealm:a'], opaque: 2 },
  sd_character_prompt: { positive: 'day', negative: 'haze', custom: [false] },
  chub: { full_path: 'a/b', opaque: 'keep' },
  perchance_data: { slug: 'place', other: null },
  custom: [false, 0, null],
});
Object.assign(d, {
  name: 'Field fixture',
  group_only_greetings: ['Hello'],
  creator_notes_multilingual: { de: 'Welt' },
  source: ['old'],
  assets: [{ type: 'emotion', name: 'wave', uri: 'https://example.org/wave.png', ext: 'png' }],
  creation_date: 11,
  modification_date: 0,
});
book.extensions.custom = 'never change';
wi.custom = { a: 2 };
const original = write(readFileSync('assets/blank.png'), JSON.stringify(card));
assert.deepEqual(JSON.parse(read(original)).data, d);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
try {
  const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (r) => {
    if (!/^(blob:|data:|file:)/.test(r.url())) errors.push(r.url());
  });
  page.setDefaultTimeout(7000);
  await page.context().setOffline(true);
  await page.goto(standalone.href);
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const field = (name, idx = 0) => page.locator('#fields').getByLabel(name, { exact: true }).nth(idx);
  await saved();
  await page.locator('#load').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: original });
  await page.getByText('Imported as a new draft').waitFor();
  await saved();
  const tested = [];
  async function tab(name) {
    await page.locator('nav').getByText(name, { exact: true }).click();
    if (name === 'Lorebook') {
      const entry = page.locator('.lore-entry').first();
      if ((await entry.getAttribute('open')) === null) await entry.locator('summary').first().click();
      await field('Entry title').waitFor();
    }
    // Expand collapsed panels via their own summaries, including nested script controls.
    const panels = page.locator('#fields details:not([open]) > summary:visible');
    for (let i = 0; i < 25 && (await panels.count()); i++) await panels.first().click();
  }
  async function edit(obj, inputs) {
    for (const [key, [label, value, index = 0]] of Object.entries(inputs)) {
      const c = field(label, index);
      await c.waitFor();
      if (typeof value === 'boolean' && (await c.evaluate((n) => n.tagName)) === 'INPUT') {
        if ((await c.isChecked()) === value) await c.setChecked(!value);
        await c.setChecked(value);
      } else if ((await c.evaluate((n) => n.tagName)) === 'SELECT') await c.selectOption(String(value));
      else await c.fill(Array.isArray(value) ? value.join('\n') : String(value));
      obj[key] = value;
      tested.push(label);
    }
  }
  await tab('Profile');
  await edit(d, {
    name: ['Character name', 'Mika'],
    description: ['Description', 'Cartographer {{user}}'],
    creator: ['Creator', 'An author'],
    personality: ['Personality', 'Precise'],
    scenario: ['Scenario', 'An island'],
  });
  await field('Tags').fill('Team');
  await field('Tags').press('Enter');
  d.tags.push('Team');
  await tab('Dialogue');
  await edit(d, {
    first_mes: ['First message', 'Greetings'],
    mes_example: ['Example dialogue', '<START>\n{{char}}: Hi.'],
  });
  await edit(d.alternate_greetings, { 0: ['Alternate greeting 1', 'New first alternate'] });
  await edit(d.group_only_greetings, { 0: ['Group greeting 1', 'Group starter'] });
  await tab('Lorebook');
  await edit(book, {
    name: ['Lorebook name', 'Forest'],
    description: ['Book description', 'The grove'],
    scan_depth: ['Scan depth', 12],
    token_budget: ['Token budget', 386],
    recursive_scanning: ['Recursive scanning', true],
  });
  await edit(x, { world: ['Linked World Info', 'Grove'] });
  await edit(e, {
    comment: ['Entry title', 'Lark'],
    enabled: ['Enabled', false],
    constant: ['Always active', true],
    keys: ['Primary keywords', ['lark', 'bird, green']],
    content: ['Content', 'A silver bird.'],
    insertion_order: ['Insertion order', 123],
    secondary_keys: ['Secondary keywords', ['bird']],
    selective: ['Use secondary keywords', true],
    use_regex: ['Regex keys in V3', true],
    id: ['Entry ID', 37],
    name: ['V3 name', 'Silver'],
    priority: ['V3 priority', 78],
  });
  await edit(wi, {
    position: ['Insert at', 0],
    selectiveLogic: ['Secondary logic', 3],
    scan_depth: ['Scan depth', 7, 1],
    case_sensitive: ['Case sensitive', true],
    match_whole_words: ['Whole words', false],
    vectorized: ['Vectorized', true],
    match_persona_description: ['Persona description', true],
    match_character_description: ['Character description', true],
    match_character_personality: ['Personality', true],
    match_character_depth_prompt: ['Character’s note', true],
    match_scenario: ['Scenario', true],
    match_creator_notes: ['Creator notes', true],
    depth: ['Chat depth', 6],
    role: ['Role', 1],
    outlet_name: ['Outlet name', 'wind'],
    probability: ['Probability (%)', 42],
    useProbability: ['Use probability', false],
    sticky: ['Sticky turns', 8],
    cooldown: ['Cooldown turns', 9],
    delay: ['Delay turns', 10],
    ignore_budget: ['Ignore token budget', true],
    group: ['Inclusion group', 'birds'],
    group_weight: ['Group weight', 67],
    use_group_scoring: ['Group scoring', true],
    group_override: ['Prioritize in group', true],
    exclude_recursion: ['Exclude from recursion', true],
    prevent_recursion: ['Prevent further recursion', true],
    delay_until_recursion: ['Wait for recursion level', 2],
    display_index: ['Display index', 4],
    automation_id: ['Automation ID', 'auto'],
  });
  e.case_sensitive = true;
  e.position = 'before_char';
  wi.triggers = ['normal', 'quiet', 'impersonate', 'swipe', 'continue', 'regenerate'];
  for (const t of wi.triggers) await field(t[0].toUpperCase() + t.slice(1)).check();
  assert.equal(Object.keys(wi).filter((k) => k !== 'custom').length, 31);
  await tab('Prompts');
  await edit(d, {
    system_prompt: ['System prompt', 'Use concise sentences.'],
    post_history_instructions: ['Post-history instructions', 'Always speak as {{char}}.'],
  });
  await edit(x.depth_prompt, {
    prompt: ['Character’s note', 'Field note'],
    depth: ['Depth', 0],
    role: ['Role', 'user'],
  });
  await edit(x, { talkativeness: ['Group chat talkativeness', 0.37] });
  await edit(x.sd_character_prompt, {
    positive: ['Positive prompt', 'sun'],
    negative: ['Negative prompt', 'rain'],
  });
  await tab('Advanced');
  await edit(d, {
    character_version: ['Character version', '4.1'],
    nickname: ['Nickname', 'Mik'],
    creator_notes: ['Creator notes', 'Test'],
    source: ['V3 sources · one per line', ['urn:1', 'urn:2']],
    creation_date: ['Created · Unix seconds', 321],
  });
  await edit(d.creator_notes_multilingual, { de: ['Creator notes · de', 'Hallo'] });
  await edit(x, {
    pygmalion_id: ['Pygmalion ID', 'xyz'],
    github_repo: ['GitHub repository', 'a/repo'],
    source_url: ['Source URL', 'https://example.org/'],
  });
  await edit(x.chub, { full_path: ['Chub path', 'author/mika'] });
  await edit(x.risuai, { source: ['RisuAI sources', ['risurealm:new', 'extra']] });
  await edit(x.perchance_data, { slug: ['Perchance slug', 'mika'] });
  await edit(rule, {
    id: ['ID', 'r2'],
    scriptName: ['Script name', 'Test rule'],
    findRegex: ['Find regex', '/sun/gi'],
    replaceString: ['Replace with', 'stars'],
    trimStrings: ['Trim strings · one per line', ['  ', ' end ']],
    substituteRegex: ['Substitute macros', 2],
    minDepth: ['Min depth', 1],
    maxDepth: ['Max depth', 5],
    disabled: ['Disabled', false],
    markdownOnly: ['Display only', true],
    promptOnly: ['Prompt only', true],
    runOnEdit: ['Run on edit', true],
  });
  await field('AI output').uncheck();
  for (const placement of ['User input', 'Slash commands', 'World info', 'Reasoning'])
    await field(placement).check();
  rule.placement = [1, 3, 5, 6];
  await saved();
  await page.reload();
  await saved();
  assert.equal(await page.locator('#title').innerText(), d.name);
  const download = page.waitForEvent('download');
  await page.locator('#export').click();
  const png = readFileSync(await (await download).path());
  const decoded = JSON.parse(read(png));
  assert.deepEqual(decoded.data, d);
  assert.deepEqual(errors, []);
  console.log(
    'PASS',
    browser.version(),
    tested.length,
    'field bindings plus tags, generation triggers and regex placements. All 31 World Info options and opaque siblings match.',
    sha(readFileSync(standalone)),
    sha(png)
  );
} finally {
  await browser.close();
}
