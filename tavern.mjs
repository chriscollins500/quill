// Local console only. No environment variable, URL or CLI argument carries a passphrase.
import { openAsBlob } from 'node:fs';
import { open, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { profileSource, restoreProfile } from './lib/tavern-files.mjs';

const usage = [
  'node tavern.mjs list PROFILE',
  'node tavern.mjs backup PROFILE NEW.qst --all',
  'node tavern.mjs backup PROFILE NEW.qst --characters FILE.png [FILE.png ...]',
  'node tavern.mjs verify BACKUP.qst',
  'node tavern.mjs restore BACKUP.qst EMPTY_FOLDER',
  'Close SillyTavern first. A full backup includes private chats, settings, secrets and extension files.',
  'Use only backups you trust. Nothing is installed or started automatically.',
].join('\n');
function check(ok, message) {
  if (!ok) throw Error(message);
}
async function phrase(confirm) {
  if (!process.stdin.isTTY) {
    const input = [];
    let length = 0;
    for await (const b of process.stdin) {
      length += b.length;
      check(length <= 4096, 'Passphrase too long.');
      input.push(b);
    }
    const text = Buffer.concat(input)
      .toString('utf8')
      .replace(/\r?\n$/, '');
    check(!/[\n\r]/.test(text), 'Supply one passphrase on standard input.');
    return text;
  }
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(_b, _e, cb) {
        cb();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  const ask = async (prompt) => {
    process.stderr.write(prompt);
    const reply = await rl.question('');
    process.stderr.write('\n');
    return reply;
  };
  try {
    const p = await ask('Backup passphrase (hidden): ');
    if (confirm) check((await ask('Confirm passphrase: ')) === p, 'Passphrases differ.');
    return p;
  } finally {
    rl.close();
  }
}
function summary(info) {
  const { mode, paths, dirs, bytes, missing, warnings } = info;
  console.log(
    JSON.stringify({ mode, files: paths.length, folders: dirs.length, bytes, missing, warnings }, null, 2)
  );
}
async function readBackup(name) {
  const file = resolve(name),
    stat = await lstat(file);
  check(
    stat.isFile() && stat.nlink === 1 && (await realpath(file)) === file,
    'Select a regular .qst file without links.'
  );
  return openAsBlob(file);
}
async function run([action, input, output, ...selection]) {
  if (action === '--help' || !action) return console.log(usage);
  check(input && ['backup', 'list', 'verify', 'restore'].includes(action), usage);
  if (action === 'list') {
    check(!output, usage);
    const result = await TavernIndex.scan(await profileSource(input));
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const backup = action === 'backup';
  check(/\.qst$/i.test(backup ? output : input), 'Choose a file ending in .qst.');
  if (backup) {
    const all = selection[0] === '--all' && selection.length === 1;
    check(all || (selection[0] === '--characters' && selection.length > 1), usage);
    const paths = all
      ? null
      : selection.slice(1).map((name) => {
          check(/^[^/\\]+\.png$/i.test(name), 'Use the character filename from list.');
          return 'characters/' + name;
        });
    const source = await profileSource(input);
    const dest = resolve(output);
    check((await realpath(dirname(dest))) === dirname(dest), 'Choose a destination without links.');
    const rel = relative(source.root, dest);
    check(isAbsolute(rel) || rel.startsWith('..' + sep), 'Save outside the source profile.');
    if (all)
      console.error('Full backup includes secrets, chats and extensions. Keep the passphrase separately.');
    const password = await phrase(true);
    check(
      password.length >= 10 && password.length <= 1024 && password.trim(),
      'Use a passphrase of 10–1,024 characters.'
    );
    const handle = await open(dest, 'wx', 0o600);
    try {
      const sink = {
        write: (b) => handle.writeFile(b),
        close: async () => {
          await handle.sync();
          await handle.close();
        },
        abort: () => handle.close(),
      };
      await TavernVault.backup(source, { paths, password, sink });
      const info = await TavernVault.inspect(await readBackup(dest), { password });
      console.log('Backup verified');
      summary(info);
    } catch (e) {
      await handle.close().catch(() => {});
      throw Error('Backup not verified. Do not rely on the new file. ' + e.message);
    }
    return;
  }
  check(!selection.length && (action === 'verify' ? !output : !!output), usage);
  const blob = await readBackup(input),
    password = await phrase(false);
  if (action === 'verify') {
    const info = await TavernVault.inspect(blob, { password });
    console.log('Backup verified');
    summary(info);
    return;
  }
  const info = await restoreProfile(blob, output, { password });
  console.log('Restore verified');
  summary(info);
}
run(process.argv.slice(2)).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
