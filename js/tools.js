// Draft-level edits are planned against immutable input and applied in one history step.
(() => {
  'use strict';
  const { Proof } = globalThis;
  function* writing(d) {
    yield* Proof.fields(d);
    for (const code of Object.keys(d.creator_notes_multilingual ?? {}))
      if (code !== 'en')
        yield { label: 'Creator notes · ' + code, path: ['data', 'creator_notes_multilingual', code] };
  }
  const fields = {
    name: 'Character name',
    nickname: 'Nickname',
    description: 'Description',
    personality: 'Personality',
    scenario: 'Scenario',
    first_mes: 'First message',
    alternate_greetings: 'Alternate greetings',
    group_only_greetings: 'Group greetings',
    mes_example: 'Example dialogue',
    system_prompt: 'System prompt',
    post_history_instructions: 'Post-history instructions',
    creator: 'Creator',
    creator_notes: 'Creator notes',
    creator_notes_multilingual: 'Translated notes',
    tags: 'Tags',
    source: 'V3 sources',
    character_version: 'Character version',
    character_book: 'Embedded lorebook',
    assets: 'Asset references',
    creation_date: 'Created',
    modification_date: 'Modified',
  };
  const extFields = {
    depth_prompt: 'Character’s note',
    talkativeness: 'Talkativeness',
    world: 'Linked World Info',
    sd_character_prompt: 'Shared image prompts',
    regex_scripts: 'Scoped regex scripts',
    fav: 'Local favorite',
  };
  const keyOf = (path) => JSON.stringify(path);
  function compare(a, b) {
    const changes = [];
    function add(path, label, allowed) {
      const before = Proof.at(a, path),
        after = Proof.at(b, path);
      if (JSON.stringify(before) !== JSON.stringify(after))
        changes.push({ path, label, before, after, allowed });
    }
    for (const key of Object.keys(fields))
      add(['data', key], fields[key], !['assets', 'creation_date', 'modification_date'].includes(key));
    for (const key of Object.keys(extFields)) add(['data', 'extensions', key], extFields[key], key !== 'fav');
    // Unknown keys are review-only. Avoid thousands of UI controls on imported metadata.
    for (const [path, known, label] of [
      [['data', 'extensions'], extFields, 'Other extensions'],
      [['data'], { ...fields, extensions: 1 }, 'Other card fields'],
      [[], { data: 1, spec: 1, spec_version: 1 }, 'Other top-level fields'],
    ]) {
      const extras = (card) =>
        Object.fromEntries(
          Object.entries(Proof.at(card, path) || {}).filter(([key]) => !Object.hasOwn(known, key))
        );
      const before = extras(a),
        after = extras(b);
      if (JSON.stringify(before) !== JSON.stringify(after))
        changes.push({ path, label, before, after, allowed: false });
    }
    return changes;
  }
  function find(card, query, to, matchCase = false, whole = false) {
    if (!query) return [];
    if (query.length > 512 || to.length > 4096) throw Error('Use a shorter search or replacement.');
    const escaped = query.replace(/[.*+?^$()|{}[\]\\]/g, '\\$&');
    const boundary = '[\\p{L}\\p{M}\\p{N}_]';
    const re = new RegExp(
      whole ? '(?<!' + boundary + ')' + escaped + '(?!' + boundary + ')' : escaped,
      matchCase ? 'gu' : 'giu'
    );
    const changes = [];
    let matches = 0,
      growth = 0;
    for (const field of writing(card.data)) {
      const before = Proof.at(card, field.path);
      if (!before) continue;
      const { spans } = Proof.protect(before);
      let last = 0,
        offset = 0,
        hits = 0,
        first;
      const parts = [],
        offsets = [];
      for (const m of before.matchAll(re)) {
        const start = m.index,
          end = start + m[0].length;
        while (spans[offset]?.[1] <= start) offset++;
        if (spans[offset]?.[0] < end) continue;
        if (++matches > 20000 || (growth += Math.max(0, to.length - m[0].length)) > 8388608)
          throw Error('Too many replacements. Try a more specific search.');
        first ??= start;
        offsets.push([start, start + hits * (to.length - query.length)]);
        hits++;
        parts.push(before.slice(last, start), to);
        last = end;
      }
      if (!hits) continue;
      if (changes.length >= 500) throw Error('Over 500 matching fields. Narrow your search.');
      const after = parts.join('') + before.slice(last);
      // Prevent edits that accidentally consume existing macros or markup at the boundary.
      const protectedAfter = Proof.protect(after).spans;
      let i = 0;
      for (const [lo, hi] of spans) {
        const literal = before.slice(lo, hi);
        while (i < protectedAfter.length && after.slice(...protectedAfter[i]) !== literal) i++;
        if (i === protectedAfter.length)
          throw Error('Replacement would change protected text in ' + field.label + '.');
        i++;
      }
      changes.push({
        ...field,
        before,
        after,
        first,
        offsets,
        hits,
        oldLength: query.length,
        newLength: to.length,
        allowed: before !== after,
      });
    }
    return changes;
  }
  function apply(card, plan, selection) {
    const next = structuredClone(card);
    let n = 0;
    for (const op of plan) {
      if (!selection.has(keyOf(op.path))) continue;
      if (!op.allowed || JSON.stringify(Proof.at(card, op.path)) !== JSON.stringify(op.before))
        throw Error('This preview is out of date. Reopen the tool.');
      const parent = Proof.at(next, op.path.slice(0, -1)),
        key = op.path.at(-1);
      if (op.after === undefined) delete parent[key];
      else parent[key] = structuredClone(op.after);
      n++;
    }
    if (!n || selection.size !== n) throw Error('Choose one or more changed fields.');
    // Validation may fill optional defaults. Keep all unselected draft values untouched.
    Cards.parse(JSON.stringify(next));
    Cards.normalize(next);
    return next;
  }
  function editor(doc, change, render, choice, extras) {
    const {
      button,
      el,
      row,
      stack,
      grid,
      gap,
      note,
      show,
      close,
      toast,
      input,
      label,
      select,
      attempt,
      fmt,
      modal,
    } = UI;
    const pretty = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
    function toggle(text, on = false) {
      const box = input(text, '', '', 'checkbox');
      box.checked = on;
      return { box, ui: el('label', 'toggle', box, text) };
    }
    function preview(mode) {
      const body = el('div', 'change-list');
      const status = el('span', 'note');
      status.setAttribute('aria-live', 'polite');
      let plan = [],
        selected = new Set();
      const copy = mode === 'compare';
      const commit = button(
        copy ? 'Copy selected fields' : 'Replace selected',
        'check',
        () => {
          const next = apply(doc.card, plan, selected);
          change(() => {
            doc.card = next;
          });
          close();
          render();
          toast(
            'Updated ' +
              selected.size +
              ' field' +
              (selected.size === 1 ? '' : 's') +
              '. Undo restores the previous version.'
          );
        },
        'primary'
      );
      const all = button(
        'Select all',
        null,
        () => {
          for (const c of body.querySelectorAll('input:not(:disabled)')) {
            c.checked = true;
            c.onchange();
          }
        },
        'small'
      );
      const none = button(
        'Clear',
        null,
        () => {
          for (const c of body.querySelectorAll('input:not(:disabled)')) {
            c.checked = false;
            c.onchange();
          }
        },
        'small'
      );
      function refresh() {
        commit.disabled = !selected.size;
        const count = copy ? plan.length : plan.reduce((n, x) => n + x.hits, 0);
        status.textContent = plan.length
          ? fmt(count) +
            (copy ? (count === 1 ? ' difference' : ' differences') : count === 1 ? ' match' : ' matches') +
            ' · ' +
            selected.size +
            (selected.size === 1 ? ' field selected' : ' fields selected')
          : '';
      }
      function display(value, op) {
        if (value === undefined) return el('i', 'note', 'Absent');
        if (value === '') return el('i', 'note', 'Empty');
        const text = pretty(value);
        let pivot = op.first ?? 0;
        if (copy && op.before !== undefined && op.after !== undefined) {
          const other = pretty(value === op.before ? op.after : op.before);
          while (pivot < text.length && text[pivot] === other[pivot]) pivot++;
        }
        const start = Math.max(0, pivot - 58),
          end = Math.min(text.length, pivot + 180);
        const p = el('div', 'change-text');
        if (start) p.append('…');
        let cursor = start;
        if (!copy) {
          const before = value === op.before;
          for (const pair of op.offsets) {
            const pos = pair[before ? 0 : 1];
            if (pos >= end) break;
            const finish = Math.min(end, pos + (before ? op.oldLength : op.newLength));
            p.append(text.slice(cursor, pos), el('mark', '', text.slice(pos, finish) || '∅'));
            cursor = finish;
          }
        }
        p.append(text.slice(cursor, end));
        if (end < text.length) p.append('…');
        if (start || end < text.length) {
          const more = button(
            'Show full field',
            null,
            () => {
              p.textContent = text;
              more.remove();
            },
            'plain small'
          );
          return el('div', '', p, more);
        }
        return p;
      }
      const nodes = stack(row(status, gap(), all, none), body, row(gap(), commit));
      function paint(changes, message) {
        plan = changes;
        selected = new Set();
        body.replaceChildren();
        body.scrollTop = 0;
        if (!changes.length) body.append(note(message));
        all.hidden = none.hidden = !changes.some((op) => op.allowed);
        for (const op of changes) {
          const key = keyOf(op.path);
          const control = toggle(op.label, !copy && op.allowed);
          if (!op.allowed) control.box.disabled = true;
          if (control.box.checked) selected.add(key);
          control.box.onchange = () => {
            if (control.box.checked) selected.add(key);
            else selected.delete(key);
            refresh();
          };
          const pair = grid(
            el('div', '', el('small', 'note', 'Current'), display(op.before, op)),
            el(
              'div',
              '',
              el('small', 'note', copy ? 'Selected source' : 'After replacement'),
              display(op.after, op)
            )
          );
          body.append(
            el(
              'section',
              'change-item',
              row(
                control.ui,
                gap(),
                el('small', 'accent', !op.allowed ? 'View only' : copy ? '' : fmt(op.hits) + ' found')
              ),
              pair
            )
          );
        }
        refresh();
      }
      paint([], '');
      return { nodes, paint };
    }
    function search() {
      const query = input('Find text', '', 'Word or phrase'),
        replace = input('Replace with', '', 'Leave blank to remove');
      query.maxLength = 512;
      replace.maxLength = 4096;
      const exact = toggle('Match case'),
        word = toggle('Whole words'),
        panel = preview('find');
      const update = () => {
        try {
          panel.paint(
            find(doc.card, query.value, replace.value, exact.box.checked, word.box.checked),
            query.value ? 'No matching prose.' : 'Enter a phrase to see changes before applying them.'
          );
        } catch (err) {
          panel.paint([], err.message);
        }
      };
      let timer;
      for (const field of [query, replace, exact.box, word.box])
        field.oninput = () => {
          clearTimeout(timer);
          panel.paint([], 'Searching…');
          timer = setTimeout(() => {
            if (query.isConnected && modal.open) update();
          }, 120);
        };
      update();
      show(
        'Find and replace',
        stack(
          grid(label('Find text', query), label('Replace with', replace)),
          row(exact.ui, word.ui),
          note(
            'Searches writing, greetings, translations and lore. Macros, code, URLs, keywords and scripts stay untouched.'
          ),
          panel.nodes
        ),
        'wide card-tools'
      );
      query.focus();
    }
    async function comparison(preselected) {
      const cards = (await Drafts.list()).filter((c) => c.id !== doc.id);
      const options = [
        ['', 'Choose a draft or checkpoint'],
        ...cards.map((c) => [
          c.id,
          (c.name || 'Untitled') + ' · ' + (c.checkpoint || new Date(c.modified).toLocaleString()),
        ]),
      ];
      const picker = select('Compare against', options, preselected?.id || '');
      const file = input('Comparison file', '', '', 'file');
      file.hidden = true;
      file.accept = '.json,.charx,.byaf,.png,.apng,.yaml,.yml';
      const panel = preview('compare');
      const name = note('');
      let serial = 0;
      async function showDiff(source, caption) {
        const id = ++serial;
        panel.paint([], 'Reading…');
        name.textContent = '';
        const target = await source;
        if (id !== serial || !picker.isConnected) return;
        if (!target?.card) throw Error('This draft is no longer available.');
        name.textContent = caption || 'Compared with ' + (target.card.data.name || 'Untitled');
        panel.paint(compare(doc.card, target.card), 'All compared card fields match.');
      }
      picker.onchange = attempt(() => {
        if (!picker.value) {
          serial++;
          name.textContent = '';
          panel.paint([], 'Choose another card.');
          return;
        }
        return showDiff(Drafts.read(picker.value));
      });
      file.onchange = attempt(async () => {
        const f = file.files[0];
        file.value = '';
        if (!f) return;
        if (/\.ya?ml$/i.test(f.name) && f.size > LegacyYaml.maxBytes)
          throw Error('Choose a YAML card up to 512 KiB.');
        if (f.size > CardCodec.limits.charx) throw Error('Choose a file up to 128 MiB.');
        picker.value = '';
        await showDiff(
          f.arrayBuffer().then((bytes) => CardIO.open(new Uint8Array(bytes), f.name)),
          f.name
        );
      });
      const bar = row(
        picker,
        button('Choose file', 'import', () => file.click()),
        file
      );
      bar.classList.add('compare-picker');
      show(
        'Compare cards',
        stack(
          bar,
          name,
          note(
            'Copy whole fields into the open draft. The source is unchanged. Artwork and attached files are excluded. Review scripts before copying.'
          ),
          panel.nodes
        ),
        'wide card-tools'
      );
      if (preselected) await showDiff(preselected);
      else panel.paint([], 'Choose a saved card or open a PNG, JSON or CHARX file to compare.');
    }
    function checkpoint() {
      const title = input('Checkpoint label', '', 'Before rewriting the opening');
      title.maxLength = 80;
      const save = button(
        'Save checkpoint',
        'stack',
        async () => {
          if (!title.value.trim()) throw Error('Enter a checkpoint label.');
          save.disabled = true;
          try {
            await Drafts.save({
              card: doc.card,
              portrait: doc.portrait,
              files: doc.files,
              checkpoint: title.value.trim(),
            });
            if (save.isConnected) close();
            toast('Checkpoint saved in My cards.');
          } finally {
            save.disabled = false;
          }
        },
        'primary'
      );
      show(
        'Save checkpoint',
        stack(
          label('Checkpoint label', title),
          note(
            'Save this version with its portrait and attachments locally. Open it in My cards to compare fields or restore as a new draft.'
          ),
          row(gap(), save)
        )
      );
      title.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.isComposing) save.click();
      };
      title.focus();
    }
    function menu() {
      show(
        'Card tools',
        stack(
          ...extras(),
          choice(
            'Find and replace',
            'Preview changes across writing and lore · Ctrl+Shift+F',
            'search',
            search
          ),
          choice('Compare cards', 'Copy selected fields from another draft or file', 'compare', () =>
            comparison()
          ),
          choice('Save checkpoint', 'Keep this version and its artwork in My cards', 'stack', checkpoint),
          choice('Check card', 'Inspect fields, chat settings and lore budget', 'check', () =>
            document.querySelector('#check').click()
          )
        )
      );
    }
    return { menu, find: search, compare: comparison, checkpoint };
  }
  globalThis.CardTools = Object.freeze({ find, compare, apply, interface: editor });
})();
