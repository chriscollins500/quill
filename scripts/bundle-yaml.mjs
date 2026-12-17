// Rebuild only from the reviewed, already installed browser parser and CLI.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';
assert(process.env.QUILL_YAML_PATH, 'Set QUILL_YAML_PATH to the yaml 2.8.3 package directory.');
assert(process.env.QUILL_ESBUILD_PATH, 'Set QUILL_ESBUILD_PATH to the esbuild 0.28.2 executable.');
const root = resolve(process.env.QUILL_YAML_PATH);
const exe = resolve(process.env.QUILL_ESBUILD_PATH);
const read = (path) => readFileSync(join(root, path));
const hash = (data) => createHash('sha256').update(data).digest('hex');
const pkg = JSON.parse(read('package.json'));
assert.equal(pkg.name, 'yaml');
assert.equal(pkg.version, '2.8.3');
assert.equal(pkg.license, 'ISC');
const h = createHash('sha256');
const files = readdirSync(join(root, 'browser'), { recursive: true })
  .map((f) => 'browser/' + f.split(sep).join('/'))
  .sort();
for (const f of ['LICENSE', 'package.json', ...files])
  if (statSync(join(root, f)).isFile()) h.update(f).update('\0').update(read(f)).update('\0');
assert.equal(
  h.digest('hex'),
  'a0ed313de39189740717716742c199c24c34db0ae3c37b6dc34fc58b8718c377',
  'Review the YAML package before rebundling.'
);
assert.equal(
  hash(readFileSync(exe)),
  'c7bee37877d0aa6a046e52783fa0a2cf1a9ce5579d68bb3083bda99d4bff18ef',
  'Reviewed esbuild 0.28.2 win32-x64 required.'
);
const result = spawnSync(
  exe,
  [
    '--bundle',
    '--minify',
    '--platform=browser',
    '--format=iife',
    '--global-name=Engine',
    '--target=es2022',
    '--legal-comments=inline',
  ],
  {
    cwd: root,
    encoding: 'utf8',
    input: 'export { Lexer, Parser, Composer, isScalar, isMap, isSeq } from "./browser/dist/index.js";',
    timeout: 20000,
    windowsHide: true,
  }
);
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stderr);
const bundle =
  '/*! yaml 2.8.3 | ISC | https://github.com/eemeli/yaml \n' +
  read('LICENSE').toString().trimEnd() +
  '\n*/\n(()=>{\n' +
  result.stdout +
  'globalThis.QuillYAML = Object.freeze(Engine);\n})();\n';
writeFileSync(new URL('../js/yaml.js', import.meta.url), bundle);
console.log('js/yaml.js', Buffer.byteLength(bundle), hash(bundle));
