import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import '../js/codec.js';
import '../js/card.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/package.js';

const start = '2025-10-08T13:05:21.004+02:00';
const end = '2025-10-08T11:05:22.123Z';
const human = { type: 'human', text: '#{User}: Hello, {character}', createdAt: start, updatedAt: end };
const reply = {
  type: 'ai',
  outputs: [
    { text: 'Hi, {user}', createdAt: start, updatedAt: end, activeTimestamp: start },
    { text: '#{character}: Hi, {{user}}', createdAt: end, updatedAt: end, activeTimestamp: end },
  ],
};
const scene = {
  title: 'Harbor',
  narrative: '{user} meets {character}.',
  firstMessages: [{ characterID: 'j', text: 'Welcome, {user}.' }],
  messages: [human, reply],
  grammar: 'root ::= "a"',
  temperature: 0,
  backgroundImage: 'scenarios/bg.jpg',
};
const workspace = (...scenarios) => ({
  manifest: { scenarios: scenarios.map((_, i) => 'scenarios/' + i + '.json') },
  character: { name: 'Juno' },
  files: new Map([['scenarios/bg.jpg', Uint8Array.of(1, 2, 3)]]),
  scenarios,
});

test('host projection preserves native records, settings, all swipe data and existing macros', () => {
  const source = workspace(scene, { ...scene, messages: [reply] });
  const before = structuredClone(source);
  const result = ByafHost.prepare(source);
  const [main, solo] = result.scenarios;
  assert.equal(main.narrative, '{{user}} meets {{char}}.');
  assert.equal(main.firstMessages[0].text, 'Welcome, {{user}}.');
  assert.deepEqual(main.messages[0], {
    ...human, text: '{{user}}: Hello, {{char}}', createdAt: Date.parse(start),
  });
  assert.deepEqual(main.messages[1].outputs, [
    { ...reply.outputs[0], text: 'Hi, {{user}}', createdAt: Date.parse(start) },
    { ...reply.outputs[1], text: '{{char}}: Hi, {{user}}', createdAt: Date.parse(end) },
  ]);
  assert.deepEqual(solo.messages, [{ ...main.messages[1], createdAt: Date.parse(end) }]);
  for (const key of ['grammar', 'temperature', 'backgroundImage']) assert.equal(main[key], scene[key]);
  assert.deepEqual(result.files, source.files);
  assert.deepEqual(ByafHost.prepare(result), result);
  result.files.clear();
  result.manifest.scenarios.pop();
  result.character.name = '';
  assert.deepEqual(source, before);
});

test('safe titles survive one import millisecond, case folding, reserved names and long UTF-8', () => {
  const long = '演🌅'.repeat(60);
  const titles = ['', null, 'Juno (2)', 'Ice/Fog', 'ice:fog', 'NUL.txt', 'é', 'e\u0301', long, long];
  const source = workspace(...titles.map((title) => ({ ...scene, title })));
  const names = ByafHost.prepare(source).scenarios.map((s) => s.title);
  assert.deepEqual(names.slice(0, 6), ['Juno', 'Juno (3)', 'Juno (2)', 'Ice_Fog', 'ice_fog (2)', '_NUL.txt']);
  assert.equal(new Set(names.map((s) => s.normalize().toUpperCase())).size, names.length);
  for (const name of names) {
    assert(name.isWellFormed());
    assert(Buffer.byteLength(name + ' - 2026-01-01@00h00m00s000ms imported.jsonl.1234567890') <= 255);
  }
});

test('incomplete histories fail explicitly instead of losing turns or synthesizing a date', () => {
  const project = (message) => ByafHost.prepare(workspace({ ...scene, messages: [message] }));
  assert.throws(() => project({ type: 'ai', outputs: [] }), /at least one reply/);
  assert.throws(() => project({ type: 'human', text: '?', createdAt: null }), /valid date/);
  assert.throws(() => project({ ...human, text: {} }), /missing its text/);
  for (const createdAt of [null, 'invalid', String(Date.parse(end)), Date.parse(end)]) {
    const result = project({ ...human, createdAt });
    assert.equal(result.scenarios[0].messages[0].createdAt, Date.parse(end));
  }
});

test('one host-only marker is applied exactly when the original would be reordered', () => {
  for (const [messages, needed] of [
    [[human, reply], false],
    [[reply, reply, human], false],
    [[reply, human], true],
    [[human, human, reply, reply], true],
  ]) {
    const original = workspace({ ...scene, messages });
    const before = structuredClone(original);
    assert.equal(ByafHost.reorders(original.scenarios[0]), needed);
    const result = ByafHost.prepare(original);
    const [projected] = result.scenarios;
    assert.equal(projected.messages.filter((m) => m.type === 'assistant').length, Number(needed));
    assert(!ByafHost.reorders(projected));
    assert.deepEqual(ByafHost.prepare(result), result);
    assert.deepEqual(original, before);
  }
});

test('the ordinary BYAF and a restored host export retain native roles and swipe records', async () => {
  const blank = { card: Cards.blank(), files: new Map() };
  blank.card.data.name = 'Juno';
  const ws = Byaf.workspace(blank);
  ws.scenarios[0].messages = [reply, human];
  const doc = await Byaf.apply(blank, ws);
  const path = ws.manifest.scenarios[0];
  const read = async (bytes) => (await CardCodec.readZip(bytes)).get(path);
  const original = await read(await CardIO.export(doc, 'byaf'));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(original)).messages, [reply, human]);
  const host = await CardIO.export(doc, 'stbyaf');
  const modified = JSON.parse(new TextDecoder().decode(await read(host)));
  assert.deepEqual(modified.messages.map((m) => m.type), ['assistant', 'human']);
  const restored = await CardIO.open(host, 'test.byaf');
  assert.deepEqual(await read(await CardIO.export(restored, 'byaf')), original);
  assert.deepEqual(await read(await CardIO.export(doc, 'byaf')), original);
});

// Opt in to the independent installed implementation without starting a server.
if (process.env.SILLYTAVERN_ROOT) {
  test('ST 1.19.1 parser handles every projected human/AI sequence up to six turns', async () => {
    const parser = path.join(process.env.SILLYTAVERN_ROOT, 'src', 'byaf.js');
    const { ByafParser } = await import(pathToFileURL(parser));
    const parse = (s) => ByafParser.getChatFromScenario(s, 'Ari', 'Juno', []).split('\n').map(JSON.parse);
    // Negative controls pin native failures to the identical entry point.
    assert.throws(() => parse({ ...scene, messages: [reply] }), /createdAt/);
    assert.equal(parse(scene)[2].send_date, null);
    assert.equal(parse({ ...scene, messages: [reply, human] })[2].is_user, true);
    for (let length = 0; length <= 6; length++) {
      for (let bits = 0; bits < 2 ** length; bits++) {
        const id = 'length=' + length + ' bits=' + bits;
        const messages = Array.from({ length }, (_, i) => {
          if (bits & (1 << i)) return { ...human, text: 'Ask ' + i };
          const outputs = reply.outputs.map((output, j) => ({ ...output, text: 'Turn ' + i + ' swipe ' + j }));
          if (i % 2) outputs.reverse();
          return { type: 'ai', outputs };
        });
        const original = { ...scene, messages };
        const wouldChange = !!bits && parse(original).slice(2)
          .some((row, i) => row.is_user !== (messages[i].type === 'human'));
        assert.equal(ByafHost.reorders(original), wouldChange, id);
        const [projected] = ByafHost.prepare(workspace(original)).scenarios;
        assert.equal(projected.messages.filter((m) => m.type === 'assistant').length, Number(wouldChange), id);
        const [header, opening, ...history] = parse(projected);
        assert.equal(header.chat_metadata.scenario, '{{user}} meets {{char}}.');
        assert.equal(opening.mes, 'Welcome, {{user}}.');
        if (length) assert.equal(opening.send_date, Date.parse(messages[0].type === 'human' ? start : end));
        assert.equal(history.length, length);
        for (const [i, row] of history.entries()) {
          assert.equal(row.is_user, messages[i].type === 'human', id);
          assert.equal(row.mes, row.is_user ? 'Ask ' + i : 'Turn ' + i + ' swipe 1', id);
          assert.equal(row.send_date, Date.parse(row.is_user ? start : end));
          if (!row.is_user) {
            assert.equal(row.swipe_id, i % 2 ? 0 : 1, id);
            assert.deepEqual(row.swipes, messages[i].outputs.map((o) => o.text), id);
          }
        }
      }
    }
  });
}
