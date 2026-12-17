// Review the actual import result. Report field names from the schema, never
// pasted prose, third-party keys, external URLs or the contents of scripts.
(() => {
  'use strict';
  const { Cards } = globalThis;
  const schema = Cards.schema.properties.data;
  const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const has = (obj, k) => object(obj) && Object.hasOwn(obj, k);
  const numeric = (x) => (typeof x === 'number' || typeof x === 'string' ? Number(x) : NaN);
  const labels = {
    first_mes: 'first message',
    mes_example: 'example dialogue',
    fav: 'favorite',
    world: 'World Info',
    character_book: 'lorebook',
    creator_notes_multilingual: 'translated creator notes',
    creation_date: 'creation time',
    modification_date: 'modification time',
  };
  const labelOf = (key) => labels[key] || key.replaceAll('_', ' ');
  // Compare only keys in the older copy. Extra fields in the authoritative
  // copy are additions, not conflicts. An array is one indivisible value.
  function disagrees(older, newer, exact = false) {
    if (older === newer) return false;
    if (object(older) && object(newer))
      return (
        (exact && Object.keys(older).length !== Object.keys(newer).length) ||
        Object.keys(older).some((key) => !has(newer, key) || disagrees(older[key], newer[key], exact))
      );
    if (Array.isArray(older) && Array.isArray(newer))
      return older.length !== newer.length || older.some((x, i) => disagrees(x, newer[i], true));
    return true;
  }
  function inspect(raw, card = Cards.normalize(raw)) {
    if (globalThis.Byaf?.source(raw))
      return {
        label: 'Backyard BYAF v1',
        legacy: true,
        changes: [
          'The first scenario fills the V3 card. Other openings appear as alternate greetings.',
          'All native scenarios, images, model settings and chat histories travel with BYAF and CHARX.',
        ],
        warnings: [
          'Review private conversations before sharing. Use SillyTavern BYAF on a fresh import to create scenario chats.',
        ],
      };
    const flat = !object(raw.data);
    const data = flat ? raw : raw.data;
    const now = card.data;
    const wrapped = globalThis.CardIO?.isV2Wrapper?.(raw, card);
    const old = raw.spec !== 'chara_card_v3' || flat || wrapped;
    const gradio =
      !has(data, 'name') && !has(raw, 'name') && (has(data, 'char_name') || has(raw, 'char_name'));
    const source = gradio
      ? 'Pygmalion / Gradio'
      : raw.spec === 'chara_card_v2'
        ? 'Character Card V2'
        : raw.spec === 'chara_card_v3'
          ? 'Character Card V3'
          : flat || raw.spec === 'chara_card_v1'
            ? 'Tavern V1'
            : 'Unversioned card';
    const changes = globalThis.CardIO?.importChanges?.(raw) ?? [],
      warnings = [];
    const yaml = globalThis.LegacyYaml?.isSource(raw);
    if (yaml) changes.push('Mapped YAML context to Description and greeting to First message.');
    if (wrapped)
      changes.push('Recovered V2 settings because both PNG records match apart from the V3 header.');
    const conflicts = new Set(),
      copied = [],
      mapped = [],
      empty = [];
    const prior = (key) => (has(data, key) ? data[key] : raw[key]);
    const supplied = (key) => has(data, key) || has(raw, key);
    if (!flat) {
      for (const key of Object.keys(schema.properties)) {
        if (!has(raw, key)) continue;
        if (!has(data, key)) copied.push(labelOf(key));
        else if (disagrees(raw[key], data[key])) {
          if (object(raw[key]) && object(data[key]) && !disagrees(raw[key], now[key]))
            copied.push(labelOf(key));
          else conflicts.add(labelOf(key));
        }
      }
    }
    for (const [alias, key] of Object.entries(Cards.aliases)) {
      if (!supplied(alias)) continue;
      if (!supplied(key)) mapped.push(labelOf(key));
      if ([raw[alias], data[alias]].some((value) => value != null && value !== now[key]))
        conflicts.add(labelOf(key));
    }
    for (const key of Object.keys(schema.properties)) {
      if (supplied(key) && prior(key) === null && now[key] !== null) empty.push(labelOf(key));
    }
    if (mapped.length) changes.push('Recovered ' + mapped.join(', ') + ' from older field names.');
    if (copied.length) changes.push('Filled missing data from the flat copy for ' + copied.join(', ') + '.');
    if (empty.length) changes.push('Used defaults for empty fields including ' + empty.join(', ') + '.');
    if (typeof prior('character_version') === 'number')
      changes.push('Converted the character version to text.');
    if (typeof prior('tags') === 'string') changes.push('Split comma-separated tags into a list.');
    if (typeof prior('alternate_greetings') === 'string')
      changes.push('Kept a single alternate greeting as a list.');
    const missing = schema.required.filter((k) => !supplied(k) && !mapped.includes(labelOf(k)));
    if (missing.includes('group_only_greetings'))
      changes.push('Added an empty list for group-only greetings.');
    if (missing.some((k) => k !== 'group_only_greetings'))
      changes.push('Filled missing required fields with empty values and SillyTavern defaults.');
    const ex = now.extensions;
    const oldControls = old ? (flat ? [raw] : [data, raw]) : [raw];
    const oldEx = prior('extensions');
    const depth = ex.depth_prompt;
    const controls = [];
    for (const k of ['talkativeness', 'world', 'fav']) {
      for (const from of oldControls) {
        if (!has(from, k) || (k === 'world' && (!old || typeof from[k] !== 'string'))) continue;
        const v =
          k === 'talkativeness' ? numeric(from[k]) : k === 'fav' ? [true, 'true'].includes(from[k]) : from[k];
        if (v !== ex[k]) conflicts.add(labelOf(k));
        else if (!has(oldEx, k) && !controls.includes(labelOf(k))) controls.push(labelOf(k));
      }
    }
    const depthAliases = oldControls.some(
      (v) =>
        ['depth_prompt_depth', 'depth_prompt_role', 'depth_prompt_prompt'].some((k) => has(v, k)) ||
        (old && object(v.depth_prompt) && !has(now, 'depth_prompt'))
    );
    if (depthAliases) {
      controls.push('depth prompt');
      for (const key of ['prompt', 'depth', 'role']) {
        for (const from of oldControls) {
          for (const value of [from['depth_prompt_' + key], old ? from.depth_prompt?.[key] : undefined]) {
            if (value != null && (key === 'depth' ? numeric(value) : value) !== depth[key])
              conflicts.add('depth prompt');
          }
        }
      }
    }
    if (controls.length) changes.push('Mapped older SillyTavern controls for ' + controls.join(', ') + '.');
    if (typeof oldEx?.talkativeness === 'string' || typeof oldEx?.depth_prompt?.depth === 'string')
      changes.push('Converted numeric control values from text.');
    if (has(oldEx, 'fav') && typeof oldEx.fav !== 'boolean')
      changes.push('Normalized the local favorite setting.');
    if (conflicts.size)
      warnings.push(
        'Conflicting copies of ' +
          [...conflicts].join(', ') +
          '. The current card fields take priority. Check these before sharing.'
      );
    if (ex.world)
      warnings.push('Check the linked World Info name. The matching book must exist in SillyTavern.');
    const entries = prior('character_book')?.entries;
    if (Array.isArray(entries)) {
      if (!object(prior('character_book').extensions))
        changes.push('Added the missing lorebook extensions object.');
      const count = entries.filter(
        (entry) =>
          !object(entry.extensions) ||
          entry.use_regex == null ||
          (entry.position === undefined && entry.extensions.position != null) ||
          (entry.case_sensitive != null && entry.extensions.case_sensitive === undefined)
      ).length;
      if (count)
        changes.push('Updated lorebook defaults on ' + count + (count === 1 ? ' entry.' : ' entries.'));
    }
    const scripts =
      oldEx?.regex_scripts ??
      (has(data, 'extensions') && !object(oldEx) ? undefined : raw.extensions?.regex_scripts);
    if (Array.isArray(scripts)) {
      const fixed = scripts.filter(
        (v, i) => !v.id || disagrees(v, ex.regex_scripts[i]) || v.disabled == null
      );
      if (fixed.length)
        changes.push(
          'Updated legacy script IDs, flags or missing settings on ' +
            fixed.length +
            (fixed.length === 1 ? ' rule.' : ' rules.')
        );
      const off = scripts.filter(
        (v, i) => v.disabled !== true && ex.regex_scripts[i].disabled === true
      ).length;
      if (off)
        warnings.push(
          'Quill disabled ' +
            off +
            ' incomplete regex ' +
            (off === 1 ? 'rule' : 'rules') +
            '. Review the missing settings before enabling.'
        );
      else if (scripts.length)
        warnings.push('Check embedded regex scripts before granting them permission in SillyTavern.');
    }
    const legacy = old || raw.spec_version !== '3.0' || changes.length > 0 || conflicts.size > 0;
    if (legacy) changes.unshift('Prepared a Character Card V3.0 draft. PNG export includes a V2 fallback.');
    if (
      ['chat', 'avatar', 'json_data', 'create_date', 'shallow'].some((k) => has(raw, k) && raw[k] !== 'none')
    )
      changes.push('Removed local chat, avatar or session metadata from the export.');
    if (ex.fav) changes.push('Kept the favorite flag local to this draft.');
    if (!now.name.trim()) warnings.push('Give the character a name before export.');
    if (!now.first_mes.trim())
      warnings.push('Add a first message so the character can start the conversation.');
    return {
      label: yaml
        ? 'Legacy YAML'
        : legacy && source === 'Character Card V3'
          ? missing.length
            ? 'Incomplete V3'
            : 'V3 with legacy fields'
          : source,
      legacy,
      changes,
      warnings,
    };
  }
  globalThis.Upgrade = Object.freeze({ inspect });
})();
