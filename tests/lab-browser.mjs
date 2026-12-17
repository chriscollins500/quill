// node tests/lab-browser.mjs [--http]
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeServer } from '../server.mjs';
import '../js/card.js';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const server = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
try {
  if (server) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = server
    ? 'http://127.0.0.1:' + server.address().port + '/'
    : new URL('../Quill.html', import.meta.url).href;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  if (!server) await page.context().setOffline(true);
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('request', (r) => {
    if (!/^(file:|blob:|data:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push(r.url());
  });
  await page.goto(url);
  const get = (k) => page.getByLabel(k, { exact: true });
  const btn = (k) => page.getByRole('button', { name: k, exact: true });
  const panel = page.locator('#panel');
  const line = (label, state) =>
    panel
      .locator('.lab-' + state)
      .filter({ hasText: label })
      .first()
      .waitFor();
  const open = async () => {
    await page.locator('#tools').click();
    await panel.getByText('Prompt inspector', { exact: true }).click();
    await get('Preset').waitFor();
  };
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  await saved();
  const original = await get('Description').inputValue();
  const checkWidth = async () =>
    assert(
      await page.evaluate(() => {
        const dlg = document.querySelector('dialog');
        return dlg.scrollWidth <= dlg.clientWidth && document.body.scrollWidth <= innerWidth;
      })
    );
  await open();
  await line('Description', 'ready');
  const trace = panel.locator('details').filter({ hasText: 'Trace the opening, scenario and note' });
  await trace.locator('summary').press('Enter');
  await trace.getByText(/Chat History/).first().waitFor();
  await trace.getByText(/Crown last night/).waitFor();
  await trace.getByText(/finds {{char}} on the roof/).waitFor();
  await trace.getByText(/Swap/).waitFor();
  await checkWidth();
  await get('Include examples').uncheck();
  await line('Example dialogue', 'blocked');
  await get('Preset').selectOption('text');
  await line('Description', 'ready');
  const attach = async (value, name = 'story.json') =>
    get('Preset JSON').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    });
  await attach(
    { story_string: '{{description}}\n{{#if personality}}{{/if}}\n{{scenario}}' },
    'T'.repeat(160) + '.json'
  );
  await line('Personality', 'blocked');
  await trace.getByText(/Story String contains {{scenario}}/).waitFor();
  await checkWidth();
  await btn('Try adding {{personality}}').click();
  await line('Personality', 'ready');
  assert((await get('Story String').inputValue()).includes('{{personality}}'));
  await btn('Restore template').click();
  await line('Personality', 'blocked');
  await attach({ temperature: 0.5 });
  await panel.getByText(/Still showing the previous preset/).waitFor();
  await line('Personality', 'blocked');
  await get('Story String').fill('{{description}}{{personality}}{{scenario}}');
  await line('Personality', 'ready');
  await checkWidth();
  const data = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(
      new File(
        [
          JSON.stringify({
            prompts: [],
            prompt_order: [
              {
                character_id: 100001,
                order: [
                  { identifier: 'charDescription', enabled: false },
                  { identifier: 'chatHistory', enabled: true },
                  { identifier: 'scenario', enabled: false },
                ],
              },
            ],
          }),
        ],
        'custom.json',
        { type: 'application/json' }
      )
    );
    return dt;
  });
  await panel.locator('.lab-report').dispatchEvent('drop', { dataTransfer: data });
  await line('Description', 'blocked');
  await panel.getByText(/global order 100001/).waitFor();
  await trace.getByText(/Enable Scenario in Prompt Manager/).waitFor();
  await trace.getByText(/finds {{char}} on the roof/).waitFor();
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 844 });
    await checkWidth();
  }
  await page.keyboard.press('Escape');
  assert.equal(await get('Description').inputValue(), original);
  await page.reload();
  await saved();
  await open();
  assert.equal(await get('Preset').inputValue(), 'chat');
  assert(await get('Include examples').isChecked());
  await line('Description', 'ready');
  await page.keyboard.press('Escape');
  assert.equal(await get('Description').inputValue(), original);
  const fixture = Cards.blank();
  fixture.data.name = 'Oren';
  fixture.data.extensions.depth_prompt = { prompt: 'Watch the <b>tide</b>.', depth: 2, role: 'user' };
  await page.locator('#load').setInputFiles({
    name: 'Oren.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.getByText('Imported as a new draft').waitFor();
  await saved();
  await open();
  await trace.locator('summary').press('Enter');
  await trace.getByText('Watch the <b>tide</b>.', { exact: true }).waitFor();
  await trace.getByText('Configured for depth 2 as user.', { exact: true }).waitFor();
  assert.equal(await trace.locator('b').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS',
    browser.version(),
    url,
    'mobile settings, template simulation and reset, picker, malformed input, drop, custom prompt order, reload, read-only field trace at 320 and 768 px',
    server ? '' : createHash('sha256').update(readFileSync('Quill.html')).digest('hex')
  );
} finally {
  await browser.close();
  server?.close();
}
