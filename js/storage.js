// One transaction publishes a revision, its summary and its media together.
// A missing revision starts at 1. Matching revisions increment by 1. A stale
// writer gets a new draft at 1. Any failure leaves the previous revision intact.
(() => {
  'use strict';

  const stores = ['summaries', 'cards', 'media'];
  let connection;

  function database() {
    if (connection) return connection;
    const opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('quill-character-studio-drafts', 1);
      request.onblocked = () => reject(new Error('Close other Quill tabs and retry local storage.'));
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('summaries').createIndex('modified', 'modified');
        db.createObjectStore('cards');
        db.createObjectStore('media');
      };
      request.onsuccess = () => {
        const db = request.result;
        if (connection !== opening) return db.close();
        db.onversionchange = db.onclose = () => {
          if (connection === opening) connection = null;
          db.close();
        };
        resolve(db);
      };
    });
    connection = opening;
    opening.catch(() => {
      if (connection === opening) connection = null;
    });
    return opening;
  }

  async function init() {
    await database();
  }

  // All reads are queued synchronously. The final request's success handler
  // runs while the transaction is still active. Only completion means saved.
  async function transact(scope, mode, prepare) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const options = mode === 'readwrite' ? { durability: 'strict' } : undefined;
      const tx = db.transaction(scope, mode, options);
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => {
        const error = failure || tx.error;
        if (error?.name === 'QuotaExceededError') {
          reject(new DOMException('Browser storage is full. Export your unsaved changes.', error.name));
        } else {
          reject(error || new Error('Draft transaction cancelled.'));
        }
      };
      function attempt(step) {
        try {
          step();
        } catch (error) {
          failure = error;
          tx.abort();
        }
      }
      attempt(() => {
        const [last, finish] = prepare(...scope.map(name => tx.objectStore(name)));
        last.onsuccess = () => attempt(() => { result = finish(); });
      });
    });
  }

  function list() {
    return transact(['summaries'], 'readonly', summaries => {
      const all = summaries.getAll();
      return [all, () => all.result.sort((a, b) => b.modified - a.modified)];
    });
  }

  function read(id) {
    return transact(stores, 'readonly', (summaries, cards, media) => {
      const summary = summaries.get(id);
      const draft = cards.get(id);
      const binary = media.get(id);
      return [binary, () => {
        if (!summary.result && !draft.result && !binary.result) return null;
        if (!summary.result || !draft.result || !binary.result ||
            summary.result.rev !== draft.result.rev || draft.result.key !== binary.result.key) {
          throw new Error('Incomplete local draft. Its stored data was left intact.');
        }
        const { portrait, files } = binary.result;
        const doc = { ...summary.result, ...draft.result.view, card: draft.result.card, portrait, files };
        if (doc.tavern && doc.origin) {
          const delta = doc.origin;
          const originals = new Map(files);
          for (const path of delta.added) originals.delete(path);
          for (const [path, bytes] of delta.files) originals.set(path, bytes);
          doc.origin = {
            tavern: doc.tavern, card: delta.card ?? structuredClone(doc.card),
            portrait: Object.hasOwn(delta, 'portrait') ? delta.portrait : portrait, files: originals,
          };
        }
        return doc;
      }];
    });
  }

  // Snapshot mutable arrays before yielding. A view may point into a much
  // larger imported archive, so retain only its visible bytes in IndexedDB.
  function snapshot(portrait, files) {
    const MiB = 1024 ** 2;
    if (!(files instanceof Map) || files.size > 1024) throw new Error('Invalid draft attachments.');
    let total = 0;
    function copy(bytes) {
      if (!(bytes instanceof Uint8Array) || bytes.length > 64 * MiB || (total += bytes.length) > 192 * MiB) {
        throw new Error('Draft media exceeds the file or combined size limit.');
      }
      return new Uint8Array(bytes);
    }
    const saved = new Map();
    for (const [path, bytes] of files) {
      if (typeof path !== 'string' || path.length > 1024) throw new Error('Invalid attachment name.');
      saved.set(path, copy(bytes));
    }
    return { portrait: portrait == null ? null : copy(portrait), files: saved };
  }

  async function mediaKey({ portrait, files }) {
    async function digest(bytes) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return btoa(String.fromCharCode(...hash));
    }
    const parts = [portrait ? await digest(portrait) : null];
    for (const [path, bytes] of files) parts.push([path, await digest(bytes)]);
    return JSON.stringify(parts);
  }

  // A browser autosave is not a SillyTavern save. Rebuild the merge base
  // from this revision plus only the originals that the user edited or removed.
  function originDelta(base, card, portrait, files) {
    const same = (a, b) => a === b || (a && b && a.length === b.length && a.every((v, i) => v === b[i]));
    const prior = new Map([...base.files].filter(([p, bytes]) => !same(bytes, files.get(p))));
    const changed = !same(base.portrait, portrait);
    const saved = snapshot(changed ? base.portrait : null, prior);
    return {
      added: [...files.keys()].filter(p => !base.files.has(p)), files: saved.files,
      ...(changed ? { portrait: saved.portrait } : {}),
      ...(JSON.stringify(card) === JSON.stringify(base.card) ? {} : { card: structuredClone(base.card) }),
    };
  }

  async function save({ id, rev = 0, card, portrait = null, files = new Map(), checkpoint, guide, intro, migration, tavern, origin }) {
    if (checkpoint !== undefined && (typeof checkpoint !== 'string' || !checkpoint.trim() ||
        checkpoint.length > 80 || rev !== 0)) throw new Error('Give this checkpoint a short label.');
    if (id == null && rev === 0) id = crypto.randomUUID();
    if (typeof id !== 'string' || !id || id.length > 128 ||
        !Number.isSafeInteger(rev) || rev < 0 || rev >= Number.MAX_SAFE_INTEGER) {
      throw new Error('Invalid draft ID or revision.');
    }
    if (typeof card?.data?.name !== 'string') throw new Error('Invalid draft card.');
    const copy = structuredClone(card);
    // Editor-only state belongs to this exact revision, outside exported character data.
    const view = {};
    if (Number.isInteger(guide) && guide >= 0 && guide < 4) view.guide = guide;
    if (intro === 'demo' || intro === 'blank') view.intro = intro;
    if (migration) view.migration = structuredClone(migration);
    if (tavern && !checkpoint) view.tavern = structuredClone(tavern);
    if (view.tavern && origin) {
      if (!origin.tavern || origin.tavern.path !== tavern.path || origin.tavern.signature !== tavern.signature)
        throw Error('Cannot save a draft with another character’s comparison data.');
      view.origin = originDelta(origin, card, portrait, files);
    }
    const binary = snapshot(portrait, files);
    const key = await mediaKey(binary);

    return transact(stores, 'readwrite', (summaries, cards, media) => {
      const latest = summaries.index('modified').openKeyCursor(null, 'prev');
      const previous = cards.get(id);
      return [previous, () => {
        const prior = previous.result;
        const conflict = !!prior?.checkpoint || (prior?.rev ?? 0) !== rev;
        const target = conflict ? crypto.randomUUID() : id;
        const next = conflict ? 1 : rev + 1;
        const modified = Math.max(Date.now(), (latest.result?.key ?? 0) + 1);
        const summary = {
          id: target, rev: next, modified, name: copy.data.name,
          fav: copy.data.extensions?.fav === true,
        };
        if (next === 1) {
          // A checkpoint is an immutable revision with its own complete media.
          // Keep this metadata out of the character card and all exports.
          const backup = checkpoint ? { checkpoint } : {};
          Object.assign(summary,backup);
          // add() also protects against a UUID collision.
          summaries.add(summary, target);
          cards.add({ rev: next, key, card: copy, view, ...backup }, target);
          media.add({ ...binary, key }, target);
        } else {
          summaries.put(summary, target);
          cards.put({ rev: next, key, card: copy, view }, target);
          if (prior.key !== key) media.put({ ...binary, key }, target);
        }
        return { id: target, rev: next, conflict };
      }];
    });
  }

  // Delete only the revision the user reviewed. The same transaction checks
  // the revision and removes the three records, so a concurrent edit wins
  // either by making this request stale or by saving into a fresh fork.
  async function remove(id, rev) {
    if (typeof id !== 'string' || !id || id.length > 128 || !Number.isSafeInteger(rev) || rev < 1) {
      throw new Error('Invalid draft ID or revision.');
    }
    return transact(stores, 'readwrite', (summaries, cards, media) => {
      const summary = summaries.get(id);
      const draft = cards.get(id);
      const binary = media.getKey(id);
      return [binary, () => {
        if (!summary.result || !draft.result || binary.result !== id) {
          throw new Error('Draft missing or incomplete. Refresh your drafts and try again.');
        }
        if (summary.result.id !== id || summary.result.rev !== rev || draft.result.rev !== rev) {
          throw new Error('Draft changed since you opened it. Refresh your drafts before deleting.');
        }
        summaries.delete(id);
        cards.delete(id);
        media.delete(id);
        return true;
      }];
    });
  }

  globalThis.Drafts = Object.freeze({ init, list, read, save, remove });
})();
