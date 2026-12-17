// Guided example authoring. No card edits happen until the user accepts the complete field.
(() => {
  'use strict';
  const limit = { text: 131072, scenes: 80, turns: 512, perScene: 50 };
  const other = (speaker) => (speaker === 'user' ? 'char' : 'user');
  const role = (scene, i) => (i % 2 ? other(scene.first) : scene.first);
  const fresh = () => ({ first: 'user', lines: ['', ''] });
  const questions = [
    'What are you hiding behind your back?',
    'What do people get wrong about you?',
    'Why did you come back for me?',
    'If we leave tonight, what will you miss?',
    'Who taught you how to do that?',
    'When was the last time you changed your mind?',
  ];
  function checkSize(text) {
    if (typeof text !== 'string' || text.length > limit.text)
      throw Error(
        'The composer handles up to 131,072 characters. Use the main Example dialogue field for longer scripts.'
      );
  }
  function checkCounts(scenes) {
    if (!Array.isArray(scenes) || scenes.length < 1 || scenes.length > limit.scenes)
      throw Error('Use between 1 and 80 scenes.');
    let total = 0;
    for (const scene of scenes) {
      if (!['user', 'char'].includes(scene.first) || !Array.isArray(scene.lines) || !scene.lines.length)
        throw Error('Each scene needs a speaker and a message.');
      if (scene.lines.length > limit.perScene || (total += scene.lines.length) > limit.turns)
        throw Error('Use up to 50 messages per scene and 512 in total.');
    }
    return total;
  }
  function format(scenes) {
    checkCounts(scenes);
    const out = [];
    let size = 0;
    for (const [n, scene] of scenes.entries()) {
      out.push('<START>');
      for (const [i, value] of scene.lines.entries()) {
        const where = 'Scene ' + (n + 1) + ', message ' + (i + 1);
        if (typeof value !== 'string' || !value.trim()) throw Error(where + ' needs some text.');
        if (/<START>/i.test(value)) throw Error(where + ' contains a scene marker. Use Add scene instead.');
        if (/(?:^|[\r\n])[ \t]*\{\{(?:char|user)\}\}[ \t]*:/i.test(value))
          throw Error(where + ' has a speaker label. Write each message in its own box.');
        if ((size += value.length) > limit.text)
          throw Error('Shorten these examples to 131,072 characters or fewer.');
        out.push('{{' + role(scene, i) + '}}: ' + value.replace(/\r\n?/g, '\n'));
      }
    }
    const result = out.join('\n');
    checkSize(result);
    return result;
  }

  // Recognize explicit labels only. A third speaker or a repeated speaker
  // could otherwise become part of a previous message in SillyTavern.
  function parse(text, { name = '', reader = '' } = {}) {
    checkSize(text);
    const labels = new Map();
    const register = (speaker, names) => {
      for (const name of names) {
        const key = name.trim().toLowerCase();
        if (!key || key.includes(':') || key.includes('\n') || key.startsWith('{{')) continue;
        labels.set(key, labels.has(key) && labels.get(key) !== speaker ? 'ambiguous' : speaker);
      }
    };
    register('user', ['user', 'you', 'me', 'human', reader]);
    register('char', ['char', 'character', 'assistant', 'bot', name]);
    labels.set('{{char}}', 'char');
    labels.set('{{user}}', 'user');
    const scenes = [];
    let scene,
      pending,
      total = 0,
      separator = false;
    function finishLine() {
      if (!pending) return;
      const message = pending.body.join('\n');
      if (!message.trim()) throw Error('Line ' + pending.number + ' needs a message after the speaker name.');
      scene.lines.push(message);
      pending = null;
    }
    for (const [i, line] of text.replace(/\r\n?/g, '\n').split('\n').entries()) {
      const at = 'Line ' + (i + 1);
      if (line.trim().toUpperCase() === '<START>') {
        finishLine();
        if (separator) throw Error(at + ' starts another scene before the last one has any messages.');
        separator = true;
        scene = null;
        continue;
      }
      if (/<START>/i.test(line))
        throw Error(at + ' has an inline scene marker. Put <START> on its own line.');
      const colon = line.indexOf(':');
      const key = colon > 0 ? line.slice(0, colon).trim().toLowerCase() : '';
      const speaker = labels.get(key);
      if (!speaker) {
        if (!line.trim() && !pending) continue;
        if (!pending || (key && !/^\s*(?:https?:\/\/|\d{1,2}:\d{2}\b)/i.test(line)))
          throw Error(at + ' needs a recognized speaker. Set the names or use {{user}}: and {{char}}:.');
        pending.body.push(line);
        continue;
      }
      if (speaker === 'ambiguous')
        throw Error(at + ' could refer to either speaker. Use {{user}}: or {{char}}:.');
      finishLine();
      if (!scene) {
        if (scenes.length >= limit.scenes) throw Error('Use up to 80 scenes.');
        scene = { first: speaker, lines: [] };
        scenes.push(scene);
      }
      if (++total > limit.turns || scene.lines.length >= limit.perScene)
        throw Error('Use up to 50 messages per scene and 512 in total.');
      if (role(scene, scene.lines.length) !== speaker)
        throw Error(
          at +
            ' repeats the same speaker. Remove the second label to continue a message, or start a scene with <START>.'
        );
      separator = false;
      pending = { number: i + 1, body: [line.slice(colon + 1).replace(/^ /, '')] };
    }
    finishLine();
    if (separator) throw Error('The last scene is empty. Add a message after <START>.');
    if (!scenes.length) throw Error('Paste at least one labeled message.');
    format(scenes);
    return scenes;
  }

  function prepare(original, name) {
    checkSize(original);
    if (original === '') return { scenes: [fresh()], issue: '', reformat: false };
    try {
      const scenes = parse(original, { name });
      return { scenes, issue: '', reformat: format(scenes) !== original };
    } catch (error) {
      return { scenes: [fresh()], issue: error.message, reformat: false };
    }
  }
  function result(original, scenes, mode, confirmed = false) {
    const text = format(scenes);
    if (mode === 'append') {
      const combined = original + (/[\r\n]$/.test(original) ? '' : '\n') + text;
      checkSize(combined);
      return combined;
    }
    if (mode === 'replace' && !confirmed) throw Error('Review the original and confirm replacement first.');
    if (!['edit', 'replace'].includes(mode)) throw Error('Choose how to save your examples.');
    return text;
  }
  function open({ data, apply }) {
    const { el, row, gap, stack, grid, button, mini, select, note, label, input, show, fmt, tokens } = UI;
    const original = data.mes_example ?? '';
    const name = data.name?.trim() || 'Character';
    const nickname = name.length > 24 ? 'Character' : name;
    const initial = prepare(original, name);
    let scenes = initial.scenes,
      active = 0,
      mode = initial.issue ? 'append' : 'edit',
      confirmed = false;
    let removed = null;
    const speaker = (key) => (key === 'user' ? 'You' : nickname);
    const title = 'Compose examples';
    function details(caption, ...body) {
      return el('details', 'group', el('summary', '', caption), stack(...body));
    }
    function output(caption, text = '') {
      const field = input(caption, text, '', 'area');
      field.rows = 6;
      field.readOnly = true;
      field.className = 'mono';
      return field;
    }
    function paste() {
      const script = input(
        'Script',
        '',
        'You: Why did you come back?\n' + nickname + ': *Looks away.* I forgot to say goodbye.',
        'area'
      );
      script.rows = 7;
      const you = input('Your name in the script', '', 'You');
      const character = input('Character in the script', name);
      const preview = output('Converted examples');
      const summary = el('p', 'note');
      summary.setAttribute('role', 'status');
      function plan() {
        const parsed = parse(script.value, { reader: you.value, name: character.value });
        const keep = scenes.length === 1 && scenes[0].lines.every((x) => x === '') ? [] : scenes;
        const combined = [...keep, ...parsed];
        checkCounts(combined);
        if (combined.reduce((n, s) => n + s.lines.reduce((m, t) => m + t.length, 0), 0) > limit.text)
          throw Error('The combined examples are too long. Paste a shorter script.');
        return { parsed, combined, index: keep.length };
      }
      const add = button(
        'Add pasted scenes',
        'plus',
        () => {
          const { combined, index } = plan();
          scenes = combined;
          active = index;
          removed = null;
          draw();
        },
        'primary'
      );
      const inspect = () => {
        add.disabled = true;
        preview.value = '';
        summary.textContent = 'Use You and the character’s name, or set your own speaker names above.';
        if (!script.value) return;
        try {
          const { parsed } = plan();
          preview.value = format(parsed);
          summary.textContent =
            parsed.length +
            ' scene' +
            (parsed.length === 1 ? '' : 's') +
            ' · ' +
            checkCounts(parsed) +
            ' message' +
            (checkCounts(parsed) === 1 ? '' : 's');
          add.disabled = false;
        } catch (e) {
          summary.textContent = e.message;
        }
      };
      for (const ctrl of [script, you, character]) ctrl.oninput = inspect;
      inspect();
      show(
        'Paste a script',
        stack(
          note(
            'Put each speaker’s name and a colon before their message. To start another scene, put <START> on its own line.'
          ),
          grid(label('Your name in the script', you), label('Character in the script', character)),
          label('Script', script),
          summary,
          details('Preview converted text', preview),
          row(
            button('Back', 'left', () => draw()),
            gap(),
            add
          )
        ),
        'composer'
      );
      script.focus();
    }
    function draw(focus) {
      const scene = scenes[active];
      const list = el('div', 'stacked');
      const preview = output('Text saved to the card');
      const status = el('p', 'note');
      status.setAttribute('role', 'status');
      const source = (previewing = false) => {
        if ((data.mes_example ?? '') !== original)
          throw Error('Example dialogue changed while you were composing. Reopen the composer.');
        return result(original, scenes, mode, previewing || confirmed);
      };
      const save = button(
        mode === 'append' ? 'Append scenes' : mode === 'replace' ? 'Replace original' : 'Use examples',
        'check',
        () => apply(source()),
        'primary'
      );
      function update() {
        save.disabled = true;
        preview.value = '';
        try {
          preview.value = source(true);
          if (mode === 'replace' && !confirmed) {
            status.textContent = 'Review the original and confirm replacement first.';
            return;
          }
          save.disabled = preview.value === original;
          status.textContent =
            fmt(checkCounts(scenes)) +
            ' message' +
            (checkCounts(scenes) === 1 ? '' : 's') +
            ' · ~' +
            fmt(tokens(preview.value)) +
            ' tokens';
        } catch (e) {
          status.textContent =
            scene.lines.every((s) => !s) && scenes.length === 1 ? 'Write an exchange to begin.' : e.message;
        }
      }
      const content = stack(
        note(
          'Show how ' +
            nickname +
            ' sounds in a short exchange. Quill adds the speaker labels and scene markers.'
        )
      );
      if (initial.issue || initial.reformat) {
        const originalText = output('Original examples', original);
        content.append(details('View original examples', originalText));
        if (initial.issue) {
          content.append(
            note(
              (mode === 'append'
                ? 'The original will stay intact. '
                : 'Replacement will remove the original examples. ') + initial.issue
            )
          );
          const replace = input('Replace original instead of appending', '', '', 'checkbox');
          replace.checked = mode === 'replace';
          replace.onchange = () => {
            mode = replace.checked ? 'replace' : 'append';
            confirmed = false;
            draw();
          };
          content.append(el('label', 'toggle', replace, 'Replace original instead of appending'));
          if (mode === 'replace') {
            const verify = input('Confirm replacement', '', '', 'checkbox');
            verify.checked = confirmed;
            verify.onchange = () => {
              confirmed = verify.checked;
              update();
            };
            content.append(el('label', 'toggle', verify, 'I reviewed the original and want to replace it.'));
          }
        } else
          content.append(
            note(
              'Using these examples will standardize the speaker labels, line breaks and scene markers. Check the preview before saving.'
            )
          );
      }
      const selector = select(
        'Current scene',
        scenes.map((_, i) => [i, 'Scene ' + (i + 1) + ' of ' + scenes.length]),
        active
      );
      selector.onchange = () => {
        active = Number(selector.value);
        draw();
      };
      const addScene = button(
        'Add scene',
        'plus',
        () => {
          const next = [...scenes, fresh()];
          checkCounts(next);
          scenes = next;
          active = scenes.length - 1;
          removed = null;
          draw(0);
        },
        'small'
      );
      const menu = row(selector, addScene, button('Paste script', 'import', paste, 'small'));
      menu.classList.add('scene-menu');
      content.append(menu);
      const addLine = () => {
        const next = { ...scene, lines: [...scene.lines, ''] };
        checkCounts(scenes.map((s) => (s === scene ? next : s)));
        scene.lines = next.lines;
        removed = null;
        draw(scene.lines.length - 1);
      };
      const add = button('Add message', 'plus', addLine, 'small');
      const fields = [];
      const start = button(
        'Swap speakers',
        'undo',
        () => {
          scene.first = other(scene.first);
          draw();
        },
        'small'
      );
      for (const [i, line] of scene.lines.entries()) {
        const isUser = role(scene, i) === 'user';
        const placeholder = isUser
          ? questions[(active + Math.floor(i / 2)) % questions.length]
          : '*Folds the map.* That depends. Can you keep a secret?';
        const caption = speaker(role(scene, i)) + ' · Message ' + (i + 1);
        const box = input(caption, line, placeholder, 'area');
        box.rows = 2;
        const question = isUser
          ? button(
              'Try a question',
              null,
              () => {
                if (box.value) return;
                box.value = placeholder;
                box.dispatchEvent(new Event('input'));
                (fields[i + 1] || box).focus();
              },
              'small'
            )
          : null;
        if (question) question.hidden = !!line;
        box.oninput = () => {
          scene.lines[i] = box.value;
          if (question) question.hidden = !!box.value;
          update();
        };
        box.onkeydown = (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            if (fields[i + 1]) fields[i + 1].focus();
            else add.click();
          }
        };
        fields.push(box);
        const tail = i === scene.lines.length - 1 && i > 0;
        const field = label(
          caption,
          box,
          gap(),
          question,
          tail
            ? mini('trash', 'Remove last message', () => {
                const text = scene.lines.pop();
                removed = () => scene.lines.push(text);
                draw();
              })
            : null
        );
        if (!isUser) field.querySelector('label').classList.add('accent');
        list.append(field);
      }
      const del =
        scenes.length > 1
          ? mini('trash', 'Remove scene', () => {
              const index = active;
              const item = scenes.splice(index, 1)[0];
              active = Math.min(active, scenes.length - 1);
              removed = () => {
                scenes.splice(index, 0, item);
                active = index;
              };
              draw();
            })
          : null;
      const undo = removed
        ? button(
            'Undo removal',
            'undo',
            () => {
              removed();
              removed = null;
              draw();
            },
            'small'
          )
        : null;
      content.append(
        list,
        row(add, start, undo, gap(), del),
        details('Preview card text', preview),
        row(status, gap(), save)
      );
      update();
      show(title, content, 'composer');
      if (focus !== undefined) fields[focus]?.focus();
    }
    draw();
  }
  globalThis.Dialogue = Object.freeze({ parse, format, prepare, result, open });
})();
