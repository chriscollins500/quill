// Card books use arrays. SillyTavern World Info uses a map keyed by UID.
(() => {
  'use strict';
  const {
    el,
    row,
    stack,
    grid,
    note,
    gap,
    button,
    mini,
    input,
    label,
    show,
    close,
    toast,
    attempt,
    download,
    fmt,
  } = globalThis.UI ?? {};
  const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  const pageSize = 8,
    views = new WeakMap();
  const positions = [
    'Before character',
    'After character',
    'Top of author’s note',
    'Bottom of author’s note',
    'At chat depth',
    'Before examples',
    'After examples',
    'Outlet',
  ];
  const options = (values) => values.map((name, i) => [i, name]);
  const inherit = [
    [null, 'Inherit'],
    [true, 'On'],
    [false, 'Off'],
  ];
  const defaults = {
    position: 0,
    exclude_recursion: false,
    display_index: 0,
    probability: 100,
    useProbability: true,
    depth: 4,
    selectiveLogic: 0,
    outlet_name: '',
    group: '',
    group_override: false,
    group_weight: 100,
    prevent_recursion: false,
    delay_until_recursion: false,
    scan_depth: null,
    match_whole_words: null,
    use_group_scoring: null,
    case_sensitive: null,
    automation_id: '',
    role: 0,
    vectorized: false,
    sticky: null,
    cooldown: null,
    delay: null,
    match_persona_description: false,
    match_character_description: false,
    match_character_personality: false,
    match_character_depth_prompt: false,
    match_scenario: false,
    match_creator_notes: false,
    triggers: [],
    ignore_budget: false,
  };
  const mappings = Object.keys(defaults).map((key) => [
    key,
    key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
  ]);
  const core = [
    'uid',
    'key',
    'keysecondary',
    'content',
    'comment',
    'constant',
    'selective',
    'order',
    'disable',
    'addMemo',
    'extensions',
  ];
  const nativeKeys = new Set([...core, ...mappings.map(([, key]) => key)]);
  const privateKey = 'quill_world_info';
  const toId = (value) =>
    /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : value;
  const positionOf = (e) => e.extensions.position ?? (e.position === 'before_char' ? 0 : 1);
  const fallbackPosition = (index) => (index === 0 ? 'before_char' : 'after_char');
  const titleOf = (e) =>
    e.comment?.trim() || e.name?.trim() || e.keys[0] || e.content.trim() || 'Untitled entry';
  const sizeLimit = 8 * 1024 * 1024;

  // Validate in isolation so an unfinished card name never blocks book editing.
  function checked(book) {
    if (!isObject(book) || !Array.isArray(book.entries))
      throw Error('Choose a lorebook with an entries array or a SillyTavern World Info file.');
    return Cards.normalize({ data: { name: 'Lorebook', character_book: book } }).data.character_book;
  }

  function fromWorld(data, name) {
    const original = isObject(data.originalData) ? data.originalData : {};
    if (data.extensions != null && !isObject(data.extensions))
      throw Error('World Info extensions must be an object.');
    const previous = new Map();
    if (Array.isArray(original.entries)) {
      original.entries.forEach((e, i) => {
        if (isObject(e)) previous.set(String(e.id ?? i), { entry: e, index: i });
      });
    }
    if (!isObject(data.entries)) throw Error('Expected a World Info entries object.');
    const pairs = Object.entries(data.entries);
    if (pairs.length > 10000) throw Error('Use a lorebook with at most 10,000 entries.');
    const ids = new Set();
    for (const [key, w] of pairs) {
      const id = w?.uid ?? key;
      if ((typeof id !== 'string' && !Number.isSafeInteger(id)) || ids.has(String(id)))
        throw Error('World Info needs unique, valid entry IDs.');
      ids.add(String(id));
      if (w?.extensions != null && !isObject(w.extensions))
        throw Error('Entry extensions must be an object.');
    }
    const prior = ([key, w]) => previous.get(String(w?.uid ?? key));
    if (previous.size) pairs.sort((a, b) => (prior(a)?.index ?? Infinity) - (prior(b)?.index ?? Infinity));
    const book = {
      ...original,
      name: data.name ?? original.name ?? name,
      extensions: { ...original.extensions, ...data.extensions },
      entries: [],
    };
    const extra = Object.fromEntries(
      Object.entries(data).filter(([k]) => !['name', 'entries', 'extensions', 'originalData'].includes(k))
    );
    if (Object.keys(extra).length) book.extensions[privateKey] = extra;
    for (const [key, w] of pairs) {
      if (!isObject(w) || !Array.isArray(w.key) || typeof w.content !== 'string')
        throw Error('World Info entry ' + key + ' needs a key array and text content.');
      const id = w.uid ?? toId(key),
        old = previous.get(String(id)),
        prev = old?.entry || {};
      if (old && isObject(prev.extensions)) {
        const projected = worldEntry(prev, old.index);
        // Preserve absent optional fields and string IDs when ST has not edited them.
        if (
          Object.keys(projected).every((k) => JSON.stringify(projected[k]) === JSON.stringify(w[k])) &&
          Object.keys(w).every((k) => Object.hasOwn(projected, k))
        ) {
          book.entries.push(prev);
          continue;
        }
      }
      const extensions = { ...prev.extensions, ...w.extensions };
      const custom = Object.fromEntries(Object.entries(w).filter(([k]) => !nativeKeys.has(k)));
      if (typeof w.addMemo === 'boolean' && w.addMemo !== !!w.comment) custom.addMemo = w.addMemo;
      if (Object.keys(custom).length) extensions[privateKey] = custom;
      else delete extensions[privateKey];
      const e = {
        ...prev,
        id,
        keys: w.key,
        secondary_keys: w.keysecondary ?? [],
        content: w.content,
        comment: w.comment ?? '',
        constant: w.constant ?? false,
        selective: w.selective ?? false,
        insertion_order: w.order ?? 100,
        enabled: !w.disable,
        use_regex: prev.use_regex ?? true,
        extensions,
      };
      // The ST entry is authoritative. originalData can predate changes made in ST.
      // Sparse native files default to probability off in ST's character exporter.
      extensions.useProbability = w.useProbability ?? false;
      for (const [k, native] of mappings) {
        if (!Object.hasOwn(w, native)) continue;
        const preserveNull = ['probability', 'group_weight', 'display_index', 'depth'].includes(k);
        extensions[k] = preserveNull ? w[native] : (w[native] ?? defaults[k]);
      }
      if (extensions.case_sensitive != null) e.case_sensitive = extensions.case_sensitive;
      else delete e.case_sensitive;
      e.position = fallbackPosition(extensions.position);
      book.entries.push(e);
    }
    return checked(book);
  }

  function importBook(text, name) {
    const value = Cards.parse(text);
    if (!isObject(value)) throw Error('Choose a lorebook JSON file.');
    if (value.spec === 'lorebook_v3') return checked(value.data);
    if (Array.isArray(value.entries)) return checked(value);
    return fromWorld(value, name);
  }

  const extras = (ext) => (isObject(ext[privateKey]) ? ext[privateKey] : {});
  const extensionsOf = (ext) => Object.fromEntries(Object.entries(ext).filter(([k]) => k !== privateKey));
  function worldEntry(e, index) {
    const uid = e.id ?? index,
      x = e.extensions;
    const w = {
      ...extras(x),
      uid,
      key: e.keys,
      keysecondary: e.secondary_keys ?? [],
      content: e.content,
      comment: e.comment ?? '',
      addMemo: extras(x).addMemo ?? !!e.comment,
      constant: e.constant ?? false,
      selective: e.selective ?? false,
      order: e.insertion_order,
      disable: !e.enabled,
      extensions: extensionsOf(x),
    };
    for (const [k, native] of mappings) w[native] = x[k] ?? defaults[k];
    w.position = positionOf(e);
    w.displayIndex = x.display_index ?? index;
    return w;
  }
  function toWorld(book) {
    const b = checked(book),
      entries = Object.create(null);
    b.entries.forEach((e, index) => {
      entries[e.id ?? index] = worldEntry(e, index);
    });
    return {
      ...extras(b.extensions),
      name: b.name,
      extensions: extensionsOf(b.extensions),
      entries,
      originalData: b,
    };
  }

  function saveBook(book, world) {
    const data = world ? toWorld(book) : { spec: 'lorebook_v3', data: checked(book) };
    const text = JSON.stringify(data, null, 2) + '\n';
    Cards.parse(text); // Confirm the complete export also meets the import limits.
    const bytes = new TextEncoder().encode(text);
    const base =
      (book.name || 'Lorebook')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
        .trim()
        .slice(0, 100) || 'Lorebook';
    download(bytes, base + (world ? '.json' : '.lorebook.json'), 'application/json');
    close();
  }

  // An entry without an ID inherits its index. Stabilize those IDs before a
  // deletion/reorder so a surviving entry cannot collide with an explicit ID.
  function stabilize(entries) {
    entries.forEach((e, i) => (e.id ??= i));
  }
  function nextId(entries) {
    const ids = new Set(entries.map((e, i) => String(e.id ?? i)));
    let i = 0;
    while (ids.has(String(i))) i++;
    return i;
  }

  // Ignore only an entry's own ID and the ordering of object keys. Nested
  // extension IDs, array order, flags and intentional whitespace distinguish entries.
  function entrySignature({ id, ...fields }) {
    return JSON.stringify(fields, (_, value) =>
      isObject(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, value[key]])
          )
        : value
    );
  }
  function mergeBooks(current, incoming, { includeDuplicates = false } = {}) {
    // checked returns a detached copy. Validate each side separately before
    // considering collisions, so a corrupt input can never hide behind a merge.
    const book = checked(current);
    const source = checked(incoming);
    const old = new Set(book.entries.map((e, i) => String(e.id ?? i)));
    const reserved = new Set(old);
    const seen = new Set(book.entries.map(entrySignature));
    const pending = [],
      remapped = [];
    let duplicates = 0,
      free = 0;
    source.entries.forEach((e, i) => {
      const key = entrySignature(e);
      if (seen.has(key)) {
        duplicates++;
        if (!includeDuplicates) return;
      }
      seen.add(key);
      // Stabilize source IDs before appending changes the implicit indices.
      e.id ??= i;
      reserved.add(String(e.id));
      pending.push(e);
    });
    if (book.entries.length + pending.length > 10000)
      throw Error('A merged book cannot exceed 10,000 entries.');
    for (const e of pending) {
      if (old.has(String(e.id))) {
        while (reserved.has(String(free))) free++;
        remapped.push({ from: e.id, to: free });
        e.id = free++;
      }
      book.entries.push(e);
    }
    Cards.parse(JSON.stringify(book));
    return { book, added: pending.length, duplicates, remapped };
  }
  function fresh(id) {
    return {
      id,
      comment: '',
      keys: [],
      secondary_keys: [],
      content: '',
      enabled: true,
      insertion_order: 100,
      constant: false,
      selective: true,
      use_regex: false,
      position: 'before_char',
      extensions: { position: 0 },
    };
  }

  function loreSection({ d, field, area, toggle, pick, change, refresh, details, jsonEdit }) {
    const book = d.character_book;
    const view = views.get(d) ?? { active: 0, page: 0, search: '' };
    views.set(d, view);
    const root = el('div', 'lore stacked');
    const linked = field(d.extensions, 'world', 'Linked World Info', 'Name of an existing SillyTavern book');
    const picker = el('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.hidden = true;
    picker.id = 'lore-import';
    root.append(picker);
    const load = button('Import lorebook', 'import', () => picker.click(), 'small');
    const setBook = (value, active) => {
      change(() => {
        if (value) d.character_book = value;
        else delete d.character_book;
      });
      if (active == null) views.delete(d);
      else views.set(d, { active, page: Math.floor(active / pageSize), search: '' });
      refresh();
    };
    const confirm = (title, message, action, apply) =>
      show(
        title,
        stack(
          note(message),
          row(
            gap(),
            button('Cancel', null, close),
            button(
              action,
              null,
              () => {
                apply();
                close();
              },
              'primary'
            )
          )
        )
      );
    let sequence = 0;
    picker.onchange = attempt(async () => {
      const request = ++sequence;
      const file = picker.files[0];
      picker.value = '';
      if (!file) return;
      if (file.size > sizeLimit) throw Error('Choose a JSON file up to 8 MiB.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      const current = () => request === sequence && root.isConnected && d.character_book === book;
      if (!current()) return;
      const value = importBook(text, file.name.replace(/\.json$/i, ''));
      const prior = JSON.stringify(book);
      const fits = (candidate) => Cards.parse(JSON.stringify({ data: { ...d, character_book: candidate } }));
      const commit = (plan) => {
        if (!current() || prior !== JSON.stringify(book))
          throw Error('The book changed. Choose the file again.');
        const candidate = plan?.book ?? value;
        fits(candidate);
        setBook(candidate, plan ? book.entries.length : undefined);
        close();
        const count = plan?.added ?? value.entries.length;
        toast('Imported ' + fmt(count) + (count === 1 ? ' lore entry.' : ' lore entries.'));
      };
      if (!book) return commit();

      let plan;
      const include = input('Include duplicates', '', '', 'checkbox');
      const duplicates = el('label', 'toggle', include, 'Include duplicates');
      const preview = stack();
      preview.setAttribute('aria-live', 'polite');
      const merge = button(
        'Merge entries',
        'plus',
        () => {
          if (plan?.added) commit(plan);
        },
        'primary'
      );
      function paint() {
        merge.disabled = true;
        preview.replaceChildren();
        try {
          plan = mergeBooks(book, value, { includeDuplicates: include.checked });
          fits(plan.book);
          const n = plan.remapped.length;
          preview.append(
            el(
              'strong',
              'wrap',
              fmt(plan.added) +
                ' to add · ' +
                fmt(plan.duplicates) +
                (plan.duplicates === 1 ? ' duplicate' : ' duplicates') +
                ' · ' +
                fmt(n) +
                (n === 1 ? ' ID change' : ' ID changes')
            )
          );
          if (n) {
            const sample = plan.remapped
              .slice(0, 12)
              .map(({ from, to }) => JSON.stringify(from) + ' → ' + to);
            if (n > sample.length) sample.push('and ' + fmt(n - sample.length) + ' more');
            preview.append(
              details(
                'ID changes',
                note(sample.join('   ·   ')),
                note('Existing IDs stay unchanged. Check any custom references to reassigned IDs.')
              )
            );
          }
          duplicates.hidden = !plan.duplicates;
          if (plan.duplicates)
            preview.append(
              note(
                'Duplicates match every entry field except ID. ' +
                  (include.checked ? 'All copies will be kept.' : 'Extra copies will be skipped.')
              )
            );
          merge.disabled = !plan.added;
        } catch (error) {
          plan = null;
          duplicates.hidden = !include.checked;
          preview.append(el('p', 'error', 'Cannot merge. ' + error.message));
        }
      }
      include.onchange = paint;
      paint();
      show(
        'Import lorebook',
        stack(
          el(
            'h3',
            '',
            '“' +
              (value.name || file.name) +
              '” · ' +
              fmt(value.entries.length) +
              (value.entries.length === 1 ? ' entry' : ' entries')
          ),
          el(
            'div',
            'group stacked',
            note('Add entries only. Keep your current book’s name, description, settings and extensions.'),
            preview,
            duplicates,
            merge
          ),
          note(
            'Replace removes all ' +
              fmt(book.entries.length) +
              ' existing entries and imports the entire book with its metadata. Either change can be undone.'
          ),
          row(
            button('Cancel', null, close),
            gap(),
            button('Replace lorebook', null, () => commit())
          )
        )
      );
    });
    const number = (o, key, title, hint = '') => field(o, key, title, String(hint), 'number');
    const add = button(
      'Add entry',
      'plus',
      () => {
        if (!book) {
          setBook({ name: d.name ? d.name + '’s lorebook' : '', extensions: {}, entries: [fresh(0)] });
          document.querySelector('.lore-entry[open] input')?.focus();
          return;
        }
        append(fresh(nextId(book.entries)));
      },
      'primary small'
    );
    if (!book) {
      root.append(
        el(
          'div',
          'group stacked',
          el('strong', null, 'Build a world around your character'),
          note('Add places, people or events. Each entry supplies context when its keywords appear in chat.'),
          row(add, load)
        ),
        linked,
        note('An external link only works when that book already exists in SillyTavern.')
      );
      return root;
    }
    const entries = book.entries;
    const editExtensions = (target, title) =>
      jsonEdit(title, target.extensions, (value) => {
        if (!isObject(value)) throw Error('Extensions must be a JSON object.');
        const candidate =
          target === book
            ? { ...book, extensions: value }
            : { entries: [{ ...target, extensions: value }], extensions: {} };
        checked(candidate);
        change(() => {
          target.extensions = value;
        });
        refresh();
      });
    const save = button(
      'Export lorebook',
      'export',
      () => {
        show(
          'Export lorebook',
          stack(
            button('SillyTavern World Info', 'export', () => saveBook(book, true), 'primary'),
            note('Import this JSON in SillyTavern’s World Info panel.'),
            button('Character Card V3 lorebook', 'export', () => saveBook(book, false)),
            note('A standalone lorebook_v3 JSON for compatible editors.')
          )
        );
      },
      'small'
    );
    const remove = mini('trash', 'Remove lorebook', () =>
      confirm(
        'Remove lorebook?',
        'Remove all ' +
          fmt(entries.length) +
          ' entries from this card. The linked World Info name stays unchanged.',
        'Remove lorebook',
        () => setBook(null)
      )
    );
    root.append(
      row(load, save, gap(), remove),
      field(book, 'name', 'Lorebook name', 'A world of your own'),
      details(
        'Lorebook settings',
        area(book, 'description', 'Book description', 'About this world', 2),
        grid(
          number(book, 'scan_depth', 'Scan depth', 'Messages'),
          number(book, 'token_budget', 'Token budget', 'Tokens')
        ),
        toggle(book, 'recursive_scanning', 'Recursive scanning'),
        note(
          'SillyTavern uses its own World Info scan and budget settings. Other clients may use these values.'
        ),
        linked,
        note('To activate the embedded book in SillyTavern, choose More → Import Card Lore.'),
        button('Book extensions', 'code', () => editExtensions(book, 'Book extensions'), 'small')
      )
    );

    const search = input('Search lore entries', view.search, 'Search names, keywords and content', 'search');
    const count = el('strong', 'lore-count');
    const list = el('div', 'lore-list stacked');
    const pager = row();
    const searchBox = label('Find an entry', search);
    root.append(row(count, gap(), add), searchBox, list, pager);

    function append(entry) {
      if (entries.length >= 10000) throw Error('The limit is 10,000 entries per book.');
      change(() => entries.push(entry));
      view.search = search.value = '';
      view.active = entries.length - 1;
      view.page = Math.floor(view.active / pageSize);
      renderList();
      const first = list.querySelector('details[open] input');
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: 'center' });
    }

    function editor(e, index) {
      const x = e.extensions;
      const clone = button(
        'Duplicate',
        'copy',
        () => {
          const copy = structuredClone(e);
          copy.comment = titleOf(e).slice(0, 80) + ' copy';
          copy.id = nextId(entries);
          delete copy.extensions.display_index;
          append(copy);
        },
        'small'
      );
      const del = mini('trash', 'Delete entry', () =>
        confirm(
          'Delete entry?',
          'Remove “' + titleOf(e).slice(0, 80) + '” from this book. This edit can be undone.',
          'Delete entry',
          () => {
            change(() => {
              stabilize(entries);
              entries.splice(index, 1);
            });
            view.active = Math.min(index, entries.length - 1);
            renderList();
          }
        )
      );
      // Setter pairs update the ST override and CC fallback in a single history edit.
      const mirrored = {
        get position() {
          return positionOf(e);
        },
        set position(v) {
          x.position = v;
          e.position = fallbackPosition(v);
        },
        get sensitive() {
          return x.case_sensitive === undefined ? (e.case_sensitive ?? null) : x.case_sensitive;
        },
        set sensitive(v) {
          x.case_sensitive = v;
          if (v == null) delete e.case_sensitive;
          else e.case_sensitive = v;
        },
        get id() {
          return e.id ?? index;
        },
        set id(v) {
          if (v === '') delete e.id;
          else e.id = toId(v);
        },
      };
      const extraScans = grid(
        ...[
          ['match_persona_description', 'Persona description'],
          ['match_character_description', 'Character description'],
          ['match_character_personality', 'Personality'],
          ['match_character_depth_prompt', 'Character’s note'],
          ['match_scenario', 'Scenario'],
          ['match_creator_notes', 'Creator notes'],
        ].map(([key, name]) => toggle(x, key, name))
      );
      const triggers = grid(
        ...['normal', 'continue', 'impersonate', 'swipe', 'regenerate', 'quiet'].map((key) => {
          const binding = {
            get active() {
              return x.triggers?.includes(key) ?? false;
            },
            set active(on) {
              const others = (x.triggers || []).filter((v) => v !== key);
              x.triggers = on ? [...others, key] : others;
            },
          };
          return toggle(binding, 'active', key[0].toUpperCase() + key.slice(1));
        })
      );
      const resettable = (obj, key, title, fallback) => {
        const ctrl = input(title, Number(obj[key] ?? fallback), String(fallback), 'number');
        ctrl.oninput = () =>
          change(() => {
            obj[key] = ctrl.value === '' ? fallback : Number(ctrl.value);
          }, ctrl);
        return label(title, ctrl);
      };
      // Character filters are native World Info settings. SillyTavern's card
      // importer does not apply them when activating an embedded book.
      const filter = () => extras(x).characterFilter;
      const setFilter = (patch) => {
        const current = isObject(filter()) ? filter() : {};
        const value = { names: [], tags: [], isExclude: false, ...current, ...patch };
        x[privateKey] = { ...extras(x), characterFilter: value };
      };
      const filters = {
        get names() {
          return Array.isArray(filter()?.names) ? filter().names : [];
        },
        set names(names) {
          setFilter({ names });
        },
        get tags() {
          return Array.isArray(filter()?.tags) ? filter().tags : [];
        },
        set tags(tags) {
          setFilter({ tags });
        },
        get exclude() {
          return !!filter()?.isExclude;
        },
        set exclude(isExclude) {
          setFilter({ isExclude });
        },
      };
      return stack(
        field(e, 'comment', 'Entry title', 'A short label for this memory'),
        row(
          toggle(e, 'enabled', 'Enabled', true),
          toggle(e, 'constant', 'Always active'),
          toggle(x, 'vectorized', 'Vectorized')
        ),
        field(e, 'keys', 'Primary keywords', 'One per line, including any commas', 'lines'),
        area(e, 'content', 'Content', 'What should the character remember?', 4),
        grid(
          pick(mirrored, 'position', 'Insert at', options(positions), 0),
          resettable(e, 'insertion_order', 'Insertion order', 100)
        ),
        details(
          'Matching rules',
          field(e, 'secondary_keys', 'Secondary keywords', 'One per line', 'lines'),
          grid(toggle(e, 'selective', 'Use secondary keywords'), toggle(e, 'use_regex', 'Regex keys in V3')),
          grid(
            pick(
              x,
              'selectiveLogic',
              'Secondary logic',
              options(['Any match', 'Not all match', 'None match', 'All match']),
              0
            ),
            number(x, 'scan_depth', 'Scan depth', 'Inherit')
          ),
          grid(
            pick(mirrored, 'sensitive', 'Case sensitive', inherit, null),
            pick(x, 'match_whole_words', 'Whole words', inherit, null)
          ),
          note('SillyTavern recognizes /pattern/flags directly in keywords.'),
          el('strong', null, 'Also scan'),
          extraScans
        ),
        details(
          'Placement & timing',
          grid(
            number(x, 'depth', 'Chat depth', 4),
            pick(x, 'role', 'Role', options(['System', 'User', 'Assistant']), 0)
          ),
          field(x, 'outlet_name', 'Outlet name', 'Used for outlet placement'),
          grid(
            number(x, 'probability', 'Probability (%)', 100),
            toggle(x, 'useProbability', 'Use probability', true)
          ),
          grid(number(x, 'sticky', 'Sticky turns', 0), number(x, 'cooldown', 'Cooldown turns', 0)),
          grid(number(x, 'delay', 'Delay turns', 0), toggle(x, 'ignore_budget', 'Ignore token budget')),
          el('strong', null, 'Generation triggers'),
          note('Leave all unchecked for any generation type.'),
          triggers
        ),
        details(
          'Groups & recursion',
          grid(field(x, 'group', 'Inclusion group'), number(x, 'group_weight', 'Group weight', 100)),
          grid(
            pick(x, 'use_group_scoring', 'Group scoring', inherit, null),
            toggle(x, 'group_override', 'Prioritize in group')
          ),
          grid(
            toggle(x, 'exclude_recursion', 'Exclude from recursion'),
            toggle(x, 'prevent_recursion', 'Prevent further recursion')
          ),
          resettable(x, 'delay_until_recursion', 'Wait for recursion level', 0)
        ),
        details(
          'Entry metadata',
          grid(field(mirrored, 'id', 'Entry ID'), field(e, 'name', 'V3 name')),
          grid(number(e, 'priority', 'V3 priority'), number(x, 'display_index', 'Display index', index)),
          field(x, 'automation_id', 'Automation ID'),
          details(
            'World Info filters',
            note(
              'These filters apply to standalone SillyTavern World Info exports. Embedded books follow the character.'
            ),
            grid(
              field(filters, 'names', 'Character filenames', 'One per line, without .png', 'lines'),
              field(filters, 'tags', 'SillyTavern tag IDs', 'One ID per line', 'lines')
            ),
            toggle(filters, 'exclude', 'Exclude matches')
          ),
          button('Entry extensions', 'code', () => editExtensions(e, 'Entry extensions'), 'small')
        ),
        row(clone, gap(), del)
      );
    }

    function renderList() {
      const q = view.search.trim().toLowerCase();
      const matches = [];
      entries.forEach((e, i) => {
        if (
          !q ||
          [e.comment, e.name, ...e.keys, ...(e.secondary_keys || []), e.content].some((v) =>
            v?.toLowerCase().includes(q)
          )
        )
          matches.push(i);
      });
      const pages = Math.ceil(matches.length / pageSize);
      view.page = Math.max(0, Math.min(view.page, pages - 1));
      count.textContent =
        (q ? fmt(matches.length) + ' of ' : '') +
        fmt(entries.length) +
        (entries.length === 1 ? ' entry' : ' entries');
      searchBox.hidden = entries.length < 4 && !q;
      list.replaceChildren();
      pager.replaceChildren();
      pager.hidden = pages < 2;
      if (!matches.length)
        list.append(
          note(q ? 'No matching entries. Try another keyword.' : 'Add your first entry to start this book.')
        );
      const start = view.page * pageSize;
      for (const i of matches.slice(start, start + pageSize)) {
        const e = entries[i],
          title = el('span', 'lore-title'),
          meta = el('span', 'lore-meta note');
        const summary = el('summary', null, title, meta);
        const item = el('details', 'lore-entry group', summary);
        item.name = 'quill-lore';
        const update = () => {
          title.textContent = titleOf(e).slice(0, 60);
          const activation = !e.enabled
            ? 'Disabled'
            : e.constant
              ? 'Always active'
              : e.extensions.vectorized
                ? 'Vectorized'
                : fmt(e.keys.length) + (e.keys.length === 1 ? ' keyword' : ' keywords');
          meta.textContent = activation + ' · ' + positions[positionOf(e)];
        };
        const expand = () => {
          if (summary.nextElementSibling) return;
          const body = editor(e, i);
          body.addEventListener('input', update);
          body.addEventListener('change', update);
          item.append(body);
        };
        update();
        list.append(item);
        if (view.active === i) {
          item.open = true;
          expand();
        }
        item.ontoggle = () => {
          if (!item.isConnected) return;
          if (item.open) {
            for (const other of list.children) if (other !== item && other.open) other.open = false;
            view.active = i;
            expand();
          } else {
            if (view.active === i) view.active = -1;
            summary.nextElementSibling?.remove();
            update();
          }
        };
      }
      if (pages > 1) {
        const prev = mini('left', 'Previous entries', () => {
          view.page--;
          renderList();
        });
        const next = mini('right', 'Next entries', () => {
          view.page++;
          renderList();
        });
        prev.disabled = !view.page;
        next.disabled = view.page + 1 >= pages;
        pager.append(gap(), prev, note('Page ' + (view.page + 1) + ' of ' + pages), next, gap());
      }
    }
    search.oninput = () => {
      view.search = search.value;
      view.page = 0;
      renderList();
    };
    renderList();
    return root;
  }
  // A merged card has fresh object identity. Do not send the user's next
  // keystroke to entry zero when they were working elsewhere in the book.
  function carryView(previous, next) {
    const view = views.get(previous);
    if (!view) return false;
    const index = view.active;
    const old = previous.character_book?.entries?.[index];
    const sameEntry = !!old && JSON.stringify(old) === JSON.stringify(next.character_book?.entries?.[index]);
    views.set(next, { ...view, active: sameEntry ? index : -1 });
    return sameEntry;
  }
  globalThis.loreSection = Object.assign(loreSection, { importBook, mergeBooks, toWorld, carryView });
})();
