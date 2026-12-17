// Run after the Pages build with node tests/website.mjs [--export].
// SITE_URL selects the deployed site instead of starting a local preview.
// PLAYWRIGHT_PATH and BROWSER_PATH select installed Playwright and an H.264-capable Chromium build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startPreview } from '../scripts/preview.mjs';
import '../js/codec.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const exportPng = process.argv.includes('--export');
const preview = process.env.SITE_URL
  ? null
  : await startPreview({
      output: fileURLToPath(new URL('../dist/', import.meta.url)),
      prefix: '/quill/',
    });
const errors = [];
let browser;
try {
  const site = new URL(process.env.SITE_URL || preview.url);
  if (!site.pathname.endsWith('/')) site.pathname += '/';
  assert(!site.username && !site.password && !site.hash && !site.search, 'Use the plain site URL.');
  assert(
    site.href === 'https://chriscollins500.github.io/quill/' ||
      (['localhost', '127.0.0.1', '[::1]'].includes(site.hostname) && site.protocol === 'http:'),
    'Use the Quill Pages URL or a loopback preview.'
  );
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  console.log('Chromium', browser.version(), site.href);
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    acceptDownloads: exportPng,
    serviceWorkers: 'block',
  });
  context.setDefaultTimeout(15000);
  context.setDefaultNavigationTimeout(45000);
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue();
    if (
      url.origin !== site.origin ||
      !url.pathname.startsWith(site.pathname) ||
      !['GET', 'HEAD'].includes(request.method())
    ) {
      errors.push('Blocked request to ' + url.origin + url.pathname);
      return route.abort();
    }
    // A server redirect must not silently transfer the browser to another site.
    const response = await route.fetch({ maxRedirects: 0, timeout: 45000 });
    try {
      if (!response.ok()) {
        errors.push(response.status() + ' ' + url.pathname);
        return await route.abort();
      }
      await route.fulfill({ response });
    } finally {
      await response.dispose();
    }
  });
  await context.routeWebSocket('**/*', (socket) => {
    errors.push('Unexpected WebSocket');
    socket.close();
  });
  for (const [width, height] of [
    [320, 680],
    [390, 844],
    [1440, 900],
  ]) {
    const page = await context.newPage();
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => window.innerWidth), width);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.goto(site.href);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.locator('.lyra').evaluate((img) => img.decode());
    await fits(page, 'landing page');
    await page.keyboard.press('Tab');
    await focused(page.locator('.skip'));
    const menu = page.locator('.menu');
    const links = page.locator('#links');
    if (width < 400) {
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert(await links.isHidden());
      await menu.press('Enter');
      await links.waitFor();
      assert.equal(await menu.getAttribute('aria-expanded'), 'true');
      await fits(page, 'navigation');
      await page.keyboard.press('Escape');
      await links.waitFor({ state: 'hidden' });
      await focused(menu);
      await menu.click();
      await links.getByRole('link', { name: 'Formats' }).click();
      await links.waitFor({ state: 'hidden' });
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      await page.waitForURL(new URL('#formats', site).href);
    } else {
      assert(await menu.isHidden());
      assert(await links.isVisible());
    }
    const quote = page.locator('.voice blockquote');
    const opening = await quote.innerText();
    await page.getByRole('button', { name: 'Next line from Lyra' }).click();
    assert.notEqual(await quote.innerText(), opening);
    await formats(page);
    await gallery(page);
    await fits(page, 'gallery');
    if (width === 1440) {
      await tour(page);
      await studio(page, site);
    }
    assert.deepEqual(errors, [], 'Website errors at ' + width + 'px: ' + errors.join('\n'));
    await page.close();
    console.log(width + 'px passed');
  }
} finally {
  await browser?.close();
  preview?.server.close();
}

async function fits(page, section) {
  const width = page.viewportSize().width;
  const actual = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(actual <= width, section + ' is ' + actual + 'px wide at ' + width + 'px');
}

async function focused(locator) {
  await locator.and(locator.page().locator(':focus')).waitFor();
}

async function choose(page, group, key) {
  const selector = page.locator('[data-selector="' + group + '"]');
  const button = selector.locator('[data-pick="' + key + '"]');
  await button.scrollIntoViewIfNeeded();
  await button.press('Enter');
  assert.equal(await selector.locator('[aria-pressed="true"]').getAttribute('data-pick'), key);
}

async function formats(page) {
  const titles = new Set();
  for (const format of ['json', 'charx', 'byaf', 'qst', 'png']) {
    await choose(page, 'formats', format);
    assert.equal((await page.locator('.picker .file').innerText()).toLowerCase(), '.' + format);
    const title = await page.locator('.picker h3').innerText();
    assert(title.trim() && !titles.has(title), 'Missing or repeated guidance for ' + format);
    titles.add(title);
    await fits(page, format);
  }
  await page.keyboard.press('ArrowLeft');
  await focused(page.locator('[data-pick="qst"][aria-pressed="true"]'));
  await page.keyboard.press('ArrowRight');
  await focused(page.locator('[data-pick="png"][aria-pressed="true"]'));
}

async function gallery(page) {
  const opener = page.locator('[data-expand]');
  const caption = page.locator('#description');
  for (const view of ['guide', 'preview', 'editor']) {
    const previous = await caption.innerText();
    await choose(page, 'screen', view);
    const path = 'media/' + view + '.webp';
    const screen = page.locator('#screen');
    await screen.evaluate((img) => img.decode());
    assert((await screen.getAttribute('alt')).trim());
    assert((await screen.getAttribute('src')).endsWith(path));
    assert((await opener.getAttribute('href')).endsWith(path));
    assert.notEqual(await caption.innerText(), previous);
    if (view !== 'preview') continue;
    await opener.press('Enter');
    const photo = page.locator('dialog[open] img');
    await photo.waitFor();
    assert.equal(
      await photo.evaluate(async (img) => {
        await img.decode();
        return img.currentSrc;
      }),
      await screen.evaluate((img) => img.currentSrc)
    );
    await page.getByRole('button', { name: 'Close viewer' }).click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await focused(opener);
  }
}

async function tour(page) {
  const opener = page.locator('.hero [data-tour]');
  await opener.press('Enter');
  const viewer = page.getByRole('dialog');
  await viewer.waitFor();
  const video = viewer.locator('video');
  await video.waitFor();
  await focused(viewer.getByRole('button', { name: 'Close viewer' }));
  assert(
    await video.evaluate((v) => v.canPlayType('video/mp4; codecs="avc1.640028"')),
    'Select an H.264-capable browser with BROWSER_PATH.'
  );
  await video.evaluate((v) => {
    if (v.textTracks[0].mode === 'disabled') v.textTracks[0].mode = 'hidden';
  });
  await page.waitForFunction(() => {
    const v = document.querySelector('dialog video');
    if (v.error) throw new Error(v.error.message);
    if (v.querySelector('track').readyState === 3) throw new Error('Caption track failed to load.');
    const quality = v.getVideoPlaybackQuality();
    return (
      v.currentTime > 0.1 &&
      quality.totalVideoFrames > quality.droppedVideoFrames &&
      v.textTracks[0].cues?.length === 8
    );
  });
  assert.deepEqual(await video.evaluate((v) => [v.videoWidth, v.videoHeight, v.duration]), [1600, 900, 30]);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  await focused(opener);
  await page.waitForFunction(() => document.querySelector('dialog video').paused);
  console.log('Tour decoded, eight caption cues loaded, Escape paused playback.');
}

async function studio(page, site) {
  await page.locator('.hero a[href="studio/"]').click();
  await page.waitForURL(new URL('studio/', site).href);
  const sandbox = await page.locator('iframe').evaluate((el) => Array.from(el.sandbox));
  assert(sandbox.includes('allow-scripts') && sandbox.includes('allow-downloads'));
  assert(!sandbox.includes('allow-same-origin'), 'The hosted editor must keep its isolated origin.');
  const frame = page.frameLocator('iframe');
  const name = frame.getByLabel('Character name', { exact: true });
  await name.waitFor({ timeout: 45000 });
  assert.equal(await name.inputValue(), 'Lyra Vale');
  await frame.locator('#portrait').evaluate((img) => img.decode());
  console.log('Studio loaded Lyra Vale and portrait.');
  if (!exportPng) return;
  const dismiss = frame.getByRole('button', { name: 'Dismiss introduction' });
  if (await dismiss.isVisible()) await dismiss.click();
  const [download] = await Promise.all([page.waitForEvent('download'), frame.locator('#export').click()]);
  assert.equal(await download.failure(), null);
  assert.equal(download.suggestedFilename(), 'Lyra Vale.png');
  const png = CardCodec.readPng(await readFile(await download.path()), { verifyExport: true });
  assert.equal(png.card.data.name, 'Lyra Vale');
  assert.equal(png.card.data.first_mes, png.legacy.data.first_mes);
  assert.match(png.card.data.first_mes, /Crown/);
  assert.equal(png.card.data.character_book.entries[0].comment, 'Aurel');
  console.log('Verified PNG export, V2 and V3 greeting and lore entry.');
}
