import { parentPort, workerData } from 'node:worker_threads';
import '../js/harper.js';
import '../js/proof.js';

if (!process.permission || ['net', 'fs.write', 'child', 'worker'].some(scope => process.permission.has(scope))) {
  throw new Error('Proofreading requires a restricted local worker.');
}
const { card, dialect, words } = workerData;
const { issues, checked, truncated } = await globalThis.Proof.review(card, { dialect, words });
parentPort.postMessage({ issues, checked, truncated });
