// Exercise the keyboard path with fresh Chromium profiles, using no page clicks, focus() or form fills.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { makeServer } from '../server.mjs';
import '../js/codec.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
const server = process.argv.includes('--http') ? makeServer(randomBytes(32).toString('hex')) : null;
const html = new URL('../Quill.html', import.meta.url);
const failures = [];
try {
  if (server) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = server ? 'http://127.0.0.1:' + server.address().port + '/' : html.href;
  const build = server ? 'served' : createHash('sha256').update(await readFile(html)).digest('hex');
  console.log('Chromium', browser.version(), build);
  for (const width of [320, 768]) {
    const viewport = { width, height: width === 320 ? 640 : 900 };
    const page = await browser.newPage({ viewport, acceptDownloads: true });
    page.on('pageerror', (e) => failures.push(width + ': ' + e.message));
    page.setDefaultTimeout(15000);
    if (!server) await page.context().setOffline(true);
    await page.goto(url);
    const saved = () => page.locator('#saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
    await saved();
    const label = (name) => page.getByLabel(name, { exact: true });
    assert.equal(await label('Character name').inputValue(), 'Lyra Vale');
    // Capture short-lived status updates. A hidden region or a background region under
    // a modal cannot reliably announce a change to assistive technology.
    await page.evaluate(() => {
      window.messages = [];
      new MutationObserver((mutations) => {
        for (const { target } of mutations) {
          const live = target.closest?.('[role=status],[role=alert],[aria-live]');
          if (!live || !live.checkVisibility()) continue;
          if (document.querySelector('dialog[open]') && !live.closest('dialog')) continue;
          const content = live.textContent.trim();
          if (content && window.messages.at(-1) !== content) window.messages.push(content);
        }
      }).observe(document.body, { subtree: true, childList: true });
    });
    const order = [];
    const check = (ok, what) => {
      if (!ok) failures.push(width + ': ' + what);
    };
    const press = (key) => page.keyboard.press(key);
    const text = (value) => page.keyboard.type(value);
    async function focus(reason, expected) {
      const state = await page.evaluate(() => {
        const a = document.activeElement;
        const name =
          a === document.body
            ? 'body'
            : a.getAttribute('aria-label') || a.querySelector('.choice b')?.textContent ||
              a.innerText.trim().split('\n')[0].slice(0, 64);
        const r = a.getBoundingClientRect();
        const hit = (x, y) => a.contains(document.elementFromPoint(x, y));
        // Midpoints avoid mistaking rounded corners for an obstructing element.
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        const onScreen =
          hit(x, y) && hit(x, r.top + 2) && hit(x, r.bottom - 2) && hit(r.left + 2, y) && hit(r.right - 2, y);
        const dialog = document.querySelector('dialog[open]');
        const container = dialog || document.documentElement;
        const style = getComputedStyle(a);
        const ringClipped =
          a.matches('.split button, nav button') && Number.parseFloat(style.outlineOffset) >= 0 &&
          getComputedStyle(a.parentElement).overflow !== 'visible';
        return {
          name,
          onScreen,
          ringClipped,
          focusVisible: a.matches(':focus-visible'),
          inDialog: !dialog || dialog.contains(a),
          overflow: container.scrollWidth > container.clientWidth,
          location: [r.x, r.y, r.width, r.height].map(Math.round),
        };
      });
      order.push(state.name);
      if (expected) check(state.name === expected, reason + ': expected ' + expected + ', got ' + state.name);
      check(
        state.inDialog && state.focusVisible && !state.ringClipped && state.onScreen && !state.overflow,
        reason + ' ' + JSON.stringify(state)
      );
      return state.name;
    }
    async function tabTo(name) {
      for (let step = 0; step < 50; step++) {
        await press('Tab');
        if (await focus('Tab to ' + name) === name) return;
      }
      throw Error('Did not reach ' + name + ': ' + order.join(' > '));
    }
    const expectDialog = async (title, initial = 'Close') => {
      await page.getByRole('dialog', { name: title, exact: true }).waitFor();
      await focus(title, initial);
    };
    async function escape(name) {
      await press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      // The native close event, then the next paint, precede inspecting the opener.
      await page.evaluate(() =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await focus('Escape', name);
    }
    async function palette() {
      await press('Control+k');
      await expectDialog('Find tools and fields', 'Search tools and fields');
    }
    async function command(name) {
      await palette();
      await text(name);
      assert.equal(await page.locator('.command[aria-selected=true] span').innerText(), name);
      await press('Enter');
    }

    await tabTo('Dialogue');
    await press('Enter');
    await focus('Switch section', 'Dialogue');
    await tabTo('First message');
    await palette();
    await escape('First message');
    await press('Control+a');
    await press('Backspace');
    await text('I am a cartogapher. Hello, {{user');
    await press('F7');
    await expectDialog('Spelling & grammar');
    const typo = 'Replace cartogapher with cartographer';
    await page.getByRole('button', { name: typo, exact: true }).waitFor();
    await tabTo(typo);
    await press('Enter');
    await page.locator('.proof-status').filter({ hasText: 'checked' }).waitFor();
    await focus('After correction', 'Writing to review');
    await escape('First message');
    const greeting = 'I am a cartographer. Hello, {{user}}!';
    assert.equal(await label('First message').inputValue(), greeting.slice(0, -3));
    check(
      await label('First message').evaluate((e) => e.selectionStart === e.value.length),
      'The typing position did not follow a correction before the end of the field'
    );
    await command('Check card');
    await expectDialog('Compatibility check');
    const warning = 'Add }} to close the macro';
    assert((await page.locator('#panel').innerText()).includes(warning));
    check(
      await page.locator('dialog').evaluate((d, note) => {
        const desc = d.getAttribute('aria-describedby');
        return desc && document.getElementById(desc)?.textContent.includes(note);
      }, warning),
      'No accessible dialog description for macro warning'
    );
    await escape('First message');
    // Keep collecting diagnostics after a failed Escape without masking the failure.
    if (!(await label('First message').evaluate((e) => e === document.activeElement))) await command('First message');
    await press('Control+End');
    await text('}}!');
    assert.equal(await label('First message').inputValue(), greeting);
    await command('Character name');
    await focus('Character name', 'Character name');
    await press('Control+a');
    await press('Backspace');
    await press('Control+s');
    await page.getByText('Give the character a name.', { exact: true }).waitFor({ state: 'attached' });
    await focus('Required field', 'Character name');
    await text('Lyra Vale');
    await saved();
    await command('Export options');
    await expectDialog('Export card');
    await tabTo('PNG character card');
    await escape('Character name');
    await command('Export options');
    await expectDialog('Export card');
    await tabTo('PNG character card');
    const out = page.waitForEvent('download');
    await press('Enter');
    const download = await out;
    const file = await download.path();
    assert.equal(download.suggestedFilename(), 'Lyra Vale.png');
    const buffer = await readFile(file);
    const { card, legacy } = CardCodec.readPng(buffer, { verifyExport: true });
    for (const version of [card, legacy]) assert.equal(version.data.first_mes, greeting);
    await focus('Export complete', 'Character name');
    // Change the open draft so an import no-op cannot pass.
    await command('First message');
    await press('Control+a');
    await text('Unsaved test greeting');
    assert.equal(await label('First message').inputValue(), 'Unsaved test greeting');
    const choose = page.waitForEvent('filechooser');
    await press('Control+o');
    // Only the native OS file picker is supplied by the harness.
    await (await choose).setFiles({ name: download.suggestedFilename(), mimeType: 'image/png', buffer });
    await page.locator('#toast').filter({ hasText: 'Imported as a new draft' }).waitFor();
    await command('First message');
    await focus('Reopened card', 'First message');
    assert.equal(await label('First message').inputValue(), greeting);
    const messages = await page.evaluate(() => window.messages);
    for (const message of [
      'Saving', 'Saved locally', 'Checking on this device', 'fields checked',
      'Give the character a name.', 'Exported Lyra Vale.png', 'Imported as a new draft',
    ]) {
      check(messages.some((m) => m.includes(message)), 'Missing live message: ' + message);
    }
    console.log(width, order.join(' > '), '\nMessages:', messages);
    await page.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
  server?.close();
}
