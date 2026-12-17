// Plan only. Native files stay untouched until the caller has independently
// verified the source, the backup and the complete set of intended writes.
(() => {
  'use strict';
  const utf8 = new TextEncoder();
  const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const key = (p) => p.normalize('NFC').toUpperCase();
  const requireThat = (v, err) => {
    if (!v) throw Error(err);
  };
  const options = {
    model: 'model',
    temperature: 'temperature',
    topK: 'top_k',
    topP: 'top_p',
    minP: 'min_p',
    minPEnabled: 'min_p_enabled',
    repeatPenalty: 'repeat_penalty',
    repeatLastN: 'repeat_penalty_tokens',
    promptTemplate: 'by_prompt_template',
    grammar: 'grammar',
  };
  // Gallery-only drafts also contain synthetic BYAF scenes derived from the
  // card. A normal profile edit must never turn those into saved chats.
  function syntheticChanged(base, edit) {
    if (!Byaf.is(edit)) return false;
    if (!Byaf.is(base)) {
      // Adding only a portrait through Scenarios & images creates a temporary
      // BYAF view even on a card-only import. Ignore regenerated speaker IDs.
      const view = (doc) =>
        JSON.stringify(Byaf.workspace(doc).scenarios, (field, value) =>
          field === 'characterID' ? undefined : value
        );
      return view(base) !== view(edit);
    }
    const ids = (doc) => Cards.parse(decode.decode(doc.files.get('quill-byaf/manifest.json'))).scenarios;
    const list = ids(base);
    return (
      !same(list, ids(edit)) ||
      list.some((p) => !Byaf.equal(base.files.get('quill-byaf/' + p), edit.files.get('quill-byaf/' + p)))
    );
  }
  function firstChat(base, edit) {
    if (Byaf.nativeChats(base)) {
      requireThat(
        Byaf.nativeChats(edit),
        'This draft lost its original chat links. Reopen it from SillyTavern.'
      );
      const next = Byaf.workspace(edit);
      if (Byaf.workspace(base).manifest.scenarios[0] !== next.manifest.scenarios[0])
        return next.scenarios[0].title;
    } else if (syntheticChanged(base, edit)) return Byaf.workspace(edit).scenarios[0].title;
  }
  // We only change fields present in the edit. Leave existing fallback
  // behavior alone (e.g. a nonexistent scenario means use the card value).
  function updateMeta(header, before, after, bg) {
    requireThat(
      header.chat_metadata == null || object(header.chat_metadata),
      'This chat has nonstandard metadata. Export a copy instead.'
    );
    const meta = header.chat_metadata ?? {};
    if (before?.narrative !== after.narrative) meta.scenario = Byaf.toST(after.narrative);
    if (before?.formattingInstructions !== after.formattingInstructions)
      meta.system_prompt = Byaf.toST(after.formattingInstructions);
    if (before?.canDeleteExampleMessages !== after.canDeleteExampleMessages)
      meta.mes_examples_optional = after.canDeleteExampleMessages;
    if (!same(before?.exampleMessages, after.exampleMessages)) {
      meta.mes_example = after.exampleMessages
        .filter((e) => e.text)
        .map((e) => '<START>\n' + Byaf.toST(e.text))
        .join('\n');
    }
    for (const [field, st] of Object.entries(options)) {
      if (same(before?.[field], after[field])) continue;
      requireThat(
        meta.byaf_model_settings == null || object(meta.byaf_model_settings),
        'This chat has nonstandard model settings. Export a copy instead.'
      );
      (meta.byaf_model_settings ??= {})[st] = after[field];
    }
    if (before?.backgroundImage !== after.backgroundImage) {
      meta.custom_background = bg ? 'url("' + encodeURI(bg).replaceAll('#', '%23') + '")' : '';
      if (bg) {
        const list = (meta.chat_backgrounds ??= []);
        requireThat(
          Array.isArray(list),
          'This chat has a nonstandard background list. Export a copy instead.'
        );
        if (!list.includes(bg) && !list.includes('/' + bg)) list.push(bg);
      }
    }
    if (Object.keys(meta).length) header.chat_metadata = meta;
  }

  const active = (outputs) =>
    outputs.reduce(
      (i, o, j) => (Date.parse(o.activeTimestamp) > Date.parse(outputs[i].activeTimestamp) ? j : i),
      0
    );
  const identity = (messages) =>
    JSON.stringify(messages, (field, value) => (field === 'activeTimestamp' ? undefined : value));
  function changeReply(row, old, edited) {
    const from = active(old.outputs),
      to = active(edited.outputs);
    if (from === to) return;
    const choices = row.swipes;
    requireThat(
      !row.is_user &&
        Array.isArray(choices) &&
        choices.length === old.outputs.length &&
        choices[from] === row.mes,
      'This saved message differs from its available swipes. Select a reply in SillyTavern.'
    );
    // Retain metadata on the outgoing swipe before displaying another,
    // following syncMesToSwipe / syncSwipeToMes in the native client.
    requireThat(
      row.swipe_info == null || Array.isArray(row.swipe_info),
      'This message has nonstandard swipe information.'
    );
    const info = (row.swipe_info ??= choices.map(() => ({ send_date: row.send_date, extra: {} })));
    const previous = (info[from] ??= {}),
      next = (info[to] ??= {});
    requireThat(object(previous) && object(next), 'This message has nonstandard swipe information.');
    for (const field of ['send_date', 'gen_started', 'gen_finished', 'extra']) {
      if (row[field] !== undefined) {
        // Stale and current extras may contain different attachments. It is
        // unsafe to choose either silently when both hold a different value.
        if (field === 'extra' && object(previous.extra) && object(row.extra)) {
          for (const [k, v] of Object.entries(previous.extra))
            requireThat(
              !Object.hasOwn(row.extra, k) || same(v, row.extra[k]),
              'This swipe has conflicting message attachments. Change the swipe in SillyTavern.'
            );
          previous.extra = { ...previous.extra, ...row.extra };
        } else previous[field] = row[field];
      }
      if (next[field] !== undefined) row[field] = next[field];
      else if (field === 'extra') row.extra = {};
      else if (field !== 'send_date') delete row[field];
    }
    row.swipe_id = to;
    row.mes = choices[to];
  }

  // Preserve untouched UTF-8 rows, byte order mark, line endings, whitespace,
  // blank lines and the final newline. Only edited JSON records are encoded.
  function chatBytes(original, rows, patches, extra, first) {
    const lines = decode.decode(original).split('\n');
    const bom = lines[0].startsWith('\uFEFF') ? '\uFEFF' : '';
    if (bom) lines[0] = lines[0].slice(1);
    const cr = lines.length > 1 && lines[0].endsWith('\r') ? '\r' : '';
    let n = 0,
      insertAt = 0;
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i],
        trimmed = raw.trim();
      if (!trimmed) continue;
      if (n === 0 && Object.hasOwn(rows[0], 'mes') === false) insertAt = i + 1;
      if (patches.has(n)) {
        const initial = Cards.parse(trimmed);
        requireThat(same(initial, rows[n]), 'The chat changed during planning. Reopen it.');
        // JSON.parse accepts duplicate members. Rewriting that object would
        // lose information. Count string tokens used as keys independently.
        const keys = (obj) =>
          object(obj) || Array.isArray(obj)
            ? Object.values(obj).reduce(
                (count, x) => count + keys(x),
                Array.isArray(obj) ? 0 : Object.keys(obj).length
              )
            : 0;
        let observed = 0;
        for (const match of trimmed.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (match[1]) observed++;
        requireThat(
          keys(initial) === observed,
          'An edited chat row contains duplicate fields. Resolve these in SillyTavern first.'
        );
        const body = JSON.stringify(patches.get(n));
        Cards.parse(body);
        lines[i] =
          raw.slice(0, raw.indexOf(trimmed)) + body + raw.slice(raw.indexOf(trimmed) + trimmed.length);
      }
      n++;
    }
    requireThat(n === rows.length, 'This chat changed during planning. Reopen it.');
    if (extra || first) {
      const insert = [extra, first].filter(Boolean).map((value) => {
        const body = JSON.stringify(value);
        Cards.parse(body);
        return body + cr;
      });
      lines.splice(insertAt, 0, ...insert);
    }
    const data = utf8.encode(bom + lines.join('\n'));
    requireThat(
      data.length <= CardCodec.limits.entry,
      'A changed chat exceeds 64 MiB. Export a copy instead.'
    );
    return data;
  }
  function updateChat(original, rows, before, after, bg, name, live) {
    const hasHeader = rows.length > 0 && !Object.hasOwn(rows[0], 'mes');
    const header = hasHeader ? structuredClone(rows[0]) : { user_name: 'unused', character_name: 'unused' };
    const patches = new Map();
    updateMeta(header, before, after, bg);
    // SillyTavern uses this token to reject writes from a stale open chat.
    // Only reissue it on rows Quill actually publishes.
    if (live) (header.chat_metadata ??= {}).integrity = crypto.randomUUID();
    if (hasHeader && !same(rows[0], header)) patches.set(0, header);
    const offset = Number(hasHeader);
    const opening = before?.firstMessages[0];
    const changed = after.firstMessages[0];
    let first;
    if (opening?.text !== changed?.text) {
      requireThat(changed, 'Removing a saved greeting would drop a turn. Change the greeting instead.');
      const mes = Byaf.toST(changed.text);
      if (opening) {
        const row = structuredClone(rows[offset]);
        requireThat(
          row?.mes === opening.text && !row.is_user && !row.is_system,
          'The original opening changed. Reopen this character.'
        );
        row.mes = mes;
        if (row.swipes?.length) {
          requireThat(
            Array.isArray(row.swipes) && row.swipes.length === 1 && row.swipes[0] === opening.text,
            'The opening now has multiple swipes. Reopen this character.'
          );
          row.swipes[0] = mes;
        }
        patches.set(offset, row);
      } else first = { name, is_user: false, send_date: Date.now(), mes };
    }
    const start = offset + Number(!!opening);
    requireThat(
      rows.length === start + after.messages.length &&
        identity(before?.messages || []) === identity(after.messages),
      'A saved conversation changed. Reopen it in SillyTavern to edit its history.'
    );
    after.messages.forEach((edit, i) => {
      const prior = before.messages[i];
      if (edit.type !== 'ai' || same(edit, prior)) return;
      const row = structuredClone(rows[start + i]);
      changeReply(row, prior, edit);
      patches.set(start + i, row);
    });
    return chatBytes(original, rows, patches, hasHeader ? null : header, first);
  }

  async function plan(source, path, base, edit, { live = false } = {}) {
    requireThat(
      /^characters\/[^/]+\.png$/i.test(path) && TavernIndex.allowed(path) && source.paths.includes(path),
      'Choose an original character.'
    );
    const out = new Map(),
      taken = new Set([...source.paths, ...(source.dirs ?? [])].map(key));
    let budget = CardCodec.limits.expanded;
    function put(p, b) {
      requireThat(
        TavernIndex.allowed(p) && !out.has(p),
        'Unsupported destination. Check the image label or scenario title.'
      );
      requireThat(
        b instanceof Uint8Array &&
          b.length &&
          b.length <= CardCodec.limits.entry &&
          (budget -= b.length) >= 0,
        'These changes exceed 64 MiB per file or 128 MiB total. Save fewer edits together.'
      );
      out.set(p, b);
      taken.add(key(p));
    }
    const stem = path.slice('characters/'.length, -4),
      name = edit.card.data.name;
    const dir = (label) => 'characters/' + label + '/';
    const validName = (v) =>
      typeof v === 'string' &&
      !!v.trim() &&
      !v.includes('/') &&
      !/[. ]$/.test(v) &&
      TavernIndex.allowed(dir(v) + 'x.png');
    const portraitDir = dir(validName(name) ? name : stem);
    const rename = base.card.data.name !== name;
    const before = Byaf.is(base) ? Byaf.workspace(base) : null;
    const after = Byaf.is(edit) ? Byaf.workspace(edit) : null;
    const native = Byaf.nativeChats(base);
    requireThat(
      !before || (after && (!native || Byaf.nativeChats(edit))),
      'The original scenario records are missing. Reopen this character.'
    );
    function addPicture(folder, label, bytes) {
      const ext = CardIO.extension(bytes);
      requireThat(['png', 'jpg', 'webp', 'gif'].includes(ext), 'Use PNG, JPEG, WebP or GIF for new artwork.');
      const first = folder + label + '.' + ext;
      requireThat(
        validName(label) && TavernIndex.allowed(first),
        'Use a valid filename for the new portrait label.'
      );
      let p = first;
      for (let n = 2; taken.has(key(p)); n++) p = folder + label + ' ' + n + '.' + ext;
      put(p, bytes);
      return p;
    }
    // A name change affects expression lookup, although the chat filenames
    // still follow the avatar. Leave the old sprite tree intact for backups,
    // shared names, pinned references and other cards.
    if (rename) {
      const old = base.card.data.name;
      const sprites = (await TavernIndex.gallery(source, path)).filter(
        (p) => validName(old) && key(p).startsWith(key(dir(old)))
      );
      if (sprites.length || after?.character.images.length > 1 || !Byaf.equal(base.portrait, edit.portrait)) {
        requireThat(
          validName(name),
          'Choose a character name that is also a valid folder name for the portraits.'
        );
        if (key(old) !== key(name)) {
          const conflict =
            'A different gallery or character already uses this name. Choose a unique character name.';
          requireThat(
            !source.paths.some((p) => key(p).startsWith(key(portraitDir))) &&
              !taken.has(key(portraitDir.slice(0, -1))),
            conflict
          );
          const library = await TavernIndex.scan(source);
          requireThat(
            !library.characters.some(
              (c) => c.path !== path && (key(c.name) === key(name) || key(c.avatar) === key(name + '.png'))
            ),
            conflict
          );
          for (const p of sprites) {
            const next = portraitDir + p.slice(dir(old).length);
            requireThat(!taken.has(key(next)), conflict);
            requireThat(
              source.size(p) <= Math.min(CardCodec.limits.entry, budget),
              'The original portrait library is too large to copy safely.'
            );
            put(next, await source.read(p));
          }
        }
      }
    }
    if (base.portrait && !Byaf.equal(base.portrait, edit.portrait)) {
      const original =
        CardIO.extension(base.portrait) === 'png' && CardCodec.readPng(base.portrait).files.size
          ? CardIO.clean(base.portrait)
          : base.portrait;
      addPicture(portraitDir, 'Original portrait', original);
    }
    if (!after) return out;
    const oldImages = new Map(
      before?.character.images.map((img) => [Byaf.imagePath(before, img), img]) || []
    );
    const images = after.character.images;
    for (const [i, img] of images.entries()) {
      const p = Byaf.imagePath(after, img);
      const prior = oldImages.get(p);
      if (prior) {
        requireThat(
          prior.label === img.label,
          'SillyTavern uses portrait filenames as labels. Keep existing labels unchanged or add another portrait.'
        );
        requireThat(
          Byaf.equal(before.files.get(p), after.files.get(p)),
          'An existing portrait changed. Add the new image separately to preserve both versions.'
        );
        oldImages.delete(p);
      } else if (i && !(img.label === 'main' && !before && Byaf.equal(base.portrait, after.files.get(p))))
        addPicture(portraitDir, img.label || 'Portrait', after.files.get(p));
    }
    requireThat(
      !oldImages.size,
      'A portrait reference disappeared. Reopen this character to retain all images.'
    );
    if (!native && !syntheticChanged(base, edit)) return out;
    const records = native ? await TavernIndex.scenes(source, path) : [];
    const refs = native ? before.manifest.scenarios : [];
    requireThat(
      records.length === refs.length && records.every((r, i) => r.title === before.scenarios[i].title),
      'The chat list changed. Reopen the character.'
    );
    const byId = new Map(refs.map((id, i) => [id, i]));
    const ids = after.manifest.scenarios;
    requireThat(
      refs.every((id) => ids.includes(id)),
      'A saved chat is missing. No history can be removed during save.'
    );
    // TavernDraft maps gallery paths in first-seen order, before a scenario
    // can be reordered in the editor. Reuse the original files on selection.
    const nativeBackgrounds = [...new Set(records.flatMap((r) => r.backgrounds))];
    const originalBackgrounds = [...(before?.files.keys() || [])].filter((p) => p.startsWith('backgrounds/'));
    requireThat(
      originalBackgrounds.length === nativeBackgrounds.length,
      'The background library changed. Reopen the character.'
    );
    const backgrounds = new Map(originalBackgrounds.map((p, i) => [p, nativeBackgrounds[i]]));
    for (const [p, b] of after.files) {
      if (!p.startsWith('backgrounds/')) continue;
      if (backgrounds.has(p)) {
        requireThat(
          Byaf.equal(before.files.get(p), b),
          'A linked background changed. Add it separately to preserve both versions.'
        );
      } else backgrounds.set(p, addPicture('user/images/' + stem + '/', 'Quill background', b));
    }
    for (const [i, scene] of after.scenarios.entries()) {
      let origin = byId.get(ids[i]);
      let dest;
      if (origin === undefined) {
        const title = scene.title;
        dest = 'chats/' + stem + '/' + title + '.jsonl';
        requireThat(
          validName(title) && title === title.trim() && !/\.jsonl$/i.test(title) && TavernIndex.allowed(dest),
          'Give each new scenario a valid filename without an extension.'
        );
        requireThat(
          !taken.has(key(dest)),
          'A chat already uses this name. Give the new scenario another title.'
        );
        const copied = ids[i].match(/--from-([a-f0-9-]{36})\.json$/i);
        if (copied) origin = byId.get('scenarios/' + copied[1] + '.json');
        if (
          origin === undefined &&
          (scene.messages.length || (scene.firstMessages.length && records.length))
        ) {
          // Duplicate reuses all original native rows, including unmapped
          // attachments, system roles and swipe provenance.
          const identityKey = identity(scene.messages);
          const matches = refs
            .map((_, k) => k)
            .filter((k) => {
              const source = before.scenarios[k];
              return (
                identity(source.messages) === identityKey &&
                (scene.messages.length ||
                  (same(scene.firstMessages, source.firstMessages) &&
                    scene.title.startsWith(source.title.slice(0, 64) + ' copy')))
              );
            });
          requireThat(
            matches.length === 1 || (!scene.messages.length && !matches.length),
            'This copy has no unique source conversation. Duplicate one original chat instead.'
          );
          origin = matches[0];
        }
      } else {
        dest = records[origin].path;
        requireThat(
          scene.title === records[origin].title,
          'Keep the original scenario title. SillyTavern uses it for chat links. Duplicate the scenario to give the copy a new name.'
        );
      }
      const record = records[origin],
        prior = record && before.scenarios[origin];
      if (dest === record?.path && same(prior, scene)) continue;
      const bg = backgrounds.get(scene.backgroundImage);
      requireThat(
        !scene.backgroundImage || bg,
        'The selected picture has no native background file. Choose the image again.'
      );
      const bytes = record ? await source.read(record.path) : new Uint8Array();
      put(dest, updateChat(bytes, record?.rows || [], prior, scene, bg, name, live));
    }
    return out;
  }
  globalThis.TavernScenes = Object.freeze({ plan, firstChat });
})();
