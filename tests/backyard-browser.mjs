// Run against the standalone app, or pass --http for the local server.
// --examples also checks the research fixture from the Backyard v1 release.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { makeServer } from '../server.mjs';
import '../js/codec.js';
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const hash = (b) => createHash('sha256').update(b).digest('hex');
const encode = (value) => Buffer.from(JSON.stringify(value));
const stamp = '2026-01-02T03:04:05Z';
const times = { createdAt: stamp, updatedAt: stamp };
const portrait = readFileSync('assets/blank.png');
const character = {
  schemaVersion: 1,
  id: 'ora',
  name: 'Ora',
  displayName: 'Ora Finch',
  isNSFW: false,
  persona: 'A cartographer.',
  ...times,
  loreItems: [{ key: 'star', value: 'North' }],
  images: [{ path: 'images/start.png', label: 'Original' }],
};
const manifest = {
  schemaVersion: 1,
  createdAt: stamp,
  characters: ['characters/ora/character.json'],
  scenarios: ['scenarios/start.json', 'scenarios/end.json'],
};
const first = {
  schemaVersion: 1,
  title: 'Morning',
  narrative: 'Out on the river.',
  formattingInstructions: 'In character.',
  firstMessages: [{ characterID: 'ora', text: 'There!' }],
  exampleMessages: [{ characterID: 'ora', text: 'Follow the river.' }],
  backgroundImage: 'backgrounds/morning.png',
  canDeleteExampleMessages: true,
  minPEnabled: true,
  minP: 0.1,
  temperature: 1,
  topK: 35,
  topP: 0.8,
  repeatPenalty: 1.2,
  repeatLastN: 0,
  grammar: null,
  promptTemplate: null,
  extraData: { untouched: [false, 0, '', null, { plugin: 'future' }] },
  messages: [
    { type: 'human', ...times, text: '<img src="https://example.invalid/trap.jpg">' },
    {
      type: 'ai',
      outputs: [
        { ...times, text: 'East', activeTimestamp: stamp },
        { ...times, text: 'West', activeTimestamp: '2026-01-03T03:04:05Z' },
      ],
    },
  ],
};
const second = {
  ...first,
  title: 'Sunset',
  narrative: 'An old inn.',
  firstMessages: [],
  messages: [],
  exampleMessages: [],
};
delete second.backgroundImage;
const fixture = CardCodec.writeZip(
  new Map([
    ['manifest.json', encode(manifest)],
    [manifest.characters[0], encode(character)],
    [manifest.scenarios[0], encode(first)],
    [manifest.scenarios[1], encode(second)],
    ['characters/ora/images/start.png', portrait],
    ['backgrounds/morning.png', portrait],
  ])
);
const server = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH,
});
try {
  if (server) await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = server
    ? 'http://127.0.0.1:' + server.address().port + '/'
    : new URL('../Quill.html', import.meta.url).href;
  console.log(
    browser.version(),
    url,
    hash(readFileSync(server ? 'js/backyard.js' : 'Quill.html')),
    hash(fixture)
  );
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1280, height: 830 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (!/^(blob:|data:|file:|http:\/\/127\.0\.0\.1:)/.test(r.url())) errors.push('Unexpected request');
  });
  if (!server) await page.context().setOffline(true);
  page.setDefaultTimeout(6500);
  await page.addInitScript(() => {
    const create = URL.createObjectURL,
      revoke = URL.revokeObjectURL;
    window.previewURLs = new Set();
    URL.createObjectURL = (b) => {
      const value = create(b);
      if (document.querySelector('.backyard-editor') && b.type.startsWith('image/')) previewURLs.add(value);
      return value;
    };
    URL.revokeObjectURL = (v) => {
      previewURLs.delete(v);
      revoke(v);
    };
  });
  const editor = page.locator('.backyard-editor');
  const screenshot = async (name) => {
    if (process.argv.includes('--screenshots'))
      await page.screenshot({ path: '.validation/byaf-' + name + '.png', animations: 'disabled' });
  };
  const btn = (name) => editor.getByRole('button', { name, exact: true });
  const field = (name) => editor.getByLabel(name, { exact: true });
  const read = async (bytes) => {
    await page
      .locator('#load')
      .setInputFiles({ name: 'test.byaf', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    await page.getByText('Imported as a new draft', { exact: true }).waitFor();
  };
  const open = async () => {
    await page.locator('#tools').click();
    await page.locator('#panel').getByText('Scenarios & images', { exact: false }).first().click();
    await field('Scenario title').waitFor();
  };
  const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
  const fit = async (width) => {
    await page.setViewportSize({ width, height: 775 });
    assert(
      await page.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth),
      'Horizontal overflow at ' + width
    );
  };
  const released = () => page.waitForFunction(() => previewURLs.size === 0);
  const download = async (format = 'BYAF archive', history = true) => {
    await page.locator('#formats').click();
    if (!history) await screenshot('export');
    if (!history) await page.getByLabel('Include saved chats and swipes').uncheck();
    const capture = page.waitForEvent('download');
    await page.locator('#panel').getByText(format, { exact: false }).first().click();
    const file = await capture;
    assert.match(file.suggestedFilename(), /\.byaf$/i);
    return CardCodec.readZip(readFileSync(await file.path()));
  };
  await page.goto(url);
  await saved();
  await read(fixture);
  await page.locator('#check').click();
  await page.locator('#panel').getByText('Scenarios & images', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await open();
  assert.equal(await field('Scenario title').inputValue(), 'Morning');
  await editor.locator('.byaf-preview img').evaluate((img) => img.decode());
  assert.equal(await page.evaluate(() => previewURLs.size), 1);
  await screenshot('story');
  await field('Scenario title').fill('Cancelled');
  await page.keyboard.press('Escape');
  await released();
  await open();
  assert.equal(await field('Scenario title').inputValue(), 'Morning');
  await btn('Images').click();
  await page.mouse.click(2, 2);
  await released();
  await open();
  await fit(320);
  await btn('History').click();
  await released();
  assert.equal(await editor.locator('.byaf-speech img').count(), 0);
  assert.equal(await editor.locator('.byaf-speech').last().innerText(), 'West');
  await field('Message 2 swipe').selectOption('0');
  assert.equal(await editor.locator('.byaf-speech').last().innerText(), 'East');
  await fit(375);
  await btn('Duplicate').click();
  assert.equal(await field('Scenario').inputValue(), '2');
  await field('Scenario title').fill('Midnight');
  await field('Narrative').fill('The moon rises.');
  await field('First message').fill('What a night!');
  await btn('Add example').click();
  await field('Example 2').fill('Over the ridge.');
  await field('Choose background').setInputFiles('assets/blank.png');
  await page.waitForFunction(
    () =>
      document.querySelector('.backyard-editor select[aria-label="Scene background"]').options.length === 3
  );
  await btn('Settings').click();
  await fit(320);
  await field('Full display name').fill('Ora, evening cartographer');
  await field('Mark as NSFW in Backyard and SillyTavern').check();
  await field('Temperature').fill('');
  await btn('Story').click();
  assert(await field('Temperature').isVisible());
  await field('Temperature').fill('0');
  await field('Enable Min P').uncheck();
  await field('Prompt template').selectOption('ChatML');
  await btn('New').click();
  await field('Scenario title').fill('Daybreak');
  await field('First message').fill('Another day.');
  await field('Scenario').selectOption('2');
  await btn('Make first').click();
  await btn('Images').click();
  await field('Add portrait').setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg/>'),
  });
  await editor.locator('.byaf-error').waitFor();
  assert.equal(await editor.locator('.byaf-card').count(), 1);
  await field('Add portrait').setInputFiles('assets/lyra.png');
  await field('Portrait 2 label').fill('Night');
  await btn('Make portrait 2 main').click();
  assert.equal(await field('Portrait 1 label').inputValue(), 'Night');
  await fit(320);
  await btn('Enlarge Portrait 1').click();
  await fit(320);
  await btn('Shrink Portrait 1').click();
  await fit(660);
  await fit(1280);
  await btn('Apply changes').click();
  await editor.waitFor({ state: 'detached' });
  await saved();
  await page.locator('#undo').click();
  await open();
  assert.equal(await field('Scenario title').inputValue(), 'Morning');
  assert.equal(await field('Scenario').locator('option').count(), 2);
  await btn('Images').click();
  assert.equal(await editor.locator('.byaf-card img').count(), 1);
  await btn('Cancel').click();
  await page.locator('#redo').click();
  await saved();
  await page.reload();
  await saved();
  await open();
  assert.equal(await field('Scenario title').inputValue(), 'Midnight');
  await btn('Cancel').click();
  await released();
  const files = await download();
  const json = (key) => JSON.parse(new TextDecoder().decode(files.get(key)));
  const result = json('manifest.json');
  assert.equal(result.scenarios.length, 4);
  assert.deepEqual(result.scenarios.slice(1, 3), manifest.scenarios);
  assert.deepEqual(json(result.scenarios[1]), first);
  assert.deepEqual(json(result.scenarios[2]), second);
  const midnight = json(result.scenarios[0]);
  assert.notEqual(midnight.backgroundImage, first.backgroundImage);
  assert.deepEqual(midnight, {
    ...first,
    title: 'Midnight',
    narrative: 'The moon rises.',
    temperature: 0,
    minPEnabled: false,
    promptTemplate: 'ChatML',
    firstMessages: [{ characterID: 'ora', text: 'What a night!' }],
    exampleMessages: [...first.exampleMessages, { characterID: 'ora', text: 'Over the ridge.' }],
    backgroundImage: midnight.backgroundImage,
  });
  assert.deepEqual(json(result.scenarios[3]).firstMessages, [{ characterID: 'ora', text: 'Another day.' }]);
  const updated = json(result.characters[0]);
  assert.equal(updated.displayName, 'Ora, evening cartographer');
  assert.equal(updated.isNSFW, true);
  const images = updated.images;
  assert.equal(images[0].label, 'Night');
  assert.deepEqual(images.slice(1), character.images);
  assert.equal(hash(files.get('characters/ora/' + images[0].path)), hash(readFileSync('assets/lyra.png')));
  for (const path of [midnight.backgroundImage, first.backgroundImage, 'characters/ora/' + images[1].path])
    assert.equal(hash(files.get(path)), hash(portrait), path);
  const copy = await download('SillyTavern BYAF', false);
  for (const path of result.scenarios)
    assert.deepEqual(JSON.parse(new TextDecoder().decode(copy.get(path))).messages, []);
  const adapted = await download('SillyTavern BYAF');
  const host = JSON.parse(new TextDecoder().decode(adapted.get(result.scenarios[0])));
  assert.equal(host.messages[0].createdAt, Date.parse(stamp));
  assert.equal(host.messages[1].outputs[1].text, 'West');
  await read(CardCodec.writeZip(adapted));
  const restored = await download();
  for (const [path, data] of files)
    assert.equal(hash(restored.get(path)), hash(data), 'Host reimport ' + path);
  if (process.argv.includes('--examples')) {
    await page.reload();
    await saved();
    const real = readFileSync('tests/external/byaf/backyard-v1-3.byaf');
    const source = await CardCodec.readZip(real);
    await read(real);
    await open();
    assert.equal(await field('Scenario').locator('option').count(), 2);
    await btn('Images').click();
    assert.equal(await editor.locator('.byaf-card img').count(), 3);
    await editor
      .locator('.byaf-card img')
      .evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())));
    await btn('Apply changes').click();
    await editor.waitFor({ state: 'detached' });
    const exported = await download();
    for (const [path, data] of source) assert.equal(hash(exported.get(path)), hash(data), path);
    console.log(
      'PASS official BYAF v1 source, all original records and three images byte-for-byte',
      hash(real)
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    'PASS BYAF import, dismiss, preview lifecycle, history, duplication, settings, new scene, reordering, uploads, mobile, undo, redo, reload, native and SillyTavern archive round trip'
  );
} finally {
  await browser.close();
  server?.close();
}
