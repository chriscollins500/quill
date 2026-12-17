(() => {
  'use strict';
  const {
    el,
    icon,
    row,
    stack,
    grid,
    note,
    gap,
    toast,
    fail,
    button,
    mini,
    show,
    close,
    tokens,
    fmt,
    input,
    select,
    label,
    editText,
    download,
  } = UI;
  const titles = {
    profile: ['Profile', 'Character profile'],
    dialogue: ['Dialogue', 'Dialogue'],
    lore: ['Lorebook', 'Lorebook'],
    prompts: ['Prompts', 'Prompts'],
    advanced: ['Advanced', 'Advanced'],
  };
  const details = (title, ...children) =>
    el('details', 'group', el('summary', '', title), stack(...children));
  function jsonEdit(title, value, apply) {
    editText(title, JSON.stringify(value, null, 2), (text) => apply(Cards.parse(text)), {
      json: true,
      macros: false,
    });
  }
  function sections(tab, { doc, change, refresh, raw, check, compose }) {
    const d = doc.card.data,
      e = d.extensions;
    function bind(obj, key, name, placeholder, type) {
      const value = obj[key],
        isList = type === 'list' || type === 'lines';
      const sep = type === 'lines' ? '\n' : ',';
      const start = isList ? (value || []).join(sep) : value;
      const ctrl = input(
        name,
        start,
        placeholder,
        type === 'lines' ? 'area' : type === 'list' ? 'text' : type
      );
      if (type === 'lines') ctrl.rows = 2;
      if (isList) ctrl.dataset.delimited = 'true';
      ctrl.oninput = () =>
        change(() => {
          if (type === 'number' && !ctrl.value) delete obj[key];
          else
            obj[key] = isList
              ? ctrl.value
                  .split(sep)
                  .map((x) => (key === 'trimStrings' ? x : x.trim()))
                  .filter(Boolean)
              : type === 'number'
                ? Number(ctrl.value)
                : ctrl.value;
        }, ctrl);
      return ctrl;
    }
    const field = (obj, key, name, place = '', type = 'text') =>
      label(name, bind(obj, key, name, place, type));
    function area(obj, key, name, place = '', rows = 3, help = '') {
      const ctrl = bind(obj, key, name, place, 'area');
      ctrl.rows = rows;
      const counter = el('small', 'count');
      function count() {
        counter.textContent = '~' + fmt(tokens(ctrl.value)) + ' tokens';
      }
      count();
      ctrl.addEventListener('input', count);
      const expand = mini('grow', 'Expand ' + name, () =>
        editText(
          name,
          ctrl.value,
          (text) => {
            ctrl.value = text;
            ctrl.dispatchEvent(new Event('input'));
          },
          { place }
        )
      );
      const info = help ? mini('info', 'About ' + name, () => show(name, note(help))) : null;
      if (info) info.title = help;
      const container = label(name, ctrl, info, gap(), counter, expand);
      if (key !== 'replaceString' && Cards.macroIssue) {
        const hint = note('');
        hint.classList.add('accent');
        const update = () => {
          hint.textContent = Cards.macroIssue(ctrl.value);
          hint.hidden = !hint.textContent;
        };
        ctrl.addEventListener('input', update);
        update();
        container.append(hint);
      }
      return container;
    }
    function toggle(obj, key, name, defaultVal = false) {
      const ctrl = input(name, '', '', 'checkbox');
      ctrl.checked = obj[key] ?? defaultVal;
      ctrl.onchange = () => change(() => (obj[key] = ctrl.checked));
      return el('label', 'toggle', ctrl, name);
    }
    function pick(obj, key, name, options, fallback) {
      const pairs = options.map((x) => (Array.isArray(x) ? x : [x, x]));
      const v = obj[key] === undefined ? fallback : obj[key];
      if (!pairs.some(([k]) => k === v)) pairs.unshift([v, String(v ?? 'Default')]);
      const box = select(name, pairs, v);
      box.onchange = () => change(() => (obj[key] = pairs[box.selectedIndex][0]));
      return label(name, box);
    }
    function act(fn, focusLabel) {
      change(fn);
      refresh();
      if (focusLabel) {
        const control = [...document.querySelectorAll('#fields [aria-label]')]
          .filter((v) => v.getAttribute('aria-label') === focusLabel)
          .at(-1);
        if (!control) return;
        for (let p = control.parentElement; p; p = p.parentElement)
          if (p.tagName === 'DETAILS') p.open = true;
        control.focus({ preventScroll: true });
        control.scrollIntoView({ block: 'center' });
      }
    }
    function tags() {
      const ctrl = input('Tags', '', 'Add tag…');
      const box = el('div', 'tagbox tags');
      function paint() {
        box.replaceChildren();
        d.tags.forEach((tag, i) =>
          box.append(
            el(
              'span',
              'badge tone' + (i % 5),
              tag,
              mini('close', 'Remove ' + tag, () => {
                change(() => d.tags.splice(i, 1));
                paint();
                ctrl.focus();
              })
            )
          )
        );
        box.append(ctrl);
      }
      function add() {
        const items = ctrl.value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (!items.length) return;
        change(() => {
          for (const item of items) if (!d.tags.includes(item)) d.tags.push(item);
        });
        ctrl.value = '';
        paint();
      }
      ctrl.onkeydown = (ev) => {
        if (['Enter', ','].includes(ev.key) && !ev.isComposing) {
          ev.preventDefault();
          add();
          ctrl.focus();
        }
        if (!ctrl.value && ev.key === 'Backspace' && d.tags.length) {
          change(() => d.tags.pop());
          paint();
          ctrl.focus();
        }
      };
      ctrl.onblur = add;
      box.onclick = (ev) => {
        if (ev.target === box) ctrl.focus();
      };
      paint();
      return el('div', 'field', el('label', '', 'Tags'), box);
    }
    function profile() {
      const name = field(d, 'name', 'Character name', 'Give your character a name');
      name.querySelector('label').append(el('span', 'required', ' *'));
      const creator = field(d, 'creator', 'Creator', 'Your name or alias');
      return stack(
        grid(name, creator),
        tags(),
        area(
          d,
          'description',
          'Description',
          'Appearance, background, and the facts the model should always remember…',
          4,
          'Core facts included in every prompt. Use {{char}} and {{user}} to keep the card adaptable.'
        ),
        area(
          d,
          'personality',
          'Personality',
          'What drives them? How do they talk?',
          3,
          'Traits and mannerisms that guide every reply.'
        ),
        area(
          d,
          'scenario',
          'Scenario',
          'Where and how do {{char}} and {{user}} meet?',
          3,
          'Set up the relationship and circumstances. This stays in context after the opening message.'
        ),
        details(
          'Card details',
          grid(
            field(d, 'character_version', 'Character version', '1.0'),
            field(d, 'nickname', 'Nickname', 'Optional V3 display name')
          ),
          area(d, 'creator_notes', 'Creator notes', 'Reading notes, suggested settings, or credits…', 4),
          note('SillyTavern uses the character name for {{char}}. Some other clients use the V3 nickname.')
        )
      );
    }
    function dialogue() {
      function greetings(key, title, singular) {
        const list = d[key];
        return stack(
          row(
            el('h3', '', title),
            gap(),
            button(
              'Add',
              'plus',
              () => act(() => list.push(''), singular + ' ' + (list.length + 1)),
              'small',
              'Add ' + singular
            )
          ),
          ...list.map((_, i) =>
            el(
              'div',
              'group',
              stack(
                area(list, i, singular + ' ' + (i + 1), 'Write another opening…', 4),
                row(
                  key === 'alternate_greetings'
                    ? button(
                        'Make first',
                        null,
                        () =>
                          act(() => {
                            [d.first_mes, list[i]] = [list[i], d.first_mes];
                          }),
                        'small'
                      )
                    : button(
                        'Copy to alternates',
                        'copy',
                        () => {
                          if (!list[i].trim()) throw Error('Write the greeting first.');
                          if (d.alternate_greetings.includes(list[i]) || d.first_mes === list[i])
                            throw Error('This greeting is already available in SillyTavern.');
                          act(
                            () => d.alternate_greetings.push(list[i]),
                            'Alternate greeting ' + (d.alternate_greetings.length + 1)
                          );
                          toast('Also available in one-to-one chats. The group greeting is unchanged.');
                        },
                        'small'
                      ),
                  gap(),
                  i > 0
                    ? mini('arrow', 'Move up', () =>
                        act(() => {
                          [list[i - 1], list[i]] = [list[i], list[i - 1]];
                        })
                      )
                    : null,
                  mini('trash', 'Remove ' + singular, () => act(() => list.splice(i, 1)))
                )
              )
            )
          )
        );
      }
      return stack(
        area(
          d,
          'first_mes',
          'First message',
          'Write the opening in your character’s voice…',
          7,
          'Sets the tone, formatting and length for the conversation.'
        ),
        greetings('alternate_greetings', 'Alternate greetings', 'Alternate greeting'),
        area(
          d,
          'mes_example',
          'Example dialogue',
          '<START>\n{{user}}: Hello!\n{{char}}: What took you so long?',
          6,
          'Begin each example with <START>. Prefix individual lines with {{char}}: or {{user}}:.'
        ),
        row(
          button('Compose examples', 'dialogue', compose, 'small'),
          note('Write a conversation or paste a script.')
        ),
        greetings('group_only_greetings', 'Group-only greetings', 'Group greeting'),
        note(
          'SillyTavern 1.19.1 chooses the first message or an alternate in groups. Copy a V3 group greeting to alternates to make it eligible in both group and solo chats.'
        )
      );
    }
    function prompts() {
      const dep = e.depth_prompt;
      const range = input('Group chat talkativeness', '', '', 'range');
      range.min = 0;
      range.max = 1;
      range.step = 0.01;
      range.value = e.talkativeness;
      const value = el('strong', 'accent', Math.round(e.talkativeness * 100) + '%');
      range.oninput = () =>
        change(() => {
          e.talkativeness = Number(range.value);
          value.textContent = Math.round(range.value * 100) + '%';
        }, range);
      const sd = e.sd_character_prompt;
      return stack(
        area(
          d,
          'system_prompt',
          'System prompt',
          'Use {{original}} to include the user’s existing prompt…',
          4,
          'Overrides the default when the user enables character prompts in SillyTavern.'
        ),
        area(
          d,
          'post_history_instructions',
          'Post-history instructions',
          'Instructions to insert after the chat history…',
          4,
          'SillyTavern can prefer the card’s instructions over the user’s prompt.'
        ),
        area(dep, 'prompt', 'Character’s note', 'A reminder inserted at the chosen depth…', 3),
        grid(
          field(dep, 'depth', 'Depth', '4', 'number'),
          pick(
            dep,
            'role',
            'Role',
            [
              ['system', 'System'],
              ['user', 'User'],
              ['assistant', 'Assistant'],
            ],
            'system'
          )
        ),
        label('Group chat talkativeness', range, gap(), value),
        note(
          'Natural Order uses this chance when choosing speakers. Mentions and the fallback speaker can still activate a character at 0%. Mute a member in SillyTavern to silence them.'
        ),
        sd
          ? details(
              'Image generation',
              area(sd, 'positive', 'Positive prompt'),
              area(sd, 'negative', 'Negative prompt'),
              button(
                'Unshare image prompts',
                'close',
                () =>
                  act(() => {
                    e.sd_character_prompt = null;
                  }),
                'small'
              )
            )
          : button('Add image prompts', 'plus', () =>
              act(() => (e.sd_character_prompt = { positive: '', negative: '' }), 'Positive prompt')
            )
      );
    }
    function collection(obj, key, title, isArray) {
      return button(title, 'code', () =>
        jsonEdit(title, obj[key] ?? (isArray ? [] : {}), (v) => {
          if (!v || typeof v !== 'object' || Array.isArray(v) !== isArray)
            throw Error(isArray ? 'Expected an array.' : 'Expected an object.');
          const copy = structuredClone(doc.card);
          (obj === e ? copy.data.extensions : copy.data)[key] = v;
          const next = Cards.normalize(copy);
          act(() => CardIO.replaceCard(doc, next));
        })
      );
    }
    function scripts() {
      const scripts = e.regex_scripts || [];
      return details(
        'Regex scripts (' + scripts.length + ')',
        note(
          'These scoped scripts travel with the card. Quill never runs them. Review each one before enabling it in SillyTavern.'
        ),
        ...scripts.map((s, i) =>
          details(
            s.scriptName || 'Script ' + (i + 1),
            field(s, 'scriptName', 'Script name'),
            field(s, 'id', 'ID'),
            field(s, 'findRegex', 'Find regex', '/expression/gi'),
            area(s, 'replaceString', 'Replace with'),
            field(s, 'trimStrings', 'Trim strings · one per line', '', 'lines'),
            pick(
              s,
              'substituteRegex',
              'Substitute macros',
              [
                [0, 'Off'],
                [1, 'Raw'],
                [2, 'Escaped'],
              ],
              0
            ),
            grid(
              field(s, 'minDepth', 'Min depth', 'Any', 'number'),
              field(s, 'maxDepth', 'Max depth', 'Any', 'number')
            ),
            grid(
              ...['disabled', 'markdownOnly', 'promptOnly', 'runOnEdit'].map((k, i) =>
                toggle(s, k, ['Disabled', 'Display only', 'Prompt only', 'Run on edit'][i])
              )
            ),
            el('h3', '', 'Placement'),
            grid(
              ...[
                [1, 'User input'],
                [2, 'AI output'],
                [3, 'Slash commands'],
                [5, 'World info'],
                [6, 'Reasoning'],
              ].map(([n, name]) => {
                const c = input(name, '', '', 'checkbox');
                c.checked = s.placement?.includes(n) ?? false;
                c.onchange = () =>
                  change(
                    () =>
                      (s.placement = c.checked
                        ? [...(s.placement || []), n]
                        : (s.placement || []).filter((v) => v !== n))
                  );
                return el('label', 'toggle', c, name);
              })
            ),
            button('Remove script', 'trash', () => act(() => scripts.splice(i, 1)))
          )
        ),
        row(
          button('Add script', 'plus', () =>
            act(
              () =>
                (e.regex_scripts ??= []).push({
                  id: crypto.randomUUID(),
                  scriptName: '',
                  findRegex: '',
                  replaceString: '',
                  trimStrings: [],
                  placement: [2],
                  disabled: true,
                  markdownOnly: false,
                  promptOnly: false,
                  runOnEdit: true,
                  substituteRegex: 0,
                  minDepth: null,
                  maxDepth: null,
                }),
              'Script name'
            )
          ),
          collection(e, 'regex_scripts', 'Script JSON', true)
        )
      );
    }
    function assets() {
      const list = d.assets || [];
      function attach() {
        const file = input('File', '', '', 'file');
        const kind = select('Asset type', ['emotion', 'background', 'user_icon', 'icon', 'other'], 'emotion');
        const name = input('Asset name', '', 'e.g. happy');
        file.onchange = () => {
          if (!name.value) name.value = file.files[0]?.name.replace(/\.[^.]+$/, '') || '';
        };
        const save = button(
          'Attach file',
          'plus',
          async () => {
            const f = file.files[0];
            if (!f || !name.value.trim()) throw Error('Choose a file and give it a name.');
            const ext = f.name.match(/\.([a-z0-9]{1,12})$/i)?.[1].toLowerCase() || 'unknown';
            const folder = f.type.startsWith('image/')
              ? 'images'
              : f.type.startsWith('audio/')
                ? 'audio'
                : f.type.startsWith('video/')
                  ? 'video'
                  : 'other';
            const path = 'assets/' + kind.value + '/' + folder + '/' + crypto.randomUUID() + '.' + ext;
            if (
              f.size > CardCodec.limits.entry ||
              [...doc.files.values()].reduce((s, v) => s + v.length, f.size) > CardCodec.limits.expanded
            )
              throw Error('Keep each attachment within 64 MiB and the package within 128 MiB.');
            const bytes = new Uint8Array(await f.arrayBuffer());
            if (kind.value === 'icon' && name.value.trim() === 'main')
              throw Error('Use Change portrait for the main icon.');
            act(() => {
              doc.files.set(path, bytes);
              if (!CardIO.mainOf(d.assets))
                (d.assets ??= []).unshift({ type: 'icon', name: 'main', ext: 'png', uri: 'ccdefault:' });
              d.assets.push({ name: name.value.trim(), type: kind.value, ext, uri: 'embeded://' + path });
            });
            close();
          },
          'primary'
        );
        show('Attach asset', stack(file, grid(label('Asset type', kind), label('Asset name', name)), save));
      }
      return details(
        'Assets (' + list.length + ')',
        note(
          'CHARX includes the portrait and attached files. External URLs stay as references. Review the archive before sharing.'
        ),
        ...list.slice(0, 100).map((a, i) =>
          row(
            el('span', 'wrap', a.type + ' · ' + a.name + ' (' + a.ext + ')'),
            gap(),
            globalThis.Byaf?.nativePath(CardIO.pathOf(a))
              ? note('Scenarios & images')
              : mini('trash', 'Remove asset', () =>
                  act(() => {
                    const next = structuredClone(doc.card);
                    next.data.assets.splice(i, 1);
                    CardIO.replaceCard(doc, next);
                  })
                )
          )
        ),
        row(button('Attach file', 'plus', attach), collection(d, 'assets', 'Asset JSON', true)),
        ...[...doc.files.keys()]
          .filter(
            (path) => !globalThis.Byaf?.nativePath(path) && !list.some((a) => CardIO.pathOf(a) === path)
          )
          .map((path) =>
            row(
              note('Extra file · ' + path),
              mini('trash', 'Remove extra file', () => act(() => doc.files.delete(path)))
            )
          )
      );
    }
    function translations() {
      const notes = d.creator_notes_multilingual || {};
      const code = input('Language code', '', 'e.g. fr');
      code.maxLength = 2;
      const add = button('Add language', 'plus', () => {
        const key = code.value.trim().toLowerCase();
        if (!/^[a-z]{2}$/.test(key)) throw Error('Enter a two-letter ISO 639-1 language code.');
        if (Object.hasOwn(notes, key)) throw Error('There are already notes for this language.');
        act(() => ((d.creator_notes_multilingual ??= {})[key] = ''), 'Creator notes · ' + key);
      });
      return stack(
        ...Object.keys(notes).map((key) =>
          stack(
            area(notes, key, 'Creator notes · ' + key),
            row(button('Remove ' + key, 'trash', () => act(() => delete notes[key]), 'small'))
          )
        ),
        grid(label('Language code', code), add),
        collection(d, 'creator_notes_multilingual', 'Translations JSON', false)
      );
    }
    function sources() {
      const nested = (group, key) => ({
        get value() {
          return e[group]?.[key];
        },
        set value(v) {
          (e[group] ??= {})[key] = v;
        },
      });
      const url = note('');
      const display = () => {
        url.textContent = Cards.characterSource(e) || 'No source selected by SillyTavern.';
      };
      const form = stack(
        el('strong', '', 'Source shown by SillyTavern'),
        url,
        note(
          'SillyTavern uses the first available source below. For RisuAI, the first line must start with risurealm:. Quill never opens these links.'
        ),
        grid(
          field(nested('chub', 'full_path'), 'value', 'Chub path', 'creator/card'),
          field(e, 'pygmalion_id', 'Pygmalion ID')
        ),
        grid(
          field(e, 'github_repo', 'GitHub repository', 'owner/repository'),
          field(e, 'source_url', 'Source URL')
        ),
        field(
          nested('risuai', 'source'),
          'value',
          'RisuAI sources',
          'risurealm:…',
          typeof e.risuai?.source === 'string' ? 'text' : 'lines'
        ),
        field(nested('perchance_data', 'slug'), 'value', 'Perchance slug'),
        note('V3 provenance is stored separately from the source link.')
      );
      form.addEventListener('input', display);
      display();
      return form;
    }
    function advanced() {
      return stack(
        grid(
          field(d, 'character_version', 'Character version', '1.0'),
          field(d, 'nickname', 'Nickname', 'V3 only')
        ),
        area(d, 'creator_notes', 'Creator notes', 'Usage notes, credits, or recommended settings…', 4),
        details(
          'Sources and translations',
          sources(),
          field(d, 'source', 'V3 sources · one per line', '', 'lines'),
          translations(),
          field(d, 'creation_date', 'Created · Unix seconds', 'Unknown', 'number'),
          toggle(
            {
              get hidden() {
                return d.modification_date === 0;
              },
              set hidden(on) {
                if (on) d.modification_date = 0;
                else delete d.modification_date;
              },
            },
            'hidden',
            'Hide modification time'
          ),
          note('Zero marks an unknown timestamp. Modification time updates on export unless hidden.')
        ),
        assets(),
        scripts(),
        details(
          'Custom data',
          note('All extension keys are preserved. Edit the complete JSON for app-specific fields.'),
          row(collection(d, 'extensions', 'Extensions', false), button('Full card JSON', 'code', raw))
        ),
        button('Run compatibility check', 'check', check)
      );
    }
    const create = {
      profile,
      dialogue,
      lore: () =>
        globalThis.loreSection({ d, field, area, toggle, pick, change, refresh, details, jsonEdit }),
      prompts,
      advanced,
    };
    return create[tab]();
  }
  globalThis.Sections = { titles, sections, jsonEdit };
})();
