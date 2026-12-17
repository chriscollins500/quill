// node tests/dialogue-browser.mjs. --component runs a component-only check before bundling.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import '../js/codec.js';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
const file = (name) => new URL('../' + name, import.meta.url);
const digest = (name) =>
  createHash('sha256')
    .update(readFileSync(file(name)))
    .digest('hex');
const component = process.argv.includes('--component');
try {
  const page = await browser.newPage({
    acceptDownloads: true,
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(file:|data:|blob:|http:\/\/127\.0\.0\.1:31103\/)/.test(r.url())) errors.push(r.url());
  });
  page.setDefaultTimeout(6000);
  const label = (name) => page.getByLabel(name, { exact: true });
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const field = label('Example dialogue');
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  if (component) {
    const html = readFileSync(file('index.html'), 'utf8').split('\n')
      .filter(line => !['<script ', '<link ', '<img '].some(tag => line.includes(tag))).join('\n');
    await page.route('**/*', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await page.goto('http://127.0.0.1:31103/');
    await page.addStyleTag({ content: readFileSync(file('style.css'), 'utf8') });
    for (const path of ['js/ui.js', 'js/dialogue.js'])
      await page.addScriptTag({ content: readFileSync(file(path), 'utf8') });
    await page.evaluate(() => {
      const { button, input, close } = UI;
      const target = input('Example dialogue', '<START>\n{{user}}: Hi?\n{{char}}: Hello', '', 'area');
      document.querySelector('#fields').append(
        target,
        button('Compose examples', null, () =>
          Dialogue.open({
            data: { name: 'Lyra Vale', mes_example: target.value },
            apply(text) {
              target.value = text;
              close();
            },
          })
        )
      );
    });
  } else {
    await page.context().setOffline(true);
    await page.goto(file('Quill.html').href);
    await saved();
    await page.locator('nav').getByText('Dialogue', { exact: true }).click();
  }
  const open = () => btn('Compose examples').click();
  const width = async () =>
    assert(
      await page.evaluate(() => {
        const d = document.querySelector('dialog');
        return d.scrollWidth <= d.clientWidth;
      })
    );
  const first = await field.inputValue();
  await open();
  await width();
  assert.equal(await label('You · Message 1').inputValue(), first.split('{{user}}: ')[1].split('\n')[0]);
  await btn('Add scene').click();
  await btn('Try a question').click();
  assert.match(await label('You · Message 1').inputValue(), /\?$/);
  await label('You · Message 1').fill('Did you lose this?');
  await label('Lyra Vale · Message 2').fill('Yes, {{user}}!');
  await label('Lyra Vale · Message 2').press('Control+Enter');
  await label('You · Message 3').fill('Thought so.');
  await btn('Remove last message').click();
  await btn('Undo removal').click();
  assert.equal(await label('You · Message 3').inputValue(), 'Thought so.');
  await btn('Swap speakers').click();
  assert.equal(await label('Lyra Vale · Message 1').inputValue(), 'Did you lose this?');
  await btn('Swap speakers').click();
  await width();
  await btn('Paste script').click();
  await label('Script').fill('Alex: Hey\nLyra Vale: Good morning!');
  assert(await btn('Add pasted scenes').isDisabled());
  await label('Your name in the script').fill('Alex');
  await width();
  await btn('Add pasted scenes').click();
  const expected =
    first +
    '\n<START>\n{{user}}: Did you lose this?\n{{char}}: Yes, {{user}}!\n{{user}}: Thought so.\n<START>\n{{user}}: Hey\n{{char}}: Good morning!';
  await page.getByText('Preview card text', { exact: true }).click();
  assert.equal(await label('Text saved to the card').inputValue(), expected);
  await btn('Use examples').click();
  assert.equal(await field.inputValue(), expected);
  if (!component) {
    await saved();
    const pending = page.waitForEvent('download');
    await page.locator('#export').click();
    const bytes = readFileSync(await (await pending).path());
    assert.equal(CardCodec.readPng(bytes).card.data.mes_example, expected);
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  const raw = 'Unknown speaker: Unrecognized old example.\nFreeform text.';
  await field.fill(raw);
  await open();
  await btn('Paste script').click();
  await label('Script').fill('You: Hi\nAssistant: Good morning!');
  await btn('Add pasted scenes').click();
  await btn('Append scenes').click();
  assert.equal(await field.inputValue(), raw + '\n<START>\n{{user}}: Hi\n{{char}}: Good morning!');
  await field.fill(raw);
  await open();
  await label('You · Message 1').fill('Hello');
  await label('Lyra Vale · Message 2').fill('Welcome');
  await label('Replace original instead of appending').check();
  assert(await btn('Replace original').isDisabled());
  await page.getByText('Preview card text', { exact: true }).click();
  assert.equal(
    await label('Text saved to the card').inputValue(),
    '<START>\n{{user}}: Hello\n{{char}}: Welcome'
  );
  await label('Confirm replacement').check();
  await btn('Replace original').click();
  assert.equal(await field.inputValue(), '<START>\n{{user}}: Hello\n{{char}}: Welcome');
  if (!component) {
    await page.locator('#undo').click();
    assert.equal(await field.inputValue(), raw);
  }
  await open();
  await label('You · Message 1').fill('Discard this');
  await page.keyboard.press('Escape');
  assert.equal(await field.inputValue(), component ? '<START>\n{{user}}: Hello\n{{char}}: Welcome' : raw);
  assert.deepEqual(errors, []);
  console.log(
    'PASS',
    component ? 'dialogue component' : 'offline bundle, PNG and undo',
    browser.version(),
    digest(component ? 'js/dialogue.js' : 'Quill.html'),
    'mobile, scenes, paste, append, replacement confirmation and cancel'
  );
} finally {
  await browser.close();
}
