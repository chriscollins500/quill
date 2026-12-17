import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { makeServer } from '../server.mjs';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const server = makeServer(randomBytes(32).toString('hex'));
const html = new URL('../Quill.html', import.meta.url);
console.log(
  browser.version(),
  createHash('sha256')
    .update(await readFile(html))
    .digest('hex')
);
try {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const url of [html.href, 'http://127.0.0.1:' + server.address().port + '/']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, acceptDownloads: true });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text().slice(0, 250));
        console.error(errors.at(-1));
      }
    });
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    page.on('request', (r) => {
      if (!/^(blob:|data:|file:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push('Nonlocal request');
    });
    if (url === html.href) await page.context().setOffline(true);
    await page.goto(url);
    const btn = (name) => page.getByRole('button', { name, exact: true });
    const label = (name) => page.getByLabel(name, { exact: true });
    const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
    await saved();
    const phrase = '🌙 {{char}} is a cartogapher. She walk to Lurvareth. {{getvar::speling}}';
    await label('Description').fill(phrase);
    await btn('Proofread').click();
    const done = async () => {
      await page.waitForFunction(
        () => !document.querySelector('.proof-status')?.textContent.includes('Checking')
      );
      const s = await page.locator('.proof-status').innerText();
      console.log(s);
      assert.match(s, /checked/);
    };
    await done();
    const typo = btn('Replace cartogapher with cartographer');
    assert(await typo.isVisible(), await page.locator('#panel').innerText());
    await mkdir('.validation', { recursive: true });
    await page.screenshot({ path: '.validation/proofread.png' });
    await btn('Add Lurvareth to dictionary').click();
    await done();
    assert.equal(await page.locator('.proof-item mark').getByText('Lurvareth').count(), 0);
    await typo.click();
    await done();
    await btn('Replace walk with walks').click();
    await done();
    await btn('Done').click();
    const corrected = phrase.replace('cartogapher', 'cartographer').replace(' walk ', ' walks ');
    assert.equal(await label('Description').inputValue(), corrected);
    await btn('Undo').click();
    assert.equal(await label('Description').inputValue(), corrected.replace(' walks ', ' walk '));
    await btn('Redo').click();
    await saved();
    await page.reload();
    await saved();
    await page.keyboard.press('F7');
    await done();
    await label('Writing to review').selectOption({ label: 'Description' });
    await done();
    assert.equal(await page.locator('.proof-item').count(), 0);
    await page.locator('.proof-dictionary summary').click();
    await btn('Forget Lurvareth').click();
    await done();
    assert(await btn('Add Lurvareth to dictionary').isVisible());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '.validation/proofread-mobile.png' });
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth
      )
    );
    await btn('Ignore').first().click();
    await label('English dialect').selectOption('British');
    await done();
    await btn('Done').click();
    await btn('Proofread').click();
    await btn('Close').click();
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    const png = await readFile(await (await download).path());
    assert.equal(CardCodec.readPng(png).card.data.description, corrected);
    assert.deepEqual(errors, []);
    console.log(
      'PASS',
      url,
      'worker, review, fixes, macros, persistence, undo/redo, dictionary, dialect, cancellation, exported PNG'
    );
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
