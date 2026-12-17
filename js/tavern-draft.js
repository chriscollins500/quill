// An editable projection of one character, distinct from the original profile snapshot.
(() => {
  'use strict';
  const exampleText = (text, id) =>
    text
      .split(/<START>\s*/i)
      .filter((t) => t.trim())
      .map((t) => ({ text: t.trim(), characterID: id }));
  function timestamp(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const ms = typeof value === 'number' || /^-?\d+$/.test(value) ? Number(value) : Date.parse(value);
    return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;
  }
  function conversation(row, warnings) {
    if (typeof row.mes !== 'string')
      throw Error('A chat contains a non-text turn. Use the profile backup for its original data.');
    const sent = timestamp(row.send_date);
    if (!sent)
      warnings.add(
        'Some turns lack a readable timestamp. Those dates are shown as unknown in the source and use the Unix epoch in this editable copy.'
      );
    const createdAt = sent || new Date(0).toISOString();
    if (row.is_user)
      return {
        type: 'human',
        text: row.mes,
        createdAt,
        updatedAt: timestamp(row.extra?.quill_byaf?.updatedAt) ?? createdAt,
      };
    if (row.is_system)
      warnings.add(
        'System notices are labeled in the editable conversation. The native backup preserves message roles.'
      );
    const choices = Array.isArray(row.swipes) ? row.swipes.slice() : [];
    if (!choices.every((t) => typeof t === 'string'))
      throw Error('Unsupported chat alternatives. Choose the original profile backup.');
    let selected =
      Number.isInteger(row.swipe_id) && choices[row.swipe_id] === row.mes
        ? row.swipe_id
        : choices.indexOf(row.mes);
    if (selected === -1) {
      selected = choices.length;
      choices.push(row.mes);
    }
    const outputs = choices.map((text, i) => {
      const info = row.swipe_info?.[i];
      const at = timestamp(info?.send_date) || createdAt;
      const dates = info?.extra?.quill_byaf;
      return {
        text: (row.is_system ? '[System] ' : '') + text,
        createdAt: at,
        updatedAt: timestamp(dates?.updatedAt) ?? at,
        activeTimestamp: timestamp(dates?.activeTimestamp),
      };
    });
    // BYAF selects the newest date. A later choice in SillyTavern takes
    // priority over the archived selection, even with identical replies.
    if (
      outputs.some((o) => !o.activeTimestamp) ||
      outputs.reduce(
        (best, o, i) =>
          Date.parse(o.activeTimestamp) > Date.parse(outputs[best].activeTimestamp) ? i : best,
        0
      ) !== selected
    ) {
      const newest = Math.max(-8640000000000000 + 1, Date.parse(createdAt));
      outputs.forEach((o, i) => {
        o.activeTimestamp = new Date(newest - Number(i !== selected)).toISOString();
      });
    }
    return { type: 'ai', outputs };
  }
  async function open(source, path, nextId = () => crypto.randomUUID()) {
    if (!/^characters\/[^/]+\.png$/i.test(path) || !source.paths.includes(path))
      throw Error('Choose a character in this profile.');
    const original = await CardIO.open(await source.read(path), path);
    const scenes = await TavernIndex.scenes(source, path),
      gallery = await TavernIndex.gallery(source, path);
    if (!scenes.length && !gallery.length) return original;
    if (scenes.length > 512 || gallery.length > 511)
      throw Error('This exceeds the scene editor limits. Choose Card only or a profile backup.');
    // Keep the PNG's attachments in the file map, not a second time inside
    // the projected cover. This also lets an embedded main image match its
    // own cover by bytes when reopening a native CHARX import.
    if (original.files.size) original.portrait = CardIO.clean(original.portrait);
    const ws = Byaf.workspace(original, nextId),
      id = ws.character.id;
    const embedded = ws.character.images.slice(1);
    const warnings = new Set([
      'This draft is an editable copy. Keep a SillyTavern backup for groups, raw chat metadata, linked files and exact dates.',
    ]);
    if (scenes.some((s) => s.missingBackgrounds?.length))
      warnings.add(
        'One or more background references could not be found. Review the backup list for missing files.'
      );
    if (scenes.some((s) => s.backgrounds.length > 1))
      warnings.add(
        'Backyard supports one active background per scenario. Additional available pictures remain in the background picker.'
      );
    let size = [...ws.files.values()].reduce((n, b) => n + b.length, 0);
    const imagePaths = new Map();
    async function image(p, portrait) {
      if (imagePaths.has(p)) return imagePaths.get(p);
      const length = source.size(p);
      if (length > CardCodec.limits.entry || (size += length) > CardCodec.limits.expanded)
        throw Error('Artwork exceeds the draft size limit. Choose a profile backup.');
      let bytes = await source.read(p);
      const ext = CardIO.extension(bytes);
      if (ext === 'png') {
        const png = CardCodec.readPng(bytes);
        if (png.card || png.files.size) {
          bytes = CardIO.clean(bytes);
          warnings.add(
            'An extra image contained embedded card data. Quill kept the pixels in this draft. Native backups keep the original files.'
          );
        }
      }
      if (!['png', 'jpg', 'webp', 'gif'].includes(ext))
        throw Error('Unsupported picture ' + p + '. Choose a backup to retain the original.');
      const key = nextId() + '.' + ext;
      let target = 'backgrounds/' + key;
      if (portrait) {
        const img = {
          path: 'images/' + key,
          label: p
            .split('/')
            .at(-1)
            .replace(/\.[^.]+$/, ''),
        };
        // An embedded sprite can also be present in the native gallery.
        // Match each projected copy at most once. Identical artwork with
        // another label or in a second folder is still a separate image.
        const prior = embedded.findIndex((i) => {
          const label = i.label.toLowerCase();
          const native = label
            .replace(/\.(?:png|jpe?g|webp|gif)$/, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
          return (
            (label === img.label.toLowerCase() || native === img.label) &&
            Byaf.equal(ws.files.get(Byaf.imagePath(ws, i)), bytes)
          );
        });
        if (prior !== -1) {
          const previous = Byaf.imagePath(ws, embedded.splice(prior, 1)[0]);
          imagePaths.set(p, previous);
          size -= length;
          return previous;
        }
        target = Byaf.imagePath(ws, img);
        ws.character.images.push(img);
      }
      imagePaths.set(p, target);
      ws.files.set(target, bytes);
      return target;
    }
    for (const path of gallery) await image(path, true);
    if (scenes.length) {
      const template = ws.scenarios[0];
      ws.scenarios = [];
      ws.manifest.scenarios = [];
      for (const scene of scenes) {
        const rows = scene.rows.slice();
        const header = rows.length && !Object.hasOwn(rows[0], 'mes') ? rows.shift() : {};
        const meta = header.chat_metadata || {},
          options = meta.byaf_model_settings || {};
        // Only replace top-level fields. Materialization separates shared
        // defaults under the archive byte budget before the user can edit.
        const next = { ...template, title: scene.title, firstMessages: [], messages: [] };
        delete next.backgroundImage;
        if (typeof meta.scenario === 'string') next.narrative = meta.scenario;
        if (typeof meta.system_prompt === 'string') next.formattingInstructions = meta.system_prompt;
        if (typeof meta.mes_example === 'string') next.exampleMessages = exampleText(meta.mes_example, id);
        if (typeof meta.mes_examples_optional === 'boolean')
          next.canDeleteExampleMessages = meta.mes_examples_optional;
        for (const [key, from] of Object.entries({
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
        })) {
          if (Object.hasOwn(options, from)) next[key] = options[from];
        }
        const first = rows[0];
        if (
          first &&
          !first.is_user &&
          !first.is_system &&
          !first.swipe_info?.[0]?.extra?.quill_byaf &&
          typeof first.mes === 'string' &&
          (!first.swipes?.length || (first.swipes.length === 1 && first.swipes[0] === first.mes))
        ) {
          const opening = { characterID: id, text: rows.shift().mes };
          const dates = first.extra?.quill_byaf;
          if (dates) {
            for (const field of ['createdAt', 'updatedAt', 'activeTimestamp']) {
              const value = timestamp(dates[field]);
              if (value) opening[field] = value;
            }
          }
          next.firstMessages = [opening];
        }
        next.messages = rows.map((row) => conversation(row, warnings));
        for (const p of scene.backgrounds) {
          const ref = await image(p, false);
          // A cleared lock still has a gallery of previous backgrounds.
          if (meta.custom_background !== '') next.backgroundImage ??= ref;
        }
        ws.scenarios.push(next);
        ws.manifest.scenarios.push('scenarios/' + nextId() + '.json');
      }
    }
    const doc = await Byaf.apply(original, ws, { preserveProfile: !!scenes.length });
    doc.migration = {
      label: 'SillyTavern',
      legacy: true,
      changes: [
        ...CardIO.importChanges(original.raw),
        'Opened ' +
          scenes.length +
          ' solo chat(s) and ' +
          gallery.length +
          ' additional portrait(s). The card defaults remain separate from saved chat overrides.',
      ],
      warnings: [...warnings],
    };
    return doc;
  }
  globalThis.TavernDraft = Object.freeze({ open });
})();
