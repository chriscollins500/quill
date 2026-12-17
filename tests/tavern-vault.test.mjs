import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, pbkdf2Sync, createDecipheriv, createCipheriv } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import * as fs from 'node:fs';
import { profileSource, restoreProfile } from '../lib/tavern-files.mjs';
const vault = globalThis.TavernVault,
  password = randomBytes(24).toString('hex');
const options = { password, paths: null };
const base = fs.realpathSync(import.meta.dirname);
function disposable(t) {
  const root = fs.mkdtempSync(join(base, '.vault-'));
  const before = fs.lstatSync(root);
  t.after(() => {
    const dirs = [root],
      files = [];
    assert.equal(dirname(root), base);
    assert.equal(fs.lstatSync(root).ino, before.ino);
    for (const dir of dirs) {
      assert.equal(fs.realpathSync(dir), dir);
      for (const name of fs.readdirSync(dir)) {
        const p = join(dir, name),
          s = fs.lstatSync(p);
        assert(p.startsWith(root + join('/')) && fs.realpathSync(p) === p && !s.isSymbolicLink());
        if (s.isDirectory()) dirs.push(p);
        else {
          assert(s.isFile() && s.nlink === 1);
          files.push(p);
        }
      }
    }
    for (const file of files) fs.unlinkSync(file);
    for (const dir of dirs.reverse()) fs.rmdirSync(dir);
  });
  return root;
}
function basic() {
  const map = new Map([
    ['characters/Mira.png', Uint8Array.of(1, 2, 3)],
    ['user/images/🌍.bin', new Uint8Array(4 * 1024 * 1024 + 17).fill(125)],
    ['secrets.json', new TextEncoder().encode('secret-test-marker-not-plaintext')],
    ['empty', new Uint8Array()],
  ]);
  return {
    paths: [...map.keys()],
    dirs: ['characters', 'user', 'user/images', 'empty folder'],
    read: async (p) => map.get(p),
    size: (p) => map.get(p).length,
    map,
  };
}
// Independent Node crypto reference, including the encrypted manifest.
function reference(header) {
  const key = pbkdf2Sync(password, header.subarray(8, 24), 600000, 32, 'sha256');
  return (data, index, encrypt = false) => {
    const iv = Buffer.alloc(12);
    header.copy(iv, 0, 24, 32);
    iv.writeUInt32BE(index, 8);
    const cipher = (encrypt ? createCipheriv : createDecipheriv)('aes-256-gcm', key, iv);
    cipher.setAAD(header);
    if (!encrypt) {
      cipher.setAuthTag(data.subarray(-16));
      data = data.subarray(0, -16);
    }
    return Buffer.concat([cipher.update(data), cipher.final(), ...(encrypt ? [cipher.getAuthTag()] : [])]);
  };
}
test('QST1 independently recovers native bytes, encrypted names, empty directories and a split file', async () => {
  const s = basic(),
    b = Buffer.from(await (await vault.backup(s, options)).arrayBuffer());
  const header = b.subarray(0, 36),
    crypt = reference(header);
  assert.equal(header.subarray(0, 8).toString(), 'QUILLST1');
  assert(
    !b.includes('secret-test-marker-not-plaintext') && !b.includes('secrets.json') && !b.includes('Mira.png')
  );
  let offset = 36 + header.readUInt32BE(32) + 16,
    seq = 1;
  const m = JSON.parse(crypt(b.subarray(36, offset), 0));
  assert.deepEqual(m.dirs, s.dirs.sort());
  assert.equal(m.mode, 'profile');
  for (const [path, size] of m.files) {
    const chunks = [];
    for (let left = size; left > 0; left -= 4194304) {
      const end = offset + Math.min(left, 4194304) + 16;
      chunks.push(crypt(b.subarray(offset, end), seq++));
      offset = end;
    }
    assert(Buffer.concat(chunks).equals(s.map.get(path)));
  }
  assert.equal(offset, b.length);
  const other = await vault.backup(s, options);
  assert(!Buffer.from(await other.slice(8, 32).arrayBuffer()).equals(header.subarray(8, 32)));
});
test('wrong credentials, splices, truncation, trailing data and damaged tags never reach the writer', async () => {
  const s = basic(),
    b = Buffer.from(await (await vault.backup(s, options)).arrayBuffer());
  let started = 0;
  const target = {
    start() {
      started++;
    },
  };
  const damage = Buffer.from(b);
  damage[damage.length - 1] ^= 1;
  for (const bytes of [b.subarray(0, -1), damage, Buffer.concat([b, Buffer.from('!')])])
    await assert.rejects(vault.restoreTo(new Blob([bytes]), target, { password }), /Authentication|length/);
  await assert.rejects(
    vault.restoreTo(new Blob([b]), target, { password: password + 'x' }),
    /Authentication/
  );
  const splice = Buffer.from(b);
  splice[36 + b.readUInt32BE(32) + 16] ^= 1;
  await assert.rejects(vault.restoreTo(new Blob([splice]), target, { password }), /Authentication/);
  assert.equal(started, 0);
});
test('even an authenticated inventory cannot escape, alias a file or put credentials in a character backup', async () => {
  const template = {
    mode: 'characters',
    characters: ['characters/A.png'],
    files: [['characters/A.png', 0]],
    dirs: ['characters'],
    missing: [],
    warnings: [],
  };
  for (const path of [
    '../parent',
    '/root',
    'C:/x',
    'bad\\path',
    'f:stream',
    'foo/COM1.png',
    'quill-restore-incomplete.txt',
    'dir./x',
    'foo//test',
    '\\.',
    'X.',
    'x ',
  ])
    assert.throws(() => vault.safe(path));
  for (const entry of ['../out', 'characters/a.png', 'secrets.json']) {
    const manifest = Buffer.from(JSON.stringify({ ...template, files: [...template.files, [entry, 0]] }));
    const header = randomBytes(36);
    header.write('QUILLST1');
    header.writeUInt32BE(manifest.length, 32);
    const archive = new Blob([header, reference(header)(manifest, 0, true)]);
    await assert.rejects(vault.inspect(archive, { password }), /Unsafe|Duplicate|Unexpected/);
  }
});
test('cancellation, a failed sink or a changed source abort the backup and never commit it', async () => {
  for (const failure of ['cancel', 'disk', 'changed']) {
    const s = basic(),
      controller = new AbortController(),
      events = [];
    const sink = {
      async write() {
        events.push('write');
        if (events.length === 3) {
          if (failure === 'cancel') controller.abort();
          if (failure === 'disk') throw Error('disk full');
        }
      },
      abort() {
        events.push('abort');
      },
      close() {
        events.push('close');
      },
    };
    if (failure === 'changed')
      s.verify = async () => {
        throw Error('changed');
      };
    await assert.rejects(
      vault.backup(s, { ...options, signal: controller.signal, sink }),
      /abort|disk full|changed/i
    );
    assert.equal(events.at(-1), 'abort');
    assert(!events.includes('close'));
  }
});
test('concurrent edits and partial writes keep the marker and prevent reuse of that target', async (t) => {
  const root = disposable(t),
    blob = await vault.backup(basic(), options);
  for (const cause of ['rewrite', 'unrelated', 'cancel']) {
    const dir = join(root, cause);
    const controller = new AbortController();
    let fired = false;
    await assert.rejects(
      restoreProfile(blob, dir, {
        password,
        signal: controller.signal,
        progress(e) {
          if (e.phase !== 'Restoring' || fired || e.done < 4000000) return;
          fired = true;
          if (cause === 'cancel') controller.abort();
          else
            fs.writeFileSync(
              cause === 'rewrite' ? join(dir, 'characters', 'Mira.png') : join(dir, 'unrelated.txt'),
              'concurrent change'
            );
        },
      }),
      /incomplete/
    );
    assert(fired && fs.existsSync(join(dir, 'quill-restore-incomplete.txt')));
    await assert.rejects(restoreProfile(blob, dir, { password }), /empty destination/);
  }
});
test('CLI backs up only the requested files, verifies, restores empty folders and refuses overwrite', async (t) => {
  const scratch = disposable(t),
    profile = join(scratch, 'source');
  fs.mkdirSync(join(profile, 'characters'), { recursive: true });
  fs.mkdirSync(join(profile, 'worlds'));
  const original = fs.readFileSync('examples/Lyra Vale.png');
  fs.writeFileSync(join(profile, 'characters', 'Lyra.png'), original);
  fs.writeFileSync(join(profile, 'secrets.json'), 'fixture-only');
  const source = await profileSource(profile);
  const cli = (...args) => {
    const r = spawnSync(process.execPath, ['tavern.mjs', ...args], {
      input: password + '\n',
      encoding: 'utf8',
      timeout: 30000,
    });
    assert(!r.error);
    assert(!r.stdout.includes(password) && !r.stderr.includes(password));
    return r;
  };
  assert.match(cli('list', profile).stdout, /Lyra Vale/);
  assert.notEqual(cli('backup', profile, join(profile, 'nested.qst'), '--all').status, 0);
  for (const [kind, opts] of [
    ['full', ['--all']],
    ['selected', ['--characters', 'Lyra.png']],
  ]) {
    const backup = join(scratch, kind + '.qst'),
      dest = join(scratch, kind);
    const r = cli('backup', profile, backup, ...opts);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Backup verified/);
    assert.equal(cli('verify', backup).status, 0);
    assert.notEqual(cli('backup', profile, backup, ...opts).status, 0);
    const restored = cli('restore', backup, dest);
    assert.equal(restored.status, 0, restored.stderr);
    assert.deepEqual(fs.readFileSync(join(dest, 'characters', 'Lyra.png')), original);
    assert.equal(fs.existsSync(join(dest, 'worlds')), kind === 'full');
    assert.equal(fs.existsSync(join(dest, 'secrets.json')), kind === 'full');
    assert.notEqual(cli('restore', backup, dest).status, 0);
  }
  await source.verify();
  fs.writeFileSync(join(profile, 'late'), 'added');
  await assert.rejects(source.verify(), /changed/);
});
