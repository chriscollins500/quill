// Read-only. The active document owns the baseline, never a profile handle on disk.
(() => {
  'use strict';
  const monitored = new WeakMap();
  function track(link, source, reads, folders) {
    if (!source.root || typeof source.modified !== 'function') return;
    const files = new Set([...reads.keys()].map((p) => p.toLowerCase()));
    const branch = [...folders].map((p) => p.toLowerCase() + '/');
    if (!link.cardOnly) {
      files.add('settings.json');
      branch.push('chats/' + link.path.slice(11, -4).toLowerCase() + '/');
    }
    const dirs = new Set(['characters']);
    for (const p of [...files, ...branch]) {
      for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/', i + 1)) dirs.add(p.slice(0, i));
    }
    const include = (p, kind) => {
      const path = p.toLowerCase();
      if (kind === 'directory') return dirs.has(path) || branch.some((prefix) => path.startsWith(prefix));
      return files.has(path) || (branch.some((prefix) => path.startsWith(prefix)) && TavernIndex.allowed(p));
    };
    monitored.set(link, { include, stamp: stamp(source, include) });
  }
  function stamp(source, include) {
    return JSON.stringify(
      source.paths.filter((p) => include(p, 'file')).map((p) => [p, source.size(p), source.modified(p)])
    );
  }
  async function read(source, link) {
    if (!source.paths.includes(link.path))
      throw Error('The original character is missing or renamed. Your draft is safe.');
    return TavernSave.open({ ...source, strictPreview: true }, link.path, link.cardOnly);
  }
  // Additional names and backgrounds can be introduced by a new PNG,
  // settings record or chat. Discover them without traversing groups,
  // backups, secrets, caches, extensions or other characters' histories.
  function incoming(root, link) {
    const card = link.path.toLowerCase();
    const chat = 'chats/' + card.slice(11, -4);
    return TavernVault.directory(root, (p, kind) => {
      const key = p.toLowerCase();
      if (key === 'characters' || key === card) return true;
      if (link.cardOnly) return false;
      if (key === 'settings.json') return kind === 'file';
      if (kind === 'directory')
        return (
          key === 'user' ||
          key === 'chats' ||
          key === chat ||
          /^(characters|backgrounds|user\/images)(\/|$)/.test(key)
        );
      return (
        (key.startsWith(chat + '/') ||
          /^characters\/[^/]+\//.test(key) ||
          /^(backgrounds|user\/images)\//.test(key)) &&
        TavernIndex.allowed(p)
      );
    });
  }
  const catalog = (p, kind) =>
    /^(characters|chats)(\/|$)/i.test(p) && (kind === 'directory' || TavernIndex.allowed(p));
  // Events shorten the wait where available. Reprobe metadata even without
  // events. A periodic full read catches equal timestamps and restored files.
  function observe(root, { link, source, active, ready, receive, error }) {
    let seen = link ? monitored.get(link) : { include: catalog, stamp: stamp(source, catalog) };
    let timer,
      observer,
      running = false,
      stopped = false,
      queued = false,
      force = false;
    let due = seen ? Date.now() + 60000 : 0;
    function stop() {
      stopped = true;
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
    }
    function schedule(ms) {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(tick, ms);
    }
    function wake() {
      if (running) queued = true;
      else schedule(180);
    }
    async function tick() {
      if (stopped || !active()) return stop();
      if (running) return;
      running = true;
      try {
        if (!ready()) return;
        if (seen && !force && Date.now() < due) {
          const current = await TavernVault.directory(root, seen.include);
          if (stamp(current, seen.include) === seen.stamp) return;
        }
        force = false;
        const fresh = link ? await incoming(root, link) : await TavernVault.directory(root);
        if (stopped || !active() || !ready()) {
          force = true;
          return;
        }
        const acknowledged = await receive(fresh, () => !stopped && active() && ready());
        if (!acknowledged || stopped) {
          force = true;
          return;
        }
        seen = link ? monitored.get(acknowledged) : { include: catalog, stamp: stamp(fresh, catalog) };
        due = Date.now() + 60000;
      } catch (e) {
        // Retry partial writes, temporary file locks and missing cards. Do
        // not advance the stamp on error, even if the timestamps revert.
        force = true;
        if (!stopped && active() && ready()) error(e);
      } finally {
        running = false;
        schedule(queued ? 220 : document.hidden ? 6000 : 1600);
        queued = false;
      }
    }
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    if (globalThis.FileSystemObserver) {
      try {
        observer = new FileSystemObserver((records) => {
          if (
            !records.some((r) => {
              const path = r.relativePathComponents?.join('/');
              return (
                !path ||
                !seen ||
                seen.include(path, r.changedHandle?.kind) ||
                (r.relativePathMovedFrom && seen.include(r.relativePathMovedFrom.join('/'), 'file'))
              );
            })
          )
            return;
          force = true;
          wake();
        });
        observer
          .observe(root, { recursive: true })
          .then(() => {
            if (stopped) observer.disconnect();
          })
          .catch(() => {});
      } catch {
        /* Metadata polling also works for local folders. */
      }
    }
    schedule(250);
    return {
      stop,
      refresh() {
        force = true;
        wake();
      },
    };
  }
  globalThis.TavernWatch = Object.freeze({ read, track, observe, incoming });
})();
