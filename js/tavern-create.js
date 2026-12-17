// Produce a complete in-memory, create-only native file set. The save
// transaction checks the destinations again before publishing anything.
(() => {
  'use strict';
  const key = (p) => p.normalize('NFC').toUpperCase();
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const utf8 = new TextEncoder();
  const supported = ['png', 'jpg', 'webp', 'gif'];
  const dataPath = (a) => CardIO.pathOf(a);
  function decodeImage(value) {
    const body = value.replace(/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i, '');
    check(body.length <= CardCodec.limits.json, 'The embedded image exceeds 8 MiB.');
    return Uint8Array.fromBase64
      ? Uint8Array.fromBase64(body)
      : Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  }
  // Match importRisuSprites order. Only extract recognized images from
  // the card. Keep even unsupported items and additional tuple metadata.
  function risuSprites(pairs, image, warnings) {
    for (const [label, encoded] of pairs) {
      let bytes;
      try {
        if (typeof label !== 'string' || !label.trim() || typeof encoded !== 'string') throw Error();
        bytes = decodeImage(encoded);
        const ext = CardIO.extension(bytes);
        if (!supported.includes(ext)) throw Error();
        if (ext === 'png') CardCodec.readPng(bytes);
        if (
          (ext === 'jpg' && bytes.length < 4) ||
          (ext === 'gif' && bytes.length < 13) ||
          (ext === 'webp' && bytes.length < 20)
        )
          throw Error();
      } catch {
        warnings.add(
          'Some RisuAI entries have unsupported image data or labels. Their originals remain in the PNG.'
        );
        continue;
      }
      image(bytes, label, false, true);
    }
  }
  function safeName(value, fallback) {
    const text = String(value ?? '')
      .slice(0, 512)
      .replace(/[\x00-\x1f\x7f-\x9f<>:"/\\|?*\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '_')
      .trim()
      .replace(/^\.+|[. ]+$/g, '');
    const { read } = utf8.encodeInto(text, new Uint8Array(160));
    const name = text.slice(0, read).replace(/[. ]+$/g, '') || fallback;
    return TavernIndex.allowed('characters/' + name + '.png') ? name : '_' + name;
  }
  async function chooseStem(source, name, writingImages) {
    const busy = new Set();
    for (const p of [...source.paths, ...(source.dirs ?? [])]) {
      const [folder, leaf, child] = key(p).split('/');
      if (folder === 'CHARACTERS' || folder === 'CHATS') busy.add(leaf);
      if (folder === 'USER' && leaf === 'IMAGES') busy.add(child);
      if (folder === 'THUMBNAILS' && leaf === 'AVATAR') busy.add(child);
    }
    // A differently named avatar may have the same internal name. Writing
    // its first gallery under that name would affect both characters.
    if (writingImages && source.read && source.paths.some((p) => /^characters\/[^/]+\.png$/i.test(p))) {
      const { characters } = await TavernIndex.scan(source);
      for (const entry of characters) busy.add(key(entry.name));
    }
    const base = safeName(name, 'Character');
    let next = base;
    for (let n = 2; busy.has(key(next)) || busy.has(key(next + '.png')); n++) next = base + ' (' + n + ')';
    return next;
  }
  function stamp(date) {
    const pad = (n, k = 2) => String(n).padStart(k, '0');
    return (
      [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') +
      '@' +
      pad(date.getHours()) +
      'h' +
      pad(date.getMinutes()) +
      'm' +
      pad(date.getSeconds()) +
      's' +
      pad(date.getMilliseconds(), 3) +
      'ms'
    );
  }
  function world(data, source, warnings, put) {
    const book = data.character_book,
      name = data.extensions.world;
    if (!name) {
      if (book?.entries?.length)
        warnings.add('The lorebook stays embedded. Use Import Card Lore in SillyTavern to activate it.');
      return;
    }
    const p = 'worlds/' + name + '.json';
    if (!TavernIndex.allowed(p) || safeName(name, '') !== name) {
      warnings.add('This World Info link requires a valid local filename. No world file will be created.');
      return;
    }
    if (
      [...source.paths, ...(source.dirs ?? [])].some(
        (x) => key(x) === key(p) || key(x).startsWith(key(p) + '/')
      )
    ) {
      warnings.add('The existing World Info file will stay unchanged. Check the link before chatting.');
      return;
    }
    if (!book?.entries?.length || book.name !== name) {
      warnings.add(
        'The linked world is missing. No matching embedded book was found. Import the world separately.'
      );
      return;
    }
    const copy = structuredClone(book);
    for (const [index, entry] of copy.entries.entries()) entry.id ??= index;
    const converted = loreSection.toWorld(copy);
    const text = JSON.stringify({ entries: converted.entries, originalData: copy });
    Cards.parse(text);
    put(p, utf8.encode(text));
    warnings.add(
      'New World Info will be available profile-wide, including to other characters already linked to this world.'
    );
  }
  function attachments(doc, archive, d, warnings) {
    const files = new Map(),
      aliases = new Map();
    let i = 0;
    for (const [p, b] of doc.files ?? []) {
      if (archive && Byaf.nativePath(p)) continue;
      CardCodec.validatePath(p);
      let name = p;
      // The tEXt keyword includes the attachment prefix and has a 79-byte
      // ceiling. Keep a reversible table for paths the PNG cannot name.
      if (!/^[ -~]+$/.test(p) || / {2}| $/.test(p) || p.length + 'chara-ext-asset_:'.length > 79) {
        do name = 'quill-file-' + ++i;
        while (doc.files.has(name));
        aliases.set(p, name);
      }
      files.set(name, b);
    }
    if (aliases.size) {
      let k = 'quill_asset_names',
        n = 1;
      while (Object.hasOwn(d.extensions, k)) k = 'quill_asset_names_' + ++n;
      d.extensions[k] = Object.fromEntries([...aliases].map(([original, alias]) => [alias, original]));
      warnings.add(
        'Long or international attachment paths were mapped to PNG names. Original paths are in extensions.' +
          k +
          '.'
      );
    }
    return { files, aliases };
  }
  async function plan(source, doc, { raster, neutral, userName } = {}) {
    const card = Cards.normalize(doc.card),
      d = card.data;
    check(d.name.trim(), 'Give the character a name.');
    const warnings = new Set(),
      changes = new Map(),
      used = new Set();
    const archive = globalThis.Byaf?.is(doc);
    const assets = d.assets ?? [];
    if (archive) d.assets = assets.filter((a) => !Byaf.nativePath(dataPath(a)));
    if (archive && !d.assets.length) delete d.assets;
    const main = CardIO.mainOf(assets);
    const sprites = assets.some(
      (a) => (a.type === 'icon' && a !== main) || ['emotion', 'expression'].includes(a.type)
    );
    const original = doc.portrait;
    const risu = d.extensions.risuai;
    const pairs = [...(risu?.additionalAssets ?? []), ...(risu?.emotions ?? [])];
    const writingImages =
      sprites ||
      pairs.length > 0 ||
      (original && ['jpg', 'webp', 'gif'].includes(CardIO.extension(original))) ||
      assets.some((a) => a.type === 'background' || (a.type === 'other' && supported.includes(a.ext)));
    const stem = await chooseStem(source, d.name, writingImages),
      path = 'characters/' + stem + '.png';
    if (stem !== d.name) {
      const folders = ['characters/' + d.name, 'user/images/' + d.name].map(key);
      const occupied = [...source.paths, ...(source.dirs ?? [])].some((p) =>
        folders.some((f) => key(p) === f || key(p).startsWith(f + '/'))
      );
      if (writingImages || occupied || safeName(d.name, 'Character') !== d.name) {
        d.extensions.display_name ??= d.name;
        d.name = stem;
        warnings.add(
          'The character name was adjusted to match its new portrait folder. Existing files will stay separate.'
        );
      }
      warnings.add('A safe, unused filename was chosen: ' + stem + '.png');
    }
    const validation = Cards.validate(card);
    check(!validation.errors.length, validation.errors[0]);
    function put(p, data) {
      check(
        data instanceof Uint8Array && data.length && TavernIndex.allowed(p) && !used.has(key(p)),
        'Invalid or duplicate new character file.'
      );
      used.add(key(p));
      changes.set(p, data);
    }
    world(d, source, warnings, put);
    const date = new Date();
    let chat = stem + ' - ' + stamp(date);
    if (archive) {
      const stories = await TavernStories.plan(
        { ...doc, card: { ...card, data: { ...d, assets } } },
        stem,
        userName
      );
      for (const [p, b] of stories.changes) put(p, b);
      for (const note of stories.warnings) warnings.add(note);
      chat = stories.chat;
    }
    function image(bytes, label, background = false, sprite = false) {
      const ext = CardIO.extension(bytes);
      check(supported.includes(ext), 'Unsupported image. Use a PNG, JPEG, WebP or GIF.');
      const folder = (background ? 'user/images/' : 'characters/') + stem + '/';
      const base = safeName(label, background ? 'Background' : 'Portrait');
      let p = folder + base + '.' + ext;
      if (archive && Byaf.equal(changes.get(p), bytes)) return;
      for (let i = 2; used.has(key(p)); i++) p = folder + base + (sprite ? '-' : ' ') + i + '.' + ext;
      if (p !== folder + label + '.' + ext)
        warnings.add('Unsafe or repeated image filenames were adjusted to keep each image separate.');
      put(p, bytes);
    }
    let portrait = original ?? neutral;
    check(portrait, 'Choose a main portrait first.');
    if (!original) warnings.add('A neutral portrait will be used.');
    const { files, aliases } = attachments(doc, archive, d, warnings);
    const format = CardIO.extension(portrait);
    if (format !== 'png') {
      check(typeof raster === 'function', 'Choose a PNG portrait for SillyTavern.');
      if (format === 'avif') {
        const inline =
          /^data:image\/avif;base64,/i.test(main?.uri) && Byaf.equal(decodeImage(main.uri), portrait);
        if (!inline && ![...files.values()].some((bytes) => Byaf.equal(bytes, portrait))) {
          let id = 'original-portrait.avif';
          for (let n = 2; files.has(id); n++) id = 'original-portrait-' + n + '.avif';
          files.set(id, portrait);
        }
        warnings.add('SillyTavern uses a PNG cover. The original AVIF stays embedded in the card.');
      } else {
        if (!archive) image(portrait, 'Original portrait');
        warnings.add('SillyTavern uses a PNG for the cover. The original image is also kept.');
      }
      portrait = await raster(portrait);
    }
    portrait = CardIO.clean(portrait);
    for (const a of d.assets ?? []) {
      const p = dataPath(a);
      let b;
      if (p) {
        const id = aliases.get(p) ?? p;
        check(doc.files?.has(p), 'A declared asset is missing. Restore the original file before saving.');
        b = files.get(id);
        check(b, 'A declared asset is missing. Restore the original file before saving.');
        a.uri = '__asset:' + id;
      } else if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(a.uri)) {
        b = decodeImage(a.uri);
      } else {
        if (/^https?:/i.test(a.uri))
          warnings.add('Remote image links were retained without downloading them.');
        continue;
      }
      if (a === main) continue;
      if (
        ['emotion', 'expression', 'icon', 'background', 'other'].includes(a.type) &&
        supported.includes(CardIO.extension(b))
      ) {
        const sprite = ['emotion', 'expression'].includes(a.type);
        const label = sprite
          ? a.name
              .toLowerCase()
              .replace(/\.(?:png|jpe?g|webp|gif)$/, '')
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') || a.name
          : a.name;
        image(b, label, a.type === 'background' || a.type === 'other', sprite);
      } else warnings.add('Additional files with no native gallery slot are retained as PNG attachments.');
    }
    risuSprites(pairs, image, warnings);
    const v3 = Cards.serialize(card),
      v2 = Cards.serialize(card, 2);
    for (const wire of [v2, v3]) {
      wire.chat = chat;
      wire.create_date = date.toISOString();
      wire.fav = wire.data.extensions.fav = d.extensions.fav;
    }
    const png = CardCodec.writePng(portrait, v2, v3, { attachments: files });
    const checkBack = CardCodec.readPng(png, { inspectFallback: true });
    check(
      JSON.stringify(v3) === JSON.stringify(checkBack.card) &&
        JSON.stringify(v2) === JSON.stringify(checkBack.legacy),
      'Unable to verify the native character fields.'
    );
    check(
      files.size === checkBack.files.size &&
        [...files].every(([p, b]) => Byaf.equal(b, checkBack.files.get(p))),
      'Unable to verify all original attachments.'
    );
    put(path, png);
    return { path, changes, warnings: [...warnings] };
  }
  globalThis.TavernCreate = Object.freeze({ plan });
})();
