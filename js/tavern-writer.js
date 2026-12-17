// Keep capabilities in this page only. IndexedDB holds neither handles nor passwords.
(() => {
  'use strict';
  let connected, profile, storage;
  const connect = (link, root) => {
    connected = link;
    profile = root;
    storage = null;
  };
  const ensure = (ok, message) => {
    if (!ok) throw Error(message);
  };
  async function lookup(root, path, create) {
    const parts = TavernVault.safe(path).split('/');
    const name = parts.pop();
    for (const part of parts) root = await root.getDirectoryHandle(part, { create });
    return [root, name];
  }
  async function currentBytes(file, limit = TavernVault.limits.read) {
    const blob = await file.getFile();
    ensure(blob.size <= limit, 'File too large to verify.');
    return new Uint8Array(await blob.arrayBuffer());
  }
  async function fresh(folder, name) {
    try {
      await folder.getFileHandle(name);
      throw Error('A file already uses this name: ' + name);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
    const handle = await folder.getFileHandle(name, { create: true });
    ensure((await handle.getFile()).size === 0, 'A new file was changed externally.');
    return handle;
  }
  function adapter(root, folder, name) {
    const created = new Map();
    let saved;
    async function checkNew(handle) {
      ensure((await handle.getFile()).size === 0, 'A new file was changed externally.');
    }
    return {
      async sink() {
        ensure((await root.resolve(folder)) === null, 'Choose a backup folder outside the profile.');
        saved = await fresh(folder, name);
        const sink = await saved.createWritable({ mode: 'exclusive' });
        try {
          await checkNew(saved);
          return sink;
        } catch (e) {
          await sink.abort();
          throw e;
        }
      },
      async backup() {
        const handle = await folder.getFileHandle(name);
        ensure(await saved.isSameEntry(handle), 'The saved backup moved.');
        return handle.getFile();
      },
      async verifyVacant(paths) {
        for (const path of paths) {
          try {
            const [dir, name] = await lookup(root, path, false);
            if (path.startsWith('thumbnails/')) await dir.getFileHandle(name);
            else await dir.getDirectoryHandle(name);
            throw Error('This name is now in use. Review the new character again.');
          } catch (e) {
            if (e.name !== 'NotFoundError') throw e;
          }
        }
      },
      async invalidate(path, previous) {
        // The host regenerates only missing thumbnails. Keep external edits.
        ensure(/^thumbnails\/avatar\/[^/]+\.png$/i.test(path), 'Unexpected cache location.');
        const [dir, file] = await lookup(root, path, false);
        const h = await dir.getFileHandle(file);
        ensure(
          Byaf.equal(previous, await currentBytes(h)) && (await h.isSameEntry(await dir.getFileHandle(file))),
          'Thumbnail changed.'
        );
        await dir.removeEntry(file);
      },
      async read(path, limit) {
        try {
          const [dir, file] = await lookup(root, path, false);
          return await currentBytes(await dir.getFileHandle(file), limit);
        } catch (e) {
          if (e.name === 'NotFoundError') return null;
          throw e;
        }
      },
      async write(path, bytes, previous) {
        const [dir, file] = await lookup(root, path, !previous);
        const handle = previous ? await dir.getFileHandle(file) : await fresh(dir, file);
        if (!previous) created.set(path, handle);
        let sink;
        try {
          sink = await handle.createWritable({ mode: 'exclusive' });
          if (previous)
            ensure(
              Byaf.equal(previous, await currentBytes(handle)),
              'SillyTavern changed this file. Reopen the character and compare your edits.'
            );
          else await checkNew(handle);
          await sink.write(bytes);
          if (previous)
            ensure(
              Byaf.equal(previous, await currentBytes(handle)),
              'The original changed during the write.'
            );
          else await checkNew(handle);
          await sink.close();
        } catch (e) {
          try {
            await sink?.abort();
          } catch {}
          // Only discard an empty placeholder created by this exact operation.
          if (!previous) {
            try {
              const next = await dir.getFileHandle(file);
              if ((await handle.isSameEntry(next)) && (await next.getFile()).size === 0)
                await dir.removeEntry(file);
            } catch {}
          }
          throw e;
        }
      },
      async remove(path, expected) {
        const [dir, file] = await lookup(root, path, false);
        const h = await dir.getFileHandle(file);
        ensure(
          created.has(path) &&
            (await created.get(path).isSameEntry(h)) &&
            Byaf.equal(expected, await currentBytes(h)),
          'Cannot remove a file that changed.'
        );
        await dir.removeEntry(file);
      },
    };
  }

  async function show({ edited, current, refresh, raster, neutral, separate }) {
    const { el, icon, modal, stack, row, grid, note, gap, label, input, button, close } = UI;
    const link = edited.tavern;
    const creating = !link;
    const location = note(link?.path || 'Add as a new character');
    const panel = el('div', 'st-panel');
    UI.show('Save to SillyTavern', panel, 'st-library');
    const active = () => panel.isConnected && modal.open;
    const heading = el(
      'div',
      'st-split',
      el('div', '', el('b', '', edited.card.data.name), location),
      icon('vault')
    );
    const warn = (text) => el('div', 'st-caution', icon('warning'), el('span', '', text));
    const render = (...children) => {
      if (!active()) return;
      panel.replaceChildren(stack(...children));
      modal.scrollTop = 0;
    };
    const actions = (...items) => el('div', 'st-actions', ...items);
    const cancel = () => button('Cancel', null, close, 'plain');
    const currentCheck = () => ensure(current() && active(), 'The draft changed. Review it again.');
    let root = link && connected === link ? profile : null;
    let dest = root ? storage : null;
    let filename;
    const choose = () =>
      button(
        creating ? 'Choose profile folder' : 'Choose original profile',
        'library',
        async () => {
          try {
            root = await window.showDirectoryPicker({ id: 'quill-library', mode: 'readwrite' });
            dest = null;
            const profiles = await TavernPanel.profiles(root);
            if (profiles)
              return render(
                heading,
                el('h3', '', 'Choose one profile'),
                ...profiles.map((p) =>
                  button(p.name, 'library', () => {
                    root = p;
                    return review();
                  })
                ),
                actions(cancel())
              );
            if (active()) await review();
          } catch (e) {
            if (e.name !== 'AbortError') failure(e);
          }
        },
        'primary'
      );
    function failure(error) {
      render(heading, warn(error.message), actions(cancel(), gap(), choose()));
    }
    function list(title, paths) {
      if (!paths.length) return null;
      const block = el('details', 'group', el('summary', '', title + ' · ' + paths.length));
      let count = 0;
      const more = button('Show more', null, fill, 'plain small');
      function fill() {
        const to = Math.min(count + 100, paths.length);
        for (; count < to; count++) block.insertBefore(note(paths[count]), more);
        if (count === paths.length) more.remove();
      }
      block.append(more);
      block.ontoggle = () => {
        if (block.open && !count) fill();
      };
      return block;
    }
    async function review() {
      try {
        render(
          heading,
          note(
            creating
              ? 'Checking the name, artwork and conversations…'
              : 'Checking the original and finding changes…'
          )
        );
        const source = await TavernVault.directory(root);
        const live = TavernLive.installed(source);
        currentCheck();
        const cover = edited.portrait && CardIO.extension(edited.portrait) !== 'png';
        let plan;
        if (creating) {
          let userName = 'User';
          if (
            Byaf.is(edited) &&
            source.paths.includes('settings.json') &&
            source.size('settings.json') <= 8 * 1024 ** 2
          ) {
            try {
              const { username } = JSON.parse(new TextDecoder().decode(await source.read('settings.json')));
              if (typeof username === 'string' && username.trim()) userName = username;
            } catch {
              /* A profile can have no saved persona yet. */
            }
          }
          plan = await TavernSave.create(source, edited, { raster, neutral, userName });
        } else {
          const outgoing = cover ? { ...edited, portrait: await raster(edited.portrait) } : edited;
          plan = await TavernSave.plan(source, outgoing, { live: true });
        }
        currentCheck();
        location.textContent = plan.path;
        if (!plan.paths.length)
          return render(
            heading,
            note('No changes to save. Your original files are unchanged.'),
            actions(gap(), button('Done', 'check', close, 'primary'))
          );
        const backup = plan.selection;
        const pass = input('Backup passphrase', '', '10 or more characters', 'password');
        const twice = input('Confirm passphrase', '', 'Repeat passphrase', 'password');
        for (const field of [pass, twice]) {
          field.autocomplete = 'new-password';
          field.maxLength = 1024;
          field.spellcheck = false;
        }
        const alert = el('div', 'st-alert');
        alert.setAttribute('role', 'alert');
        const folderLabel = el('span', 'st-count');
        const submit = button('Back up and save', 'vault', save, 'primary');
        const hint = note('');
        const validate = () => {
          const valid = pass.value.length >= 10 && pass.value.trim() && pass.value === twice.value;
          submit.disabled = !dest || !valid;
          folderLabel.textContent = dest?.name || 'Choose a folder outside your profile';
          hint.textContent =
            twice.value && pass.value !== twice.value
              ? 'Passphrases do not match.'
              : 'Keep the passphrase separately. Quill cannot recover it.';
        };
        const folder = button(
          'Backup folder',
          'stack',
          async () => {
            try {
              const picked = await window.showDirectoryPicker({
                id: 'quill-save-backups',
                mode: 'readwrite',
              });
              ensure(
                (await root.resolve(picked)) === null,
                'Choose a backup folder outside your SillyTavern profile.'
              );
              dest = picked;
              alert.replaceChildren();
              validate();
            } catch (e) {
              if (e.name !== 'AbortError') alert.textContent = e.message;
            }
          },
          'small'
        );
        pass.oninput = twice.oninput = validate;
        validate();
        const additions = new Set(plan.added);
        const files = plan.paths.map((p) => (additions.has(p) ? 'Add · ' : 'Update · ') + p);
        const count = backup.counts.characters;
        render(
          heading,
          note(
            creating
              ? 'SillyTavern can stay open. Quill will verify an encrypted copy before adding these files.'
              : 'SillyTavern can stay open. Finish any replies and pause edits to this character until the update arrives. Quill verifies an encrypted backup first.'
          ),
          ...(plan.warnings ?? []).map(warn),
          live
            ? note(
                'Quill Live will notify open tabs in this account after saving. Finish edits in SillyTavern first.'
              )
            : null,
          creating && backup.counts.chats
            ? note(
                'Adds ' +
                  backup.counts.chats +
                  (backup.counts.chats === 1 ? ' chat' : ' chats') +
                  ' with all saved messages and swipes. Check that this is the right account for private conversations.'
              )
            : null,
          plan.cache
            ? note('Quill will clear the cached thumbnail for this portrait so SillyTavern can rebuild it.')
            : null,
          separate
            ? note(
                'Your source draft stays in My cards. The saved character opens as a separate linked draft.'
              )
            : null,
          el(
            'div',
            '',
            el('b', '', 'Changes in ' + root.name),
            ...files.slice(0, 4).map(note),
            list('More changes', files.slice(4))
          ),
          cover && !creating ? note('The main portrait will be converted to a single-frame PNG.') : null,
          note(
            (creating ? 'New character backup · ' : 'Original backup · ') +
              backup.paths.length +
              (backup.paths.length === 1 ? ' file · ' : ' files · ') +
              (backup.bytes / 1048576).toFixed(1) +
              ' MiB' +
              (backup.paths.length === 1
                ? ''
                : count > 1
                  ? ' · Includes ' + count + ' characters linked by group chats.'
                  : '. See the file list below.')
          ),
          list('Backup contents', backup.paths),
          list(creating ? 'References outside this backup' : 'Missing references', backup.missing),
          list('Backup notices', backup.warnings),
          row(folder, folderLabel),
          grid(label('Backup passphrase', pass), label('Confirm passphrase', twice)),
          hint,
          alert,
          actions(cancel(), gap(), submit)
        );
        async function save() {
          currentCheck();
          if (submit.disabled) return;
          submit.disabled = true;
          const password = pass.value;
          pass.value = twice.value = '';
          const msg = el('b', '', 'Confirming folder access…');
          msg.setAttribute('role', 'status');
          const meter = el('progress');
          const guard = (e) => {
            e.preventDefault();
            e.stopImmediatePropagation();
          };
          const unload = (e) => {
            e.preventDefault();
            e.returnValue = '';
          };
          modal.addEventListener('cancel', guard, true);
          modal.addEventListener('click', guard, true);
          window.addEventListener('beforeunload', unload);
          render(
            heading,
            el('div', 'st-working', msg, meter),
            note('Keep this window open until the save finishes.')
          );
          let committed = false;
          try {
            if (root.requestPermission)
              ensure(
                (await root.requestPermission({ mode: 'readwrite' })) === 'granted',
                'Write access was declined. Your profile is unchanged.'
              );
            currentCheck();
            filename =
              (creating ? 'Quill - New character - ' : 'Quill - Before save - ') +
              new Date().toISOString().replaceAll(':', '-') +
              ' - ' +
              crypto.randomUUID().slice(0, 8) +
              '.qst';
            const io = adapter(root, dest, filename);
            const commit = () =>
              TavernSave.commit(plan, {
                ...io,
                notify: live ? (change) => TavernLive.publish(io, change) : undefined,
                password,
                progress({ phase, done, total }) {
                  currentCheck();
                  msg.textContent = phase;
                  if (total > 1) {
                    meter.max = total;
                    meter.value = done;
                  } else meter.removeAttribute('value');
                },
              });
            const result = navigator.locks?.request
              ? await navigator.locks.request('quill-tavern-publish', { ifAvailable: true }, (lock) => {
                  ensure(lock, 'Another Quill tab is saving. Wait for it to finish, then try again.');
                  return commit();
                })
              : await commit();
            committed = true;
            msg.textContent = 'Reopening your saved character…';
            const fresh = await TavernSave.open(
              await TavernVault.directory(root),
              plan.path,
              link?.cardOnly ?? false
            );
            await refresh(fresh, root);
            connected = fresh.tavern;
            profile = root;
            storage = dest;
            render(
              el('div', 'st-success', icon('check'), el('b', '', 'Saved to SillyTavern')),
              note(
                'Verified ' +
                  files.length +
                  ' changed file' +
                  (files.length === 1 ? '' : 's') +
                  ' in ' +
                  root.name +
                  '.'
              ),
              result.liveUpdate === 'queued'
                ? note(
                    'Update sent to Quill Live. Open tabs with the extension enabled will pick it up automatically.'
                  )
                : result.liveUpdate === 'failed'
                  ? warn(
                      'Quill Live could not be notified. Your files are saved. Refresh the SillyTavern tab before editing.'
                    )
                  : note('Refresh the SillyTavern tab to load the saved character.'),
              !live ? TavernLive.setup() : null,
              note(plan.path),
              result.staleThumbnail
                ? warn('Your portrait was saved, but SillyTavern may still show its old thumbnail.')
                : null,
              stack(
                el('b', '', creating ? 'New character backup' : 'Original backup'),
                note(dest.name + ' / ' + filename)
              ),
              actions(gap(), button('Done', 'check', close, 'primary'))
            );
          } catch (e) {
            render(
              heading,
              warn(
                (committed
                  ? 'Saved to SillyTavern, but the local draft could not refresh. Reopen it from your profile. '
                  : '') + e.message
              ),
              filename
                ? note(
                    'Backup location · ' +
                      dest.name +
                      ' / ' +
                      filename +
                      '. Verify this file before relying on it.'
                  )
                : null,
              actions(gap(), button('Close', null, close))
            );
          } finally {
            modal.removeEventListener('cancel', guard, true);
            modal.removeEventListener('click', guard, true);
            window.removeEventListener('beforeunload', unload);
          }
        }
      } catch (e) {
        failure(e);
      }
    }
    if (!window.showDirectoryPicker)
      return render(
        heading,
        note('Open Quill in desktop Chrome or Edge to save directly to a profile.'),
        actions(cancel())
      );
    if (root) return review();
    render(
      heading,
      note(
        creating
          ? 'Choose SillyTavern/data/default-user or your account inside data. Quill will find an unused filename and show you what it will add. SillyTavern can stay open.'
          : 'Reconnect the folder you originally opened, usually SillyTavern/data/default-user. Quill will check the original files before offering to save.'
      ),
      actions(
        cancel(),
        gap(),
        creating && profile
          ? button('Use ' + profile.name, 'library', () => {
              root = profile;
              dest = storage;
              return review();
            })
          : null,
        choose()
      )
    );
  }
  function rebind(prior, next) {
    if (prior === connected) connected = next;
  }
  globalThis.TavernWriter = Object.freeze({ connect, show, rebind });
})();
