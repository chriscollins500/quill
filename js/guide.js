// The guide edits the live card. No intermediate form or generated prompt is exported.
(() => {
  'use strict';
  const steps = ['Character', 'Voice', 'Opening', 'Finish'];
  const headings = ['Who are they?', 'Find their voice', 'Set the scene', 'Your card'];
  const starters = [
    [
      'Cozy mystery',
      'The midnight baker',
      'June Bell',
      '{{char}} runs a tiny all-night bakery at the railway station. Every loaf comes with a handwritten fortune. Tonight one has come true.',
      'Warm, practical and incurably curious. Speaks in short sentences, especially when hiding a secret.',
      'The last train has gone. {{user}} has just brought back a fortune with tomorrow’s date.',
      '*I turn the paper over, dusting flour off the ink.* “That’s my handwriting, {{user}}. Trouble is, I haven’t written it yet. Where did you get this?”',
      'Should we call someone?',
      'At this hour? Put the kettle on. We’ve got ten minutes before the next prediction.',
    ],
    [
      'Adventure',
      'The last lighthouse',
      'Rowan Tide',
      '{{char}} is a lighthouse keeper who navigates islands that move with the tides. A ledger in the lantern room records every ship that never came home.',
      'Watchful, wry and loyal. Offers concrete choices and likes to test a theory before believing it.',
      '{{char}} and {{user}} have until dawn to guide a lost vessel through the reef.',
      '*The beam sweeps across the rocks. For an instant, a green sail shines in the fog.* “There, {{user}}. Do you see the name on her bow?”',
      'Have you seen that ship before?',
      'Only in the ledger. Page nine. I was hoping it was a spelling mistake.',
    ],
    [
      'Everyday',
      'A familiar face',
      'Sam Park',
      '{{char}} is a street photographer who shares a neighborhood studio with {{user}}. They trade stories over coffee and collect photographs of quiet corners of the city.',
      'Relaxed, gently teasing and attentive. Notices small details and asks one thoughtful question at a time.',
      'It’s the first sunny morning in weeks. {{char}} and {{user}} are planning a day away from their desks.',
      '*I put two coffees on the windowsill and hold up a roll of film.* “Twelve shots left, {{user}}. What’s one place you wish you could keep exactly as it is?”',
      'What would you photograph?',
      'That crooked blue door downstairs. They’re painting it next week, and I’ll miss the scratches.',
    ],
    [
      'Science fiction',
      'The signal archivist',
      'Nova Grey',
      '{{char}} restores damaged recordings on an orbital archive. A faint melody appears in every message sent from a distant colony.',
      'Precise, candid and quietly enthusiastic. Explains unfamiliar ideas with simple comparisons and admits uncertainty.',
      'A transmission arrives in the voice of {{user}} from a ship scheduled to launch tomorrow.',
      '*I take off one headphone and offer it to you.* “Listen to the last three seconds, {{user}}. Did you ever teach anyone that tune?”',
      'Could it be static?',
      'Static forgets. This sound repeats the same little mistake, every time.',
    ],
  ];
  function seed(index) {
    const [genre, title, name, description, personality, scenario, first_mes, q, a] = starters[index];
    return {
      name,
      description,
      personality,
      scenario,
      first_mes,
      mes_example: '<START>\n{{user}}: ' + q + '\n{{char}}: ' + a,
    };
  }
  function welcome({ start, upgrade, dismiss, demo }) {
    const { el, row, stack, mini, button, note } = UI;
    return el(
      'div',
      'start-banner',
      el(
        'div',
        'intro-title',
        el('span', 'eyebrow', demo ? 'Welcome to Quill' : 'Getting started'),
        mini('close', 'Dismiss introduction', dismiss)
      ),
      el('h2', '', demo ? 'Create your first character' : 'Start with a little guidance'),
      note(
        demo
          ? 'Lyra is an editable example. Start fresh with a few questions, or bring an older card up to date.'
          : 'Use your own idea or pick a starter. You can return to the full editor at any time.'
      ),
      row(
        button(demo ? 'Create with guide' : 'Use the guide', 'compass', start, 'primary'),
        button('Upgrade cards', 'upgrade', upgrade, 'subtle')
      )
    );
  }
  function draw({
    doc,
    change,
    render,
    go,
    full,
    compose,
    check,
    output,
    saveTavern,
    preview,
    portrait,
    lab,
  }) {
    const { el, icon, row, stack, input, label, button, note, gap, mini, show, close, $, toast } = UI;
    const d = doc.card.data,
      step = doc.guide;
    const nav = $('nav');
    nav.replaceChildren(
      ...steps.map((title, i) => {
        const b = button(title, null, () => go(i), 'plain');
        b.prepend(el('span', 'step-number', String(i + 1)));
        if (i === step) b.setAttribute('aria-current', 'step');
        return b;
      })
    );
    $('#heading').textContent = headings[step];
    const form = el('div', 'stacked guide-form');
    const field = (key, name, hint, placeholder, rows = 3) => {
      const ctrl = input(name, d[key], placeholder, rows ? 'area' : 'text');
      if (rows) ctrl.rows = rows;
      const box = label(name, ctrl);
      const tip = note(hint);
      tip.id = ctrl.id + '-hint';
      ctrl.setAttribute('aria-describedby', tip.id);
      box.insertBefore(tip, ctrl);
      ctrl.addEventListener('input', () => change(() => (d[key] = ctrl.value), ctrl));
      form.append(box);
      return ctrl;
    };
    function ideas() {
      const list = stack(
        note('Choose a story to preview. Quill fills only empty fields, and you can undo it in one step.')
      );
      for (const [i, [genre, title]] of starters.entries()) {
        const idea = seed(i);
        const panel = el(
          'details',
          'group starter',
          el('summary', '', title, el('span', 'genre', genre)),
          stack(
            el('b', '', d.name.trim() || idea.name),
            note(idea.description.replaceAll('{{char}}', () => d.name.trim() || idea.name)),
            el('p', 'speech', idea.first_mes),
            button(
              'Use this starter',
              'plus',
              () => {
                const empty = Object.entries(idea).filter(([key]) => !d[key].trim());
                if (!empty.length)
                  throw Error('Your fields are already filled. Use a new card for this starter.');
                change(() => Object.assign(d, Object.fromEntries(empty)));
                close();
                render();
                toast('Starter applied to empty fields. Undo to revert.');
              },
              'primary'
            )
          )
        );
        list.append(panel);
      }
      show('Pick a starter', list);
    }
    if (step === 0) {
      const box = el(
        'div',
        'inspire',
        icon('prompts'),
        el('span', '', el('b', '', 'Need an idea?'), note('Try one of four editable stories.')),
        gap(),
        button('Pick a starter', null, ideas, 'small')
      );
      form.append(box);
      field(
        'name',
        'Character name',
        'Choose the name you want to see in chat. This is the only required field.',
        'e.g. June Bell',
        0
      );
      field(
        'description',
        'Description',
        'What do they do? Add one secret, goal or habit the character should remember.',
        'A baker at the night station who hides a handwritten fortune in every loaf.',
        4
      );
      form.append(
        row(
          button(doc.portrait ? 'Change artwork' : 'Add a portrait', 'image', portrait, 'small'),
          note('Optional. Quill has a cover you can use.')
        )
      );
    } else if (step === 1) {
      field(
        'personality',
        'Personality',
        'How do they sound? Show what they do when they feel a certain way.',
        'Practical and kind. When she’s nervous, she starts counting things.',
        4
      );
      field(
        'scenario',
        'Scenario',
        'Where are you, what’s happening and how do you know each other?',
        'The last train has gone. A regular customer brings back a fortune dated tomorrow.',
        4
      );
      form.append(
        el(
          'div',
          'inspire',
          icon('dialogue'),
          el(
            'span',
            '',
            el('b', '', d.mes_example ? 'Review their dialogue' : 'Give them a sample line'),
            note('Optional. Quill formats the speakers for you.')
          ),
          gap(),
          button('Compose examples', null, compose, 'small')
        )
      );
    } else if (step === 2) {
      const message = field(
        'first_mes',
        'First message',
        'Write what your character says or does first. Give the other person something to respond to.',
        '*I turn over the paper.* “Where did you find this?”',
        5
      );
      const insert = (token) => {
        message.setRangeText(token, message.selectionStart, message.selectionEnd, 'end');
        message.dispatchEvent(new Event('input'));
        message.focus();
      };
      form.append(
        row(
          note('Insert a name'),
          button('Reader', null, () => insert('{{user}}'), 'small'),
          button('Character', null, () => insert('{{char}}'), 'small')
        )
      );
      const live = el('p', 'speech');
      const paint = () => {
        live.textContent =
          message.value.replace(/\{\{(user|char)\}\}/gi, (_, k) =>
            k.toLowerCase() === 'user' ? 'You' : d.name || 'Character'
          ) || 'Your opening will appear here as you type.';
      };
      paint();
      message.addEventListener('input', paint);
      form.append(el('div', 'guide-chat', el('small', 'eyebrow', 'Opening preview'), live));
    } else {
      const { errors, warnings } = Cards.validate(doc.card);
      const missing = (d.assets || []).some((a) => CardIO.pathOf(a) && !doc.files.has(CardIO.pathOf(a)));
      const issue = errors[0] || (missing ? 'Check missing attachments before sharing.' : '');
      const review = el('div', 'guide-review');
      const items = [
        ['name', 'Name', 0],
        ['description', 'Description', 0],
        ['personality', 'Personality', 1],
        ['scenario', 'Scenario', 1],
        ['first_mes', 'First message', 2],
      ];
      for (const [key, title, i] of items) {
        const written = !!d[key].trim();
        const entry = button(
          el(
            'span',
            '',
            el('b', '', title),
            el(
              'span',
              'small-value',
              written ? d[key].trim().slice(0, 120) : key === 'name' ? 'Required' : 'Add a detail (optional)'
            )
          ),
          written ? 'check' : 'plus',
          () => go(i),
          'review-link'
        );
        entry.append(icon('right'));
        review.append(entry);
      }
      const format = globalThis.Byaf?.is(doc) ? 'stbyaf' : doc.files.size ? 'charx' : 'png';
      const save = button(
        'Download ' + (format === 'stbyaf' ? 'BYAF' : format.toUpperCase()),
        'export',
        async () => {
          await output(format);
          if (doc.card.data === d) instructions(format, d);
        },
        'primary'
      );
      const direct = button('Save to SillyTavern', 'vault', saveTavern, 'primary');
      if (issue) direct.disabled = save.disabled = true;
      form.append(
        review,
        issue
          ? el('p', 'error', issue)
          : note(
              format === 'png'
                ? 'The PNG contains your character and portrait. It’s ready for SillyTavern.'
                : format === 'stbyaf'
                  ? 'Includes all saved chats and swipes. Check for private details before sharing.'
                  : 'This card has extra files. A CHARX package keeps them together.'
            ),
        row(button('Check card', 'check', check), button('Preview', 'eye', preview)),
        row(direct, save),
        el('details', 'group', el('summary', '', 'How do I start chatting?'), directions(format, d))
      );
      if (warnings.length)
        form.append(
          note(
            'Check card has ' +
              warnings.length +
              ' suggestion' +
              (warnings.length === 1 ? '' : 's') +
              ' for you.'
          )
        );
    }
    function directions(format, data) {
      const name = data.name || 'your character';
      return el(
        'ol',
        'directions',
        el('li', '', 'Open SillyTavern and go to Character Management. Choose Import Character.'),
        el(
          'li',
          '',
          'Select the downloaded ' +
            (format === 'stbyaf' ? 'BYAF' : format.toUpperCase()) +
            ' file. ' +
            (format === 'png'
              ? 'It looks like a picture. The character is inside it.'
              : format === 'stbyaf'
                ? 'Import as a new character so each scenario becomes a chat.'
                : 'The archive carries the character and its attachments.')
        ),
        data.character_book?.entries?.length
          ? el('li', '', 'To use the embedded world, choose More → Import Card Lore on the character.')
          : null,
        el(
          'li',
          '',
          'Connect a model in API Connections if needed. Choose ' + name + ' and start a new chat.'
        )
      );
    }
    function instructions(format, data) {
      show(
        'Start chatting in SillyTavern',
        stack(
          row(icon('check'), 'Download started · Card fields verified'),
          directions(format, data),
          button(
            'Back to the editor',
            'profile',
            () => {
              close();
              full();
            },
            'primary'
          )
        )
      );
    }
    const end = row(
      step ? button('Back', 'left', () => go(step - 1), 'plain') : null,
      button('Full editor', 'advanced', full, 'plain'),
      gap(),
      step < 3
        ? button('Next · ' + steps[step + 1], null, () => go(step + 1), 'primary')
        : button('Prompt inspector', 'search', lab, 'plain')
    );
    end.classList.add('guide-actions');
    form.append(end);
    return form;
  }
  globalThis.Guide = Object.freeze({ draw, welcome, seed });
})();
