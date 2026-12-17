// Native discovery, client, character list, form, chat and disk. The initial
// library population is the only test call to a refresh API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withSession } from './session.mjs';
import { profile, seed, snapshot, compare, avatar, jsonl, sha } from './tavern-native.mjs';
import { commit } from './tavern-live-native.mjs';
import { profileSource } from '../lib/tavern-files.mjs';
import '../js/lore.js';
import '../js/tavern-stories.js';
import '../js/tavern-create.js';

const extension = 'extensions/Quill-Live';
const baselineOnly = process.argv.includes('--baseline');
const autoOnly = process.argv.includes('--auto-only');
const cache = !process.argv.includes('--memory-only');
const cover = fs.readFileSync('assets/blank.png');
const newProfile = 'Live survey librarian.';
const newStory = 'The telescope deck is closed for repairs.';
const draft = 'Draft reply\nWhere should I look next?';
const sera = 'Seraphina.png';
const reads = (directory, p) => fs.readFileSync(path.join(directory, p));
const scope = (dir) => new Map([...snapshot(dir).files].filter(([p]) => TavernIndex.allowed(p)));
const clone = async (page, data) =>
  new Uint8Array(
    Buffer.from(
      await page.evaluate(async (b) => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(b)]));
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        image.close();
        return new Uint8Array(
          await (await new Promise((r) => canvas.toBlob(r, 'image/png'))).arrayBuffer()
        ).toBase64();
      }, Buffer.from(data).toString('base64')),
      'base64'
    )
  );

async function install(root) {
  const dir = path.join(profile(root), extension);
  fs.mkdirSync(dir, { recursive: true });
  const archive = process.argv.includes('--source')
    ? null
    : await CardCodec.readZip(fs.readFileSync('assets/quill-live.zip'));
  if (archive) assert.equal(archive.size, 3);
  for (const name of ['manifest.json', 'index.js', 'changes.json']) {
    const source = path.resolve(extension, name);
    assert(fs.realpathSync(source) === source && fs.lstatSync(source).isFile());
    const bytes = archive ? archive.get('Quill-Live/' + name) : fs.readFileSync(source);
    fs.writeFileSync(path.join(dir, name), bytes, { flag: 'wx' });
    assert.equal(sha(reads(dir, name)), sha(fs.readFileSync(source)));
  }
}
// Compare actual decoded pixels, independent of URL or filesystem metadata.
async function verifyImages(page, thumbnail) {
  const actual = await page.evaluate(async (base64) => {
    const reference = new Image();
    const src = URL.createObjectURL(new Blob([Uint8Array.fromBase64(base64)]));
    try {
      reference.src = src;
      async function pixels(img) {
        if (!img) return '';
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL();
      }
      const a = await import('/script.js');
      const expected = await pixels(reference);
      const selectors = [
        '#avatar_load_preview',
        '#CharID' + a.this_chid + ' .avatar img',
        '#chat .mes[mesid="1"] .avatar img',
      ];
      const results = {};
      for (const selector of selectors) {
        const el = document.querySelector(selector);
        results[selector] = (await pixels(el)) === expected || el?.src || 'missing';
      }
      return results;
    } finally {
      URL.revokeObjectURL(src);
    }
  }, thumbnail.toString('base64'));
  for (const [selector, match] of Object.entries(actual))
    assert.equal(match, true, 'Visible thumbnail differs at ' + selector);
}
async function state(page) {
  return page.evaluate(async () => {
    const a = await import('/script.js');
    const g = await import('/scripts/group-chats.js');
    const $ = (selector) => document.querySelector(selector);
    const input = $('#send_textarea');
    const active = a.characters[a.this_chid];
    const summary = a.characters.map((c, index) => ({
      avatar: c.avatar,
      name: c.name,
      description: c.data?.description,
      listed: $('#CharID' + index + ' .ch_name')?.textContent,
      thumb: $('#CharID' + index + ' .avatar img')?.src,
    }));
    return {
      ready: document.documentElement.dataset.quillLive,
      selected: g.selected_group,
      who: active?.avatar,
      filename: a.getCurrentChatId(),
      title: a.name2,
      form: $('#description_textarea')?.value,
      json: $('#character_json_data')?.value,
      summary,
      composer: [
        input.value,
        input.selectionStart,
        input.selectionEnd,
        input.selectionDirection,
        document.activeElement === input,
      ],
      scenario: a.chat_metadata.scenario,
      token: a.chat_metadata.integrity,
      chat: a.chat.map((m) => ({ name: m.name, text: m.mes, swipes: m.swipes, active: m.swipe_id })),
      visible: Array.from(document.querySelectorAll('#chat .mes .mes_text'), (m) => m.textContent.trim()),
      edit: $('#curEditTextarea')?.value,
      activeBackground: $('#bg1')?.style.backgroundImage,
    };
  });
}
const by = (snap, file) => snap.summary.find((c) => c.avatar === file);
async function waitFor(page, rule, label, ms = 10000) {
  const start = performance.now();
  let latest;
  do {
    latest = await state(page);
    if (rule(latest)) {
      console.log('Observed', label, Math.round(performance.now() - start), 'ms');
      return latest;
    }
    await page.waitForTimeout(80);
  } while (performance.now() - start < ms);
  const { ready, selected, who, filename, scenario, edit, composer, visible, summary } = latest;
  console.error({
    ready,
    selected,
    who,
    filename,
    scenario,
    edit,
    composer,
    visible: visible.map((v) => v.slice(0, 50)),
    summary: summary.map((c) => [c.avatar, c.listed, c.description?.slice(0, 40)]),
  });
  throw Error('Timed out waiting for ' + label);
}
async function choose(page, file) {
  await page.evaluate(async (file) => {
    const a = await import('/script.js');
    const id = a.characters.findIndex((c) => c.avatar === file);
    if (id < 0) throw Error('Missing ' + file);
    await a.selectCharacterById(String(id));
  }, file);
  await page.waitForFunction(() => document.querySelector('#chat .mes .mes_text')?.textContent.trim());
  const snap = await state(page);
  assert.equal(snap.who, file);
  assert.equal(
    snap.form,
    by(snap, file).description.replace(/\r\n?/g, '\n'),
    'Card form did not match the selected character'
  );
  return snap;
}
async function unsent(page) {
  await page.waitForTimeout(500);
  const lore = page
    .locator('dialog[open]')
    .filter({ hasText: 'This character has an embedded World/Lorebook' });
  if (await lore.count()) {
    await lore.getByText('No', { exact: true }).click({ timeout: 3000 });
    await lore.waitFor({ state: 'hidden' });
  }
  await page.locator('#send_textarea').fill(draft);
  await page.locator('#send_textarea').evaluate((el) => el.setSelectionRange(3, 15, 'backward'));
  // A selection queues a settings write. Drain it before taking either
  // profile inventory. The Node adapter rejects stale File snapshots.
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/settings/save'), { timeout: 6000 });
  await page.evaluate(async () => (await import('/script.js')).saveSettingsDebounced());
  assert((await saved).ok());
  assert.deepEqual((await state(page)).composer, [draft, 3, 15, 'backward', true]);
}
async function planEdit(dir, name, transform) {
  const source = await profileSource(dir);
  const doc = await TavernSave.open(source, avatar(name));
  await transform(doc);
  return TavernSave.plan(await profileSource(dir), doc, { live: true });
}
function scene(editor, title, update) {
  const workspace = Byaf.workspace(editor);
  const next = workspace.scenarios.find((s) => s.title === title);
  assert(next, 'Missing current scene ' + title);
  update(next, workspace);
  return Byaf.apply(editor, workspace).then((data) => Object.assign(editor, data));
}
function stable(prior, next) {
  for (const key of [
    'selected',
    'who',
    'filename',
    'title',
    'composer',
    'scenario',
    'token',
    'chat',
    'visible',
    'activeBackground',
  ])
    assert.deepEqual(next[key], prior[key], 'Unintended change to ' + key);
}
function compareDisk(snap, rows) {
  assert.equal(snap.scenario, rows[0].chat_metadata.scenario);
  assert.equal(snap.token, rows[0].chat_metadata.integrity);
  assert.equal(snap.chat.length, rows.length - 1);
  for (const [i, row] of rows.slice(1).entries()) {
    const shown = snap.chat[i];
    assert.equal(shown.text, row.mes);
    if (row.swipes) assert.deepEqual(shown.swipes, row.swipes);
    if (row.swipe_id !== undefined) assert.equal(shown.active, row.swipe_id);
  }
}

async function notify(dir, event) {
  const marker = extension + '/changes.json';
  assert(
    await TavernLive.publish(
      {
        read: async (p) => {
          assert([marker, extension + '/manifest.json'].includes(p));
          return reads(dir, p);
        },
        write: async (p, bytes, previous) => {
          assert.equal(p, marker);
          assert.deepEqual(previous, reads(dir, p));
          fs.writeFileSync(path.join(dir, p), bytes);
        },
      },
      event
    )
  );
  return true;
}
async function firstLaunch() {
  await import('../js/tavern-live.js');
  await withSession(
    async (page, version, browser, root) => {
      let navigations = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
      const ready = await waitFor(page, (s) => s.ready === 'ready', 'empty profile ready');
      assert.equal(ready.summary.length, 0);
      const dir = profile(root);
      const doc = await CardIO.open(fs.readFileSync('examples/Lyra Vale.png'), 'Lyra Vale.png');
      const review = await TavernSave.create(await profileSource(dir), doc, { neutral: cover });
      const baseline = await state(page);
      const added = await commit(dir, review, { create: true, notify: (event) => notify(dir, event) });
      const client = await waitFor(
        page,
        (s) => by(s, 'Lyra Vale.png')?.listed === 'Lyra Vale',
        'first card in an empty account'
      );
      assert.equal(client.who, baseline.who);
      assert.equal(client.filename, baseline.filename);
      assert.deepEqual(client.chat, baseline.chat);
      // The list becomes visible while the host atomically writes its first
      // thumbnail. Finish decoding it before walking the profile tree.
      const id = client.summary.findIndex((c) => c.avatar === 'Lyra Vale.png');
      await page.locator('#CharID' + id + ' .avatar img').evaluate((img) => img.decode());
      assert.equal(navigations, 0);
      compare(added, scope(dir));
      console.log('PASS first published card in an empty account', version, browser);
    },
    { diskCache: cache, quillLive: true, prepare: install }
  );
}
async function probe(automatic) {
  if (automatic) await import('../js/tavern-live.js');
  await withSession(
    async (page, version, browser, root) => {
      const dir = profile(root);
      const errors = [];
      let navigations = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
      page.on('pageerror', (err) => errors.push(err.message));
      if (automatic) {
        await waitFor(page, (s) => s.ready === 'ready', 'native extension ready');
        assert(
          await page.evaluate(async () => {
            const ex = await import('/scripts/extensions.js');
            return (
              ex.extensionNames.includes('third-party/Quill-Live') &&
              !!document.querySelector('script[src="/scripts/extensions/third-party/Quill-Live/index.js"]')
            );
          })
        );
      }
      const group = await seed(page, dir);
      await page.evaluate(async () => (await import('/script.js')).getCharacters());
      const initial = await choose(page, sera);
      const initialTurn = initial.filename;
      const chatpath = 'chats/Seraphina/' + initialTurn + '.jsonl';
      const beforeRows = jsonl(reads(dir, chatpath));
      compareDisk(initial, beforeRows);
      await page.evaluate(async () => {
        const response = await fetch('/thumbnail?type=avatar&file=Seraphina.png');
        if (!response.ok) throw Error('Failed initial thumbnail');
        await response.arrayBuffer();
      });
      const thumbnail = 'thumbnails/avatar/Seraphina.png';
      const oldThumb = sha(reads(dir, thumbnail));
      await unsent(page);
      await verifyImages(page, reads(dir, thumbnail));
      const original = await state(page);
      let eventsSent = 0;
      const writes = [];
      page.on('request', (req) => {
        const route = new URL(req.url()).pathname;
        if (
          req.method() === 'POST' &&
          /^\/api\/(characters\/(edit|merge|import|create)|chats\/(group\/)?save|groups\/edit)/.test(route)
        )
          writes.push(route);
      });
      const publish = async (review, options = {}) => {
        const before = eventsSent;
        const files = await commit(dir, review, {
          ...options,
          notify: automatic
            ? async (event) => {
                await notify(dir, event);
                eventsSent++;
                return true;
              }
            : undefined,
        });
        assert.equal(
          eventsSent,
          before + Number(automatic),
          'Each successful live transaction emits one notification'
        );
        return files;
      };
      const review = await planEdit(dir, 'Seraphina', async (doc) => {
        await scene(doc, initialTurn, (s) => {
          s.narrative = newStory;
          s.messages[1].outputs[1].activeTimestamp = '2026-01-01T00:00:00Z';
        });
        doc.card.data.description = newProfile;
        doc.portrait = new Uint8Array(cover);
      });
      assert.deepEqual(
        review.paths.slice().sort(),
        [avatar('Seraphina'), chatpath, 'characters/Seraphina/Original portrait.png'].sort()
      );
      const updated = await publish(review, { thumbnail: true });
      const rows = jsonl(updated.get(chatpath));
      assert.equal(rows[0].chat_metadata.scenario, newStory);
      assert.notEqual(rows[0].chat_metadata.integrity, initial.token);
      assert.deepEqual(rows[1], beforeRows[1]);
      assert.equal(rows[2].mes, 'Second drawer.');
      assert.deepEqual(rows[2].swipes, beforeRows[2].swipes);
      assert.equal(rows[2].swipe_id, 1);
      assert.equal(sha(CardIO.clean(updated.get(avatar('Seraphina')))), sha(CardIO.clean(cover)));
      if (!automatic) {
        await page.waitForTimeout(3050);
        const stale = await state(page);
        stable(original, stale);
        assert.notEqual(stale.form, newProfile);
        assert.notEqual(stale.scenario, newStory);
        assert.equal(navigations, 0);
        compare(updated, scope(dir));
        console.log(
          'PASS control: original client state stale after a successful save with the server running',
          version,
          browser
        );
        return;
      }
      const synced = await waitFor(
        page,
        (s) =>
          by(s, sera)?.description === newProfile &&
          s.scenario === newStory &&
          s.visible.at(-1)?.includes('Second drawer.'),
        'active scenario and selected swipe'
      );
      compareDisk(synced, rows);
      assert.equal(synced.form, newProfile);
      assert.equal(JSON.parse(synced.json).data.description, newProfile);
      assert.equal(synced.filename, initialTurn);
      assert.equal(synced.who, sera);
      assert.deepEqual(synced.composer, original.composer);
      assert.equal(synced.activeBackground, original.activeBackground);
      await page.waitForTimeout(400);
      assert(fs.existsSync(path.join(dir, thumbnail)));
      assert.notEqual(sha(reads(dir, thumbnail)), oldThumb);
      await verifyImages(page, reads(dir, thumbnail));
      compare(updated, scope(dir));
      assert.deepEqual(writes, []);
      console.log('PASS current chat, metadata, swipe, portrait, form, composer caret and focus');
      const request = page.waitForResponse((r) => r.url().endsWith('/api/chats/save'), { timeout: 5000 });
      await page.evaluate(async () => (await import('/script.js')).saveChat());
      assert.equal((await request).status(), 200);
      const saved = jsonl(reads(dir, chatpath));
      assert.partialDeepStrictEqual(saved, rows);
      assert.deepEqual(writes.splice(0), ['/api/chats/save']);
      console.log('PASS native chat save after synchronization preserves the Quill update');
      // Keep an inline unsaved edit open across an incoming change. Never
      // confirm a discard, send or reload prompt on behalf of the client.
      await page.evaluate(async () => (await import('/script.js')).messageEdit(0));
      const inProgress = 'Still revising my question';
      await page.locator('#curEditTextarea').fill(inProgress);
      const held = 'The deck has reopened.';
      const delayed = await planEdit(dir, 'Seraphina', (d) =>
        scene(d, initialTurn, (s) => (s.narrative = held))
      );
      const waiting = await publish(delayed);
      const delayedRows = jsonl(waiting.get(chatpath));
      await page.waitForTimeout(3100);
      const editing = await state(page);
      assert.equal(editing.edit, inProgress);
      assert.equal(editing.chat[0].text, saved[1].mes);
      assert.equal(editing.composer[0], draft);
      assert.deepEqual(writes, []);
      compare(waiting, scope(dir));
      await page.locator('#chat .mes[mesid="0"] .mes_edit_cancel').dispatchEvent('click');
      const settled = await waitFor(
        page,
        (s) => !s.edit && s.scenario === held,
        'pending update after cancelling the unsent edit'
      );
      compareDisk(settled, delayedRows);
      compare(waiting, scope(dir));
      assert.deepEqual(writes, []);
      console.log('PASS unsaved inline message kept until the user cancels, then new chat metadata applies');

      // Save a fixture with four native chats while someone else is active.
      await unsent(page);
      const beforeImport = await state(page);
      const zip = await CardCodec.readZip(fs.readFileSync('tests/external/byaf/st-import-pr-4701.zip'));
      const [filename, b] = [...zip].find(([name]) => name.startsWith('Noor-'));
      const doc = await CardIO.open(b, filename);
      const create = await TavernSave.create(await profileSource(dir), doc, {
        raster: (x) => clone(page, x),
        neutral: cover,
        userName: 'Ari',
      });
      const file = create.path.slice('characters/'.length);
      assert.equal(create.paths.filter((p) => p.startsWith('chats/')).length, 4);
      const imported = await publish(create, { create: true });
      const added = await waitFor(page, (s) => by(s, file)?.listed, 'new BYAF in the actual character list');
      assert.equal(by(added, file).listed, by(added, file).name);
      assert.equal(added.summary.length, beforeImport.summary.length + 1);
      assert.deepEqual(
        added.summary.map((c) => c.avatar).sort(),
        [file, ...beforeImport.summary.map((c) => c.avatar)].sort()
      );
      stable(beforeImport, added);
      assert.equal(added.form, newProfile);
      compare(imported, scope(dir));
      assert.deepEqual(writes, []);
      console.log('PASS creation appeared in the list without switching the selected character or chat');

      // Select the newly discovered character in the UI, then edit its
      // actual saved greeting, model settings and selected chat's scenario.
      const byaf = await choose(page, file);
      await unsent(page);
      const selected = await state(page);
      const stem = file.slice(0, -4);
      const storyPath = 'chats/' + stem + '/' + byaf.filename + '.jsonl';
      const initialHistory = jsonl(imported.get(storyPath));
      compareDisk(byaf, initialHistory);
      const greeting = 'The south wind has arrived.';
      const changedStory = 'West side of the chart room.';
      const incoming = await planEdit(dir, stem, (d) =>
        scene(d, byaf.filename, (s, workspace) => {
          assert.equal(s.firstMessages.length, 1);
          s.firstMessages[0].text = greeting;
          s.temperature = 0;
          s.narrative = changedStory;
          s.backgroundImage = 'backgrounds/new-chart.png';
          workspace.files.set(s.backgroundImage, new Uint8Array(cover));
        })
      );
      const galleryFile = 'user/images/' + stem + '/Quill background.png';
      assert.deepEqual(incoming.paths, [galleryFile, storyPath]);
      const revised = await publish(incoming);
      const actual = jsonl(revised.get(storyPath));
      assert.equal(sha(revised.get(galleryFile)), sha(cover));
      assert.deepEqual(actual[0].chat_metadata.chat_backgrounds, [
        ...initialHistory[0].chat_metadata.chat_backgrounds,
        galleryFile,
      ]);
      assert.equal(actual[0].chat_metadata.byaf_model_settings.temperature, 0);
      assert.equal(actual[1].mes, greeting);
      assert.deepEqual(actual.slice(2), initialHistory.slice(2));
      const live = await waitFor(
        page,
        (s) => s.scenario === changedStory && s.visible[0]?.includes(greeting),
        'active BYAF chat and background update'
      );
      compareDisk(live, actual);
      assert.equal(
        await page.evaluate(
          async () => (await import('/script.js')).chat_metadata.byaf_model_settings.temperature
        ),
        0
      );
      assert.deepEqual(live.composer, selected.composer);
      assert.notEqual(live.activeBackground, selected.activeBackground);
      assert.equal(live.activeBackground, actual[0].chat_metadata.custom_background);
      // The browser briefly reports cross-fade(old, new) while animating.
      // Require the actual final image and reject an old or partial target.
      await page.waitForFunction(
        (file) => {
          const css = getComputedStyle(document.querySelector('#bg1')).backgroundImage;
          return (
            css.startsWith('url("') &&
            decodeURIComponent(new URL(css.slice(5, -2), location.href).pathname) === '/' + file
          );
        },
        galleryFile,
        { timeout: 5000 }
      );
      const applied = await page.evaluate(async () => {
        const element = document.querySelector('#bg1');
        const css = getComputedStyle(element).backgroundImage;
        const url = new URL(css.slice(5, -2), location.href);
        const response = await fetch(url);
        if (!response.ok) throw Error('Cannot load current background.');
        const bytes = await response.blob();
        const img = await createImageBitmap(bytes);
        img.close();
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer())).toHex();
        return { path: decodeURIComponent(url.pathname.slice(1)), hash };
      });
      assert.deepEqual(applied, { path: galleryFile, hash: sha(cover) });
      assert.equal(live.filename, selected.filename);
      assert.equal(live.who, file);
      compare(revised, scope(dir));
      assert.deepEqual(writes, []);
      console.log(
        'PASS active BYAF saved greeting, scenario, zero-temperature override, background and history'
      );

      // A different character and a member of the active group are
      // edited in a single burst. Both updates must eventually load.
      await page.evaluate(async (id) => {
        const g = await import('/scripts/group-chats.js');
        if (!(await g.openGroupById(id))) throw Error('Group did not open');
      }, group.id);
      await unsent(page);
      const currentGroup = await state(page);
      assert.equal(currentGroup.selected, group.id);
      assert.equal(currentGroup.filename, group.chat_id);
      assert.equal(currentGroup.chat[1].active, 1);
      const groupState = () =>
        page.evaluate(async (id) => {
          const g = await import('/scripts/group-chats.js');
          const a = await import('/script.js');
          const { members, disabled_members, chat_id, chats } = g.groups.find((t) => t.id === id);
          return { members, disabled_members, chat_id, chats, metadata: a.chat_metadata };
        }, group.id);
      const priorGroup = await groupState();
      const member = group.members[0];
      const memberUpdate = 'The surveyor who studies tides.';
      const otherUpdate = 'Keeper of the compass.';
      const plan1 = await planEdit(dir, member.slice(0, -4), (d) => (d.card.data.description = memberUpdate));
      const plan2 = await planEdit(dir, 'Seraphina', (d) => (d.card.data.description = otherUpdate));
      const gate = '**/Quill-Live/changes.json*';
      let release;
      const barrier = new Promise((resolve) => {
        release = resolve;
      });
      const hold = async (route) => {
        await barrier;
        await route.fallback();
      };
      await page.route(gate, hold);
      let both;
      try {
        await publish(plan1);
        both = await publish(plan2);
      } finally {
        release();
        await page.unroute(gate, hold);
      }
      const observed = await waitFor(
        page,
        (s) => by(s, member)?.description === memberUpdate && by(s, sera)?.description === otherUpdate,
        'group member and inactive character'
      );
      stable(currentGroup, observed);
      assert.deepEqual(await groupState(), priorGroup);
      compare(both, scope(dir));
      assert.deepEqual(writes, []);
      console.log(
        'PASS burst delivery preserved active group, membership, muted status, swipes, attachments and composer'
      );
      // Hold a chat fetch open, then switch to another character. A late
      // response from the previous chat must never patch this new one.
      await choose(page, file);
      await unsent(page);
      const staleDescription = 'Delayed character response.';
      const arriving = await planEdit(dir, stem, async (d) => {
        d.card.data.description = staleDescription;
        await scene(d, byaf.filename, (s) => (s.narrative = 'Delayed chart update.'));
      });
      const readGate = '**/api/chats/get';
      let resume;
      const blocked = new Promise((resolve) => {
        resume = resolve;
      });
      const defer = async (route) => {
        if (route.request().postDataJSON().avatar_url === file) await blocked;
        await route.fallback();
      };
      await page.route(readGate, defer);
      let during, other;
      try {
        [during] = await Promise.all([
          publish(arriving),
          page.waitForRequest(
            (r) => r.url().endsWith('/api/chats/get') && r.postDataJSON().avatar_url === file,
            { timeout: 6000 }
          ),
        ]);
        await choose(page, sera);
        await unsent(page);
        other = await state(page);
      } finally {
        resume();
        await page.unroute(readGate, defer);
      }
      const switched = await waitFor(
        page,
        (s) => by(s, file)?.description === staleDescription,
        'delayed edit after selecting another character'
      );
      stable(other, switched);
      compareDisk(switched, jsonl(during.get(chatpath)));
      compare(during, scope(dir));
      assert.deepEqual(writes, []);
      console.log('PASS held chat fetch during a switch never patched the new selection');

      // Use the native extension API to stage pending local metadata, with
      // no server save, while Quill changes the identical field on disk.
      const local = 'Local unsaved scene.';
      const external = 'Simultaneous change in Quill.';
      const setLocal = (value) =>
        page.evaluate(
          async (value) => (await import('/script.js')).updateChatMetadata({ scenario: value }),
          value
        );
      await setLocal(local);
      const beforeConflict = await state(page);
      const overlapping = await planEdit(dir, 'Seraphina', (d) =>
        scene(d, initialTurn, (s) => (s.narrative = external))
      );
      const conflictFiles = await publish(overlapping);
      const diskScene = jsonl(conflictFiles.get(chatpath));
      assert.equal(diskScene[0].chat_metadata.scenario, external);
      await page.locator('.toast-warning').filter({ hasText: 'Quill Live' }).waitFor({ timeout: 5500 });
      const conflict = await state(page);
      stable(beforeConflict, conflict);
      assert.equal(conflict.scenario, local);
      assert.notEqual(conflict.token, diskScene[0].chat_metadata.integrity);
      compare(conflictFiles, scope(dir));
      assert.deepEqual(writes, []);
      // Simulate the client reverting its uncommitted change. The same
      // pending notification must then become applicable without reload.
      await setLocal(other.scenario);
      const resolved = await waitFor(page, (s) => s.scenario === external, 'conflict after local revert');
      compareDisk(resolved, diskScene);
      compare(conflictFiles, scope(dir));
      console.log(
        'PASS conflict kept the local edit and verified disk state separate, then caught up after revert'
      );
      assert.equal(navigations, 0, 'The client navigated during a save');
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, []);
      console.log(
        'PASS automatic updates without reload',
        version,
        browser,
        'notifications',
        eventsSent,
        'diskCache',
        cache
      );
    },
    { diskCache: cache, quillLive: automatic, prepare: automatic ? install : undefined }
  );
}
export { install, state, waitFor, choose, unsent, notify, stable, scope, compareDisk, scene };
if (import.meta.main) {
  if (process.argv.includes('--empty')) await firstLaunch();
  else {
    if (!autoOnly) await probe(false);
    if (!baselineOnly) {
      await firstLaunch();
      await probe(true);
    }
  }
}
