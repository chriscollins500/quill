(() => {
  'use strict';
  const {
    $,
    el,
    icon,
    row,
    stack,
    grid,
    note,
    gap,
    toast,
    fail,
    attempt,
    button,
    mini,
    show,
    modal,
    close,
    tokens,
    fmt,
    input,
    label,
    download,
  } = UI;
  const { titles, sections, jsonEdit } = Sections;
  const key = 'quill.current';
  let doc,
    tab = 'profile',
    picUrl,
    undo = [],
    redo = [],
    editing,
    editTime = 0,
    dirty = 0,
    pending,
    saveTimer,
    saveError,
    busy = false;
  let neutral, lyra;
  const cover = $('#portrait');
  let composing = false;
  document.addEventListener('compositionstart', () => (composing = true));
  document.addEventListener('compositionend', () => (composing = false));
  const sync = TavernSync.create({
    current: () => doc,
    ready: () =>
      !busy &&
      !dirty &&
      !pending &&
      !composing &&
      !document.activeElement?.matches(
        '#fields .tagbox input, #fields [data-delimited], #fields input[type=number], #fields input[type=range], #fields select'
      ),
    accept(remote, merged) {
      const active = document.activeElement;
      const find = () =>
        [...document.querySelectorAll('#fields input, #fields textarea')].filter(
          (field) =>
            field.type === active.type &&
            field.getAttribute('aria-label') === active.getAttribute('aria-label')
        );
      const sameEntry = loreSection.carryView(doc.card.data, merged.doc.card.data);
      const index = active.closest('.lore-entry') && !sameEntry ? -1 : find().indexOf(active);
      const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = active;
      const x = window.scrollX,
        y = window.scrollY;
      const code = $('#fields [aria-label="Language code"]')?.value;
      // An undo entry from an older projection would also roll back incoming
      // messages. Only offer undo to the new native baseline.
      const base = TavernSync.origin(remote);
      undo = merged.dirty
        ? [{ card: structuredClone(base.card), portrait: base.portrait, files: new Map(base.files) }]
        : [];
      redo = [];
      editing = null;
      Object.assign(doc, { migration: undefined }, merged.doc, { origin: base });
      render();
      if (code && $('#fields [aria-label="Language code"]'))
        $('#fields [aria-label="Language code"]').value = code;
      const next = index >= 0 && find()[index];
      if (next) {
        for (let p = next.parentElement; p && p.id !== 'fields'; p = p.parentElement)
          if (p.tagName === 'DETAILS') p.open = true;
        next.focus({ preventScroll: true });
        if (selectionStart != null) next.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
        next.scrollTop = scrollTop;
        next.scrollLeft = scrollLeft;
      }
      window.scrollTo(x, y);
      queue();
    },
    persist: flush,
  });
  const fresh = (card, portrait = null, files = new Map()) => ({
    id: crypto.randomUUID(),
    rev: 0,
    card,
    portrait,
    files,
  });
  function snapshot() {
    // Binary values are immutable. Cropping and replacement always create new arrays.
    return { card: structuredClone(doc.card), portrait: doc.portrait, files: new Map(doc.files) };
  }
  function remember() {
    try {
      localStorage.setItem(key, doc.id);
    } catch {}
  }
  function status(text, symbol = 'check') {
    if ($('#saved').textContent === text) return;
    $('#saved').replaceChildren(icon(symbol), text);
    $('#saved').classList.toggle('problem', symbol === 'warning');
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (pending) return pending;
    pending = (async () => {
      while (dirty) {
        const seq = dirty;
        try {
          const result = await Drafts.save(doc);
          if (result.conflict) toast('Another tab saved this card. Your edits are in a new copy.');
          doc.id = result.id;
          doc.rev = result.rev;
          remember();
          if (seq === dirty) {
            dirty = 0;
            status('Saved locally');
          }
          saveError = null;
        } catch (error) {
          status('Unsaved', 'warning');
          saveError = error;
          toast('Local save failed. Export a copy before leaving. ' + error.message, true);
          break;
        }
      }
    })();
    try {
      await pending;
    } finally {
      pending = null;
    }
  }
  function queue() {
    sync.edited();
    dirty++;
    status('Saving…', 'stack');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 320);
  }
  function change(fn, ctrl) {
    const now = performance.now();
    if (!ctrl || ctrl !== editing || now - editTime > 1100) {
      undo.push(snapshot());
      const size = JSON.stringify(doc.card).length;
      let total = 0;
      const media = new Set();
      let kept = 0;
      for (const step of undo.slice().reverse()) {
        total += size * 2;
        for (const bytes of [step.portrait, ...step.files.values()])
          if (bytes && !media.has(bytes)) {
            media.add(bytes);
            total += bytes.length;
          }
        if (kept && (total > 192 * 1024 ** 2 || kept >= 80)) break;
        kept++;
      }
      undo = undo.slice(-kept);
    }
    editing = ctrl;
    editTime = now;
    redo = [];
    fn();
    queue();
    update();
  }
  function history(from, to) {
    if (!from.length || modal.open) return;
    to.push(snapshot());
    Object.assign(doc, from.pop());
    editing = null;
    queue();
    render();
  }
  async function switchTo(next, created = true, root) {
    if (busy) throw Error('Another draft is opening. Try again in a moment.');
    busy = true;
    try {
      if (doc) {
        await flush();
        if (dirty) throw saveError || Error('Save your changes first.');
      }
      close();
      doc = next;
      sync.start(doc, root);
      tab = 'profile';
      undo = [];
      redo = [];
      editing = null;
      remember();
      render();
      window.scrollTo(0, 0);
      if (created) {
        queue();
        await flush();
      } else status('Saved locally');
      if (!doc.card.data.name) $('[aria-label="Character name"]')?.focus();
    } finally {
      busy = false;
    }
  }
  function picture() {
    if (cover.bytes === doc.portrait && picUrl) return;
    if (picUrl) URL.revokeObjectURL(picUrl);
    cover.bytes = doc.portrait;
    const bytes = doc.portrait || neutral;
    const ext = CardIO.extension(bytes);
    picUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) }));
    cover.src = picUrl;
    $('#crop').disabled = !doc.portrait;
  }
  function counts() {
    const d = doc.card.data;
    const sum = (values) => values.reduce((n, v) => n + tokens(v), 0);
    return [
      [
        'Permanent',
        sum([d.name, d.description, d.personality, d.scenario, d.extensions.depth_prompt.prompt]),
      ],
      ['Dialogue', sum([d.first_mes, d.mes_example])],
      ['Prompts', sum([d.system_prompt, d.post_history_instructions])],
      ['Lorebook', sum((d.character_book?.entries || []).filter((x) => x.enabled).map((x) => x.content))],
    ];
  }
  function meter() {
    const data = counts();
    const total = data.reduce((n, p) => n + p[1], 0);
    const bars = el('span', 'meter');
    const legend = el('span', 'legend');
    data.forEach(([name, n], i) => {
      if (n) {
        const seg = el('i', 'tone' + i);
        seg.style.flexGrow = n;
        bars.append(seg);
      }
      legend.append(el('span', '', el('i', 'tone' + i), name, gap(), el('b', '', fmt(n))));
    });
    $('#usage').replaceChildren(
      row(icon('stack'), 'Token estimate', gap(), el('strong', '', '~' + fmt(total))),
      bars,
      legend
    );
  }
  function update() {
    const d = doc.card.data;
    $('#title').textContent = d.name.trim() || 'Untitled';
    $('#badges').replaceChildren(...d.tags.slice(0, 3).map((t, i) => el('span', 'badge tone' + i, t)));
    $('#favorite').setAttribute('aria-pressed', String(!!d.extensions.fav));
    $('#undo').disabled = !undo.length;
    $('#redo').disabled = !redo.length;
    document.title = (d.name || 'Untitled') + ' · Quill';
    picture();
    meter();
  }
  function render() {
    const fields = $('#fields');
    const guided = Number.isInteger(doc.guide);
    $('#editor').classList.toggle('guided', guided);
    $('#guide').textContent = guided ? 'Full editor' : 'Guide';
    $('#guide').prepend(icon(guided ? 'advanced' : 'compass'));
    const welcome = $('#welcome');
    welcome.hidden = guided || tab !== 'profile' || !doc.intro;
    welcome.replaceChildren();
    if (!welcome.hidden)
      welcome.append(
        Guide.welcome({
          demo: doc.intro === 'demo',
          start: () => (doc.intro === 'demo' ? newGuide() : go(0)),
          upgrade: () => upgrade(),
          dismiss: () => {
            delete doc.intro;
            queue();
            render();
          },
        })
      );
    const banner = $('#migration');
    banner.hidden = guided || (!doc.migration && !doc.tavern);
    banner.replaceChildren();
    if (!banner.hidden)
      banner.append(
        row(
          icon(doc.tavern ? 'vault' : 'upgrade'),
          doc.tavern ? el('span', 'st-bound', doc.tavern.path.slice(11)) : doc.migration.label + ' → V3',
          gap(),
          ...(Byaf.is(doc) ? [button('Scenarios & images', 'image', backyard, 'small')] : []),
          ...(doc.migration ? [button('Review upgrade', null, reviewUpgrade, 'small')] : []),
          button('Save to SillyTavern', 'vault', saveTavern, 'primary small'),
          ...(doc.tavern
            ? []
            : [
                mini('close', 'Dismiss upgrade report', () => {
                  delete doc.migration;
                  queue();
                  render();
                }),
              ])
        )
      );
    if (guided) {
      fields.dataset.section = 'guide-' + doc.guide;
      fields.replaceChildren(
        Guide.draw({
          doc,
          change,
          render,
          go,
          full: () => full(),
          compose,
          check,
          output,
          saveTavern,
          preview,
          portrait: () => $('#picture').click(),
          lab,
        })
      );
      update();
      return;
    }
    const sectionKey = doc.id + '-' + tab;
    const persisted =
      fields.dataset.section === sectionKey && tab !== 'lore'
        ? [...fields.querySelectorAll('details[open]')].map((v) =>
            v.firstChild.textContent.replace(/ \(\d+\)$/, '')
          )
        : [];
    fields.dataset.section = sectionKey;
    $('#heading').textContent = titles[tab][1];
    $('nav').replaceChildren(
      ...Object.entries(titles).map(([name, [title]]) => {
        const b = button(
          title,
          name,
          () => {
            tab = name;
            render();
            if (matchMedia('(max-width:760px)').matches) $('nav').scrollIntoView({ block: 'start' });
            else window.scrollTo(0, 0);
            const current = $('nav [aria-current]');
            current.focus({ preventScroll: true });
            current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          },
          'plain'
        );
        if (name === tab) b.setAttribute('aria-current', 'page');
        return b;
      })
    );
    fields.replaceChildren(sections(tab, { doc, change, refresh: render, raw, check, compose }));
    if (persisted.length)
      for (const det of fields.querySelectorAll('details')) {
        if (persisted.includes(det.firstChild.textContent.replace(/ \(\d+\)$/, ''))) det.open = true;
      }
    update();
  }
  function repairDraft(record) {
    // Fill missing UI defaults without discarding an unfinished field that needs editing.
    if (record) {
      const defaults = Cards.blank().data.extensions;
      const ext = (record.card.data.extensions ??= {});
      ext.depth_prompt = { ...defaults.depth_prompt, ...ext.depth_prompt };
      ext.talkativeness ??= defaults.talkativeness;
    }
    return record;
  }
  function raw() {
    jsonEdit('Edit card JSON', doc.card, (data) => {
      const next = Cards.normalize(data);
      change(() => CardIO.replaceCard(doc, next));
      render();
    });
  }
  function loreBudget(entries) {
    // SillyTavern first reserves response tokens. These are examples from
    // its shipped Chat Completion preset. The live user's settings stay local.
    const amount = (name, value, min, max) => {
      const field = input(name, value, '', 'number');
      field.min = min;
      field.max = max;
      field.required = true;
      return field;
    };
    const context = amount('Context tokens', 4095, 1, 1000000000);
    const reply = amount('Reply tokens', 300, 0, 1000000000);
    const percent = amount('World Info %', 25, 1, 100);
    const cap = amount('Token cap', 0, 0, 65536);
    const controls = [context, reply, percent, cap];
    const title = el('summary');
    const feedback = note('');
    feedback.setAttribute('aria-live', 'polite');
    const charged = entries.filter((e) => e.enabled && !e.extensions.ignore_budget);
    const cost = charged.reduce((sum, e) => sum + tokens(e.content), 0);
    function estimate() {
      const room = context.valueAsNumber - reply.valueAsNumber;
      if (room <= 0 || controls.some((field) => !field.validity.valid)) {
        title.textContent = 'World Info budget';
        feedback.textContent = 'Enter whole numbers and leave some context for the prompt.';
        return;
      }
      const allowance = Math.min(
        Math.round((room * percent.valueAsNumber) / 100) || 1,
        cap.valueAsNumber || Infinity
      );
      title.textContent = 'World Info budget · ~' + fmt(cost) + ' of ' + fmt(allowance) + ' tokens';
      feedback.textContent =
        cost >= allowance
          ? 'If all enabled entries trigger together, some may be skipped. Try a larger World Info budget or shorten the entries.'
          : 'The enabled entries appear to fit together. Other books and large macro expansions may use the remaining space.';
    }
    controls.forEach((field) => (field.oninput = estimate));
    estimate();
    return el(
      'details',
      'group',
      title,
      stack(
        feedback,
        grid(...controls.map((field) => label(field.getAttribute('aria-label'), field))),
        note(
          'Estimate only. Entries set to ignore the budget are excluded. A cap of 0 means no cap. These example settings never change your card or SillyTavern.'
        )
      )
    );
  }
  function contextGuide(d) {
    const items = [];
    const add = (heading, message) => items.push(el('div', '', el('strong', '', heading), note(message)));
    const profile = ['description', 'personality', 'scenario'].filter((k) => d[k]?.trim());
    if (profile.length)
      add(
        'Character profile',
        'The default Chat Completion preset includes your ' + new Intl.ListFormat('en').format(profile) + '.'
      );
    if (d.alternate_greetings?.length)
      add(
        'Opening',
        'Swipe the first message in a new chat to choose an alternate greeting. Only the selected opening goes into the chat.'
      );
    if (d.system_prompt?.trim())
      add('System prompt', 'Enable “Prefer Char. Prompt” to use this card’s prompt.');
    if (d.post_history_instructions?.trim())
      add(
        'Post-history instructions',
        'Enable “Prefer Char. Instructions” to include these after the conversation.'
      );
    const dep = d.extensions?.depth_prompt;
    if (dep?.prompt?.trim())
      add('Character’s note', 'Inserted as ' + dep.role + ' at depth ' + dep.depth + '.');
    if (d.mes_example?.trim())
      add(
        'Example dialogue',
        'Check “Example Messages Behavior”. Examples can be excluded by settings or a full context.'
      );
    const entries = d.character_book?.entries || [];
    if (entries.length) {
      const enabled = entries.filter((e) => e.enabled).length;
      add(
        'Embedded lore',
        enabled +
          ' of ' +
          entries.length +
          ' enabled. Choose More → Import Card Lore in SillyTavern. Check the link, activation rules and World Info budget if an entry is missing.'
      );
      if (enabled) items.push(loreBudget(entries));
    }
    if (d.extensions?.world)
      add(
        'External World Info',
        'Make sure the named book exists and is linked on the destination installation.'
      );
    if (d.nickname)
      add(
        'Nickname',
        'SillyTavern 1.19.1 uses the character name for {{char}}. Other V3 readers may use the nickname.'
      );
    if (d.group_only_greetings?.length)
      add(
        'Group-only greetings',
        'SillyTavern 1.19.1 stores these but does not pick them in groups. Use Copy to alternates in Dialogue to offer them in both solo and group chats.'
      );
    if (d.extensions?.sd_character_prompt)
      add(
        'Image generation',
        'The image extension can use shared positive and negative prompts. Existing local character prompts take priority.'
      );
    if (d.extensions?.risuai?.emotions?.length || d.extensions?.risuai?.additionalAssets?.length)
      add(
        'RisuAI sprites',
        'On import, SillyTavern extracts these images as sprite files and removes their arrays from its stored card. Keep the original export with your images.'
      );
    if (d.extensions?.regex_scripts?.length)
      add(
        'Scoped regex',
        'Scripts require permission in SillyTavern. Check the enabled flag, placement, depth and whether a script runs for display or the model prompt.'
      );
    if (d.character_book?.entries?.some((e) => e.use_regex))
      add(
        'Regex keywords',
        'SillyTavern recognizes /pattern/flags in each keyword. The V3 regex switch alone cannot turn a plain keyword into a pattern.'
      );
    add(
      'Text Completion',
      'Check that your Story String includes {{description}}, {{personality}}, {{scenario}}, {{wiBefore}} and {{wiAfter}} where needed. Enable System Prompt and the character preferences for system and post-history instructions.'
    );
    add(
      'Group chats',
      'Swap uses the speaker’s card. Join can include muted profiles but excludes their notes. Talkativeness affects Natural Order.'
    );
    add(
      'Outside the conversation',
      'Author details, creator notes, tags and image prompts are saved separately. Put essential character facts in Description.'
    );
    const guide = el(
      'details',
      'group',
      el('summary', '', 'How SillyTavern uses this card'),
      stack(...items)
    );
    guide.open = true;
    return guide;
  }
  function check() {
    const { errors, warnings } = Cards.validate(doc.card);
    for (const asset of doc.card.data.assets ?? []) {
      const path = CardIO.pathOf(asset);
      if (path && !doc.files.has(path)) {
        errors.push(
          'Missing attachment “' + asset.name + '”. Reattach it or remove its reference in Advanced.'
        );
        break;
      }
    }
    const issues = [...errors, ...warnings];
    const summary = stack(
      row(
        icon(errors.length || warnings.length ? 'warning' : 'check'),
        errors.length ? 'Changes required' : warnings.length ? 'Ready with warnings' : 'Ready for SillyTavern'
      ),
      ...issues.slice(0, 1).map(note)
    );
    summary.id = 'modal-description';
    show(
      'Compatibility check',
      stack(
        summary,
        ...issues.slice(1).map(note),
        note(
          'Quill reads each export back and checks the card fields before download. PNG includes V3 and V2. Use CHARX for attached files.'
        ),
        contextGuide(doc.card.data),
        button('Prompt inspector', 'search', lab),
        ...(Byaf.is(doc)
          ? [
              button('Scenarios & images', 'image', backyard),
              note(
                'Use SillyTavern BYAF for individual chats. CHARX retains V3 fields and the complete archive for Quill.'
              ),
            ]
          : []),
        ...Cards.exportNotes(doc.card, 'v2').map(note),
        button('Inspect JSON', 'code', raw)
      )
    );
  }
  function preview() {
    const d = doc.card.data;
    const user = input('Your name', 'You', 'Your name');
    const avatar = el('img');
    avatar.src = picUrl;
    avatar.alt = '';
    const speech = el('div', 'speech');
    const count = el('small');
    let pos = 0;
    const lines = [d.first_mes, ...d.alternate_greetings, ...d.group_only_greetings];
    function paint() {
      const str = lines[pos].replace(/\{\{(char|user)\}\}|<(char|bot|user)>/gi, (_, a, b) =>
        (a || b).toLowerCase() === 'user' ? user.value || 'You' : d.name
      );
      speech.replaceChildren();
      str.split(/(\*[^*\n]+\*)/g).forEach((s, i) => speech.append(i % 2 ? el('em', '', s.slice(1, -1)) : s));
      if (!str) speech.append(note('Write your opening in Dialogue.'));
      count.textContent =
        (pos === 0
          ? 'First message'
          : pos > d.alternate_greetings.length
            ? 'V3 group greeting only'
            : 'Alternate greeting') +
        ' · ' +
        (pos + 1) +
        ' / ' +
        lines.length;
    }
    const prev = mini('left', 'Previous greeting', () => {
      pos = (pos + lines.length - 1) % lines.length;
      paint();
    });
    const next = mini('right', 'Next greeting', () => {
      pos = (pos + 1) % lines.length;
      paint();
    });
    user.oninput = paint;
    paint();
    show(
      'Chat preview',
      stack(
        row(avatar, el('h3', '', d.name || 'Untitled'), gap(), prev, count, next),
        speech,
        label('Your name', user),
        note('Preview of speaker names and actions. Other macros remain visible.'),
        button('Edit dialogue', 'dialogue', () => {
          full('dialogue', 'First message');
        })
      ),
      'chat'
    );
  }
  function choice(title, sub, symbol, fn) {
    return button(el('span', '', el('b', '', title), el('small', '', sub)), symbol, fn, 'choice');
  }
  async function library() {
    await flush();
    const cards = await Drafts.list();
    function confirmDelete(c) {
      const title = c.name || 'Untitled';
      const remove = button(
        'Delete draft',
        'trash',
        async () => {
          if (c.id === doc.id && dirty) throw Error('Save your edits before removing the open draft.');
          const next = cards.find((other) => other.id !== c.id && !other.checkpoint);
          const other = c.id === doc.id && next ? repairDraft(await Drafts.read(next.id)) : null;
          await Drafts.remove(c.id, c.rev);
          if (c.id === doc.id) await switchTo(other || fresh(Cards.blank()), !other);
          else await library();
        },
        'danger'
      );
      show(
        'Delete draft?',
        stack(
          note(
            'Delete “' +
              title +
              '” and its attached files from this browser? This cannot be undone. Your exported files are unaffected.'
          ),
          row(gap(), button('Cancel', null, library), remove)
        )
      );
    }
    const search = input('Search cards', '', 'Search by name…', 'search');
    const list = stack();
    function paint() {
      const q = search.value.toLowerCase();
      list.replaceChildren(
        ...cards
          .filter((c) => (c.name + ' ' + (c.checkpoint || '')).toLowerCase().includes(q))
          .sort((a, b) => Number(b.fav) - Number(a.fav))
          .map((c) =>
            el(
              'div',
              'draft',
              choice(
                c.name || 'Untitled',
                (c.checkpoint ? 'Checkpoint · ' + c.checkpoint + ' · ' : '') +
                  new Date(c.modified).toLocaleString(),
                c.checkpoint ? 'stack' : c.id === doc.id ? 'check' : c.fav ? 'heart' : 'profile',
                async () => {
                  if (c.id === doc.id) return close();
                  const stored = await Drafts.read(c.id);
                  if (!stored) throw Error('Draft no longer available.');
                  if (stored.checkpoint) {
                    const { card, portrait, files } = repairDraft(stored);
                    return show(
                      'Open checkpoint',
                      stack(
                        note(
                          '“' +
                            stored.checkpoint +
                            '” stays in My cards. Choose individual fields or open a new editable copy with the saved artwork.'
                        ),
                        button('Compare with current card', 'compare', () => toolbox().compare(stored)),
                        button(
                          'Open as new draft',
                          'copy',
                          () => switchTo(fresh(card, portrait, files)),
                          'primary'
                        )
                      )
                    );
                  }
                  await switchTo(repairDraft(stored), false);
                }
              ),
              mini('trash', 'Delete ' + (c.name || 'Untitled'), () => confirmDelete(c))
            )
          )
      );
      if (!list.childElementCount) list.append(note('No matching cards.'));
    }
    paint();
    search.oninput = paint;
    show(
      'My cards',
      stack(
        row(
          button('New card', 'plus', newBlank, 'primary'),
          button('Duplicate', 'copy', () => {
            const copy = snapshot();
            copy.card.data.name += ' (copy)';
            return switchTo(fresh(copy.card, copy.portrait, copy.files));
          }),
          button('Sample', 'prompts', sampleDraft)
        ),
        search,
        list,
        note('Saved in this browser on this device. Export cards before clearing site data or moving Quill.')
      )
    );
  }
  const base = () =>
    doc.card.data.name
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/[. ]+$/, '')
      .slice(0, 100) || 'Untitled';
  async function output(format, history = 'include') {
    const { errors } = Cards.validate(doc.card);
    if (errors.length) {
      if (!doc.card.data.name.trim()) {
        close();
        if (Number.isInteger(doc.guide)) go(0);
        else full();
        $('[aria-label="Character name"]').focus();
      }
      throw Error(errors[0]);
    }
    saveDownload(await ExportReview.prepare(snapshot(), format, history, base(), { neutral, raster }));
  }
  function saveDownload({ name, bytes, mime }) {
    download(bytes, name, mime);
    close();
    toast('Exported ' + name + ' · Fields verified');
  }
  function backyard() {
    const target = doc,
      card = doc.card;
    return Backyard.open({
      doc,
      async apply(edit) {
        const next = await Byaf.apply(target, edit);
        if (target !== doc || target.card !== card) throw Error('Draft changed. Reopen Scenarios & images.');
        change(() => Object.assign(doc, { card: next.card, files: next.files, portrait: next.portrait }));
        close();
        render();
        toast('Scenarios and images saved');
      },
    });
  }
  function formats() {
    const direct = choice(
      'Save to SillyTavern',
      doc.tavern
        ? 'Back up and update the linked character'
        : 'Create a new character with all linked chats and artwork',
      'vault',
      saveTavern
    );
    const include = UI.input('Include saved chats and swipes', '', '', 'checkbox');
    include.checked = true;
    const original = snapshot(), id = doc.id, filename = base();
    const review = ExportReview.panel({
      source: original,
      include,
      prepareFile: (format, history) =>
        ExportReview.prepare(original, format, history, filename, { neutral, raster }),
      current: () =>
        id === doc.id &&
        original.portrait === doc.portrait &&
        original.files.size === doc.files.size &&
        [...original.files].every(([path, bytes]) => doc.files.get(path) === bytes) &&
        JSON.stringify(original.card) === JSON.stringify(doc.card),
      save: saveDownload,
    });
    const send = (format) => output(format, include.checked ? 'include' : 'omit');
    const notes = Byaf.transferNotes(doc.card);
    const help = notes.length
      ? [el('details', 'group', el('summary', '', 'How Backyard uses these fields'), ...notes.map(note))]
      : [];
    const host = choice(
      'SillyTavern BYAF',
      'For SillyTavern 1.19.1 only. Import as a new character to create a chat per scenario.',
      'dialogue',
      () => send('stbyaf')
    );
    const archive = choice(
      'BYAF archive',
      'Backyard v1 with every scenario, image and setting',
      'stack',
      () => send('byaf')
    );
    if (Byaf.is(doc)) {
      const ws = Byaf.workspace(doc),
        separate = Byaf.nativeChats(doc),
        messages = ws.scenarios.reduce(
          (n, s) => n + s.messages.length + (separate ? s.firstMessages.length : 0),
          0
        );
      return show(
        'Export card',
        stack(
          el(
            'b',
            '',
            [
              [ws.scenarios.length, 'scenario'],
              [ws.character.images.length, 'portrait'],
              [messages, 'saved message'],
            ]
              .map(([n, s]) => n + ' ' + s + (n === 1 ? '' : 's'))
              .join(' · ')
          ),
          direct,
          ...(messages
            ? [note('The checkbox below applies to downloads. Direct saves keep the complete history.')]
            : []),
          ...(messages
            ? [
                el('label', 'toggle', include, 'Include saved chats and swipes'),
                note(
                  separate
                    ? 'Uncheck to remove all chat turns, including each scene’s opening. The card greetings, scenario text, titles and images stay in the export. Review them before sharing.'
                    : 'Uncheck to leave conversations out of this download. Review other fields and attachments before sharing.'
                ),
              ]
            : []),
          review,
          host,
          archive,
          choice('CHARX package', 'V3 card with Backyard files for reopening in Quill', 'stack', () =>
            send('charx')
          ),
          note(
            'SillyTavern reads the first scenario into the card. It skips scenario chats on replacement. V3-only fields are kept for Quill.'
          ),
          ...(ws.scenarios.some(ByafHost.reorders)
            ? [note('Choose SillyTavern BYAF to keep these turns in order in SillyTavern 1.19.1.')]
            : []),
          ...help,
          button('Scenarios & images', 'image', backyard)
        )
      );
    }
    show(
      'Export card',
      stack(
        review,
        direct,
        choice('PNG character card', 'Portrait with V3 + V2 data · SillyTavern', 'image', () =>
          output('png')
        ),
        choice('CHARX package', 'V3 card, portrait and all attached files', 'stack', () => output('charx')),
        choice('JSON · V3', 'All card fields and references, without file attachments', 'code', () =>
          output('json')
        ),
        choice('JSON · V2', 'Legacy fields and extensions, without V3-only data or files', 'code', () =>
          output('v2')
        ),
        archive,
        host,
        note('BYAF saves V3-only fields in a Quill companion. Other apps read the Backyard fields.'),
        ...help,
        ...Cards.exportNotes(doc.card, 'v2').map(note),
        ...Cards.exportNotes(doc.card, 'json').map(note),
        note(
          'Quill checks the exported fields before download. PNG strips portrait text and EXIF. Favorites stay local.'
        )
      )
    );
  }
  async function bitmap(bytes) {
    const type = CardIO.extension(bytes);
    if (!type) throw Error('Use PNG, JPEG, WebP, AVIF or GIF artwork.');
    if (type === 'png') CardCodec.readPng(bytes);
    const image = await createImageBitmap(new Blob([bytes]));
    if (
      image.width * image.height > CardCodec.limits.pixels ||
      Math.max(image.width, image.height) > CardCodec.limits.side
    ) {
      image.close();
      throw Error('Portraits are limited to 32 megapixels and 16,384 px per side.');
    }
    return image;
  }
  async function encoded(canvas) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob || blob.size > CardCodec.limits.png) throw Error('Try a smaller portrait.');
    return new Uint8Array(await blob.arrayBuffer());
  }
  async function raster(bytes) {
    const img = await bitmap(bytes);
    const canvas = el('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    img.close();
    return encoded(canvas);
  }
  function setPortrait(bytes) {
    change(() => {
      doc.portrait = bytes;
      const main = CardIO.mainOf(doc.card.data.assets);
      if (main) {
        const path = CardIO.pathOf(main);
        if (
          path &&
          !Byaf.nativePath(path) &&
          !doc.card.data.assets.some((a) => a !== main && CardIO.pathOf(a) === path)
        )
          doc.files.delete(path);
        Object.assign(main, { uri: 'ccdefault:', ext: 'png' });
      }
    });
    render();
  }
  async function crop() {
    const image = await bitmap(doc.portrait);
    const canvas = el('canvas', 'crop-preview');
    const width = Math.max(2, 2 * Math.floor(Math.min(image.width / 2, image.height / 3)));
    canvas.width = width;
    canvas.height = width * 1.5;
    function slider(name, min, max, v) {
      const ctrl = input(name, '', '', 'range');
      ctrl.min = min;
      ctrl.max = max;
      ctrl.value = v;
      ctrl.oninput = paint;
      return ctrl;
    }
    const zoom = slider('Zoom', 100, 400, 100),
      x = slider('Horizontal', 0, 100, 50),
      y = slider('Vertical', 0, 100, 50);
    function paint() {
      const w = (width * 100) / zoom.value,
        h = w * 1.5;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, width * 1.5);
      ctx.drawImage(
        image,
        ((image.width - w) * x.value) / 100,
        ((image.height - h) * y.value) / 100,
        w,
        h,
        0,
        0,
        width,
        width * 1.5
      );
    }
    paint();
    show(
      'Crop portrait',
      stack(
        canvas,
        label('Zoom', zoom),
        grid(label('Horizontal', x), label('Vertical', y)),
        note('Applies a 2∶3 crop. Animated images use the first frame. Undo restores the original.'),
        button(
          'Apply crop',
          'check',
          async () => {
            const bytes = await encoded(canvas);
            setPortrait(bytes);
            close();
          },
          'primary'
        )
      )
    );
    modal.addEventListener('close', () => image.close(), { once: true });
  }
  async function loadFile(file, portraitOnly = false, auto = false) {
    if (!file) return;
    const target = doc;
    const max = /\.(?:byaf|charx)$/i.test(file.name) ? CardCodec.limits.charx : CardCodec.limits.png;
    if (/\.ya?ml$/i.test(file.name) && file.size > LegacyYaml.maxBytes)
      throw Error('Choose a YAML card up to 512 KiB.');
    if (file.size > max) throw Error('This file exceeds the size limit.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (auto && !/\.(?:byaf|charx)$/i.test(file.name))
      portraitOnly =
        CardIO.extension(bytes) === 'png' ? !CardCodec.readPng(bytes).card : !!CardIO.extension(bytes);
    if (portraitOnly) {
      let next;
      if (CardIO.extension(bytes) === 'png') {
        if (CardCodec.readPng(bytes).files.size)
          throw Error('This PNG contains attachments. Import it as a card instead.');
        (await bitmap(bytes)).close();
        next = CardIO.clean(bytes);
      } else next = await raster(bytes);
      if (target !== doc) throw Error('The open draft changed. Choose the portrait again.');
      setPortrait(next);
      toast('Portrait updated');
      return;
    }
    const loaded = await CardIO.open(bytes, file.name);
    return importDraft(loaded);
  }
  function tavern() {
    return TavernPanel.open({ importDraft, saveTavern, title: doc.card.data.name, linked: !!doc.tavern });
  }
  async function importDraft(loaded, root) {
    if (loaded.portrait) (await bitmap(loaded.portrait)).close();
    const next = fresh(loaded.card, loaded.portrait, loaded.files);
    if (loaded.tavern) {
      next.tavern = loaded.tavern;
      next.origin = TavernSync.origin(loaded);
    }
    const report = Upgrade.inspect(loaded.raw, loaded.card);
    if (report.legacy || loaded.migration) next.migration = loaded.migration ?? report;
    await switchTo(next, true, root);
    if (!dirty) toast('Imported as a new draft');
  }
  async function saveTavern() {
    if (sync.reviewPending()) return;
    const target = doc;
    const { errors } = Cards.validate(target.card);
    if (errors.length) throw Error(errors[0]);
    await flush();
    if (dirty || doc !== target) throw saveError || Error('Save this draft first.');
    const revision = target.rev;
    const current = () => doc === target && target.rev === revision && !dirty;
    const edited = { ...snapshot(), tavern: target.tavern };
    const separate = !target.tavern && (Byaf.is(edited) || edited.files.size > 0);
    return TavernWriter.show({
      edited,
      current,
      raster,
      neutral,
      separate,
      async refresh(loaded, root) {
        if (!current()) throw Error('The local draft changed during save.');
        // Archive-only settings and files must remain available in the source draft.
        if (separate) doc = fresh(loaded.card);
        delete doc.intro;
        delete doc.guide;
        tab = 'profile';
        Object.assign(doc, {
          card: loaded.card,
          portrait: loaded.portrait,
          files: loaded.files,
          tavern: loaded.tavern,
          origin: TavernSync.origin(loaded),
          migration: loaded.migration,
        });
        undo = [];
        redo = [];
        editing = null;
        sync.start(doc, root);
        render();
        queue();
        await flush();
        if (dirty) throw saveError;
      },
    });
  }
  function sampleDraft() {
    return switchTo({ ...fresh(exampleCard(), lyra), intro: 'demo' });
  }
  function newBlank() {
    return switchTo({ ...fresh(Cards.blank()), intro: 'blank' });
  }
  function newGuide() {
    return switchTo({ ...fresh(Cards.blank()), guide: 0 });
  }
  function lab() {
    PromptLab.open(doc);
  }
  function compose() {
    const data = doc.card.data;
    Dialogue.open({
      data,
      apply: (text) => {
        if (doc.card.data !== data) throw Error('The draft changed. Reopen the composer.');
        change(() => (data.mes_example = text));
        close();
        render();
        toast('Dialogue updated. Undo to revert.');
      },
    });
  }
  function upgrade(files) {
    Migration.open(loadFile, files, saveTavern);
  }
  function reviewUpgrade() {
    const report = doc.migration;
    show(
      'Upgrade review',
      stack(
        el('b', '', report.label + ' → Character Card V3.0'),
        note(
          doc.tavern
            ? 'Export to save a separate copy, or use Save to SillyTavern to back up and update the linked character.'
            : 'This report describes the original import. Your source file is untouched. Export to save the updated card.'
        ),
        Migration.reportView(report),
        row(button('Check card', 'check', check), button('Export options', 'export', formats, 'primary'))
      )
    );
  }
  function scrollEditor() {
    if (matchMedia('(max-width:760px)').matches) $('nav').scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
  }
  function go(step) {
    close();
    doc.guide = step;
    delete doc.intro;
    editing = null;
    queue();
    render();
    scrollEditor();
  }
  function full(section = 'profile', field = '') {
    close();
    if (Number.isInteger(doc.guide)) {
      delete doc.guide;
      queue();
    }
    tab = section;
    render();
    scrollEditor();
    if (field) {
      const find = (name) =>
        [...document.querySelectorAll('#fields [aria-label]')].find(
          (c) => c.getAttribute('aria-label') === name
        );
      const ctrl =
        find(field) ||
        [...document.querySelectorAll('#fields summary')].find(
          (c) => c.textContent.replace(/ \(\d+\)$/, '') === field
        ) ||
        (field === 'Alternate greetings'
          ? find('Add Alternate greeting')
          : field === 'Group-only greetings'
            ? find('Add Group greeting')
            : null) ||
        [...document.querySelectorAll('#fields button')].find(
          (c) => c.textContent === (section === 'lore' ? 'Add entry' : 'Add image prompts')
        );
      if (!ctrl) return;
      for (let p = ctrl.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
      ctrl.focus({ preventScroll: true });
      ctrl.scrollIntoView({ block: 'center' });
    }
  }
  function commands() {
    const tools = toolbox();
    Commands.open({
      full,
      doc,
      newGuide,
      newBlank,
      upgrade: () => upgrade(),
      compose,
      backyard,
      lab,
      check,
      preview,
      formats,
      saveTavern,
      raw,
      tools,
      library,
      guide: () => go(0),
    });
  }
  function toolbox() {
    return CardTools.interface(doc, change, render, choice, () => [
      choice('Find tools and fields', 'Jump anywhere · Ctrl+K', 'search', commands),
      choice(
        'Save to SillyTavern',
        doc.tavern ? 'Back up the original and save your changes' : 'Add this draft as a new character',
        'vault',
        saveTavern
      ),
      choice('SillyTavern backups', 'Open a profile, save linked files or restore a backup', 'vault', tavern),
      choice('Prompt inspector', 'See which fields a preset can use', 'prompts', lab),
      choice('Upgrade cards', 'Review or convert one card or a batch', 'upgrade', () => upgrade()),
      choice('Scenarios & images', 'Backyard chats, portraits, backgrounds and settings', 'image', backyard),
      choice('Compose examples', 'Write dialogue or paste a script', 'dialogue', compose),
      choice(
        Number.isInteger(doc.guide) ? 'Full editor' : 'Guided editor',
        'Switch views and keep this draft',
        'compass',
        () => (Number.isInteger(doc.guide) ? full() : go(0))
      ),
    ]);
  }
  function bind() {
    const handlers = {
      library,
      tavern,
      new: newBlank,
      commands,
      guide: () => (Number.isInteger(doc.guide) ? full() : go(0)),
      import: () => $('#load').click(),
      undo: () => history(undo, redo),
      redo: () => history(redo, undo),
      preview,
      tools: () => toolbox().menu(),
      proofread: () => WritingReview.open(doc.card, change, render),
      check,
      raw,
      formats,
      export: () => (doc.files.size ? formats() : output('png')),
      favorite: () => change(() => (doc.card.data.extensions.fav = !doc.card.data.extensions.fav)),
      change: () => $('#picture').click(),
      crop,
      full: () => {
        const img = el('img', 'large');
        img.src = picUrl;
        img.alt = 'Full portrait';
        show('Portrait', img, 'wide');
      },
      'photo-options': () =>
        show(
          'Portrait options',
          stack(
            button('Save artwork', 'export', () => {
              const p = doc.portrait || neutral,
                ext = CardIO.extension(p);
              download(
                ext === 'png' ? CardIO.clean(p) : p,
                base() + '-portrait.' + ext,
                'application/octet-stream'
              );
              close();
            }),
            Byaf.is(doc)
              ? button('Scenarios & images', 'image', backyard)
              : button('Remove portrait', 'trash', () => {
                  setPortrait(null);
                  close();
                })
          )
        ),
      usage: () =>
        show(
          'Token estimate',
          stack(
            ...counts().map(([title, n]) => row(title, gap(), fmt(n))),
            note(
              'Approximate, using four characters per token and extra weight for non-ASCII text. The total includes enabled lore and examples. Actual prompt usage depends on the tokenizer, settings and activated entries.'
            )
          )
        ),
      help: () =>
        show(
          'Help & shortcuts',
          stack(
            button('Start a guided card', 'compass', newGuide, 'primary'),
            button('Upgrade cards', 'upgrade', () => upgrade()),
            button('Find tools and fields · Ctrl+K', 'search', commands),
            note(
              'Drop a card anywhere to import it. Drop artwork on the portrait to replace it. A new card only needs a name.'
            ),
            note(
              'Ctrl+S exports a PNG or opens export options for archives. Ctrl+Z and Ctrl+Y undo and redo. Expand a field for macro shortcuts. Ctrl+Enter applies an expanded edit.'
            ),
            note(
              'F7 reviews spelling and grammar locally with Harper. Accept individual suggestions or add names to your browser dictionary.'
            ),
            note(
              'Import PNG, CHARX, BYAF, JSON or legacy YAML. Use Tools → Scenarios & images for Backyard archives. Import a card’s lore in SillyTavern to activate it. Drafts stay in this browser. The optional local API and MCP server use separate files.'
            )
          )
        ),
    };
    for (const [id, fn] of Object.entries(handlers)) $('#' + id).onclick = attempt(fn);
    for (const id of ['load', 'picture']) {
      const ctrl = $('#' + id);
      ctrl.onchange = attempt(async () => {
        const files = [...ctrl.files];
        ctrl.value = '';
        if (id === 'load' && files.length > 1) return upgrade(files);
        await loadFile(files[0], id === 'picture');
      });
    }
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    });
    window.addEventListener(
      'drop',
      attempt(async (e) => {
        e.preventDefault();
        if (modal.open) return;
        if (e.dataTransfer.files.length > 1) return upgrade([...e.dataTransfer.files]);
        const file = e.dataTransfer.files[0];
        await loadFile(file, false, true);
      })
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'F7' && !modal.open) {
        e.preventDefault();
        $('#proofread').click();
        return;
      }
      if (modal.open || !(e.ctrlKey || e.metaKey)) return;
      if (e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toolbox().find();
        return;
      }
      const action = { k: 'commands', s: 'export', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', o: 'import' }[
        e.key.toLowerCase()
      ];
      if (action) {
        e.preventDefault();
        $('#' + action).click();
      }
    });
    window.addEventListener('beforeunload', (e) => {
      if (dirty) {
        flush();
        e.preventDefault();
        e.returnValue = true;
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flush();
    });
  }
  async function start() {
    if (location.protocol === 'file:' && !globalThis.ART) {
      location.replace('Quill.html');
      return;
    }
    async function asset(name) {
      if (globalThis.ART) {
        const data = ART[name];
        return Uint8Array.fromBase64
          ? Uint8Array.fromBase64(data)
          : Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      }
      const r = await fetch('assets/' + name + '.png');
      if (!r.ok) throw Error('Missing ' + name + ' portrait.');
      return new Uint8Array(await r.arrayBuffer());
    }
    [neutral, lyra] = await Promise.all(['blank', 'lyra'].map(asset));
    let saved;
    try {
      await Drafts.init();
      const id = localStorage.getItem(key) || (await Drafts.list()).find((c) => !c.checkpoint)?.id;
      if (id) saved = repairDraft(await Drafts.read(id));
      if (saved?.checkpoint) saved = null;
    } catch (e) {
      fail(e);
    }
    bind();
    if (saved) await switchTo(saved, false);
    else await sampleDraft();
  }
  start().catch(fail);
})();
