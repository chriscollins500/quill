(() => {
  'use strict';
  const paths = {
    vault: 'M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM2 4h20v5H2zM9 13h6',
    compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16.5 7.5l-3 6-6 3 3-6z',
    upgrade: 'M4 10a8 8 0 0 1 13.5-4L20 9m0-6v6h-6M20 14a8 8 0 0 1-13.5 4L4 15m0 6v-6h6',
    tools: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    compare: 'M12 3v18M8 5H4v14h4M16 5h4v14h-4M3 12h5m8 0h5',
    search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 5 6 6',
    spell: 'M2 15 6.5 4 11 15M4 11h5m5-7v10h3.5a2.5 2.5 0 0 0 0-5H14h3a2.5 2.5 0 0 0 0-5ZM9 19l3 3 6-6',
    library: 'M4 4v16M8 4v16m5-15 4-1 4 15-4 1z',
    plus: 'M5 12h14M12 5v14',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    left: 'm15 6-6 6 6 6',
    undo: 'm9 5-5 5 5 5M4 10h10a6 6 0 0 1 6 6v2',
    redo: 'm15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v2',
    import: 'M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    export: 'M12 3v12m-5-5 5 5 5-5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    check: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6',
    help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.6 9a2.5 2.5 0 1 1 4 2L12 12.5v.8M12 16.5h.01',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5M12 7.7h.01',
    heart: 'M20.5 5.7a5.3 5.3 0 0 0-7.5 0l-1 1-1-1a5.3 5.3 0 0 0-7.5 7.5L12 21l8.5-7.8a5.3 5.3 0 0 0 0-7.5Z',
    expand: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
    grow: 'M14 4h6v6m0-6-6 6M4 14v6h6m-6 0 6-6',
    image:
      'M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM3 17l5-5 4 4 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
    crop: 'M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13',
    more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
    profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
    dialogue: 'M20 13a3 3 0 0 1-3 3H9l-5 4V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3ZM8 9h8m-8 3h5',
    lore: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14',
    prompts: 'M10 3 8 8l-5 2 5 2 2 5 2-5 5-2-5-2zM18 14v7m-3.5-3.5h7M19 3v4m-2-2h4',
    advanced: 'M3 6h3m4 0h11M3 12h10m4 0h4M3 18h5m4 0h9M6 4v4h4V4zm7 6v4h4v-4zm-5 6v4h4v-4z',
    eye: 'M2 12Q6 5 12 5t10 7q-4 7-10 7T2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    close: 'M6 6l12 12M18 6 6 18',
    code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    copy: 'M9 9h11v12H9zM5 16H4V3h11v2',
    stack: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
    trash: 'M4 6h16M10 6V3h4v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
    arrow: 'M12 20V4m-7 7 7-7 7 7',
    warning: 'M3 20 12 3l9 17ZM12 10v4m0 3h.1',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('icon', name);
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', paths[name]);
    svg.append(p);
    return svg;
  }
  const $ = (s) => document.querySelector(s);
  document.querySelectorAll('[data-icon]').forEach((e) => e.prepend(icon(e.dataset.icon)));
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.filter((x) => x !== null && x !== undefined));
    return node;
  }
  const row = (...nodes) => el('div', 'row', ...nodes);
  const stack = (...nodes) => el('div', 'stacked', ...nodes);
  const grid = (...nodes) => el('div', 'grid', ...nodes);
  const note = (msg) => el('p', 'note', msg);
  const gap = () => el('span', 'spacer');
  const modal = $('#modal'),
    panel = $('#panel');
  let timer;
  function toast(message, bad = false) {
    clearTimeout(timer);
    const box = $('#toast');
    box.replaceChildren(icon(bad ? 'warning' : 'check'), message);
    box.className = bad ? 'bad' : '';
    timer = setTimeout(() => {
      box.replaceChildren();
      box.className = '';
    }, bad ? 7500 : 3000);
  }
  function fail(error) {
    if (modal.open) {
      panel.querySelector('.error')?.remove();
      const node = el('p', 'error', error.message);
      node.setAttribute('role', 'alert');
      panel.prepend(node);
      node.scrollIntoView({ block: 'nearest' });
    } else toast(error.message, true);
  }
  function attempt(fn) {
    return async (e) => {
      try {
        await fn(e);
      } catch (error) {
        fail(error);
      }
    };
  }
  function button(label, symbol, fn, cls = '', hint = '') {
    const b = el('button', cls, symbol ? icon(symbol) : null, label);
    b.type = 'button';
    b.onclick = attempt(fn);
    if (hint) {
      b.title = hint;
      b.setAttribute('aria-label', hint);
    }
    return b;
  }
  const mini = (symbol, hint, fn) => button('', symbol, fn, 'plain', hint);
  function show(title, content, cls = '') {
    panel.replaceChildren(content);
    $('#modal-title').textContent = title;
    if (panel.querySelector('#modal-description')) modal.setAttribute('aria-describedby', 'modal-description');
    else modal.removeAttribute('aria-describedby');
    modal.className = cls;
    if (!modal.open) modal.showModal();
    // A command can replace the panel of an already-open dialog and remove
    // the focused search field. Native dialog autofocus only runs on open.
    else if (!modal.contains(document.activeElement)) $('#close').focus();
    modal.scrollTop = 0;
  }
  const close = () => {
    modal.close();
    panel.replaceChildren();
  };
  modal.addEventListener('close', () => {
    if (modal.open) return;
    panel.replaceChildren();
    // Native Escape can restore focus without a live editing selection in Chromium.
    const target = document.activeElement;
    if (target.selectionStart != null)
      target.setSelectionRange(target.selectionStart, target.selectionEnd, target.selectionDirection);
  });
  $('#close').onclick = close;
  modal.onclick = (e) => {
    const r = modal.getBoundingClientRect();
    if (
      e.target === modal &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    )
      close();
  };
  const tokens = (str) => Math.ceil((str || '').replace(/[^\x00-\x7F]/gu, 'xxx').length / 4);
  const fmt = (n) => n.toLocaleString('en-US');
  function input(label, value = '', placeholder = '', type = 'text') {
    const field = el(type === 'area' ? 'textarea' : 'input');
    if (type !== 'area') field.type = type;
    field.value = value ?? '';
    field.placeholder = placeholder;
    field.setAttribute('aria-label', label);
    field.autocomplete = 'off';
    return field;
  }
  function select(label, values, value) {
    const field = el('select');
    field.setAttribute('aria-label', label);
    values.forEach((pair) => {
      const [v, name] = Array.isArray(pair) ? pair : [pair, pair];
      field.add(new Option(name, String(v), false, String(v) === String(value)));
    });
    return field;
  }
  function label(name, ctrl, ...extra) {
    const id = ctrl.id || 'input-' + crypto.randomUUID();
    ctrl.id = id;
    const title = el('label', null, name);
    title.htmlFor = id;
    return el('div', 'field', row(title, ...extra), ctrl);
  }
  function editText(title, initial, apply, { json = false, place = '', macros = true } = {}) {
    const box = input(title, initial, place, 'area');
    box.className = json ? 'mono' : '';
    const actions = row();
    const done = button(
      'Apply',
      'check',
      () => {
        apply(box.value);
        close();
      },
      'primary'
    );
    if (macros)
      for (const token of ['{{char}}', '{{user}}', '{{original}}', '<START>']) {
        actions.append(
          button(
            token,
            null,
            () => {
              box.setRangeText(token, box.selectionStart, box.selectionEnd, 'end');
              box.focus();
            },
            'small'
          )
        );
      }
    actions.append(gap(), done);
    box.onkeydown = (e) => {
      if (e.ctrlKey && e.key === 'Enter') done.click();
    };
    show(title, stack(box, actions), 'wide writing');
    box.focus();
    box.setSelectionRange(0, 0);
  }
  function download(bytes, name, type) {
    const a = el('a');
    a.download = name;
    a.href = URL.createObjectURL(new Blob([bytes], { type }));
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  globalThis.UI = {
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
    select,
    label,
    editText,
    download,
  };
})();
