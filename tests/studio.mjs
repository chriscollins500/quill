// Optional end-to-end check for the public studio. No listener, remote host,
// installed SillyTavern or access to an existing browser profile is needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { buildStudio } from '../scripts/studio.mjs';
import '../js/codec.js';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const html = await buildStudio();
const site = 'https://quill.invalid/studio/';
const outer =
  '<!doctype html><title>Test</title><style>*{margin:0;border:0}</style>' +
  '<iframe style="width:100vw;height:99vh" sandbox="allow-scripts allow-downloads allow-modals" src="app.html"></iframe>';
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH });
try {
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
  const errors = [];
  const requests = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url === site || url === site + 'app.html')
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: url === site ? outer : html });
    errors.push('Unexpected request ' + url.slice(0, 120));
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 250));
  });
  const frame = page.frameLocator('iframe');
  const label = (name) => frame.getByLabel(name, { exact: true });
  const status = () => frame.getByText('This tab only', { exact: true }).waitFor({ state: 'attached' });
  const dialogs = [];
  let keepOpen = false;
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.type());
    if (keepOpen) await dialog.dismiss();
    else await dialog.accept();
  });
  const read = async (action) => {
    const [item] = await Promise.all([page.waitForEvent('download'), action()]);
    const chunks = [];
    for await (const data of await item.createReadStream()) chunks.push(data);
    return Buffer.concat(chunks);
  };
  try {
    await page.goto(site);
    await status();
    assert.equal(await frame.locator('body').evaluate(() => globalThis.origin), 'null');
    assert.equal(await frame.locator('#tavern').count(), 0);
    assert.equal(await label('Character name').inputValue(), 'Lyra Vale');
    await frame.locator('#library').click();
    await frame.locator('#close').click();
    await page.reload();
    await status();
    assert.deepEqual(dialogs, [], 'Viewing a sample should not produce a warning');
    assert(await label('Description').evaluate((el) => !el.spellcheck));
    assert(await label('Character name').evaluate((el) => !el.spellcheck));
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 830 });
      assert(
        await frame
          .locator('.split')
          .evaluate(
            (split) =>
              document.body.scrollWidth <= innerWidth && split.getBoundingClientRect().right <= innerWidth
          ),
        'Toolbar overflow at ' + width
      );
    }
    const name = 'Orla of the North';
    await label('Character name').fill(name);
    await label('Description').fill('{{char}} is a cartogapher. She walk to Lurvareth.');
    await label('Proofread').click();
    await frame.getByRole('button', { name: 'Replace cartogapher with cartographer', exact: true }).click();
    await frame.getByRole('button', { name: 'Replace walk with walks', exact: true }).click();
    await frame.getByRole('button', { name: 'Done', exact: true }).click();
    await status();
    const description = '{{char}} is a cartographer. She walks to Lurvareth.';
    assert.equal(await label('Description').inputValue(), description);
    await frame.locator('#new').click();
    await status();
    assert.equal(await label('Character name').inputValue(), '');
    await frame.locator('#library').click();
    await frame.getByText(name, { exact: true }).click();
    await status();
    assert.equal(await label('Description').inputValue(), description);
    const png = await read(() => frame.locator('#export').click());
    assert.equal(png.readUInt32BE(), 0x89504e47);
    await frame.locator('#formats').click();
    assert.doesNotMatch(await frame.locator('#panel').innerText(), /Save to SillyTavern/);
    const json = await read(() => frame.getByText('JSON · V3', { exact: true }).click());
    const exported = JSON.parse(json);
    assert.equal(exported.data.name, name);
    assert.equal(exported.data.description, description);
    await frame.locator('#new').click();
    await status();
    await frame.locator('#load').setInputFiles({ name: 'Orla.png', mimeType: 'image/png', buffer: png });
    await frame.locator('#title').filter({ hasText: name }).waitFor();
    assert.equal(await label('Description').inputValue(), description);
    await label('Description').click();
    await label('Description').fill(description + ' See you at dawn.');
    await status();
    keepOpen = true;
    await Promise.all([
      page.waitForEvent('dialog'),
      page.evaluate(() => {
        setTimeout(() => location.reload(), 0);
      }),
    ]);
    assert.deepEqual(dialogs, ['beforeunload'], 'An edit must remain protected after memory flush');
    assert.equal(await label('Description').inputValue(), description + ' See you at dawn.');
    keepOpen = false;
    await page.reload();
    assert.deepEqual(dialogs, ['beforeunload', 'beforeunload']);
    await status();
    assert.equal(await label('Character name').inputValue(), 'Lyra Vale');
    await frame.locator('#library').click();
    assert.doesNotMatch(await frame.locator('#panel').innerText(), /Orla of the North|Saved in this browser/);
    assert.deepEqual(
      requests,
      Array(3)
        .fill([site, site + 'app.html'])
        .flat()
    );
    assert.deepEqual(errors, []);
    console.log(
      'Sandbox, draft isolation, Harper, PNG, JSON, reimport and mobile layout passed.',
      browser.version(),
      'studio SHA-256',
      createHash('sha256').update(html).digest('hex')
    );
  } catch (error) {
    console.error(
      errors,
      await frame
        .locator('body')
        .innerText({ timeout: 2000 })
        .then(
          (s) => s.slice(-450),
          () => ''
        )
    );
    throw error;
  }
} finally {
  await browser.close();
}
