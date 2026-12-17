// Native SillyTavern profile snapshots. See docs/tavern.md for the QST1 wire format.
// No card codec, serializer or JSONL parser touches the bytes in a snapshot.
(() => {
  'use strict';
  const MiB = 1024 ** 2,
    chunk = 4 * MiB,
    tag = 16,
    headerLength = 36;
  const limits = Object.freeze({
    chunk,
    files: 100000,
    total: 256 * 1024 * MiB,
    metadata: 32 * MiB,
    memory: 384 * MiB,
    read: 128 * MiB,
  });
  const utf8 = new TextEncoder(),
    decoder = new TextDecoder('utf-8', { fatal: true });
  const magic = utf8.encode('QUILLST1');
  const marker = 'quill-restore-incomplete.txt';
  const requireThat = (ok, reason) => {
    if (!ok) throw Error(reason);
  };
  const stop = (signal) => signal?.throwIfAborted();
  const parent = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const pathsOf = (files) => files.map(([p]) => p);
  // Reject ambiguous targets even on a case-sensitive source. Windows treats
  // device names, alternate data streams and trailing dots specially.
  function safe(path) {
    requireThat(
      typeof path === 'string' &&
        path.length <= 4096 &&
        path.split('/').length <= 64 &&
        !/[\u0000-\u001f\u007f\\:*?"<>|]/u.test(path) &&
        path
          .split('/')
          .every(
            (k) =>
              k.trim() &&
              !/[. ]$/.test(k) &&
              k.length <= 255 &&
              !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.| |$)/i.test(k)
          ) &&
        decoder.decode(utf8.encode(path)) === path &&
        path.toLowerCase() !== marker,
      'Unsafe or unsupported profile path. Check folder names, links and reserved names.'
    );
    return path;
  }
  function parents(paths) {
    const dirs = new Set();
    for (const path of paths) {
      let dir = parent(path);
      while (dir && !dirs.has(dir)) {
        dirs.add(dir);
        dir = parent(dir);
      }
    }
    return [...dirs].sort(order);
  }
  function validate(meta) {
    const { mode, dirs, files, characters, missing, warnings } = meta ?? {};
    requireThat(
      (mode === 'profile' || mode === 'characters') &&
        Array.isArray(dirs) &&
        Array.isArray(files) &&
        files.length &&
        files.length + dirs.length <= limits.files,
      'Invalid backup inventory or too many files.'
    );
    requireThat(
      [characters, missing, warnings].every(
        (list) =>
          Array.isArray(list) && list.length <= limits.files && list.every((p) => typeof p === 'string')
      ),
      'Invalid backup summary.'
    );
    const seen = new Set(),
      folders = new Set(),
      fileSet = new Set();
    function register(path) {
      const key = safe(path).normalize('NFC').toUpperCase();
      requireThat(!seen.has(key), 'Duplicate or aliased profile path: ' + path);
      seen.add(key);
      requireThat(!parent(path) || folders.has(parent(path)), 'Missing folder for ' + path);
    }
    for (const dir of dirs) {
      register(dir);
      folders.add(dir);
    }
    let bytes = 0,
      packed = 0;
    for (const row of files) {
      requireThat(
        Array.isArray(row) && row.length === 2 && Number.isSafeInteger(row[1]) && row[1] >= 0,
        'Invalid file size.'
      );
      const [p, n] = row;
      register(p);
      fileSet.add(p);
      bytes += n;
      packed += n + Math.ceil(n / chunk) * tag;
      requireThat(bytes <= limits.total, 'Profile exceeds 256 GiB.');
      if (mode === 'characters')
        requireThat(TavernIndex.allowed(p), 'Unexpected file in character backup: ' + p);
    }
    if (mode === 'characters') {
      const required = parents([...fileSet]);
      requireThat(
        required.length === folders.size && required.every((p) => folders.has(p)),
        'Unexpected directory in character backup.'
      );
      requireThat(characters.length > 0, 'Select at least one character.');
    }
    requireThat(
      characters.every((p) => fileSet.has(p) && /^characters\/[^/]+\.png$/i.test(p)),
      'A selected character is missing.'
    );
    requireThat(
      folders.has('characters') || fileSet.has('settings.json'),
      'Choose a SillyTavern profile folder, usually data/default-user.'
    );
    return { bytes, packed };
  }
  function info(meta, bytes) {
    const { mode, dirs, characters, missing, warnings, created } = meta;
    return { mode, dirs, characters, missing, warnings, created, paths: pathsOf(meta.files), bytes };
  }
  function browserSource(map, dirs, root) {
    const paths = [...map.keys()].sort(order);
    requireThat(
      dirs.includes('characters') || paths.includes('settings.json'),
      'Choose your profile folder, usually SillyTavern/data/default-user.'
    );
    const get = (p) => {
      const f = map.get(p);
      requireThat(f, 'Missing profile file: ' + p);
      return f;
    };
    return {
      paths,
      dirs: dirs.sort(order),
      root,
      size: (p) => get(p).size,
      async read(p) {
        const f = get(p);
        requireThat(f.size <= limits.read, 'File too large for preview. Use a full profile backup.');
        return new Uint8Array(await f.arrayBuffer());
      },
      async slice(p, start, length) {
        return new Uint8Array(
          await get(p)
            .slice(start, start + length)
            .arrayBuffer()
        );
      },
      async verify(selected) {
        if (!root) return;
        if (selected) {
          // A running host may update unrelated settings, other chats or caches.
          // Validate only the reviewed, retained originals for a live save.
          const parents = new Map([['', root]]);
          for (const p of selected) {
            const original = get(p);
            let dir = root,
              prefix = '';
            const parts = safe(p).split('/');
            const name = parts.pop();
            for (const part of parts) {
              prefix += part + '/';
              if (!parents.has(prefix)) parents.set(prefix, await dir.getDirectoryHandle(part));
              dir = parents.get(prefix);
            }
            const current = await (await dir.getFileHandle(name)).getFile();
            requireThat(
              current.size === original.size && current.lastModified === original.lastModified,
              'A linked file changed. Reopen the profile and review your edits.'
            );
          }
          return;
        }
        const again = await directory(root);
        requireThat(
          again.paths.length === paths.length &&
            again.dirs.length === dirs.length &&
            dirs.every((p, i) => again.dirs[i] === p) &&
            paths.every(
              (p, i) =>
                again.paths[i] === p &&
                again.size(p) === get(p).size &&
                again.modified(p) === get(p).lastModified
            ),
          'The profile changed. Close SillyTavern and reopen its folder before retrying.'
        );
      },
      modified: (p) => get(p).lastModified,
    };
  }
  async function directory(root, include = null) {
    const entries = new Map(),
      dirs = [];
    async function walk(handle, base) {
      for await (const child of handle.values()) {
        if (include && !include(base + child.name, child.kind)) continue;
        const path = safe(base + child.name);
        requireThat(entries.size + dirs.length < limits.files, 'Over 100,000 profile entries.');
        if (child.kind === 'directory') {
          dirs.push(path);
          await walk(child, path + '/');
        } else entries.set(path, await child.getFile());
      }
    }
    await walk(root, '');
    return browserSource(entries, dirs, root);
  }
  async function fromFiles(fileList) {
    const map = new Map();
    let base;
    for (const f of fileList) {
      const [prefix, ...parts] = f.webkitRelativePath.split('/');
      base ??= prefix;
      const path = safe(parts.join('/'));
      requireThat(
        prefix === base && !map.has(path) && map.size < limits.files,
        'Choose files from one profile only.'
      );
      map.set(path, f);
    }
    return browserSource(map, parents([...map.keys()]), null);
  }
  async function cryptoFor(header, password) {
    requireThat(
      typeof password === 'string' &&
        password.length >= 10 &&
        password.length <= 1024 &&
        password.trim() &&
        decoder.decode(utf8.encode(password)) === password,
      'Use a passphrase of 10–1,024 characters.'
    );
    const subtle = globalThis.crypto?.subtle;
    requireThat(subtle, 'Encryption is unavailable. Use a current browser on this computer.');
    const secret = utf8.encode(password);
    let material;
    try {
      material = await subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
    } finally {
      secret.fill(0);
    }
    const key = await subtle.deriveKey(
      { name: 'PBKDF2', salt: header.slice(8, 24), iterations: 600000, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return async (action, n, input) => {
      const iv = new Uint8Array(12);
      iv.set(header.subarray(24, 32));
      new DataView(iv.buffer).setUint32(8, n);
      try {
        return new Uint8Array(
          await subtle[action]({ name: 'AES-GCM', iv, additionalData: header, tagLength: 128 }, key, input)
        );
      } catch {
        throw Error('Incorrect passphrase or damaged backup. Authentication failed.');
      }
    };
  }
  function notify(o, phase, done, total) {
    stop(o.signal);
    o.progress?.({ phase, done, total });
    stop(o.signal);
  }
  async function backup(source, options = {}) {
    const { sink, password, paths } = options;
    try {
      notify(options, 'Checking files', 0, 1);
      requireThat(
        paths === null || (Array.isArray(paths) && paths.length),
        'Select a character or explicitly choose the whole profile.'
      );
      const all = paths === null;
      requireThat(
        !all || source.root !== null,
        'Choose the profile using a directory picker to include empty folders.'
      );
      const chosen = all
        ? { paths: source.paths, missing: [], warnings: [] }
        : await TavernIndex.collect(source, paths);
      const selected = [...chosen.paths].sort(order);
      const meta = {
        mode: all ? 'profile' : 'characters',
        created: new Date().toISOString(),
        characters: all ? selected.filter((p) => /^characters\/[^/]+\.png$/i.test(p)) : [...paths],
        dirs: all ? [...source.dirs].sort(order) : parents(selected),
        files: selected.map((p) => [p, source.size(p)]),
        missing: chosen.missing || [],
        warnings: chosen.warnings || [],
      };
      const { bytes, packed } = validate(meta);
      const manifest = utf8.encode(JSON.stringify(meta));
      requireThat(manifest.length <= limits.metadata, 'The inventory exceeds 32 MiB.');
      requireThat(
        sink || packed + manifest.length <= limits.memory,
        'Use the native save picker for backups over 384 MiB.'
      );
      const parts = [];
      const emit = async (b) => {
        stop(options.signal);
        if (sink) await sink.write(b);
        else parts.push(b);
      };
      const header = crypto.getRandomValues(new Uint8Array(headerLength));
      header.set(magic);
      new DataView(header.buffer).setUint32(32, manifest.length);
      const crypt = await cryptoFor(header, password);
      await emit(header);
      let seq = 0,
        done = 0;
      async function seal(data) {
        const cipher = await crypt('encrypt', seq, data);
        const check = await crypt('decrypt', seq++, cipher);
        requireThat(equal(data, check), 'Unexpected encryption result.');
        await emit(cipher);
      }
      await seal(manifest);
      for (const [path, size] of meta.files) {
        for (let offset = 0; offset < size; offset += chunk) {
          const length = Math.min(chunk, size - offset);
          notify(options, 'Encrypting', done, bytes);
          const data = source.slice
            ? await source.slice(path, offset, length)
            : (await source.read(path)).subarray(offset, offset + length);
          requireThat(data.length === length, 'A source file changed while reading: ' + path);
          await seal(data);
          done += length;
        }
      }
      notify(options, 'Rechecking source', done, bytes);
      await source.verify?.();
      stop(options.signal);
      if (sink) {
        await sink.close();
        return info(meta, bytes);
      }
      return new Blob(parts, { type: 'application/octet-stream' });
    } catch (e) {
      try {
        await sink?.abort();
      } catch {}
      throw e;
    }
  }
  function equal(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  async function verified(file, options) {
    const take = async (start, n) => {
      stop(options.signal);
      const b = new Uint8Array(await file.slice(start, start + n).arrayBuffer());
      requireThat(b.length === n, 'Incomplete backup. Choose the original file.');
      return b;
    };
    notify(options, 'Unlocking', 0, 1);
    const header = await take(0, headerLength);
    requireThat(equal(magic, header.subarray(0, 8)), 'Choose a Quill SillyTavern backup (.qst).');
    const n = new DataView(header.buffer).getUint32(32);
    requireThat(
      n > 0 && n <= limits.metadata && n + headerLength + tag <= file.size,
      'Invalid or incomplete backup inventory.'
    );
    const crypt = await cryptoFor(header, options.password);
    const meta = JSON.parse(decoder.decode(await crypt('decrypt', 0, await take(headerLength, n + tag))));
    const { bytes, packed } = validate(meta);
    const first = headerLength + n + tag;
    requireThat(
      first + packed === file.size,
      'Backup length mismatch. The file is incomplete or has trailing data.'
    );
    // A first pass authenticates the entire input before opening a target.
    // A second pass writes only authenticated plaintext, and reads back each
    // closed file from disk. Memory remains bounded by chunk size and index.
    async function transfer(target) {
      let position = first,
        seq = 1,
        done = 0;
      const phase = target ? 'Restoring' : 'Verifying';
      notify(options, phase, done, bytes);
      for (const [path, size] of meta.files) {
        stop(options.signal);
        const writer = await target?.open(path);
        const start = position,
          base = seq;
        try {
          for (let offset = 0; offset < size; offset += chunk) {
            const length = Math.min(chunk, size - offset) + tag;
            const data = await crypt('decrypt', seq++, await take(position, length));
            if (writer) await writer.write(data);
            done += data.length;
            position += length;
            notify(options, phase, done, bytes);
          }
          if (writer) {
            const actual = await writer.close();
            requireThat(actual.size === size, 'Wrong restored size for ' + path);
            for (let offset = 0, k = 0; offset < size; offset += chunk, k++) {
              const length = Math.min(chunk, size - offset);
              const expected = await crypt(
                'decrypt',
                base + k,
                await take(start + offset + k * tag, length + tag)
              );
              requireThat(
                equal(expected, await actual.read(offset, length)),
                'Restored bytes differ for ' + path
              );
            }
          }
        } catch (e) {
          try {
            await writer?.abort();
          } catch {}
          throw e;
        }
      }
      stop(options.signal);
    }
    await transfer();
    return { summary: info(meta, bytes), transfer };
  }
  async function inspect(file, options) {
    return (await verified(file, options)).summary;
  }
  async function restoreTo(file, target, options) {
    const { summary, transfer } = await verified(file, options);
    stop(options.signal);
    await target.start(marker);
    try {
      for (const dir of summary.dirs) {
        stop(options.signal);
        await target.mkdir(dir);
      }
      await transfer(target);
      await target.finish(marker, options.signal);
      return summary;
    } catch (e) {
      throw Error(
        'Restore incomplete. Do not use this folder. Choose another empty folder and retry. ' + e.message,
        { cause: e }
      );
    }
  }
  function browserTarget(root) {
    const table = new Map([['', root]]);
    const restored = new Map();
    const markerText =
      'This SillyTavern restore is incomplete. Do not use this folder. ' + crypto.randomUUID();
    async function fresh(p) {
      const folder = table.get(parent(p)),
        name = p.split('/').at(-1);
      try {
        await folder.getFileHandle(name);
        throw Error('File already exists: ' + p);
      } catch (e) {
        if (e.name !== 'NotFoundError') throw e;
      }
      const handle = await folder.getFileHandle(name, { create: true });
      const stream = await handle.createWritable({ mode: 'exclusive' });
      if ((await handle.getFile()).size !== 0) {
        await stream.abort();
        throw Error('File already exists: ' + p);
      }
      return {
        write: (b) => stream.write(b),
        abort: () => stream.abort(),
        async close() {
          await stream.close();
          const file = await handle.getFile();
          restored.set(p, { handle, size: file.size, modified: file.lastModified });
          return {
            size: file.size,
            async read(offset, n) {
              return new Uint8Array(await file.slice(offset, offset + n).arrayBuffer());
            },
          };
        },
      };
    }
    let markerHandle;
    return {
      async start(mark) {
        requireThat(
          (await root.values().next()).done,
          'Choose an empty destination. Existing files will not be replaced.'
        );
        const out = await fresh(mark);
        await out.write(utf8.encode(markerText));
        await out.close();
        markerHandle = await root.getFileHandle(mark);
      },
      async mkdir(p) {
        const folder = table.get(parent(p)),
          name = p.split('/').at(-1);
        try {
          await folder.getDirectoryHandle(name);
          throw Error('Folder already exists: ' + p);
        } catch (e) {
          if (e.name !== 'NotFoundError') throw e;
        }
        table.set(p, await folder.getDirectoryHandle(name, { create: true }));
      },
      open: fresh,
      async finish(mark, signal) {
        let count = 0;
        for (const [dir, folder] of table) {
          stop(signal);
          for await (const entry of folder.values()) {
            stop(signal);
            const p = dir ? dir + '/' + entry.name : entry.name;
            count++;
            const known = restored.get(p);
            if (entry.kind === 'directory')
              requireThat(
                table.has(p) && (await table.get(p).isSameEntry(entry)),
                'Destination folder changed.'
              );
            else {
              requireThat(known && (await known.handle.isSameEntry(entry)), 'Destination file changed.');
              const now = await entry.getFile();
              requireThat(
                now.size === known.size && now.lastModified === known.modified,
                'Restored file changed before completion: ' + p
              );
            }
          }
        }
        requireThat(count === table.size - 1 + restored.size, 'Destination inventory changed.');
        requireThat(
          (await markerHandle.isSameEntry(await root.getFileHandle(mark))) &&
            (await (await markerHandle.getFile()).text()) === markerText,
          'Restore marker changed.'
        );
        stop(signal);
        await root.removeEntry(mark);
      },
    };
  }
  const restore = (file, root, options) => restoreTo(file, browserTarget(root), options);
  globalThis.TavernVault = Object.freeze({
    limits,
    safe,
    directory,
    fromFiles,
    backup,
    inspect,
    restore,
    restoreTo,
  });
})();
