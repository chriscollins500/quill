import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import { makeServer } from '../server.mjs';
import { randomBytes } from 'node:crypto';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
  headless: true,
});
const service = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
if (service) await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
const url = service
  ? 'http://127.0.0.1:' + service.address().port + '/'
  : new URL('../Quill.html', import.meta.url).href;
const sha = (b) => createHash('sha256').update(b).digest('hex');
console.log(browser.version(), url, sha(await readFile(new URL('../Quill.html', import.meta.url))));
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(6000);
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.error(m.text());
      errors.push(m.text());
    }
  });
  page.on('pageerror', (err) => {
    console.error(err);
    errors.push(err.message);
  });
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['data:', 'blob:', 'file:'].includes(u.protocol) && u.hostname !== '127.0.0.1') errors.push(r.url());
  });
  await page.goto(url);
  await page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const name = page.getByLabel('Character name', { exact: true });
  assert.equal(await name.inputValue(), 'Lyra Vale');
  await page.locator('#portrait').evaluate((img) => img.decode());
  await mkdir('.validation', { recursive: true });
  for (const [width, height] of [
    [1440, 1000],
    [1280, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: '.validation/editor-' + width + '.png' });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Overflow ' + width
    );
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  const click = async (id) => page.locator('#' + id).click();
  const label = (key) => page.getByLabel(key, { exact: true });
  const btn = (key) => page.getByRole('button', { name: key, exact: true });
  const tab = (key) => page.locator('nav').getByText(key, { exact: true }).click();
  const waitSaved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const download = async (fn) => {
    const [file] = await Promise.all([page.waitForEvent('download'), fn()]);
    const data = await readFile(await file.path());
    console.log(file.suggestedFilename(), data.length, sha(data));
    return data;
  };
  const sample = await download(() => click('export'));
  const opened = await CardIO.open(sample, 'Lyra Vale.png');
  assert.equal(opened.card.data.name, 'Lyra Vale');
  assert.equal(opened.card.data.character_book.entries[0].comment, 'Aurel');
  assert.equal(await page.locator('.brand img').evaluate((img) => img.naturalWidth > 0), true);
  if (process.env.SAVE_SAMPLE === '1') {
    const { writeFile } = await import('node:fs/promises');
    await mkdir('examples', { recursive: true });
    await writeFile('examples/Lyra Vale.png', sample, { flag: 'wx' });
  }
  await click('preview');
  await label('Your name').fill('Ari');
  assert.match(await page.locator('.speech').innerText(), /Ari/);
  await btn('Next greeting').click();
  assert.match(await page.locator('.speech').innerText(), /compass/);
  await click('close');
  await name.fill('Étoile 新 ☽');
  await click('undo');
  assert.equal(await name.inputValue(), 'Lyra Vale');
  await click('redo');
  assert.equal(await name.inputValue(), 'Étoile 新 ☽');
  await label('Tags').fill('Noir');
  await label('Tags').press('Enter');
  await btn('Expand Description').click();
  await page.locator('#panel textarea').fill('Secret {{user}} 🧭');
  await btn('Apply').click();
  await tab('Dialogue');
  await btn('Add Alternate greeting').click();
  await label('Alternate greeting 2').fill('A new start');
  await btn('Add Group greeting').click();
  await label('Group greeting 1').fill('Everyone, welcome!');
  await tab('Lorebook');
  assert.equal(await btn('Add entry').count(), 1);
  await btn('Add entry').click();
  await label('Entry title').fill('Test item');
  await label('Primary keywords').fill('/[a,b]/i\nwatch');
  await label('Content').fill('Test lore');
  await label('Insert at').selectOption('4');
  await page.getByText('Matching rules', { exact: true }).click();
  await label('Case sensitive').selectOption('true');
  await btn('Export lorebook').click();
  const lore = JSON.parse(await download(() => btn('SillyTavern World Info').click()));
  assert.deepEqual(lore.entries[1].key, ['/[a,b]/i', 'watch']);
  assert.equal(lore.entries[1].caseSensitive, true);
  await tab('Prompts');
  await label('System prompt').fill('Respond in song.');
  await label('Depth').fill('0');
  await label('Role').selectOption('assistant');
  await label('Group chat talkativeness').press('Home');
  await tab('Advanced');
  await label('Character version').fill('2.0');
  await page.locator('summary').filter({ hasText: 'Regex scripts' }).click();
  await btn('Add script').click();
  await label('Trim strings · one per line').fill('  \n end ');
  await click('check');
  const report = await page.locator('#panel').innerText();
  for (const text of [
    'Prefer Char. Prompt',
    'Import Card Lore',
    'Example Messages Behavior',
    'V2 omits group greetings',
  ])
    assert(report.includes(text), text);
  await click('close');
  await click('raw');
  const raw = page.locator('#panel textarea');
  const data = JSON.parse(await raw.inputValue());
  data.data.extensions.other = { test: [0, null, false] };
  await raw.fill('{');
  await btn('Apply').click();
  await page.locator('#panel .error').waitFor();
  await raw.fill(JSON.stringify(data));
  await btn('Apply').click();
  await waitSaved();
  await page.reload();
  await waitSaved();
  assert.equal(await name.inputValue(), 'Étoile 新 ☽');
  const result = await download(() => click('export'));
  const { card } = await CardIO.open(result, 'test.png'),
    d = card.data;
  assert.equal(d.description, 'Secret {{user}} 🧭');
  assert.deepEqual(d.tags, ['Fantasy', 'Adventure', 'Slow burn', 'Noir']);
  assert.deepEqual(d.extensions.other, { test: [0, null, false] });
  assert.equal(d.extensions.talkativeness, 0);
  assert.equal(d.extensions.depth_prompt.role, 'assistant');
  assert.equal(d.extensions.depth_prompt.depth, 0);
  assert.equal(d.extensions.regex_scripts.length, 1);
  assert.deepEqual(d.extensions.regex_scripts[0].trimStrings, ['  ', ' end ']);
  assert.equal(d.alternate_greetings[1], 'A new start');
  assert.equal(d.group_only_greetings[0], 'Everyone, welcome!');
  assert.equal(d.character_book.entries[1].extensions.position, 4);
  assert.equal(d.character_book.entries[1].extensions.case_sensitive, true);
  await click('formats');
  const v2 = JSON.parse(
    await download(() => page.locator('.choice').filter({ hasText: 'JSON · V2' }).click())
  );
  assert.equal(v2.spec, 'chara_card_v2');
  assert.equal(v2.data.group_only_greetings, undefined);
  await click('formats');
  const v3 = JSON.parse(
    await download(() => page.locator('.choice').filter({ hasText: 'JSON · V3' }).click())
  );
  assert.equal(v3.spec, 'chara_card_v3');
  assert.equal(v3.data.name, d.name);
  await click('new');
  await name.waitFor();
  await page.waitForFunction(() => document.querySelector('[aria-label="Character name"]').value === '');
  await click('export');
  await page.locator('#toast.bad').waitFor();
  await name.fill('Test');
  await page.locator('#load').setInputFiles({
    name: 'Bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"__proto__":{}}'),
  });
  await page.getByText(/Unsafe object key/).waitFor();
  assert.equal(await name.inputValue(), 'Test');
  await page.locator('#picture').setInputFiles('assets/lyra.png');
  await page.getByText('Portrait updated').waitFor();
  await click('crop');
  await label('Zoom').fill('125');
  await btn('Apply crop').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await tab('Advanced');
  await page.locator('summary').filter({ hasText: 'Assets' }).click();
  await btn('Attach file').click();
  await label('File').setInputFiles('assets/blank.png');
  await page.locator('#panel button.primary').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await click('export');
  const zip = await download(() => page.locator('.choice').filter({ hasText: 'CHARX' }).click());
  const pkg = await CardIO.open(zip, 'test.charx');
  assert.equal(pkg.files.size, 2);
  assert(pkg.portrait);
  await page.locator('#load').setInputFiles({ name: 'Test.charx', mimeType: 'application/zip', buffer: zip });
  await page.getByText('Imported as a new draft').waitFor();
  await click('raw');
  const stripped = JSON.parse(await raw.inputValue());
  stripped.data.assets = [];
  await raw.fill(JSON.stringify(stripped));
  await btn('Apply').click();
  assert(await page.locator('#crop').isDisabled());
  await click('formats');
  const strippedZip = await download(() => page.locator('.choice').filter({ hasText: 'CHARX' }).click());
  const cleaned = await CardIO.open(strippedZip, 'cleared.charx');
  assert.equal(cleaned.files.size, 1);
  assert.deepEqual(Buffer.from(cleaned.portrait), await readFile('assets/blank.png'));
  await click('undo');
  assert(await page.locator('#crop').isEnabled());
  await click('formats');
  const restoredZip = await download(() => page.locator('.choice').filter({ hasText: 'CHARX' }).click());
  const restored = await CardIO.open(restoredZip, 'restored.charx');
  assert.deepEqual(restored.files, pkg.files);
  await page.locator('#load').setInputFiles({ name: 'test.png', mimeType: 'image/png', buffer: result });
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Character name"]').value === 'Étoile 新 ☽'
  );
  await click('library');
  await page.locator('.choice').first().waitFor();
  assert.equal(await page.locator('.choice').count(), 4);
  await btn('Delete Test').first().click();
  await btn('Delete draft').click();
  await page.waitForFunction(() => document.querySelectorAll('.choice').length === 3);
  await click('close');
  await tab('Advanced');
  await page.locator('summary').filter({ hasText: 'Custom data' }).click();
  await btn('Extensions').click();
  await raw.fill('{}');
  await btn('Apply').click();
  await tab('Prompts');
  assert.equal(await label('Depth').inputValue(), '4');
  await btn('Add image prompts').click();
  await label('Positive prompt').fill('daybreak');
  await label('Negative prompt').fill('haze');
  await tab('Advanced');
  await page.locator('summary').filter({ hasText: 'Sources and translations' }).click();
  await label('Language code').fill('ja');
  await btn('Add language').click();
  await label('Creator notes · ja').fill('夜の空');
  await waitSaved();
  await page.reload();
  await waitSaved();
  assert.equal(await name.inputValue(), 'Étoile 新 ☽');
  const translated = await CardIO.open(await download(() => click('export')), 'translated.png');
  assert.equal(translated.card.data.creator_notes_multilingual.ja, '夜の空');
  assert.deepEqual(translated.card.data.extensions.sd_character_prompt, {
    positive: 'daybreak',
    negative: 'haze',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const section of ['Profile', 'Dialogue', 'Prompts', 'Advanced', 'Lorebook']) {
    await tab(section);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Overflow ' + section
    );
  }
  const remote = 'https://example.org/icon.png';
  const external = Cards.blank();
  external.data.name = 'Remote';
  external.data.assets = [{ type: 'icon', name: 'main', uri: remote, ext: 'png' }];
  await page.locator('#load').setInputFiles({
    name: 'remote.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(external)),
  });
  await page.waitForFunction(() => document.querySelector('#title').textContent === 'Remote');
  await click('formats');
  const externalBundle = await download(() => page.locator('.choice').filter({ hasText: 'CHARX' }).click());
  const another = await CardIO.open(externalBundle, 'Remote.charx');
  assert.equal(another.card.data.assets[0].uri, remote);
  assert.equal(another.files.size, 0);
  console.log('PASS browser workflow, reimport, local persistence and responsive layout');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  service?.close();
}
