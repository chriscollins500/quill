import '../js/codec.js';
import '../js/card.js';
import '../js/yaml.js';
import '../js/legacy.js';
import '../js/upgrade.js';
import '../js/byaf.js';
import '../js/byaf-host.js';
import '../js/package.js';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { Problem, readInput, readPublic, writeOutput } from './exchange.mjs';

const { Cards, CardIO, CardCodec } = globalThis;
export const messageLimit = 8 * 1024 ** 2;
const formats = {
  png: ['.png', 'image/png'],
  json: ['.json', 'application/json'],
  v2: ['.json', 'application/json'],
  charx: ['.charx', 'application/zip'],
  byaf: ['.byaf', 'application/zip'],
  stbyaf: ['.byaf', 'application/zip'],
};
const data = {
  type: 'object',
  description: 'Fields inside card.data, including name. See card_schema for the complete field list.',
};
const from = {
  card: { type: 'object', description: 'Full card object. Choose either card or input.' },
  input: { type: 'string', description: 'Exact .json, .png, .charx, .byaf, .yaml or .yml filename in exchange/. No directories.' },
};
const patch = {
  type: 'object',
  description: 'JSON Merge Patch of card.data. Nested objects merge, arrays replace, null removes a key.',
};
const output = {
  type: 'string',
  description: 'New filename in exchange/. Must match format. Existing files are never replaced.',
};
const proofOptions = {
  dialect: {
    type: 'string', enum: ['American', 'British', 'Canadian', 'Australian', 'Indian'],
    default: 'American', description: 'English dialect for this request only.',
  },
  words: {
    type: 'array', maxItems: 500,
    items: { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' },
    description: 'Additional spellings to accept for this request, such as fictional place names. Each entry can use up to 64 UTF-16 code units.',
  },
};

function tool(name, description, properties, required = []) {
  return {
    name: 'card_' + name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: name !== 'export', destructiveHint: false, openWorldHint: false },
  };
}

export const tools = [
  tool('schema', 'Get the V3 card schema, blank template, formats and file rules.', {}),
  tool('create', 'Build a full V3 card and diagnostics from sparse data. Does not write files.', { data }, ['data']),
  tool('inspect', 'Preview a V3 upgrade. Return original diagnostics, field changes, conflicts and a normalized copy. Use card_export with the original input to retain media.', from),
  tool('validate', 'Check the original card before any defaults are applied. Returns valid, errors and warnings.', from),
  tool('proofread', 'Check a card for English spelling and grammar offline without editing it. Suggestions refer to normalized card fields, using UTF-16 offsets and exclusive end positions.', { ...from, ...proofOptions }),
  tool('edit', 'Patch the data of a card or file in memory. Use card_export with the same input and patch to retain artwork.', { ...from, patch }, ['patch']),
  tool('export', 'Write a new validated card. Choose exactly one source: input (preserves artwork), card, or data. A missing PNG portrait uses the blank artwork.', {
    ...from, data, patch,
    history: {type:'string', enum:['include','omit'],description:'Keep (default) or omit saved Backyard messages and swipes from BYAF and associated CHARX exports. Other files and fields stay intact.'},
    format: { type: 'string', enum: Object.keys(formats), description: 'png includes V2 + V3. json is V3, v2 is V2 JSON, charx is a V3 package. byaf preserves Backyard v1. stbyaf adapts dates, titles and placeholders for a fresh SillyTavern import. Both include any saved chat history.' },
    portrait: { type: 'string', description: 'Optional .png portrait in exchange/ for png, charx, byaf or stbyaf.' },
    output,
  }, ['format', 'output']),
];

// HTTP callers can stream the response instead of saving it, and inline small inputs.
export const routes = tools.map(({ name, description, inputSchema }) => {
  const action = name.slice(5);
  const schema = structuredClone(inputSchema);
  if (schema.properties.input) {
    schema.properties.sourceBase64 = { type: 'string', description: 'Use these bytes instead of reading input from exchange/. Supply input for its extension.' };
  }
  if (action === 'export') {
    schema.required = ['format'];
    schema.properties.portraitBase64 = { type: 'string', description: 'Inline PNG. Omit portrait when supplied.' };
  }
  return { method: action === 'schema' ? 'GET' : 'POST', path: '/api/v1/' + action, description, inputSchema: schema };
});

export function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parse(bytes) {
  try {
    return Cards.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Problem(400, 'Supply valid UTF-8 JSON within the supported limits.');
  }
}

function demand(condition, message) {
  if (!condition) throw new Problem(400, message);
}

function checkArgs(action, args, http) {
  const index = tools.findIndex(t => t.name === 'card_' + action);
  if (index < 0) throw new Problem(404, 'Unknown operation.');
  const { properties, required } = (http ? routes : tools)[index].inputSchema;
  demand(object(args), 'Supply a JSON object.');
  for (const key of required) demand(Object.hasOwn(args, key), 'Missing ' + key + '.');
  for (const [key, value] of Object.entries(args)) {
    demand(Object.hasOwn(properties, key), 'Unknown argument. Check the operation schema.');
    const field = properties[key];
    if (key === 'words') {
      demand(Array.isArray(value) && value.length <= field.maxItems && value.every(word =>
        typeof word === 'string' && word.length <= field.items.maxLength && word.trim().length),
        'Supply up to 500 nonblank words, each at most 64 UTF-16 code units.');
      continue;
    }
    demand(field.type === 'object' ? object(value) : typeof value === 'string' && value.length,
      'Expected a nonempty string or object matching ' + key + '.');
    demand(!field.enum || field.enum.includes(value), 'Choose a supported ' + key + '.');
  }
  if (properties.input) {
    demand([args.input, args.card, args.data].filter(Boolean).length === 1,
      'Choose exactly one source: input, card' + (properties.data ? ', or data.' : '.'));
  }
  if (args.sourceBase64) {
    demand(args.input && /^[^/\\]{1,128}\.(json|png|charx|byaf|ya?ml)$/i.test(args.input),
      'Set input to a filename ending in .json, .png, .charx, .byaf, .yaml or .yml for inline bytes.');
  }
  demand(!args.portrait || !args.portraitBase64, 'Choose one portrait source.');
  demand(!(args.portrait || args.portraitBase64) || ['png', 'charx', 'byaf', 'stbyaf'].includes(args.format),
    'Portraits require png, charx, byaf or stbyaf.');
}

function decode(text) {
  const bytes = Buffer.from(text, 'base64');
  demand(bytes.toString('base64') === text, 'Use standard padded base64 without a data URL prefix.');
  return bytes;
}

// RFC 7396 applied only to card.data. Own data properties never invoke inherited setters.
function merge(current, changes, patch = true) {
  if (!object(changes)) return changes;
  const result = object(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(changes)) {
    if (patch && value === null) delete result[key];
    else Object.defineProperty(result, key, {
      value: merge(Object.hasOwn(result, key) ? result[key] : undefined, value, patch),
      writable: true, enumerable: true, configurable: true,
    });
  }
  return result;
}

function diagnostics(raw) {
  const { errors, warnings } = Cards.validate(raw);
  return { valid: !errors.length, errors, warnings };
}

// The worker only needs its own source and the two bundled proofreading modules.
// No model endpoints, filesystem writes, bearer token or persistent dictionary.
const proofFiles = ['./proof-worker.mjs', '../js/harper.js', '../js/proof.js']
  .map(path => fileURLToPath(new URL(path, import.meta.url)));
async function proofread(card, { dialect = 'American', words = [] }, signal) {
  signal?.throwIfAborted();
  const unavailable = new Problem(503, 'Local proofreading unavailable. Check the bundled language files and Node.js permissions.');
  if (process.permission && !proofFiles.every(file => process.permission.has('fs.read', file))) throw unavailable;
  let worker, timer, onAbort;
  try {
    worker = new Worker(proofFiles[0], {
      env: {}, execArgv: ['--permission', ...proofFiles.map(path => '--allow-fs-read=' + path)],
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      stdout: true, stderr: true,
      workerData: { card, dialect, words },
    });
    // Keep engine diagnostics off the MCP JSON-RPC channel.
    worker.stdout.resume();
    worker.stderr.resume();
    return await new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => reject(new Problem(504, 'Proofreading exceeded 20 seconds. Try a shorter card.')), 20_000);
      worker.once('message', resolve);
      worker.once('error', () => reject(unavailable));
      worker.once('exit', () => reject(unavailable));
    });
  } catch (error) {
    if (signal?.aborted || error instanceof Problem) throw error;
    throw unavailable;
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    clearTimeout(timer);
    await worker?.terminate();
  }
}

async function load(args, validateOnly) {
  if (args.input) {
    const bytes = args.sourceBase64 ? decode(args.sourceBase64) : await readInput(args.input);
    if (!validateOnly) return CardIO.open(bytes, args.input);
    // Decode raw first, including files which would be repaired during normalization.
    switch (extname(args.input).toLowerCase()) {
      case '.png': {
        const { card: raw } = CardCodec.readPng(bytes);
        demand(raw, 'The PNG contains no character. Use portrait for plain artwork.');
        return { raw };
      }
      case '.byaf': return CardIO.open(bytes, args.input);
      case '.charx': return { raw: (await CardCodec.readCharx(bytes)).card };
      case '.yaml':
      case '.yml': return { raw: globalThis.LegacyYaml.parse(bytes) };
      default: return { raw: parse(bytes) };
    }
  }
  if (args.data) {
    const raw = Cards.blank();
    raw.data = merge(raw.data, args.data, false);
    return { raw, files: new Map() };
  }
  return { raw: args.card, files: new Map() };
}

let budget = 120;
let last = performance.now();
function throttle() {
  const now = performance.now();
  budget = Math.min(120, budget + (now - last) / 500);
  last = now;
  if (budget < 1) throw new Problem(429, 'Request limit reached. Retry in one second.');
  budget--;
}

export async function run(action, args, { signal, http = false } = {}) {
  throttle();
  checkArgs(action, args, http);
  if (action === 'schema') return {
    schema: Cards.schema, template: Cards.blank(), formats: Object.keys(formats),
    exchange: 'Use simple filenames in exchange/ under the project. Outputs must be new files.',
  };
  try {
    signal?.throwIfAborted();
    const source = await load(args, action === 'validate' ||
      (action === 'proofread' && !/\.png$/i.test(args.input ?? '')));
    const initial = diagnostics(source.raw);
    if (action === 'validate') return initial;
    // New data is strict. Existing cards can contain older SillyTavern spellings
    // (e.g. numeric strings) and missing fields which the shared importer repairs.
    if (args.data && !initial.valid) throw new Problem(422, initial.errors.join(' '));
    const original = source.card ?? Cards.normalize(source.raw);
    // Also allow proofreading unfinished drafts without a character name.
    if (action === 'proofread') return await proofread(original, args, signal);
    const card = args.patch ? { ...original, data: merge(original.data, args.patch) } : original;
    const report = action === 'inspect' ? initial : diagnostics(card);
    if (action !== 'inspect') {
      if (!report.valid) throw new Problem(422, report.errors.join(' '));
      if (!initial.valid) report.warnings.unshift('Imported with repairs. Use validate to review the original.');
    }
    CardIO.replaceCard(source, card);
    if (action !== 'export') {
      if (action === 'inspect') report.upgrade = globalThis.Upgrade.inspect(source.raw, card);
      if (action === 'inspect' && Byaf.is(source)) {
        report.backyard = Byaf.summary(source);
        report.warnings.push(...Byaf.transferNotes(card));
      }
      return { card, ...report, hasPortrait: !!source.portrait, fileCount: source.files.size };
    }
    signal?.throwIfAborted();
    let { portrait, files } = source;
    const replacePortrait = !!(args.portrait || args.portraitBase64);
    if (replacePortrait) {
      portrait = args.portraitBase64 ? decode(args.portraitBase64) : await readInput(args.portrait, '.png');
      // Never import another card's text or legacy attachments as replacement artwork.
      portrait = CardIO.clean(portrait);
    }
    const needsCover = args.format === 'png' ||
      (args.format === 'charx' && CardIO.mainOf(card.data.assets)?.uri === 'ccdefault:');
    if (needsCover && !portrait) portrait = await readPublic('/assets/blank.png');
    report.warnings.push(...Cards.exportNotes(card, args.format));
    if (['byaf','stbyaf'].includes(args.format)) report.warnings.push(...Byaf.transferNotes(card));
    if (Byaf.is(source)) report.warnings.push(args.history==='omit'?'Saved conversations omitted. Review other fields and files before sharing.':'Includes saved Backyard chats and swipes. Review before sharing.');
    if (args.format === 'stbyaf') report.warnings.push('Import as a new character in SillyTavern. Replacement skips scenario chats.');
    const bytes = await CardIO.export({ card, portrait, files, replacePortrait }, args.format, {history:args.history});
    const [extension, type] = formats[args.format];
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (!args.output) return { bytes, type, extension, sha256 };
    await writeOutput(args.output, extension, bytes, signal);
    return { output: args.output, size: bytes.length, sha256, format: args.format, warnings: report.warnings };
  } catch (err) {
    // Filesystem errors include absolute paths. Map those in the transport, never quote them.
    if (err instanceof Problem || err.code || signal?.aborted) throw err;
    throw new Problem(422, String(err.message || 'Invalid card.').slice(0, 512));
  }
}
