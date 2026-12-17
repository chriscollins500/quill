// Produce a new, uniquely named example for testing without replacing a prior release.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import '../js/card.js';
import '../js/codec.js';
import '../js/package.js';
import '../js/sample.js';
const card=exampleCard();
const portrait=await readFile('assets/lyra.png');
const bytes=await CardIO.export({card,portrait},'png');
const file='examples/Lyra Vale v'+card.data.character_version+'.png';
await writeFile(file,bytes,{flag:'wx'});
console.log(file,createHash('sha256').update(bytes).digest('hex'));
