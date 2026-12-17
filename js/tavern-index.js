// SillyTavern 1.19.1 stores character dependencies in several profile-relative
// trees. Keep the original bytes in the source. This module only plans reads.
(() => {
  'use strict';
  const MiB = 1024 ** 2;
  const MAX_CHAT = 64 * MiB;
  const MAX_JSON = 8 * MiB;
  const MAX_SCENES = 128 * MiB;
  const MAX_ROWS = 250000;
  const MAX_FILES = 100000;
  const universal = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  const asList = (v) => (Array.isArray(v) ? v : []);
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const own = (v, k) => (object(v) && Object.hasOwn(v, k) ? v[k] : undefined);
  const image = /\.(?:png|apng|jpg|jpeg|webp|gif|bmp|avif|jfif|jxl|tiff?|ico|heic)$/i;
  const media = /\.(?:mp3|mp4|m4a|m4v|mpeg|wav|opus|ogg|ogv|webm|flac|mov|aac|mkv)$/i;
  const cardPath = /^characters\/[^/]+\.png$/i;
  const groupPath = /^groups\/[^/]+\.json$/i;
  const chatPath = /^chats\/[^/]+\/[^/]+\.jsonl$/i;
  const groupChatPath = /^group chats\/[^/]+\.jsonl$/i;
  const part = (v) =>
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= 255 &&
    !/[\x00-\x1f\x7f<>:"/\\|?*]|[. ]$|^\./.test(v) &&
    !/^(?:aux|con|com[0-9¹²³]|lpt[0-9¹²³]|nul|prn)(?:\.| |$)/i.test(v);
  const clean = (p) =>
    typeof p === 'string' && p.length <= 1024 && p.split('/').every(part) && encoder.encode(p).length <= 1024;
  const stem = (p) =>
    p
      .split('/')
      .at(-1)
      .replace(/\.[^/.]+$/, '');
  const fileName = (p) => p.split('/').at(-1);
  const safeName = (v) =>
    typeof v === 'string' ? v.replace(/[\x00-\x1f\x80-\x9f<>:"/\\|?*]/g, '').replace(/[. ]+$/, '') : '';

  // Only character-package paths. The full profile mode has a different trust
  // boundary. A chat URL may name a file in an indexed media tree, never a
  // credential, script, chat, arbitrary profile file, or OS pathname.
  function allowed(p) {
    if (
      !clean(p) ||
      /(?:^|\/)(?:secrets?|settings|credentials?|passwords?|tokens?|config)\.(?:json|txt|ya?ml|ini)$/i.test(p)
    )
      return false;
    if (cardPath.test(p) || groupPath.test(p) || chatPath.test(p) || groupChatPath.test(p)) return true;
    if (/^worlds\/[^/]+\.json$/i.test(p)) return true;
    if (/^user\/files\//i.test(p))
      return /\.(?:txt|md|csv|pdf|jsonl?|rtf|epub|docx?|odt|xlsx?|pptx?|log|xml|tsv|bin)$/i.test(p);
    if (/^characters\/[^/]+\//i.test(p) || /^User Avatars\/[^/]+$/i.test(p)) return image.test(p);
    return /^(?:backgrounds|user\/images)\//i.test(p) && (image.test(p) || media.test(p));
  }

  function index(source) {
    if (!Array.isArray(source?.paths) || source.paths.length > MAX_FILES)
      throw Error('Choose a profile with at most 100,000 files.');
    const known = new Map(),
      folders = new Map(),
      characters = [],
      groups = [];
    for (const p of source.paths) {
      if (!allowed(p)) continue;
      const key = p.toLowerCase();
      if (known.has(key)) throw Error('The profile has duplicate or case-conflicting file names: ' + p);
      known.set(key, p);
      if (cardPath.test(p)) characters.push(p);
      else if (groupPath.test(p)) groups.push(p);
      else if (/^(?:chats|characters|user\/images)\//i.test(p)) {
        const root = key
          .split('/')
          .slice(0, key.startsWith('user/') ? 3 : 2)
          .join('/');
        if (!folders.has(root)) folders.set(root, []);
        folders.get(root).push(p);
      }
    }
    const lookup = (p) => (typeof p === 'string' ? known.get(p.toLowerCase()) : undefined);
    const folder = (dir) => {
      if (!clean(dir)) return [];
      const key = dir.toLowerCase(),
        root = key
          .split('/')
          .slice(0, key.startsWith('user/') ? 3 : 2)
          .join('/');
      const files = folders.get(root) || [];
      return key === root ? files : files.filter((p) => p.toLowerCase().startsWith(key + '/'));
    };
    function requested(p) {
      if (typeof p !== 'string' || !cardPath.test(p) || lookup(p) !== p)
        throw Error('Choose an indexed character PNG from this profile.');
      return p;
    }
    const warnings = new Set(),
      missing = new Set();
    function absent(p) {
      missing.add(p);
      if (missing.size > MAX_FILES) throw Error('Too many missing file links. Use a full profile backup.');
    }
    async function bytes(p, limit) {
      const n = source.size(p);
      if (!Number.isSafeInteger(n) || n < 0 || n > limit)
        throw Error('Cannot inspect ' + p + ' within ' + limit / MiB + ' MiB. Use a full profile backup.');
      const b = await source.read(p);
      if (!(b instanceof Uint8Array) || b.length !== n)
        throw Error('Profile file changed or is unavailable. Reopen the profile: ' + p);
      return b;
    }
    async function json(p) {
      const b = await bytes(p, MAX_JSON);
      try {
        const data = JSON.parse(universal.decode(b));
        if (object(data)) return data;
      } catch {}
      if(source.strictPreview && p==='settings.json') throw Error('Waiting for readable profile settings.');
      warnings.add('Could not inspect ' + p + ' for links. Use a full profile backup.');
      return {};
    }
    async function character(p) {
      const b = await bytes(requested(p), MAX_CHAT);
      try {
        const { card, legacy } = CardCodec.readPng(b, { inspectFallback: true });
        if (!card) throw Error('Missing card data.');
        const data = (globalThis.CardIO?.normalizeImport?.(card, legacy) ?? Cards.normalize(card)).data;
        if (typeof data.name !== 'string' || data.name.length > 4096) throw Error('Invalid name.');
        return { name: data.name || stem(p), chat: card.chat, world: data.extensions?.world };
      } catch {
        const error = 'Could not read ' + p + ' as a character. Associated files may be incomplete.';
        warnings.add(error);
        return { name: stem(p), error };
      }
    }
    return {
      source,
      characters,
      groups,
      lookup,
      requested,
      folder,
      character,
      bytes,
      json,
      missing,
      absent,
      warnings,
    };
  }
  async function settings(ctx) {
    // Settings can contain private data. Read only to resolve links and never
    // return or package settings, snippets of settings, or parse exceptions.
    if (!ctx.source.paths.includes('settings.json')) return {};
    const cfg = await ctx.json('settings.json');
    const ext = cfg.extension_settings || {};
    return {
      sprites: asList(ext.expressionOverrides),
      gallery: ext.gallery?.folders,
      attachments: ext.character_attachments,
      lore: asList((cfg.world_info_settings?.world_info ?? cfg.world_info)?.charLore),
      personas: cfg.power_user?.persona_descriptions,
    };
  }
  function images(ctx, path, card, config = {}) {
    // Avatar filename and internal character name can differ, especially on
    // BYAF import. SillyTavern files chats by the former and sprites by the latter.
    const dirs = new Set([stem(path), safeName(card.name)]);
    for (const rule of config.sprites || [])
      if (rule?.name === stem(path) && clean(rule.path)) dirs.add(rule.path);
    const files = new Set();
    for (const dir of dirs) {
      if (clean(dir)) ctx.source.watchFolder?.('characters/' + dir);
      for (const p of ctx.folder('characters/' + dir)) files.add(p);
    }
    return [...files].sort();
  }
  async function scan(source) {
    const ctx = index(source);
    const characters = [];
    for (const path of ctx.characters) {
      let card;
      try {
        card = await ctx.character(path);
      } catch {
        const error = 'Could not inspect ' + path + '. This file may exceed 64 MiB or be unavailable.';
        ctx.warnings.add(error);
        card = { name: stem(path), error };
      }
      characters.push({
        path,
        name: card.name,
        avatar: fileName(path),
        bytes: source.size(path),
        chatCount: ctx.folder('chats/' + stem(path)).length,
        iconCount: images(ctx, path, card).length,
        ...(card.error ? { error: card.error } : {}),
      });
    }
    characters.sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
    return { characters, warnings: [...ctx.warnings] };
  }
  async function gallery(source, path) {
    const ctx = index(source);
    return images(ctx, path, await ctx.character(path), await settings(ctx));
  }

  function localURL(value) {
    if (typeof value !== 'string' || !value || value.length > 4096) return '';
    let p = value.trim();
    if (/^url\(/i.test(p) && p.endsWith(')')) {
      p = p.slice(4, -1).trim();
      if ((p[0] === '"' || p[0] === "'") && p.at(-1) === p[0]) p = p.slice(1, -1);
    }
    if (/^(?:\/\/|[a-z][a-z0-9+.-]*:)|\\|[\x00-\x1f]/i.test(p)) return '';
    p = p.replace(/^(?:\.\/|\/)/, '');
    if (p.startsWith('thumbnail?')) {
      const params = new URLSearchParams(p.slice('thumbnail?'.length));
      const root = { bg: 'backgrounds', persona: 'User Avatars', avatar: 'characters' }[params.get('type')];
      const file = params.get('file');
      return typeof root === 'string' && file ? root + '/' + file : '';
    }
    return p;
  }
  function candidates(value) {
    const raw = localURL(value);
    if (!raw) return [];
    const base = raw.split(/[?#]/, 1)[0];
    const paths = new Set([raw, base]);
    for (const p of [raw, base])
      try {
        paths.add(decodeURIComponent(p));
      } catch {}
    return [...paths];
  }

  // Resolve explicit file fields only. Never interpret user prose as file paths.
  function links(ctx, add, config) {
    function resolve(paths, permit, onMissing) {
      let missing;
      for (const p of paths) {
        if (!allowed(p) || !permit(p)) continue;
        const found = ctx.lookup(p);
        if (found) {
          add(found);
          return found;
        }
        missing = p;
      }
      if (missing) {
        ctx.absent(missing);
        onMissing?.(missing);
      }
    }
    function world(name) {
      if (!part(name)) return;
      resolve(['worlds/' + name + '.json', 'worlds/' + name], (p) => /^worlds\//i.test(p));
    }
    function persona(avatar) {
      if (!part(avatar)) return;
      const found = resolve(['User Avatars/' + avatar], (p) => /^User Avatars\//i.test(p));
      world(own(config.personas, avatar)?.lorebook);
      return found;
    }
    function localized(value, kind, onMissing) {
      const options = candidates(typeof value === 'string' ? value : value?.url);
      const roots =
        kind === 'background'
          ? /^(?:backgrounds|user\/images)\//i
          : kind === 'avatar'
            ? /^(?:User Avatars|characters|user\/images)\//i
            : /^(?:user\/(?:images|files)|backgrounds)\//i;
      if (kind === 'background') for (const p of [...options]) if (part(p)) options.push('backgrounds/' + p);
      // A thumbnail may point at an entirely different character. Character
      // selection only expands through group membership, never a media URL.
      const path = resolve(options, (p) => roots.test(p) && !cardPath.test(p), onMissing);
      if (path && /^User Avatars\//i.test(path)) world(own(config.personas, fileName(path))?.lorebook);
      return path;
    }
    function assets(data) {
      if (!object(data)) return;
      for (const field of ['files', 'media', 'attachments', 'image_swipes'])
        for (const ref of asList(data[field])) localized(ref);
      for (const field of ['image', 'file', 'audio', 'video']) localized(data[field]);
    }
    function metadata(data, onMissing) {
      const backgrounds = new Set();
      if (object(data)) {
        world(data.world_info);
        persona(data.persona);
        assets(data);
        for (const value of [data.custom_background, ...asList(data.chat_backgrounds)]) {
          const path = localized(value, 'background', onMissing);
          if (path) backgrounds.add(path);
        }
      }
      return [...backgrounds];
    }
    function row(data) {
      assets(data.extra);
      localized(data.force_avatar, 'avatar');
      for (const swipe of asList(data.swipe_info)) assets(swipe?.extra);
    }
    return { assets, metadata, row, world, persona, localized };
  }

  // Read line by line within a bounded buffer. The package copies the untouched
  // .jsonl. Only editable scene conversion retains the decoded rows in memory.
  async function chat(ctx, path, refs, budget) {
    const bytes = await ctx.bytes(path, MAX_CHAT);
    const scene = { path, title: stem(path), scenario: '', messages: 0, swipes: 0, backgrounds: [] };
    if (budget) scene.rows = [];
    let n = 0;
    for (let start = 0; start < bytes.length;) {
      const end = bytes.indexOf(10, start);
      const line = bytes.subarray(start, end < 0 ? bytes.length : end);
      start += line.length + 1;
      if (line.length > MAX_JSON || ++n > MAX_ROWS)
        throw Error('Chat exceeds 250,000 lines or 8 MiB per line: ' + path + '. Use a full profile backup.');
      let data;
      try {
        const text = universal.decode(line).trim();
        if (!text) continue;
        data = Cards.parse(text);
        if (!object(data)) throw Error('Expected an object.');
      } catch {
        if (budget)
          throw Error(
            'Could not decode ' + path + ' line ' + n + '. Back up the original files to retain all rows.'
          );
        ctx.warnings.add(
          'Unrecognized rows in ' +
            path +
            '. The original file is included. Media references may be incomplete.'
        );
        continue;
      }
      const isHeader =
        !Object.hasOwn(data, 'mes') &&
        ('chat_metadata' in data || 'character_name' in data || 'user_name' in data);
      if (budget) {
        if (--budget.rows < 0) throw Error('Too many chat rows to preview together. Use a profile backup.');
        if (!Object.hasOwn(data, 'mes') && (!isHeader || scene.rows.length))
          throw Error('Unexpected chat row in ' + path + ' on line ' + n + '. Back up the original files.');
        scene.rows.push(data);
      }
      if (isHeader) {
        const meta = data.chat_metadata;
        const missing = new Set();
        scene.backgrounds = refs.metadata(meta, (p) => missing.add(p));
        if (missing.size) scene.missingBackgrounds = [...missing];
        if (typeof meta?.scenario === 'string') scene.scenario = meta.scenario;
      } else {
        scene.messages++;
        scene.swipes += asList(data.swipes).length;
        refs.row(data);
      }
    }
    if (budget && ctx.source.strictPreview && !scene.rows.length)
      throw Error('Waiting for the chat to finish saving.');
    return scene;
  }
  async function scenes(source, path) {
    const ctx = index(source);
    const card = await ctx.character(path);
    const active = card.chat;
    const paths = ctx
      .folder('chats/' + stem(path))
      .slice()
      .sort((a, b) => {
        const selected = (p) => Number(stem(p) === active || fileName(p) === active);
        return selected(b) - selected(a) || a.localeCompare(b);
      });
    if (paths.reduce((n, p) => n + source.size(p), 0) > MAX_SCENES)
      throw Error('Opening every chat at once exceeds 128 MiB. Back up the original files instead.');
    const refs = links(ctx, () => {}, {});
    const result = [],
      budget = { rows: MAX_ROWS };
    for (const p of paths) result.push(await chat(ctx, p, refs, budget));
    return result;
  }

  function kind(p, backgrounds) {
    if (cardPath.test(p)) return 'characters';
    if (groupPath.test(p)) return 'groups';
    if (chatPath.test(p)) return 'chats';
    if (groupChatPath.test(p)) return 'groupChats';
    if (/^characters\//i.test(p)) return 'icons';
    if (/^worlds\//i.test(p)) return 'worlds';
    if (/^backgrounds\//i.test(p) || backgrounds.has(p)) return 'backgrounds';
    if (/^user\/images\//i.test(p)) return 'images';
    if (/^user\/files\//i.test(p)) return 'attachments';
    return 'others';
  }
  async function groupIndex(ctx) {
    const byMember = new Map();
    let edges = 0;
    // SillyTavern's getGroups() migrates old groups on load. Until they are
    // saved again the members are display names and the chat is the group ID.
    // Resolve unique names only, never use the text as a filesystem path.
    let byName;
    async function members(group, p) {
      const avatars = new Set();
      for (const value of [...asList(group.members), ...asList(group.disabled_members)]) {
        if (typeof value !== 'string') continue;
        if (group.chat_id != null || (Array.isArray(group.chats) && /\.png$/i.test(value))) {
          if (part(value)) avatars.add(value);
          continue;
        }
        if (!byName) {
          byName = new Map();
          for (const card of ctx.characters) {
            const { name, error } = await ctx.character(card);
            if (!error) byName.set(name, byName.has(name) ? null : fileName(card));
          }
        }
        const avatar = byName.get(value);
        if (avatar) avatars.add(avatar);
        else if (avatar === undefined && part(value) && /\.png$/i.test(value)) avatars.add(value);
        else
          ctx.warnings.add(
            'Missing or ambiguous legacy member in ' + p + '. Use a full profile backup to retain all files.'
          );
      }
      return avatars;
    }
    // Keep the inverse index small. Group metadata and custom avatars are
    // re-read only for the groups that belong to this selection.
    for (const p of ctx.groups) {
      const group = await ctx.json(p);
      for (const avatar of await members(group, p)) {
        const card = ctx.lookup('characters/' + avatar);
        if (!card || !cardPath.test(card)) continue;
        if (++edges > MAX_ROWS) throw Error('Too many group memberships. Use a full profile backup.');
        if (!byMember.has(card)) byMember.set(card, []);
        byMember.get(card).push(p);
      }
    }
    return { byMember, members };
  }
  async function collect(source, paths) {
    const ctx = index(source);
    if (!Array.isArray(paths) || !paths.length) throw Error('Choose at least one character to back up.');
    const selected = new Set(paths.map(ctx.requested));
    const config = await settings(ctx);
    const { byMember, members } = await groupIndex(ctx);
    const groups = new Set(),
      files = new Set(),
      backgrounds = new Set(),
      scenarios = [];
    const refs = links(ctx, (p) => files.add(p), config);
    const folder = (dir) => {
      for (const p of ctx.folder(dir)) files.add(p);
    };
    function avatars(type, id) {
      if (!object(config.personas)) return;
      for (const [avatar, entry] of Object.entries(config.personas)) {
        if (asList(entry?.connections).some((link) => link?.type === type && link.id === id))
          refs.persona(avatar);
      }
    }
    function required(p) {
      const found = ctx.lookup(p);
      if (found) files.add(found);
      else if (allowed(p)) ctx.absent(p);
      return found;
    }
    // Iterate to a fixed point. A linked group can have another character with
    // its own chats, gallery, lore, and further group memberships.
    for (const path of selected) {
      const card = await ctx.character(path);
      const name = stem(path),
        avatar = fileName(path);
      files.add(path);
      folder('chats/' + name);
      for (const p of images(ctx, path, card, config)) files.add(p);
      for (const dir of [name, safeName(card.name), own(config.gallery, avatar)])
        if (clean(dir)) folder('user/images/' + dir);
      refs.world(card.world);
      refs.assets({ attachments: own(config.attachments, avatar) });
      for (const link of config.lore || [])
        if (link?.name === name) for (const book of asList(link.extraBooks)) refs.world(book);
      avatars('character', avatar);
      for (const p of byMember.get(path) || []) {
        if (groups.has(p)) continue;
        groups.add(p);
        files.add(p);
        const group = await ctx.json(p);
        for (const member of await members(group, p)) {
          const joined = required('characters/' + member);
          if (joined && cardPath.test(joined)) selected.add(joined);
        }
        const id = String(group.id ?? stem(p));
        if (part(id)) folder('user/images/' + id);
        avatars('group', id);
        refs.localized(group.avatar_url, 'avatar');
        for (const meta of [
          group.chat_metadata,
          ...Object.values(object(group.past_metadata) ? group.past_metadata : {}),
        ])
          for (const bg of refs.metadata(meta)) backgrounds.add(bg);
        const chats = asList(group.chats);
        const active = group.chat_id ?? (Array.isArray(group.chats) ? undefined : group.id);
        for (const value of new Set([...chats, active])) {
          const key = typeof value === 'number' ? String(value) : value;
          if (!part(key)) continue;
          required('group chats/' + key + (/\.jsonl$/i.test(key) ? '' : '.jsonl'));
        }
      }
    }
    let summaryBytes = 0;
    for (const p of [...files].sort())
      if (chatPath.test(p) || groupChatPath.test(p)) {
        const scene = await chat(ctx, p, refs);
        summaryBytes += encoder.encode(JSON.stringify(scene)).length;
        if (summaryBytes > 32 * MiB) throw Error('Chat summaries exceed 32 MiB. Use a full profile backup.');
        for (const bg of scene.backgrounds) backgrounds.add(bg);
        scenarios.push(scene);
      }
    const counts = {
      characters: 0,
      chats: 0,
      groups: 0,
      groupChats: 0,
      icons: 0,
      backgrounds: 0,
      images: 0,
      attachments: 0,
      worlds: 0,
      others: 0,
    };
    let bytes = 0;
    for (const p of files) {
      counts[kind(p, backgrounds)]++;
      const n = source.size(p);
      if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(bytes + n))
        throw Error('Invalid profile file size for ' + p);
      bytes += n;
    }
    return {
      paths: [...files].sort(),
      missing: [...ctx.missing].sort(),
      warnings: [...ctx.warnings],
      bytes,
      counts,
      scenarios,
    };
  }
  globalThis.TavernIndex = Object.freeze({ allowed, scan, collect, scenes, gallery });
})();
