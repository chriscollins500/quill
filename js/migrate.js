// The upgrade workspace stages verified copies, never writes a draft until requested.
(() => {
  'use strict';
  const MiB = 1024 ** 2,
    types = { json: 'application/json', png: 'image/png', charx: 'application/zip' };
  const sha = async (bytes) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
      b.toString(16).padStart(2, '0')
    ).join('');
  function filename(name, index, format) {
    // The numeric prefix protects against collisions and Windows device names.
    const stem =
      Array.from(name.replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim())
        .slice(0, 48)
        .join('')
        .replace(/[. ]+$/, '') || 'Card';
    return String(index + 1).padStart(2, '0') + ' - ' + stem + ' - V3.' + format;
  }
  function checkFiles(files) {
    if (!files.length || files.length > 32) throw Error('Choose between 1 and 32 cards.');
    if (files.reduce((sum, f) => sum + f.size, 0) > 128 * MiB)
      throw Error('Choose up to 128 MiB of cards at a time.');
  }
  async function prepare(file, index, remaining = 128 * MiB) {
    const yaml = /\.ya?ml$/i.test(file.name);
    const format = /\.(?:charx|byaf)$/i.test(file.name)
      ? 'charx'
      : /\.apng$|\.png$/i.test(file.name)
        ? 'png'
        : yaml || /\.json$/i.test(file.name)
          ? 'json'
          : null;
    if (!format) throw Error('Choose a PNG, JSON, YAML, BYAF or CHARX card.');
    if (yaml && file.size > LegacyYaml.maxBytes) throw Error('Choose a YAML card up to 512 KiB.');
    if (file.size > CardCodec.limits[format])
      throw Error('File exceeds the size limit for ' + format.toUpperCase() + '.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind =
      CardIO.extension(bytes) === 'png' ? 'png' : bytes[0] === 80 && bytes[1] === 75 ? 'charx' : 'json';
    if (kind !== format && !(format === 'charx' && kind === 'json'))
      throw Error('File contents do not match the extension. Check the original.');
    const doc = await CardIO.open(bytes, file.name);
    const report = Upgrade.inspect(doc.raw, doc.card);
    const title = doc.card.data.name;
    const { errors, warnings } = Cards.validate(doc.card);
    const issues = [...new Set([...report.warnings, ...warnings, ...Cards.exportNotes(doc.card, format)])];
    const entry = {
      source: file.name,
      sourceSha256: await sha(bytes),
      title: title.slice(0, 128),
      report,
      issues,
      format,
    };
    if (errors.length) return { ...entry, error: errors[0] };
    const result = await CardIO.export(doc, format);
    if (result.length > remaining) throw Error('Output exceeds the batch budget. Try a smaller selection.');
    return { ...entry, output: filename(title, index, format), sha256: await sha(result), result };
  }
  function archive(rows) {
    const files = new Map();
    const records = rows.map(({ result, ...details }) => {
      if (result) files.set(details.output, result);
      return details;
    });
    if (!files.size) throw Error('No verified copies to download.');
    files.set('Upgrade report.json', new TextEncoder().encode(JSON.stringify(records, null, 2)));
    return CardCodec.writeZip(files);
  }
  function reportView({ changes, warnings }) {
    const { el, note, stack } = UI;
    const nodes = [];
    if (changes.length) nodes.push(el('ul', 'upgrade-list', ...changes.map((v) => el('li', '', v))));
    else nodes.push(note('This card already uses V3. No structural changes needed.'));
    if (warnings.length)
      nodes.push(
        el(
          'div',
          'upgrade-warn',
          el('strong', '', 'Review before sharing'),
          el('ul', 'upgrade-list', ...warnings.map((v) => el('li', '', v)))
        )
      );
    return stack(...nodes);
  }
  function open(importFile, initialFiles, saveTavern) {
    const { show, el, button, stack, row, note, gap, download, attempt, modal } = UI;
    const chooser = el('input');
    chooser.type = 'file';
    chooser.multiple = true;
    chooser.hidden = true;
    chooser.accept = '.png,.apng,.json,.charx,.byaf,.yaml,.yml';
    chooser.setAttribute('aria-label', 'Cards to upgrade');
    const area = el(
      'div',
      'upgrade-drop',
      chooser,
      button('Choose cards', 'import', () => chooser.click(), 'primary'),
      note('or drop PNG, JSON, YAML, BYAF or CHARX files here')
    );
    const status = el('div', 'note', 'Up to 32 cards · 128 MiB total · Everything stays on this device.');
    status.setAttribute('role', 'status');
    const list = el('div', 'upgrade-results'),
      actions = row();
    const content = stack(
      note(
        'Prepare current V3 copies for SillyTavern. PNG includes V2. BYAF becomes CHARX with all scenarios and history. Your originals and open draft stay untouched.'
      ),
      area,
      status,
      actions,
      list
    );
    let ticket = 0;
    const run = attempt(async (files) => {
      checkFiles(files);
      const id = ++ticket;
      const active = () => id === ticket && content.isConnected && modal.open;
      content.querySelector('.error')?.remove();
      list.replaceChildren();
      actions.replaceChildren();
      let remaining = 127 * MiB,
        done = 0;
      const rows = [];
      for (const [i, file] of files.entries()) {
        if (!active()) return;
        status.textContent = 'Checking ' + (i + 1) + ' of ' + files.length + ' · ' + file.name;
        let item;
        try {
          item = await prepare(file, i, remaining);
        } catch (error) {
          item = { source: file.name, error: error.message };
        }
        if (!active()) return;
        rows.push(item);
        const wrap = el('div', 'upgrade-row');
        wrap.append(el('b', '', item.source));
        if (item.report) {
          wrap.append(el('small', 'eyebrow', item.report.label + ' → V3.0'));
          const details = el(
            'details',
            'group',
            el(
              'summary',
              '',
              'Review changes' + (item.issues.length ? ' · ' + item.issues.length + ' to review' : '')
            ),
            reportView({ changes: item.report.changes, warnings: item.issues })
          );
          details.open = files.length === 1;
          wrap.append(details);
        }
        const buttons = row();
        // Reopen the verified source for the same V3 upgrade, including local
        // fields that a shareable download deliberately omits.
        const edit = async () => {
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (!active()) return false;
          if ((await sha(bytes)) !== item.sourceSha256) throw Error('Source changed. Select it again.');
          if (!active()) return false;
          await importFile(new File([bytes], file.name));
          return true;
        };
        if (item.result) {
          remaining -= item.result.length;
          done++;
          buttons.append(
            button(
              'Download ' + item.format.toUpperCase(),
              'export',
              () => download(item.result, item.output, types[item.format]),
              'primary small'
            ),
            button(
              'Save to SillyTavern',
              'vault',
              async () => {
                if (await edit()) await saveTavern();
              },
              'small'
            )
          );
        } else wrap.append(el('p', 'upgrade-warn', item.error));
        if (item.report) buttons.append(button('Edit as new draft', 'profile', edit, 'small'));
        wrap.append(buttons);
        list.append(wrap);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (!active()) return;
      status.textContent = done + ' of ' + files.length + ' verified · ' + (files.length - done) + ' skipped';
      if (files.length > 1 && done)
        actions.append(
          button(
            'Download verified copies (.zip)',
            'stack',
            () => download(archive(rows), 'Quill - upgraded cards.zip', 'application/zip'),
            'primary'
          ),
          note('Includes a report of changes, skipped files and SHA-256 hashes. Keep the report private.')
        );
    });
    chooser.onchange = () => {
      const files = [...chooser.files];
      chooser.value = '';
      if (files.length) run(files);
    };
    content.ondragover = (e) => {
      e.preventDefault();
      area.classList.add('active');
    };
    content.ondragleave = () => area.classList.remove('active');
    content.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      area.classList.remove('active');
      run([...e.dataTransfer.files]);
    };
    show('Upgrade cards', content, 'upgrade-dialog');
    if (initialFiles) run(initialFiles);
  }
  globalThis.Migration = Object.freeze({ open, prepare, archive, checkFiles, reportView });
})();
