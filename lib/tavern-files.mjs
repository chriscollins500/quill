// Explicit local paths only. HTTP and MCP never receive this filesystem capability.
import { constants } from 'node:fs';
import { open, realpath, lstat, readdir, mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/tavern-index.js';
import '../js/tavern-vault.js';
const { TavernVault: v } = globalThis;
const requireThat = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
const stable = (a, b) =>
  same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
async function check(file, dir, expected) {
  const stat = await lstat(file, { bigint: true });
  if (expected && !same(stat, expected)) throw Error('Profile entry changed. Close SillyTavern and retry.');
  requireThat(
    !stat.isSymbolicLink() &&
      (dir ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n) &&
      (await realpath(file)) === file,
    'Linked, moved or non-regular profile entry: ' + file
  );
  return stat;
}
async function readSlice(file, stat, start, n) {
  const before = await check(file, false, stat);
  requireThat(
    stable(before, stat) && start >= 0 && n >= 0 && n <= v.limits.read && start + n <= Number(stat.size),
    'Source file changed or exceeds the preview limit.'
  );
  const h = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    requireThat(stable(await h.stat({ bigint: true }), stat), 'Source changed while opening.');
    const bytes = new Uint8Array(n);
    for (let done = 0; done < n;) {
      const { bytesRead } = await h.read(bytes, done, n - done, start + done);
      requireThat(bytesRead, 'Source changed during backup.');
      done += bytesRead;
    }
    requireThat(stable(await check(file, false, stat), stat), 'Source file changed during backup.');
    return bytes;
  } finally {
    await h.close();
  }
}
async function inventory(root) {
  const folders = new Map([['', await check(root, true)]]),
    files = new Map();
  for (const [dir, stat] of folders) {
    const base = path.join(root, dir);
    await check(base, true, stat);
    for (const entry of await readdir(base, { withFileTypes: true })) {
      const p = v.safe((dir ? dir + '/' : '') + entry.name),
        isDir = entry.isDirectory();
      requireThat(files.size + folders.size <= v.limits.files, 'Over 100,000 profile entries.');
      (isDir ? folders : files).set(p, await check(path.join(root, p), isDir));
    }
  }
  return { folders, files };
}
export async function profileSource(dir) {
  const root = path.resolve(dir),
    { folders, files } = await inventory(root);
  requireThat(
    folders.has('characters') || files.has('settings.json'),
    'Choose a SillyTavern profile folder.'
  );
  const get = (p) => {
    requireThat(files.has(p), 'File is outside this profile.');
    return files.get(p);
  };
  const size = (p) => Number(get(p).size);
  const slice = (p, start, n) => readSlice(path.join(root, p), get(p), start, n);
  return {
    root,
    paths: [...files.keys()].sort(),
    dirs: [...folders.keys()].filter(Boolean).sort(),
    size,
    slice,
    read: (p) => slice(p, 0, size(p)),
    async verify(selected) {
      if (selected) {
        for (const p of selected) {
          const s = get(p);
          requireThat(
            stable(s, await check(path.join(root, p), false, s)),
            'A linked file changed. Reopen the profile and review your edits.'
          );
        }
        return;
      }
      const next = await inventory(root);
      for (const [a, b] of [
        [files, next.files],
        [folders, next.folders],
      ])
        requireThat(
          a.size === b.size && [...a].every(([k, s]) => b.has(k) && stable(s, b.get(k))),
          'Profile changed during backup. Close SillyTavern and retry.'
        );
    },
  };
}
export async function restoreProfile(blob, dir, options) {
  const root = path.resolve(dir),
    folders = new Map();
  let markStat;
  const restored = new Map();
  async function parentOf(p) {
    const dest = path.join(root, v.safe(p)),
      parent = path.dirname(dest);
    requireThat(folders.has(parent), 'Unrecognized parent directory.');
    await check(parent, true, folders.get(parent));
    return dest;
  }
  const target = {
    async start(marker) {
      await check(path.dirname(root), true);
      try {
        await mkdir(root, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      folders.set(root, await check(root, true));
      requireThat(
        !(await readdir(root)).length,
        'Choose an empty destination. Existing files will not be replaced.'
      );
      const dest = path.join(root, marker);
      const file = await open(dest, 'wx', 0o600);
      try {
        await file.writeFile('Restore incomplete. Do not use this profile.');
        markStat = await file.stat({ bigint: true });
      } finally {
        await file.close();
      }
      markStat = await check(dest, false, markStat);
    },
    async mkdir(p) {
      const dest = await parentOf(p);
      await mkdir(dest, { mode: 0o700 });
      folders.set(dest, await check(dest, true));
    },
    async open(p) {
      const dest = await parentOf(p),
        h = await open(dest, 'wx', 0o600);
      const stat = await h.stat({ bigint: true });
      return {
        write: (b) => h.writeFile(b),
        async close() {
          try {
            await h.sync();
          } finally {
            await h.close();
          }
          const final = await check(dest, false, stat);
          restored.set(dest, final);
          return { size: Number(final.size), read: (offset, n) => readSlice(dest, final, offset, n) };
        },
        abort: () => h.close(),
      };
    },
    async finish(marker, signal) {
      await check(root, true, folders.get(root));
      const dest = path.join(root, marker);
      let count = 0;
      for (const [folder, expected] of folders) {
        signal?.throwIfAborted();
        await check(folder, true, expected);
        for (const name of await readdir(folder)) {
          signal?.throwIfAborted();
          const file = path.join(folder, name);
          if (file === dest) continue;
          count++;
          if (folders.has(file)) continue;
          const previous = restored.get(file);
          requireThat(
            previous && stable(await check(file, false, previous), previous),
            'Destination changed during restore.'
          );
        }
      }
      requireThat(count === folders.size - 1 + restored.size, 'Destination inventory changed.');
      requireThat(stable(await check(dest, false, markStat), markStat), 'Restore marker changed.');
      signal?.throwIfAborted();
      await unlink(dest);
    },
  };
  return v.restoreTo(blob, target, options);
}
