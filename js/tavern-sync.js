// Only the active linked draft can follow a folder. No writes to the profile,
// no persisted permissions. A new session invalidates all outstanding reads.
(() => {
  'use strict';
  function origin(doc) {
    return {
      card: structuredClone(doc.card),
      portrait: doc.portrait,
      files: new Map(doc.files),
      tavern: doc.tavern,
    };
  }
  // A deleted chat can look like a normal successful read. Keep the last
  // editable copy before reflecting a shorter history or a smaller gallery.
  function shrank(base, remote) {
    if (base.files.size > remote.files.size) return true;
    if (!Byaf.is(base)) return false;
    if (!Byaf.is(remote)) return true;
    const before = Byaf.summary(base),
      after = Byaf.summary(remote);
    if (before.portraits.length > after.portraits.length) return true;
    if (!Byaf.nativeChats(base)) return false;
    if (!Byaf.nativeChats(remote)) return true;
    const scenes = new Map(after.scenarios.map((s) => [s.title, s]));
    return before.scenarios.some((s) => {
      const now = scenes.get(s.title);
      return !now || now.messages < s.messages || now.swipes < s.swipes;
    });
  }
  function create({ current, ready, accept, persist }) {
    const { $, el, icon, button, row, stack, note, gap, modal, show, close, toast } = UI;
    const bar = $('#tavern-sync');
    const roots = new Map();
    let stop, pending, refresh;
    function paint(text, controls = [], problem = false) {
      bar.hidden = false;
      bar.removeAttribute('title');
      bar.classList.toggle('attention', problem);
      bar.replaceChildren(icon(problem ? 'warning' : 'check'), el('span', '', text), gap(), ...controls);
    }
    function start(doc, root = roots.get(doc.id)) {
      stop?.();
      stop = pending = refresh = null;
      bar.hidden = true;
      bar.replaceChildren();
      if (!doc.tavern) return;
      let closed = false,
        watcher;
      stop = () => {
        closed = true;
        watcher?.stop();
      };
      const active = () => !closed && doc === current();
      const reconnect = button(
        'Reconnect',
        'library',
        async () => {
          let handle;
          try {
            handle = await window.showDirectoryPicker({ id: 'quill-library', mode: 'read' });
          } catch (e) {
            if (e.name === 'AbortError') return;
            throw e;
          }
          if (!active()) return;
          const profiles = await TavernPanel.profiles(handle);
          if (!active()) return;
          const link = async (picked) => {
            if (!active()) return;
            const src = await TavernWatch.incoming(picked, doc.tavern);
            const remote = await TavernWatch.read(src, doc.tavern);
            if (!active()) return;
            function attach() {
              if (!active()) return;
              close();
              start(doc, picked);
            }
            if (
              remote.tavern.signature !== doc.tavern.signature &&
              doc.tavern.profile &&
              doc.tavern.profile !== picked.name
            ) {
              show(
                'Confirm profile',
                stack(
                  note(
                    'This profile has a different folder name and different character data. Reconnect ' +
                      doc.tavern.path +
                      ' in ' +
                      picked.name +
                      '?'
                  ),
                  row(
                    button('Cancel', null, close),
                    gap(),
                    button('Compare changes', 'compare', attach, 'primary')
                  )
                )
              );
            } else attach();
          };
          if (profiles)
            show(
              'Choose one profile',
              stack(...profiles.map((p) => button(p.name, 'library', () => link(p))))
            );
          else await link(handle);
        },
        'small'
      );
      if (!root) {
        if (window.showDirectoryPicker)
          paint('Reconnect your profile to follow SillyTavern changes.', [reconnect]);
        else paint('Folder snapshots are offline. Reopen in desktop Chrome or Edge for live updates.');
        return;
      }
      roots.set(doc.id, root);
      TavernWriter.connect(doc.tavern, root);
      doc.tavern.profile = root.name;
      const pause = button(
        'Pause',
        null,
        () => {
          roots.delete(doc.id);
          start(doc, null);
        },
        'small plain'
      );
      const live = (message) =>
        paint(
          message ||
            (doc.tavern.cardOnly
              ? 'Following SillyTavern · Card only'
              : 'Following SillyTavern · Card, solo chats and art'),
          [pause]
        );
      function still(revision, prior) {
        return active() && ready() && doc.rev === revision && doc.tavern === prior;
      }
      async function install(remote, merged) {
        const prior = doc.tavern;
        remote.tavern.profile = root.name;
        pending = null;
        TavernWriter.rebind(prior, remote.tavern);
        accept(remote, merged);
        live(
          merged.dirty
            ? 'Updated from SillyTavern · Your edits are still in Quill'
            : 'Updated from SillyTavern'
        );
        await persist();
      }
      function review() {
        if (!pending) return;
        const opened = pending;
        const { remote, conflicts, revision, prior } = opened;
        const local = origin(doc);
        const form = el('div', 'stacked st-panel');
        const choices = Object.create(null);
        const valid = () => pending === opened && form.isConnected && modal.open && still(revision, prior);
        async function checkSource() {
          const latest = await TavernWatch.read(await TavernWatch.incoming(root, prior), prior);
          if (valid() && latest.tavern.signature !== remote.tavern.signature) {
            pending = null;
            paint('Rechecking your changes against SillyTavern.');
            watcher.refresh();
            throw Error('SillyTavern changed again. Close this review to see the newest changes.');
          }
        }
        const respond = async (both) => {
          if (!valid()) throw Error('Your draft changed. Close this review and compare again.');
          if (!both && conflicts.some((item) => !choices[item.key]))
            throw Error('Choose one version of each change.');
          form.inert = true;
          try {
            const merged = both
              ? { doc: remote, dirty: false }
              : await TavernMerge.reconcile(doc.origin, local, remote, choices);
            if (merged.conflicts?.length) throw Error('Review all choices first.');
            await checkSource();
            if (!valid()) return;
            // A durable independent revision must exist before any explicit
            // replacement of local work. Quota errors leave this review open.
            await Drafts.save({ ...local, checkpoint: 'Before SillyTavern sync' });
            if (!valid()) return;
            // The host can append a reply while IndexedDB is checkpointing.
            // Only install the revision that was actually reviewed.
            await checkSource();
            if (!valid()) return;
            close();
            await install(remote, merged);
            if (active()) {
              toast('Your previous draft is in My cards as a checkpoint.');
              watcher.refresh();
            }
          } finally {
            form.inert = false;
          }
        };
        form.append(
          note(
            conflicts.length
              ? 'Choose what to keep in Quill. Keep both copies opens the latest SillyTavern version. Either way, your previous draft stays in My cards as a checkpoint. Nothing is written to SillyTavern.'
              : 'This older draft has no comparison history. Open the updated character and keep your local draft as a checkpoint in My cards.'
          )
        );
        conflicts.forEach(({ key, label, local, remote, canKeep, full }, i) => {
          const title = label.replace(/^data \/ /, '').replace(/^./, (ch) => ch.toUpperCase());
          const box = el('fieldset', 'st-decision', el('legend', '', title));
          function option(title, value, preview) {
            const radio = el('input');
            radio.type = 'radio';
            radio.name = 'conflict-' + i;
            radio.value = value;
            radio.setAttribute('aria-label', title);
            radio.onchange = () => {
              choices[key] = value;
            };
            box.append(el('label', '', radio, el('span', '', el('b', '', title), el('small', '', preview))));
          }
          if (canKeep) option('Keep mine', 'local', local);
          else
            box.append(
              note(
                'These edits cannot be combined safely. Keep both copies to work on the original separately.'
              )
            );
          option('Use SillyTavern', 'remote', remote);
          if (full) {
            const body = el('div');
            const details = el('details', 'st-full-text', el('summary', '', 'Compare full text'), body);
            details.ontoggle = () => {
              body.replaceChildren();
              if (!details.open) return;
              for (const [source, text] of [['My draft', full.local], ['SillyTavern', full.remote]]) {
                const block = el('pre', '', text);
                block.tabIndex = 0;
                block.setAttribute('aria-label', source);
                body.append(el('b', '', source), block);
              }
            };
            box.append(details);
          }
          form.append(box);
        });
        form.append(
          el(
            'div',
            'st-actions',
            button('Keep both copies', 'copy', () => respond(true)),
            gap(),
            conflicts.length ? button('Apply choices', 'check', () => respond(false), 'primary') : null
          )
        );
        show('Review changes', form, 'st-library');
      }
      function error(e) {
        pending = null;
        const permission = ['NotAllowedError', 'SecurityError'].includes(e.name);
        paint(
          permission
            ? 'Access expired. Your draft is safe.'
            : e.name === 'QuotaExceededError'
              ? 'Free space in this browser to keep a recovery copy. Your draft is unchanged.'
              : e.message?.includes('missing or renamed')
                ? e.message
                : 'Waiting for a readable SillyTavern update. Your draft is safe.',
          [reconnect, pause],
          true
        );
        bar.title = e.message || '';
      }
      live();
      watcher = TavernWatch.observe(root, {
        link: doc.tavern,
        active,
        ready: () => ready() && !modal.open,
        error,
        async receive(source, ok) {
          const revision = doc.rev,
            prior = doc.tavern;
          const valid = () => ok() && still(revision, prior);
          const remote = await TavernWatch.read(source, prior);
          if (!valid()) return;
          if (remote.tavern.signature === prior.signature) {
            if (!doc.origin) {
              const replay = await TavernSave.open(source, prior.path, prior.cardOnly, prior);
              if (!valid()) return;
              doc.origin = { ...origin(replay), tavern: prior };
            }
            if (pending || bar.classList.contains('attention') || !bar.querySelector('button')) live();
            pending = null;
            return remote.tavern;
          }
          const merged = doc.origin ? await TavernMerge.reconcile(doc.origin, origin(doc), remote) : null;
          if (!valid()) return;
          // Native saves can publish a PNG and chat separately. A second
          // independently enumerated read must agree before changing a draft.
          await new Promise((resolve) => setTimeout(resolve, 220));
          if (!valid()) return;
          const verified = await TavernWatch.read(await TavernWatch.incoming(root, prior), prior);
          if (!valid() || verified.tavern.signature !== remote.tavern.signature) return;
          if (!merged || merged.conflicts.length) {
            pending = { remote, revision, prior, review, conflicts: merged?.conflicts || [] };
            paint(
              'SillyTavern changed · Your edits are protected',
              [button('Review changes', 'compare', review, 'primary small'), pause],
              true
            );
          } else {
            const reduced = shrank(doc.origin, remote);
            if (reduced) {
              await Drafts.save({ ...origin(doc), checkpoint: 'Before SillyTavern removal' });
              if (!valid()) return;
            }
            await install(remote, merged);
            if (reduced && active()) toast('A smaller version arrived. Find the previous copy in My cards.');
          }
          return remote.tavern;
        },
      });
      refresh = () => watcher.refresh();
    }
    function edited() {
      if (!pending) return;
      pending = null;
      paint('Rechecking your changes against SillyTavern…');
      refresh?.();
    }
    return {
      start,
      edited,
      reviewPending() {
        if (!pending) return false;
        pending.review();
        return true;
      },
    };
  }
  globalThis.TavernSync = Object.freeze({ origin, create });
})();
