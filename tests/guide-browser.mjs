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
  const id = (k) => page.locator('#' + k);
  const label = (k) => page.getByLabel(k, { exact: true });
  const btn = (k) => page.getByRole('button', { name: k, exact: true });
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const shot = async (name, width) => {
    await page.setViewportSize({ width, height: 850 });
    await page.screenshot({ path: '.validation/' + name + '.png' });
    assert(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          (!document.querySelector('dialog').open ||
            document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth)
      ),
      name
    );
  };
  const download = async (button) => {
    const promise = page.waitForEvent('download');
    await button.click();
    const file = await promise;
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  };
  mkdirSync('.validation', { recursive: true });
  await page.goto(url);
  await saved();
  for (const w of [
    390, 320, 375, 430, 531, 570, 640, 760, 768, 840, 845, 940, 980, 1001, 1061, 1105, 1120, 1201, 1280,
  ]) {
    await page.setViewportSize({ width: w, height: 850 });
    assert(
      await page.evaluate(() => {
        const split = document.querySelector('.split');
        return (
          document.body.scrollWidth <= innerWidth &&
          split.scrollWidth <= split.clientWidth &&
          split.getBoundingClientRect().right <= innerWidth
        );
      }),
      'Unclipped toolbar at ' + w
    );
    if ([390, 320, 760, 768, 980, 1120, 1280].includes(w)) await shot('welcome-' + w, w);
  }
  await btn('Create with guide').click();
  await btn('Pick a starter').waitFor();
  await saved();
  await shot('beginner', 1280);
  await label('Character name').fill('Orla');
  await btn('Pick a starter').click();
  await page.getByText('The midnight baker', { exact: false }).first().click();
  await btn('Use this starter').first().click();
  assert.equal(await label('Character name').inputValue(), 'Orla');
  assert.match(await label('Description').inputValue(), /bakery/);
  await id('undo').click();
  assert.equal(await label('Description').inputValue(), '');
  assert.equal(await label('Character name').inputValue(), 'Orla');
  await id('redo').click();
  await btn('Next · Voice').click();
  await label('Personality').fill('Candid and proud.');
  await btn('Next · Opening').click();
  await label('First message').fill('Please come in, ');
  await btn('Reader').click();
  assert.equal(await label('First message').inputValue(), 'Please come in, {{user}}');
  assert.equal(await page.locator('.guide-chat .speech').innerText(), 'Please come in, You');
  await saved();
  await page.reload();
  await saved();
  assert.equal(await label('First message').inputValue(), 'Please come in, {{user}}');
  await shot('guide-390', 390);
  await btn('Next · Finish').click();
  await shot('finish-390', 390);
  const exportFile = await download(btn('Download PNG'));
  assert.equal(exportFile.name, 'Orla.png');
  await btn('Back to the editor').click();
  const png = CardCodec.readPng(exportFile.bytes, { verifyExport: true });
  assert.equal(png.card.data.name, 'Orla');
  assert.equal(png.legacy.data.personality, 'Candid and proud.');
  assert.equal(png.card.data.first_mes, 'Please come in, {{user}}');
  assert(!JSON.stringify(png.card).includes('June Bell'));
  if (process.argv.includes('--native')) {
    const { verifyGuidedCard } = await import('./guided-prompt.mjs');
    await verifyGuidedCard(exportFile.bytes);
  }
  assert.equal(await label('Personality').inputValue(), 'Candid and proud.');
  await label('Description').fill('An artist.');
  await page.keyboard.press('Control+k');
  await label('Search tools and fields').fill('talkative');
  await page.keyboard.press('Enter');
  assert.equal(
    await page.evaluate(() => document.activeElement.getAttribute('aria-label')),
    'Group chat talkativeness'
  );
  await page.keyboard.press('Control+k');
  await label('Search tools and fields').fill('regex');
  await page.keyboard.press('Enter');
  assert((await page.evaluate(() => document.activeElement.textContent)).includes('Regex scripts'));
  await id('guide').click();
  assert.equal(await label('Description').inputValue(), 'An artist.');
  await btn('Full editor').click();
  await page.keyboard.press('Control+k');
  await label('Search tools and fields').fill('upgrade');
  await page.keyboard.press('Enter');
  const yaml = {
    name: 'Ada.yml',
    mimeType: 'application/yaml',
    buffer: Buffer.from('name: Ada\ncontext: A poet\ngreeting: Hello there\n'),
  };
  await label('Cards to upgrade').setInputFiles(yaml);
  const y = await download(btn('Download JSON'));
  assert.equal(JSON.parse(y.bytes).data.description, 'A poet');
  assert.equal(JSON.parse(y.bytes).data.first_mes, 'Hello there');
  await id('close').click();
  const old = {
    char_name: 'Marta',
    char_persona: 'A musician.',
    char_greeting: 'Tap twice.',
    world_scenario: 'Concert',
    extensions: { unknown: { flag: false } },
    tags: 'story, concert',
  };
  const legacy = { name: 'Old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) };
  await id('load').setInputFiles(legacy);
  await btn('Review upgrade').waitFor();
  await saved();
  await page.reload();
  await saved();
  await btn('Review upgrade').click();
  await shot('upgrade-report', 390);
  await id('close').click();
  const updated = CardCodec.readPng((await download(id('export'))).bytes, { verifyExport: true });
  assert.equal(updated.card.data.first_mes, 'Tap twice.');
  assert.deepEqual(updated.card.data.extensions.unknown, { flag: false });
  assert(!('migration' in updated.card));
  const bad = { name: 'Bad.json', mimeType: 'application/json', buffer: Buffer.from('{"wrong":[]}') };
  await id('load').setInputFiles([
    legacy,
    bad,
    { name: 'Orla.png', mimeType: 'image/png', buffer: exportFile.bytes },
  ]);
  await page.getByText('2 of 3 verified · 1 skipped', { exact: true }).waitFor();
  await shot('upgrade-batch', 1060);
  const zip = await download(btn('Download verified copies (.zip)'));
  const entries = new Map();
  for (let i = 0; zip.bytes.readUInt32LE(i) === 0x04034b50;) {
    const len = zip.bytes.readUInt32LE(i + 18),
      n = zip.bytes.readUInt16LE(i + 26),
      start = i + 30 + n;
    const name = zip.bytes.toString('utf8', i + 30, start);
    entries.set(name, zip.bytes.subarray(start, start + len));
    i = start + len;
  }
  const records = JSON.parse(entries.get('Upgrade report.json'));
  assert.equal(entries.size, 3);
  for (const item of [records[0], records[2]])
    assert.equal(createHash('sha256').update(entries.get(item.output)).digest('hex'), item.sha256);
  assert.equal(JSON.parse(entries.get(records[0].output)).data.scenario, 'Concert');
  assert.equal(CardCodec.readPng(entries.get(records[2].output)).card.data.name, 'Orla');
  assert(records[1].error);
  await id('close').click();
  assert.equal(await label('Character name').inputValue(), 'Marta');
  await id('library').click();
  await page.locator('.choice').first().waitFor();
  assert.equal(await page.locator('.choice').count(), 3);
  assert.deepEqual(errors, []);
  console.log(
    'PASS responsive first run, guide, starter, reload, verified PNG, navigation, legacy review, mixed batch and isolation'
  );
} finally {
  await browser.close();
  server?.close();
}
