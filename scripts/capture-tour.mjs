// Rebuild the public product stills and silent walkthrough from Quill.html.
// Requires Playwright, Chromium and FFmpeg with libwebp and libx264.
// PLAYWRIGHT_PATH, BROWSER_PATH and FFMPEG_PATH can select system installations.
// No profile, model, network resource or external media is used.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import '../js/codec.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const encoder = process.env.FFMPEG_PATH || 'ffmpeg';
const media = new URL('../site/media/', import.meta.url);
const target = (file) => new URL(file, media);
const source = new URL('../Quill.html', import.meta.url);
const webp = async (file, bytes) => {
  const result = spawnSync(
    encoder,
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-q:v',
      '94',
      '-compression_level',
      '6',
      '-f',
      'webp',
      'pipe:1',
    ],
    { input: bytes, windowsHide: true, maxBuffer: 8 * 1024 ** 2 }
  );
  assert.equal(result.status, 0, result.error?.message || result.stderr?.toString());
  assert.equal(result.stdout.subarray(8, 12).toString(), 'WEBP');
  await writeFile(target(file + '.webp'), result.stdout);
  console.log(file, result.stdout.length, 'bytes');
};
const viewport = { width: 1408, height: 880 };
const scale = 1.5;
const errors = [];
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_PATH || undefined,
});
try {
  await mkdir(media, { recursive: true });
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: scale,
    acceptDownloads: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    if (route.request().url() === source.href) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const id = (name) => page.locator('#' + name);
  const settled = () => id('saved').filter({ hasText: 'Saved locally' }).waitFor({ state: 'attached' });
  const points = {};
  const shots = {};
  async function capture(name, locators = {}, publish = false) {
    await page.mouse.move(1, 1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, (im) => im.decode()));
      if (document.body.scrollWidth > window.innerWidth) throw Error('Overflow');
    });
    const snap = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    if (publish) await webp(name, snap);
    shots[name] = snap.toString('base64');
    for (const [key, locator] of Object.entries(locators)) {
      const box = await locator.boundingBox();
      assert(
        box &&
          box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= viewport.width &&
          box.y + box.height <= viewport.height,
        'Target outside frame ' + key
      );
      points[key] = box;
    }
  }
  const tab = (name) => page.locator('nav').getByText(name, { exact: true });
  await page.goto(source.href);
  await settled();
  assert.equal(await field('Character name').inputValue(), 'Lyra Vale');
  await button('Dismiss introduction').click();
  await settled();
  await capture('editor', { dialogue: tab('Dialogue'), profile: id('title') }, true);
  await id('guide').click();
  await page.locator('nav button').filter({ hasText: 'Opening' }).click();
  await settled();
  await capture('guide', { guideText: field('First message') }, true);
  await button('Full editor').click();
  await tab('Dialogue').click();
  await settled();
  await capture('dialogue', { preview: id('preview'), first: field('First message') });
  const message = field('First message');
  points.crown = await message.evaluate((el) => {
    const style = getComputedStyle(el);
    const ruler = document.createElement('canvas').getContext('2d');
    ruler.font = style.font;
    const box = el.getBoundingClientRect();
    const lines = el.value.split('\n');
    const row = lines.findIndex((l) => l.includes('Crown'));
    return {
      x: box.x + parseFloat(style.paddingLeft) + ruler.measureText(lines[row].split('Crown')[0]).width,
      y: box.y + parseFloat(style.paddingTop) + row * parseFloat(style.lineHeight),
      width: ruler.measureText('Crown').width,
      height: parseFloat(style.lineHeight),
    };
  });
  await message.evaluate((el) => {
    const i = el.value.indexOf('Crown');
    el.focus();
    el.setSelectionRange(i, i + 5);
  });
  await capture('selected');
  for (const letter of 'Dragon') {
    await page.keyboard.type(letter);
    await capture('key' + letter);
  }
  await message.blur();
  await settled();
  assert.match(await message.inputValue(), /the Dragon last night/);
  await capture('edited');
  await id('preview').click();
  const user = field('Your name');
  await capture('previewYou', {
    user,
    next: button('Next greeting'),
    dialog: id('modal'),
    speech: page.locator('#panel .speech'),
  });
  for (const text of ['A', 'Ar', 'Ari']) {
    await user.fill(text);
    assert((await page.locator('#panel .speech').innerText()).includes(text));
    await capture('type' + text);
  }
  await user.blur();
  await capture('preview', {}, true);
  await button('Next greeting').click();
  assert.match(await page.locator('#panel .speech').innerText(), /compass/);
  await capture('alternate', { closeAlt: id('close') });
  await id('close').click();
  await capture('back', { lore: tab('Lorebook') });
  await tab('Lorebook').click();
  await capture('lore', { keywords: field('Primary keywords'), export: id('export') });
  await page.evaluate(() => window.scrollTo(0, 230));
  await capture('loreDetail', { keys: field('Primary keywords'), content: field('Content') });
  await page.evaluate(() => window.scrollTo(0, 0));
  const [file] = await Promise.all([page.waitForEvent('download'), id('export').click()]);
  const bytes = await readFile(await file.path());
  const png = CardCodec.readPng(bytes, { verifyExport: true });
  assert.equal(file.suggestedFilename(), 'Lyra Vale.png');
  assert.equal(png.card.data.name, 'Lyra Vale');
  assert.match(png.card.data.first_mes, /the Dragon last night/);
  assert.equal(png.legacy.data.first_mes, png.card.data.first_mes);
  assert.equal(png.card.data.character_book.entries[0].comment, 'Aurel');
  await id('toast').filter({ hasText: 'Fields verified' }).waitFor();
  await capture('verified', { toast: id('toast') });
  await page.close();
  assert.deepEqual(errors, []);
  console.log('Verified sample PNG and matched the V2 and V3 openings in', browser.version());
  // Motion graphics use these exact frame captures as their source.
  const stage = await browser.newPage();
  const image = async (name) =>
    (await readFile(new URL('../assets/' + name, import.meta.url))).toString('base64');
  await stage.evaluate(renderStage, {
    shots,
    points,
    viewport,
    portrait: await image('lyra.png'),
    mark: await image('quill.svg'),
  });
  const render = async (...args) =>
    Buffer.from(await stage.evaluate((args) => window.frame(...args), args), 'base64');
  const raw = await render('social', 1.5);
  const packed = spawnSync(
    encoder,
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-pix_fmt',
      'rgb24',
      '-pred',
      'mixed',
      '-compression_level',
      '9',
      '-f',
      'image2pipe',
      '-c:v',
      'png',
      'pipe:1',
    ],
    { input: raw, windowsHide: true, maxBuffer: 8 * 1024 ** 2 }
  );
  assert.equal(packed.status, 0, packed.error?.message || packed.stderr?.toString());
  const social = packed.stdout;
  console.log('Original PNG', raw.length, 'packed', social.length);
  assert(social.length < 1e6, 'Exceeds social image size target');
  await writeFile(target('social.png'), social);
  await webp('poster', await render('poster', 1.5));
  console.log('Social', social.length, 'bytes');
  if (process.argv.includes('--contact')) {
    const dir = new URL('../.validation/', import.meta.url);
    await mkdir(dir, { recursive: true });
    await writeFile(new URL('capture-tour-contact.jpg', dir), await render('contact', 0));
  } else if (!process.argv.includes('--stills')) await movie(render);
} finally {
  await browser.close();
}

// Draw the title artwork and chapter graphics apart from the editor. All product
// imagery is the original cover or real, untouched browser captures.
async function renderStage({ shots, points, viewport, portrait, mark }) {
  const load = async (data, type = 'png') => {
    const i = new Image();
    i.src = 'data:image/' + type + ';base64,' + data;
    await i.decode();
    return i;
  };
  const face = await load(portrait),
    quill = await load(mark, 'svg+xml');
  const frames = {};
  for (const [name, bytes] of Object.entries(shots)) frames[name] = await load(bytes);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const cream = '#fff2de',
    gold = '#ffc67e';
  const TAU = Math.PI * 2;
  const mix = (a, b, x) => a + (b - a) * x;
  function ease(x) {
    x = Math.min(1, Math.max(0, x));
    return x * x * x * (10 + x * (6 * x - 15));
  }
  const range = (t, a, b) => ease((t - a) / (b - a));
  function text(line, x, y, font, color = cream, align = 'left', spacing = 0) {
    ctx.save();
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.letterSpacing = spacing + 'px';
    ctx.fillText(line, x, y);
    ctx.restore();
  }
  function circle(x, y, r, color, weight = 1) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  function line(x, y, u, v, color, weight = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  function gleam(x, y, r, color = gold) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(r, r);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -1.12);
    for (let i = 0; i < 4; i++) {
      ctx.quadraticCurveTo(0.05, -0.08, 1, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.fill();
    ctx.restore();
  }
  function wash(x, y, r, col) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, col.slice(0, 7) + '00');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  function sky(t) {
    ctx.fillStyle = '#100d1b';
    ctx.fillRect(0, -90, 1280, 820);
    wash(846, 175, 870, '#392245e0');
    wash(1240, 630, 460, '#ef764e52');
    wash(215, 490, 600, '#56235561');
    ctx.save();
    let seed = 44117;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < 510; i++) {
      const x = random() * 1280,
        y = random() * 748 - 52,
        r = random();
      ctx.globalAlpha =
        (0.23 + 0.2 * Math.sin(i + t * 1.45)) * (x > 60 && x < 646 && y > 125 && y < 490 ? 0.34 : 1);
      if (r > 0.955) gleam(x, y, 2 + r * 2, cream);
      else {
        ctx.fillStyle = r > 0.6 ? '#fad595' : '#bcafee';
        ctx.fillRect(x, y, 1.7 * r + 0.45, 1.7 * r + 0.45);
      }
    }
    ctx.restore();
  }
  function title(t, end = false) {
    sky(t);
    const cx = 957,
      cy = 320;
    for (const r of [270, 295, 354, 409, 567]) circle(cx, cy, r, '#f7b97842');
    for (const [x, y, r] of [
      [40, 930, 460],
      [46, 800, 795],
      [36, 828, 829],
      [409, -327, 418],
      [344, -263, 340],
    ])
      circle(x, y, r, '#c09af629');
    wash(cx, cy, 412, '#fb88646b');
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < 144; i++) {
      const a = (TAU * i) / 144 + t * 0.035;
      const tick = i % 12 === 0 ? 18 : i % 3 === 0 ? 10 : 4;
      line(
        Math.cos(a) * 274,
        Math.sin(a) * 274,
        Math.cos(a) * (274 + tick),
        Math.sin(a) * (274 + tick),
        '#ffe2a587',
        i % 3 ? 1 : 1.45
      );
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 252, 0, TAU);
    ctx.clip();
    ctx.drawImage(face, -253, -300, 506, 759);
    ctx.restore();
    circle(0, 0, 253, '#ffc880c2', 1.6);
    circle(0, 0, 260, '#ffc88082', 0.85);
    ctx.rotate(-0.48);
    ctx.strokeStyle = '#ffcc8277';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, 479, 235, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
    for (const [a, r] of [
      [0.76, 295],
      [4.08, 295],
      [2.81, 270],
      [5.74, 270],
      [3.64, 354],
      [2.52, 409],
      [3.73, 567],
    ]) {
      const x = cx + r * Math.cos(a + t * 0.035),
        y = cy + r * Math.sin(a + t * 0.035);
      wash(x, y, 50, '#ffb85059');
      gleam(x, y, r === 295 ? 19 : 10);
    }
    const tx = 344;
    const dy = (1 - range(t, -0.4, 0.7)) * 21;
    ctx.drawImage(quill, tx - 34, 102 + dy, 68, 68);
    for (const s of [-1, 1]) {
      line(tx + s * 64, 137 + dy, tx + s * 174, 137 + dy, '#f4bb7080');
      gleam(tx + s * 181, 137 + dy, 6);
    }
    if (end) {
      text('Lyra Vale', tx, 339 + dy, 'bold 106px Georgia', cream, 'center', -7);
      text('Ready for SillyTavern', tx, 411 + dy, '400 34px Segoe UI', gold, 'center', -0.5);
    } else {
      text('Quill', tx, 367 + dy, 'bold 198px Georgia', cream, 'center', -15);
      text('Character studio for SillyTavern', tx, 467 + dy, '400 32px Segoe UI', gold, 'center', -0.6);
    }
    gleam(tx, 530 + dy, 9, gold);
    for (const s of [-1, 1]) {
      gleam(tx + s * 29, 530 + dy, 3, '#e5b882');
      gleam(tx + s * 49, 530 + dy, 2, '#b18876');
    }
  }
  const chapters = [
    [2.8, 'Start with Lyra Vale.'],
    [5.7, 'Change her first line.'],
    [10.1, 'Read the scene as Ari.'],
    [14.65, 'Try a different greeting.'],
    [18.2, 'Tie a place to a keyword.'],
    [23.1, 'Export the card as a PNG.'],
  ];
  const screen = { x: 100, y: 33, w: 1400, h: 721, r: 23 };
  const home = [704, 361, 1];
  const book = [919, 650, 1.59];
  const greeting = [704, 437, 1.16];
  const camera = [
    [0, home],
    [5.6, home],
    [6.9, [904, 339, 1.67]],
    [8.96, [904, 339, 1.67]],
    [9.86, [926, 344, 1.44]],
    [10.08, [926, 344, 1.44]],
    [10.89, greeting],
    [11.25, greeting],
    [11.92, [704, 435, 1.675]],
    [14, [704, 435, 1.675]],
    [14.6, [704, 410, 1.7]],
    [17.1, [704, 410, 1.7]],
    [17.82, [704, 407, 1.55]],
    [18.5, home],
    [19.25, home],
    [20.56, book],
    [22.64, book],
    [23.77, home],
    [24.49, home],
    [25.57, [704, 731, 2.48]],
    [27.15, [704, 731, 2.48]],
  ];
  function track(t, seq) {
    let i = 0;
    while (i + 1 < seq.length && seq[i + 1][0] <= t) i++;
    const [start, from] = seq[i];
    if (i + 1 === seq.length) return from;
    const [stop, to] = seq[i + 1];
    const u = range(t, start, stop);
    return from.map((v, j) => mix(v, to[j], u));
  }
  const target = (name, rx = 0.5, ry = 0.5) => {
    const p = points[name];
    return [p.x + p.width * rx, p.y + p.height * ry];
  };
  const trackMouse = [
    [0, [490, 430]],
    [3.55, [490, 430]],
    [4.65, [623, 321]],
    [5.42, target('dialogue')],
    [5.95, target('dialogue')],
    [6.93, target('crown')],
    [7.24, target('crown')],
    [7.89, target('first', 0.73, 0.84)],
    [8.93, target('first', 0.73, 0.84)],
    [9.82, target('preview')],
    [10.08, target('preview')],
    [11.34, target('user', 0.14)],
    [11.61, target('user', 0.14)],
    [12.24, target('user', 0.83)],
    [13.65, target('user', 0.83)],
    [14.48, target('next')],
    [15, target('next')],
    [15.67, [1012, 395]],
    [16.77, [1012, 395]],
    [17.55, target('closeAlt')],
    [17.76, target('closeAlt')],
    [18.7, target('lore')],
    [19.08, target('lore')],
    [20.58, target('keys', 0.34, 0.45)],
    [21.05, target('keys', 0.34, 0.45)],
    [21.91, target('content', 0.66, 0.6)],
    [22.58, target('content', 0.66, 0.6)],
    [23.28, [1142, 348]],
    [24.19, target('export')],
    [24.91, target('export')],
  ];
  const events = [
    [0, 'editor'],
    [5.66, 'dialogue'],
    [7.2, 'selected'],
    ...Array.from('Dragon', (c, i) => [7.66 + 0.135 * i, 'key' + c]),
    [8.92, 'edited'],
    [10.08, 'previewYou'],
    [11.76, 'typeA'],
    [11.94, 'typeAr'],
    [12.13, 'typeAri'],
    [12.76, 'preview'],
    [14.68, 'alternate'],
    [17.76, 'back'],
    [18.9, 'lore'],
    [24.49, 'verified'],
  ];
  const clicks = [5.6, 7.14, 10.02, 11.57, 14.6, 17.7, 18.84, 24.4];
  function point(t, x, y) {
    const pulse = clicks.find((v) => t >= v && t < v + 0.47);
    const u = pulse ? (t - pulse) / 0.47 : 0;
    ctx.save();
    ctx.translate(x, y);
    wash(0, 0, 53, '#ffb06266');
    if (pulse) {
      ctx.globalAlpha = 1 - u;
      circle(0, 0, 11 + u * 34, gold, 2.4);
      ctx.globalAlpha = 1;
    }
    const size = 1 - (pulse ? Math.sin(u * Math.PI) * 0.2 : 0);
    ctx.scale(size, size);
    ctx.shadowOffsetY = 2;
    ctx.shadowBlur = 5;
    ctx.shadowColor = '#070410bb';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(1, 29);
    ctx.lineTo(8.5, 22);
    ctx.lineTo(14.5, 34);
    ctx.lineTo(20, 31);
    ctx.lineTo(14.5, 19);
    ctx.lineTo(24.5, 18);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = '#151220';
    ctx.stroke();
    ctx.fillStyle = cream;
    ctx.fill();
    ctx.restore();
  }
  function highlight(box, u, padding = 6) {
    if (!u) return;
    ctx.save();
    ctx.globalAlpha = u;
    ctx.beginPath();
    ctx.roundRect(box.x - padding, box.y - padding, box.width + 2 * padding, box.height + 2 * padding, 11);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = gold;
    ctx.shadowColor = '#f6a6208a';
    ctx.shadowBlur = 14;
    ctx.stroke();
    ctx.restore();
  }
  function screenFrame(t) {
    const { x, y, w, h, r } = screen;
    const [cx, cy, z] = track(t, camera);
    const [trigger, name] = events.findLast(([stamp]) => stamp <= t);
    const scroll = range(t, 19.4, 20.48) - range(t, 22.76, 23.6);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = '#141421';
    ctx.shadowColor = '#080414c0';
    ctx.shadowOffsetY = 15;
    ctx.shadowBlur = 36;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.clip();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(z, z);
    ctx.translate(-cx, -cy);
    const draw = (frame) => ctx.drawImage(frames[frame], 0, 0, viewport.width, viewport.height);
    if (scroll > 0) {
      // Scroll the captured lore panel while respecting the sticky app header.
      const shift = 230 * scroll;
      draw('lore');
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 77, viewport.width, viewport.height - 77);
      ctx.clip();
      ctx.drawImage(frames.loreDetail, 0, 230 - shift, viewport.width, viewport.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 77, viewport.width, 230 - shift);
      ctx.clip();
      ctx.drawImage(frames.lore, 0, -shift, viewport.width, viewport.height);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 77, 543, viewport.height);
      ctx.clip();
      ctx.drawImage(frames.lore, 0, -21 * scroll, viewport.width, viewport.height);
      ctx.restore();
      ctx.restore();
    } else {
      const fade = ['dialogue', 'previewYou', 'alternate', 'back', 'lore', 'verified'].includes(name)
        ? range(t, trigger, trigger + 0.18)
        : 1;
      if (fade < 1) draw(events.findLast(([stamp]) => stamp < trigger)[1]);
      ctx.globalAlpha = fade;
      draw(name);
      ctx.globalAlpha = 1;
    }
    for (const [target, a, b] of [
      ['dialogue', 4.96, 5.86],
      ['preview', 9.47, 10.15],
      ['user', 11.22, 12.68],
      ['speech', 12.82, 14.23],
      ['next', 14.14, 14.74],
      ['lore', 18.45, 18.99],
      ['keys', 20.39, 21.36],
      ['content', 21.35, 22.83],
      ['export', 23.83, 24.64],
      ['toast', 25.27, 27.1],
    ])
      highlight(points[target], range(t, a, a + 0.17) - range(t, b - 0.17, b), 4);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = '#ffe2c83f';
    ctx.stroke();
    ctx.clip();
    const [a, b] = track(t, trackMouse);
    ctx.globalAlpha = range(t, 3.02, 3.64) - range(t, 24.52, 25.05);
    point(t, x + w / 2 + (a - cx) * z, y + h / 2 + (b - cy) * z);
    ctx.restore();
  }
  function chapter(t) {
    const index = Math.max(
      0,
      chapters.findLastIndex(([time]) => time <= t)
    );
    const [start, label] = chapters[index];
    const p = range(t, start, start + 0.32);
    const q = range(t, (chapters[index + 1]?.[0] ?? 27.03) - 0.2, chapters[index + 1]?.[0] ?? 27.03);
    const baseline = 838;
    ctx.save();
    ctx.drawImage(quill, 101, 796, 47, 47);
    line(181, 797, 181, 845, '#ffe2be59');
    ctx.globalAlpha = p - q;
    text(label, 219, baseline + 16 * (1 - p) - 12 * q, '400 48px Georgia', cream, 'left', -1.4);
    ctx.restore();
    const startX = 1234;
    for (let i = 0; i < chapters.length; i++) {
      const x = startX + 49 * i;
      if (i > 0) line(x - 35, 821, x - 14, 821, '#ffdbb449');
      if (i === index) {
        circle(x, 821, 17, '#ffcf9680');
        gleam(x, 821, 11);
      } else {
        circle(x, 821, 3.25, i < index ? gold : '#a49ba9', 1.4);
      }
    }
  }
  function film(t) {
    ctx.save();
    ctx.scale(1.25, 1.25);
    ctx.translate(0, 40);
    if (t < 3.1 || t > 26.65) title(t, t >= 26.65);
    else sky(t);
    ctx.restore();
    const alpha = range(t, 2.44, 3.06) - range(t, 26.72, 27.36);
    if (!alpha) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(800, 450);
    ctx.scale(0.94 + 0.06 * alpha, 0.94 + 0.06 * alpha);
    ctx.translate(-800, -450);
    screenFrame(t);
    chapter(t);
    ctx.restore();
  }
  window.frame = (mode, t) => {
    const social = mode === 'social',
      w = social ? 1280 : 1600,
      h = social ? 640 : 900;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    if (mode === 'movie') film(t);
    else if (mode === 'contact') {
      const times = [
        1, 4, 5.4, 7.4, 8.8, 10.9, 12.5, 13.6, 15.6, 17.52, 18.68, 19.92, 21.81, 24.24, 26.14, 28.3,
      ];
      times.forEach((time, i) => {
        ctx.save();
        ctx.translate((i % 4) * 400, Math.floor(i / 4) * 225);
        ctx.scale(0.25, 0.25);
        ctx.beginPath();
        ctx.rect(0, 0, 1600, 900);
        ctx.clip();
        film(time);
        ctx.restore();
      });
    } else {
      ctx.scale(w / 1280, w / 1280);
      ctx.translate(0, social ? 0 : 40);
      title(t);
    }
    ctx.restore();
    return canvas
      .toDataURL(['movie', 'contact'].includes(mode) ? 'image/jpeg' : 'image/png', 0.98)
      .split(',')[1];
  };
}

async function movie(render) {
  const fps = 30,
    total = 30 * fps;
  const destination = target('tour.mp4');
  const ff = spawn(
    encoder,
    [
      '-y',
      '-nostdin',
      '-v',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-c:v',
      'mjpeg',
      '-i',
      'pipe:0',
      '-vf',
      'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v',
      'libx264',
      '-crf',
      '21',
      '-maxrate',
      '1180k',
      '-bufsize',
      '1800k',
      '-preset',
      'slow',
      '-threads',
      '6',
      '-g',
      '90',
      '-color_primaries',
      'bt709',
      '-colorspace',
      'bt709',
      '-color_trc',
      'bt709',
      '-an',
      '-movflags',
      '+faststart',
      fileURLToPath(destination),
    ],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const closed = once(ff, 'close');
  try {
    for (let i = 0; i < total; i++) {
      if (!ff.stdin.write(await render('movie', i / fps))) await once(ff.stdin, 'drain');
      if (i % (fps * 5) === 0) console.log('Frame', i, 'of', total);
    }
  } finally {
    ff.stdin.end();
  }
  const [status] = await closed;
  assert.equal(status, 0);
  const { size } = await stat(destination);
  console.log(destination.href, size, 'bytes');
  assert(size < 5_000_000, 'Movie exceeds target size');
  await writeFile(
    target('tour.vtt'),
    [
      'WEBVTT',
      '00:00:00.000 --> 00:00:02.760\nQuill, a character studio for SillyTavern.',
      '00:00:02.800 --> 00:00:05.660\nOpen Dialogue on Lyra Vale’s sample card.',
      '00:00:05.700 --> 00:00:10.060\nChange the constellation in her first message\nfrom the Crown to the Dragon.',
      '00:00:10.100 --> 00:00:14.610\nPreview chat and enter Ari.\nThe reader’s name appears in the greeting.',
      '00:00:14.650 --> 00:00:18.160\nChoose the next greeting to try another opening.',
      '00:00:18.200 --> 00:00:23.060\nIn the lorebook, the keywords Aurel and floating city\ncan bring a passage about the city into chat.',
      '00:00:23.100 --> 00:00:26.960\nExport card saves a PNG with Lyra’s portrait\nand verified character fields.',
      '00:00:27.000 --> 00:00:30.000\nLyra Vale is ready to import into SillyTavern.',
    ].join('\n\n') + '\n'
  );
}
