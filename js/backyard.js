// Edit a detached BYAF archive. Existing media bytes and untouched JSON objects
// are retained verbatim. Native paths are data, never URLs or filesystem paths.
(() => {
  'use strict';
  const formats = {
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
  };
  const limit = 512;
  const newStory = (title) => ({
    schemaVersion: 1,
    title,
    narrative: '',
    formattingInstructions: '',
    firstMessages: [],
    exampleMessages: [],
    canDeleteExampleMessages: false,
    messages: [],
    promptTemplate: 'general',
    grammar: null,
    temperature: 1.2,
    topK: 40,
    topP: 0.9,
    minP: 0.1,
    minPEnabled: true,
    repeatPenalty: 1.05,
    repeatLastN: 256,
  });

  async function open({ doc, apply }) {
    const separate = Byaf.nativeChats(doc);
    const { el, icon, button, mini, label, input, select, stack, row, gap, grid, note, modal, show, close } =
      UI;
    const panel = UI.$('#panel');
    const { limits } = CardCodec;
    const root = el('div', 'backyard-editor');
    const notice = el('p', 'byaf-notice');
    notice.setAttribute('role', 'status');
    const frame = el('div', 'byaf-frame');
    const actions = el('div', 'byaf-actions');
    root.append(notice, frame, actions);
    show('Scenarios & images', root, 'backyard');
    const urls = new Set();
    function release() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    }
    const observer = new MutationObserver(() => {
      if (root.isConnected) return;
      observer.disconnect();
      release();
    });
    observer.observe(panel, { childList: true });
    const active = () => root.isConnected && modal.open;
    const status = (message = '', bad = false) => {
      notice.textContent = message;
      notice.classList.toggle('byaf-error', bad);
      if (message) modal.scrollTop = 0;
    };
    status('Reading scenes and artwork…');
    let working;
    try {
      working = await Byaf.workspace(doc);
    } catch (error) {
      if (active()) status(error.message, true);
      return;
    }
    if (!active()) return;
    const { manifest, character, scenarios, files } = working;
    const images = character.images ?? [];
    const paths = manifest.scenarios;
    if (
      !Array.isArray(scenarios) ||
      !Array.isArray(paths) ||
      paths.length !== scenarios.length ||
      !scenarios.length
    )
      throw Error('The scenario index does not match this archive.');
    let current = 0,
      view = 'Story',
      imagePage = 0,
      examplePage = 0,
      chatPage = 0,
      busy = false;
    const title = (s, i) => (typeof s.title === 'string' && s.title.trim()) || 'Scenario ' + (i + 1);
    const count = (n, s) => n + ' ' + s + (n === 1 ? '' : 's');
    const textField = (target, key, name, rows = 0, hint = '', onChange) => {
      const control = input(name, target[key] ?? '', hint, rows ? 'area' : 'text');
      if (rows) control.rows = rows;
      control.oninput = () => {
        target[key] = control.value;
        onChange?.(control.value);
      };
      return label(name, control);
    };
    const toggle = (object, key, name) => {
      const control = input(name, '', '', 'checkbox');
      control.checked = !!object[key];
      control.onchange = () => (object[key] = control.checked);
      return el('label', 'toggle', control, name);
    };
    function valid() {
      for (const ctrl of frame.querySelectorAll('input,select,textarea'))
        if (!ctrl.reportValidity()) return false;
      return true;
    }
    function task(fn) {
      return async () => {
        if (!active() || busy || !valid()) return;
        try {
          frame.inert = true;
          actions.inert = true;
          busy = true;
          await fn();
        } catch (error) {
          if (active()) status(error.message, true);
        } finally {
          frame.inert = false;
          actions.inert = false;
          busy = false;
        }
      };
    }
    function navigate(fn) {
      return () => {
        if (!busy && valid()) {
          const result = fn();
          draw(typeof result === 'string' ? result : '');
        }
      };
    }
    const save = button(
      'Apply changes',
      'check',
      task(() => apply(working)),
      'primary'
    );
    actions.append(button('Cancel', null, close, 'plain'), gap(), save);

    function imagePreview(path, name, kind) {
      const holder = el('div', 'byaf-preview ' + kind);
      const bytes = files.get(path);
      if (!bytes || !bytes.length) {
        holder.append(note(path ? 'Image missing' : 'No background'));
        return holder;
      }
      const type = formats[CardIO.extension(bytes)];
      if (!type) {
        holder.append(note('Preview unavailable'));
        return holder;
      }
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      urls.add(url);
      const picture = el('img');
      picture.alt = name;
      picture.decoding = 'async';
      picture.onerror = () => holder.replaceChildren(note('Preview unavailable'));
      picture.src = url;
      const zoom = button(
        picture,
        null,
        () => {
          const open = holder.classList.toggle('byaf-large');
          zoom.setAttribute('aria-expanded', String(open));
          zoom.title = (open ? 'Shrink ' : 'Enlarge ') + name;
          zoom.setAttribute('aria-label', zoom.title);
          zoom.scrollIntoView({ block: 'nearest' });
        },
        'byaf-zoom',
        'Enlarge ' + name
      );
      zoom.setAttribute('aria-expanded', 'false');
      zoom.append(icon('expand'));
      holder.append(zoom);
      return holder;
    }
    function addImage(background) {
      const name = background ? 'Choose background' : 'Add portrait';
      const picker = input(name, '', '', 'file');
      picker.hidden = true;
      picker.accept = Object.values(formats).join(',');
      const target = scenarios[current];
      picker.onchange = task(async () => {
        const file = picker.files[0];
        picker.value = '';
        if (!file) return;
        if (!background && images.length >= limit) throw Error('Keep at most 512 portraits.');
        if (!file.size || file.size > limits.entry) throw Error('Choose an image up to 64 MiB.');
        const original = new Uint8Array(await file.arrayBuffer());
        const ext = CardIO.extension(original);
        if (!formats[ext]) throw Error('Choose a PNG, JPEG, WebP or GIF.');
        // A portrait card must never bring another character's hidden text or
        // attachments along as a backdrop. Leave ordinary images byte-exact.
        let bytes = original;
        if (ext === 'png') {
          const png = CardCodec.readPng(bytes);
          if (png.card || png.files.size) bytes = CardIO.clean(bytes);
        }
        let total = bytes.length;
        for (const value of files.values()) total += value.length;
        if (total > limits.expanded || files.size >= limits.entries - 1)
          throw Error('This image exceeds the available archive space. Try a smaller image.');
        const bitmap = await createImageBitmap(new Blob([bytes], { type: formats[ext] }));
        try {
          if (
            bitmap.width * bitmap.height > limits.pixels ||
            Math.max(bitmap.width, bitmap.height) > limits.side
          )
            throw Error('Images are limited to 32 megapixels and 16,384 pixels per side.');
        } finally {
          bitmap.close();
        }
        if (!active()) return;
        const id = crypto.randomUUID() + '.' + ext;
        const image = {
          path: 'images/' + id,
          label: file.name.replace(/\.[^.]+$/, '').slice(0, 96) || 'Portrait',
        };
        const path = background ? 'backgrounds/' + id : Byaf.imagePath(working, image);
        if (files.has(path)) throw Error('Choose this image again to generate another filename.');
        files.set(path, bytes);
        if (background) target.backgroundImage = path;
        else {
          images.push(image);
          character.images = images;
          imagePage = Math.floor((images.length - 1) / 4);
        }
        draw(bytes !== original ? 'Only the picture was added. Embedded card metadata was removed.' : '');
      });
      return row(
        picker,
        button(name, 'image', () => picker.click(), 'small')
      );
    }
    function pageBar(items, n, size, move, name) {
      if (items.length <= size) return null;
      const last = Math.ceil(items.length / size);
      const left = mini(
        'left',
        'Previous ' + name,
        navigate(() => move(n - 1))
      );
      const right = mini(
        'right',
        'Next ' + name,
        navigate(() => move(n + 1))
      );
      left.disabled = n === 0;
      right.disabled = n + 1 >= last;
      return row(gap(), left, note(n + 1 + ' / ' + last), right);
    }
    function gallery() {
      const set = stack(
        row(el('b', '', 'Character portraits'), gap(), addImage(false)),
        note(
          'The first portrait is the cover. Select a picture to enlarge it. Your BYAF export keeps the original files.'
        )
      );
      if (!images.length) set.append(note('No portraits yet. Choose an image to set the cover.'));
      const list = el('div', 'byaf-gallery');
      const start = imagePage * 4;
      images.slice(start, start + 4).forEach((image, j) => {
        const i = start + j;
        const name = 'Portrait ' + (i + 1);
        const path = Byaf.imagePath(working, image);
        const action = i
          ? button(
              'Make main',
              null,
              navigate(() => {
                images.unshift(...images.splice(i, 1));
                imagePage = 0;
              }),
              'small',
              'Make portrait ' + (i + 1) + ' main'
            )
          : el('span', 'byaf-tag', icon('check'), 'Main');
        list.append(
          el(
            'div',
            'byaf-card',
            imagePreview(path, name, 'portrait'),
            stack(textField(image, 'label', name + ' label'), row(action))
          )
        );
      });
      set.append(list);
      const bar = pageBar(images, imagePage, 4, (p) => (imagePage = p), 'portraits');
      if (bar) set.append(bar);
      return set;
    }
    function background(s) {
      const heading = 'Scene background';
      const choices = [['', 'No background']];
      const unique = new Set();
      scenarios.forEach((scene, i) => {
        if (scene.backgroundImage && !unique.has(scene.backgroundImage)) {
          choices.push([scene.backgroundImage, 'From ' + (i + 1) + ' · ' + title(scene, i).slice(0, 60)]);
          unique.add(scene.backgroundImage);
        }
      });
      for (const path of files.keys())
        if (
          (path.startsWith('backgrounds/') || path.startsWith('scenarios/')) &&
          !unique.has(path) &&
          formats[CardIO.extension(files.get(path))]
        ) {
          choices.push([path, path.split('/').at(-1)]);
        }
      const pick = select(heading, choices, s.backgroundImage || '');
      pick.onchange = () => {
        if (pick.value) s.backgroundImage = pick.value;
        else delete s.backgroundImage;
        draw();
      };
      return el(
        'div',
        'byaf-bg',
        imagePreview(s.backgroundImage, heading, 'landscape'),
        stack(label(heading, pick), addImage(true))
      );
    }

    function story(s, menu) {
      const name = textField(s, 'title', 'Scenario title', 0, 'Give this chat a unique name', () => {
        menu.options[current].textContent = option(s, current);
      });
      const greeting = s.firstMessages?.[0] ?? { characterID: character.id, text: '' };
      const opening = textField(
        greeting,
        'text',
        'First message',
        3,
        'How does your character start the conversation?',
        () => {
          if (!s.firstMessages?.length) s.firstMessages = [greeting];
        }
      );
      const examples = s.exampleMessages ?? [];
      const add = button(
        'Add example',
        'plus',
        navigate(() => {
          examples.push({ characterID: character.id, text: '' });
          s.exampleMessages = examples;
          examplePage = Math.floor((examples.length - 1) / 4);
        }),
        'small'
      );
      const start = examplePage * 4;
      const list = examples
        .slice(start, start + 4)
        .map((ex, i) =>
          textField(ex, 'text', 'Example ' + (start + i + 1), 2, '#{character}: Follow me, {user}.')
        );
      return stack(
        name,
        separate
          ? note('Existing titles are SillyTavern filenames. Duplicate a chat to give the copy a new name.')
          : null,
        note('Use {character} and {user} for names. Quill converts both for SillyTavern.'),
        textField(s, 'narrative', 'Narrative', 4, 'Where are you? What just happened?'),
        opening,
        background(s),
        row(el('b', '', 'Example messages'), gap(), add),
        ...list,
        pageBar(examples, examplePage, 4, (p) => (examplePage = p), 'examples')
      );
    }
    function settings(s) {
      const number = (key, name) => {
        const field = input(name, s[key] ?? '', '', 'number');
        field.step = 'any';
        field.required = s[key] != null;
        field.oninput = () => {
          if (Number.isFinite(field.valueAsNumber)) {
            field.required = true;
            s[key] = field.valueAsNumber;
          }
        };
        return label(name, field);
      };
      const options = [
        ['', 'Automatic'],
        'general',
        'ChatML',
        'Llama3',
        'Gemma2',
        'CommandR',
        'MistralInstruct',
      ];
      if (s.promptTemplate && !options.includes(s.promptTemplate)) options.push(s.promptTemplate);
      const template = select('Prompt template', options, s.promptTemplate ?? '');
      template.onchange = () => {
        s.promptTemplate = template.value || null;
      };
      return stack(
        el('b', '', 'Character · all scenarios'),
        textField(character, 'displayName', 'Full display name', 0, character.name),
        toggle(character, 'isNSFW', 'Mark as NSFW in Backyard and SillyTavern'),
        el('b', '', 'Model · this scenario'),
        note(
          'Backyard saves these settings with this scenario. SillyTavern can apply its own preset when you chat.'
        ),
        grid(textField(s, 'model', 'Model', 0, 'Optional'), label('Prompt template', template)),
        textField(
          s,
          'formattingInstructions',
          'Formatting instructions',
          3,
          'Specify point of view, tone or response format.'
        ),
        grid(
          number('temperature', 'Temperature'),
          number('topK', 'Top K'),
          number('topP', 'Top P'),
          number('minP', 'Min P'),
          number('repeatPenalty', 'Repeat penalty'),
          number('repeatLastN', 'Repeat last N')
        ),
        toggle(s, 'minPEnabled', 'Enable Min P'),
        toggle(s, 'canDeleteExampleMessages', 'Allow Backyard to drop examples to save tokens'),
        textField(s, 'grammar', 'Grammar rules', 2, 'Optional model output constraints', (v) => {
          if (!v) s.grammar = null;
        })
      );
    }
    function history(s) {
      const messages = s.messages ?? [];
      const box = stack(
        note(
          messages.length
            ? separate
              ? 'Select a swipe to preview it. Make active changes the reply this chat opens with. Apply changes to keep the selection in your draft.'
              : 'Read-only • The BYAF archive includes these messages and all swipes. Check for private details before sharing.'
            : 'No saved messages. Conversations imported from Backyard appear here.'
        )
      );
      const start = chatPage * 10;
      if (globalThis.ByafHost?.reorders(s))
        box.append(
          note(
            'Choose SillyTavern BYAF for SillyTavern 1.19.1. Its standard importer would otherwise rearrange these turns.'
          )
        );
      messages.slice(start, start + 10).forEach((message, j) => {
        const user = message.type === 'human';
        const replies = user ? [message] : (message.outputs ?? []);
        const bubble = el('div', 'byaf-message' + (user ? ' byaf-human' : ''));
        const content = el('div', 'byaf-speech');
        const date = note('');
        const showReply = (reply) => {
          content.textContent = reply?.text ?? '';
          date.textContent = reply?.createdAt ?? '';
        };
        const heading = row(el('b', '', user ? 'You' : character.displayName || character.name), gap());
        if (replies.length > 1) {
          const latest = replies.reduce(
            (best, r, i) =>
              new Date(replies[best].activeTimestamp) >= new Date(r.activeTimestamp) ? best : i,
            0
          );
          const items = replies.map((_, i) => [i, 'Swipe ' + (i + 1) + (i === latest ? ' · Active' : '')]);
          const pick = select('Message ' + (start + j + 1) + ' swipe', items, latest);
          const activate = separate
            ? button(
                'Make active',
                'check',
                navigate(() => {
                  const selected = pick.selectedIndex;
                  const when = Date.now();
                  replies.forEach((reply, i) => {
                    reply.activeTimestamp = new Date(when - Number(i !== selected)).toISOString();
                  });
                  return 'Swipe ' + (selected + 1) + ' is now active in this draft.';
                }),
                'small',
                'Make selected swipe active for message ' + (start + j + 1)
              )
            : null;
          pick.onchange = () => {
            showReply(replies[pick.selectedIndex]);
            if (activate) activate.disabled = pick.selectedIndex === latest;
          };
          heading.append(pick);
          if (activate) bubble.append(activate);
          pick.onchange();
        } else showReply(replies[0]);
        bubble.prepend(heading, content, date);
        box.append(bubble);
      });
      const bar = pageBar(messages, chatPage, 10, (p) => (chatPage = p), 'messages');
      if (bar) box.prepend(bar);
      return box;
    }
    function choose(n) {
      current = n;
      chatPage = examplePage = 0;
      modal.scrollTop = 0;
    }
    function append(copy) {
      if (
        scenarios.length >= limit ||
        files.size + paths.filter((path) => !files.has(path)).length >= limits.entries - 1
      )
        throw Error('This archive has no room for another scenario.');
      const source = scenarios[current];
      const base = copy ? title(source, current).slice(0, 64) + ' copy' : 'Scenario';
      let n = copy ? 1 : scenarios.length + 1;
      let next;
      const names = new Set(scenarios.map((scene, i) => title(scene, i).toLowerCase()));
      do {
        next = base + (n === 1 ? '' : ' ' + n);
        n++;
      } while (names.has(next.toLowerCase()));
      const added = copy ? structuredClone(source) : newStory(next);
      added.title = next;
      // Keep the original opaque scenario ID when a native chat is copied.
      // Two branches can have identical visible turns but different links.
      const origin =
        copy && separate && paths[current].match(/(?:^scenarios\/|--from-)([a-f0-9-]{36})\.json$/i);
      const path = 'scenarios/' + crypto.randomUUID() + (origin ? '--from-' + origin[1] : '') + '.json';
      if (files.has(path) || paths.includes(path)) throw Error('Try adding this scenario again.');
      scenarios.push(added);
      paths.push(path);
      view = 'Story';
      choose(scenarios.length - 1);
      draw(copy && added.messages?.length ? 'The copy includes chat history. Review it before sharing.' : '');
      frame.querySelector('input[aria-label="Scenario title"]').select();
    }
    const option = (s, i) => i + 1 + ' · ' + title(s, i).slice(0, 96);
    function draw(message = '') {
      release();
      status(message);
      const s = scenarios[current];
      const menu = select(
        'Scenario',
        scenarios.map((v, i) => [i, option(v, i)]),
        current
      );
      menu.onchange = () => {
        if (!valid()) {
          menu.selectedIndex = current;
          return;
        }
        choose(menu.selectedIndex);
        draw();
      };
      const first = button(
        'Make first',
        'arrow',
        navigate(() => {
          scenarios.unshift(...scenarios.splice(current, 1));
          paths.unshift(...paths.splice(current, 1));
          choose(0);
          return separate
            ? 'This chat opens first. Your character card keeps its own greeting.'
            : 'This scenario will supply the card’s opening when you apply changes.';
        }),
        'small'
      );
      const top = el(
        'div',
        'byaf-picker',
        menu,
        button(
          'New',
          'plus',
          () => {
            if (valid()) append(false);
          },
          'small'
        ),
        button(
          'Duplicate',
          'copy',
          () => {
            if (valid()) append(true);
          },
          'small'
        )
      );
      const info = row(
        current ? first : el('span', 'byaf-tag', icon('check'), 'First scenario'),
        note(
          separate
            ? 'Edits to this chat leave the card’s default prompts and greetings unchanged.'
            : current
              ? 'This opens as a separate chat in SillyTavern.'
              : 'Sets the character’s opening in SillyTavern.'
        )
      );
      const tabs = el('div', 'byaf-tabs');
      const pages = {
        Story: () => story(s, menu),
        Images: gallery,
        History: () => history(s),
        Settings: () => settings(s),
      };
      for (const key of Object.keys(pages)) {
        const tab = button(
          key,
          null,
          navigate(() => {
            view = key;
            modal.scrollTop = 0;
          }),
          'plain'
        );
        tab.setAttribute('aria-pressed', String(view === key));
        tabs.append(tab);
      }
      const summary = note(
        [
          count(scenarios.length, 'scenario'),
          count(images.length, 'portrait'),
          count((s.messages?.length ?? 0) + (separate ? s.firstMessages.length : 0), 'saved message') +
            ' in this chat',
        ].join('  ·  ')
      );
      frame.replaceChildren(stack(top, info, tabs, pages[view](), summary));
    }
    draw();
  }
  globalThis.Backyard = Object.freeze({ open });
})();
