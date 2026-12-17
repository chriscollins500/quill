import { readFile } from 'node:fs/promises';
import '../js/codec.js';
import '../js/card.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/package.js';

export async function reviewFixture() {
  const card = Cards.blank();
  const portrait = CardIO.clean(await readFile('assets/blank.png'));
  const other = CardIO.clean(await readFile('assets/lyra.png'));
  Object.assign(card.data, {
    name: 'Mira Quay',
    description: 'A lighthouse keeper.',
    personality: 'Patient.',
    first_mes: 'Have you seen the beacon?',
    scenario: 'Low tide.',
    creator: 'Aster',
    system_prompt: 'PRIVATE note',
    group_only_greetings: ['PRIVATE group opening'],
    creation_date: 0,
    modification_date: 0,
  });
  card.data.extensions.future_box = { enabled: false, count: 0, label: '', memo: 'PRIVATE extension' };
  const doc = { card, files: new Map(), portrait };
  const ws = Byaf.workspace(doc);
  const img = { path: 'images/alternate.png', label: 'Winter' };
  ws.character.images.push(img);
  ws.files.set(Byaf.imagePath(ws, img), other);
  const a = ws.scenarios[0],
    b = structuredClone(a);
  b.title = 'Night shift';
  b.narrative = 'PRIVATE second scenario';
  b.firstMessages[0].text = 'PRIVATE second greeting';
  b.backgroundImage = 'scenarios/mist.png';
  ws.scenarios.push(b);
  ws.manifest.scenarios.push('scenarios/night.json');
  ws.files.set(b.backgroundImage, other);
  ws.files.set('private/extra.txt', new TextEncoder().encode('PRIVATE file'));
  const stamp = '2026-01-01T01:01:01Z';
  const dates = { createdAt: stamp, updatedAt: stamp, activeTimestamp: stamp };
  a.messages = [
    { type: 'human', ...dates, text: 'PRIVATE human' },
    { type: 'ai', outputs: ['PRIVATE reply', 'PRIVATE swipe'].map((text) => ({ ...dates, text })) },
  ];
  return Byaf.apply(doc, ws);
}
