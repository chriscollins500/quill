// Static inspection only. A preset is data. Never compile a template, open links or run its macros.
(() => {
  'use strict';
  const maxBytes = 2 * 1024 * 1024;
  const maxStory = 65536;
  const chat = { kind: 'chat', order: null, definitions: new Map(), formats: {} };
  const chatML = {
    kind: 'text',
    story:
      [
        'anchorBefore',
        'system',
        'wiBefore',
        'description',
        'personality',
        'scenario',
        'wiAfter',
        'persona',
        'anchorAfter',
      ]
        .map((k) => '{{#if ' + k + '}}{{' + k + '}}\n{{/if}}')
        .join('') + '{{trim}}',
  };
  function parse(text) {
    if (
      typeof text !== 'string' ||
      text.length > maxBytes ||
      new TextEncoder().encode(text).length > maxBytes
    )
      throw Error('Choose a preset up to 2 MiB.');
    let value;
    try {
      value = Cards.parse(text);
    } catch {
      throw Error('Cannot read this JSON safely. Export a fresh preset in SillyTavern.');
    }
    if (typeof value?.context?.story_string === 'string') {
      if (value.story_string != null || value.prompt_order != null)
        throw Error('This file combines multiple templates. Export just one.');
      value = value.context;
    }
    if (typeof value?.story_string === 'string') {
      if (value.story_string.length > maxStory) throw Error('Story String exceeds 65,536 characters.');
      if (value.prompt_order != null) throw Error('This file combines two preset types. Export just one.');
      return { kind: 'text', story: value.story_string };
    }
    if (!Array.isArray(value?.prompt_order) || !Array.isArray(value?.prompts))
      throw Error(
        'Choose a Context Template or Chat Completion preset JSON. Sampler and Instruct files do not define these slots.'
      );
    const global = value.prompt_order.filter((o) => [100001, '100001'].includes(o?.character_id));
    if (global.length !== 1 || !Array.isArray(global[0].order) || !global[0].order.length)
      throw Error(
        'No unique global Prompt Manager order (100001). Export a complete Chat Completion preset.'
      );
    function index(list, ordered) {
      if (list.length > 4096) throw Error('Too many prompts. Choose a preset with up to 4,096 prompts.');
      const items = new Map();
      for (const item of list) {
        if (
          typeof item?.identifier !== 'string' ||
          !item.identifier ||
          items.has(item.identifier) ||
          (ordered && typeof item.enabled !== 'boolean') ||
          (item.injection_trigger != null &&
            (!Array.isArray(item.injection_trigger) ||
              !item.injection_trigger.every((x) => typeof x === 'string'))) ||
          (item.forbid_overrides != null && typeof item.forbid_overrides !== 'boolean')
        )
          throw Error('Duplicate or invalid Prompt Manager settings. Export a fresh preset.');
        items.set(
          item.identifier,
          ordered
            ? item.enabled
            : {
                forbid: item.forbid_overrides === true,
                normal: !item.injection_trigger?.length || item.injection_trigger.includes('normal'),
                inChat: item.injection_position === 1,
              }
        );
      }
      return items;
    }
    const formats = {};
    for (const key of ['personality', 'scenario', 'wi']) {
      const format = value[key + '_format'];
      if (format != null && typeof format !== 'string') throw Error('Invalid Prompt Manager format.');
      if (format) formats[key] = format;
    }
    return {
      kind: 'chat',
      order: index(global[0].order, true),
      definitions: index(value.prompts, false),
      formats,
    };
  }

  // Count output slots only, never the name in {{#if name}}. An ordinary #if
  // around its own field passes whenever that field has usable text.
  function storySlots(story) {
    const positions = new Map(),
      frames = [];
    let unusual = false;
    for (let start = 0; start < story.length;) {
      const i = story.indexOf('{{', start);
      if (i < 0) break;
      const comment = story.startsWith('{{!--', i),
        triple = story.startsWith('{{{', i);
      const close = comment ? '--}}' : triple ? '}}}' : '}}';
      const j = story.indexOf(close, i + 2);
      if (j < 0) {
        unusual = true;
        break;
      }
      start = j + close.length;
      if (comment) continue;
      if (i > 0 && story[i - 1] === '\\') {
        unusual = true;
        continue;
      }
      const token = story
        .slice(i + (triple ? 3 : 2), j)
        .replace(/^~|~$/g, '')
        .trim();
      if (token.startsWith('!')) continue;
      if (/^#if\s+\w+$/.test(token)) {
        if (frames.length >= 64) {
          unusual = true;
          break;
        }
        frames.push(token.slice(3).trim());
      } else if (token === '/if') {
        if (!frames.pop()) unusual = true;
      } else if (/^(?:&\s*|this\.)?\w+$/.test(token)) {
        const key = token.replace(/^(?:&\s*|this\.)/, '');
        const simple = frames.every((f) => f === key);
        positions.set(key, simple || positions.get(key) === true);
      } else unusual = true;
    }
    return { positions, unusual: unusual || Boolean(frames.length) };
  }
  const ready = (reason) => ({ state: 'ready', reason });
  const blocked = (reason) => ({ state: 'blocked', reason });
  const review = (reason) => ({ state: 'review', reason });
  const empty = { state: 'empty', reason: 'Optional. Leave this blank unless it adds something useful.' };
  function inspect(d, preset = chat, options = {}) {
    const { preferSystem = true, preferAfter = true, enabled = true, examples = true } = options;
    const text = preset.kind === 'text';
    const slots = text ? storySlots(preset.story) : null;
    function story(name, alias) {
      if (slots.unusual)
        return review('Custom or incomplete Story String. Check this field in a live prompt.');
      const key = [name, alias].find((k) => slots.positions.get(k) === true);
      if (key) return ready('Story String contains {{' + key + '}}.');
      if ([name, alias].some((k) => slots.positions.has(k)))
        return review('The {{' + name + '}} slot depends on another condition.');
      return {
        ...blocked('Add {{' + name + '}} to the Story String in Advanced Formatting.'),
        missing: name,
      };
    }
    function marker(key, title, override = false) {
      const on = preset.order?.get(key);
      if (on === false) return blocked('Enable ' + title + ' in Prompt Manager.');
      const def = preset.definitions.get(key);
      const generated = [
        'charDescription',
        'charPersonality',
        'scenario',
        'worldInfoBefore',
        'worldInfoAfter',
      ].includes(key);
      if (preset.order && on === undefined && !generated)
        return blocked('Add ' + title + ' to the active prompt order.');
      if (override && def?.forbid)
        return blocked('Allow character overrides on ' + title + ' in Prompt Manager.');
      if (def?.normal === false && !generated && key !== 'main')
        return blocked('Allow normal replies in the triggers for ' + title + '.');
      if (def?.inChat) return review(title + ' uses in-chat placement. Check the active history and depth.');
      if (generated && on !== false) {
        if (key === 'scenario' || key === 'charPersonality') {
          const k = key === 'scenario' ? 'scenario' : 'personality';
          const format = preset.formats[k];
          if (format && !format.toLowerCase().includes('{{' + k + '}}'))
            return review('The custom ' + k + ' format may replace the field. Check for {{' + k + '}}.');
        }
        if (key.startsWith('worldInfo') && preset.formats.wi?.trim() && !preset.formats.wi.includes('{0}'))
          return review('Check the World Info format. Include {0} for the entry text.');
        if (preset.order && on === undefined)
          return review('No ordered marker. SillyTavern can still append ' + title + ' automatically.');
      }
      return ready(title + ' is enabled in Prompt Manager.');
    }
    function route(condition, ...args) {
      return text ? story(...condition) : marker(...args);
    }
    const lines = [];
    function add(id, label, content, route, blank = empty) {
      lines.push({ id, label, ...(content?.trim() ? route : blank) });
    }
    const history = text
      ? ready('The selected opening begins the conversation.')
      : marker('chatHistory', 'Chat History');
    add('opening', 'First message', d.first_mes, history, {
      state: 'empty',
      reason: 'Add an opening in Dialogue to give the user something to respond to.',
    });
    add(
      'description',
      'Description',
      d.description,
      route(['description'], 'charDescription', 'Char Description'),
      { state: 'empty', reason: 'Give the character a role or defining detail in Profile.' }
    );
    add(
      'personality',
      'Personality',
      d.personality,
      route(['personality'], 'charPersonality', 'Char Personality')
    );
    add('scenario', 'Scenario', d.scenario, route(['scenario'], 'scenario', 'Scenario'));
    const off =
      text &&
      !enabled &&
      blocked(
        'Enable System Prompt in Advanced Formatting. This switch also controls post-history instructions.'
      );
    add(
      'system',
      'System prompt',
      d.system_prompt,
      off ||
        (!preferSystem
          ? blocked('Turn on Prefer Char. Prompt for the card to override the main prompt.')
          : route(['system'], 'main', 'Main Prompt', true))
    );
    add(
      'post',
      'Post-history instructions',
      d.post_history_instructions,
      off ||
        (!preferAfter
          ? blocked('Enable the character post-history preference to use this instruction.')
          : text
            ? ready('Appended to chat separately from the Story String.')
            : marker('jailbreak', 'Post-History Instructions', true))
    );
    const direct = text && (slots.positions.has('mesExamples') || slots.positions.has('mesExamplesRaw'));
    add(
      'examples',
      'Example dialogue',
      d.mes_example,
      direct
        ? review(
            examples
              ? 'Story String includes examples. Keeping regular examples may duplicate them.'
              : 'Story String can still include examples with regular examples off.'
          )
        : !examples
          ? blocked('Allow examples in User Settings.')
          : text
            ? ready('Added outside the Story String when space permits.')
            : marker('dialogueExamples', 'Chat Examples')
    );
    const note = d.extensions?.depth_prompt;
    add(
      'note',
      'Character’s note',
      note?.prompt,
      history.state === 'ready'
        ? ready('Configured for depth ' + (note?.depth ?? 4) + ' as ' + (note?.role ?? 'system') + '.')
        : history
    );
    const counts = [0, 0, 0];
    for (const e of d.character_book?.entries || []) {
      if (!e.enabled || !e.content?.trim()) continue;
      const position = e.extensions?.position ?? (e.position === 'before_char' ? 0 : 1);
      counts[Math.min(2, position)]++;
    }
    for (const [i, id, name, slot, alias, identifier] of [
      [0, 'before', 'before', 'wiBefore', 'loreBefore', 'worldInfoBefore'],
      [1, 'after', 'after', 'wiAfter', 'loreAfter', 'worldInfoAfter'],
    ]) {
      if (!counts[i] && !d.extensions?.world) continue;
      const pass = route([slot, alias], identifier, 'World Info (' + name + ')');
      lines.push({
        id,
        label: 'World Info · ' + name,
        ...pass,
        reason:
          pass.reason + (pass.state === 'ready' ? ' Requires linked, active entries within budget.' : ''),
      });
    }
    if (counts[2])
      lines.push({
        id: 'other',
        label: 'Other lore positions',
        ...review('Check individual entries for depth, outlet, example or author’s note placement.'),
      });
    return lines;
  }

  function open(doc) {
    const { el, stack, row, gap, button, label, note, show, input, select } = UI;
    const d = doc.card.data;
    const choice = select(
      'Preset',
      [
        ['chat', 'Chat Completion · Default'],
        ['text', 'Text Completion · ChatML'],
      ],
      'chat'
    );
    const file = input('Preset JSON', '', '', 'file');
    file.accept = '.json,application/json';
    file.hidden = true;
    const message = el('p', 'note');
    message.setAttribute('role', 'status');
    const results = el('div', 'lab-report');
    const summary = el('strong');
    summary.setAttribute('aria-live', 'polite');
    const settings = row();
    settings.classList.add('lab-settings');
    const options = {};
    function option(key, title) {
      const check = input(title, '', '', 'checkbox');
      check.checked = options[key] = true;
      check.onchange = () => {
        options[key] = check.checked;
        refresh();
      };
      const control = el('label', 'toggle', check, title);
      settings.append(control);
      return control;
    }
    option('preferSystem', 'Prefer character prompt');
    option('preferAfter', 'Prefer character post-history');
    option('examples', 'Include examples');
    const system = option('enabled', 'System Prompt on');
    const box = input('Story String', '', 'Paste a Story String here', 'area');
    box.maxLength = maxStory;
    box.rows = 5;
    box.className = 'mono';
    const editor = el(
      'details',
      'group',
      el('summary', '', 'Try a Story String'),
      stack(
        label('Story String', box),
        row(
          button('Restore template', 'undo', load, 'small'),
          note('Test changes here without editing SillyTavern.')
        )
      )
    );
    box.oninput = refresh;
    // Keep the stored wording visible even when a preset blocks the field.
    // Only status and explanation change when a reader compares presets.
    const traceFields = new Map();
    function traceField(id, value, explanation) {
      const title = el('strong');
      const state = el('span', 'lab-state');
      const reason = note('');
      traceFields.set(id, { title, state, reason });
      return el(
        'div',
        'lab-line',
        row(title, gap(), state),
        el('div', 'change-text', value?.trim() ? value : 'No text stored'),
        reason,
        note(explanation)
      );
    }
    const trace = el(
      'details',
      'group',
      el('summary', '', 'Trace the opening, scenario and note'),
      stack(
        note(
          'These are your stored words. Quill estimates which can reach a solo prompt. To see what SillyTavern actually used, open Prompt Itemization for that reply.'
        ),
        traceField(
          'opening',
          d.first_mes,
          'The selected greeting starts the history. {{user}} becomes the user’s name.'
        ),
        traceField(
          'scenario',
          d.scenario,
          'Look for {{scenario}} in the template or format. A chat override can replace the card scenario.'
        ),
        traceField(
          'note',
          d.extensions?.depth_prompt?.prompt,
          'Depth counts back from the newest message. At depth 1 the note goes just before it.'
        ),
        note(
          'In a group using Swap, the selected greetings can stay in shared history. SillyTavern takes the scenario and character’s note from the current speaker. Check each speaker’s prompt separately.'
        )
      )
    );
    let custom = null,
      current = chat,
      serial = 0;
    function load() {
      serial++;
      current = choice.value === 'chat' ? chat : choice.value === 'text' ? chatML : custom;
      message.className = 'note';
      message.textContent =
        current === custom
          ? current.kind === 'chat'
            ? 'Chat Completion · global order 100001'
            : 'Text Completion · Context Template'
          : 'Or drop a Context Template or Chat Completion JSON here.';
      system.hidden = editor.hidden = current.kind !== 'text';
      box.value = current.story ?? '';
      refresh();
    }
    choice.onchange = load;
    function refresh() {
      const lines = inspect(
        d,
        current.kind === 'text' ? { kind: 'text', story: box.value } : current,
        options
      );
      const rank = { blocked: 0, review: 1, ready: 2, empty: 3 };
      const names = { blocked: 'Blocked', review: 'Check', ready: 'Eligible', empty: 'Empty' };
      lines.sort((a, b) => rank[a.state] - rank[b.state]);
      const count = (s) => lines.filter((l) => l.state === s).length;
      summary.textContent =
        count('ready') + ' eligible · ' + count('blocked') + ' blocked · ' + count('review') + ' to check';
      results.replaceChildren();
      for (const line of lines) {
        const field = traceFields.get(line.id);
        if (field) {
          field.title.textContent = line.label;
          field.state.textContent = names[line.state];
          field.reason.textContent = line.reason;
        }
        const color = { ready: 'lab-ready', empty: 'note', blocked: 'problem', review: 'accent' }[line.state];
        const card = el(
          'div',
          'lab-line lab-' + line.state,
          row(el('strong', '', line.label), gap(), el('span', 'lab-state ' + color, names[line.state])),
          note(line.reason)
        );
        if (line.missing && box.value.length + line.missing.length + 5 <= maxStory) {
          card.append(
            button(
              'Try adding {{' + line.missing + '}}',
              'plus',
              () => {
                editor.open = true;
                box.value += '\n{{' + line.missing + '}}';
                refresh();
                box.focus();
                box.setSelectionRange(box.value.length, box.value.length);
              },
              'small'
            )
          );
        }
        results.append(card);
      }
    }
    async function read(f) {
      if (!f) return;
      const n = ++serial;
      try {
        if (f.size > maxBytes) throw Error('Choose a preset up to 2 MiB.');
        const raw = await f.arrayBuffer();
        if (n !== serial || !choice.isConnected) return;
        const preset = parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
        custom = preset;
        choice.querySelector('[value=custom]')?.remove();
        choice.add(new Option(f.name, 'custom'));
        choice.value = 'custom';
        editor.open = false;
        load();
      } catch (e) {
        if (n !== serial || !choice.isConnected) return;
        message.className = 'problem';
        message.textContent = e.message + ' Still showing the previous preset.';
      }
    }
    file.onchange = () => {
      const f = file.files[0];
      file.value = '';
      read(f);
    };
    const bar = row(
      el('div', 'lab-source', choice),
      button('Load preset', 'import', () => file.click()),
      file
    );
    const root = stack(
      note(
        'See which parts of this card have a place in a new solo chat. Match the switches to your settings in SillyTavern.'
      ),
      bar,
      message,
      settings,
      editor,
      summary,
      trace,
      results,
      el(
        'details',
        'group',
        el('summary', '', 'What this check covers'),
        stack(
          note(
            'A local estimate for a normal reply in SillyTavern 1.19.1. The switches are test values. No model, network, template execution or changes to your draft.'
          ),
          note(
            'An eligible field can still be trimmed, overridden by chat settings or changed by extensions. Alternate greetings replace the opening when selected. Creator notes, tags and images are outside the default chat prompt.'
          ),
          note(
            'To use embedded lore, choose More → Import Card Lore in SillyTavern. Activation depends on keywords and budget. Check actual messages in Prompt Itemization.'
          )
        )
      )
    );
    root.ondragover = (e) => {
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        bar.classList.add('lab-drop');
      }
    };
    root.ondragleave = () => bar.classList.remove('lab-drop');
    root.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      bar.classList.remove('lab-drop');
      read(e.dataTransfer.files[0]);
    };
    load();
    show('Prompt inspector', root, 'prompt-lab');
  }
  globalThis.PromptLab = Object.freeze({ open, parse, inspect });
})();
