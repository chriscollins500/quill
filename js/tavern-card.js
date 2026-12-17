// A private save edits the two existing metadata records in place logically.
// A public export deliberately clears host state and cannot do this job.
(() => {
  'use strict';
  const { Cards, CardCodec: codec, CardIO: io } = globalThis;
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const has = Object.hasOwn;
  const requireThat = (value, reason) => {
    if (!value) throw Error(reason);
  };
  const bytesEqual = (a, b) =>
    a === b || !!(a && b && a.length === b.length && a.every((v, i) => v === b[i]));
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
      return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => has(b, k) && same(a[k], b[k]));
  }
  // Compare edited leaves at their final positions. Applying a reorder
  // twice would reject a valid save, and regenerated IDs on untouched
  // legacy regex scripts need not match a new import.
  function applied(actual, from, to) {
    if (same(from, to) || same(actual, to)) return true;
    if (Array.isArray(to) && Array.isArray(from) && Array.isArray(actual))
      return actual.length === to.length && to.every((v, i) => applied(actual[i], from[i], v));
    return (
      object(to) &&
      object(from) &&
      object(actual) &&
      [...new Set([...Object.keys(from), ...Object.keys(to)])].every((k) =>
        applied(actual[k], from[k], to[k])
      )
    );
  }
  // Start with the original wire value, not its normalized view. For example,
  // a legacy number stored as text must survive an edit to a sibling field.
  function patch(wire, from, to) {
    if (same(from, to)) return wire;
    // Lore entries and regex scripts may have extra V2-only metadata.
    // Match stable IDs before applying edits to their original sibling
    // records. Text lore IDs can have different numeric V2 counterparts.
    if ([wire, from, to].every((v) => Array.isArray(v) && v.every(object)) && wire.length === from.length) {
      const index = new Map(from.map((v, i) => [v.id, i]));
      const keyed = index.size === from.length && !index.has(undefined) && to.every((v) => has(v, 'id'));
      if (keyed || to.length === from.length)
        return to.map((next, i) => {
          const prior = keyed ? index.get(next.id) : i;
          return prior === undefined ? structuredClone(next) : patch(wire[prior], from[prior], next);
        });
    }
    if (!object(wire) || !object(from) || !object(to)) return structuredClone(to);
    for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (!has(to, k)) delete wire[k];
      else if (!same(from[k], to[k])) wire[k] = patch(wire[k], from[k], to[k]);
    }
    return wire;
  }
  const mirrored = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'tags'];
  const v3Only = [
    'group_only_greetings',
    'nickname',
    'source',
    'assets',
    'creator_notes_multilingual',
    'creation_date',
    'modification_date',
  ];

  function record(raw, original, source, version, mirroredV2) {
    // Existing independent V2 and V3 records can each hold opaque data.
    if (object(raw?.data)) return structuredClone(raw);
    if (!raw && version === 3 && object(original.data) && mirroredV2)
      return { ...structuredClone(original), spec: 'chara_card_v3', spec_version: '3.0' };
    // Supply a missing record, or lift a flat V1 card without losing its flat aliases.
    const seed = raw ? io.normalizeImport(raw) : source;
    const output = Cards.serialize(seed, version);
    const flat = raw ?? (!object(original.data) ? original : null);
    if (flat) Object.assign(output, flat, { spec: output.spec, spec_version: output.spec_version });
    if (version === 3) {
      if (!has(seed.data, 'modification_date')) delete output.data.modification_date;
      else output.data.modification_date = seed.data.modification_date;
    }
    output.fav = output.data.extensions.fav = seed.data.extensions.fav;
    for (const k of ['chat', 'avatar', 'create_date', 'fav', 'json_data', 'shallow'])
      if (has(raw ?? original, k)) output[k] = (raw ?? original)[k];
    return output;
  }

  function update(wire, before, after, fallback, chat) {
    const a = before.data,
      b = after.data;
    const omitted = fallback ? v3Only.filter((k) => !has(wire.data, k)) : [];
    const result = patch(wire, before, after);
    if (!same(a.extensions.regex_scripts, b.extensions.regex_scripts))
      result.data.extensions.regex_scripts?.forEach((script, i) => {
        script.id ||= b.extensions.regex_scripts[i].id;
      });
    for (const key of omitted) delete result.data[key];
    if (fallback && !same(a.character_book, b.character_book) && result.data.character_book) {
      const entries = result.data.character_book.entries;
      const reserved = new Set(entries.map((e, i) => e.id ?? i));
      let next = 0;
      for (const entry of entries)
        if (typeof entry.id === 'string') {
          while (reserved.has(next)) next++;
          entry.id = next++;
        }
    }
    const copy = (target, k, old, value, required = false) => {
      if ((!required && !has(target, k)) || same(old, value)) return;
      if (value === undefined) delete target[k];
      else target[k] = patch(target[k], old, value);
    };
    for (const k of Object.keys(Cards.schema.properties.data.properties))
      copy(result, k, a[k], b[k], mirrored.includes(k));
    for (const [alias, k] of Object.entries(Cards.aliases)) {
      copy(result, alias, a[k], b[k], alias === 'creatorcomment');
      if (!has(a, alias)) copy(result.data, alias, a[k], b[k]);
    }
    for (const target of [result, result.data]) {
      for (const k of ['fav', 'talkativeness', 'world', 'depth_prompt']) {
        if (target === result.data && has(a, k)) continue;
        copy(
          target,
          k,
          a.extensions[k],
          b.extensions[k],
          target === result && (k === 'fav' || k === 'talkativeness')
        );
      }
      for (const k of ['prompt', 'role', 'depth']) {
        const alias = 'depth_prompt_' + k;
        if (target !== result.data || !has(a, alias))
          copy(target, alias, a.extensions.depth_prompt[k], b.extensions.depth_prompt[k]);
      }
    }
    if (chat !== undefined) result.chat = chat;
    return result;
  }

  // Some third-party cards carry a group of interdependent invalid fields.
  // Keep their original wire forms for unrelated edits. If any is edited,
  // commit the same complete repair (with originals) as Quill's importer.
  function repairs(raw, before, after) {
    if (!io.importChanges(raw).length) return;
    const from = before.data,
      to = after.data;
    const key = Object.keys(from.extensions).find(
      (k) => /^quill_import(?:_\d+)?$/.test(k) && !has(raw.data.extensions ?? {}, k)
    );
    if (!key) return;
    const saved = from.extensions[key];
    const target = (d, k) => (k === 'mes_example' ? d : d.extensions);
    if (!Object.keys(saved).some((k) => !same(target(from, k)[k], target(to, k)[k]))) return;
    for (const [k, v] of Object.entries(saved)) target(from, k)[k] = v;
    delete from.extensions[key];
  }

  const fromWorkspace = (path) => path?.startsWith('quill-byaf/');
  // Quill projects native gallery pictures onto a V3 asset list for CHARX.
  // Their real files live in the profile. Never serialize the projection here.
  function descriptors(doc, original) {
    const all = doc.card.data.assets;
    if (!globalThis.Byaf?.is(doc)) return all;
    const projected = all?.filter((a) => fromWorkspace(io.pathOf(a))) ?? [];
    const expected = Byaf.projectedAssets(doc);
    const retained = (all ?? []).filter((a) => !fromWorkspace(io.pathOf(a)));
    // Change portrait can replace the projected cover URI with ccdefault.
    if (!same(expected, projected)) {
      requireThat(
        expected[0]?.type === 'icon' &&
          same(expected.slice(1), projected) &&
          same(retained[0], { ...expected[0], uri: 'ccdefault:', ext: 'png' }),
        'A scenario image reference changed outside its gallery. Edit pictures in Scenarios & images.'
      );
      retained.shift();
    }
    for (const a of retained) {
      if (
        (a.type === 'icon' && a.name === 'Original portrait') ||
        (a.type === 'background' && a.name === 'Original background')
      ) {
        const prior = original?.find((p) => p.type === a.type && p.uri === a.uri && p.name === 'main');
        if (prior && !retained.some((v) => v.type === a.type && v.name === 'main')) a.name = 'main';
      }
    }
    return retained.length || original ? retained : undefined;
  }

  // CardCodec has already validated the entire input, lengths, CRCs and paths.
  // Preserve exact legacy attachment chunks when swapping the image stream.
  function chunks(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const attachments = [],
      seen = new Set();
    for (let offset = 8; offset < bytes.length;) {
      const start = offset + 8,
        end = start + view.getUint32(offset);
      const kind = String.fromCharCode(...bytes.subarray(offset + 4, start));
      if (['tEXt', 'zTXt', 'iTXt'].includes(kind)) {
        const key = String.fromCharCode(...bytes.subarray(start, bytes.indexOf(0, start)));
        const lower = key.toLowerCase();
        if (['chara', 'ccv3'].includes(lower)) {
          requireThat(
            kind === 'tEXt' && !seen.has(lower),
            'This PNG has duplicate or unsupported card records. Keep the original and export a separate copy.'
          );
          seen.add(lower);
        }
        if (key.startsWith('chara-ext-asset_:')) attachments.push(bytes.subarray(offset, end + 4));
      }
      offset = end + 4;
    }
    return attachments;
  }
  function newCover(portrait, attachments) {
    requireThat(portrait && io.extension(portrait) === 'png', 'Use a PNG for the main SillyTavern portrait.');
    const clean = io.clean(portrait);
    if (!attachments.length) return clean;
    const size = attachments.reduce((n, b) => n + b.length, clean.length);
    requireThat(size <= codec.limits.png, 'Portrait and embedded files exceed 64 MiB.');
    const result = new Uint8Array(size);
    let offset = clean.length - 12;
    result.set(clean.subarray(0, offset));
    for (const block of attachments) {
      result.set(block, offset);
      offset += block.length;
    }
    result.set(clean.subarray(-12), offset);
    return result;
  }

  async function merge(bytes, baseDoc, editedDoc) {
    const parsed = codec.readPng(bytes, { inspectFallback: true });
    const raw = parsed.card;
    requireThat(raw, 'The original PNG no longer contains a character.');
    const source = io.normalizeImport(raw, parsed.legacy);
    const before = Cards.normalize(baseDoc.card),
      after = Cards.normalize(editedDoc.card);
    const errors = Cards.validate(after).errors;
    requireThat(!errors.length, errors[0]);
    const changedPortrait = !bytesEqual(baseDoc.portrait, editedDoc.portrait);
    for (const path of parsed.files.keys())
      requireThat(
        editedDoc.files?.has(path) || (changedPortrait && io.pathOf(io.mainOf(before.data.assets)) === path),
        'An original PNG attachment was removed. Keep the file or export a separate copy.'
      );
    for (const [path, data] of editedDoc.files ?? []) {
      if (fromWorkspace(path) && globalThis.Byaf?.is(editedDoc)) continue;
      requireThat(
        bytesEqual(data, parsed.files.get(path)),
        'This edit changes embedded files that require CHARX. Export a separate copy.'
      );
    }
    const oldAssets = source.data.assets;
    for (const [view, doc] of [
      [before, baseDoc],
      [after, editedDoc],
    ]) {
      const assets = descriptors({ ...doc, card: view }, oldAssets);
      if (assets) view.data.assets = assets;
      else delete view.data.assets;
    }
    if (!same(before.data.assets, after.data.assets)) {
      for (const a of after.data.assets ?? []) {
        const p = io.pathOf(a);
        requireThat(
          !p || (!fromWorkspace(p) && parsed.files.has(p)),
          'A new embedded file cannot be stored in this PNG. Use Scenarios & images or CHARX.'
        );
      }
    }
    let chat;
    if (globalThis.Byaf?.is(editedDoc)) {
      chat = globalThis.TavernScenes.firstChat(baseDoc, editedDoc);
      if (chat !== undefined) {
        requireThat(
          typeof chat === 'string' && chat.trim() && !/[\x00-\x1f\\/:*?"<>|]/.test(chat),
          'Choose a valid SillyTavern chat name.'
        );
        if (Byaf.nativeChats(baseDoc) && raw.chat) {
          const old = Byaf.workspace(baseDoc).scenarios[0].title;
          requireThat(
            [old, old + '.jsonl'].includes(raw.chat),
            'The active chat does not match this draft. Reopen the character first.'
          );
        }
      }
    }
    if (!changedPortrait && chat === undefined && same(before, after)) return bytes;
    const attachments = chunks(bytes);
    requireThat(
      parsed.legacy !== null,
      'The original PNG contains an unreadable fallback record. Export a separate copy.'
    );
    const fallback = parsed.keyword === 'chara' ? raw : parsed.legacy;
    if (fallback) Cards.parse(JSON.stringify(fallback));
    const native =
      io.isV2Wrapper(raw, source) || (parsed.keyword === 'chara' && raw.spec === 'chara_card_v2');
    const v3 = record(parsed.keyword === 'ccv3' ? raw : null, raw, source, 3, native);
    const v2 = record(fallback, raw, source, 2, native);
    repairs(raw, before, after);
    update(v3, before, after, false, chat);
    update(v2, before, after, !native, chat);
    const image = changedPortrait ? newCover(editedDoc.portrait, attachments) : bytes;
    const saved = codec.writePng(image, v2, v3);
    const checked = codec.readPng(saved, { inspectFallback: true });
    requireThat(
      same(v3, checked.card) && same(v2, checked.legacy),
      'The original card metadata could not be verified.'
    );
    requireThat(
      checked.files.size === parsed.files.size &&
        [...parsed.files].every(([p, b]) => bytesEqual(b, checked.files.get(p))),
      'An embedded file changed during save.'
    );
    const actual = io.normalizeImport(checked.card, checked.legacy);
    requireThat(
      applied(actual, before, after),
      'A card edit could not be verified. Reopen the character or export a separate copy.'
    );
    return saved;
  }
  globalThis.TavernCard = Object.freeze({ merge });
})();
