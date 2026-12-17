// Optional SillyTavern 1.19.1 projection. Native BYAF v1 uses ISO dates and
// does not allow a date on the AI wrapper. Keep this out of ordinary exports.
(() => {
  'use strict';

  // ST appends a timestamp and " imported.jsonl", then uses an atomic temp
  // filename. Leave space for both under the 255-byte filesystem limit.
  const titleBytes = new Uint8Array(192);
  const encoder = new TextEncoder();
  const titleKey = (title) => title.normalize('NFC').toUpperCase();
  function fitTitle(title, suffix = '') {
    const buffer = titleBytes.subarray(0, titleBytes.length - suffix.length);
    const { read } = encoder.encodeInto(title, buffer);
    return title.slice(0, read).trimEnd() + suffix;
  }

  function uniqueTitles(scenarios, character) {
    // ST writes chats synchronously. Two scenarios can share the same
    // millisecond and overwrite one another after filename sanitization.
    const titles = scenarios.map((scenario) => {
      const raw = [scenario.title, character.name, character.displayName, 'Scenario']
        .find((value) => typeof value === 'string' && value.trim())
        .trim();
      let title = raw.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '_').trim();
      if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(title)) title = '_' + title;
      return fitTitle(title || 'Scenario');
    });
    const reserved = new Set(titles.map(titleKey));
    const counts = new Map();
    return titles.map((title) => {
      const key = titleKey(title);
      let n = counts.get(key) || 0;
      let result = title;
      if (n) {
        do {
          result = fitTitle(title, ' (' + ++n + ')');
        } while (reserved.has(titleKey(result)));
        reserved.add(titleKey(result));
      }
      counts.set(key, n || 1);
      return result;
    });
  }

  // ST filters the two roles independently and interleaves human-first if
  // counts match. An already projected 'assistant' turn is outside that count.
  function reorders(scenario) {
    const messages = scenario.messages || [];
    const humans = messages.filter((message) => message.type === 'human').length;
    return (
      humans === messages.filter((message) => message.type === 'ai').length &&
      humans > 0 &&
      messages.some((message, i) => message.type !== (i % 2 ? 'ai' : 'human'))
    );
  }

  function epoch(record) {
    // ST uses Number(createdAt) in history. Number(ISO) would serialize
    // as null, and Number(null) would silently fabricate a 1970 timestamp.
    for (const value of [record.createdAt, record.updatedAt, record.activeTimestamp]) {
      if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) continue;
      const ms = typeof value === 'number' || /^-?\d+$/.test(value) ? Number(value) : Date.parse(value);
      if (Number.isSafeInteger(ms) && Math.abs(ms) <= 8.64e15) return ms;
    }
    throw Error('A BYAF message needs a valid date for SillyTavern export.');
  }

  function prepare(ws) {
    const manifest = structuredClone(ws.manifest);
    const character = structuredClone(ws.character);
    const scenarios = ws.scenarios.map((scenario) => structuredClone(scenario));
    const titles = uniqueTitles(scenarios, character);
    const convert = (message) => {
      if (typeof message?.text !== 'string') throw Error('A BYAF chat message is missing its text.');
      message.text = Byaf.toST(message.text);
    };
    scenarios.forEach((scenario, index) => {
      scenario.title = titles[index];
      // ST converts macros for the card, examples and system prompt but
      // copies the chat scenario, opening and history literally.
      scenario.narrative = Byaf.toST(scenario.narrative);
      scenario.firstMessages?.forEach(convert);
      scenario.messages ??= [];
      for (const [i, message] of scenario.messages.entries()) {
        if (message?.type === 'human') {
          convert(message);
          message.createdAt = epoch(message);
          continue;
        }
        if (
          (message?.type !== 'ai' && message?.type !== 'assistant') ||
          !Array.isArray(message.outputs) ||
          !message.outputs.length
        )
          throw Error('A BYAF chat needs human messages or AI messages with at least one reply.');
        for (const output of message.outputs) {
          convert(output);
          output.createdAt = epoch(output);
        }
        // ST looks for the first top-level createdAt even in an AI-only
        // history. Use the active swipe's date, preserving all alternatives.
        if (i === 0) {
          const active = message.outputs.reduce((a, b) =>
            new Date(a.activeTimestamp) >= new Date(b.activeTimestamp) ? a : b
          );
          message.createdAt = active.createdAt;
        }
      }
      // 1.19.1 counts only 'ai' but renders every non-human turn as AI in
      // its original-order branch. Mark one row only when this prevents a
      // reorder. The Quill companion retains the original BYAF v1 record.
      if (reorders(scenario)) {
        const i = scenario.messages.findIndex((m) => m.type === 'ai');
        scenario.messages[i] = { ...scenario.messages[i], type: 'assistant' };
      }
    });
    return { manifest, character, scenarios, files: new Map(ws.files) };
  }

  globalThis.ByafHost = Object.freeze({ prepare, reorders });
})();
