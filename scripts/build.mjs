import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import '../js/codec.js';
import { entrypoints } from './entrypoints.mjs';
const root = new URL('../', import.meta.url);
const file = (p) => new URL(p, root);
const source = (p) => readFile(file(p), 'utf8');
const art = {};
const extension = new Map();
for (const name of ['manifest.json', 'index.js', 'changes.json']) {
  const key = 'Quill-Live/' + name;
  extension.set(key, await readFile(file('extensions/' + key)));
}
const zip = CardCodec.writeZip(extension);
await writeFile(file('assets/quill-live.zip'), zip);
art.quillLive = Buffer.from(zip).toString('base64');
console.log('quill-live.zip', zip.length, 'bytes SHA-256', createHash('sha256').update(zip).digest('hex'));
for (const name of ['lyra', 'blank'])
  art[name] = (await readFile(file('assets/' + name + '.png'))).toString('base64');
let html = await source('index.html');
html = html.replaceAll(
  'assets/quill.svg',
  'data:image/svg+xml;base64,' + (await readFile(file('assets/quill.svg'))).toString('base64')
);
html = html.replace(
  '<link rel="stylesheet" href="style.css">',
  '<style>' + (await source('style.css')) + '</style>'
);
html = html.replace(
  '<link rel="stylesheet" href="js/backyard.css">',
  '<style>' + (await source('js/backyard.css')) + '</style>'
);
html = html.replace(
  '<link rel="stylesheet" href="js/tavern-panel.css">',
  '<style>' + (await source('js/tavern-panel.css')) + '</style>'
);
const hashes = [];
function embed(js) {
  if (js.toLowerCase().includes('</script')) throw new Error('Escape script end tags in the source before bundling.');
  const text = js.replace(/\r\n?/g, '\n');
  hashes.push("'sha256-" + createHash('sha256').update(text).digest('base64') + "'");
  return '<script>' + text + '</script>';
}
const scripts = [embed('globalThis.ART=' + JSON.stringify(art) + ';')];
const entries = entrypoints(html);
html = entries.html;
for (const path of entries.paths) scripts.push(embed(await source(path)));
const policy =
  "default-src 'none'; script-src " +
  hashes.join(' ') +
  " 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'";
html = html.replace(
  '<meta charset="UTF-8">',
  '<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">'
);
html = html.replace('</body>', () => scripts.join('\n') + '\n</body>');
await writeFile(file('Quill.html'), html);
console.log(
  'Quill.html',
  Buffer.byteLength(html),
  'bytes SHA-256',
  createHash('sha256').update(html).digest('hex')
);
