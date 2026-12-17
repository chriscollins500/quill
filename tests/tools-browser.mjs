// Full local interaction with the shipped editor. No access to persistent user profiles.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { makeServer } from '../server.mjs';
import '../js/codec.js';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const server = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
try {
  if (server) await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = server
    ? 'http://127.0.0.1:' + server.address().port + '/'
    : new URL('../Quill.html', import.meta.url).href;
  console.log(browser.version(), url, createHash('sha256').update(readFileSync('Quill.html')).digest('hex'));
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(blob:|data:|file:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push('Nonlocal request');
  });
  if (!server) await page.context().setOffline(true);
  page.setDefaultTimeout(8000);
  const id = (k) => page.locator('#' + k),
    click = (k) => id(k).click(),
    label = (k) => page.getByLabel(k, { exact: true });
  const btn = (k) => page.getByRole('button', { name: k, exact: true });
  const choose = (k) => page.locator('.choice').filter({ hasText: k }).first().click();
  const tab = (k) => page.locator('nav').getByText(k, { exact: true }).click();
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const checkWidth = async () =>
    assert(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth
      )
    );
  const download = async () => {
    const pending = page.waitForEvent('download');
    await click('export');
    return CardCodec.readPng(readFileSync(await (await pending).path())).card.data;
  };
  await page.goto(url);
  await saved();
  mkdirSync('.validation', { recursive: true });
  await label('Description').fill('A sky with {{unfinished');
  await page
    .locator('#fields .note.accent')
    .filter({ hasText: /line 1/ })
    .waitFor();
  const prose = 'Sky over sky. {{getvar::sky}} https://example.org/sky';
  await label('Description').fill(prose);
  await label('Personality').fill('A sky of her own.');
  await click('tools');
  await choose('Save checkpoint');
  await label('Checkpoint label').fill('First light');
  await btn('Save checkpoint').click();
  await page.getByText('Checkpoint saved in My cards.').waitFor();
  await page.keyboard.press('Control+Shift+f');
  await label('Find text').fill('sky');
  await label('Replace with').fill('sea');
  await page
    .locator('.change-item')
    .first()
    .waitFor()
    .catch(async (err) => {
      console.log(await id('panel').innerText(), errors);
      throw err;
    });
  await page.locator('#panel').getByLabel('Personality', { exact: true }).uncheck();
  assert.equal(await page.locator('.change-item').first().locator('mark').count(), 4);
  assert.match(await id('panel').innerText(), /1 field selected/);
  await page.screenshot({ path: '.validation/find-replace.png' });
  await btn('Replace selected').click();
  assert.equal(
    await label('Description').inputValue(),
    'sea over sea. {{getvar::sky}} https://example.org/sky'
  );
  assert.equal(await label('Personality').inputValue(), 'A sky of her own.');
  await click('undo');
  assert.equal(await label('Description').inputValue(), prose);
  await click('redo');
  await label('Personality').fill('A new personality.');
  await saved();
  await page.reload();
  await saved();
  await click('library');
  await choose('First light');
  await btn('Compare with current card').click();
  await page.locator('#panel').getByLabel('Description', { exact: true }).check();
  await page.screenshot({ path: '.validation/compare.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  await btn('Copy selected fields').click();
  assert.equal(await label('Description').inputValue(), prose);
  assert.equal(await label('Personality').inputValue(), 'A new personality.');
  await click('tools');
  await choose('Compare cards');
  await checkWidth();
  await id('panel').locator('input[type=file]').setInputFiles('examples/Lyra Vale.png');
  await page.locator('#panel').getByLabel('Personality', { exact: true }).check();
  await btn('Copy selected fields').click();
  assert.match(await label('Personality').inputValue(), /Quick-witted/);
  await tab('Dialogue');
  await btn('Add Group greeting').click();
  await label('Group greeting 1').fill('Gather round!');
  await btn('Copy to alternates').click();
  assert.equal(await label('Alternate greeting 2').inputValue(), 'Gather round!');
  await click('undo');
  assert.equal(await label('Alternate greeting 2').count(), 0);
  await click('redo');
  await tab('Advanced');
  await page.getByText('Sources and translations', { exact: true }).click();
  await label('Perchance slug').fill('the-map');
  await label('RisuAI sources').fill('risurealm:silver\nother');
  await label('Source URL').fill('https://example.org/maps');
  await label('Chub path').fill('ink/lyra');
  await page.getByText('https://chub.ai/characters/ink/lyra', { exact: true }).waitFor();
  await label('Chub path').fill('');
  await page.getByText('https://example.org/maps', { exact: true }).waitFor();
  await label('Created · Unix seconds').fill('0');
  await label('Hide modification time').check();
  await tab('Prompts');
  await btn('Add image prompts').click();
  await label('Positive prompt').fill('silver planets');
  await btn('Unshare image prompts').click();
  await saved();
  const data = await download();
  assert.equal(data.extensions.sd_character_prompt, null);
  assert.equal(data.modification_date, 0);
  assert.equal(data.creation_date, 0);
  assert.equal(data.extensions.perchance_data.slug, 'the-map');
  assert.deepEqual(data.extensions.risuai.source, ['risurealm:silver', 'other']);
  assert.equal(data.group_only_greetings[0], data.alternate_greetings[1]);
  assert(!JSON.stringify(data).includes('First light'));
  await click('library');
  await choose('First light');
  await btn('Open as new draft').click();
  await label('Description').waitFor();
  await saved();
  assert.equal(await label('Description').inputValue(), prose);
  assert.equal(await label('Personality').inputValue(), 'A sky of her own.');
  const restored = await download();
  assert.equal(restored.group_only_greetings.length, 0);
  assert.equal(restored.extensions.risuai, undefined);
  await click('library');
  await page.locator('.choice').first().waitFor();
  assert.equal(await page.locator('.choice').count(), 3);
  assert.deepEqual(errors, []);
  console.log(
    'PASS checkpoint reload and restore, literal edits and undo, comparison with draft and PNG, mobile, source priority, timestamps, macro hints, SD unshare, group copy'
  );
} finally {
  await browser.close();
  server?.close();
}
