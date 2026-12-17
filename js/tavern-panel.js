// Passphrases stay in this dialog. Only an explicit Open hands a draft
// and its profile handle to the editor. Backups use the source files.
(() => {
  'use strict';
  const count = (n, text) => n.toLocaleString('en-US') + ' ' + text + (n === 1 ? '' : 's');
  function size(n) {
    const i = Math.min(4, Math.floor(Math.log(Math.max(n, 1)) / Math.log(1024)));
    return (
      (n / 1024 ** i).toLocaleString('en-US', { maximumFractionDigits: i ? 1 : 0 }) +
      ' ' +
      ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
    );
  }
  async function findDir(handle, child) {
    try {
      return await handle.getDirectoryHandle(child);
    } catch (e) {
      if (e.name !== 'NotFoundError' && e.name !== 'TypeMismatchError') throw e;
    }
  }
  // Stop at the account boundary until the user selects a profile.
  async function profiles(handle, signal) {
    signal?.throwIfAborted();
    if (handle?.kind !== 'directory') throw Error('Choose the folder containing characters and chats.');
    if (await findDir(handle, 'characters')) return null;
    const data = handle.name.toLowerCase() === 'data' ? handle : await findDir(handle, 'data');
    if (!data)
      throw Error('Choose the profile folder containing characters, usually SillyTavern/data/default-user.');
    const candidates = [];
    for await (const child of data.values()) {
      signal?.throwIfAborted();
      if (child.kind === 'directory' && !child.name.startsWith('_') && (await findDir(child, 'characters')))
        candidates.push(child);
      if (candidates.length > 100) throw Error('Choose one profile folder directly inside data.');
    }
    if (!candidates.length)
      throw Error('No profiles found here. Choose a folder containing characters and chats.');
    return candidates.sort((a, b) => a.name.localeCompare(b.name));
  }
  function open({ importDraft, saveTavern, title, linked }) {
    const { $, el, icon, button, label, input, gap, row, stack, grid, note, show, close, modal } = UI;
    const root = el('div', 'st-panel');
    const notice = el('p', 'st-alert');
    notice.setAttribute('role', 'alert');
    const working = el('div', 'st-working');
    working.setAttribute('role', 'status');
    const frame = el('div');
    const folder = input('SillyTavern profile files', '', '', 'file');
    folder.webkitdirectory = true;
    folder.multiple = true;
    const archive = input('Quill backup', '', '', 'file');
    archive.accept = '.qst';
    folder.hidden = archive.hidden = true;
    root.append(notice, working, frame, folder, archive);
    show('SillyTavern', root, 'st-library');
    const urls = new Set();
    const selected = new Set();
    let source,
      catalog,
      name,
      job,
      filter = '',
      page = 0,
      cardOnly = false;
    const active = () => root.isConnected && modal.open;
    const release = () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
    function clearFields() {
      for (const field of frame.querySelectorAll('input[data-password]')) field.value = '';
    }
    const observer = new MutationObserver(() => {
      if (root.isConnected) return;
      observer.disconnect();
      job?.abort();
      clearFields();
      release();
    });
    observer.observe($('#panel'), { childList: true });
    function draw(...children) {
      if (!active()) return;
      release();
      clearFields();
      notice.replaceChildren();
      frame.ondragover = frame.ondragleave = frame.ondrop = null;
      frame.replaceChildren(stack(...children));
      modal.scrollTop = 0;
    }
    function report(message) {
      notice.replaceChildren(icon('warning'), el('span', '', message));
      modal.scrollTop = 0;
    }
    // Keep the picker call on the initiating click, before any asynchronous
    // work, so browsers can enforce the user's transient activation.
    async function run(phase, fn, mode = 'read') {
      if (!active() || job) return;
      const controller = (job = new AbortController());
      const signal = controller.signal;
      notice.replaceChildren();
      frame.inert = true;
      const msg = el('b', '', phase);
      const progressBar = el('progress');
      progressBar.setAttribute('aria-label', phase);
      const amount = el('span', 'note');
      const stop = button('Cancel', 'close', () => controller.abort(), 'small');
      working.replaceChildren(row(msg, gap(), amount, mode === 'read' ? null : stop), progressBar);
      // Cancelling output should leave the instructions for recovery visible.
      const dismiss = (event) => {
        if (event.type === 'cancel' || event.target === modal || event.target.closest('#close')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          stop.focus();
        }
      };
      const warn = (event) => {
        event.preventDefault();
        event.returnValue = '';
      };
      if (mode === 'backup' || mode === 'restore') {
        modal.addEventListener('cancel', dismiss, true);
        modal.addEventListener('click', dismiss, true);
        window.addEventListener('beforeunload', warn);
      }
      modal.scrollTop = 0;
      const progress = ({ phase: step, done, total }) => {
        if (!active() || signal.aborted) return;
        if (step) msg.textContent = step;
        if (Number.isFinite(done) && total > 1) {
          progressBar.max = total;
          progressBar.value = done;
          amount.textContent = size(done) + ' of ' + size(total);
        } else {
          progressBar.removeAttribute('value');
          amount.textContent = '';
        }
      };
      try {
        await fn({ signal, progress });
      } catch (e) {
        if (!active()) return;
        if (signal.aborted && mode === 'restore')
          report('Restore cancelled. Leave any incomplete output unused and retry in another empty folder.');
        else if (signal.aborted && !e.saved)
          report('Cancelled. If a file was created, choose a new destination next time.');
        else if (e.name !== 'AbortError')
          report(
            e.name === 'NotAllowedError'
              ? 'Access was declined. Choose the folder or file again.'
              : e.message || 'Unable to finish. Please try again.'
          );
      } finally {
        modal.removeEventListener('cancel', dismiss, true);
        modal.removeEventListener('click', dismiss, true);
        window.removeEventListener('beforeunload', warn);
        job = null;
        working.replaceChildren();
        frame.inert = false;
      }
    }
    function warning(text) {
      return el('div', 'st-caution', icon('warning'), el('span', '', text));
    }
    function lists(title, values) {
      if (!values?.length) return null;
      const list = el('ul', 'st-list');
      const details = el(
        'details',
        'group',
        el('summary', '', title + ' · ' + values.length.toLocaleString('en-US')),
        list
      );
      let i = 0;
      const more = button('Show more', 'down', fill, 'small');
      function fill() {
        const end = Math.min(values.length, i + 80);
        for (; i < end; i++) list.append(el('li', '', values[i]));
        if (i >= values.length) more.remove();
      }
      details.append(more);
      details.ontoggle = () => {
        if (details.open && !i) fill();
      };
      return details;
    }
    const actions = (...items) => el('div', 'st-actions', ...items);
    const back = (fn = home) => button('Back', 'left', fn, 'plain');
    const success = (heading, text) =>
      el('div', 'st-success', icon('check'), el('div', '', el('b', '', heading), note(text)));
    function breakdown(paths) {
      const groups = new Map();
      for (const path of paths) {
        const folder = path.includes('/') ? path.split('/')[0] : '';
        const group = /^characters\/[^/]+\//i.test(path)
          ? 'Alternate portraits and sprites'
          : ({
              characters: 'Character files',
              chats: 'Solo chats',
              groups: 'Group definitions',
              'group chats': 'Group chats',
              backgrounds: 'Background library',
              worlds: 'World Info',
              'User Avatars': 'Persona images',
              '': 'Profile files',
            }[folder] ?? folder);
        const label = typeof group === 'string' ? group : folder;
        groups.set(label, (groups.get(label) || 0) + 1);
      }
      return lists(
        'File breakdown',
        [...groups]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([label, n]) => label + ' · ' + count(n, 'file'))
      );
    }
    function summary(paths, bytes) {
      const stats = [
        [paths.filter((p) => /^characters\/[^/]+\.png$/i.test(p)).length, 'character'],
        [paths.filter((p) => /^(?:chats|group chats)\/.*\.jsonl$/i.test(p)).length, 'chat'],
        [paths.length, 'file'],
      ];
      return el(
        'div',
        'st-stats',
        ...stats.map(([n, t]) => el('span', '', count(n, t))),
        el('b', '', size(bytes))
      );
    }
    function home() {
      selected.clear();
      source = catalog = name = null;
      page = 0;
      filter = '';
      cardOnly = false;
      const browse = button('Choose profile folder', 'library', pick, 'primary');
      const profile = el(
        'div',
        'st-source',
        el('div', 'st-symbol', icon('library')),
        el('h3', '', 'Open your library'),
        note('Edit a character or back up your chats and artwork.'),
        el(
          'div',
          'st-path',
          el('span', '', 'SillyTavern'),
          icon('right'),
          el('span', '', 'data'),
          icon('right'),
          el('b', '', 'default-user')
        ),
        note('SillyTavern can stay open while you save a character. For a full backup, close it first.'),
        row(browse),
        window.showDirectoryPicker
          ? button('Try another folder picker', null, () => folder.click(), 'plain small')
          : null
      );
      const restore = el(
        'div',
        'st-split',
        el('div', '', el('b', '', 'Already have a backup?'), note('Check or restore a Quill .qst file.')),
        button('Open backup', 'upgrade', () => archive.click())
      );
      draw(
        el(
          'div',
          'st-split',
          el(
            'div',
            '',
            el('b', '', title || 'Current draft'),
            note(
              linked
                ? 'Update your linked character after a verified backup.'
                : 'Add a new character without replacing existing cards.'
            )
          ),
          button('Save to SillyTavern', 'vault', saveTavern, 'primary')
        ),
        profile,
        TavernLive.setup(),
        restore,
        note('Files stay on this device. You can also drop a profile folder or backup here.')
      );
      frame.ondragover = (e) => {
        e.preventDefault();
        profile.classList.add('st-over');
      };
      frame.ondragleave = () => profile.classList.remove('st-over');
      frame.ondrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        profile.classList.remove('st-over');
        const item = e.dataTransfer.items?.[0];
        const file = e.dataTransfer.files[0];
        if (file?.name.toLowerCase().endsWith('.qst')) return unlock(file);
        if (!item?.getAsFileSystemHandle) return report('Use Choose profile folder to open your library.');
        run('Opening your library', async (opts) => readFolder(await item.getAsFileSystemHandle(), opts));
      };
    }
    async function readFolder(handle, { signal }) {
      const candidates = await profiles(handle, signal);
      if (candidates) {
        return draw(
          el('h3', '', 'Choose one profile'),
          note('Quill opens only the profile you select.'),
          ...candidates.map((c) =>
            button(c.name, 'library', () => run('Reading profile', (opts) => readFolder(c, opts)))
          ),
          actions(back())
        );
      }
      const src = await TavernVault.directory(handle);
      await scan(src, handle.name, signal);
    }
    function pick() {
      if (!window.showDirectoryPicker) return folder.click();
      return run('Opening your library', async (opts) =>
        readFolder(await window.showDirectoryPicker({ id: 'quill-library', mode: 'read' }), opts)
      );
    }
    folder.onchange = () => {
      const files = [...folder.files];
      folder.value = '';
      if (files.length)
        run('Opening your library', async ({ signal }) => {
          const src = await TavernVault.fromFiles(files);
          await scan(src, files[0].webkitRelativePath.split('/')[0], signal);
        });
    };
    archive.onchange = () => {
      const file = archive.files[0];
      archive.value = '';
      if (file) unlock(file);
    };
    async function scan(src, profileName, signal) {
      signal.throwIfAborted();
      const index = await TavernIndex.scan(src);
      signal.throwIfAborted();
      source = src;
      name = profileName;
      catalog = index;
      selected.clear();
      filter = '';
      page = 0;
      cardOnly = false;
      library();
    }
    function preview(c, holder) {
      if (c.error || c.bytes > 16 * 1024 ** 2) return;
      source
        .read(c.path)
        .then((bytes) => {
          if (!holder.isConnected || !active() || CardIO.extension(bytes) !== 'png') return;
          const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
          urls.add(url);
          const img = el('img');
          img.alt = '';
          img.src = url;
          img.onload = () => {
            if (holder.isConnected) holder.replaceChildren(img);
          };
        })
        .catch(() => {}); // An unavailable preview never blocks a backup.
    }
    function library() {
      frame.ondrop = frame.ondragleave = frame.ondragover = null;
      let cards = catalog.characters;
      const summaryText = () => count(cards.length, 'character') + ' · ' + count(source.paths.length, 'file');
      const totals = note(summaryText());
      const notices = el('div', '', lists('Library notices', catalog.warnings));
      const search = input('Search characters', filter, 'Search by character or filename', 'search');
      const list = el('div', 'st-cards');
      const chosen = el('span', 'st-count');
      const clear = button(
        'Clear',
        null,
        () => {
          selected.clear();
          render();
        },
        'plain small'
      );
      const backup = button('Back up selection', 'export', () => review([...selected]), 'primary');
      const toggle = input('Open card only', '', '', 'checkbox');
      toggle.checked = cardOnly;
      toggle.onchange = () => (cardOnly = toggle.checked);
      const onChange = () => {
        chosen.textContent = selected.size + ' selected';
        clear.disabled = backup.disabled = selected.size === 0;
      };
      const render = () => {
        release();
        list.replaceChildren();
        const q = filter.trim().toLowerCase();
        const matches = cards.filter((c) => (c.name + ' ' + c.path).toLowerCase().includes(q));
        const per = 6;
        const pages = Math.ceil(matches.length / per);
        page = Math.max(0, Math.min(page, pages - 1));
        if (!matches.length)
          list.append(
            note(
              cards.length
                ? 'No characters match this search.'
                : 'There are no character cards in this profile.'
            )
          );
        for (const c of matches.slice(page * per, (page + 1) * per)) {
          const choose = input('Select ' + c.avatar, '', '', 'checkbox');
          choose.checked = selected.has(c.path);
          choose.onchange = () => {
            if (choose.checked) selected.add(c.path);
            else selected.delete(c.path);
            onChange();
          };
          const art = el('span', 'st-thumb', icon('profile'));
          const details = c.error
            ? el('small', 'problem', c.error)
            : el('small', '', [count(c.chatCount, 'chat'), count(c.iconCount, 'image')].join(' · '));
          const title = el(
            'span',
            'st-card-info',
            el('b', '', c.name || c.avatar),
            el('small', '', c.avatar),
            details
          );
          const open = button(
            'Open',
            'right',
            () =>
              run('Opening a new draft', async ({ signal }) => {
                const current = source.root ? await TavernVault.directory(source.root) : source;
                const loaded = await TavernSave.open(current, c.path, cardOnly);
                signal.throwIfAborted();
                await importDraft(loaded, source.root);
              }),
            'small',
            'Open ' + c.avatar
          );
          list.append(el('div', 'st-card', el('label', '', choose, art, title), open));
          preview(c, art);
        }
        if (pages > 1) {
          const previous = button(
            'Previous',
            'left',
            () => {
              page--;
              render();
            },
            'small'
          );
          const next = button(
            'Next',
            'right',
            () => {
              page++;
              render();
            },
            'small'
          );
          previous.disabled = page === 0;
          next.disabled = page + 1 === pages;
          list.append(row(previous, gap(), note(page + 1 + ' / ' + pages), gap(), next));
        }
        onChange();
      };
      search.oninput = () => {
        page = 0;
        filter = search.value;
        render();
      };
      draw(
        el(
          'div',
          'st-split',
          el('div', '', el('b', '', name), totals),
          source.root ? button('Back up full profile', 'stack', () => review(null)) : null
        ),
        !source.root
          ? warning(
              'This picker may skip empty folders and hidden files. For a full backup, use Choose profile folder in desktop Chrome or Edge.'
            )
          : null,
        notices,
        note(
          source.root
            ? 'Open follows changes to the card, solo chats and artwork. Your edits stay in Quill until you save to SillyTavern. For groups and shared files, back up the full profile.'
            : 'Open saves a local copy with solo chats, scenarios and art. For live updates, choose a profile folder in desktop Chrome or Edge.'
        ),
        row(
          el('label', 'toggle', toggle, 'Open card only'),
          gap(),
          note('Check characters to back them up.')
        ),
        search,
        list,
        actions(back(), chosen, clear, gap(), backup)
      );
      render();
      if (source.root)
        TavernWatch.observe(source.root, {
          source,
          active: () => active() && list.isConnected,
          ready: () => !job,
          async receive(fresh, ok) {
            const next = await TavernIndex.scan(fresh);
            if (!ok()) return;
            source = fresh;
            catalog = next;
            cards = next.characters;
            const paths = new Set(cards.map((c) => c.path));
            for (const p of selected) if (!paths.has(p)) selected.delete(p);
            totals.textContent = summaryText();
            notices.replaceChildren();
            const warnings = lists('Library notices', catalog.warnings);
            if (warnings) notices.append(warnings);
            const focused =
              list.contains(document.activeElement) && document.activeElement.getAttribute('aria-label');
            const y = modal.scrollTop;
            render();
            if (focused)
              [...list.querySelectorAll('[aria-label]')]
                .find((c) => c.getAttribute('aria-label') === focused)
                ?.focus({ preventScroll: true });
            modal.scrollTop = y;
            notice.replaceChildren();
            return true;
          },
          error: () => report('Waiting for access to the profile. Your selection is still here.'),
        });
    }

    function passwordField(text, create) {
      const field = input(text, '', '', 'password');
      field.dataset.password = 'yes';
      field.autocomplete = create ? 'new-password' : 'off';
      field.spellcheck = false;
      field.minLength = 10;
      field.maxLength = 1024;
      return field;
    }
    function missingNotes(missing) {
      if (!missing?.length) return null;
      return stack(
        warning('Some referenced files are missing. Only files present in the backup can be restored.'),
        lists('Missing references', missing)
      );
    }
    function review(paths) {
      return run('Finding related files', async ({ signal }) => {
        if (source.root) source = await TavernVault.directory(source.root);
        const plan = paths
          ? await TavernIndex.collect(source, paths)
          : {
              paths: source.paths,
              bytes: source.paths.reduce((n, p) => n + source.size(p), 0),
            };
        signal.throwIfAborted();
        const pass = passwordField('Backup passphrase', true);
        const again = passwordField('Confirm passphrase', true);
        const tip = note('');
        const native = !!source.root && !!window.showSaveFilePicker;
        const save = button(
          native ? 'Save backup' : 'Download backup',
          'export',
          () =>
            run(
              'Creating your backup',
              async (opts) => {
                const { signal } = opts;
                if (pass.value !== again.value || pass.value.length < 10)
                  throw Error('Enter the same passphrase of at least 10 characters in both fields.');
                const password = pass.value;
                const filename =
                  'Quill - ' +
                  (paths ? 'Characters' : 'Profile') +
                  ' - ' +
                  new Date().toISOString().slice(0, 19).replaceAll(':', '-') +
                  '.qst';
                let sink, handle;
                if (native) {
                  handle = await window.showSaveFilePicker({
                    id: 'quill-backup',
                    suggestedName: filename,
                    types: [
                      { description: 'Quill backup', accept: { 'application/octet-stream': ['.qst'] } },
                    ],
                  });
                  signal.throwIfAborted();
                  if ((await source.root.resolve(handle)) !== null)
                    throw Error('Save the backup outside the profile folder.');
                  if ((await handle.getFile()).size)
                    throw Error('Choose a new file name to keep the existing file intact.');
                  signal.throwIfAborted();
                  sink = await handle.createWritable({ mode: 'exclusive' });
                  try {
                    if ((await handle.getFile()).size)
                      throw Error('The destination changed. Choose a new file name.');
                  } catch (e) {
                    await sink.abort();
                    throw e;
                  }
                }
                const blob = await TavernVault.backup(source, { paths, password, sink, ...opts });
                if (native) {
                  try {
                    const verified = await TavernVault.inspect(await handle.getFile(), { password, ...opts });
                    if (
                      verified.bytes !== plan.bytes ||
                      verified.paths.length !== plan.paths.length ||
                      verified.paths.some((p, i) => p !== plan.paths[i])
                    )
                      throw Error('The saved inventory differs from the selected files.');
                  } catch (e) {
                    const failure = Error(
                      'The file was saved but verification did not finish successfully. Check the backup before relying on it. ' +
                        e.message
                    );
                    failure.saved = true;
                    throw failure;
                  }
                } else {
                  signal.throwIfAborted();
                  UI.download(blob, filename, 'application/octet-stream');
                }
                draw(
                  success(
                    native ? 'Backup verified' : 'Backup prepared for download',
                    handle?.name || filename
                  ),
                  summary(plan.paths, plan.bytes),
                  missingNotes(plan.missing),
                  note(
                    native
                      ? 'Quill checked the saved file. Store the passphrase separately.'
                      : 'Keep the passphrase separately. Verify the downloaded file before relying on it.'
                  ),
                  actions(
                    back(library),
                    gap(),
                    button(
                      native ? 'Open backup' : 'Verify backup',
                      'check',
                      () =>
                        handle
                          ? run('Reading your backup', async ({ signal }) => {
                              const file = await handle.getFile();
                              signal.throwIfAborted();
                              unlock(file);
                            })
                          : archive.click(),
                      'primary'
                    )
                  )
                );
              },
              'backup'
            ),
          'primary'
        );
        const validate = () => {
          const short = pass.value.length < 10 || !pass.value.trim();
          const different = pass.value !== again.value;
          save.disabled = short || different;
          tip.textContent = short
            ? 'Use at least 10 characters. Quill cannot recover a lost passphrase.'
            : different && again.value
              ? 'The passphrases do not match.'
              : 'Keep this passphrase somewhere safe. You will need it to restore your files.';
          tip.classList.toggle('problem', !short && different && !!again.value);
        };
        pass.oninput = again.oninput = validate;
        again.onkeydown = (e) => {
          if (e.key === 'Enter') save.click();
        };
        validate();
        const related = paths ? plan.counts.characters - paths.length : 0;
        draw(
          el('h3', '', paths ? 'Back up selected characters' : 'Back up the full profile'),
          summary(plan.paths, plan.bytes),
          paths
            ? note(
                'Includes linked chats and artwork. Choose a full backup for settings, extensions and every background. Keep both types private.'
              )
            : warning(
                'Full profiles can contain private chats, API keys, settings and installed extensions. Save this encrypted file outside the profile.'
              ),
          related > 0
            ? warning(
                count(related, 'additional character') +
                  ' included through shared groups. Review the file list before saving.'
              )
            : null,
          missingNotes(plan.missing),
          lists('Other notices', plan.warnings),
          breakdown(plan.paths),
          lists(
            'Chats and scenarios',
            plan.scenarios?.map((s) =>
              [
                s.path.startsWith('group chats/') ? 'Group' : 'Direct',
                s.title,
                count(s.messages, 'message'),
                s.swipes ? count(s.swipes, 'swipe') : '',
                s.scenario.length > 160 ? s.scenario.slice(0, 160) + '…' : s.scenario,
              ]
                .filter(Boolean)
                .join(' · ')
            )
          ),
          lists('Files to include', plan.paths),
          grid(label('Backup passphrase', pass), label('Confirm passphrase', again)),
          tip,
          actions(back(library), gap(), save)
        );
      });
    }
    function unlock(file) {
      if (!active()) return;
      const pass = passwordField('Backup passphrase', false);
      const inspect = button(
        'Verify backup',
        'check',
        () =>
          run(
            'Checking the backup',
            async (opts) => {
              const password = pass.value;
              const checked = await TavernVault.inspect(file, { password, ...opts });
              opts.signal.throwIfAborted();
              restore(file, checked, password);
            },
            'verify'
          ),
        'primary'
      );
      inspect.disabled = true;
      pass.oninput = () => (inspect.disabled = !pass.value);
      pass.onkeydown = (e) => {
        if (e.key === 'Enter') inspect.click();
      };
      draw(
        el('div', 'st-split', el('div', '', el('b', '', file.name), note(size(file.size))), icon('stack')),
        note(
          'Enter the passphrase to verify the backup and review its contents. This step does not write any files.'
        ),
        label('Backup passphrase', pass),
        actions(back(), gap(), inspect)
      );
      pass.focus();
    }
    function restore(file, checked, password) {
      const whole = checked.mode === 'profile';
      const choose = button(
        'Restore to empty folder',
        'upgrade',
        () =>
          run(
            'Restoring files',
            async (opts) => {
              const target = await window.showDirectoryPicker({ id: 'quill-restore', mode: 'readwrite' });
              opts.signal.throwIfAborted();
              if (source?.root && (await source.root.resolve(target)) !== null)
                throw Error('Choose a folder outside your current profile.');
              opts.signal.throwIfAborted();
              const result = await TavernVault.restore(file, target, { password, ...opts });
              opts.signal.throwIfAborted();
              draw(
                success('Restore complete', target.name),
                summary(result.paths, result.bytes),
                missingNotes(result.missing),
                note(
                  'The restored folder uses SillyTavern’s profile layout. Check your restored files before switching profiles. Your original library is unchanged.'
                ),
                actions(
                  button('Open restored folder', 'library', () =>
                    run('Reading restored folder', (opts) => readFolder(target, opts))
                  ),
                  gap(),
                  button('Done', 'check', close, 'primary')
                )
              );
            },
            'restore'
          ),
        'primary'
      );
      draw(
        success('Backup verified', (whole ? 'Full profile' : 'Selected characters') + ' · ' + file.name),
        summary(checked.paths, checked.bytes),
        missingNotes(checked.missing),
        lists('Other notices', checked.warnings),
        breakdown(checked.paths),
        lists('Files to restore', checked.paths),
        whole
          ? warning(
              'A full profile can contain API keys and executable extensions. Only activate a profile you trust.'
            )
          : null,
        window.showDirectoryPicker
          ? note(
              'With SillyTavern closed, choose a new empty folder outside your profile. Quill will restore a separate copy. Leave this window open until it finishes.'
            )
          : warning('To write a restored folder, reopen Quill in desktop Chrome or Edge.'),
        actions(back(), gap(), window.showDirectoryPicker ? choose : null)
      );
    }
    home();
  }
  globalThis.TavernPanel = Object.freeze({ open, profiles });
})();
