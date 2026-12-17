// Create the native side files of a new character. The caller reserves the
// avatar stem, verifies all destinations and publishes the character last.
(() => {
  'use strict';
  const utf8 = new TextEncoder();
  const requireThat = (v, message) => {
    if (!v) throw Error(message);
  };
  const key = (p) => p.normalize('NFC').toUpperCase();
  const safeName = (name, fallback) => {
    let label = String(name ?? '')
      .slice(0, 256)
      .replace(/[\x00-\x1f\x7f-\x9f<>:"/\\|?*\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '_')
      .trim()
      .replace(/^\.+|[. ]+$/g, '');
    if (!label) label = fallback;
    // Leave space for a disambiguating suffix, extension and atomic-save temp names.
    const { read } = utf8.encodeInto(label, new Uint8Array(192));
    label = label.slice(0, read).replace(/[. ]+$/g, '');
    return /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.| |$)/i.test(label) ? '_' + label : label;
  };
  function time(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return NaN;
    const ms = typeof value === 'number' || /^-?\d+$/.test(value) ? Number(value) : Date.parse(value);
    return Number.isSafeInteger(ms) && Math.abs(ms) <= 8.64e15 ? ms : NaN;
  }
  // SillyTavern natively exposes a send date per swipe. Retain the other
  // timestamp fields as passive data so switching the active reply is lossless.
  function timing(raw, send_date) {
    const { createdAt, updatedAt, activeTimestamp } = raw;
    const extra = { quill_byaf: { createdAt, updatedAt, activeTimestamp } };
    return { send_date, extra };
  }
  function reply(message, raw, name) {
    const outputs = message.outputs;
    const dates = raw.outputs.map((o) => time(o.activeTimestamp ?? o.updatedAt ?? o.createdAt));
    requireThat(dates.every(Number.isFinite), 'A saved reply has an invalid selection date.');
    // Compare indices rather than finding by text. Two equal swipes can have
    // different dates, metadata and selection state.
    const swipe_id = dates.reduce((best, date, i) => (date > dates[best] ? i : best), 0);
    const swipe_info = outputs.map((o, i) => timing(raw.outputs[i], o.createdAt));
    return {
      name,
      is_user: false,
      mes: outputs[swipe_id].text,
      ...swipe_info[swipe_id],
      swipe_id,
      swipes: outputs.map((o) => o.text),
      swipe_info,
    };
  }
  function metadata(s, bg, unassigned) {
    return {
      integrity: crypto.randomUUID(),
      scenario: s.narrative,
      system_prompt: Byaf.toST(s.formattingInstructions),
      mes_example: s.exampleMessages.map((m) => '<START>\n' + Byaf.toST(m.text)).join('\n'),
      mes_examples_optional: s.canDeleteExampleMessages ?? false,
      byaf_model_settings: {
        model: s.model ?? '',
        temperature: s.temperature ?? 1.2,
        top_k: s.topK ?? 40,
        top_p: s.topP ?? 0.9,
        min_p: s.minP ?? 0.1,
        min_p_enabled: s.minPEnabled ?? true,
        repeat_penalty: s.repeatPenalty ?? 1.05,
        repeat_penalty_tokens: s.repeatLastN ?? 256,
        by_prompt_template: s.promptTemplate === undefined ? 'general' : s.promptTemplate,
        grammar: s.grammar ?? null,
      },
      chat_backgrounds: bg ? [bg, ...unassigned] : [...unassigned],
      custom_background: bg ? 'url("' + encodeURI(bg).replaceAll('#', '%23') + '")' : '',
    };
  }
  async function plan(doc, stem, userName) {
    const changes = new Map(),
      warnings = new Set(),
      reserved = new Set();
    let budget = CardCodec.limits.expanded,
      rows = 0;
    requireThat(
      typeof stem === 'string' &&
        !stem.includes('/') &&
        TavernIndex.allowed('characters/' + stem + '.png') &&
        TavernIndex.allowed('chats/' + stem + '/x.jsonl'),
      'Choose a valid character filename.'
    );
    if (!Byaf.is(doc)) return { changes, chat: '', warnings: [] };
    const ws = Byaf.workspace(doc);
    // Reuse the verified host date and macro conversion. This code emits
    // native rows directly, so it never needs to rearrange speakers.
    const ready = ByafHost.prepare(ws);
    const name = doc.card.data.name;
    const user = typeof userName === 'string' && userName.trim() ? userName : 'User';
    requireThat(
      typeof name === 'string' &&
        name.trim() &&
        utf8.encode(name).length <= 16384 &&
        utf8.encode(user).length <= 16384,
      'Check the speaker names before saving.'
    );
    function reserve(folder, title, ext, fallback) {
      const base = safeName(title, fallback);
      let label = base,
        p = folder + label + '.' + ext;
      for (let i = 2; reserved.has(key(p)); i++) {
        label = base + ' ' + i;
        p = folder + label + '.' + ext;
      }
      requireThat(TavernIndex.allowed(p), 'Unsupported SillyTavern filename. Check the character name.');
      if (title && title !== label && !folder.startsWith('user/images/'))
        warnings.add('Some names were adjusted to create unique, safe filenames.');
      reserved.add(key(p));
      return { path: p, label };
    }
    function put(p, b) {
      requireThat(
        !changes.has(p) &&
          b instanceof Uint8Array &&
          b.length > 0 &&
          b.length <= CardCodec.limits.entry &&
          (budget -= b.length) >= 0,
        'Story files exceed 64 MiB per file or 128 MiB total.'
      );
      changes.set(p, b);
    }
    const files = ready.files;
    const used = new Set(['manifest.json', ...ws.manifest.characters, ...ws.manifest.scenarios]);
    const pictures = new Map(),
      unused = [];
    let portraits = 0;
    function image(path, portrait, label) {
      const bytes = files.get(path);
      requireThat(bytes, 'A scene image is missing from this archive.');
      const ext = CardIO.extension(bytes);
      requireThat(['jpg', 'png', 'webp', 'gif'].includes(ext), 'Use PNG, JPEG, WebP or GIF story images.');
      if (ext === 'png') CardCodec.readPng(bytes);
      const folder = portrait ? 'characters/' + stem + '/' : 'user/images/' + stem + '/';
      const dest = reserve(folder, label, ext, portrait ? 'Portrait' : 'Quill background').path;
      if (portrait) requireThat(++portraits <= 511, 'The native gallery exceeds 511 additional portraits.');
      put(dest, bytes);
      used.add(path);
      return dest;
    }
    for (const [i, img] of ready.character.images.entries()) {
      const path = Byaf.imagePath(ready, img);
      const bytes = files.get(path);
      requireThat(bytes, 'The character is missing an image.');
      if (i === 0 && CardIO.extension(bytes) === 'png') used.add(path);
      else image(path, true, i ? img.label : 'Original portrait');
    }
    for (const s of ready.scenarios) {
      const p = s.backgroundImage;
      if (p && !pictures.has(p)) pictures.set(p, image(p, false, 'Quill background'));
    }
    // A background the author previously replaced may still be in the
    // archive. Keep it in the first chat's picker, without activating it.
    for (const [p, b] of files) {
      if (used.has(p)) continue;
      if (!CardIO.extension(b)) {
        warnings.add(
          'Some extra archive files have no SillyTavern equivalent. Keep the original BYAF or CHARX.'
        );
        continue;
      }
      if (p.startsWith('characters/'))
        image(
          p,
          true,
          p
            .split('/')
            .at(-1)
            .replace(/\.[^.]+$/, '')
        );
      else unused.push(image(p, false, 'Quill background'));
    }
    let chat = '';
    for (const [i, s] of ready.scenarios.entries()) {
      const raw = ws.scenarios[i];
      const { label, path } = reserve(
        'chats/' + stem + '/',
        s.title.replace(/\.jsonl$/i, ''),
        'jsonl',
        'Scenario'
      );
      if (i === 0) chat = label;
      if (raw.title !== label)
        warnings.add('Blank, repeated or unsafe scenario titles were given distinct filenames.');
      const lines = [];
      let size = 0;
      function append(value) {
        const line = JSON.stringify(value);
        Cards.parse(line);
        size += utf8.encode(line).length + Number(lines.length > 0);
        requireThat(
          ++rows <= 250000 && size <= Math.min(budget, CardCodec.limits.entry),
          'The conversations exceed the supported row or byte limit.'
        );
        lines.push(line);
      }
      const details = metadata(s, pictures.get(s.backgroundImage), i === 0 ? unused : []);
      if (raw.title !== undefined && raw.title !== label) details.quill_byaf = { title: raw.title };
      append({ user_name: 'unused', character_name: 'unused', chat_metadata: details });
      if (s.firstMessages.length) {
        const original = raw.firstMessages[0];
        const sent = [
          original.createdAt,
          s.messages[0]?.createdAt,
          ws.manifest.createdAt,
          ws.character.createdAt,
        ]
          .map(time)
          .find(Number.isFinite);
        append({
          name,
          is_user: false,
          mes: s.firstMessages[0].text,
          ...timing(original, sent ?? Date.now()),
        });
      }
      for (const [j, m] of s.messages.entries()) {
        const original = raw.messages[j];
        if (m.type === 'human')
          append({ name: user, is_user: true, mes: m.text, ...timing(original, m.createdAt) });
        else append(reply(m, original, name));
      }
      put(path, utf8.encode(lines.join('\n')));
    }
    return { changes, chat, warnings: [...warnings] };
  }
  globalThis.TavernStories = Object.freeze({ plan });
})();
