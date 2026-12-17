import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { makeServer } from '../server.mjs';
import { reviewFixture } from './review-fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
const server = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
const hash = (b) => createHash('sha256').update(b).digest('hex');
try {
  if (server) await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = server
    ? 'http://127.0.0.1:' + server.address().port + '/'
    : new URL('../Quill.html', import.meta.url).href;
  const page = await browser.newPage({ viewport: { width: 768, height: 850 }, acceptDownloads: true });
  const errors = [];
  page.setDefaultTimeout(6500);
  page.on('pageerror', (e) => errors.push(e.message));
  if (!server) await page.context().setOffline(true);
  await page.goto(url);
  await page.locator('#formats').click();
  const review = page.locator('.export-review');
  assert.equal(await review.count(), 1, 'Export options need a review before a file leaves the editor');
  const inspect = async (format) => {
    if (!(await review.locator('summary').first().isVisible())) throw Error('Missing review summary');
    if (!(await review.evaluate((n) => n.open))) await review.locator('summary').first().click();
    await review.getByLabel('File to review').selectOption(format);
    await review.getByRole('button', { name: 'Inspect file' }).click();
    await review.getByRole('button', { name: 'Download reviewed file' }).waitFor();
    return review.innerText();
  };
  const download = async () => {
    const pending = page.waitForEvent('download');
    await review.getByRole('button', { name: 'Download reviewed file' }).click();
    const file = await pending;
    return { bytes: await readFile(await file.path()), name: file.suggestedFilename() };
  };
  const example = await inspect('png');
  assert.match(example, /portrait/i);
  const sample = await download();
  assert.equal(CardCodec.readPng(sample.bytes, { verifyExport: true }).card.data.name, 'Lyra Vale');
  const doc = await reviewFixture();
  const archive = await CardIO.export(doc, 'byaf');
  await page
    .locator('#load')
    .setInputFiles({ name: 'test.byaf', mimeType: 'application/octet-stream', buffer: Buffer.from(archive) });
  await page.getByText('Imported as a new draft', { exact: true }).waitFor();
  await page.locator('#formats').click();
  assert.match(await inspect('charx'), /2 saved messages/);
  const history = page.getByLabel('Include saved chats and swipes');
  await history.uncheck();
  assert.equal(await review.getByRole('button', { name: 'Download reviewed file' }).count(), 0);
  const noHistory = await inspect('byaf');
  assert.match(noHistory, /0 saved messages/);
  assert.match(noHistory, /2 archive scenarios/);
  assert.match(noHistory, /SillyTavern skips them on BYAF import\. future_box/);
  assert.match(noHistory, /2 portraits/);
  assert.match(noHistory, /1 background/);
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 840 });
    assert(
      await page.locator('#modal').evaluate((m) => m.scrollWidth <= m.clientWidth),
      'Overflow at ' + width
    );
    if (process.argv.includes('--screenshots')) {
      await mkdir('.validation', { recursive: true });
      await page.screenshot({ path: '.validation/review-' + width + '.png' });
    }
  }
  const copy = await download();
  assert.match(copy.name, /no history\.byaf$/);
  const reopened = await CardIO.open(copy.bytes, copy.name);
  assert.equal(reopened.card.data.extensions.future_box.enabled, false);
  assert.equal(Byaf.workspace(reopened).scenarios[0].messages.length, 0);
  await page.locator('#formats').click();
  assert(await history.isChecked());
  assert.match(await inspect('profile'), /0 saved messages/);
  const profile = await download();
  assert.match(profile.name, /profile\.png$/);
  const result = CardCodec.readPng(profile.bytes, { verifyExport: true });
  assert.equal(CardCodec.readPng(profile.bytes).files.size, 0);
  for (const card of [result.card, result.legacy]) {
    assert.equal(card.data.first_mes, doc.card.data.first_mes);
    assert(!JSON.stringify(card).includes('PRIVATE'));
    assert(!card.data.extensions.future_box);
  }
  assert.equal(result.card.data.name, doc.card.data.name);
  assert.deepEqual(errors, []);
  console.log(
    'PASS export review',
    browser.version(),
    server ? 'HTTP' : 'portable',
    hash(await readFile('Quill.html'))
  );
} finally {
  await browser.close();
  server?.close();
}
