// The factory runs unchanged in a browser worker or an isolated Node worker.
// It receives data only. The rules, field paths and engine are all local.
globalThis.QuillProof = function QuillProof() {
  'use strict';
  const dialects = ['American', 'British', 'Canadian', 'Australian', 'Indian'];
  const limits = { issues: 100, units: 131072, fields: 512, fragment: 16384, words: 500 };
  function* fields(d) {
    const item = (label, ...keys) => ({ label, path: ['data', ...keys] });
    for (const [key, label] of [
      ['description', 'Description'],
      ['personality', 'Personality'],
      ['scenario', 'Scenario'],
      ['first_mes', 'First message'],
      ['mes_example', 'Example dialogue'],
      ['system_prompt', 'System prompt'],
      ['post_history_instructions', 'Post-history instructions'],
      ['creator_notes', 'Creator notes'],
    ])
      yield item(label, key);
    for (const [key, label] of [
      ['alternate_greetings', 'Alternate greeting'],
      ['group_only_greetings', 'Group greeting'],
    ])
      for (let i = 0; i < (d[key]?.length ?? 0); i++) yield item(label + ' ' + (i + 1), key, i);
    yield item('Character’s note', 'extensions', 'depth_prompt', 'prompt');
    yield item('Creator notes · en', 'creator_notes_multilingual', 'en');
    yield item('Lorebook description', 'character_book', 'description');
    for (let i = 0; i < (d.character_book?.entries?.length ?? 0); i++) {
      const e = d.character_book.entries[i];
      yield item(
        'Lore ' + (i + 1) + (e.comment ? ' · ' + e.comment.slice(0, 60) : ''),
        'character_book',
        'entries',
        i,
        'content'
      );
    }
  }
  function at(card, path) {
    let value = card;
    for (const key of path) {
      if (!value || !Object.hasOwn(value, key)) return undefined;
      value = value[key];
    }
    return value;
  }

  // Keep UTF-16 positions unchanged. Unclosed macros/quotes protect the remaining fragment.
  function protect(text) {
    const spans = [];
    let i = 0;
    while (i < text.length) {
      const start = i;
      if (text.startsWith('{{', i)) {
        let depth = 1;
        i += 2;
        while (i < text.length && depth) {
          if (text.startsWith('{{', i)) {
            depth++;
            i += 2;
          } else if (text.startsWith('}}', i)) {
            depth--;
            i += 2;
          } else i++;
        }
      } else if (text[i] === '\x60') {
        while (text[i] === '\x60') i++;
        const fence = text.slice(start, i);
        const end = text.indexOf(fence, i);
        i = end === -1 ? text.length : end + fence.length;
      } else if (text[i] === '<' && /[a-z/!]/i.test(text[i + 1] || '')) {
        i++;
        let quote = '';
        while (i < text.length) {
          const c = text[i++];
          if (quote) {
            if (c === quote) quote = '';
          } else if (c === '"' || c === "'") quote = c;
          else if (c === '>') break;
        }
      } else if (
        text.startsWith('https://', i) ||
        text.startsWith('http://', i) ||
        text.startsWith('www.', i)
      ) {
        while (i < text.length && !/\s/.test(text[i])) i++;
      } else {
        i++;
        continue;
      }
      spans.push([start, i]);
    }
    let masked = '',
      pos = 0;
    for (const [start, end] of spans) {
      const literal = text.slice(start, end);
      const replacement = /^\{\{(char|user)\}\}$/i.test(literal) ? 'Alex' : '';
      masked += text.slice(pos, start) + replacement.padEnd(end - start, ' ');
      pos = end;
    }
    return { text: masked + text.slice(pos), spans };
  }

  function vocabulary(d, words) {
    const names = new Set();
    for (const value of [d.name, d.nickname, d.creator, ...words]) {
      if (typeof value !== 'string') continue;
      for (const part of value.slice(0, 256).split(/\s+/))
        if (/^[\p{L}'’-]{1,64}$/u.test(part)) names.add(part);
    }
    // Treat capitalized single-word lore keys as proper names, never arbitrary regular expressions.
    for (const entry of (d.character_book?.entries || []).slice(0, 512)) {
      for (const k of entry.keys.slice(0, 20)) if (/^\p{Lu}[\p{L}’'-]{1,63}$/u.test(k)) names.add(k);
      if (names.size >= 1200) break;
    }
    return [...names];
  }
  const pathKey = (p) => JSON.stringify(p);
  function project(card, only) {
    const entries = [];
    let truncated = false,
      remaining = limits.units;
    for (const field of fields(card.data)) {
      if (only && pathKey(only) !== pathKey(field.path)) continue;
      const text = at(card, field.path);
      if (typeof text !== 'string' || !text.trim()) continue;
      if (entries.length >= limits.fields || !remaining) {
        truncated = true;
        break;
      }
      if (text.length > remaining || text.length > limits.fragment) {
        truncated = true;
        continue;
      }
      remaining -= text.length;
      entries.push({ ...field, text });
    }
    return { entries, truncated };
  }
  function safeMessage(value, max = 320) {
    return value.length > max ? value.slice(0, max) + '…' : value;
  }
  let initialized = false;
  async function review(card, { dialect = 'American', words = [], only } = {}) {
    if (!dialects.includes(dialect)) throw Error('Unknown English dialect.');
    if (
      !Array.isArray(words) ||
      words.length > limits.words ||
      words.some((w) => typeof w !== 'string' || w.length > 64)
    )
      throw Error('Use up to 500 dictionary words of 64 characters each.');
    const scan = project(card, only);
    const report = { checked: 0, truncated: scan.truncated, issues: [] };
    if (!scan.entries.length) return report;
    if (!initialized) {
      globalThis.QuillHarper();
      initialized = true;
    }
    const engine = globalThis.createQuillLinter(dialect);
    const names = vocabulary(card.data, words);
    const known = new Set(names.map((w) => w.toLowerCase()));
    try {
      await engine.setup();
      if (names.length) await engine.importWords(names);
      for (const { text, label, path } of scan.entries) {
        const masked = protect(text);
        const lints = await engine.lint(masked.text, { language: 'markdown', dedup: true });
        report.checked++;
        try {
          for (const lint of lints) {
            if (report.issues.length >= limits.issues) {
              report.truncated = true;
              return report;
            }
            const span = lint.span(),
              { start, end } = span;
            span.free();
            const original = text.slice(start, end);
            if (
              !original ||
              original.length > 256 ||
              start < 0 ||
              end > text.length ||
              original !== lint.get_problem_text()
            )
              continue;
            if (masked.spans.some(([a, b]) => start < b && end > a)) continue;
            const kind = lint.lint_kind();
            if (['Spelling', 'Typo'].includes(kind) && known.has(original.toLowerCase())) continue;
            const replacements = [];
            for (const s of lint.suggestions()) {
              let replacement = s.get_replacement_text();
              if (s.kind() === 2) replacement = original + replacement;
              if (
                replacement !== original &&
                replacement.length <= 256 &&
                !replacements.includes(replacement) &&
                replacements.length < 5
              )
                replacements.push(replacement);
              s.free();
            }
            report.issues.push({
              label,
              path,
              kind,
              start,
              end,
              original,
              message: safeMessage(lint.message()),
              replacements,
            });
          }
        } finally {
          for (const lint of lints) lint.free();
        }
        if (report.issues.length >= limits.issues) {
          report.truncated = true;
          break;
        }
      }
      return report;
    } finally {
      await engine.dispose();
    }
  }
  // Only permit replacements offered for the exact field content the user reviewed.
  function corrected(card, issue, replacement, snapshot) {
    const { path, start, end, original, replacements } = issue;
    if (!Array.isArray(path) || ![...fields(card.data)].some((f) => pathKey(f.path) === pathKey(path)))
      throw Error('This field cannot be proofread.');
    const text = at(card, path);
    if (
      typeof text !== 'string' ||
      text !== snapshot ||
      typeof replacement !== 'string' ||
      !Array.isArray(replacements) ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end <= start ||
      end > text.length ||
      text.slice(start, end) !== original ||
      !replacements.includes(replacement) ||
      protect(text).spans.some(([a, b]) => start < b && end > a)
    )
      throw Error('This suggestion is out of date. Check again.');
    const updated = text.slice(0, start) + replacement + text.slice(end);
    const literals = (t) => protect(t).spans.map(([a, b]) => t.slice(a, b));
    if (JSON.stringify(literals(text)) !== JSON.stringify(literals(updated)))
      throw Error('This edit would change protected text.');
    return updated;
  }
  return Object.freeze({ at, fields, protect, review, corrected, project, dialects, limits });
};
globalThis.Proof = globalThis.QuillProof();
