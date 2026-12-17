import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../js/codec.js';
import '../js/card.js';
import '../js/package.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/tavern-index.js';
import '../js/tavern-draft.js';

const blank = new Uint8Array(readFileSync('assets/blank.png'));
const routes = ['charx', 'byaf', 'stbyaf'];
const encode = (x) => new TextEncoder().encode(x);
const step = (s) => [s.narrative, s.firstMessages, s.exampleMessages, s.formattingInstructions, s.messages];
const defaults = (d) => [d.scenario, d.first_mes, d.alternate_greetings, d.mes_example, d.system_prompt];
async function draft({ one = false, art = false } = {}) {
  const card = Cards.blank();
  Object.assign(card.data, {
    name: 'Juniper',
    scenario: 'Default',
    first_mes: 'Default greeting',
    alternate_greetings: ['Default alternate'],
    system_prompt: 'Default system',
    mes_example: '<START>\n{{char}}: Default example',
  });
  const png = () => CardCodec.writePng(blank, Cards.serialize(card, 2), Cards.serialize(card));
  const avatar = 'characters/Juniper.png';
  const data = { [avatar]: png() };
  const jsonl = (...rows) => encode(rows.map((row) => JSON.stringify(row)).join('\n'));
  const header = {
    chat_metadata: {
      scenario: 'Scene override',
      system_prompt: 'Chat system',
      mes_example: '<START>\n{{char}}: Chat example',
    },
  };
  data['chats/Juniper/A.jsonl'] = jsonl(header, { mes: 'Private opening A', send_date: 1700000000000 });
  if (!one)
    data['chats/Juniper/B.jsonl'] = jsonl(
      header,
      { mes: 'Private opening B', send_date: 1700000000000 },
      { is_user: true, mes: 'Private human', send_date: '1700000000001' },
      {
        mes: 'Private choice',
        swipes: ['Private choice', 'Private alternative'],
        swipe_id: 0,
        send_date: 1700000000002,
      }
    );
  if (art) {
    card.data.description = 'Other embedded character';
    data['characters/Juniper/second.png'] = png();
    data['backgrounds/Backdrop.png'] = png();
    data['chats/Juniper/C.jsonl'] = jsonl({
      chat_metadata: { chat_backgrounds: ['backgrounds/Backdrop.png'] },
    });
  }
  return TavernDraft.open(
    { paths: Object.keys(data), read: async (p) => data[p], size: (p) => data[p].length },
    avatar
  );
}
const reopen = async (doc, route, history = 'include') =>
  CardIO.open(await CardIO.export(doc, route, { history }), 'test.' + (route === 'charx' ? 'charx' : 'byaf'));
for (const route of routes) {
  test(
    route +
      ' keeps direct-import card defaults and native scenarios independent through edits in either direction',
    async () => {
      const doc = await draft();
      const original = defaults(doc.card.data);
      const edit = Byaf.workspace(doc);
      edit.scenarios[0].narrative = 'Edited private scene';
      edit.scenarios[1].firstMessages[0].text = 'Edited private greeting';
      const saved = await Byaf.apply(doc, edit);
      assert.deepEqual(defaults(saved.card.data), original);
      const copy = await reopen(saved, route);
      assert.deepEqual(defaults(copy.card.data), original);
      Object.assign(copy.card.data, {
        scenario: 'Replacement',
        first_mes: 'Public replacement',
        alternate_greetings: ['New first', 'New second'],
        mes_example: '<START>\n{{char}}: Replacement',
        system_prompt: 'Public prompt',
      });
      const after = await reopen(copy, route);
      assert.deepEqual(defaults(after.card.data), defaults(copy.card.data));
      assert.deepEqual(Byaf.workspace(after).scenarios.map(step), edit.scenarios.map(step));
    }
  );
  test(
    route + ' strips every saved turn including assistant-only openings through subsequent exports',
    async () => {
      for (const one of [true, false]) {
        const doc = await draft({ one });
        const re = await reopen(doc, route, 'omit');
        for (const value of re.files.values()) assert.equal(Buffer.from(value).includes('Private '), false);
        assert.deepEqual(defaults(re.card.data), defaults(doc.card.data));
        for (const next of [re, await reopen(re, route)]) {
          for (const s of Byaf.workspace(next).scenarios) {
            assert.deepEqual(s.messages, []);
            assert.deepEqual(s.firstMessages, []);
            assert.equal(s.narrative, 'Scene override');
          }
        }
      }
    }
  );
}
test('dates given as decimal strings retain milliseconds', async () => {
  const doc = await draft();
  assert.equal(Date.parse(Byaf.workspace(doc).scenarios[1].messages[0].createdAt), 1700000000001);
});
test('secondary artwork keeps its pixels without private card payloads in the draft', async () => {
  const doc = await draft({ art: true });
  const ws = Byaf.workspace(doc);
  for (const p of [Byaf.imagePath(ws, ws.character.images[1]), ws.scenarios[2].backgroundImage]) {
    const bytes = ws.files.get(p);
    assert.deepEqual(bytes, CardIO.clean(blank));
    assert(!CardCodec.readPng(bytes).card);
  }
});
