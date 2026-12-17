// Keyboard navigation uses the same commands and field controls as the full editor.
(() => {
  'use strict';
  const fields = {
    profile: [
      'Character name',
      'Description',
      'Personality',
      'Scenario',
      'Tags',
      'Creator',
      'Nickname',
      'Character version',
      'Creator notes',
    ],
    dialogue: ['First message', 'Example dialogue', 'Alternate greetings', 'Group-only greetings'],
    lore: [
      'Lorebook',
      'Linked World Info',
      'Lorebook name',
      'Scan depth',
      'Token budget',
      'Recursive scanning',
    ],
    prompts: [
      'System prompt',
      'Post-history instructions',
      'Character’s note',
      'Depth',
      'Role',
      'Group chat talkativeness',
      'Image generation',
    ],
    advanced: [
      'Sources and translations',
      'Source URL',
      'Chub path',
      'GitHub repository',
      'Perchance slug',
      'Pygmalion ID',
      'RisuAI sources',
      'Language code',
      'Created · Unix seconds',
      'Hide modification time',
      'Regex scripts',
      'Assets',
    ],
  };
  function open({
    full,
    doc,
    newGuide,
    newBlank,
    upgrade,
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
    guide,
  }) {
    const { el, button, close, show, input, stack, note, icon, $ } = UI;
    const box = input('Search tools and fields', '', 'Try “greetings”, “talkativeness” or “regex”');
    const list = el('div', 'command-list');
    list.id = 'command-list';
    list.setAttribute('role', 'listbox');
    box.setAttribute('role', 'combobox');
    box.setAttribute('aria-expanded', 'true');
    box.setAttribute('aria-controls', list.id);
    box.setAttribute('aria-autocomplete', 'list');
    const press = (id) => () => {
      close();
      $('#' + id).click();
    };
    const actions = [
      ['Create with guide', 'Fresh draft', newGuide, 'compass', 'wizard beginner start starter template new'],
      [
        'Upgrade cards',
        'PNG · JSON · CHARX · BYAF',
        upgrade,
        'upgrade',
        'batch old convert v1 v2 v3 migrate repair',
      ],
      ['Guided editor', 'This draft', guide, 'compass', 'beginner'],
      ['Prompt inspector', 'Test a preset', lab, 'prompts', 'chat context story'],
      [
        'Scenarios & images',
        'Backyard archive',
        backyard,
        'image',
        'byaf backgrounds gallery settings history scenes',
      ],
      ['Compose examples', 'Dialogue', compose, 'dialogue', 'paste script scene conversation'],
      ['Find and replace', 'Ctrl Shift F', tools.find, 'search', 'rename'],
      ['Save checkpoint', 'My cards', tools.checkpoint, 'stack', 'version snapshot backup'],
      ['Compare cards', 'Copy fields', () => tools.compare(), 'compare', 'diff restore'],
      ['Check card', 'Compatibility', check, 'check', 'validation budget errors'],
      ['Proofread', 'F7', press('proofread'), 'spell', 'grammar spelling'],
      ['Preview chat', 'First message', preview, 'eye', 'greetings'],
      ['Edit JSON', 'All fields', raw, 'code', 'raw code'],
      ['Change portrait', 'Artwork', press('change'), 'image', 'picture image photo'],
      ['Token estimate', 'Context', press('usage'), 'stack'],
      ['My cards', 'Library', library, 'library', 'history restore'],
      ['New blank card', 'Full editor', newBlank, 'plus'],
      ['Import', 'Ctrl O', press('import'), 'import'],
      [
        'Save to SillyTavern',
        doc.tavern ? 'Back up first' : 'Add as new',
        saveTavern,
        'vault',
        'profile save changes update character',
      ],
      [
        'SillyTavern backups',
        'Open a profile',
        press('tavern'),
        'vault',
        'restore import chats backup folder library images backgrounds qst',
      ],
      ['Export options', 'PNG · JSON · CHARX · BYAF', formats, 'export', 'save download'],
      ['Help & shortcuts', 'Keyboard', press('help'), 'help'],
    ];
    for (const [section, labels] of Object.entries(fields))
      for (const name of labels) {
        const extra = {
          'Post-history instructions': 'phi jailbreak',
          'Character’s note': 'depth prompt author',
          'First message': 'opening greeting',
          'Group-only greetings': 'group chat',
          Assets: 'attachments sprite emote',
          Lorebook: 'world info',
          'Image generation': 'sd positive negative prompt',
          'Sources and translations': 'provenance multilingual',
        };
        actions.push([name, Sections.titles[section][0], () => full(section, name), section, extra[name]]);
      }
    let pos = 0,
      items = [];
    function select(index) {
      if (!items.length) {
        box.removeAttribute('aria-activedescendant');
        return;
      }
      items[pos]?.setAttribute('aria-selected', 'false');
      pos = (index + items.length) % items.length;
      items[pos].setAttribute('aria-selected', 'true');
      box.setAttribute('aria-activedescendant', items[pos].id);
      items[pos].scrollIntoView({ block: 'nearest' });
    }
    function paint() {
      const q = box.value.trim().toLowerCase().replaceAll("'", '’').split(/\s+/);
      const matches = actions.filter(([a, b, , , extra]) =>
        q.every((word) => (a + ' ' + b + ' ' + (extra || '')).toLowerCase().includes(word))
      );
      const score = (a) => (q[0] && a[0].toLowerCase().startsWith(q[0]) ? 1 : 0);
      matches.sort((a, b) => score(b) - score(a));
      items = matches.map(([name, where, action, symbol], i) => {
        const b = button(el('span', '', name), symbol, action, 'command');
        b.append(el('small', '', where));
        b.id = 'jump-' + i;
        b.setAttribute('role', 'option');
        b.tabIndex = -1;
        return b;
      });
      list.replaceChildren(...items);
      if (!items.length) list.append(note('No match. Try a shorter name.'));
      select(0);
    }
    box.oninput = paint;
    box.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        items[pos]?.click();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        select(pos + (e.key === 'ArrowDown' ? 1 : -1));
      }
    };
    show(
      'Find tools and fields',
      stack(box, list, note('↑ ↓ to move · Enter to open · Esc to close')),
      'commands'
    );
    paint();
    box.focus();
  }
  globalThis.Commands = Object.freeze({ open });
})();
