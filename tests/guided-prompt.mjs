// node tests/guide-browser.mjs --native
// Only the synthetic browser-authored Orla download is used. No model requests.
import { withSession } from './session.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
export async function verifyGuidedCard(bytes) {
  const prompt = await withSession(async (page) =>
    page.evaluate(async (encoded) => {
      const a = await import('/script.js');
      a.setUserName('Ari', { toastPersonaNameChange: false });
      const body = new FormData();
      body.append('avatar', new File([Uint8Array.fromBase64(encoded)], 'Orla.png', { type: 'image/png' }));
      body.append('file_type', 'png');
      body.append('user_name', a.name1);
      const r = await fetch('/api/characters/import', {
        method: 'POST',
        body,
        headers: a.getRequestHeaders({ omitContentType: true }),
      });
      if (!r.ok) throw Error('Native import failed: ' + r.status);
      const { file_name } = await r.json();
      await a.getCharacters();
      const index = a.characters.findIndex((c) => c.avatar === file_name + '.png');
      if (index < 0) throw Error('Missing guided card');
      await a.selectCharacterById(String(index));
      if (a.chat.length !== 1) throw Error('Expected a new conversation.');
      a.chat.push({
        name: a.name1,
        is_user: true,
        is_system: false,
        mes: 'I have brought a strange fortune.',
        extra: {},
        send_date: Date.now(),
      });
      let out;
      const collect = (data, dry) => {
        if (dry) out = structuredClone(data.prompt);
      };
      a.eventSource.on(a.event_types.GENERATE_AFTER_DATA, collect);
      try {
        await a.Generate('normal', {}, true);
      } finally {
        a.eventSource.removeListener(a.event_types.GENERATE_AFTER_DATA, collect);
      }
      return out;
    }, bytes.toString('base64'))
  );
  function check(messages) {
    const text = messages.map((m) => m.content).join('\n');
    for (const field of [
      'Orla runs a tiny all-night bakery',
      'Candid and proud.',
      'Ari has just brought back a fortune',
      'Should we call someone?',
      'Put the kettle on.',
    ])
      assert(text.includes(field), field);
    assert(messages.some((m) => m.role === 'assistant' && m.content.includes('Please come in, Ari')));
    assert(
      messages.some((m) => m.role === 'user' && m.content.includes('I have brought a strange fortune.'))
    );
    assert(!/June Bell|Lyra Vale|\{\{(?:char|user)\}\}/i.test(text));
  }
  check(prompt);
  assert.throws(
    () => check(prompt.map((m) => ({ ...m, content: m.content.replace('Candid and proud.', '') }))),
    /Candid and proud/
  );
  console.log(
    'PASS guided download in native dry run, renamed starter, macros, personality, scenario, examples, greeting, user turn and omission control',
    prompt.length,
    createHash('sha256').update(JSON.stringify(prompt)).digest('hex')
  );
}
