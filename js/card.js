// Shared by the file-only application, the HTTP service and the MCP worker.
(() => {
  'use strict';
  const obj = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const dict = (properties = {}, required = []) => ({ type: 'object', properties, required });
  const text = { type: 'string' },
    bool = { type: 'boolean' },
    num = { type: 'number' };
  const natural = { type: 'integer', minimum: 0 };
  const maybe = (rule) => ({ ...rule, type: [rule.type, 'null'] });
  const list = (items, maxItems = 20000) => ({ type: 'array', items, maxItems });
  const strings = list(text);
  const choice = (...values) => ({ enum: values });
  const fields = (keys, rule) => Object.fromEntries(keys.split(' ').map((k) => [k, rule]));
  const loreOptions = dict({
    position: choice(0, 1, 2, 3, 4, 5, 6, 7),
    role: choice(0, 1, 2),
    selectiveLogic: choice(0, 1, 2, 3),
    ...fields('group outlet_name automation_id', text),
    ...fields(
      'exclude_recursion prevent_recursion useProbability group_override vectorized match_persona_description match_character_description match_character_personality match_character_depth_prompt match_scenario match_creator_notes ignore_budget',
      bool
    ),
    ...fields('match_whole_words case_sensitive use_group_scoring', maybe(bool)),
    ...fields('sticky cooldown delay scan_depth group_weight display_index depth', maybe(natural)),
    probability: maybe({ ...num, minimum: 0, maximum: 100 }),
    delay_until_recursion: { type: ['boolean', 'integer'], minimum: 0 },
    triggers: strings,
  });
  const entry = dict(
    {
      keys: strings,
      secondary_keys: strings,
      content: text,
      extensions: loreOptions,
      enabled: bool,
      insertion_order: num,
      case_sensitive: bool,
      use_regex: bool,
      constant: bool,
      name: text,
      priority: num,
      id: { type: ['string', 'integer'] },
      comment: text,
      selective: bool,
      position: choice('before_char', 'after_char'),
    },
    ['keys', 'content', 'extensions', 'enabled', 'insertion_order', 'use_regex']
  );
  const book = dict(
    {
      name: text,
      description: text,
      scan_depth: natural,
      token_budget: natural,
      recursive_scanning: bool,
      extensions: dict(),
      entries: list(entry, 10000),
    },
    ['extensions', 'entries']
  );
  const script = dict(
    {
      ...fields('id scriptName findRegex replaceString', text),
      trimStrings: strings,
      placement: list(natural),
      ...fields('disabled markdownOnly promptOnly runOnEdit', bool),
      substituteRegex: choice(0, 1, 2),
      minDepth: maybe(num),
      maxDepth: maybe(num),
    },
    ['id', 'scriptName', 'findRegex', 'replaceString', 'trimStrings', 'placement', 'disabled']
  );
  const extension = dict({
    talkativeness: { type: 'number', minimum: 0, maximum: 1 },
    world: text,
    fav: bool,
    depth_prompt: dict({
      prompt: text,
      depth: { ...natural, maximum: 9999 },
      role: choice('system', 'user', 'assistant'),
    }),
    sd_character_prompt: maybe(dict({ positive: text, negative: text })),
    regex_scripts: list(script, 1000),
    source_url: text,
    pygmalion_id: { type: ['string', 'integer'] },
    github_repo: text,
    chub: dict({ full_path: text }),
    risuai: maybe(
      dict({
        source: { ...strings, type: ['array', 'string', 'null'] },
        // Risu stores additional client-specific metadata alongside the image pair.
        emotions: maybe(list(list({}), 4096)),
        additionalAssets: maybe(list(list({}), 4096)),
      })
    ),
    perchance_data: maybe(dict({ slug: text })),
  });
  // Mirrors SillyTavern getCharacterSource(). Display this as inert text only.
  function characterSource(e) {
    if (e.chub?.full_path) return 'https://chub.ai/characters/' + e.chub.full_path;
    if (e.pygmalion_id) return 'https://pygmalion.chat/' + e.pygmalion_id;
    if (e.github_repo) return 'https://github.com/' + e.github_repo;
    if (e.source_url) return e.source_url;
    const list = e.risuai?.source;
    if (Array.isArray(list) && typeof list[0] === 'string' && list[0].startsWith('risurealm:'))
      return 'https://realm.risuai.net/character/' + list[0].split(':')[1];
    return e.perchance_data?.slug
      ? 'https://perchance.org/ai-character-chat?data=' + e.perchance_data.slug
      : '';
  }
  const asset = dict(fields('type uri name ext', text), ['type', 'uri', 'name', 'ext']);
  const core = 'name description personality scenario first_mes mes_example'.split(' ');
  const standard = {
    ...fields(
      [
        ...core,
        'creator_notes',
        'creator',
        'character_version',
        'system_prompt',
        'post_history_instructions',
      ].join(' '),
      text
    ),
    tags: strings,
    alternate_greetings: strings,
    extensions: extension,
  };
  const v3 = {
    group_only_greetings: strings,
    nickname: text,
    source: strings,
    assets: list(asset, 4096),
    creator_notes_multilingual: {
      type: 'object',
      additionalProperties: text,
      propertyNames: { pattern: '^[a-z]{2}$' },
    },
    creation_date: natural,
    modification_date: natural,
  };
  const schemaFor = (isV3) =>
    dict(
      {
        spec: choice(isV3 ? 'chara_card_v3' : 'chara_card_v2'),
        spec_version: choice(isV3 ? '3.0' : '2.0'),
        data: dict({ ...standard, ...(isV3 ? v3 : {}), character_book: book }, [
          ...Object.keys(standard),
          ...(isV3 ? ['group_only_greetings'] : []),
        ]),
      },
      ['spec', 'spec_version', 'data']
    );
  const schema = schemaFor(true);
  const schemaV2 = structuredClone(schemaFor(false));
  const legacyEntry = schemaV2.properties.data.properties.character_book.properties.entries.items;
  legacyEntry.required = legacyEntry.required.filter((k) => k !== 'use_regex');
  legacyEntry.properties.id = { type: 'integer' };
  function blank() {
    return {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        ...Object.fromEntries(Object.keys(standard).map((k) => [k, ''])),
        alternate_greetings: [],
        group_only_greetings: [],
        tags: [],
        creation_date: Math.floor(Date.now() / 1000),
        extensions: {
          talkativeness: 0.5,
          fav: false,
          world: '',
          depth_prompt: { prompt: '', depth: 4, role: 'system' },
        },
      },
    };
  }
  function guard(root) {
    let count = 0;
    function visit(val, depth) {
      if (++count > 250000 || depth > 64) throw Error('JSON exceeds 250,000 values or 64 levels.');
      if (typeof val === 'number' && !Number.isFinite(val)) throw Error('JSON numbers must be finite.');
      if (Number.isInteger(val) && !Number.isSafeInteger(val))
        throw Error('A number exceeds the safe integer range. Put long IDs in quotes in the original JSON.');
      if (val && typeof val === 'object') {
        for (const key of Object.keys(val)) {
          if (['__proto__', 'prototype', 'constructor'].includes(key))
            throw Error('Unsafe object key in JSON.');
          visit(val[key], depth + 1);
        }
      }
    }
    visit(root, 0);
    return root;
  }
  function parse(value) {
    if (
      typeof value !== 'string' ||
      value.length > 8388608 ||
      new TextEncoder().encode(value).length > 8388608
    )
      throw Error('JSON must be text up to 8 MiB.');
    return guard(JSON.parse(value.replace(/^\uFEFF/, '')));
  }
  // Delimiter hints only. Unknown names and scoped macros belong to the host
  // and its extensions. Scan once, without executing text or recursing.
  function macroIssue(text) {
    if (typeof text !== 'string' || (!text.includes('{{') && !text.includes('}}'))) return '';
    const opened = [];
    let line = 1,
      start = 0,
      literal = 0,
      code = '',
      width = 0,
      fenced = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        line++;
        start = i + 1;
        continue;
      }
      if (!code && ch === '\\' && /[\\{}\x60~]/.test(text[i + 1])) {
        i++;
        continue;
      }
      if (ch === '\x60' || ch === '~') {
        const atStart = i - start <= 3 && /^ *$/.test(text.slice(start, i));
        const run = i;
        while (text[i + 1] === ch) i++;
        const count = i - run + 1;
        if (code) {
          if (ch === code && (fenced ? atStart && count >= width : count === width)) code = '';
        } else if (ch === '\x60' || (atStart && count >= 3)) {
          code = ch;
          width = count;
          fenced = atStart && count >= 3;
        }
        continue;
      }
      if (code) continue;
      if (ch === '{') {
        // SillyTavern treats extra opening braces before a macro as literals.
        if (text[i + 1] !== '{' || text[i + 2] === '{') {
          if (!opened.length) literal++;
        } else {
          if (opened.length >= 64)
            return 'Review macro nesting on line ' + line + '. Checks stop at 64 levels.';
          opened.push(line);
          i++;
        }
      } else if (ch === '}') {
        if (!opened.length && literal) literal--;
        else if (text[i + 1] === '}') {
          if (!opened.length) return 'Check the extra }} on line ' + line + '.';
          opened.pop();
          i++;
        }
      }
    }
    return opened.length ? 'Add }} to close the macro opened on line ' + opened.at(-1) + '.' : '';
  }
  function authoringWarnings(d, warnings) {
    const limit = 20;
    let truncated = false;
    function warn(message) {
      if (warnings.length < limit) warnings.push(message);
      else {
        warnings[limit - 1] = 'More warnings remain. Review these and check the card again.';
        truncated = true;
      }
    }
    function prose(label, value) {
      const issue = macroIssue(value);
      if (issue) warn(label + ' · ' + issue);
    }
    if (Array.isArray(d.extensions?.regex_scripts)) {
      const ids = new Set();
      for (const [i, rule] of d.extensions.regex_scripts.entries()) {
        if (!obj(rule)) continue;
        const prefix = 'Regex script ' + (i + 1) + ' ';
        if (rule.id && ids.has(rule.id))
          warn(prefix + 'shares an ID. Give each script a different ID before reordering in SillyTavern.');
        ids.add(rule.id);
        if (!rule.disabled) {
          if (typeof rule.findRegex !== 'string' || !rule.findRegex.trim())
            warn(prefix + 'needs a search pattern.');
          if (!Array.isArray(rule.placement) || !rule.placement.some((n) => [1, 2, 3, 5, 6].includes(n)))
            warn(prefix + 'has no placement supported by SillyTavern 1.19.1.');
          if (
            rule.minDepth != null &&
            rule.maxDepth != null &&
            rule.minDepth >= 0 &&
            rule.maxDepth >= 0 &&
            rule.minDepth > rule.maxDepth
          )
            warn(prefix + 'has a minimum depth greater than its maximum.');
        }
        if (truncated) return;
      }
    }
    for (const [key, label] of [
      ['description', 'Description'],
      ['personality', 'Personality'],
      ['scenario', 'Scenario'],
      ['first_mes', 'First message'],
      ['mes_example', 'Example dialogue'],
      ['system_prompt', 'System prompt'],
      ['post_history_instructions', 'Post-history instructions'],
      ['creator_notes', 'Creator notes'],
    ])
      prose(label, d[key]);
    prose('Character’s note', d.extensions?.depth_prompt?.prompt);
    const normalizeLines = (s) => s.trim().replace(/\r\n?/g, '\n');
    const seen = new Map([[normalizeLines(d.first_mes), 'the first message']]);
    for (const [list, name] of [
      [d.alternate_greetings, 'Alternate greeting'],
      [d.group_only_greetings, 'Group greeting'],
    ]) {
      if (!Array.isArray(list)) continue;
      for (const [i, value] of list.entries()) {
        if (typeof value !== 'string') continue;
        const key = normalizeLines(value);
        const label = name + ' ' + (i + 1);
        if (!key) warn(label + ' is empty.');
        else if (seen.has(key)) warn(label + ' repeats ' + seen.get(key) + '.');
        else seen.set(key, label.toLowerCase());
        prose(label, value);
        if (truncated) return;
      }
    }
    if (obj(d.creator_notes_multilingual)) {
      for (const key of Object.keys(d.creator_notes_multilingual)) {
        if (/^[a-z]{2}$/.test(key)) prose('Creator notes · ' + key, d.creator_notes_multilingual[key]);
        if (truncated) return;
      }
    }
    prose('Lorebook description', d.character_book?.description);
    if (Array.isArray(d.character_book?.entries)) {
      for (const [i, entry] of d.character_book.entries.entries()) {
        prose('Lore entry ' + (i + 1), entry?.content);
        if (truncated) return;
      }
    }
  }
  function validate(input) {
    const errors = [],
      warnings = [];
    const result = { errors, warnings };
    try {
      guard(input);
    } catch (e) {
      errors.push(e.message);
      return result;
    }
    function check(value, rule, path) {
      if (errors.length >= 30) return;
      if (!rule.type && !rule.enum) return;
      if (rule.enum) {
        if (!rule.enum.includes(value)) errors.push(path + ' must be one of ' + rule.enum.join(', ') + '.');
        return;
      }
      const types = [rule.type].flat();
      const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
      if (!types.includes(kind) && !(types.includes('integer') && Number.isSafeInteger(value))) {
        errors.push(path + ' must be ' + types.join(' or ') + '.');
        return;
      }
      if (kind === 'object') {
        for (const key of rule.required || [])
          if (!Object.hasOwn(value, key)) errors.push(path + '.' + key + ' is required.');
        for (const key of Object.keys(value)) {
          if (rule.propertyNames && !/^[a-z]{2}$/.test(key))
            errors.push(path + ' needs two-letter language codes.');
          const child = rule.properties?.[key] ?? rule.additionalProperties;
          if (child && (Object.hasOwn(child, 'type') || child.enum))
            check(value[key], child, path + '.' + key);
          if (errors.length >= 30) break;
        }
      }
      if (kind === 'array') {
        if (value.length > rule.maxItems) errors.push(path + ' exceeds ' + rule.maxItems + ' items.');
        else value.forEach((v, i) => check(v, rule.items, path + '[' + i + ']'));
      }
      if (kind === 'number' && (value < rule.minimum || value > rule.maximum))
        errors.push(
          path +
            ' must be between ' +
            rule.minimum +
            ' and ' +
            (rule.maximum ?? 'the safe integer limit') +
            '.'
        );
    }
    if (!obj(input)) {
      errors.push('Expected a character card object.');
      return result;
    }
    const legacy = !input.spec && !input.data;
    check(
      input,
      legacy ? dict(fields(core.join(' '), text), core) : input.spec === 'chara_card_v2' ? schemaV2 : schema,
      'card'
    );
    if (errors.length) return result;
    const d = legacy ? input : input.data;
    if (!d.name.trim()) errors.push('Give the character a name.');
    else if (
      !d.name
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
        .trim()
        .replace(/[. ]+$/, '') ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(d.name.trim())
    )
      errors.push('Choose a name SillyTavern can use as a filename.');
    else if (/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(d.name) || new TextEncoder().encode(d.name).length > 255)
      warnings.push('SillyTavern may shorten this name or strip filename characters.');
    if (!d.first_mes.trim()) warnings.push('The first message is empty.');
    if (d.extensions?.regex_scripts?.length)
      warnings.push('Review embedded regex scripts before enabling them in SillyTavern.');
    authoringWarnings(d, warnings);
    const ids = new Set();
    if (!legacy)
      d.character_book?.entries.forEach((item, i) => {
        const id = String(item.id ?? i);
        if (ids.has(id) || ['__proto__', 'constructor', 'prototype'].includes(id))
          errors.push('Lore entry ' + (i + 1) + ' needs a unique, safe ID.');
        ids.add(id);
        if (
          item.enabled &&
          !item.constant &&
          !item.keys.length &&
          !item.extensions.vectorized &&
          warnings.length < 20
        )
          warnings.push('Lore entry ' + (i + 1) + ' has no activation keys.');
      });
    if (input.spec === 'chara_card_v3' && d.assets) {
      for (const a of d.assets) {
        if (
          !/^[a-z0-9][a-z0-9_-]*$/.test(a.ext) ||
          !a.type.trim() ||
          !a.name.trim() ||
          !/^(https?:\/\/.+|data:.+;base64,.+|ccdefault:|embed(?:d)?ed:\/\/.+|__asset:.+)$/i.test(a.uri)
        ) {
          errors.push('Assets need a name, type, lowercase extension and valid URI.');
          break;
        }
      }
      for (const type of ['icon', 'background']) {
        const group = d.assets.filter((a) => a.type === type),
          main = group.filter((a) => a.name === 'main').length;
        if (main > 1 || (type === 'icon' && group.length > 1 && main !== 1))
          errors.push('Use a single main ' + type + ' asset.');
      }
    }
    return result;
  }
  // Both sources have passed guard(). Arrays, null, false, zero and empty
  // strings are explicit overrides. Preserve missing object members at any depth.
  function fillMissing(nested, flat) {
    for (const key of Object.keys(flat)) {
      if (!Object.hasOwn(nested, key)) nested[key] = flat[key];
      else if (obj(nested[key]) && obj(flat[key])) fillMissing(nested[key], flat[key]);
    }
  }
  const aliases = Object.freeze({
    char_name: 'name',
    char_persona: 'description',
    world_scenario: 'scenario',
    char_greeting: 'first_mes',
    example_dialogue: 'mes_example',
    creatorcomment: 'creator_notes',
  });
  function normalize(input) {
    guard(input);
    if (
      obj(input) &&
      (input.spec === 'lorebook_v3' ||
        (!input.spec &&
          !input.data &&
          (obj(input.entries) || Array.isArray(input.entries)) &&
          ![
            'char_name',
            'description',
            'first_mes',
            'personality',
            'char_persona',
            'scenario',
            'mes_example',
          ].some((k) => typeof input[k] === 'string')))
    )
      throw Error('Add this book to a character card with Lorebook → Import lorebook.');
    if (
      !obj(input) ||
      (Object.hasOwn(input, 'data') && !obj(input.data)) ||
      (!obj(input.data) && typeof input.name !== 'string' && typeof input.char_name !== 'string')
    )
      throw Error('Expected a character card with a name or data object.');
    // An unrecognized document must never be relabeled as a supported card.
    if (input.spec != null && !['chara_card_v1', 'chara_card_v2', 'chara_card_v3'].includes(input.spec))
      throw Error('Unsupported character card format. Choose a Tavern V1, V2, V3 or Gradio card.');
    if (input.spec_version != null) {
      const version = input.spec_version;
      if (
        !['number', 'string'].includes(typeof version) ||
        !/^\d+(?:\.\d+)?$/.test(String(version).trim()) ||
        Number(version) < 1 ||
        Number(version) > 3
      )
        throw Error(
          'Unsupported card version. Quill can upgrade versions 1.0 through 3.0 without downgrading a newer card.'
        );
    }
    const raw = structuredClone(input),
      old = !obj(raw.data);
    const legacy = old || raw.spec !== 'chara_card_v3';
    const base = blank();
    const source = old ? { ...raw } : raw.data;
    if (old) {
      delete source.spec;
      delete source.spec_version;
    }
    // Mixed V1/V2 exports sometimes omit a nested field but retain the flat
    // copy. Only recover absent values. An explicitly empty edit wins.
    if (!old) {
      for (const key of [...Object.keys(standard), ...Object.keys(v3), 'character_book']) {
        if (!Object.hasOwn(raw, key)) continue;
        if (!Object.hasOwn(source, key)) source[key] = raw[key];
        else if (obj(raw[key]) && obj(source[key])) fillMissing(source[key], raw[key]);
        delete raw[key];
      }
    }
    for (const [key, field] of Object.entries(aliases)) {
      // Honor deliberate empty values. Legacy aliases occur in both flat
      // files and the nested data produced by partially migrated editors.
      const nestedAlias = legacy || !Object.hasOwn(source, field);
      const value = nestedAlias && Object.hasOwn(source, key) ? source[key] : raw[key];
      if (!Object.hasOwn(source, field) && value !== undefined) source[field] = value;
      delete raw[key];
      if (nestedAlias) delete source[key];
    }
    if (legacy) {
      for (const key of Object.keys(standard)) if (key !== 'name' && source[key] === null) delete source[key];
      if (typeof source.character_version === 'number')
        source.character_version = String(source.character_version);
    }
    const d = { ...base.data, ...source };
    if (source.creation_date === undefined) delete d.creation_date;
    if (typeof d.tags === 'string')
      d.tags = d.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    if (typeof d.alternate_greetings === 'string') d.alternate_greetings = [d.alternate_greetings];
    if (source.extensions != null && !obj(source.extensions))
      throw Error('Card extensions must be an object.');
    const e = (d.extensions = { ...base.data.extensions, ...source.extensions });
    if (e.depth_prompt != null && !obj(e.depth_prompt)) throw Error('Depth prompt must be an object.');
    const legacyDepth = {};
    if (legacy) {
      // Keep unrelated plugin fields with these names when their shape is
      // not a known ST alias. Do not promote scripts, URLs or image prompts.
      for (const from of old ? [d] : [raw, d]) {
        if (typeof from.world === 'string') {
          if (source.extensions?.world === undefined) e.world = from.world;
          delete from.world;
        }
        if (
          obj(from.depth_prompt) &&
          ['prompt', 'role', 'depth'].some((k) => Object.hasOwn(from.depth_prompt, k))
        ) {
          fillMissing(from.depth_prompt, legacyDepth);
          Object.assign(legacyDepth, from.depth_prompt);
          delete from.depth_prompt;
        }
      }
    }
    for (const field of ['prompt', 'depth', 'role']) {
      const alias = 'depth_prompt_' + field;
      const value = (legacy ? d[alias] : undefined) ?? raw[alias];
      if (value != null && !Object.hasOwn(legacyDepth, field)) legacyDepth[field] = value;
      delete raw[alias];
      if (legacy) delete d[alias];
    }
    if (obj(source.extensions?.depth_prompt)) fillMissing(source.extensions.depth_prompt, legacyDepth);
    e.depth_prompt = {
      ...base.data.extensions.depth_prompt,
      ...legacyDepth,
      ...source.extensions?.depth_prompt,
    };
    if (Array.isArray(e.regex_scripts))
      e.regex_scripts = e.regex_scripts.map((s) => {
        if (!obj(s)) return s;
        if (
          typeof s.substituteRegex === 'boolean' ||
          (typeof s.substituteRegex === 'string' && /^[012]$/.test(s.substituteRegex))
        )
          s.substituteRegex = Number(s.substituteRegex);
        // SillyTavern assigns IDs to legacy scripts without changing their state.
        if (!s.id) s.id = crypto.randomUUID();
        if (s.disabled == null && script.required.every((k) => k === 'disabled' || s[k] != null))
          s.disabled = false;
        if (script.required.every((k) => s[k] != null)) return s;
        return {
          ...s,
          scriptName: s.scriptName ?? '',
          findRegex: s.findRegex ?? '',
          replaceString: s.replaceString ?? '',
          trimStrings: s.trimStrings ?? [],
          placement: s.placement ?? [],
          disabled: true,
        };
      });
    e.talkativeness =
      source.extensions?.talkativeness ?? (legacy ? d.talkativeness : undefined) ?? raw.talkativeness ?? 0.5;
    for (const [o, k] of [
      [e, 'talkativeness'],
      [e.depth_prompt, 'depth'],
    ])
      if (typeof o[k] === 'string' && o[k].trim()) o[k] = Number(o[k]);
    e.fav = [true, 'true'].includes(source.extensions?.fav ?? (legacy ? d.fav : undefined) ?? raw.fav);
    if (legacy) {
      delete d.talkativeness;
      delete d.fav;
    }
    if (d.character_book === null) delete d.character_book;
    const b = d.character_book;
    if (obj(b)) {
      b.extensions ??= {};
      if (Array.isArray(b.entries))
        for (const item of b.entries) {
          if (!obj(item)) continue;
          item.extensions ??= {};
          item.use_regex ??= false;
          if (item.case_sensitive != null && item.extensions.case_sensitive === undefined)
            item.extensions.case_sensitive = item.case_sensitive;
          if (item.position === undefined && item.extensions.position != null)
            item.position = item.extensions.position === 0 ? 'before_char' : 'after_char';
        }
    }
    for (const key of [
      'chat',
      'avatar',
      'json_data',
      'shallow',
      'create_date',
      'fav',
      'talkativeness',
      'creatorcomment',
    ]) {
      delete raw[key];
      if (old) delete d[key];
    }
    for (const k of [...core, 'tags', 'data']) delete raw[k];
    const card = { ...(old ? {} : raw), spec: base.spec, spec_version: base.spec_version, data: d };
    // Allow incomplete drafts but reject malformed inputs before binding them to controls.
    const { errors } = validate(card);
    const issues = errors.filter((e) => e !== 'Give the character a name.' && !e.startsWith('Choose a name'));
    if (issues.length) throw Error(issues.slice(0, 3).join(' '));
    return card;
  }
  function serialize(card, version = 3) {
    if (version !== 2 && version !== 3) throw Error('Use card version 2 or 3.');
    const out = normalize(card),
      d = out.data;
    const { errors } = validate(out);
    if (errors.length) throw Error(errors[0]);
    d.extensions.fav = false;
    for (const k of core) out[k] = d[k];
    Object.assign(out, {
      creatorcomment: d.creator_notes,
      avatar: 'none',
      fav: false,
      tags: d.tags,
      talkativeness: d.extensions.talkativeness,
    });
    if (version === 2) {
      out.spec = 'chara_card_v2';
      out.spec_version = '2.0';
      for (const k of Object.keys(v3)) delete d[k];
      // V2 only permits numeric IDs. Reserve implicit and explicit numeric slots first.
      const entries = d.character_book?.entries ?? [];
      const taken = new Set(entries.map((entry, i) => entry.id ?? i));
      let next = 0;
      for (const entry of entries)
        if (typeof entry.id === 'string') {
          while (taken.has(next)) next++;
          entry.id = next++;
        }
    } else if (d.modification_date !== 0) d.modification_date = Math.floor(Date.now() / 1000);
    return out;
  }
  function exportNotes({ data: d }, format) {
    const notes = [];
    if (format === 'v2') {
      const labels = {
        group_only_greetings: 'group greetings',
        nickname: 'nickname',
        source: 'sources',
        assets: 'assets',
        creator_notes_multilingual: 'translated notes',
        creation_date: 'creation time',
        modification_date: 'modification time',
      };
      const omitted = Object.keys(v3).filter((key) => {
        const v = d[key];
        if (obj(v)) return Object.keys(v).length;
        if (Array.isArray(v)) return v.length;
        return v != null && v !== '';
      });
      if (omitted.length) notes.push('V2 omits ' + omitted.map((key) => labels[key]).join(', ') + '.');
      if (d.character_book?.entries.some((e) => typeof e.id === 'string'))
        notes.push('V2 replaces text lore IDs with unique numbers.');
    }
    if (
      format === 'json' &&
      d.assets?.some((a) => /^(?:embed(?:d)?ed:\/\/|__asset:|ccdefault:)/i.test(a.uri))
    )
      notes.push('JSON keeps file references only. Use CHARX to include the files.');
    return notes;
  }
  // Compare a normalized draft against the decoded wire format. Keep this
  // independent of serialize(): a new field must be retained by default.
  function verifyExport(source, actual, version, packagedAssets = source.data.assets) {
    const fail = (path) => {
      throw Error('Export changed or omitted ' + path.slice(0, 160) + '.');
    };
    function same(want, got, path) {
      if (want === got) return;
      if (
        want === null ||
        got === null ||
        typeof want !== 'object' ||
        typeof got !== 'object' ||
        Array.isArray(want) !== Array.isArray(got)
      )
        fail(path);
      for (const key of Object.keys(want)) {
        const child = path + (Array.isArray(want) ? '[' + key + ']' : '.' + key.slice(0, 80));
        if (!Object.hasOwn(got, key)) fail(child);
        same(want[key], got[key], child);
      }
      if (Object.keys(want).length !== Object.keys(got).length) fail(path);
    }
    if (actual?.spec !== 'chara_card_v' + version || actual.spec_version !== version + '.0') fail('spec');
    const d = source.data,
      got = actual.data;
    if (!obj(got)) fail('data');
    const expected = { ...d, extensions: { ...d.extensions, fav: false } };
    if (version === 2) {
      for (const key of Object.keys(v3)) delete expected[key];
      const book = d.character_book;
      if (book) {
        const ids = new Set();
        const entries = book.entries.map((e, i) => {
          const next = got.character_book?.entries?.[i]?.id;
          const id = next ?? i;
          if (ids.has(id) || (typeof e.id === 'string' && !Number.isSafeInteger(next)))
            fail('data.character_book.entries[' + i + '].id');
          ids.add(id);
          return typeof e.id === 'string' ? { ...e, id: next } : e;
        });
        expected.character_book = { ...book, entries };
      }
    } else {
      if (d.modification_date !== 0) {
        if (!Number.isSafeInteger(got.modification_date) || got.modification_date <= 0)
          fail('data.modification_date');
        expected.modification_date = got.modification_date;
      }
      if (packagedAssets !== undefined) expected.assets = packagedAssets;
    }
    same(expected, got, 'data');
    const mirrors = {
      creatorcomment: d.creator_notes,
      fav: false,
      tags: d.tags,
      talkativeness: d.extensions.talkativeness,
    };
    for (const key of core) mirrors[key] = d[key];
    for (const [key, value] of Object.entries(mirrors)) same(value, actual[key], key);
    for (const [key, value] of Object.entries(source)) {
      if (!['spec', 'spec_version', 'data'].includes(key)) same(value, actual[key], key);
    }
  }
  globalThis.Cards = Object.freeze({
    blank,
    aliases,
    parse,
    normalize,
    serialize,
    validate,
    macroIssue,
    schema,
    exportNotes,
    verifyExport,
    characterSource,
  });
})();
