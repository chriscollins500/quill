// BYAF v1. Keep native records as files, separate from the editable V3 view.
// Editing a mapped field must never re-create a scene's other settings or history.
(() => {
  'use strict';
  const { CardCodec: zip, Cards } = globalThis;
  const prefix = 'quill-byaf/',
    side = 'quill-v1/',
    index = side + 'restore.json';
  const mirror = prefix + 'quill-v1/openings.json';
  // A native SillyTavern chat can override its character's defaults. Remember
  // the editable view separately so merely opening/exporting won't erase it.
  const view = prefix + 'quill-v1/profile.json';
  const chatFields = ['first_mes', 'scenario', 'mes_example', 'system_prompt'];
  const sourceCards = new WeakSet();
  const decoder = new TextDecoder('utf-8', { fatal: true }),
    encoder = new TextEncoder();
  const nativePath = (p) => typeof p === 'string' && p.startsWith(prefix);
  const is = (doc) => !!doc?.files?.has(prefix + 'manifest.json');
  const nativeChats = (doc) => is(doc) && doc.files.has(view) && json(doc.files, view)?.nativeChats === true;
  const equal = (a, b) => a === b || !!(a && b && a.length === b.length && a.every((v, i) => v === b[i]));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function check(ok, msg) {
    if (!ok) throw Error('BYAF · ' + msg);
  }
  function json(files, path) {
    zip.validatePath(path);
    const bytes = files.get(path);
    check(bytes, 'Missing ' + path);
    check(bytes.length <= zip.limits.json, path + ' exceeds 8 MiB.');
    return Cards.parse(decoder.decode(bytes));
  }
  function put(files, path, value) {
    if (files.has(path) && same(json(files, path), value)) return;
    const bytes = encoder.encode(JSON.stringify(value, null, 2) + '\n');
    check(bytes.length <= zip.limits.json, path + ' exceeds 8 MiB.');
    Cards.parse(decoder.decode(bytes));
    files.set(path, bytes);
  }
  function imagePath(ws, image) {
    const path = ws.manifest.characters[0];
    zip.validatePath(image?.path);
    const full = path.slice(0, path.lastIndexOf('/') + 1) + image.path;
    zip.validatePath(full);
    return full;
  }
  function imageType(ws, path) {
    zip.validatePath(path);
    const bytes = ws.files.get(path);
    check(bytes, 'Missing image ' + path);
    const ext = CardIO.extension(bytes);
    check(ext, 'Unsupported image in ' + path);
    if (ext === 'png') zip.readPng(bytes);
    return ext;
  }
  function paths(m) {
    check(m?.schemaVersion === 1, 'Expected manifest version 1.');
    check(Array.isArray(m.characters) && m.characters.length === 1, 'Version 1 needs exactly one character.');
    check(
      Array.isArray(m.scenarios) && m.scenarios.length && m.scenarios.length <= 512,
      'Expected 1–512 scenarios.'
    );
    const list = ['manifest.json', ...m.characters, ...m.scenarios];
    list.forEach((p) => zip.validatePath(p));
    check(new Set(list).size === list.length, 'Repeated character or scenario path.');
    return list;
  }
  function read(files, host = false) {
    const m = json(files, 'manifest.json');
    paths(m);
    const c = json(files, m.characters[0]),
      scenarios = m.scenarios.map((p) => json(files, p));
    check(
      typeof c?.name === 'string' && typeof c.displayName === 'string' && typeof c.isNSFW === 'boolean',
      'Invalid name, display name or maturity flag.'
    );
    check(
      Array.isArray(c.images) && c.images.every((img) => typeof img?.label === 'string'),
      'Invalid portrait label.'
    );
    check(
      c?.schemaVersion === 1 &&
        typeof c.id === 'string' &&
        c.id.length &&
        typeof c.persona === 'string' &&
        Array.isArray(c.images) &&
        c.images.length <= 512,
      'Invalid character or too many portraits.'
    );
    check(
      Array.isArray(c.loreItems) &&
        c.loreItems.every((v) => typeof v?.key === 'string' && typeof v.value === 'string'),
      'Invalid lore items.'
    );
    for (const [i, s] of scenarios.entries()) {
      check(
        (s?.title == null || typeof s.title === 'string') &&
          typeof s?.formattingInstructions === 'string' &&
          (!s.backgroundImage || typeof s.backgroundImage === 'string'),
        'Invalid title, instructions or background.'
      );
      check(
        Array.isArray(s.messages) &&
          s.messages.every((m) =>
            m?.type === 'human'
              ? typeof m.text === 'string'
              : (m?.type === 'ai' || (host && m?.type === 'assistant')) &&
                Array.isArray(m.outputs) &&
                m.outputs.length &&
                m.outputs.every((o) => typeof o?.text === 'string')
          ),
        'Invalid history in ' + m.scenarios[i] + '.'
      );
      check(
        s?.schemaVersion === 1 &&
          typeof s.narrative === 'string' &&
          Array.isArray(s.firstMessages) &&
          s.firstMessages.length <= 1 &&
          Array.isArray(s.exampleMessages) &&
          Array.isArray(s.messages) &&
          [...s.exampleMessages, ...s.firstMessages].every((m) => typeof m?.text === 'string'),
        'Invalid scenario ' + m.scenarios[i] + '. Each scenario can have one opening.'
      );
    }
    return { manifest: m, character: c, scenarios, files };
  }
  function materialize(ws, host = false) {
    const { manifest: m, character: c, scenarios: ss } = ws;
    check(ss.length === m.scenarios.length, 'Scenario count changed without updating the manifest.');
    const files = new Map(ws.files);
    const records = [m, c, ...ss];
    let expanded = [...files.values()].reduce((n, b) => n + b.length, 0);
    paths(m).forEach((p, i) => {
      expanded -= files.get(p)?.length || 0;
      put(files, p, records[i]);
      expanded += files.get(p).length;
      check(expanded <= zip.limits.expanded, 'Native files exceed 128 MiB.');
    });
    return read(files, host);
  }
  const toST = (text = '') =>
    text
      .replace(/#\{(user|character)\}:/gi, '{$1}:')
      .replace(/(?<!\{)\{(character|user)\}(?!\})/gi, (_, k) =>
        k.toLowerCase() === 'user' ? '{{user}}' : '{{char}}'
      );
  const toBY = (text) =>
    text.replace(/\{\{(char|user)\}\}/gi, (_, k) => (k.toLowerCase() === 'user' ? '{user}' : '{character}'));
  const opening = (s) => s.firstMessages[0]?.text || '';
  const examples = (s) =>
    s.exampleMessages
      .filter((m) => m.text)
      .map((m) => '<START>\n' + toST(m.text))
      .join('\n')
      .trimEnd();
  function project(ws) {
    const { manifest: m, character: c, scenarios: ss } = ws,
      s = ss[0],
      card = Cards.blank(),
      d = card.data;
    Object.assign(d, {
      name: c.name || c.displayName || '',
      description: toST(c.persona),
      scenario: toST(s.narrative),
      first_mes: toST(opening(s)),
      mes_example: examples(s),
      system_prompt: toST(s.formattingInstructions),
      creator: m.author?.name || '',
      creator_notes: m.author?.backyardURL || '',
      tags: c.isNSFW ? ['nsfw'] : [],
      alternate_greetings: [
        ...new Set(
          ss
            .slice(1)
            .map(opening)
            .filter((t) => t && t !== opening(s))
            .map(toST)
        ),
      ],
      creation_date: Math.max(0, Math.floor(Date.parse(c.createdAt || m.createdAt) / 1000) || 0),
    });
    if (c.displayName) d.extensions.display_name = c.displayName;
    if (c.loreItems.length)
      d.character_book = {
        extensions: {},
        entries: c.loreItems.map(({ key, value }, i) => ({
          keys: toST(key)
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
          content: toST(value),
          extensions: {},
          enabled: true,
          insertion_order: i,
          use_regex: false,
        })),
      };
    const types = new Map();
    function asset(path, type, name) {
      if (!types.has(path)) types.set(path, imageType(ws, path));
      return { type, name, ext: types.get(path), uri: 'embeded://' + prefix + path };
    }
    const assets = c.images.map((img, i) =>
      asset(
        imagePath(ws, img),
        'icon',
        !i ? 'main' : img.label?.trim() && img.label !== 'main' ? img.label : 'Portrait ' + (i + 1)
      )
    );
    for (const [i, scene] of ss.entries())
      if (scene.backgroundImage)
        assets.push(asset(scene.backgroundImage, 'background', !i ? 'main' : 'Scene ' + (i + 1)));
    if (assets.length) d.assets = assets;
    return Cards.normalize(card);
  }
  function baseFiles(doc) {
    return new Map(
      [...doc.files]
        .filter(([p]) => nativePath(p) && p !== mirror && p !== view)
        .map(([p, b]) => [p.slice(prefix.length), b])
    );
  }
  function makeDoc(ws, card, extra = new Map(), portrait, separate = false) {
    const files = new Map(extra);
    for (const [p, b] of ws.files) {
      zip.validatePath(prefix + p);
      check(prefix + p !== mirror && prefix + p !== view, 'Reserved profile mirror path.');
      files.set(prefix + p, b);
    }
    // Hidden duplicates can become visible after an edit to the main opening.
    // Record exactly which list the user saw, so the next save cannot erase them.
    const projected = project(ws).data;
    const overrides = chatFields.filter((k) => card.data[k] !== projected[k]);
    if (separate) put(files, view, { nativeChats: true });
    else if (overrides.length) put(files, view, Object.fromEntries(overrides.map((k) => [k, card.data[k]])));
    if (!separate && !same(card.data.alternate_greetings, projected.alternate_greetings))
      put(files, mirror, card.data.alternate_greetings);
    const cover = ws.character.images[0];
    const raw = structuredClone(card);
    sourceCards.add(raw);
    return {
      raw,
      card: Cards.normalize(raw),
      files,
      portrait: portrait ?? (cover ? ws.files.get(imagePath(ws, cover)) : null),
    };
  }
  const uuid = () => crypto.randomUUID();
  function fresh(doc, nextId) {
    const d = doc.card.data,
      id = nextId(),
      now = new Date().toISOString();
    const manifest = {
      schemaVersion: 1,
      createdAt: now,
      characters: ['characters/' + id + '/character.json'],
      scenarios: ['scenarios/scenario1.json'],
    };
    const character = {
      schemaVersion: 1,
      id,
      name: d.name,
      displayName: d.name,
      isNSFW: false,
      persona: '',
      createdAt: now,
      updatedAt: now,
      loreItems: [],
      images: [],
    };
    const scene = {
      schemaVersion: 1,
      title: d.name || 'Scenario 1',
      formattingInstructions: '',
      minP: 0.1,
      minPEnabled: true,
      temperature: 0.8,
      repeatPenalty: 1.05,
      repeatLastN: 256,
      topK: 40,
      topP: 0.9,
      exampleMessages: [],
      canDeleteExampleMessages: true,
      firstMessages: [],
      narrative: '',
      promptTemplate: 'general',
      grammar: null,
      messages: [],
    };
    return { manifest, character, scenarios: [scene], files: new Map() };
  }
  function addImage(ws, bytes, label, main = false, nextId = uuid) {
    const ext = CardIO.extension(bytes);
    check(ext && ext !== 'avif', 'Choose a PNG, JPEG, WebP or GIF for Backyard.');
    const img = { path: 'images/' + nextId() + '.' + ext, label };
    ws.files.set(imagePath(ws, img), bytes);
    if (main) ws.character.images.unshift(img);
    else ws.character.images.push(img);
  }
  function workspace(doc, nextId = uuid) {
    if (typeof nextId !== 'function') nextId = uuid;
    const existing = is(doc),
      ws = existing ? read(baseFiles(doc)) : fresh(doc, nextId);
    check(
      existing || ![...(doc.files || []).keys()].some((p) => nativePath(p)),
      'Reserved quill-byaf/ path in source files.'
    );
    const { manifest: m, character: c, scenarios: ss } = ws,
      d = doc.card.data,
      s = ss[0],
      prev = project(ws).data;
    if (existing && doc.files.has(view)) {
      const saved = json(doc.files, view);
      for (const k of chatFields) if (typeof saved?.[k] === 'string') prev[k] = saved[k];
    }
    if (existing && doc.files.has(mirror)) {
      const prior = json(doc.files, mirror);
      check(Array.isArray(prior) && prior.every((v) => typeof v === 'string'), 'Invalid opening mirror.');
      prev.alternate_greetings = prior;
    }
    if (d.name !== prev.name) {
      if (c.displayName === c.name) c.displayName = d.name;
      c.name = d.name;
    }
    if (d.extensions.display_name !== undefined && d.extensions.display_name !== prev.extensions.display_name)
      c.displayName = d.extensions.display_name;
    const persona = [d.description, d.personality].filter(Boolean).join('\n\n');
    if (persona !== prev.description) c.persona = toBY(persona);
    if (d.creator !== prev.creator) (m.author ??= {}).name = d.creator;
    if (d.creator_notes !== prev.creator_notes && /^https?:\/\/\S+$/i.test(d.creator_notes))
      (m.author ??= { name: d.creator }).backyardURL = d.creator_notes;
    if (!d.creator_notes && prev.creator_notes) delete m.author.backyardURL;
    if (!same(d.tags, prev.tags)) c.isNSFW = d.tags.some((t) => t.toLowerCase() === 'nsfw');
    const lore = (d) =>
      d.character_book?.entries.filter((e) => e.enabled !== false).map((e) => [e.keys, e.content]) ?? [];
    if (!same(lore(d), lore(prev)))
      c.loreItems = lore(d).map(([keys, value], i) => ({
        ...c.loreItems[i],
        key: toBY(keys.join(', ')),
        value: toBY(value),
      }));
    // A saved SillyTavern chat can have its own prompt, narrative and
    // first turn. Never map edits to V3 defaults onto those saved turns.
    if (!nativeChats(doc)) {
      if (d.scenario !== prev.scenario) s.narrative = toBY(d.scenario);
      if (d.system_prompt !== prev.system_prompt) s.formattingInstructions = toBY(d.system_prompt);
      if (d.mes_example !== prev.mes_example)
        s.exampleMessages = d.mes_example
          .split(/<START>\s*/i)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t, i) => ({
            ...s.exampleMessages[i],
            characterID: c.id,
            text: toBY(t).replace(/^\{(character|user)\}:/gm, '#{$1}:'),
          }));
      const setOpening = (scene, text) => {
        scene.firstMessages = text
          ? [{ ...scene.firstMessages[0], characterID: c.id, text: toBY(text) }]
          : [];
      };
      if (d.first_mes !== prev.first_mes) setOpening(s, d.first_mes);
      if (!same(prev.alternate_greetings, d.alternate_greetings)) {
        // An alternate is only a view of a scenario. Never remove the scenario to delete a greeting.
        const current = new Map(),
          previous = new Set(prev.alternate_greetings);
        for (const scene of ss.slice(1)) {
          const t = toST(opening(scene));
          if (previous.has(t) && !current.has(t)) current.set(t, scene);
        }
        const desired = new Set(d.alternate_greetings);
        const unused = [...current].filter(([t]) => !desired.has(t)).map(([, v]) => v);
        // Match surviving messages first. Positional rewrites would attach a
        // greeting to another scene's chat whenever a user removes a middle item.
        const order = [];
        let addedBytes = 0,
          templateSize;
        for (const text of d.alternate_greetings) {
          let scene = current.get(text);
          current.delete(text);
          if (!scene) {
            scene = unused.shift();
            if (!scene) {
              check(ss.length < 512, 'Keep at most 512 scenarios.');
              // One large card can request hundreds of clones of the same narrative.
              templateSize ??= encoder.encode(
                JSON.stringify({ ...s, messages: [], firstMessages: [] })
              ).length;
              addedBytes += templateSize;
              check(addedBytes <= zip.limits.expanded, 'Additional scenarios exceed 128 MiB.');
              scene = {
                ...structuredClone({ ...s, messages: [] }),
                title: 'Scenario ' + (ss.length + 1),
                firstMessages: [],
              };
              m.scenarios.push('scenarios/' + nextId() + '.json');
              ss.push(scene);
            }
            setOpening(scene, text);
          }
          order.push(scene);
        }
        for (const scene of unused) setOpening(scene, '');
        const refs = new Map(ss.map((v, i) => [v, m.scenarios[i]]));
        const ordered = new Set(order);
        let pos = 0;
        for (let i = 1; i < ss.length; i++)
          if (ordered.has(ss[i])) {
            ss[i] = order[pos++];
            m.scenarios[i] = refs.get(ss[i]);
          }
      }
    }
    const cover = c.images[0];
    if (doc.portrait && (!cover || !equal(doc.portrait, ws.files.get(imagePath(ws, cover)))))
      addImage(ws, doc.portrait, 'main', true, nextId);
    for (const a of d.assets || []) {
      if (nativePath(CardIO.pathOf(a))) continue;
      const bytes = doc.files?.get(CardIO.pathOf(a));
      if (
        !bytes ||
        !CardIO.extension(bytes) ||
        CardIO.extension(bytes) === 'avif' ||
        a === CardIO.mainOf(d.assets)
      )
        continue;
      if (
        c.images.some((img) => equal(bytes, ws.files.get(imagePath(ws, img)))) ||
        ss.some((scene) => scene.backgroundImage && equal(bytes, ws.files.get(scene.backgroundImage)))
      )
        continue;
      if (['icon', 'emotion'].includes(a.type)) addImage(ws, bytes, a.name, false, nextId);
      if (a.type === 'background') {
        const scene = ss.find((v) => !v.backgroundImage);
        if (scene) {
          scene.backgroundImage = 'scenarios/' + nextId() + '.' + CardIO.extension(bytes);
          ws.files.set(scene.backgroundImage, bytes);
        }
      }
    }
    return ws;
  }
  async function apply(doc, edit, { preserveProfile = false } = {}) {
    const separate = preserveProfile || nativeChats(doc);
    const before = project(workspace(doc)).data,
      ws = materialize(edit),
      next = project(ws).data;
    const card = Cards.normalize(doc.card),
      d = card.data;
    for (const k of [
      'name',
      'description',
      'scenario',
      'first_mes',
      'system_prompt',
      'mes_example',
      'alternate_greetings',
      'creator',
      'creator_notes',
    ])
      if (!(separate && (chatFields.includes(k) || k === 'alternate_greetings')) && !same(before[k], next[k]))
        d[k] = next[k];
    if (before.extensions.display_name !== next.extensions.display_name)
      d.extensions.display_name = next.extensions.display_name || '';
    if (!same(before.tags, next.tags))
      d.tags = [...d.tags.filter((t) => t.toLowerCase() !== 'nsfw'), ...next.tags];
    const oldAssets = [...(d.assets || [])];
    for (const asset of next.assets || []) {
      const i = oldAssets.findIndex(
        (a) => a.type === asset.type && CardIO.pathOf(a) === CardIO.pathOf(asset)
      );
      if (i >= 0) Object.assign(asset, { ...oldAssets.splice(i, 1)[0], ...asset });
    }
    const retained = oldAssets.filter((a) => !nativePath(CardIO.pathOf(a)));
    if (next.assets?.some((a) => a.type === 'icon'))
      for (const a of retained) if (a.type === 'icon' && a.name === 'main') a.name = 'Original portrait';
    if (next.assets?.some((a) => a.type === 'background' && a.name === 'main'))
      for (const a of retained)
        if (a.type === 'background' && a.name === 'main') a.name = 'Original background';
    d.assets = [...(next.assets || []), ...retained];
    const extra = new Map([...(doc.files || [])].filter(([p]) => !nativePath(p)));
    const result = makeDoc(ws, card, extra, undefined, separate);
    zip.writeZip(result.files, true);
    return result;
  }

  // An optional detached companion holds V3-only state and byte-exact pre-conversion
  // records. It is never written on a plain, unchanged BYAF round trip.
  async function digest(bytes) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
  }
  async function open(bytes) {
    return openFiles(await zip.readZip(bytes));
  }
  async function openFiles(files) {
    let separate = false,
      restored,
      portrait,
      extra = new Map();
    if (files.has(index)) {
      const restore = json(files, index);
      separate = restore?.nativeChats === true;
      check(
        restore?.format === 'quill.byaf/1' && Array.isArray(restore.records),
        'Unrecognized companion. The archive has been left unchanged.'
      );
      const records = paths(json(files, 'manifest.json'));
      check(
        records.length === restore.records.length,
        'Native records changed outside Quill. Reconcile the companion before importing.'
      );
      for (const [i, p] of records.entries()) {
        check(
          files.has(p) && (await digest(files.get(p))) === restore.records[i],
          'Native ' + p + ' changed outside Quill. Reconcile the companion before importing.'
        );
        const saved = files.get(side + 'record-' + i);
        if (saved) files.set(p, saved);
      }
      if (files.has(side + 'v3.json')) restored = Cards.normalize(json(files, side + 'v3.json'));
      portrait = files.get(side + 'portrait');
      for (const [p, b] of files)
        if (p.startsWith(side)) {
          if (p.startsWith(side + 'assets/')) {
            const asset = p.slice((side + 'assets/').length);
            zip.validatePath(asset);
            check(!nativePath(asset) && asset !== 'card.json', 'Reserved companion path.');
            extra.set(asset, b);
          } else
            check(
              [index, side + 'v3.json', side + 'portrait'].includes(p) || /^quill-v1\/record-\d+$/.test(p),
              'Unrecognized companion file ' + p
            );
          files.delete(p);
        }
    }
    const ws = read(files),
      view = project(ws);
    if (portrait) check(CardIO.extension(portrait), 'Invalid companion portrait.');
    check(!separate || restored, 'Missing native chat character defaults.');
    const doc = makeDoc(ws, restored || view, extra, portrait, separate);
    for (const a of doc.card.data.assets || []) {
      const path = CardIO.pathOf(a);
      if (path) check(doc.files.has(path), 'Missing attachment ' + path);
    }
    return doc;
  }
  function prepare(doc, history) {
    const ws = workspace(doc);
    if (history === 'omit') {
      const separate = nativeChats(doc);
      for (const scene of ws.scenarios) {
        scene.messages = [];
        if (separate) scene.firstMessages = [];
      }
    }
    return materialize(ws);
  }
  function forCharx(doc, history) {
    const ws = prepare(doc, history);
    return makeDoc(
      ws,
      doc.card,
      new Map([...doc.files].filter(([p]) => !nativePath(p))),
      doc.portrait,
      nativeChats(doc)
    ).files;
  }
  async function save(doc, host = false, history = 'include') {
    const card = Cards.normalize(doc.card),
      out = Cards.serialize(card);
    const ws = prepare({ ...doc, card }, history);
    const visible = host ? materialize(ByafHost.prepare(ws), true) : ws;
    const files = new Map(visible.files);
    const extras = [...(doc.files || [])].filter(([p]) => !nativePath(p));
    const standard = Cards.serialize(project(ws));
    standard.data.modification_date = out.data.modification_date;
    const separate = nativeChats(doc);
    const differs = separate || !same(standard, out);
    const list = paths(ws.manifest);
    if (differs || extras.length || list.some((p) => !equal(files.get(p), ws.files.get(p)))) {
      check(
        ![...files.keys()].some((p) => p.startsWith(side)),
        'Reserved quill-v1/ companion path already in use.'
      );
      const records = [];
      for (const [i, p] of list.entries()) {
        records.push(await digest(files.get(p)));
        if (!equal(files.get(p), ws.files.get(p))) files.set(side + 'record-' + i, ws.files.get(p));
      }
      put(files, index, { format: 'quill.byaf/1', records, ...(separate ? { nativeChats: true } : {}) });
      if (differs) {
        put(files, side + 'v3.json', out);
        Cards.verifyExport(card, json(files, side + 'v3.json'), 3);
      }
      for (const [p, b] of extras) {
        zip.validatePath(p);
        files.set(side + 'assets/' + p, b);
      }
      if (
        doc.portrait &&
        (!ws.character.images.length ||
          !equal(doc.portrait, ws.files.get(imagePath(ws, ws.character.images[0]))))
      )
        files.set(side + 'portrait', doc.portrait);
    }
    // SillyTavern matches archive entries by suffix. Always place the shortest exact match first.
    const bytes = zip.writeZip(new Map([...files].sort(([a], [b]) => a.length - b.length)), true);
    const decoded = await zip.readZip(bytes);
    check(files.size === decoded.size, 'File count mismatch after export.');
    for (const [p, b] of files) check(equal(b, decoded.get(p)), 'Export verification failed for ' + p);
    const reopened = await openFiles(decoded);
    if (history === 'omit')
      check(
        read(baseFiles(reopened)).scenarios.every(
          (s) => !s.messages.length && (!separate || !s.firstMessages.length)
        ),
        'History exclusion failed.'
      );
    Cards.verifyExport(card, Cards.serialize(reopened.card), 3);
    return bytes;
  }
  function summary(doc) {
    const ws = workspace(doc);
    const separate = nativeChats(doc);
    return {
      portraits: ws.character.images.map((img) => img.label ?? ''),
      scenarios: ws.scenarios.map((s) => ({
        title: s.title ?? '',
        messages: s.messages.length + (separate ? s.firstMessages.length : 0),
        swipes: s.messages.reduce((n, m) => n + (m.outputs?.length || 0), 0),
        background: !!s.backgroundImage,
        mayReorder: ByafHost.reorders(s),
      })),
    };
  }
  function transferNotes(card) {
    const d = card.data;
    const notes = [];
    if (d.personality)
      notes.push('Backyard combines Description and Personality in its persona. Quill keeps both fields.');
    if (d.character_book?.entries?.length)
      notes.push(
        'Backyard reads enabled lore as keywords and text. Quill retains activation rules and disabled entries.'
      );
    const extra = [
      [d.group_only_greetings?.length, 'group greetings'],
      [d.post_history_instructions, 'post-history instructions'],
      [d.extensions.depth_prompt?.prompt, 'depth prompts'],
      [d.extensions.regex_scripts?.length, 'regex scripts'],
      [d.tags?.some((t) => t.toLowerCase() !== 'nsfw'), 'other tags'],
      [d.nickname, 'nickname'],
      [d.assets?.some((a) => !['icon', 'background', 'emotion'].includes(a.type)), 'additional assets'],
    ]
      .filter(([value]) => value)
      .map(([, label]) => label);
    if (extra.length)
      notes.push(
        'The Quill companion keeps ' +
          new Intl.ListFormat('en').format(extra) +
          '. SillyTavern’s BYAF importer skips these fields.'
      );
    return notes;
  }
  globalThis.Byaf = Object.freeze({
    projectedAssets: (doc) => project(read(baseFiles(doc))).data.assets ?? [],
    transferNotes,
    summary,
    workspace,
    imagePath,
    apply,
    save,
    open,
    is,
    nativeChats,
    nativePath,
    source: (raw) => sourceCards.has(raw),
    toST,
    equal,
    forCharx,
  });
})();
