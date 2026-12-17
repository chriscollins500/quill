import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, realpath, lstat, unlink, link, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { makeServer } from '../server.mjs';
import { readPublic } from '../lib/exchange.mjs';
import { run } from '../lib/automation.mjs';

const { CardCodec, Cards } = globalThis;
const secret = randomBytes(32).toString('hex');
const server = makeServer(secret);
const root = await realpath(join(import.meta.dirname, '..'));
const exchange = join(root, 'exchange');
const unique = 'Test-' + randomUUID();
const outputs = new Map();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const auth = { authorization: 'Bearer ' + secret };
let address;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  address = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  server.close();
  await once(server, 'close');
  // Only retire the exact test outputs after all handles and workers have closed.
  for (const [name, hash] of outputs) {
    assert(name.startsWith(unique));
    const path = join(exchange, name);
    assert.equal(await realpath(path), path);
    const stat = await lstat(path);
    assert(stat.isFile() && stat.nlink === 1);
    assert.equal(digest(await readFile(path)), hash);
    await unlink(path);
    await assert.rejects(lstat(path), { code: 'ENOENT' });
  }
});

function post(action, data, headers = auth) {
  return fetch(address + '/api/v1/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof data === 'string' ? data : JSON.stringify(data),
  });
}

const sample = {
  name: 'Nia 云', description: 'Cartographer',
  first_mes: 'Hello, {{user}}', tags: ['one', 'two'],
  extensions: { talkativeness: 0, custom: { keep: null, foo: true } },
};
const patched = { tags: ['three'], extensions: { custom: { foo: null, bar: 11 } } };

test('HTTP only serves editor files publicly and verifies the caller before exposing data or writing', async () => {
  assert.throws(() => makeServer('weak'));
  assert.throws(() => makeServer());
  const publicFile = await fetch(address + '/js/card.js');
  assert.equal(publicFile.status, 200);
  assert.deepEqual(Buffer.from(await publicFile.arrayBuffer()), await readFile(join(root, 'js/card.js')));
  assert.match(publicFile.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const path of ['/server.mjs', '/lib/exchange.mjs', '/exchange/a.json', '/assets/private.json', '/.git/config']) {
    assert.equal((await fetch(address + path)).status, 404);
  }
  for (const action of ['tools', 'schema', 'openapi.json']) {
    assert.equal((await fetch(address + '/api/v1/' + action)).status, 401);
    const invalid = { authorization: 'Bearer ' + '0'.repeat(secret.length) };
    assert.equal((await fetch(address + '/api/v1/' + action, { headers: invalid })).status, 401,
      'Incorrect token of the right length must not authorize a request');
    assert.equal((await fetch(address + '/api/v1/' + action, { headers: auth })).status, 200);
  }
  const output = unique + '-denied.json';
  const args = { data: sample, format: 'json', output };
  for (const [headers, status] of [
    [{}, 401], [{ authorization: 'Bearer ' + '0'.repeat(secret.length) }, 401],
    [{ ...auth, origin: 'https://other.invalid' }, 403], [{ ...auth, origin: 'null' }, 403],
    [{ ...auth, 'sec-fetch-site': 'cross-site' }, 403], [{ ...auth, 'content-type': 'text/plain' }, 415],
  ]) {
    const response = await post('export', args, headers);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  const badHost = request(address + '/api/v1/export', { method: 'POST', headers: {
    ...auth, Host: 'other.invalid', 'content-type': 'application/json',
  } });
  const got = once(badHost, 'response');
  badHost.end(JSON.stringify(args));
  const [response] = await got;
  assert.equal(response.statusCode, 403);
  response.resume();
  await assert.rejects(lstat(join(exchange, output)), { code: 'ENOENT' });
});

test('YAML legacy upgrades use the same authenticated input boundary and write only supported formats',async()=>{
  const args={input:'poet.yml',sourceBase64:Buffer.from('name: Ada\ncontext: A poet\ngreeting: Hello\n').toString('base64')};
  const inspected=await (await post('inspect',args)).json();
  assert.equal(inspected.upgrade.label,'Legacy YAML');
  assert.equal(inspected.card.data.first_mes,'Hello');
  assert.equal(inspected.card.data.description,'A poet');
  assert.equal((await post('export',{...args,format:'json',output:unique+'-forbidden.yml'})).status,400);
  assert.equal((await post('inspect',{input:'../poet.yaml'})).status,400);
  assert.equal((await post('inspect',{...args,sourceBase64:Buffer.from('name: Ada\nname: conflict').toString('base64')})).status,422);
  const data=await (await post('export',{...args,format:'json'})).json();
  assert.equal(data.spec,'chara_card_v3');
  assert.equal(data.data.description,'A poet');
});

test('authenticated OpenAPI and HTTP catalog agree on all action names and methods', async () => {
  const get = path => fetch(address + '/api/v1/' + path, { headers: auth }).then(r => r.json());
  const [{ routes }, spec] = await Promise.all([get('tools'), get('openapi.json')]);
  assert.equal(spec.openapi, '3.2.1');
  assert.deepEqual(spec.security, [{ localToken: [] }]);
  assert.deepEqual(spec.components.schemas.Card, Cards.schema);
  const proof = spec.paths['/api/v1/proofread'].post;
  assert.equal(proof.requestBody.content['application/json'].schema.properties.words.maxItems, 500);
  assert.equal(proof.responses[200].content['application/json'].schema.properties.issues.maxItems, 100);
  assert(!JSON.stringify(spec).includes(secret));
  for (const { method, path } of routes) {
    const operation = spec.paths[path][method.toLowerCase()];
    assert.equal(operation.operationId, 'card_' + path.split('/').at(-1));
    assert(operation.responses[200]);
    if (method === 'POST') assert(operation.requestBody.required);
  }
});

test('the CLI serves the editor and honors the configured token without echoing it', { timeout: 12000 }, async t => {
  const child = spawn(process.execPath, [join(root, 'server.mjs')], {
    windowsHide: true, stdio: 'pipe', env: { ...process.env, PORT: '0', ST_CARD_TOKEN: secret },
  });
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(async () => {
    child.kill();
    await exit;
  });
  const startup = (await lines.next()).value;
  assert.match(startup, /^Editor +http:\/\/127\.0\.0\.1:\d+\/$/);
  const url = startup.split(' ').at(-1);
  assert(!(await lines.next()).value.includes(secret));
  assert(!(await lines.next()).value.includes(secret));
  assert.match(await (await fetch(url)).text(), /<title>Quill/);
  assert.equal((await fetch(url + 'api/v1/schema', { headers: auth })).status, 200);
});

test('HTTP distinguishes raw validation from normalized import, strict create and nested edits', async () => {
  const created = await (await post('create', { data: sample })).json();
  assert.equal(created.valid, true);
  assert.equal(created.card.data.extensions.talkativeness, 0);
  const edited = await (await post('edit', { card: created.card, patch: patched })).json();
  assert.deepEqual(edited.card.data.tags, ['three']);
  assert.deepEqual(edited.card.data.extensions.custom, { keep: null, bar: 11 });
  const legacy = {
    spec: 'chara_card_v3', spec_version: '3.0',
    data: { name: 'Old', extensions: { talkativeness: '0.4' } },
  };
  const raw = await (await post('validate', { card: legacy })).json();
  assert.equal(raw.valid, false);
  const imported = await (await post('inspect', { card: legacy })).json();
  assert.equal(imported.valid, false);
  assert.equal(imported.card.data.extensions.talkativeness, 0.4);
  assert.equal(imported.upgrade.legacy, true);
  assert(imported.upgrade.changes.length);
  const repaired = await (await post('export', { card: legacy, format: 'json' })).json();
  assert.deepEqual(Cards.validate(repaired).errors, []);
  assert.equal((await post('edit', { card: created.card, patch: { tags: 'one' } })).status, 422);
  assert.equal((await post('create', { data: { name: 'A', tags: 'one' } })).status, 422);
  assert.equal((await post('create', { data: sample, unknown: false })).status, 400);
  assert.equal((await post('create', '{"data":{"__proto__":{}}}')).status, 400);
  assert.equal((await post('inspect', { input: 'A.json', card: created.card })).status, 400);
  assert.equal((await post('inspect', '{')).status, 400);
  assert.equal((await post('inspect', ' '.repeat(8 * 1024 ** 2 + 1))).status, 413);
});

test('HTTP produces real dual PNG, CHARX, V3 and V2 bytes with matching digests and reimports each', async () => {
  for (const format of ['png', 'charx', 'json', 'v2']) {
    const opts = { data: sample, format, patch: patched };
    if (format === 'charx') opts.portraitBase64 = (await readPublic('/assets/blank.png')).toString('base64');
    const response = await post('export', opts);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, 200, response.status === 200 ? '' : bytes.toString());
    assert.equal(response.headers.get('x-card-sha256'), digest(bytes));
    if (format === 'png') {
      assert.equal(CardCodec.readPng(bytes).keyword, 'ccv3');
      assert(bytes.includes(Buffer.from('tEXtchara\0')));
    } else if (format === 'charx') {
      assert((await CardCodec.readCharx(bytes)).files.has('assets/icon/images/main.png'));
    } else assert.equal(JSON.parse(bytes).spec_version, format === 'json' ? '3.0' : '2.0');
    const args = { input: 'card.' + (format === 'v2' ? 'json' : format), sourceBase64: bytes.toString('base64') };
    const imported = await (await post('inspect', args)).json();
    assert.equal(imported.card.data.name, sample.name);
    assert.deepEqual(imported.card.data.tags, patched.tags);
    assert.equal((await (await post('validate', args)).json()).valid, true);
  }
});

test('HTTP BYAF preserves V3 content and scenes through an inline edit and rejects unsafe paths',async()=>{
  const data={...sample,scenario:'North',alternate_greetings:['South'],group_only_greetings:['Together']};
  const response=await post('export',{data,format:'byaf',portraitBase64:(await readPublic('/assets/blank.png')).toString('base64')});
  const source=Buffer.from(await response.arrayBuffer());
  assert.equal(response.status,200,response.ok?'':source.toString());
  assert.equal(digest(source),response.headers.get('x-card-sha256'));
  const args={input:'a.byaf',sourceBase64:source.toString('base64')};
  const preview=await (await post('inspect',args)).json();
  assert.equal(preview.upgrade.label,'Backyard BYAF v1');
  assert.equal(preview.backyard.scenarios.length,2);
  assert.equal(preview.hasPortrait,true);
  assert.equal((await (await post('validate',args)).json()).valid,true);
  assert.equal((await post('export',{...args,format:'json'})).status,422);
  assert.equal((await post('inspect',{...args,input:'../a.byaf'})).status,400);
  assert.equal((await post('export',{...args,format:'byaf',output:unique+'-wrong.png'})).status,400);
  const updated=await post('export',{...args,patch:{scenario:'West'},format:'stbyaf'});
  assert.equal(updated.status,200);
  const doc=await CardIO.open(new Uint8Array(await updated.arrayBuffer()),'test.byaf');
  assert.equal(Byaf.workspace(doc).scenarios[0].narrative,'West');
  assert.equal(Byaf.workspace(doc).scenarios[1].narrative,'North');
  assert.deepEqual(doc.card.data.group_only_greetings,['Together']);
});

test('HTTP imports the installed SillyTavern sample and exports a native-readable PNG after repairs', async t => {
  const home = process.env.SILLYTAVERN_ROOT;
  if (!home) return t.skip('Set SILLYTAVERN_ROOT to verify the native sample.');
  let bytes;
  try {
    bytes = await readFile(join(home, 'default/content/default_Seraphina.png'));
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Set SILLYTAVERN_ROOT to verify the native sample.');
    throw error;
  }
  const { pathToFileURL } = await import('node:url');
  const native = await import(pathToFileURL(join(home, 'src/character-card-parser.js')));
  const args = { input: 'Seraphina.png', sourceBase64: bytes.toString('base64') };
  const exported = await post('export', { ...args, format: 'png' });
  assert.equal(exported.status, 200);
  const original = JSON.parse(native.read(bytes));
  const received = JSON.parse(native.read(Buffer.from(await exported.arrayBuffer())));
  assert.equal(received.data.name, original.data.name);
  assert.equal(received.data.first_mes, original.data.first_mes);
  assert.equal(received.data.character_book?.entries.length, original.data.character_book?.entries.length);
  assert.deepEqual(Cards.validate(received).errors, []);
});

test('inline JSON icons and interrupted exchange publications have explicit behavior', async () => {
  const png = await readPublic('/assets/blank.png');
  const inline = { ...sample, assets: [
    { name: 'main', type: 'icon', ext: 'png', uri: 'data:image/png;base64,' + png.toString('base64') },
  ] };
  const created = await (await post('create', { data: inline })).json();
  assert.equal(created.hasPortrait, true);
  const output = unique + '-recovery.json';
  const receipt = await (await post('export', { data: sample, output, format: 'json' })).json();
  outputs.set(output, receipt.sha256);
  const marker = output + '.pending';
  const bytes = Buffer.from('incomplete');
  await writeFile(join(exchange, marker), bytes, { flag: 'wx' });
  outputs.set(marker, digest(bytes));
  assert.equal((await post('inspect', { input: output })).status, 409);
  assert.equal((await post('export', { data: sample, output, format: 'json' })).status, 409);
});

test('HTTP denies aliases, traversal and overwrite including concurrent duplicate names', async () => {
  for (const name of ['../x.json', 'a\\x.json', 'C:x.json', 'con.json', 'prn.any.json', 'x.txt', 'x.json:alt']) {
    assert.equal((await post('inspect', { input: name })).status, 400);
    assert.equal((await post('export', { data: sample, output: name, format: 'json' })).status, 400);
  }
  const output = unique + '-card.json';
  const args = { data: sample, output, format: 'json' };
  const requests = await Promise.all([post('export', args), post('export', args)]);
  assert(requests.some(r => r.ok), 'Could not publish either candidate, HTTP ' + requests.map(r => r.status));
  const success = await requests.find(r => r.ok).json();
  outputs.set(output, success.sha256);
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 409]);
  const path = join(exchange, output);
  assert.equal(success.sha256, digest(await readFile(path)));
  assert.equal((await post('export', { ...args, data: { name: 'Other' } })).status, 409);
  assert.equal((await fetch(address + '/exchange/' + output)).status, 404);
  assert.equal((await (await post('inspect', { input: output })).json()).card.data.name, sample.name);
});

test('HTTP rejects every link to the same artifact', async t => {
  const output = unique + '-original.json';
  const success = await (await post('export', { output, data: sample, format: 'json' })).json();
  outputs.set(output, success.sha256);
  const path = join(exchange, output);
  const alias = unique + '-link.json';
  const linked = join(exchange, alias);
  try {
    await link(path, linked);
  } catch (err) {
    if (err.code === 'EPERM') return t.skip('The filesystem sandbox blocks creation of hard-link fixtures.');
    throw err;
  }
  try {
    assert.equal((await post('inspect', { input: alias })).status, 403);
    assert.equal((await post('inspect', { input: output })).status, 403);
  } finally {
    assert.equal(await realpath(linked), linked);
    const stats = await lstat(linked);
    assert(stats.isFile() && stats.nlink === 2 && (await lstat(path)).ino === stats.ino);
    assert.equal(digest(await readFile(linked)), success.sha256);
    await unlink(linked);
  }
  assert.equal((await (await post('inspect', { input: output })).json()).card.data.name, sample.name);
});

function stdio(t) {
  const child = spawn(process.execPath, [join(root, 'mcp.mjs')], { windowsHide: true, stdio: 'pipe' });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const exit = once(child, 'exit');
  let stderr = '';
  child.stderr.on('data', bytes => { stderr += bytes; });
  t.after(async () => {
    child.stdin.end();
    assert.equal((await exit)[0], 0, stderr);
    assert.equal(stderr, '');
    assert((await lines.next()).done, 'unexpected extra stdout');
  });
  return {
    send(...values) {
      child.stdin.write(values.map(v => typeof v === 'string' ? v : JSON.stringify(v)).join('\n') + '\n');
    },
    async receive(id) {
      const next = await lines.next();
      assert(!next.done, stderr);
      const message = JSON.parse(next.value);
      assert.equal(message.jsonrpc, '2.0');
      assert.equal(message.id, id);
      return message;
    },
  };
}

const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });

const story = {
  name: 'Dana', description: '🌙 {{char}} is a cartogapher. She walk to Lurvareth.',
  first_mes: 'Hello, {{user}}.', alternate_greetings: ['I have a speling book.'],
};

function verifyReview(report, accepted = false) {
  const { issues, checked, truncated } = report;
  assert.equal(truncated, false);
  assert(checked >= 3);
  assert(issues.some(i => i.original === 'cartogapher' && i.replacements.includes('cartographer')));
  assert(issues.some(i => i.original === 'walk' && i.replacements.includes('walks')));
  assert(issues.some(i => i.path[1] === 'alternate_greetings' && i.path[2] === 0 && i.original === 'speling'));
  assert.equal(issues.some(i => i.original === 'Lurvareth'), !accepted);
  for (const issue of issues) {
    assert.equal(issue.path[0], 'data');
    const source = issue.path.reduce((value, key) => value[key], { data: story });
    assert.equal(source.slice(issue.start, issue.end), issue.original);
    assert.doesNotMatch(issue.original, /[{}]|char|user/);
  }
}

test('HTTP reviews UTF-16 text, protects macros, and accepts new spellings only for one request', { timeout: 45_000 }, async () => {
  const card = Cards.normalize(story);
  const args = { input: 'story.json', sourceBase64: Buffer.from(JSON.stringify(card)).toString('base64') };
  const response = await post('proofread', { ...args, dialect: 'American', words: ['Lurvareth'] });
  assert.equal(response.status, 200, response.ok ? '' : await response.text());
  verifyReview(await response.json(), true);
  const draft = structuredClone(card);
  draft.data.name = '';
  verifyReview(await (await post('proofread', { card: draft })).json());
});

test('proofreading rejects unauthorized readers, invalid options and output arguments without writes', async () => {
  const card = Cards.normalize(story);
  assert.equal((await post('proofread', { card }, {})).status, 401);
  assert.equal((await post('proofread', { card }, { ...auth, origin: 'https://other.invalid' })).status, 403);
  const output = unique + '-proof.json';
  for (const args of [
    {}, { input: '../story.png' }, { card, input: 'story.json' }, { card, output }, { card, patch: {} },
    { card, dialect: 'invalid' }, { card, words: 1 }, { card, words: [1] }, { card, words: ['  '] },
    { card, words: Array(501).fill('extra') }, { card, words: ['z'.repeat(65)] }, { card, words: ['🌙'.repeat(33)] },
  ]) {
    assert.equal((await post('proofread', args)).status, 400);
  }
  await assert.rejects(lstat(join(exchange, output)), { code: 'ENOENT' });
});

test('HTTP proofreading reports skipped fields and accepts the dictionary limit', async () => {
  const card = Cards.normalize({ name: 'A', description: 'a'.repeat(16_385) });
  const response = await post('proofread', { card, dialect: 'Canadian', words: Array(500).fill('x'.repeat(64)) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { checked: 0, truncated: true, issues: [] });
});

test('aborting during a real proofread joins its worker before returning', { timeout: 10_000 }, async () => {
  const abort = new AbortController();
  const started = once(process, 'worker');
  const result = run('proofread', { card: Cards.normalize(story) }, { signal: abort.signal });
  const [worker] = await started;
  await once(worker, 'online');
  assert.equal(worker.resourceLimits.maxOldGenerationSizeMb, 256);
  abort.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(worker.threadId, -1);
});

test('the proofreading deadline terminates a live worker after 20 seconds', { timeout: 10_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = once(process, 'worker');
  const result = run('proofread', { card: Cards.normalize(story) });
  const [worker] = await started;
  await once(worker, 'online');
  t.mock.timers.tick(20_000);
  await assert.rejects(result, { status: 504 });
  assert.equal(worker.threadId, -1);
});

test('MCP reads a PNG for proofreading without changing its bytes', { timeout: 30_000 }, async t => {
  const output = unique + '-review.png';
  const receipt = await (await post('export', { data: story, output, format: 'png' })).json();
  outputs.set(output, receipt.sha256);
  const client = stdio(t);
  client.send(rpc(1, 'tools/call', { _meta: meta, name: 'card_proofread', arguments: { input: output } }));
  const { result } = await client.receive(1);
  assert(!result.isError, result.content[0].text);
  verifyReview(result.structuredContent);
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  assert.equal(digest(await readFile(join(exchange, output))), receipt.sha256);
});

test('modern MCP client discovers, creates, exports and reads real PNG through stdio', { timeout: 15000 }, async t => {
  const client = stdio(t);
  const call = async (id, method, params = {}) => {
    client.send(rpc(id, method, { _meta: meta, ...params }));
    const result = (await client.receive(id)).result;
    assert.equal(result.resultType, 'complete');
    assert(result._meta['io.modelcontextprotocol/serverInfo'].name);
    return result;
  };
  assert((await call(1, 'server/discover')).supportedVersions.includes('2026-07-28'));
  const listed = (await call(2, 'tools/list')).tools;
  assert.equal(listed.length, 7);
  assert(listed.find(item => item.name === 'card_proofread').annotations.readOnlyHint);
  assert.deepEqual(listed.filter(x => !x.annotations.readOnlyHint).map(x => x.name), ['card_export']);
  const created = await call(3, 'tools/call', { name: 'card_create', arguments: { data: sample } });
  assert.deepEqual(created.structuredContent, JSON.parse(created.content[0].text));
  const output = unique + '-mcp.png';
  const args = { card: created.structuredContent.card, output, format: 'png' };
  const exported = await call(4, 'tools/call', { name: 'card_export', arguments: args });
  assert(!exported.isError, exported.content[0].text);
  outputs.set(output, exported.structuredContent.sha256);
  const imported = await call(5, 'tools/call', { name: 'card_inspect', arguments: { input: output } });
  assert(imported.structuredContent.hasPortrait);
  assert.equal(typeof imported.structuredContent.upgrade.legacy, 'boolean');
  const upgraded = await call(25, 'tools/call', { name: 'card_inspect', arguments: { card: { char_name: 'Sol', char_greeting: 'Welcome' } } });
  assert.equal(upgraded.structuredContent.upgrade.legacy, true);
  assert.equal(upgraded.structuredContent.card.data.first_mes, 'Welcome');
  const yamlName = unique+'-poet.yaml';
  const text = Buffer.from('name: Ada\ncontext: A poet\ngreeting: Hello\n');
  await writeFile(join(exchange,yamlName),text,{flag:'wx'});
  outputs.set(yamlName,digest(text));
  const preview = await call(26,'tools/call',{name:'card_inspect',arguments:{input:yamlName}});
  assert.equal(preview.structuredContent.upgrade.label,'Legacy YAML');
  assert.equal(preview.structuredContent.card.data.description,'A poet');
  let prior=output;
  for(const [i,format] of ['byaf','charx','stbyaf'].entries()){
    const file=unique+'-'+format+(format==='charx'?'.charx':'.byaf');
    const receipt=await call(30+2*i,'tools/call',{name:'card_export',arguments:{input:prior,output:file,format}});
    assert(!receipt.isError, receipt.content[0].text);
    outputs.set(file,receipt.structuredContent.sha256);
    const opened=await call(31+2*i,'tools/call',{name:'card_inspect',arguments:{input:file}});
    assert(!opened.isError, opened.content[0].text);
    assert.equal(opened.structuredContent.backyard.scenarios.length,1);
    assert.equal(opened.structuredContent.hasPortrait,true);
    assert.deepEqual(opened.structuredContent.card.data.extensions.custom,sample.extensions.custom);
    prior=file;
  }
  assert.equal(imported.structuredContent.card.data.name, sample.name);
  assert((await call(6, 'tools/call', { name: 'card_export', arguments: args })).isError);
  assert((await call(7, 'tools/call', { name: 'card_inspect', arguments: { input: '../private.json' } })).isError);
});

test('MCP rejects unsupported versions and bad frames, respects cancellation and recovers', { timeout: 15000 }, async t => {
  const client = stdio(t);
  client.send('{', rpc(1, 'tools/list', {}), rpc(2, 'tools/list', {
    _meta: { ...meta, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' },
  }), rpc(3, 'tools/call', { _meta: meta, name: 'not_a_tool' }));
  assert.equal((await client.receive(null)).error.code, -32700);
  assert.equal((await client.receive(1)).error.code, -32602);
  assert.equal((await client.receive(2)).error.code, -32022);
  assert.equal((await client.receive(3)).error.code, -32602);
  const output = unique + '-cancel.json';
  client.send(
    rpc(4, 'tools/call', { _meta: meta, name: 'card_export', arguments: { data: sample, format: 'json', output } }),
    rpc(undefined, 'notifications/cancelled', { requestId: 4 }),
    rpc(5, 'ping', { _meta: meta }),
  );
  assert.equal((await client.receive(5)).result.resultType, 'complete');
  client.send(' '.repeat(8 * 1024 ** 2 + 1), rpc(6, 'ping', { _meta: meta }));
  assert.equal((await client.receive(null)).error.code, -32600);
  assert.equal((await client.receive(6)).result.resultType, 'complete');
  await assert.rejects(lstat(join(exchange, output)), { code: 'ENOENT' });
});

test('legacy MCP initialization, capability negotiation and tools/list interoperate', { timeout: 15000 }, async t => {
  const client = stdio(t);
  client.send(rpc(1, 'initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' },
  }));
  const init = (await client.receive(1)).result;
  assert.equal(init.protocolVersion, '2025-11-25');
  assert.deepEqual(init.capabilities.tools, {});
  client.send(rpc(undefined, 'notifications/initialized'), rpc(2, 'tools/list'));
  assert.equal((await client.receive(2)).result.tools.length, 7);
  client.send(rpc(3, 'tools/call', { name: 'card_schema' }));
  assert.deepEqual((await client.receive(3)).result.structuredContent.schema, Cards.schema);
});
