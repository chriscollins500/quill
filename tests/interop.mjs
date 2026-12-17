// node tests/interop.mjs [path-to-SillyTavern]
// Calls SillyTavern's Express routes directly. No server, live profile or network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const tests = import.meta.dirname;
const project = path.dirname(tests);
const stock = 'default/content/default_Seraphina.png';
const formats = ['png', 'json', 'v2', 'charx'];
const cardName = format => 'Interop ' + format;
const sha256 = value => createHash('sha256').update(value).digest('hex');

// The router consumes (deletes) the upload. Only hand it disposable copies.
// A failed run with unrecognized files is left for inspection.
function clearScratch(root, identity) {
  const allowed = new Set(['Seraphina.png', 'stock.upload', 'Interop charx/joy.png', 'Lyra Vale.png', 'sample.upload']);
  for (const format of formats) {
    allowed.add(cardName(format) + '.png');
    allowed.add(format + '.upload');
  }
  const checkDirectory = dir => {
    const info = fs.lstatSync(dir);
    assert.ok(info.isDirectory() && !info.isSymbolicLink());
    assert.equal(fs.realpathSync(dir), dir);
    return info;
  };
  assert.equal(path.dirname(root), tests);
  assert.match(path.basename(root), /^\.interop-[\w-]+$/);
  const current = checkDirectory(root);
  assert.equal(current.dev, identity.dev);
  assert.equal(current.ino, identity.ino);
  const spriteDir = path.join(root, 'Interop charx');
  const files = [];
  const dirs = [root];
  for (const dir of dirs) {
    checkDirectory(dir);
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (file === spriteDir) {
        dirs.push(file);
        continue;
      }
      assert.ok(allowed.has(path.relative(root, file).split(path.sep).join('/')), 'Unexpected file in ' + root);
      const info = fs.lstatSync(file);
      assert.ok(info.isFile() && info.nlink === 1 && !info.isSymbolicLink());
      assert.equal(fs.realpathSync(file), file);
      files.push(file);
    }
  }
  for (const file of files) fs.unlinkSync(file);
  for (const dir of dirs.reverse()) fs.rmdirSync(dir);
  assert.equal(fs.existsSync(root), false);
}

function launch() {
  const st = fs.realpathSync(process.argv[2] || process.env.SILLYTAVERN_ROOT);
  const inputs = ['src', 'node_modules', 'package.json', 'default/config.yaml', stock, 'public/img/ai4.png', 'public/scripts/world-info.js']
    .map(file => path.join(st, file));
  inputs.push(import.meta.filename, path.join(project, 'js'), path.join(project, 'assets/lyra.png'));
  const example=path.join(project,'examples/Lyra Vale.png');
  if(fs.existsSync(example))inputs.push(example);
  const root = fs.mkdtempSync(path.join(tests, '.interop-'));
  const identity = fs.lstatSync(root);
  try {
    const result = spawnSync(process.execPath, [
      '--permission', ...[...inputs, root].map(file => '--allow-fs-read=' + file),
      '--allow-fs-write=' + root, import.meta.filename, '--exercise', root,
    ], {
      cwd: st, timeout: 90000, windowsHide: true, stdio: 'inherit',
      env: { SystemRoot: process.env.SystemRoot, SILLYTAVERN_PERFORMANCE_USEDISKCACHE: 'false' },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    // spawnSync has waited for the only consumer to terminate.
    clearScratch(root, identity);
  }
}

async function exercise(root) {
  assert.equal(path.dirname(root), tests);
  assert.match(path.basename(root), /^\.interop-[\w-]+$/);
  assert.ok(process.permission?.has('fs.write', root));
  for (const file of ['data', 'data/default-user/settings.json', 'config.yaml']) {
    assert.equal(process.permission.has('fs.read', path.resolve(file)), false);
  }
  for (const dir of [process.cwd(), project, tests]) {
    assert.equal(process.permission.has('fs.write', dir), false);
  }
  assert.equal(process.permission.has('net'), false);
  assert.equal(process.permission.has('child'), false);
  assert.deepEqual(fs.readdirSync(root), []);

  const load = file => import(pathToFileURL(path.resolve(file)).href);
  // Node's permission model denies fsync even for writable files. Disable that
  // single durability step for these throwaway copies, retaining atomic rename.
  const atomic = createRequire(path.resolve('package.json'))('write-file-atomic');
  const write = atomic.sync;
  atomic.sync = (file, bytes, options) => write(file, bytes, { ...options, fsync: false });
  const { setConfigFilePath } = await load('src/util.js');
  setConfigFilePath('default/config.yaml');
  globalThis.DATA_ROOT = root;
  await load('src/fetch-patch.js'); // SillyTavern's own WASM loader for Jimp.
  const { router } = await load('src/endpoints/characters.js');
  const { read } = await load('src/character-card-parser.js');
  const { TavernCardValidator } = await load('src/validator/TavernCardValidator.js');
  const { CharXParser } = await load('src/charx.js');
  const { Jimp } = await load('src/jimp.js');
  await import('../js/codec.js');
  await import('../js/card.js');
  await import('../js/package.js');
  const { Cards, CardIO } = globalThis;
  const worldInfo=fs.readFileSync('public/scripts/world-info.js','utf8');
  const convert=worldInfo.match(/export function convertCharacterBook\(characterBook\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(convert,'Review the installed World Info converter before asserting coverage.');
  const consumed=[...new Set([...convert.matchAll(/entry\.extensions\?\.(\w+)/g)].map(m=>m[1]))].sort();
  const modeled=Cards.schema.properties.data.properties.character_book.properties.entries.items.properties.extensions.properties;
  assert.deepEqual(Object.keys(modeled).sort(),consumed,'Update the lore model for the installed release.');
  console.log('PASS',consumed.length,'World Info extension keys match the native converter');
  const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  console.log('SillyTavern', version, process.platform, process.version, 'router SHA-256',
    sha256(fs.readFileSync('src/endpoints/characters.js')));

  const invoke = (url, body, file) => new Promise((resolve, reject) => {
    const user = { profile: { handle: 'interop' }, directories: { characters: root } };
    const res = {
      send: resolve, sendStatus: status => reject(new Error(url + ' HTTP ' + status)),
      type() { return this; }, setHeader() {},
    };
    router.handle({ url, method: 'POST', user, body, file }, res, reject);
  });

  async function roundTrip(key, bytes, source, portrait) {
    const filename = key + '.upload';
    fs.writeFileSync(path.join(root, filename), bytes, { flag: 'wx' });
    const file_type = { stock: 'png', sample:'png', v2: 'json' }[key] || key;
    const result = await invoke('/import', { file_type }, { destination: root, filename });
    assert.equal(result.file_name, source.data.name);
    const avatar_url = result.file_name + '.png';
    const text = await invoke('/export', { avatar_url, format: 'json' });
    const json = JSON.parse(text);
    const image = await invoke('/export', { avatar_url, format: 'png' });
    const parsed = JSON.parse(read(image));
    const expected = structuredClone(source.data);
    expected.extensions.fav = false;
    for (const card of [json, parsed]) {
      assert.deepEqual(card.data, expected);
      assert.equal(card.fav, false);
      assert.ok(!Object.hasOwn(card, 'chat'));
      for (const field of ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'tags']) {
        assert.deepEqual(card[field], expected[field]);
      }
      assert.equal(card.talkativeness, expected.extensions.talkativeness);
    }
    // Also exercise the reverse direction on both actual response bodies.
    const normalized = Cards.normalize({ ...source, data: expected }).data;
    for (const [payload, ext] of [[Buffer.from(text), 'json'], [image, 'png']]) {
      const reopened = await CardIO.open(new Uint8Array(payload), key + '.' + ext);
      assert.deepEqual(reopened.card.data, normalized);
    }
    if (portrait) {
      const pixels = async data => (await Jimp.fromBuffer(Buffer.from(data))).bitmap;
      const a = await pixels(portrait);
      const b = await pixels(image);
      assert.deepEqual([b.width, b.height, sha256(b.data)], [a.width, a.height, sha256(a.data)]);
    }
    console.log('PASS', key, '→ ST import → JSON + PNG', bytes.byteLength, 'bytes SHA-256', sha256(bytes));
  }

  const fixture = fs.readFileSync(stock);
  const original = JSON.parse(read(fixture));
  assert.equal(original.data.name, 'Seraphina');
  await roundTrip('stock', fixture, original, fixture);

  const opened = await CardIO.open(new Uint8Array(fixture), 'Seraphina.png');
  assert.equal(opened.card.data.name, 'Seraphina');
  assert.equal(opened.card.data.character_book.entries.length, original.data.character_book.entries.length);
  assert.deepEqual(Cards.validate(opened.card).errors, []);

  const portrait = new Uint8Array(fs.readFileSync(path.join(project, 'assets/lyra.png')));
  const example=path.join(project,'examples/Lyra Vale.png');
  if(process.permission.has('fs.read',example)){
    const sample=fs.readFileSync(example);
    const actual=JSON.parse(read(sample));
    assert.equal(actual.data.name,'Lyra Vale');
    assert.deepEqual(Cards.validate(actual).errors,[]);
    await roundTrip('sample',sample,actual,portrait);
  }
  const sprite = new Uint8Array(fs.readFileSync('public/img/ai4.png'));
  const spritePath = 'assets/emotion/images/joy.png';
  for (const format of formats) {
    const card = Cards.blank();
    const d = card.data;
    Object.assign(d, {
      name: cardName(format), description: '星の海 🌊', personality: 'Brisk', scenario: 'Dusk',
      first_mes: '*Waves.* Hi, {{user}}!', mes_example: '<START>\n{{char}}: Hello.',
      system_prompt: '{{original}} Speak softly.', post_history_instructions: 'Stay in character.',
      creator_notes: 'Notes', creator_notes_multilingual: { fr: 'Étoile' },
      creator: 'Interop', character_version: '2.4', tags: ['ocean', '星'],
      alternate_greetings: ['A', 'B'], group_only_greetings: ['Welcome all.'],
      nickname: 'Sky', source: ['https://example.org/character'], creation_date: 1700000000, modification_date: 0,
      character_book: {
        name: 'Night', description: 'Lore', scan_depth: 3, token_budget: 200, recursive_scanning: true,
        extensions: { custom: 4 }, entries: [{
          id: 17, name: 'Orion', keys: ['/star/i'], secondary_keys: ['sea'], comment: 'Constellation',
          content: 'Look up.', insertion_order: 53, enabled: true, use_regex: true, priority: 2,
          case_sensitive: false, constant: false, selective: true, position: 'after_char',
          extensions: {
            position: 4, role: 2, depth: 3, probability: 62, useProbability: true, sticky: 1,
            case_sensitive: false, cooldown: 2, delay: 0, match_whole_words: null,
            display_index: 0, selectiveLogic: 2, outlet_name: 'sky', group: 'stars',
            group_override: false, group_weight: 12, use_group_scoring: null, scan_depth: 5,
            exclude_recursion: true, prevent_recursion: false, delay_until_recursion: 2,
            automation_id: 'orbit', vectorized: false, match_persona_description: true,
            match_character_description: false, match_character_personality: true,
            match_character_depth_prompt: true, match_scenario: true, match_creator_notes: false,
            triggers: ['normal', 'regenerate'], ignore_budget: true,
          },
        }],
      },
      extensions: {
        talkativeness: 0, fav: false, world: 'Night', depth_prompt: { prompt: 'Focus', role: 'user', depth: 0 },
        sd_character_prompt: { positive: 'moon', negative: 'sun' }, source_url: 'https://example.org/card',
        regex_scripts: [{
          id: '19a6a19e-85ab-46a1-8d33-78bd36b389ea', scriptName: 'Example', findRegex: '/moon/g',
          replaceString: 'star', trimStrings: ['.'], placement: [1, 2], disabled: true, markdownOnly: true,
          promptOnly: false, runOnEdit: false, substituteRegex: 0, minDepth: 0, maxDepth: null,
        }],
        arbitrary: { keep: [false, 0, null] },
      },
    });
    const files = new Map();
    assert.deepEqual(Object.keys(d.character_book.entries[0].extensions).sort(),consumed,
      'Exercise every field read by the native converter in every format.');
    if (format === 'charx') {
      files.set(spritePath, sprite);
      d.assets = [{ type: 'emotion', name: 'joy', ext: 'png', uri: 'embeded://' + spritePath }];
    }
    assert.deepEqual(Cards.validate(card).errors, []);
    const bytes = await CardIO.export({ card, portrait, files }, format);
    let source;
    if (format === 'charx') source = (await new CharXParser(Buffer.from(bytes)).parse()).card;
    else if (format === 'png') source = JSON.parse(read(Buffer.from(bytes)));
    else source = JSON.parse(new TextDecoder().decode(bytes));
    const validator = new TavernCardValidator(source);
    assert.ok(format === 'v2' ? validator.validateV2() : validator.validateV3(), validator.lastValidationError);
    const v3Only = ['nickname', 'creator_notes_multilingual', 'source', 'group_only_greetings', 'creation_date'];
    for (const key of Object.keys(d)) {
      if (['assets', 'modification_date'].includes(key) || (format === 'v2' && v3Only.includes(key))) continue;
      assert.deepEqual(source.data[key], d[key], format + ' data.' + key);
    }
    await roundTrip(format, bytes, source, ['png', 'charx'].includes(format) ? portrait : null);
    if (format === 'charx') {
      assert.equal(sha256(fs.readFileSync(path.join(root, cardName(format), 'joy.png'))), sha256(sprite));
      console.log('PASS CHARX sprite extracted byte-for-byte');
    }
  }
}

if (process.argv[2] === '--exercise') await exercise(process.argv[3]);
else launch();
