// Only this module turns a caller-provided name into a filesystem path.
import { constants } from 'node:fs';
import { lstat, realpath, open, mkdir, link, unlink, copyFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const root = await realpath(join(import.meta.dirname, '..'));
const exchange = join(root, 'exchange');
const MiB = 1024 ** 2;
const limits = { '.json': 8 * MiB, '.png': 64 * MiB, '.charx': 128 * MiB, '.byaf': 128 * MiB, '.yaml': 512 * 1024, '.yml': 512 * 1024 };
const forbidden = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.| |$)/i;
const safe = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()\-]*\.[a-zA-Z]+$/u;

// Resolve a single leaf under a trusted absolute directory. Reject path syntax
// on both platforms before normalization, including Windows drives and streams.
function childFile(dir, name) {
  const leaf = basename(name);
  if (name !== leaf || /[\\/:]/.test(name) || !leaf || leaf === '.' || leaf === '..') {
    throw new Problem(400, 'Expected one filename without a directory.');
  }
  const path = resolve(dir, leaf);
  if (!path.startsWith(dir + sep) || dirname(path) !== dir) {
    throw new Problem(403, 'File outside the selected directory.');
  }
  return path;
}

function resolveFile(name, extension) {
  const suffix = typeof name === 'string' && name.length <= 128 ? extname(name).toLowerCase() : '';
  if (!Object.hasOwn(limits, suffix) || !safe.test(name) ||
      forbidden.test(name) || (extension && suffix !== extension)) {
    throw new Problem(400, 'Use a simple file name in exchange/ ending in ' +
      (extension || '.json, .png, .charx, .byaf, .yaml or .yml') + '. Start with a letter or number.');
  }
  return childFile(exchange, name);
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

async function checkDir(path, expected) {
  const dir = await lstat(path, { bigint: true });
  if (!dir.isDirectory() || (expected && !sameFile(expected, dir)) || await realpath(path) !== path) {
    throw new Problem(403, 'Use a regular project directory without links.');
  }
  return dir;
}

async function checkFile(path, expected) {
  const stats = await lstat(path, { bigint: true });
  if (!stats.isFile() || stats.nlink !== 1n || (expected && !sameFile(expected, stats)) ||
      await realpath(path) !== path) {
    throw new Problem(403, 'Linked, aliased or non-regular files are unavailable.');
  }
  return stats;
}

// Bounded, positional reads. A file growing between stat and read cannot increase the allocation.
async function readChecked(dir, path, limit) {
  const parent = await checkDir(dir);
  const before = await checkFile(path);
  if (dir === exchange) {
    // Check after stat. A publisher never changes an already existing file.
    try {
      await lstat(path + '.pending');
      throw new Problem(409, 'Export in progress or interrupted. Check the pending file.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (before.size > limit) throw new Problem(413, 'This file exceeds the size limit.');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat({ bigint: true });
    if (!sameFile(before, opened)) throw new Problem(409, 'File changed before reading.');
    await checkDir(dir, parent);
    const bytes = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < bytes.length;) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) throw new Problem(409, 'File changed during read.');
      offset += result.bytesRead;
    }
    const after = await checkFile(path, opened);
    await checkDir(dir, parent);
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs) {
      throw new Problem(409, 'File changed during read.');
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

export function readInput(name, extension) {
  return readChecked(exchange, resolveFile(name, extension), limits[extname(name).toLowerCase()]);
}

// A URL only selects a precomputed target. An unrelated image or script
// dropped in the project must never become an unauthenticated download.
const publicFiles = new Map();
function publish(folder, files) {
  const dir = folder ? join(root, folder) : root;
  for (const name of files) {
    const route = folder ? '/' + folder + '/' + name : '/' + name;
    publicFiles.set(route, { dir, path: childFile(dir, name) });
  }
}
publish('', ['index.html', 'style.css']);
publish('assets', ['blank.png', 'lyra.png', 'quill.svg', 'quill-live.zip']);
publish('js', [
  'backyard.css', 'tavern-panel.css', 'codec.js', 'card.js', 'yaml.js', 'legacy.js',
  'upgrade.js', 'byaf.js', 'byaf-host.js', 'package.js', 'export-review.js', 'storage.js', 'sample.js',
  'ui.js', 'harper.js', 'proof.js', 'review.js', 'lore.js', 'sections.js', 'tools.js',
  'lab.js', 'dialogue.js', 'guide.js', 'migrate.js', 'commands.js', 'backyard.js',
  'tavern-index.js', 'tavern-vault.js', 'tavern-draft.js', 'tavern-card.js',
  'tavern-scenes.js', 'tavern-stories.js', 'tavern-create.js', 'tavern-live.js',
  'tavern-save.js', 'tavern-merge.js', 'tavern-watch.js', 'tavern-sync.js',
  'tavern-writer.js', 'tavern-panel.js', 'app.js',
]);

export function readPublic(route) {
  const target = publicFiles.get(route === '/' ? '/index.html' : route);
  if (!target) throw new Problem(404, 'No such public file.');
  return readChecked(target.dir, target.path, 64 * MiB);
}

// The stage doubles as an interprocess lock. Single-link publication is atomic on NTFS.
// A Windows sandbox may deny hard links. Copy exclusively there, keeping the stage present
// until the copy succeeds. An interrupted publication remains unreadable to both transports.
export async function writeOutput(name, extension, bytes, signal) {
  const path = resolveFile(name, extension);
  if (bytes.length > limits[extension]) throw new Problem(413, 'Export exceeds the file limit.');
  signal?.throwIfAborted();
  try {
    await mkdir(exchange, { mode: 0o700 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const dir = await checkDir(exchange);
  const stage = path + '.pending';
  const handle = await open(stage, 'wx', 0o600);
  let identity;
  let quarantine = false;
  try {
    try {
      identity = await handle.stat({ bigint: true });
      await handle.writeFile(bytes, { signal });
      await handle.sync();
    } finally {
      await handle.close();
    }
    await checkDir(exchange, dir);
    await checkFile(stage, identity);
    signal?.throwIfAborted();
    try {
      await link(stage, path);
    } catch (error) {
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
      signal?.throwIfAborted();
      try {
        await copyFile(stage, path, constants.COPYFILE_EXCL);
      } catch (copyError) {
        quarantine = copyError.code !== 'EEXIST';
        throw copyError;
      }
    }
  } finally {
    await checkDir(exchange, dir);
    const staged = await lstat(stage, { bigint: true });
    if (!quarantine && identity && sameFile(staged, identity) && staged.isFile()) await unlink(stage);
  }
}

export function problem(error) {
  if (error instanceof Problem) return error;
  if (error.code === 'ENOENT') return new Problem(404, 'File not found. Check the name and case.');
  if (error.code === 'EEXIST') return new Problem(409, 'File exists. Choose a new output name.');
  if (error.code === 'ENOSPC') return new Problem(507, 'Insufficient space for the output.');
  return new Problem(500, 'Local operation failed. Check project directory permissions and free space.');
}
