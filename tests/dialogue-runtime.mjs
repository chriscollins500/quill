// Use the installed unmodified browser modules in the same isolated harness as the prompt tests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { withSession } from './session.mjs';
import '../js/dialogue.js';
const scenes = Dialogue.parse(
  'You: Why now?\nMira: *Smiles.*\nBecause you asked, {{user}}.\n<START>\nMira: Another day?\nYou: Yes!\nMira: Deal.',
  { name: 'Mira' }
);
const formatted = Dialogue.format(scenes);
const expected = [
  [
    ['example_user', 'Why now?'],
    ['example_assistant', '*Smiles.*\nBecause you asked, Ari.'],
  ],
  [
    ['example_assistant', 'Another day?'],
    ['example_user', 'Yes!'],
    ['example_assistant', 'Deal.'],
  ],
];
await withSession(async (page) => {
  const variants = await page.evaluate(async (text) => {
    const a = await import('/script.js');
    const b = await import('/scripts/openai.js');
    a.setUserName('Ari', { toastPersonaNameChange: false });
    a.setCharacterName('Mira');
    function consume(examples) {
      const blocks = a.parseMesExamples(a.substituteParams(examples), true);
      return blocks.map((block) => b.parseExampleIntoIndividual(block).map((m) => [m.name, m.content]));
    }
    return [
      consume(text),
      consume(text.replace('\n<START>\n', '\n')),
      consume(text.replace('{{char}}:', '{{user}}:')),
      consume(text.replace('Because', '<start>Because')),
    ];
  }, formatted);
  assert.deepEqual(variants[0], expected);
  for (const mutation of variants.slice(1)) assert.notDeepEqual(mutation, expected);
  assert.equal(variants[1].length, 1);
  assert.equal(variants[2][0].length, 1);
  assert.equal(variants[3].length, 3);
  console.log(
    'PASS native example parser and macro substitution, 2 scenes and 5 messages, 3 detected mutations. dialogue.js',
    createHash('sha256')
      .update(readFileSync(new URL('../js/dialogue.js', import.meta.url)))
      .digest('hex')
  );
});
