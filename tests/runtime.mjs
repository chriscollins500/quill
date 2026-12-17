// Paired native-runtime test. Every side gets a new browser and a new, isolated ST profile.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, withSession, st } from './session.mjs';
export { st };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const file = (name) => readFileSync(new URL(name, import.meta.url));
const { read, write } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')));
const portrait = readFileSync(path.join(st, 'default/content/user-default.png'));
const standalone = new URL('../Quill.html', import.meta.url);

async function roundTrip(originals, expected) {
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH,
  });
  try {
    const outputs = [];
    const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: 'block' });
    await page.context().setOffline(true);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(15000);
    await page.goto(standalone.href);
    const saved = () => page.getByText('Saved locally', { exact: true }).waitFor({ state: 'attached' });
    await saved();
    for (const [i, buffer] of originals.entries()) {
      await page.locator('#load').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer });
      await page.getByText('Imported as a new draft').waitFor();
      await saved();
      await page.reload();
      await saved();
      assert.equal(await page.locator('#title').innerText(), expected[i].name);
      const pending = page.waitForEvent('download');
      await page.locator('#export').click();
      const png = readFileSync(await (await pending).path());
      const decoded = JSON.parse(read(png));
      assert.equal(decoded.spec, 'chara_card_v3');
      assert.deepEqual(decoded.data, expected[i], 'Data changed for ' + expected[i].name);
      outputs.push(png);
    }
    assert.deepEqual(errors, []);
    return outputs;
  } finally {
    await browser.close();
  }
}
export async function compareCards(dataList, probe, options = {}) {
  assert(dataList.length > 0 && dataList.length <= 12);
  const digest = sha(file('../Quill.html'));
  const originals = dataList.map((data) => {
    const png = write(portrait, JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data }));
    assert.deepEqual(JSON.parse(read(png)).data, data);
    return png;
  });
  const edited = await roundTrip(originals, dataList);
  assert.equal(sha(file('../Quill.html')), digest, 'Editor changed during test. Rerun.');
  const test = (images, phase) =>
    withSession(async (page, version, chrome) => {
      const indices = await page.evaluate(
        async (list) => {
          const a = await import('/script.js');
          const names = [];
          for (const image of list) {
            const form = new FormData();
            form.append(
              'avatar',
              new File([Uint8Array.fromBase64(image)], 'fixture.png', { type: 'image/png' })
            );
            form.append('file_type', 'png');
            form.append('user_name', a.name1);
            const response = await fetch('/api/characters/import', {
              method: 'POST',
              body: form,
              headers: a.getRequestHeaders({ omitContentType: true }),
            });
            if (!response.ok) throw Error('Import failed ' + response.status);
            const info = await response.json();
            names.push(info.file_name + '.png');
          }
          await a.getCharacters();
          return names.map((name) => a.characters.findIndex((c) => c.avatar === name));
        },
        images.map((b) => b.toString('base64'))
      );
      assert(indices.every((id) => id >= 0) && new Set(indices).size === images.length);
      const results = await probe(page, indices, phase);
      assert(results != null);
      return { results, version, chrome };
    }, options);
  const direct = await test(originals, 'direct');
  const output = await test(edited, 'quill');
  assert.deepEqual(output, direct, 'Runtime mismatch after Quill export');
  return {
    ...output,
    sha256: {
      standalone: digest,
      host: sha(file('capture-host.mjs')),
      runtime: sha(file('runtime.mjs')),
      session: sha(file('session.mjs')),
      original: originals.map(sha),
      quill: edited.map(sha),
    },
  };
}
