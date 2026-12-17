// Local-only notification for an explicitly installed companion. Never write
// extension code or a new signal file into a user's profile.
(() => {
  'use strict';
  const folder = 'extensions/Quill-Live/';
  const marker = folder + 'changes.json';
  const utf8 = new TextEncoder();
  const max = 1024 * 1024;
  const decode = (b) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b));
  const check = (ok) => {
    if (!ok) throw Error('Cannot verify the Quill Live notification file.');
  };
  async function hash(value) {
    if (value === undefined) return null;
    const bytes = await crypto.subtle.digest('SHA-256', utf8.encode(JSON.stringify(value)));
    return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('');
  }
  // A digest is sufficient to detect a conflicting edit. The signal never
  // contains the prompt, chat title, conversation text, images or credentials.
  const jsonl = (b) =>
    new TextDecoder('utf-8', { fatal: true })
      .decode(b)
      .split('\n')
      .filter((s) => s.trim())
      .map((s) => JSON.parse(s));
  async function difference(old, next, fields) {
    const result = {};
    for (const k of fields)
      if (JSON.stringify(old[k]) !== JSON.stringify(next[k])) result[k] = await hash(old[k]);
    return result;
  }
  async function delta(path, before, after) {
    const old = jsonl(before),
      next = jsonl(after);
    const offset = old.length && !Object.hasOwn(old[0], 'mes') ? 1 : 0;
    const meta = await difference(offset ? (old[0].chat_metadata ?? {}) : {}, next[0].chat_metadata ?? {}, [
      'integrity',
      'scenario',
      'system_prompt',
      'mes_example',
      'mes_examples_optional',
      'byaf_model_settings',
      'custom_background',
      'chat_backgrounds',
    ]);
    const count = old.length - offset;
    const inserted = next.length === count + 2;
    check(inserted || next.length === count + 1);
    const rows = [];
    for (let i = 0; i < count; i++) {
      const from = old[i + offset],
        to = next[i + 1 + Number(inserted)];
      if (JSON.stringify(from) === JSON.stringify(to)) continue;
      const changed = await difference(from, to, [
        'mes',
        'swipes',
        'swipe_id',
        'swipe_info',
        'send_date',
        'gen_started',
        'gen_finished',
        'extra',
      ]);
      if (Object.keys(changed).length) rows.push([i, changed]);
      check(rows.length <= 4096);
    }
    return {
      key: await hash(path.split('/').at(-1).slice(0, -6)),
      after: await hash(next),
      count,
      inserted,
      meta,
      rows,
    };
  }
  async function event(review, changes, before) {
    const chats = [];
    for (const p of review.paths)
      if (p.startsWith('chats/') && before.get(p)) chats.push(await delta(p, before.get(p), changes.get(p)));
    return {
      id: crypto.randomUUID(),
      at: Date.now(),
      avatar: review.path.slice(11),
      cover: !!review.coverChanged,
      world: review.paths.some((p) => p.startsWith('worlds/')),
      chats,
    };
  }
  function append(bytes, change) {
    check(bytes.length <= max);
    const doc = decode(bytes);
    check(
      doc?.version === 1 &&
        Object.keys(doc).length === 2 &&
        Array.isArray(doc.events) &&
        doc.events.length <= 64
    );
    for (const e of [...doc.events, change])
      check(
        e &&
          typeof e.id === 'string' &&
          /^[a-f0-9-]{36}$/.test(e.id) &&
          Number.isSafeInteger(e.at) &&
          typeof e.avatar === 'string' &&
          /^[^/\\\x00-\x1f<>:"|?*]{1,255}\.png$/i.test(e.avatar) &&
          Array.isArray(e.chats) &&
          e.chats.length <= 512 &&
          typeof e.world === 'boolean'
      );
    const events = [...doc.events, change].slice(-64);
    while (events.length) {
      const encoded = utf8.encode(JSON.stringify({ version: 1, events }) + '\n');
      if (encoded.length <= max) return encoded;
      events.shift();
    }
    throw Error('The Quill Live signal is too large.');
  }
  function installed(source) {
    return ['manifest.json', 'index.js', 'changes.json'].every((name) =>
      source.paths.includes(folder + name)
    );
  }
  async function publish(io, change) {
    const manifest = decode(await io.read(folder + 'manifest.json', 16384));
    check(
      manifest.quill_signal === 1 && manifest.js === 'index.js' && manifest.display_name === 'Quill Live'
    );
    const prior = await io.read(marker, max);
    const output = append(prior, change);
    await io.write(marker, output, prior);
    check(Byaf.equal(output, await io.read(marker)));
    return true;
  }
  function setup() {
    const { el, note, button, download } = UI;
    return el(
      'details',
      'group',
      el('summary', '', 'Quill Live · Automatic updates'),
      note(
        'Receive Quill saves in an open SillyTavern tab. To see SillyTavern changes here, simply open a character from your profile folder above.'
      ),
      note(
        'Extract the ZIP into SillyTavern/data/default-user/extensions or your account’s extensions folder. Check that Quill-Live contains manifest.json. Reload an open tab once to activate it. Future saves arrive automatically.'
      ),
      button(
        'Get Quill Live',
        'export',
        async () => {
          let b;
          if (globalThis.ART?.quillLive) b = Uint8Array.from(atob(ART.quillLive), (c) => c.charCodeAt(0));
          else {
            const response = await fetch('assets/quill-live.zip', { cache: 'no-store' });
            if (!response.ok) throw Error('Open Quill.html to get Quill Live.');
            b = new Uint8Array(await response.arrayBuffer());
          }
          download(b, 'quill-live.zip', 'application/zip');
        },
        'small'
      )
    );
  }
  globalThis.TavernLive = Object.freeze({ event, append, installed, publish, setup });
})();
