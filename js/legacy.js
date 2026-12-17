// Parse one native SillyTavern YAML character without constructing JS values from YAML tags.
(() => {
  'use strict';
  const { Lexer, Parser, Composer, isScalar, isMap, isSeq } = globalThis.QuillYAML;
  const maxBytes = 512 * 1024;
  const sources = new WeakSet();
  const unsafe = new Set(['__proto__', 'prototype', 'constructor', '<<']);
  const error = (message) => {
    throw new Error(message);
  };
  // The pinned parser's CST stack is iterative. Stop before passing excessive
  // depth to the recursive composer. Bound punctuation and whitespace too.
  function* tokens(source) {
    const parser = new Parser();
    let n = 0;
    for (const token of new Lexer().lex(source)) {
      if (++n > 65536) error('YAML has too many tokens. Simplify the card.');
      for (const item of parser.next(token)) {
        if (item.type === 'directive') error('YAML directives are unsupported.');
        yield item;
      }
      if (parser.stack.length > 40) error('YAML nesting is too deep.');
    }
    yield* parser.end();
  }
  function parse(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > maxBytes)
      error('Choose a YAML card of at most 512 KiB.');
    let source;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      error('Save this YAML card as UTF-8.');
    }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(source)) error('Unsupported control character in YAML.');
    // Use YAML 1.2 core scalars. Check keys locally in linear time instead of
    // the parser's per-key search through the entire preceding mapping.
    const composer = new Composer({
      version: '1.2',
      schema: 'core',
      resolveKnownTags: false,
      merge: false,
      uniqueKeys: false,
      strict: true,
      prettyErrors: false,
    });
    let doc;
    for (const parsed of composer.compose(tokens(source), true, source.length)) {
      if (doc) error('Choose a single YAML document per card.');
      doc = parsed;
    }
    if (!doc || doc.errors.length || doc.warnings.length)
      error('Invalid YAML. Check indentation, quotes and tags.');
    let count = 0;
    function unpack(node, depth = 0) {
      if (++count > 16384 || depth > 32) error('YAML exceeds 16,384 values or 32 levels.');
      if (node == null) return null;
      if (node.anchor !== undefined || node.tag !== undefined)
        error('YAML anchors and explicit tags are unsupported.');
      if (isScalar(node)) {
        const v = node.value;
        if (v === null || typeof v === 'boolean') return v;
        if (typeof v === 'string' && v.isWellFormed() && !v.includes('\0')) return v;
        if (typeof v === 'number' && Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)))
          return v;
        error('YAML needs valid text, finite numbers and safe integers.');
      }
      if (isSeq(node)) return node.items.map((item) => unpack(item, depth + 1));
      if (isMap(node)) {
        const obj = {};
        for (const entry of node.items) {
          if (!isScalar(entry.key)) error('YAML keys must be strings.');
          const key = unpack(entry.key, depth + 1);
          if (typeof key !== 'string' || unsafe.has(key))
            error('YAML keys must be safe strings. Merge keys are unsupported.');
          if (Object.hasOwn(obj, key)) error('Duplicate YAML key. Keep just one copy of each field.');
          obj[key] = unpack(entry.value, depth + 1);
        }
        return obj;
      }
      error('YAML aliases and custom types are unsupported.');
    }
    const raw = unpack(doc.contents);
    if (
      !isMap(doc.contents) ||
      typeof raw.name !== 'string' ||
      !('context' in raw || 'greeting' in raw) ||
      ['spec', 'spec_version', 'data'].some((k) => Object.hasOwn(raw, k))
    )
      error('Choose a SillyTavern YAML card with name and context or greeting.');
    for (const [alias, key] of [
      ['context', 'description'],
      ['greeting', 'first_mes'],
    ]) {
      if (!Object.hasOwn(raw, alias)) continue;
      const value = raw[alias] ?? '';
      if (typeof value !== 'string') error('Use text for YAML ' + alias + '. Quote numbers and booleans.');
      if (Object.hasOwn(raw, key) && raw[key] !== value)
        error('Conflicting YAML fields ' + alias + ' and ' + key + '. Choose one value.');
      raw[key] = value;
      delete raw[alias];
    }
    sources.add(raw);
    return raw;
  }
  globalThis.LegacyYaml = Object.freeze({ parse, maxBytes, isSource: (raw) => sources.has(raw) });
})();
