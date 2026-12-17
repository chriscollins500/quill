// Produce the network-isolated, ephemeral browser edition without changing
// the portable editor. Do not write the generated page to the source tree.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { entrypoints } from './entrypoints.mjs';

const bytes = (path) => readFile(new URL('../' + path, import.meta.url));
const text = async (path) => (await bytes(path)).toString('utf8').replace(/\r\n?/g, '\n');

// Preserve the editor's optimistic revisions and immutable checkpoint snapshots.
// The normal draft store, file adapters and profile bridge never enter this build.
function sessionDrafts() {
  const rows = new Map();
  let last = 0;
  return Object.freeze({
    async save({
      id = crypto.randomUUID(),
      rev = 0,
      card,
      files = new Map(),
      portrait = null,
      checkpoint,
      guide,
      intro,
      migration,
    }) {
      const old = rows.get(id);
      const conflict = !!old?.checkpoint || (old?.rev ?? 0) !== rev;
      if (conflict) {
        id = crypto.randomUUID();
        rev = 0;
      }
      const row = structuredClone({
        id,
        rev: rev + 1,
        card,
        files,
        portrait,
        checkpoint,
        guide,
        intro,
        migration,
        modified: Math.max(last + 1, Date.now()),
      });
      last = row.modified;
      rows.set(id, row);
      return { id, rev: row.rev, conflict };
    },
    async list() {
      return Array.from(rows.values(), ({ id, rev, card, checkpoint, modified }) => ({
        id,
        rev,
        checkpoint,
        modified,
        name: card.data.name,
        fav: card.data.extensions?.fav === true,
      })).sort((a, b) => b.modified - a.modified);
    },
    async read(id) {
      return structuredClone(rows.get(id));
    },
    async remove(id, rev) {
      if (rows.get(id)?.rev !== rev) throw Error('Draft changed. Reopen My cards.');
      rows.delete(id);
    },
  });
}

// Fail closed when a control or storage entry point moves in the main editor.
function forStudio(file, source) {
  const cut = (from, to, replacement = '') => {
    const a = source.indexOf(from);
    const b = source.indexOf(to, a + from.length);
    assert(a >= 0 && b > a, 'Update the studio build for ' + file + ' at ' + from);
    source = source.slice(0, a) + replacement + source.slice(b);
  };
  if (file === 'js/storage.js') return 'globalThis.Drafts = (' + sessionDrafts.toString() + ')();';
  if (file === 'js/app.js') {
    cut('  let composing = false;', '  const fresh =');
    // Memory writes must never clear the departure warning. A download click
    // provides no confirmation that the user retained the complete card.
    cut('  function remember()', '  function status(', '  const editedDrafts = new Set();\n');
    cut("          button('Save to SillyTavern'", "                mini('close', 'Dismiss upgrade report'");
    cut('              ])\n        )\n      );', '    if (guided)', '        )\n      );\n');
    cut('    const direct = choice(', '    const include = UI.input(');
    cut(
      "          ...(messages\n            ? [note('The checkbox",
      '          ...(messages\n            ? ['
    );
    cut('  function tavern() {', '  async function importDraft(');
    cut('    if (loaded.tavern)', '    const report = Upgrade.inspect');
    cut('  async function saveTavern()', '  function sampleDraft()');
    cut("          doc.tavern\n            ? 'Export to save", "'This report describes", '          ');
    cut("      choice(\n        'Save to SillyTavern'", "      choice('Prompt inspector'");
    cut('    if (location.protocol', '    async function asset(');
    cut("      const r = await fetch('assets/", '    [neutral, lyra]', '    }\n');
    cut(
      '    let saved;\n    try {',
      '  start().catch(fail);',
      '    bind();\n    await sampleDraft();\n  }\n'
    );
    source = source
      .replace("  const key = 'quill.current';\n", '')
      .replace(/^\s*(?:remember\(\);|sync\.[^\n]+|direct,|tavern,)\n/gm, '')
      .replace('    fn();\n    queue();', '    fn();\n    editedDrafts.add(doc.id);\n    queue();')
      .replace(
        '    Object.assign(doc, from.pop());',
        '    Object.assign(doc, from.pop());\n    editedDrafts.add(doc.id);'
      )
      .replace(
        'await Drafts.remove(c.id, c.rev);',
        'await Drafts.remove(c.id, c.rev);\n          editedDrafts.delete(c.id);'
      )
      .replace('      if (dirty) {\n        flush();', '      if (editedDrafts.size) {')
      .replace('(!doc.migration && !doc.tavern)', '!doc.migration')
      .replace("icon(doc.tavern ? 'vault' : 'upgrade')", "icon('upgrade')")
      .replace("doc.tavern ? el('span', 'st-bound', doc.tavern.path.slice(11)) : ", '')
      .replace('Migration.open(loadFile, files, saveTavern)', 'Migration.open(loadFile, files)')
      .replaceAll("status('Saved locally')", "status('This tab only', 'stack')")
      .replace("status('Saving…'", "status('Updating…'")
      .replace('Local save failed.', 'Could not keep this draft in memory.')
      .replace(
        'Saved in this browser on this device. Export cards before clearing site data or moving Quill.',
        'Temporary drafts. Export each card before reloading or closing this tab.'
      )
      .replace('from this browser?', 'from this tab?')
      .replace('Scenarios and images saved', 'Scenarios and images updated in this tab')
      .replace(
        'Drafts stay in this browser. The optional local API and MCP server use separate files.',
        'Export each card before reloading or closing this tab. Drafts are temporary.'
      )
      .replace('your browser dictionary', 'a temporary dictionary')
      .replace('Favorites stay local.', 'Favorites last only in this tab.');
    assert.equal(source.match(/editedDrafts\.add\(doc\.id\)/g)?.length, 2);
    assert.match(source, /if \(editedDrafts\.size\) \{\s+e\.preventDefault\(\)/);
  }
  if (file === 'js/ui.js') {
    source = source.replace(
      '    const node = document.createElement(tag);',
      "    const node = document.createElement(tag);\n    if (tag === 'textarea' || tag === 'input') node.spellcheck = false;"
    );
    assert.match(source, /node\.spellcheck = false/);
  }
  if (file === 'js/commands.js') {
    cut("      [\n        'Save to SillyTavern'", "      ['Export options'");
  }
  if (file === 'js/guide.js') {
    cut(
      "      const direct = button('Save to SillyTavern'",
      '      form.append(\n        review,',
      '      if (issue) save.disabled = true;\n'
    );
    source = source.replace('row(direct, save)', 'row(save)');
  }
  if (file === 'js/migrate.js') {
    cut("            button(\n              'Save to SillyTavern'", '          );\n        } else wrap');
    source = source.replace('initialFiles, saveTavern', 'initialFiles');
  }
  if (file === 'js/tools.js') {
    source = source
      .replace('Checkpoint saved in My cards.', 'Checkpoint kept in this tab.')
      .replace(
        'Save this version with its portrait and attachments locally.',
        'Keep this version with its portrait and attachments until you reload or close this tab.'
      )
      .replace('Choose a saved card', 'Choose a draft');
  }
  if (file === 'js/review.js') {
    cut(
      '  const prefsKey =',
      '  // Only these two built-in factories',
      "  const dictionary = { dialect: 'American', words: [] };\n  const preferences = () => dictionary;\n"
    );
    cut(
      '    function store() {',
      '    function dictionaryUI()',
      "    function store() { feedback.textContent = ''; }\n"
    );
    source = source.replace('Saved in this browser across cards.', 'Shared across drafts until you reload.');
  }
  source = source.replace(/^\s*saveTavern,\n/gm, '');
  if (!['js/harper.js', 'js/yaml.js'].includes(file)) {
    assert.doesNotMatch(
      source,
      /(?:localStorage|sessionStorage|indexedDB|showDirectoryPicker|showSaveFilePicker|navigator\.storage|fetch\s*\(|Tavern(?:Sync|Panel|Writer)|saveTavern|Save to SillyTavern|SillyTavern backups|doc\.tavern|Saved locally)/,
      file
    );
  }
  return source;
}

export async function buildStudio() {
  const art = {};
  for (const name of ['blank', 'lyra'])
    art[name] = (await bytes('assets/' + name + '.png')).toString('base64');
  let html = (await text('index.html'))
    .replace('<html lang="en">', '<html lang="en" spellcheck="false" autocorrect="off">')
    .replaceAll(
      'assets/quill.svg',
      'data:image/svg+xml;base64,' + (await bytes('assets/quill.svg')).toString('base64')
    )
    .replace(/^\s*<button id="tavern".*$/m, '')
    .replace(/^\s*<div id="tavern-sync".*$/m, '')
    .replace(/^\s*<link rel="stylesheet" href="js\/tavern-panel.css">/m, '');
  for (const [tag, path] of html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)) {
    const css = await text(path);
    html = html.replace(tag, () => '<style>' + css + '</style>');
  }
  const hashes = [];
  const scripts = [];
  function inline(js) {
    assert.ok(
      !js.toLowerCase().includes('</script'),
      'Escape script end tags in the source before bundling.'
    );
    const body = js.replace(/\r\n?/g, '\n');
    hashes.push("'sha256-" + createHash('sha256').update(body).digest('base64') + "'");
    scripts.push('<script>' + body + '</script>');
  }
  inline('globalThis.ART=' + JSON.stringify(art) + ';');
  const entries = entrypoints(html);
  html = entries.html;
  for (const path of entries.paths) {
    if (!path.startsWith('js/tavern-')) inline(forStudio(path, await text(path)));
  }
  const policy = [
    "default-src 'none'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    'script-src ' + hashes.join(' ') + " 'wasm-unsafe-eval'",
    'worker-src blob:',
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
  ].join('; ');
  assert.doesNotMatch(html, /<script\b|id="tavern"|rel="stylesheet"/i);
  return html
    .replace(
      '<meta charset="UTF-8">',
      '<meta charset="UTF-8"><meta name="referrer" content="no-referrer">' +
        '<meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '">'
    )
    .replace('</body>', () => scripts.join('\n') + '\n</body>');
}
