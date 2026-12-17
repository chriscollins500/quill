// Browser-backed draft acceptance tests. All state belongs to a temporary
// Playwright context. Loopback responses are fulfilled in-process.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwright = process.env.PLAYWRIGHT_PATH || 'playwright';
const { chromium } = require(playwright);
const source = new URL('../js/storage.js', import.meta.url);
const script = readFileSync(source);
const origin = 'http://127.0.0.1:32199';
const quotaOrigin = 'http://127.0.0.1:32200';
const browsers = [process.env.BROWSER_PATH].filter(Boolean);
assert(browsers.length, 'Set BROWSER_PATH to an installed Chromium browser.');
console.log('storage.js SHA-256', createHash('sha256').update(script).digest('hex'));

async function accept(context) {
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (![origin, quotaOrigin].includes(target.origin)) return route.abort();
    if (target.pathname === '/storage.js') {
      return route.fulfill({ contentType: 'text/javascript', body: script });
    }
    if (target.pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="./storage.js"></script>' });
    }
    return route.abort();
  });

  // Observe actual writes, and optionally inject a synchronous late failure.
  await context.addInitScript(() => {
    window.writes = [];
    for (const action of ['add', 'put', 'delete']) {
      const method = IDBObjectStore.prototype[action];
      IDBObjectStore.prototype[action] = function (...args) {
        window.writes.push(this.name);
        if (this.name === window.failAt) throw new Error('Injected late failure');
        return method.apply(this, args);
      };
    }
    window.make = name => ({
      id: crypto.randomUUID(), rev: 0,
      card: { spec: 'chara_card_v3', spec_version: '3.0', data: { name, extensions: { fav: true } } },
      portrait: Uint8Array.of(7, 42, 21).subarray(1),
      files: new Map([['images/雪.png', new Uint8Array(2 * 1024 * 1024)]]),
    });
  });
  const a = await context.newPage();
  const b = await context.newPage();
  await Promise.all([a.goto(origin), b.goto(origin)]);
  await Promise.all([a, b].map(page => page.evaluate(() => Promise.all([Drafts.init(), Drafts.init()]))));
  assert.deepEqual(await a.evaluate(() => Drafts.list()), []);
  assert.equal(await a.evaluate(() => Drafts.read('unknown')), null);

  const first = await a.evaluate(async () => {
    const item = make('River 月');
    const promise = Drafts.save(item);
    // The caller resumes editing before the first hash completes.
    item.card.data.name = 'unsaved';
    item.portrait[0] = 1;
    item.files.values().next().value[0] = 1;
    return promise;
  });
  assert.deepEqual(first, { id: first.id, rev: 1, conflict: false });
  const rows = await b.evaluate(() => Drafts.list());
  assert.deepEqual(rows, [{ id: first.id, name: 'River 月', modified: rows[0].modified, rev: 1, fav: true }]);
  const second = await b.evaluate(async id => {
    const draft = await Drafts.read(id);
    const media = [draft.card.data.name, [...draft.portrait], draft.portrait.buffer.byteLength,
      draft.files.get('images/雪.png')[0]];
    draft.card.data.name = 'Moon';
    draft.card.data.extensions.fav = false;
    const saved = await Drafts.save(draft);
    return { media, saved, writes: window.writes };
  }, first.id);
  assert.deepEqual(second.media, ['River 月', [42, 21], 2, 0]);
  assert.deepEqual(second.saved, { id: first.id, rev: 2, conflict: false });
  assert.deepEqual(second.writes, ['summaries', 'cards']);
  await b.reload();
  assert.equal((await b.evaluate(() => Drafts.list()))[0].fav, false);
  console.log('  PASS snapshots, reload, lightweight summaries and text-only edits');

  // Both tabs start from rev 2. The reference transition accepts either order,
  // but exactly one writer must advance the original to 3 and the other must fork.
  await Promise.all([a, b].map(page => page.evaluate(async id => {
    window.pending = await Drafts.read(id);
  }, first.id)));
  const contenders = ['A', 'B'];
  const race = await Promise.all([a, b].map((page, i) => page.evaluate(async name => {
    const draft = window.pending;
    draft.card.data.name = name;
    draft.portrait[0] = name.charCodeAt(0);
    draft.files.get('images/雪.png')[0] = name.charCodeAt(0);
    return Drafts.save(draft);
  }, contenders[i])));
  const winner = race.findIndex(row => !row.conflict);
  assert.notEqual(winner, -1);
  assert.deepEqual(race[winner], { id: first.id, rev: 3, conflict: false });
  const loser = race[1 - winner];
  assert.notEqual(loser.id, first.id);
  assert.deepEqual(loser, { id: loser.id, rev: 1, conflict: true });
  const current = await a.evaluate(() => Drafts.list());
  assert.deepEqual(current.map(row => row.id), [loser.id, first.id]);
  assert(current[0].modified > current[1].modified);
  for (const [i, result] of race.entries()) {
    const saved = await a.evaluate(async id => {
      const draft = await Drafts.read(id);
      return [draft.card.data.name, draft.portrait[0], draft.files.get('images/雪.png')[0]];
    }, result.id);
    const code = contenders[i].charCodeAt(0);
    assert.deepEqual(saved, [contenders[i], code, code]);
  }
  console.log('  PASS cross-tab stale save forks without mixing binary and text revisions');

  const abort = await a.evaluate(async id => {
    const draft = await Drafts.read(id);
    draft.card.data.name = 'should roll back';
    draft.portrait[0] = 0;
    window.failAt = 'media';
    try {
      await Drafts.save(draft);
      return 'unexpected commit';
    } catch (error) {
      return error.message;
    } finally {
      delete window.failAt;
    }
  }, first.id);
  assert.equal(abort, 'Injected late failure');
  assert.deepEqual(await b.evaluate(() => Drafts.list()), current);
  assert.equal(await b.evaluate(async id => (await Drafts.read(id)).card.data.name, first.id), contenders[winner]);
  console.log('  PASS synchronous failure after queuing writes rolls back the complete transaction');

  // Apply the quota before opening a fresh database. Chromium can cache
  // existing budget grants for an origin that has already made writes.
  const q = await context.newPage();
  await q.goto(quotaOrigin);
  const cdp = await context.newCDPSession(q);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: quotaOrigin, quotaSize: 128 * 1024 });
  const quota = await q.evaluate(async () => {
    const draft = make('over budget');
    draft.portrait = new Uint8Array(4 * 1024 * 1024);
    for (let i = 0; i < draft.portrait.length; i += 65536) {
      crypto.getRandomValues(draft.portrait.subarray(i, i + 65536));
    }
    try {
      await Drafts.save(draft);
      return 'unexpected commit';
    } catch (error) {
      return error.name;
    }
  });
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: quotaOrigin });
  await cdp.detach();
  assert.equal(quota, 'QuotaExceededError');
  assert.deepEqual(await q.evaluate(() => Drafts.list()), []);
  assert.equal((await q.evaluate(() => Drafts.save(make('retry')))).rev, 1);
  await q.close();
  assert.deepEqual(await a.evaluate(() => Drafts.list()), current);
  const retried = await a.evaluate(async id => {
    const draft = await Drafts.read(id);
    draft.card.data.name = 'Recovered';
    return Drafts.save(draft);
  }, first.id);
  assert.deepEqual(retried, { id: first.id, rev: 4, conflict: false });
  assert.equal((await b.evaluate(() => Drafts.list()))[0].name, 'Recovered');
  console.log('  PASS native quota rollback and retry');

  // Tab B still has the old revision. No delete should even be issued.
  const beforeDelete = await a.evaluate(() => Drafts.list());
  const denied = await b.evaluate(async id => {
    window.writes = [];
    const messages = [];
    for (const [key, revision] of [[id, 3], ['missing', 4], [id, 0], [id, '4']]) {
      try {
        await Drafts.remove(key, revision);
        messages.push('unexpected success');
      } catch (error) {
        messages.push(error.message);
      }
    }
    return { messages, writes: window.writes };
  }, first.id);
  assert.deepEqual(denied.writes, []);
  assert.match(denied.messages[0], /changed/);
  assert.match(denied.messages[1], /missing/);
  assert.match(denied.messages[2], /Invalid/);
  assert.match(denied.messages[3], /Invalid/);
  assert.deepEqual(await a.evaluate(() => Drafts.list()), beforeDelete);

  // A failure after the first two deletes must retain all three records.
  const failedDelete = await b.evaluate(async ({ id, rev }) => {
    window.failAt = 'media';
    try {
      await Drafts.remove(id, rev);
      return 'unexpected success';
    } catch (error) {
      return error.message;
    } finally {
      delete window.failAt;
    }
  }, retried);
  assert.equal(failedDelete, 'Injected late failure');
  assert.deepEqual(await a.evaluate(() => Drafts.list()), beforeDelete);
  assert.equal(await a.evaluate(async id => (await Drafts.read(id)).card.data.name, first.id), 'Recovered');

  const removed = await a.evaluate(async ({ id, rev }) => {
    window.writes = [];
    return { success: await Drafts.remove(id, rev), writes: window.writes };
  }, retried);
  assert.deepEqual(removed, { success: true, writes: ['summaries', 'cards', 'media'] });
  await b.reload();
  // read() returns null only when no rows are left in any store.
  assert.equal(await b.evaluate(id => Drafts.read(id), first.id), null);
  assert.deepEqual(await b.evaluate(() => Drafts.list()), beforeDelete.filter(row => row.id === loser.id));
  assert.equal(await b.evaluate(async id => (await Drafts.read(id)).card.data.name, loser.id), contenders[1 - winner]);
  await assert.rejects(b.evaluate(({ id, rev }) => Drafts.remove(id, rev), retried), /missing/);
  console.log('  PASS deletion checks the exact revision, rolls back on failure and preserves other drafts');

  // Restore the exact merge ancestor from a sparse delta in another tab.
  const linked = await a.evaluate(async () => {
    const draft = make('Host');
    const tavern = draft.tavern = { path:'characters/Host.png', signature:'initial', cardOnly:false };
    const files = draft.files = new Map([
      ['stable', Uint8Array.of(11)], ['edited', Uint8Array.of(12)], ['removed', Uint8Array.of(13)],
    ]);
    draft.origin = {tavern,card:structuredClone(draft.card),files:new Map(files),portrait:draft.portrait};
    files.delete('removed');
    files.set('edited', Uint8Array.of(14));
    files.set('added', Uint8Array.of(15));
    draft.portrait = null;
    draft.card.data.name='Mine';
    return Drafts.save(draft);
  });
  const data = await b.evaluate(async id => {
    const draft = await Drafts.read(id);
    const checkpoint = await Drafts.save({...draft,id:null,rev:0,checkpoint:'Local copy'});
    const prior = await Drafts.read(checkpoint.id);
    const output = d => [d.card.data.name,d.portrait?.[0] ?? null,[...d.files].map(([p,v])=>[p,v[0]]).sort()];
    const snapshot = [output(draft),output(draft.origin),!!prior.tavern,!!prior.origin];
    draft.tavern = {...draft.tavern,signature:'different'};
    try { await Drafts.save(draft); } catch(e) { snapshot.push(e.message); }
    return snapshot;
  },linked.id);
  assert.deepEqual(data.slice(0,4),[
    ['Mine',null,[['added',15],['edited',14],['stable',11]]],
    ['Host',42,[['edited',12],['removed',13],['stable',11]]],false,false,
  ]);
  assert.match(data[4],/comparison data/);
  assert.equal(await b.evaluate(async id=>(await Drafts.read(id)).rev,linked.id),1);
  console.log('  PASS linked baseline survives differing card, portrait and attachment edits across tabs, checkpoints detach, invalid origins are rejected');

  // Verify file:// separately from the virtual localhost origin.
  await context.unrouteAll();
  await a.goto(source.href);
  await a.addScriptTag({ path: fileURLToPath(source) });
  const fileDraft = await a.evaluate(() => Drafts.save(make('Offline draft')));
  await a.reload();
  await a.addScriptTag({ path: fileURLToPath(source) });
  assert.equal(await a.evaluate(async id => (await Drafts.read(id)).name, fileDraft.id), 'Offline draft');
  assert.deepEqual(errors, []);
  console.log('  PASS file:// save and read after reload');
}

for (const executablePath of browsers) {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    console.log(executablePath, browser.version());
    const context = await browser.newContext();
    await accept(context);
    await context.close();
  } finally {
    await browser.close();
  }
}
