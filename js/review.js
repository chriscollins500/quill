(() => {
  'use strict';
  const { el, row, stack, button, icon, show, note, gap, select, input, modal, close, mini } = UI;
  const prefsKey = 'quill.proofreading';
  function preferences() {
    try {
      const saved = JSON.parse(localStorage.getItem(prefsKey));
      if (
        Proof.dialects.includes(saved?.dialect) &&
        Array.isArray(saved.words) &&
        saved.words.length <= Proof.limits.words &&
        saved.words.every((w) => typeof w === 'string' && w.length <= 64)
      )
        return saved;
    } catch {}
    return { dialect: 'American', words: [] };
  }

  // Only these two built-in factories are worker source. Card content crosses by postMessage.
  function spawn() {
    const js =
      'globalThis.QuillHarper=' +
      globalThis.QuillHarper.toString() +
      ';\n' +
      'const Proof=(' +
      globalThis.QuillProof.toString() +
      ')();\n' +
      'onmessage=async ({data})=>{try{postMessage(await Proof.review(data.card,data.options))}catch(e){postMessage({error:e.message})}}';
    const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
    try {
      return new Worker(url, { name: 'Quill spelling and grammar' });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function context(text, start, end) {
    const a = Math.max(0, start - 70),
      b = Math.min(text.length, end + 70);
    return el(
      'p',
      'proof-context',
      a ? '…' : '',
      text.slice(a, start),
      el('mark', '', text.slice(start, end)),
      text.slice(end, b),
      b < text.length ? '…' : ''
    );
  }
  function open(card, change, render) {
    // Applying a suggestion rebuilds the form. Remember the F7 opener in
    // that section so Escape can return even if the original node is gone.
    const opener = document.activeElement;
    const fields = opener.closest('#fields');
    const section = fields?.dataset.section;
    const { selectionStart, selectionEnd, selectionDirection } = opener;
    const matches = () =>
      [...fields.querySelectorAll('[aria-label]')].filter(
        (n) => n.type === opener.type && n.getAttribute('aria-label') === opener.getAttribute('aria-label')
      );
    const index = fields ? matches().indexOf(opener) : -1;
    const settings = preferences(),
      options = [['*', 'All writing']];
    const paths = new Map();
    for (const entry of Proof.fields(card.data)) {
      if (!Proof.at(card, entry.path)?.trim()) continue;
      const key = JSON.stringify(entry.path);
      paths.set(key, entry.path);
      options.push([key, entry.label]);
    }
    const scope = select('Writing to review', options, '*');
    const dialect = select(
      'English dialect',
      Proof.dialects.map((d) => [d, d + ' English']),
      settings.dialect
    );
    const status = el('div', 'proof-status');
    status.setAttribute('role', 'status');
    const content = el('div', 'proof-list');
    const dictionary = el('details', 'proof-dictionary');
    const feedback = note('');
    const ignored = new Set();
    const panel = stack(gridForControls(), status, content, dictionary, feedback);
    function gridForControls() {
      return el('div', 'proof-controls', scope, dialect);
    }
    const identify = (i) => JSON.stringify([i.path, i.kind, i.start, i.original]);
    const waiting = () => panel.isConnected && modal.open;
    let worker,
      timeout,
      busy = false,
      lastReport,
      snapshots;
    function store() {
      try {
        localStorage.setItem(prefsKey, JSON.stringify(settings));
        feedback.textContent = '';
      } catch {
        feedback.textContent = 'Dictionary changes apply only during this review.';
      }
    }
    function dictionaryUI() {
      const word = input('New dictionary word', '', 'Add a name or term');
      word.maxLength = 64;
      function add() {
        const value = word.value.trim();
        if (!value || !/^([\p{L}\p{M}'’-]+)$/u.test(value))
          throw Error('Enter one word, using letters, apostrophes or hyphens.');
        learn(value);
      }
      const addButton = button('Add', 'plus', add, 'small');
      word.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addButton.click();
        }
      };
      const controls = el('div', 'word-actions', word, addButton);
      const tags = el(
        'div',
        'tags',
        ...settings.words.map((w, index) =>
          el(
            'span',
            'badge tone0',
            w,
            mini('close', 'Forget ' + w, () => {
              settings.words.splice(index, 1);
              store();
              dictionaryUI();
              check();
            })
          )
        )
      );
      dictionary.replaceChildren(
        el('summary', '', 'My dictionary · ' + settings.words.length),
        stack(
          note('Saved in this browser across cards. These words stay out of your exports.'),
          controls,
          tags
        )
      );
    }
    function learn(word) {
      if (settings.words.length >= Proof.limits.words)
        throw Error('Remove a dictionary entry before adding more.');
      if (!settings.words.includes(word)) settings.words.push(word);
      store();
      dictionaryUI();
      check();
    }
    function dispose() {
      clearTimeout(timeout);
      worker?.terminate();
      worker = null;
    }
    function failed(message) {
      dispose();
      busy = false;
      status.replaceChildren(icon('warning'), message);
      content.replaceChildren(button('Try again', null, check, 'small'));
    }
    function apply(issue, replacement) {
      if (busy || !waiting()) return;
      const text = snapshots.get(JSON.stringify(issue.path));
      const updated = Proof.corrected(card, issue, replacement, text);
      const field = Proof.at(card, issue.path.slice(0, -1));
      change(() => (field[issue.path.at(-1)] = updated));
      render();
      check();
    }
    function paint() {
      if (content.contains(document.activeElement)) scope.focus();
      const { issues, checked, truncated } = lastReport;
      const shown = issues.filter((i) => !ignored.has(identify(i)));
      const count = shown.length;
      status.replaceChildren(
        icon(truncated ? 'warning' : 'check'),
        count +
          ' suggestion' +
          (count === 1 ? '' : 's') +
          ' · ' +
          checked +
          ' field' +
          (checked === 1 ? '' : 's') +
          ' checked'
      );
      content.replaceChildren();
      if (truncated)
        content.append(
          note('Partial review. Select a single field or shorten text over 16,384 characters to review more.')
        );
      if (!count && !truncated) {
        content.append(
          el(
            'div',
            'proof-empty',
            icon('check'),
            el('h3', '', checked ? 'Review complete' : 'Nothing to check yet'),
            note(
              checked
                ? 'No more suggestions in this selection.'
                : 'Write some English prose, then return here to check it.'
            )
          )
        );
      }
      for (const issue of shown) {
        const text = snapshots.get(JSON.stringify(issue.path));
        const kind = ['Spelling', 'Typo'].includes(issue.kind) ? 'Spelling' : issue.kind;
        const message = note(issue.message.replaceAll('\x60', '“').replace(/“([^“]+)“/g, '“$1”'));
        const choices = row(
          ...issue.replacements.map((v) =>
            button(
              v || 'Remove',
              null,
              () => apply(issue, v),
              'small replacement',
              v ? 'Replace ' + issue.original + ' with ' + v : 'Remove ' + issue.original
            )
          )
        );
        choices.append(
          gap(),
          button(
            'Ignore',
            null,
            () => {
              ignored.add(identify(issue));
              paint();
            },
            'small plain'
          )
        );
        if (
          kind === 'Spelling' &&
          /^[\p{L}\p{M}'’-]{1,64}$/u.test(issue.original) &&
          issue.original.length <= 64
        )
          choices.append(
            button(
              'Add word',
              null,
              () => learn(issue.original),
              'small plain',
              'Add ' + issue.original + ' to dictionary'
            )
          );
        const entry = el(
          'article',
          'proof-item',
          row(
            el('strong', '', issue.label),
            gap(),
            el('span', 'proof-kind ' + (kind === 'Spelling' ? 'spelling' : ''), kind)
          ),
          context(text, issue.start, issue.end),
          message,
          choices
        );
        content.append(entry);
      }
      content.scrollTop = 0;
    }
    function check() {
      if (!waiting()) return;
      if (content.contains(document.activeElement)) scope.focus();
      if (busy) dispose();
      busy = true;
      settings.dialect = dialect.value;
      status.replaceChildren(icon('spell'), 'Checking on this device…');
      content.replaceChildren();
      const only = paths.get(scope.value);
      snapshots = new Map(Proof.project(card, only).entries.map((f) => [JSON.stringify(f.path), f.text]));
      try {
        worker ??= spawn();
        const active = worker;
        timeout = setTimeout(() => failed('Review took too long. Try one field.'), 20000);
        worker.onerror = (e) => {
          if (active === worker) failed(e.message || 'Cannot start the local checker.');
        };
        worker.onmessage = (e) => {
          if (active !== worker || !waiting()) return;
          clearTimeout(timeout);
          busy = false;
          if (e.data.error) return failed(e.data.error);
          lastReport = e.data;
          paint();
        };
        worker.postMessage({ card, options: { dialect: settings.dialect, words: settings.words, only } });
      } catch (e) {
        failed(e.message);
      }
    }
    scope.onchange = check;
    dialect.onchange = () => {
      settings.dialect = dialect.value;
      store();
      check();
    };
    dictionaryUI();
    panel.append(
      row(note('Harper · Offline English checks'), gap(), button('Done', 'check', close, 'primary'))
    );
    show('Spelling & grammar', panel, 'review');
    function closed() {
      // A previous dialog can dispatch its queued close after F7 reopened this one.
      if (waiting()) return;
      modal.removeEventListener('close', closed);
      dispose();
      if (modal.open || document.activeElement !== document.body || opener.isConnected) return;
      if (index >= 0 && fields.dataset.section === section) {
        const target = matches()[index];
        if (target) {
          target.focus();
          if (selectionStart != null) {
            const position = (offset) => offset === opener.value.length ? target.value.length : offset;
            target.setSelectionRange(position(selectionStart), position(selectionEnd), selectionDirection);
          }
        }
      }
      if (document.activeElement === document.body) document.querySelector('#proofread').focus();
    }
    modal.addEventListener('close', closed);
    check();
  }
  globalThis.WritingReview = Object.freeze({ open });
})();
