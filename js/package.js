(() => {
  'use strict';
  const { CardCodec: codec, Cards } = globalThis;
  // SillyTavern's writer may emit a second chunk by changing only the
  // V2 header. Never borrow fields from a different or malformed fallback.
  const wrappers = new WeakMap();
  const isV2Wrapper = (raw, card) => wrappers.get(raw) === card && card != null;
  function mirrorsV2(raw, fallback) {
    if (
      raw?.spec !== 'chara_card_v3' ||
      raw.spec_version !== '3.0' ||
      fallback?.spec !== 'chara_card_v2' ||
      fallback.spec_version !== '2.0'
    )
      return false;
    let count = 0;
    function same(a, b, depth) {
      if (depth > 64 || ++count > 250000) return false;
      if (a === b) return true;
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
        return false;
      const keys = Object.keys(a);
      return (
        keys.length === Object.keys(b).length &&
        keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k], depth + 1))
      );
    }
    return same(raw, { ...fallback, spec: raw.spec, spec_version: raw.spec_version }, 0);
  }
  const embedded = /^(?:embed(?:d)?ed:\/\/|__asset:)/i;
  const pathOf = (a) => (a && embedded.test(a.uri) ? a.uri.replace(embedded, '') : null);
  const mainOf = (list) =>
    list?.find((a) => a.type === 'icon' && a.name === 'main') ?? list?.find((a) => a.type === 'icon');
  const isPng = (bytes) => bytes?.[0] === 137 && bytes[1] === 80;
  function extension(bytes) {
    if (isPng(bytes)) return 'png';
    if (bytes[0] === 255 && bytes[1] === 216) return 'jpg';
    const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
    if (ascii(0, 3) === 'GIF') return 'gif';
    if (ascii(4, 12) === 'ftypavif') return 'avif';
    return '';
  }
  function clean(png, keepAsset = () => false) {
    return codec.writePng(png, null, null, { stripMetadata: true, keepAsset });
  }
  function portraitOf(asset, files) {
    if (!asset) return null;
    let image = files.get(pathOf(asset));
    if (/^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(asset.uri)) {
      try {
        image = Uint8Array.from(atob(asset.uri.split(',')[1]), (c) => c.charCodeAt(0));
      } catch {
        throw Error('Invalid base64 in the card portrait.');
      }
    }
    if (!image || !extension(image)) return null;
    if (isPng(image)) codec.readPng(image);
    return image;
  }
  // Reconcile a validated raw edit or merge patch with the draft's binary data.
  // Resolve the new icon before mutating anything. Only retire files that lost
  // their final reference, leaving unrelated archive extras intact.
  function replaceCard(doc, next) {
    const previous = doc.card?.data.assets ?? [];
    const assets = next.data.assets ?? [];
    const main = mainOf(assets);
    const changed = mainOf(previous)?.uri !== main?.uri;
    const portrait =
      changed && main?.uri !== 'ccdefault:' ? portraitOf(main, doc.files) : (doc.portrait ?? null);
    const retained = new Set(assets.map(pathOf));
    for (const a of previous) {
      const path = pathOf(a);
      if (path && !retained.has(path) && !globalThis.Byaf?.nativePath(path)) doc.files.delete(path);
    }
    doc.portrait = portrait;
    doc.card = next;
  }
  // Native profiles sometimes contain third-party V2 cards written back
  // with V3 headers. Keep the exact original values under a free extension
  // key. Validation of new drafts and raw edits remains strict.
  const imports = new WeakMap();
  function normalizeImport(raw, legacy) {
    const wrapped = mirrorsV2(raw, legacy);
    let input = wrapped ? { ...raw, spec: 'chara_card_v2', spec_version: '2.0' } : raw;
    const examples = input?.data?.mes_example,
      e = input?.data?.extensions;
    const dialogue =
      examples &&
      typeof examples === 'object' &&
      !Array.isArray(examples) &&
      typeof examples.user === 'string' &&
      typeof examples.char === 'string' &&
      Object.keys(examples).length === 2;
    const note = typeof e?.depth_prompt === 'string';
    const level = e?.talkativeness;
    const clamp = (dialogue || note) && Number.isFinite(level) && (level > 1 || level < 0);
    if (dialogue || note) {
      input = structuredClone(input);
      const d = input.data,
        ext = (d.extensions ??= {});
      if (Array.isArray(ext) || typeof ext !== 'object') throw Error('Card extensions must be an object.');
      const original = {},
        changes = [];
      if (dialogue) {
        original.mes_example = d.mes_example;
        d.mes_example = '<START>\n{{user}}: ' + examples.user + '\n{{char}}: ' + examples.char;
        changes.push('Converted the user and character example pair into a dialogue block.');
      }
      if (note) {
        original.depth_prompt = ext.depth_prompt;
        ext.depth_prompt = { prompt: ext.depth_prompt };
        changes.push('Recovered the character note from a text-only depth prompt.');
      }
      if (clamp) {
        original.talkativeness = level;
        ext.talkativeness = Math.min(1, Math.max(0, level));
        changes.push(
          'Limited group talkativeness to the supported 0–1 range, keeping the original value in extensions.'
        );
      }
      let key = 'quill_import',
        n = 1;
      while (Object.hasOwn(ext, key)) key = 'quill_import_' + ++n;
      ext[key] = original;
      imports.set(raw, changes);
    }
    const card = Cards.normalize(input);
    if (wrapped) wrappers.set(raw, card);
    return card;
  }
  async function open(bytes, filename) {
    if (!(bytes instanceof Uint8Array)) throw Error('Expected file bytes.');
    let raw,
      legacy,
      portrait = null,
      files = new Map();
    if (isPng(bytes)) {
      ({ card: raw, files, legacy } = codec.readPng(bytes, { inspectFallback: true }));
      if (!raw) throw Error('This PNG has no card. Use Change portrait to add it as artwork.');
      portrait = clean(bytes, (path) => files.has(path));
    } else if (/\.byaf$/i.test(filename)) {
      return Byaf.open(bytes);
    } else if (/\.ya?ml$/i.test(filename)) {
      raw = globalThis.LegacyYaml.parse(bytes);
    } else if (/\.charx$/i.test(filename) || (bytes[0] === 80 && bytes[1] === 75)) {
      ({ card: raw, files } = await codec.readCharx(bytes));
    } else {
      if (bytes.length > codec.limits.json) throw Error('JSON exceeds 8 MiB.');
      raw = Cards.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    }
    const card = normalizeImport(raw, legacy);
    portrait ??= portraitOf(mainOf(card.data.assets), files);
    return { raw, card, portrait, files };
  }
  function packPortrait(d, portrait, files) {
    const ext = extension(portrait);
    if (!ext) throw Error('Choose PNG, JPEG, WebP, AVIF or GIF artwork.');
    const list = (d.assets ??= []);
    const main = mainOf(list);
    const prior = pathOf(main);
    const bytes = ext === 'png' ? clean(portrait) : portrait;
    const reserved = new Set(list.filter((a) => a !== main).map(pathOf));
    // A sprite or another icon may refer to the same archive entry. Only
    // share the path if writing the new portrait would leave it byte-identical.
    const original = files.get(prior);
    const keep =
      original &&
      !globalThis.Byaf?.nativePath(prior) &&
      prior.toLowerCase().endsWith('.' + ext) &&
      (!reserved.has(prior) ||
        (original.length === bytes.length && original.every((v, i) => v === bytes[i])));
    let path = keep ? prior : 'assets/icon/images/main.' + ext;
    if (!keep) {
      if (prior && !reserved.has(prior) && !globalThis.Byaf?.nativePath(prior)) files.delete(prior);
      let suffix = 1;
      while (files.has(path) || reserved.has(path)) path = 'assets/icon/images/main-' + suffix++ + '.' + ext;
    }
    files.set(path, bytes);
    const data = { ext, uri: 'embeded://' + path };
    if (main) Object.assign(main, data);
    else list.unshift({ type: 'icon', name: 'main', ...data });
  }
  async function save(
    { card, portrait, files = new Map(), replacePortrait = false },
    format,
    { history = 'include' } = {}
  ) {
    const doc = { card, portrait, files, replacePortrait };
    if (!['include', 'omit'].includes(history)) throw Error('Choose include or omit for Backyard history.');
    if (format === 'byaf' || format === 'stbyaf') return Byaf.save(doc, format === 'stbyaf', history);
    if (history === 'omit' && !globalThis.Byaf?.is(doc))
      throw Error('History exclusion needs a Backyard archive.');
    if (globalThis.Byaf?.is(doc) && format !== 'charx')
      throw Error('Choose BYAF or CHARX to keep every scenario, image and conversation.');
    if (!['png', 'charx', 'json', 'v2'].includes(format)) throw Error('Unknown export format.');
    // Canonicalize once before taking the reference, including generated script IDs.
    // Read back the bytes before any UI, API or MCP caller can publish the result.
    card = Cards.normalize(card);
    const out = Cards.serialize(card, format === 'v2' ? 2 : 3);
    const d = out.data;
    if (format === 'json' || format === 'v2') {
      const bytes = new TextEncoder().encode(JSON.stringify(out, null, 2) + '\n');
      if (bytes.length > codec.limits.json) throw Error('Export exceeds the 8 MiB JSON limit.');
      Cards.verifyExport(card, Cards.parse(new TextDecoder().decode(bytes)), format === 'v2' ? 2 : 3);
      return bytes;
    }
    const main = mainOf(d.assets);
    const path = pathOf(main);
    if (path && !files.has(path) && !replacePortrait) throw Error('Missing portrait attachment: ' + path);
    if (format === 'charx') {
      const backyard = globalThis.Byaf?.is(doc);
      const archive = backyard ? Byaf.forCharx(doc, history) : new Map(files);
      const native =
        globalThis.Byaf?.is(doc) && Byaf.nativePath(path) && Byaf.equal(portrait, files.get(path));
      if (!native && portrait && (replacePortrait || !/^https?:/i.test(main?.uri)))
        packPortrait(d, portrait, archive);
      for (const a of d.assets || []) {
        const path = pathOf(a);
        if (!path) continue;
        if (!archive.has(path)) throw Error('Missing attachment in CHARX package: ' + path);
        a.uri = 'embeded://' + path;
      }
      const bytes = await codec.writeCharx(out, archive);
      const decoded = await codec.readCharx(bytes, { cardOnly: !backyard });
      if (backyard)
        for (const [key, data] of archive)
          if (!Byaf.equal(data, decoded.files.get(key))) throw Error('CHARX verification failed for ' + key);
      Cards.verifyExport(card, decoded.card, 3, d.assets);
      return bytes;
    }
    if (!isPng(portrait)) throw Error('PNG export needs a PNG portrait. Convert your image or use CHARX.');
    if (main && (path || replacePortrait)) Object.assign(main, { uri: 'ccdefault:', ext: 'png' });
    const legacy = codec.readPng(portrait).files;
    for (const a of d.assets || []) {
      const path = pathOf(a);
      if (path && !(a.uri.startsWith('__asset:') && legacy.has(path) && files.has(path)))
        throw Error('Use CHARX to keep attached files. PNG cannot package these assets.');
    }
    const bytes = codec.writePng(portrait, Cards.serialize(out, 2), out, {
      stripMetadata: true,
      keepAsset: (path) => files.has(path),
    });
    const decoded = codec.readPng(bytes, { verifyExport: true });
    Cards.verifyExport(card, decoded.card, 3, d.assets);
    Cards.verifyExport(card, decoded.legacy, 2);
    return bytes;
  }
  globalThis.CardIO = Object.freeze({
    open,
    normalizeImport,
    importChanges: (raw) => imports.get(raw)?.slice() ?? [],
    export: save,
    replaceCard,
    extension,
    clean,
    pathOf,
    mainOf,
    isV2Wrapper,
  });
})();
