// Inspect bytes from the same serializer used by quick download. Never substitute
// a smaller share copy for a normal export, or treat a history-free archive as public.
(() => {
  'use strict';
  const profileKeys = [
    'name',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'creator',
    'character_version',
  ];
  const filenames = {
    png: '.png',
    profile: ' - profile.png',
    charx: '.charx',
    byaf: '.byaf',
    stbyaf: ' - SillyTavern.byaf',
    json: '.json',
    v2: '-v2.json',
  };

  async function prepare(source, format, history, base, { neutral, raster }) {
    const profile = format === 'profile';
    const type = profile ? 'png' : format;
    const draft = { ...source };
    if (profile) {
      // Start from new defaults. A blacklist would miss data in arbitrary extensions,
      // top-level keys, custom asset blobs, or an old card embedded in the portrait.
      const card = Cards.blank();
      for (const key of profileKeys) card.data[key] = source.card.data[key] ?? '';
      card.data.creation_date = card.data.modification_date = 0;
      draft.card = card;
      draft.files = new Map();
      draft.portrait = await raster(source.portrait ?? neutral);
      history = 'include';
    }
    const main = CardIO.mainOf(draft.card.data.assets);
    if (!Byaf.is(draft) && (type === 'png' || !main || main.uri === 'ccdefault:')) draft.portrait ??= neutral;
    if (type === 'png' && CardIO.extension(draft.portrait) !== 'png')
      draft.portrait = await raster(draft.portrait);
    const bytes = await CardIO.export(draft, type, { history });
    const name = base + (history === 'omit' ? ' - no history' : '') + filenames[format];
    const mime =
      type === 'png' ? 'image/png' : ['json', 'v2'].includes(type) ? 'application/json' : 'application/zip';
    return { name, bytes, mime, format, history };
  }

  // Keep paths and field names separate from values. Reviewers only see
  // actual writing when they explicitly expand the profile text.
  function compare(source, result, equal) {
    const kept = [],
      changed = [],
      omitted = [],
      added = [];
    for (const [key, value] of source) {
      if (!result.has(key)) omitted.push(key);
      else if (equal(value, result.get(key))) kept.push(key);
      else changed.push(key);
    }
    for (const key of result.keys()) if (!source.has(key)) added.push(key);
    return { kept, changed, omitted, added };
  }
  function fields(card) {
    const entries = Object.entries(card.data).filter(([key]) => key !== 'extensions');
    for (const [key, value] of Object.entries(card.data.extensions || {}))
      entries.push(['extensions.' + key, value]);
    const mirrored = [
      'data',
      'spec',
      'spec_version',
      'name',
      'description',
      'personality',
      'scenario',
      'first_mes',
      'mes_example',
      'creatorcomment',
      'fav',
      'tags',
      'avatar',
      'talkativeness',
    ];
    for (const [key, value] of Object.entries(card))
      if (!mirrored.includes(key)) entries.push(['root.' + key, value]);
    return new Map(entries);
  }
  function inventory(doc) {
    const ws = Byaf.is(doc) ? Byaf.workspace(doc) : null;
    const scenes = ws?.scenarios || [];
    const separate = Byaf.nativeChats(doc);
    const assets = doc.card.data.assets || [];
    const embedded = (a) => doc.files.has(CardIO.pathOf(a)) || /^data:image\//i.test(a.uri);
    const main = CardIO.mainOf(assets);
    const portraits = ws
      ? ws.character.images.length
      : Number(!!doc.portrait) + assets.filter((a) => a !== main && a.type === 'icon' && embedded(a)).length;
    const backgrounds = ws
      ? scenes.filter((s) => s.backgroundImage).length
      : assets.filter((a) => a.type === 'background' && embedded(a)).length;
    const messages = scenes.reduce(
      (n, s) => n + s.messages.length + (separate ? s.firstMessages.length : 0),
      0
    );
    const alternatives = scenes.reduce(
      (n, s) => n + s.messages.reduce((m, t) => m + Math.max(0, (t.outputs?.length || 0) - 1), 0),
      0
    );
    return { portraits, backgrounds, scenarios: scenes.length, messages, alternatives };
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function fieldChanges(before, card, profile) {
    const diff = compare(before, fields(card), same);
    // Required blank fields still exist on the wire. A writer needs to know
    // that their original contents are gone, even if the key survives.
    diff.reset = diff.changed.filter(
      (key) => key === 'extensions.fav' || (profile && !profileKeys.includes(key))
    );
    diff.changed = diff.changed.filter((key) => !diff.reset.includes(key));
    return diff;
  }
  async function inspect(source, file) {
    const reopened = await CardIO.open(file.bytes, file.name);
    // Use the wire JSON for V2. Normalizing it adds empty V3 fields back.
    const actual = reopened.raw;
    const before = fields(source.card);
    const report = {
      counts: inventory(reopened),
      fields: fieldChanges(before, actual, file.format === 'profile'),
      files: compare(source.files, reopened.files, Byaf.equal),
      portrait: !reopened.portrait
        ? 'No portrait file'
        : !source.portrait
          ? 'Default cover'
          : Byaf.equal(source.portrait, reopened.portrait)
            ? 'Original portrait'
            : 'Converted portrait',
      notes: [],
    };
    if (file.mime === 'image/png') {
      const { legacy } = CardCodec.readPng(file.bytes, { verifyExport: true });
      report.fallback = fieldChanges(before, legacy, file.format === 'profile');
      report.notes.push('The main card uses V3. Older readers use the V2 copy inside this PNG.');
    }
    if (file.format === 'profile') {
      report.profile = profileKeys.filter((key) => actual.data[key]).map((key) => [key, actual.data[key]]);
      report.notes.push(
        'Only the listed profile text and a still portrait travel with this copy. Check the text and image for personal details.'
      );
    } else {
      if (file.format === 'byaf' || file.format === 'stbyaf') {
        report.notes.push(
          'Backyard stores scenarios separately. SillyTavern uses the first for the card. Quill restores extra card data when you reopen the archive.'
        );
        report.notes.push(...Byaf.transferNotes(source.card));
        const known = Cards.schema.properties.data.properties.extensions.properties;
        const custom = Object.keys(actual.data.extensions).filter((key) => !Object.hasOwn(known, key));
        if (custom.length)
          report.notes.push(
            'Quill restores these custom extensions from its companion data. SillyTavern skips them on BYAF import. ' +
              custom.join(' · ')
          );
        if (file.format === 'stbyaf')
          report.notes.push(
            'The SillyTavern variant adapts titles and message dates for import. Quill restores the source records.'
          );
      }
      if (file.format === 'v2' || file.format === 'json')
        report.notes.push(...Cards.exportNotes(source.card, file.format));
      if (Byaf.is(reopened)) {
        report.notes.push(
          file.history === 'omit'
            ? 'Saved turns and their replies are excluded. Scenario text, titles, greetings and files can still contain private information.'
            : 'This archive can contain personal conversations, unused replies and extra files.'
        );
      }
      report.notes.push(
        'Review notes, prompts, extensions and filenames before sharing. Favorites reset on export.'
      );
    }
    return report;
  }

  function reviewList(title, diff) {
    const { el, note } = UI;
    const details = el('details', '', el('summary', '', title));
    for (const [key, name] of [
      ['kept', 'Unchanged'],
      ['changed', 'Converted or updated'],
      ['reset', 'Cleared or reset to defaults'],
      ['omitted', 'Left out'],
      ['added', 'Added'],
    ]) {
      if (!diff[key]?.length) continue;
      details.append(el('strong', '', name + ' (' + diff[key].length + ')'), note(diff[key].join(' · ')));
    }
    return details;
  }
  function render(report, file) {
    const { el, note, fmt } = UI;
    const { portraits, backgrounds, scenarios, messages, alternatives } = report.counts;
    const totals = [
      [portraits, 'portrait'],
      [backgrounds, 'background'],
      [scenarios, 'archive scenario'],
      [messages, 'saved message'],
      [alternatives, 'alternate reply', 'alternate replies'],
    ];
    const result = el(
      'div',
      'export-result',
      el('b', '', file.name),
      note(report.portrait + ' · ' + fmt(file.bytes.length) + ' bytes'),
      el(
        'p',
        'export-counts',
        totals.map(([n, s, p]) => fmt(n) + ' ' + (n === 1 ? s : p || s + 's')).join(' · ')
      ),
      ...report.notes.map(note)
    );
    if (report.profile) {
      const detail = el('details', '', el('summary', '', 'Check the included text'));
      for (const [key, value] of report.profile) detail.append(el('strong', '', key), el('p', 'note', value));
      result.append(detail);
    }
    result.append(reviewList('Card fields and extensions when reopened in Quill', report.fields));
    if (report.fallback) result.append(reviewList('V2 fallback fields', report.fallback));
    if (Object.values(report.files).some((keys) => keys.length))
      result.append(reviewList('Files when reopened in Quill', report.files));
    return result;
  }

  function panel({ source, include, prepareFile, current, save }) {
    const { el, note, row, select, button } = UI;
    const archive = Byaf.is(source);
    const formats = [
      ...(archive ? [] : [['png', 'PNG · full card']]),
      ['profile', 'PNG · profile only'],
      ['charx', 'CHARX · all files'],
      ['byaf', 'BYAF · Backyard'],
      ['stbyaf', 'BYAF · SillyTavern'],
      ...(archive
        ? []
        : [
            ['json', 'JSON · version 3'],
            ['v2', 'JSON · version 2'],
          ]),
    ];
    const picker = select('File to review', formats, formats[0][0]);
    const live = el('p', 'note');
    live.setAttribute('role', 'status');
    const body = el('div');
    let revision = 0;
    function reset() {
      revision++;
      body.replaceChildren();
      live.textContent =
        picker.value === 'profile'
          ? 'A separate copy with the main portrait and basic writing. No chats, alternate greetings, lore, scripts or extra files.'
          : archive && include.checked
            ? 'This download includes saved chats and alternate replies.'
            : '';
    }
    const check = button(
      'Inspect file',
      'eye',
      async () => {
        if (check.getAttribute('aria-disabled') === 'true') return;
        reset();
        const id = revision;
        live.textContent = 'Checking the file in memory…';
        check.setAttribute('aria-disabled', 'true');
        try {
          const file = await prepareFile(picker.value, include.checked ? 'include' : 'omit');
          if (id !== revision || !body.isConnected) return;
          const report = await inspect(source, file);
          if (id !== revision || !body.isConnected) return;
          if (!current()) throw Error('The draft changed. Reopen Export options.');
          const get = button(
            'Download reviewed file',
            'export',
            () => {
              if (!current() || revision !== id) throw Error('The draft changed. Review the file again.');
              save(file);
            },
            'primary'
          );
          body.replaceChildren(render(report, file), get);
          live.textContent = 'Reopened and checked. Review the contents below.';
        } catch (error) {
          if (id === revision && body.isConnected) live.textContent = error.message;
        } finally {
          check.removeAttribute('aria-disabled');
        }
      },
      'small'
    );
    const box = el(
      'details',
      'export-review',
      el('summary', '', 'Compare exports before downloading'),
      note(
        archive
          ? 'PNG keeps a single profile. CHARX and BYAF keep scenarios, alternate art and extra files. Use the chat setting above for both archives.'
          : 'PNG pairs your portrait with the card. CHARX carries extra files. BYAF maps the card into scenarios. JSON keeps card data only.'
      ),
      row(picker, check),
      live,
      body
    );
    picker.onchange = reset;
    include.addEventListener('change', reset);
    box.addEventListener('toggle', () => {
      if (!box.open) reset();
    });
    reset();
    return box;
  }
  globalThis.ExportReview = Object.freeze({ prepare, inspect, panel });
})();
