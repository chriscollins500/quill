// The only authority to write is supplied at commit time by the local picker.
// The link holds identity and hashes. Drafts keeps comparison data separately.
(() => {
  'use strict';
  const plans = new WeakMap();
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const equal = (a, b) => a === b || !!(a && b && a.length === b.length && a.every((v, i) => b[i] === v));
  const changed =
    'The original changed since import. Close this review and wait for the update, or reconnect your profile before saving.';
  const hash = async (b) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (v) =>
      v.toString(16).padStart(2, '0')
    ).join('');
  // Replay random projection IDs to preserve identity through reordering,
  // duplication, browser reloads and edits to the first chat.
  async function project(source, path, cardOnly, link) {
    check(
      /^characters\/[^/]+\.png$/i.test(path) && source.paths.includes(path) && TavernIndex.allowed(path),
      'Choose the profile containing the original character PNG.'
    );
    const ids = [],
      reads = new Map();
    function nextId() {
      const id = link ? link.ids[ids.length] : crypto.randomUUID();
      check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), changed);
      ids.push(id);
      return id;
    }
    const tracked = {
      ...source,
      async read(p) {
        const data = await source.read(p);
        if (p !== 'settings.json') {
          const digest = await hash(data);
          check(!reads.has(p) || reads.get(p) === digest, changed);
          reads.set(p, digest);
        }
        return data;
      },
    };
    const doc = cardOnly
      ? await CardIO.open(await tracked.read(path), path)
      : await TavernDraft.open(tracked, path, nextId);
    const signature = await hash(new TextEncoder().encode(JSON.stringify([...reads])));
    const scripts = doc.card.data.extensions.regex_scripts || [];
    if (link) {
      check(signature === link.signature && ids.length === link.ids.length, changed);
      scripts.forEach((rule, i) => {
        if (link.scripts?.[i]) rule.id = link.scripts[i];
      });
    }
    doc.tavern = { path, cardOnly, signature, ids, scripts: scripts.map((s) => s.id) };
    return { doc, reads };
  }
  async function open(source, path, cardOnly = false, replay) {
    const folders = new Set();
    const { doc, reads } = await project(
      { ...source, watchFolder: (p) => folders.add(p) },
      path,
      cardOnly,
      replay
    );
    await source.verify?.([...reads.keys()]);
    globalThis.TavernWatch?.track(doc.tavern, source, reads, folders);
    return doc;
  }
  // A create operation has no original in the profile. Stage its entire
  // native file tree and verify the encrypted copy before publication.
  async function create(profile, edited, options = {}) {
    check(
      Array.isArray(profile.paths) &&
        (profile.dirs?.includes('characters') || profile.paths.some((p) => p.startsWith('characters/'))),
      'Choose a SillyTavern profile containing a characters folder.'
    );
    const { path, changes: proposed, warnings = [] } = await TavernCreate.plan(profile, edited, options);
    check(/^characters\/[^/]+\.png$/.test(path) && proposed.has(path), 'Missing native PNG.');
    const stem = path.slice(11, -4);
    const directories = ['characters/' + stem, 'chats/' + stem, 'user/images/' + stem];
    const world = edited.card.data.extensions?.world;
    // A card can supply only its own missing, linked book. The new PNG must
    // also reference it for the backup inventory check below to pass.
    const book =
      typeof world === 'string' &&
      world &&
      edited.card.data.character_book?.name === world &&
      !/[\\/]/.test(world)
        ? 'worlds/' + world + '.json'
        : null;
    const worldPaths = book && proposed.has(book) ? [book] : [];
    const key = (p) => p.normalize('NFC').toUpperCase();
    const reserved = [path, 'thumbnails/avatar/' + stem + '.png', ...directories, ...worldPaths].map(key);
    const inUse = [...profile.paths, ...(profile.dirs ?? [])].some((p) => {
      const name = key(p);
      return reserved.some((root) => name === root || name.startsWith(root + '/'));
    });
    check(!inUse, 'This character or gallery already exists. Choose a new filename.');
    const changes = new Map(),
      names = new Set();
    let total = 0;
    for (const [p, b] of proposed) {
      TavernVault.safe(p);
      check(
        TavernIndex.allowed(p) &&
          (p === path ||
            p === book ||
            directories.some((dir) => p.startsWith(dir + '/') && !p.slice(dir.length + 1).includes('/'))),
        'Unexpected file outside the new character: ' + p
      );
      check(!names.has(key(p)), 'Two new files share a destination: ' + p);
      names.add(key(p));
      check(
        b instanceof Uint8Array &&
          b.length > 0 &&
          b.length <= 64 * 1024 ** 2 &&
          (total += b.length) <= 256 * 1024 ** 2,
        'New characters support 64 MiB per file and 256 MiB of native data.'
      );
      if (p.startsWith('chats/'))
        check(p.endsWith('.jsonl') && p.split('/').length === 3, 'Invalid chat path.');
      else if (p === book) {
        const parsed = Cards.parse(new TextDecoder('utf-8', { fatal: true }).decode(b));
        check(parsed.entries && typeof parsed.entries === 'object', 'Invalid linked World Info file.');
      } else check(CardIO.extension(b), 'A new image has an unsupported file type.');
      changes.set(p, new Uint8Array(b));
    }
    const stage = {
      paths: [...changes.keys()].sort(),
      size: (p) => changes.get(p).length,
      read: async (p) => changes.get(p),
    };
    const selection = await TavernIndex.collect(stage, [path]);
    check(
      selection.paths.length === changes.size && selection.paths.every((p) => changes.has(p)),
      'The backup could not cover every new file. No files were written.'
    );
    // Ensure what is going to disk can actually be opened again.
    await project(stage, path, false);
    const rank = (p) => (p === path ? 2 : p.startsWith('chats/') ? 1 : 0);
    const paths = Object.freeze([...changes.keys()].sort((a, b) => rank(a) - rank(b)));
    const review = Object.freeze({ creating: true, path, paths, added: paths, selection, warnings });
    plans.set(review, {
      source: stage,
      changes,
      before: new Map(paths.map((p) => [p, null])),
      reads: new Map(),
      covered: [...selection.paths],
      vacant: [...directories, 'thumbnails/avatar/' + stem + '.png'],
    });
    return review;
  }
  async function plan(source, edited, { live = false } = {}) {
    const link = edited.tavern;
    check(
      link && typeof link.cardOnly === 'boolean' && Array.isArray(link.ids),
      'Open a character from the SillyTavern library first.'
    );
    const { path, cardOnly } = link;
    if (live) {
      const original = source;
      let settings;
      // Keep a single view of link settings throughout planning and backup.
      // SillyTavern can save new UI preferences while the review is open.
      source = {
        ...original,
        read: (p) => (p === 'settings.json' ? (settings ??= original.read(p)) : original.read(p)),
      };
    }
    const { doc: base, reads } = await project(source, path, cardOnly, link);
    const png = await source.read(path);
    check((await hash(png)) === reads.get(path), changed);
    const output = await TavernCard.merge(png, base, edited);
    const changes = await TavernScenes.plan(source, path, base, edited, { live });
    check(!changes.has(path), 'Duplicate card change.');
    if (!equal(png, output)) changes.set(path, output);
    const before = new Map(),
      existing = new Set(source.paths),
      names = new Set([...source.paths, ...(source.dirs ?? [])].map((p) => p.normalize('NFC').toUpperCase()));
    const stem = path.slice('characters/'.length, -4);
    const allowedNames = new Set([stem, edited.card.data.name]);
    let total = 0;
    for (const [p, data] of changes) {
      TavernVault.safe(p);
      const parts = p.split('/');
      const chat =
        parts.length === 3 && parts[0] === 'chats' && parts[1] === stem && /\.jsonl$/i.test(parts[2]);
      const art =
        (parts[0] === 'characters' && parts.length >= 3 && allowedNames.has(parts[1])) ||
        (parts.length === 4 && parts[0] === 'user' && parts[1] === 'images' && parts[2] === stem);
      check(
        TavernIndex.allowed(p) && (p === path || chat || art),
        'Cannot save outside this character’s files: ' + p
      );
      check(
        data instanceof Uint8Array && data.length && data.length <= 64 * 1024 ** 2,
        'Invalid or oversized output: ' + p
      );
      if (art)
        check(
          !existing.has(p) && ['jpg', 'png', 'webp', 'gif'].includes(CardIO.extension(data)),
          'Cannot replace an existing image: ' + p
        );
      const prev = existing.has(p) ? await source.read(p) : null;
      const key = p.normalize('NFC').toUpperCase();
      if (prev) check(reads.has(p) && (await hash(prev)) === reads.get(p), changed);
      else check(!names.has(key), 'File name is already in use: ' + p);
      names.add(key);
      check(
        (total += data.length + (prev?.length || 0)) <= 384 * 1024 ** 2,
        'The changes exceed the 384 MiB save limit.'
      );
      before.set(p, prev);
    }
    // New images first, then the chats that point to them, and the PNG last.
    const rank = (p) => (p === path ? 3 : p.startsWith('chats/') ? (before.get(p) ? 2 : 1) : 0);
    const paths = [...changes.keys()].sort((a, b) => rank(a) - rank(b));
    const selection = paths.length
      ? await TavernIndex.collect(source, [path])
      : { paths: [], bytes: 0, warnings: [], missing: [] };
    const included = new Set(selection.paths);
    for (const [p, prev] of before) check(!prev || included.has(p), 'Backup would not cover ' + p);
    const coverChanged = live && !equal(base.portrait, edited.portrait);
    const cachePath = 'thumbnails/avatar/' + path.slice(11);
    const cached =
      coverChanged && existing.has(cachePath) && source.size(cachePath) <= 16 * 1024 ** 2
        ? await source.read(cachePath)
        : null;
    const cache = cached && CardIO.extension(cached) ? { path: cachePath, previous: cached } : null;
    const covered = [...selection.paths];
    if (live) {
      const captured = source;
      source = { ...captured, verify: () => captured.verify?.(covered) };
    }
    const review = Object.freeze({
      path,
      live,
      coverChanged,
      cache: cache?.path,
      paths: Object.freeze(paths),
      added: paths.filter((p) => !before.get(p)),
      selection,
    });
    plans.set(review, { source, changes, before, reads, covered, cache });
    return review;
  }

  async function commit(review, io) {
    const work = plans.get(review);
    check(work && review.paths.length, 'Review the changes again before saving.');
    plans.delete(review);
    const { source, changes, before, reads, covered, cache, vacant } = work;
    const allowed = new Set(covered);
    const report = (phase) => io.progress?.({ phase });
    const same = async (p, expected) =>
      check(equal(await io.read(p), expected), 'File changed during save: ' + p);
    const recheck = async () => {
      if (vacant) await io.verifyVacant?.(vacant);
      for (const [p, digest] of reads) {
        const now = await io.read(p);
        check(now && (await hash(now)) === digest, changed);
      }
      for (const [p, b] of before) if (!b) await same(p, null);
    };
    await recheck();
    await source.verify?.();
    report(review.creating ? 'Backing up the new character' : 'Backing up the original');
    const opts = { password: io.password, progress: io.progress, signal: io.signal };
    const sink = await io.sink?.();
    const payload = await TavernVault.backup(source, { ...opts, paths: [review.path], sink });
    const saved = await io.backup(payload);
    check(saved && typeof saved.slice === 'function', 'Backup was not saved. The profile is unchanged.');
    if (!sink)
      check(
        (await hash(await saved.arrayBuffer())) === (await hash(await payload.arrayBuffer())),
        'The saved backup differs from the original.'
      );
    report('Checking the saved backup');
    // Check the persisted content, not just the in-memory encryption result.
    const checked = await TavernVault.restoreTo(
      saved,
      {
        async start() {},
        async mkdir() {},
        async finish() {},
        async open(p) {
          check(allowed.has(p) && TavernIndex.allowed(p), 'Unexpected backup file.');
          let offset = 0;
          const read = async (i, n) =>
            source.slice ? source.slice(p, i, n) : (await source.read(p)).subarray(i, i + n);
          return {
            async write(b) {
              check(equal(b, await read(offset, b.length)), 'Backup content differs: ' + p);
              offset += b.length;
            },
            async close() {
              check(offset === source.size(p), 'Incomplete backup: ' + p);
              return { size: offset, read };
            },
          };
        },
      },
      opts
    );
    check(
      checked.mode === 'characters' &&
        checked.paths.length === covered.length &&
        checked.paths.every((p, i) => covered[i] === p),
      'Backup contents changed. Reopen the profile.'
    );
    await source.verify?.();
    await recheck();
    io.signal?.throwIfAborted();
    report('Backup verified. Saving changes');
    const started = [];
    try {
      for (const p of review.paths) {
        const next = changes.get(p),
          prev = before.get(p);
        await same(p, prev);
        started.push(p);
        await io.write(p, next, prev);
        await same(p, next);
      }
      for (const p of review.paths) await same(p, changes.get(p));
      if (cache) {
        try {
          check(io.invalidate, 'No thumbnail access.');
          await io.invalidate(cache.path, cache.previous);
        } catch {
          checked.warnings.push(
            'The saved portrait is current, but SillyTavern may still show its old thumbnail.'
          );
          checked.staleThumbnail = true;
        }
      }
      // Notification is post-commit. A missing or busy companion must never
      // trigger a rollback of files already visible to the running host.
      if (io.notify) {
        try {
          const signal = await TavernLive.event(review, changes, before);
          checked.liveUpdate = (await io.notify(signal)) ? 'queued' : 'failed';
        } catch {
          checked.liveUpdate = 'failed';
        }
      }
      return checked;
    } catch (e) {
      const outstanding = [];
      for (const p of started.reverse()) {
        try {
          const current = await io.read(p),
            prev = before.get(p);
          if (equal(current, prev)) continue;
          check(equal(current, changes.get(p)), changed);
          if (prev) await io.write(p, prev, current);
          else await io.remove(p, current);
          await same(p, prev);
        } catch {
          outstanding.push(p);
        }
      }
      const reason = outstanding.length
        ? 'Recovery needed. Check these paths before using SillyTavern: ' + outstanding.join(', ')
        : 'The attempted writes were rolled back.';
      throw Error('Save stopped. ' + reason + ' Your verified backup is available. ' + e.message, {
        cause: e,
      });
    }
  }
  globalThis.TavernSave = Object.freeze({ open, create, plan, commit });
})();
