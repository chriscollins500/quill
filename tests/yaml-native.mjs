// Native SillyTavern import in separate disposable profiles, with no inference.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withSession, st } from './session.mjs';
import '../js/yaml.js';
import '../js/legacy.js';
import '../js/card.js';
import '../js/codec.js';
import '../js/package.js';
const { read } = await import(pathToFileURL(path.join(st, 'src/character-card-parser.js')));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const source = Buffer.from(
  'name: Elodie\ncontext: |-\n  A cartographer of shifting islands.\n  Carries a blue compass.\ngreeting: >-\n  Welcome, {{user}}.\n  What did you see?\nextra: [rune, false, 0, null]\n'
);
const expected = {
  name: 'Elodie',
  description: 'A cartographer of shifting islands.\nCarries a blue compass.',
  first_mes: 'Welcome, {{user}}. What did you see?',
};
const converted = await CardIO.export(
  { card: Cards.normalize(LegacyYaml.parse(source)), portrait: readFileSync('assets/blank.png') },
  'png'
);
async function native(bytes, ext) {
  return withSession(async (page, version, chrome) => {
    const body = await page.evaluate(
      async ({ content, ext }) => {
        const st = await import('/script.js');
        const form = new FormData();
        form.append(
          'avatar',
          new File([Uint8Array.fromBase64(content)], 'card.' + ext, {
            type: ext === 'png' ? 'image/png' : 'application/yaml',
          })
        );
        form.append('file_type', ext);
        form.append('user_name', st.name1);
        const response = await fetch('/api/characters/import', {
          method: 'POST',
          body: form,
          headers: st.getRequestHeaders({ omitContentType: true }),
        });
        if (!response.ok) throw Error('Import failed ' + response.status);
        const result = await response.json();
        if (!result.file_name) throw Error('No character imported');
        const png = await fetch('/characters/' + encodeURIComponent(result.file_name) + '.png');
        if (!png.ok) throw Error('Read-back failed ' + png.status);
        return new Uint8Array(await png.arrayBuffer()).toBase64();
      },
      { ext, content: Buffer.from(bytes).toString('base64') }
    );
    return { version, chrome, data: JSON.parse(read(Buffer.from(body, 'base64'))).data };
  });
}
const direct = await native(source, 'yaml');
const quill = await native(converted, 'png');
for (const [k, v] of Object.entries(expected)) {
  assert.equal(direct.data[k], v);
  assert.equal(quill.data[k], v);
}
assert.deepEqual(quill.data.extra, ['rune', false, 0, null]);
assert.deepEqual(quill.data, JSON.parse(read(converted)).data);
console.log(
  'PASS',
  direct.version,
  direct.chrome,
  'native YAML and upgraded PNG core fields, opaque Quill metadata',
  digest(source),
  digest(converted)
);
