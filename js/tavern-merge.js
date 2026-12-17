// Rebase a linked draft onto a fresh projection. No file access or save authority.
// Binaries are immutable. Never carry the old link or its generated IDs forward.
(() => {
  'use strict';
  const has = Object.hasOwn;
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const part = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1');
  const except = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
      return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => has(b, k) && same(a[k], b[k]));
  }
  function filesEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || a.size !== b.size) return false;
    for (const [path, bytes] of a) if (!b.has(path) || !Byaf.equal(bytes, b.get(path))) return false;
    return true;
  }
  function equal(a, b) {
    return (
      a === b ||
      !!(a && b && same(a.card, b.card) && Byaf.equal(a.portrait, b.portrait) && filesEqual(a.files, b.files))
    );
  }
  function display(value) {
    if (value === undefined) return 'Removed';
    if (value === '') return 'Empty';
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  function preview(str, difference = 0) {
    // Keep both sides of a long prompt at the same first differing text.
    let start = difference < 145 ? 0 : difference - 56;
    if (/[\uDC00-\uDFFF]/.test(str[start])) start--;
    let end = start + 159;
    if (/[\uD800-\uDBFF]/.test(str[end - 1])) end--;
    const plain = str
      .slice(start, end)
      .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .replaceAll('<', '‹')
      .replaceAll('>', '›');
    return (start ? '…' : '') + plain + (str.length > end ? '…' : '');
  }
  function resolver(choices) {
    const conflicts = [];
    function choose(key, label, local, remote, canKeep = true) {
      const choice = has(choices, key) && choices[key];
      if (choice === 'remote') return false;
      if (canKeep && choice === 'local') return true;
      const a = display(local),
        b = display(remote);
      let difference = 0;
      while (difference < a.length && a[difference] === b[difference]) difference++;
      const conflict = {
        key,
        label: preview(label),
        local: preview(a, difference),
        remote: preview(b, difference),
        canKeep,
      };
      // A preview centers on the first difference. Preserve later changes
      // and line breaks without duplicating strings for short choices.
      if (canKeep && typeof local === 'string' && typeof remote === 'string' &&
          (conflict.local !== a || conflict.remote !== b))
        conflict.full = { local, remote };
      conflicts.push(conflict);
      return canKeep;
    }
    // Lists are atomic. Concurrent reorderings or delete/edit pairs cannot
    // safely be combined by index, even when the resulting lengths agree.
    function merge(base, local, remote, key = '', label = '') {
      if (same(base, local) || same(local, remote)) return remote;
      if (same(base, remote)) return local;
      if (object(local) && object(remote) && (base === undefined || object(base))) {
        const entries = [];
        for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
          const child = (v) => (v && has(v, k) ? v[k] : undefined);
          // Keep opaque root properties separate from projection controls
          // such as /portrait. They can contain any user-defined key.
          const parent = key || (k === 'data' ? '' : '/card');
          const next = merge(
            child(base),
            child(local),
            child(remote),
            parent + '/' + part(k),
            [label, k.replaceAll('_', ' ')].filter(Boolean).join(' / ')
          );
          if (next !== undefined) entries.push([k, next]);
        }
        return Object.fromEntries(entries);
      }
      return choose(key, label, local, remote) ? local : remote;
    }
    return { conflicts, choose, merge };
  }
  function withoutAssets(card) {
    const { assets, ...data } = card.data;
    return { ...card, data };
  }
  const ordinary = (doc) => new Map([...doc.files].filter(([p]) => !Byaf.nativePath(p)));
  const native = (doc) => new Map([...doc.files].filter(([p]) => Byaf.nativePath(p)));
  function retained(doc) {
    const all = doc.card.data.assets;
    if (!Byaf.is(doc)) return all;
    const rest = all?.filter((a) => !Byaf.nativePath(CardIO.pathOf(a))) ?? [];
    const generated = all?.filter((a) => Byaf.nativePath(CardIO.pathOf(a))) ?? [];
    const expected = Byaf.projectedAssets(doc);
    if (!same(expected, generated)) {
      if (
        expected[0]?.type !== 'icon' ||
        !same(expected.slice(1), generated) ||
        !same(rest[0], { ...expected[0], uri: 'ccdefault:', ext: 'png' })
      )
        throw Error('Edited gallery references');
      rest.shift();
    }
    return rest;
  }
  const settings = [
    'narrative',
    'formattingInstructions',
    'exampleMessages',
    'canDeleteExampleMessages',
    'model',
    'temperature',
    'topK',
    'topP',
    'minP',
    'minPEnabled',
    'repeatPenalty',
    'repeatLastN',
    'promptTemplate',
    'grammar',
  ];
  function speaker(messages, id) {
    return messages.map((m) => ({ ...m, characterID: id }));
  }
  // A swipe is a selection of an existing reply. It can follow newly
  // appended turns but never a replacement, deletion or shifted row.
  function swipe(before, edit, current, key, resolve) {
    if (same(before.messages, edit.messages)) return;
    const identity = (list) =>
      JSON.stringify(
        list.map((m) =>
          m.type !== 'ai'
            ? m
            : {
                ...m,
                outputs: m.outputs.map((o) => except(o, ['activeTimestamp'])),
              }
        )
      );
    const original = identity(before.messages);
    if (
      original !== identity(edit.messages) ||
      original !== identity(current.messages.slice(0, before.messages.length))
    ) {
      resolve.choose(
        key + '/messages',
        current.title + ' › Conversation',
        'Edited replies',
        'Latest conversation',
        false
      );
      return;
    }
    const selected = (outputs) =>
      outputs.reduce(
        (best, o, i) =>
          Date.parse(o.activeTimestamp) > Date.parse(outputs[best].activeTimestamp) ? i : best,
        0
      );
    edit.messages.forEach((message, i) => {
      if (message.type !== 'ai' || same(message, before.messages[i])) return;
      const from = selected(before.messages[i].outputs);
      const to = selected(message.outputs);
      const now = selected(current.messages[i].outputs);
      if (to === from || to === now) return;
      if (
        now === from ||
        resolve.choose(
          key + '/messages/' + i,
          current.title + ' › Reply ' + (i + 1),
          message.outputs[to].text,
          current.messages[i].outputs[now].text
        )
      ) {
        message.outputs.forEach(
          (o, j) => (current.messages[i].outputs[j].activeTimestamp = o.activeTimestamp)
        );
      }
    });
  }
  function checkScene(before, edit, localId) {
    const editable = [...settings, 'messages', 'firstMessages', 'backgroundImage', 'title'];
    if (!same(except(before, editable), except(edit, editable)))
      throw Error('Unknown scenario field changed');
    for (const k of ['firstMessages', 'exampleMessages']) {
      edit[k].forEach((m, i) => {
        if (
          m.characterID !== localId ||
          !same(except(m, ['text', 'characterID']), except(before[k][i] ?? {}, ['text', 'characterID']))
        )
          throw Error('Unknown message field changed');
      });
    }
    if (settings.some((k) => has(before, k) && !has(edit, k))) throw Error('Removed scenario setting');
  }
  function sceneFields(before, edit, current, localId, id, key, resolve, background) {
    checkScene(before, edit, localId);
    const merge = (field, a, b, c) =>
      resolve.merge(
        a,
        b,
        c,
        key + '/' + field,
        current.title + ' › ' + field.replace(/[A-Z]/g, (ch) => ' ' + ch.toLowerCase())
      );
    for (const field of settings) {
      if (same(before[field], edit[field])) continue;
      const read = (s) => (field === 'exampleMessages' ? speaker(s[field], id) : s[field]);
      const value = merge(field, read(before), read(edit), read(current));
      if (value === undefined) delete current[field];
      else current[field] = value;
    }
    // Preserve dates and speaker IDs from the latest greeting. A greeting
    // moved into swipe history is no longer the same editable native row.
    const opening = (s) => s.firstMessages[0]?.text;
    if (opening(before) !== opening(edit)) {
      if (
        !edit.firstMessages.length ||
        (!current.firstMessages.length &&
          (before.firstMessages.length || !same(before.messages[0], current.messages[0])))
      ) {
        resolve.choose(
          key + '/firstMessages',
          current.title + ' › Opening',
          opening(edit),
          'Latest conversation',
          false
        );
      } else {
        const text = merge('firstMessages', opening(before), opening(edit), opening(current));
        current.firstMessages = [{ ...current.firstMessages[0], characterID: id, text }];
      }
    }
    swipe(before, edit, current, key, resolve);
    if (before.backgroundImage !== edit.backgroundImage)
      background(before, edit, current, key + '/backgroundImage');
  }
  // Duplicate carries a source ID to let the writer copy opaque native
  // fields. Transfer that ID only when the same named source still has
  // the exact opening and history that the user saw when branching.
  function additions(base, local, remote, edits, current, background, stem) {
    const previous = new Set(base.manifest.scenarios);
    const key = (title) => title.normalize('NFC').toUpperCase();
    const names = new Set([...current.keys(), ...base.scenarios.map((s) => s.title)].map(key));
    const bindings = new Map(remote.scenarios.map((s, i) => [s.title, remote.manifest.scenarios[i]]));
    for (const [path, scene] of edits) {
      if (previous.has(path)) continue;
      const title = scene.title;
      const match = path.match(/^scenarios\/([a-f0-9-]{36})(?:--from-([a-f0-9-]{36}))?\.json$/i);
      if (
        !match ||
        !title ||
        title.trim() !== title ||
        /[.]$|\.jsonl$/i.test(title) ||
        !TavernIndex.allowed('chats/' + stem + '/' + title + '.jsonl') ||
        names.has(key(title))
      )
        throw Error('Unsafe or occupied chat name');
      const id = remote.character.id;
      let destination = path;
      if (match[2]) {
        const origin = base.manifest.scenarios.indexOf('scenarios/' + match[2] + '.json');
        const before = base.scenarios[origin];
        const source = current.get(before?.title);
        const ref = bindings.get(before?.title)?.match(/^scenarios\/([a-f0-9-]{36})\.json$/i);
        if (
          !source ||
          !ref ||
          !same(before.messages, source.messages) ||
          !same(before.messages, scene.messages) ||
          !same(speaker(before.firstMessages, id), source.firstMessages) ||
          (before.firstMessages.length && !scene.firstMessages.length)
        )
          throw Error('The original conversation changed');
        checkScene(before, scene, local.character.id);
        destination = 'scenarios/' + match[1] + '--from-' + ref[1] + '.json';
      } else {
        // A fresh chat must not trigger the writer's legacy copy heuristic.
        if (
          scene.messages.length ||
          (scene.firstMessages.length &&
            remote.scenarios.some(
              (s) =>
                !s.messages.length &&
                title.startsWith(s.title.slice(0, 64) + ' copy') &&
                same(s.firstMessages, speaker(scene.firstMessages, id))
            ))
        )
          throw Error('Uncertain chat origin');
        checkScene({ schemaVersion: 1, firstMessages: [], exampleMessages: [] }, scene, local.character.id);
      }
      if (remote.files.has(destination) || remote.manifest.scenarios.includes(destination))
        throw Error('Duplicate chat binding');
      const next = {
        ...scene,
        firstMessages: speaker(scene.firstMessages, id),
        exampleMessages: speaker(scene.exampleMessages, id),
      };
      if (scene.backgroundImage) {
        delete next.backgroundImage;
        background({}, scene, next, '/scenarios/' + part(title) + '/backgroundImage');
        if (!next.backgroundImage) throw Error('Uncertain background ownership');
      }
      names.add(key(title));
      remote.scenarios.push(next);
      remote.manifest.scenarios.push(destination);
      current.set(title, next);
    }
  }
  function namedScenes(base, local, remote, resolve, background, stem) {
    // The manifest IDs only identify edits *within this draft*. A fresh
    // import allocates new IDs, and the preferred chat might now be first.
    const edits = new Map(local.manifest.scenarios.map((p, i) => [p, local.scenarios[i]]));
    const current = new Map(remote.scenarios.map((s) => [s.title, s]));
    if (
      current.size !== remote.scenarios.length ||
      edits.size < base.scenarios.length ||
      new Set(base.scenarios.map((s) => s.title)).size !== base.scenarios.length
    )
      throw Error('Different or ambiguous scenario list');
    if (edits.size > base.scenarios.length) additions(base, local, remote, edits, current, background, stem);
    for (const [i, before] of base.scenarios.entries()) {
      const edit = edits.get(base.manifest.scenarios[i]);
      if (edit?.title !== before.title) throw Error('Removed or renamed scenario');
      if (same(before, edit)) continue;
      const now = current.get(before.title);
      const key = '/scenarios/' + part(before.title);
      if (!now) resolve.choose(key, before.title, 'Edited scenario', 'No longer present', false);
      else sceneFields(before, edit, now, local.character.id, remote.character.id, key, resolve, background);
    }
    const first = (ws) => ws.scenarios[0].title;
    if (first(base) !== first(local)) {
      if (!current.has(first(local)))
        resolve.choose('/activeChat', 'Preferred chat', first(local), first(remote), false);
      else {
        const selected = resolve.merge(
          first(base),
          first(local),
          first(remote),
          '/activeChat',
          'Preferred chat'
        );
        const i = remote.scenarios.indexOf(current.get(selected));
        if (i > 0)
          for (const list of [remote.scenarios, remote.manifest.scenarios])
            list.unshift(list.splice(i, 1)[0]);
      }
    }
  }
  const pixels = (ws, image) => ws.files.get(Byaf.imagePath(ws, image));
  const digest = async (bytes) => String(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  async function orderGallery(a, b, c, added, keepSelection) {
    // Make main moves one item to the front. For repeated selections, only
    // replay the moved prefix. The remaining native order can include new
    // pictures which were not visible in Quill when the user edited it.
    const images = b.character.images;
    const ranks = new Map([...a.character.images, ...added.values()].map((img, i) => [img.path, i]));
    let count = images.length;
    let previous = Infinity;
    while (count && ranks.get(images[count - 1].path) < previous) previous = ranks.get(images[--count].path);
    if (!count || !keepSelection) return;
    const prefix = images.slice(0, count);
    const labels = new Set(prefix.filter((img) => !added.has(img.path)).map((img) => img.label));
    // Hash each candidate once. A large gallery can repeat the same label
    // in many folders. Still compare both exact bytes and label on a match.
    const priorKeys = new Map();
    async function index(ws) {
      const found = new Map();
      for (const img of ws.character.images) {
        if (added.has(img.path) || !labels.has(img.label)) continue;
        const key = img.label + '\0' + (await digest(pixels(ws, img)));
        if (ws === a) priorKeys.set(img.path, key);
        found.set(key, found.has(key) ? null : img);
      }
      return found;
    }
    const original = await index(a),
      current = await index(c);
    const moved = prefix.map((img) => {
      if (added.has(img.path)) return added.get(img.path);
      const key = priorKeys.get(img.path),
        match = current.get(key);
      if (!original.get(key) || !match || !Byaf.equal(pixels(b, img), pixels(c, match)))
        throw Error('Uncertain portrait selection');
      return match;
    });
    const selected = new Set(moved);
    c.character.images = [...moved, ...c.character.images.filter((img) => !selected.has(img))];
  }
  async function gallery(a, b, c, keepSelection) {
    // Native artwork is append-only. Old filenames, labels and binary
    // payloads cannot be silently replaced by an edit in a stale draft.
    const original = new Map(a.character.images.map((img) => [img.path, img]));
    const added = new Map();
    const allowed = new Set(['manifest.json', ...b.manifest.characters, ...b.manifest.scenarios]);
    for (const [p, bytes] of a.files) {
      if (!allowed.has(p) && !Byaf.equal(bytes, b.files.get(p))) throw Error('Changed media');
    }
    for (const img of b.character.images) {
      const p = Byaf.imagePath(b, img);
      allowed.add(p);
      if (original.has(img.path)) {
        if (!same(original.get(img.path), img)) throw Error('Portrait label changed');
        original.delete(img.path);
      } else {
        const target = Byaf.imagePath(c, img);
        if (a.files.has(p) || c.files.has(target)) throw Error('Duplicate portrait');
        added.set(img.path, img);
        c.character.images.push(img);
        c.files.set(target, b.files.get(p));
      }
    }
    if (original.size) throw Error('Portrait removed');
    await orderGallery(a, b, c, added, keepSelection);
    const backgrounds = new Set(
      b.scenarios.map((s) => s.backgroundImage).filter((p) => p?.startsWith('backgrounds/'))
    );
    for (const p of b.files.keys())
      if (!a.files.has(p) && !allowed.has(p) && !backgrounds.has(p)) throw Error('Unlinked media');
  }
  // Old and new background keys are unrelated UUIDs. Only remap a unique
  // exact image. Equal-looking copies may point at different native paths.
  async function backgroundPicker(a, b, c, resolve) {
    async function index(ws) {
      const paths = new Map(),
        hashes = new Map();
      for (const [p, bytes] of ws.files)
        if (p.startsWith('backgrounds/')) {
          const hash = await digest(bytes);
          paths.set(p, hash);
          hashes.set(hash, hashes.has(hash) ? null : p);
        }
      return { paths, hashes };
    }
    const old = await index(a),
      current = await index(c);
    function linked(p) {
      if (!p) return undefined;
      if (
        !a.files.has(p) &&
        p.startsWith('backgrounds/') &&
        (!c.files.has(p) || Byaf.equal(c.files.get(p), b.files.get(p)))
      )
        return p;
      const hash = old.paths.get(p);
      const match = old.hashes.get(hash) === p && current.hashes.get(hash);
      return match && Byaf.equal(a.files.get(p), c.files.get(match)) ? match : null;
    }
    return (before, edit, now, key) => {
      const from = linked(before.backgroundImage),
        to = linked(edit.backgroundImage);
      if (to === now.backgroundImage) return;
      const label = now.title + ' › Background';
      const local = to === undefined ? 'No background' : 'Quill background';
      const remote = now.backgroundImage ? 'Current background' : 'No background';
      if (to === null) {
        resolve.choose(key, label, local, remote, false);
        return;
      }
      if (from !== now.backgroundImage && !resolve.choose(key, label, local, remote)) return;
      if (!to) delete now.backgroundImage;
      else {
        if (!c.files.has(to)) c.files.set(to, b.files.get(to));
        now.backgroundImage = to;
      }
    };
  }
  function changeCover(ws, portrait) {
    const images = ws.character.images;
    if (Byaf.equal(portrait, pixels(ws, images[0]))) return;
    // Change portrait edits the PNG and its ccdefault descriptor outside
    // the gallery. Materialize it once so exports and the picker agree.
    const matching = images.filter((img) => Byaf.equal(portrait, pixels(ws, img)));
    if (matching.length > 1) throw Error('Ambiguous cover');
    if (matching.length) images.unshift(...images.splice(images.indexOf(matching[0]), 1));
    else {
      const img = { path: 'images/' + crypto.randomUUID() + '.png', label: 'main' };
      const p = Byaf.imagePath(ws, img);
      if (ws.files.has(p)) throw Error('Duplicate cover');
      ws.files.set(p, portrait);
      images.unshift(img);
    }
  }
  async function projection(base, local, remote, resolve, portrait) {
    const changedFiles = !filesEqual(native(base), native(local));
    if (!changedFiles && (!Byaf.is(remote) || Byaf.equal(portrait, remote.portrait)))
      return { ...remote, portrait };
    // A blocked gallery cannot honor a separate local cover choice.
    const mark = resolve.conflicts.length - Number(resolve.conflicts.at(-1)?.key === '/portrait');
    try {
      if (!Byaf.is(remote)) throw Error('Missing gallery');
      const c = Byaf.workspace(remote);
      if (changedFiles) {
        if (![base, local].every(Byaf.is)) throw Error('Different gallery types');
        const [a, b] = [base, { ...local, portrait: null }].map((doc) => Byaf.workspace(doc));
        const projected = ['name', 'displayName', 'isNSFW', 'persona', 'loreItems', 'images'];
        if (
          !same(except(a.character, projected), except(b.character, projected)) ||
          !same(except(a.manifest, ['scenarios', 'author']), except(b.manifest, ['scenarios', 'author']))
        )
          throw Error('Additional workspace metadata changed');
        await gallery(
          a,
          b,
          c,
          Byaf.equal(portrait, local.portrait) || Byaf.equal(base.portrait, local.portrait)
        );
        if (
          !same(a.manifest.scenarios, b.manifest.scenarios) ||
          a.manifest.scenarios.some((p) => !Byaf.equal(a.files.get(p), b.files.get(p)))
        ) {
          if (![base, local, remote].every(Byaf.nativeChats)) throw Error('Different chat types');
          const old = new Map(a.manifest.scenarios.map((p, i) => [p, a.scenarios[i].backgroundImage]));
          const changed = b.scenarios.some((s, i) => s.backgroundImage !== old.get(b.manifest.scenarios[i]));
          namedScenes(
            a,
            b,
            c,
            resolve,
            changed ? await backgroundPicker(a, b, c, resolve) : undefined,
            remote.tavern.path.slice(11, -4)
          );
        }
      }
      changeCover(c, portrait);
      return await Byaf.apply(remote, c);
    } catch {
      resolve.conflicts.length = mark;
      resolve.choose(
        '/scenarios',
        'Scenarios, portraits and gallery',
        'Changed in Quill',
        'Latest chats and pictures',
        false
      );
      return remote;
    }
  }
  async function reconcile(base, local, remote, choices = {}) {
    if (
      base?.tavern?.signature !== undefined &&
      local?.tavern?.signature !== undefined &&
      base.tavern.signature !== local.tavern.signature
    )
      throw Error('The comparison snapshot belongs to a different draft revision.');
    for (const link of [base?.tavern, local?.tavern]) {
      if (link && (link.path !== remote.tavern?.path || link.cardOnly !== remote.tavern?.cardOnly))
        throw Error('Open the same character and import mode to compare changes.');
    }
    const resolve = resolver(choices);
    const card = structuredClone(resolve.merge(...[base, local, remote].map((d) => withoutAssets(d.card))));
    let portrait = remote.portrait;
    if (!Byaf.equal(base.portrait, local.portrait) && !Byaf.equal(local.portrait, remote.portrait)) {
      if (!local.portrait || CardIO.extension(local.portrait) !== 'png')
        resolve.choose('/portrait', 'Portrait', 'Changed in Quill', 'Current portrait', false);
      else if (
        Byaf.equal(base.portrait, remote.portrait) ||
        resolve.choose('/portrait', 'Portrait', 'New Quill portrait', 'New SillyTavern portrait')
      )
        portrait = local.portrait;
    }
    const projected = await projection(base, local, remote, resolve, portrait);
    let assets = projected.card.data.assets;
    if (!filesEqual(ordinary(base), ordinary(local)))
      resolve.choose('/files', 'Embedded files', 'Changed in Quill', 'Latest embedded files', false);
    if (!same(base.card.data.assets, local.card.data.assets)) {
      if (![base, local, projected].some(Byaf.is)) {
        const next = resolve.merge(
          base.card.data.assets,
          local.card.data.assets,
          assets,
          '/data/assets',
          'Card assets'
        );
        if (next?.some((a) => CardIO.pathOf(a) && !projected.files.has(CardIO.pathOf(a))))
          resolve.choose(
            '/files/missing',
            'Missing embedded file',
            'Edited assets',
            'Latest card assets',
            false
          );
        else assets = next;
      } else {
        // Generated gallery URIs contain per-import UUIDs and must always
        // come from the current workspace, including after a cover change.
        let safe = false;
        try {
          safe = same(retained(base) ?? [], retained(local) ?? []);
        } catch {}
        if (!safe)
          resolve.choose('/data/assets', 'Card assets', 'Changed in Quill', 'Latest card assets', false);
      }
    }
    if (assets !== undefined) card.data.assets = structuredClone(assets);
    const doc = {
      card,
      portrait: projected.portrait,
      files: new Map(projected.files),
      tavern: remote.tavern,
      migration: structuredClone(remote.migration),
    };
    return { doc, conflicts: resolve.conflicts, dirty: !equal(doc, remote) };
  }
  globalThis.TavernMerge = Object.freeze({ equal, reconcile });
})();
