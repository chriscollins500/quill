// Quill Live for SillyTavern 1.19.1. The journal is a hint. Only the
// authenticated host supplies character records, messages and artwork.
import * as host from '/script.js';
import { DOMPurify } from '/lib.js';
import { selected_group } from '/scripts/group-chats.js';
import { background_settings } from '/scripts/backgrounds.js';
import { updateWorldInfoList } from '/scripts/world-info.js';

const journal = new URL('./changes.json', import.meta.url);
const encoder = new TextEncoder();
const known = new Set();
const pending = new Map();
const metaKeys = new Set([
  'integrity',
  'scenario',
  'system_prompt',
  'mes_example',
  'mes_examples_optional',
  'byaf_model_settings',
  'custom_background',
  'chat_backgrounds',
]);
const messageKeys = new Set([
  'mes',
  'swipes',
  'swipe_id',
  'swipe_info',
  'send_date',
  'gen_started',
  'gen_finished',
  'extra',
]);
const check = (ok) => {
  if (!ok) throw Error('Unexpected Quill Live data.');
};
const validHash = (h) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h);
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fieldList = (v, keys) =>
  object(v) && Object.keys(v).every((k) => keys.has(k) && (v[k] === null || validHash(v[k])));
const $id = (id) => document.getElementById(id);
let timer,
  running = false,
  stopped = false,
  editing = null,
  lastWarning = 0;
const inputs = new WeakMap();
const editedFields = new Map();
function setEditing(file) {
  if (file !== editing) editedFields.clear();
  editing = file;
}
function markEdit(e) {
  const field = e.target;
  if (field.form?.id === 'form_create' || field.closest?.('#form_create,#favorite_button')) {
    const file = $id('avatar_url_pole')?.value || null;
    // A text field can finish autosaving before it loses focus. Its delayed
    // change event repeats the input, with no second CHARACTER_EDITED to follow.
    if (e.type === 'input') inputs.set(field, { file, value: field.value, checked: field.checked });
    if (e.type === 'change') {
      const last = inputs.get(field);
      inputs.delete(field);
      if (last && last.file === file && last.value === field.value && last.checked === field.checked) return;
    }
    setEditing(file);
    if (file && field.name && typeof field.value === 'string') editedFields.set(field.name, field);
  }
}
function acknowledge(character) {
  if (!editing || character?.avatar !== editing) return;
  // An older autosave can finish after the next keystroke. The avatar
  // matches both requests, so compare the edited controls with the reply.
  const data = character.data ?? character;
  for (const [key, field] of editedFields) {
    if (field.isConnected === false) continue;
    let saved = data[key];
    if (key === 'talkativeness') saved = data.extensions?.talkativeness;
    if (key.startsWith('depth_prompt_')) saved = data.extensions?.depth_prompt?.[key.slice(13)];
    if (key === 'tags' && Array.isArray(saved)) {
      const values = field.value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      if (!same(values, saved)) return;
    } else if (typeof saved === 'string' && saved.replace(/\r\n?/g, '\n') !== field.value) return;
    else if (typeof saved === 'number' && saved !== Number(field.value)) return;
  }
  setEditing(null);
}
function busy(file) {
  if (host.isGenerating() || host.isChatSaving || host.swipeState !== 'none') return true;
  if (
    document.querySelector(
      'dialog[open],#chat .edit_textarea,#chat .reasoning_edit_textarea,#form_sheld.script_paused'
    )
  )
    return true;
  if (
    host.menu_type === 'create' ||
    host.selected_button === 'create' ||
    $id('form_create')?.getAttribute('actiontype') === 'createcharacter'
  )
    return true;
  return editing === file || !!$id('add_avatar_button')?.files?.length;
}
async function hash(value) {
  if (value === undefined) return null;
  const h = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}
function valid(event) {
  if (
    !event ||
    typeof event.id !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(event.id) ||
    !Number.isSafeInteger(event.at) ||
    typeof event.avatar !== 'string' ||
    !/^[^/\\\x00-\x1f<>:"|?*]{1,255}\.png$/i.test(event.avatar) ||
    !Array.isArray(event.chats) ||
    event.chats.length > 512 ||
    typeof event.world !== 'boolean'
  )
    return false;
  return event.chats.every(
    (c) =>
      c &&
      validHash(c.key) &&
      validHash(c.after) &&
      Number.isSafeInteger(c.count) &&
      c.count >= 0 &&
      c.count <= 250000 &&
      typeof c.inserted === 'boolean' &&
      fieldList(c.meta, metaKeys) &&
      Array.isArray(c.rows) &&
      c.rows.length <= 4096 &&
      c.rows.every(
        (r) =>
          Array.isArray(r) &&
          r.length === 2 &&
          Number.isSafeInteger(r[0]) &&
          r[0] >= 0 &&
          r[0] < c.count &&
          fieldList(r[1], messageKeys)
      )
  );
}
async function readJSON(url, opts, limit) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    redirect: 'error',
    mode: 'same-origin',
    signal: AbortSignal.timeout(12000),
    ...opts,
  });
  check(response.ok && Number(response.headers.get('Content-Length')) <= limit);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '',
    n = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      check((n += value.byteLength) <= limit);
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel();
  }
}
const post = (route, body) =>
  readJSON(
    '/api/' + route,
    { method: 'POST', headers: host.getRequestHeaders(), body: JSON.stringify(body), cache: 'no-store' },
    96 * 1024 ** 2
  );

function collect(events) {
  check(Array.isArray(events) && events.length <= 64);
  for (const e of events) {
    if (!valid(e) || known.has(e.id)) continue;
    if (!pending.has(e.avatar) && pending.size >= 128) {
      warn('A large batch is still being processed. Check your character list before editing.');
      break;
    }
    known.add(e.id);
    if (e.at < performance.timeOrigin) continue;
    let list = pending.get(e.avatar);
    if (!list) {
      list = [];
      pending.set(e.avatar, list);
    }
    if (list.length === 64) {
      list.shift();
      warn('A long series of saves arrived while busy. Check your current chat before continuing.');
    }
    list.push(e);
  }
  while (known.size > 256) known.delete(known.values().next().value);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fields = (obj, keys) => Object.fromEntries(Object.keys(keys).map((k) => [k, obj[k]]));
// Changes are field-specific. A host-only annotation or a pending new message
// must not be replaced with an older, entire on-disk chat.
async function patchFor(memory, target, original, isMeta) {
  const snapshot = JSON.stringify(fields(memory, original));
  const updates = [];
  for (const [field, digest] of Object.entries(original)) {
    if (same(memory[field], target[field])) continue;
    const generated = isMeta && field === 'integrity' && digest === null;
    const emptyExtra = !isMeta && field === 'extra' && digest === null && same(memory.extra, {});
    if (!generated && !emptyExtra && (await hash(memory[field])) !== digest) return null;
    updates.push(field);
  }
  return {
    clean: () => snapshot === JSON.stringify(fields(memory, original)),
    apply() {
      for (const field of updates) {
        if (Object.hasOwn(target, field)) memory[field] = target[field];
        else delete memory[field];
      }
    },
  };
}
// Collapse a burst of edits against the earliest expected value per field.
function combine(history) {
  const meta = {},
    rows = new Map();
  let inserted = false;
  const count = history[0].count;
  for (const c of history) {
    check(c.count === count + Number(inserted) && !(inserted && c.inserted));
    for (const [k, v] of Object.entries(c.meta)) if (!Object.hasOwn(meta, k)) meta[k] = v;
    for (const [i, changes] of c.rows) {
      const index = i - Number(inserted);
      if (index < 0) continue;
      if (!rows.has(index)) rows.set(index, {});
      const patch = rows.get(index);
      for (const [k, v] of Object.entries(changes)) if (!Object.hasOwn(patch, k)) patch[k] = v;
    }
    inserted ||= c.inserted;
  }
  return { count, inserted, meta, rows };
}
async function planChat(card, chatName, history) {
  const next = await post('chats/get', { avatar_url: card.avatar, ch_name: card.name, file_name: chatName });
  check(Array.isArray(next) && object(next[0]?.chat_metadata));
  const metadata = host.chat_metadata;
  const result = next[0].chat_metadata;
  if (result.integrity && result.integrity === metadata.integrity) return { clean: () => true, apply() {} };
  if ((await hash(next)) !== history.at(-1).after) return null;
  // A previous event may have already been applied in this tab.
  const token = await hash(metadata.integrity);
  const start = history.findIndex((c) => c.meta.integrity === token);
  const delta = combine(history.slice(Math.max(0, start)));
  const shift = Number(delta.inserted);
  if (next.length !== delta.count + 1 + shift || host.chat.length < delta.count) return null;
  const patches = [];
  const head = await patchFor(metadata, result, delta.meta, true);
  if (!head) return null;
  for (const [i, keys] of delta.rows) {
    const original = host.chat[i],
      target = next[i + 1 + shift];
    if (!original || !target) return null;
    const part = await patchFor(original, target, keys, false);
    if (!part) return null;
    // The UI can synthesize swipe zero for an opening that had no swipes.
    const mirror =
      Object.hasOwn(keys, 'mes') &&
      !target.swipes &&
      original.swipes?.length === 1 &&
      original.swipes[0] === original.mes;
    if (Object.hasOwn(keys, 'mes') && !target.swipes && original.swipes?.length && !mirror) return null;
    patches.push({ i, original, part, mirror });
  }
  const length = host.chat.length;
  return {
    clean: () =>
      host.chat_metadata === metadata &&
      head.clean() &&
      host.chat.length === length &&
      patches.every(
        (p) =>
          host.chat[p.i] === p.original &&
          p.part.clean() &&
          (!p.mirror || (p.original.swipes?.length === 1 && p.original.swipes[0] === p.original.mes))
      ),
    apply() {
      head.apply();
      for (const { original, part, mirror } of patches) {
        part.apply();
        if (mirror) original.swipes[0] = original.mes;
        host.ensureMessageMediaIsArray(original);
      }
      if (shift) host.chat.unshift(next[1]);
      if (Object.hasOwn(delta.meta, 'custom_background')) {
        const bg = $id('bg1');
        if (bg) bg.style.backgroundImage = metadata.custom_background || background_settings.url;
      }
      if (shift) {
        const visible = document.querySelectorAll('#chat .mes[mesid]');
        for (const m of visible) {
          const index = Number(m.getAttribute('mesid')) + 1;
          m.setAttribute('mesid', String(index));
          const label = m.querySelector('.mesIDDisplay');
          if (label) label.textContent = '#' + index;
        }
        if (!visible.length || visible[0].getAttribute('mesid') === '1')
          host.addOneMessage(next[1], { forceId: 0, insertBefore: visible.length ? 1 : null, scroll: false });
      }
      for (const { i, original } of patches) {
        const id = i + shift;
        const element = document.querySelector('#chat .mes[mesid="' + id + '"]');
        if (element)
          host.updateMessageElement(original, { messageId: id, messageElement: window.jQuery(element) });
      }
      if (shift || patches.length) host.refreshSwipeButtons(true, false);
    },
  };
}
async function artwork(file) {
  const thumb = host.getThumbnailUrl('avatar', file);
  const cover = '/characters/' + encodeURIComponent(file);
  // Keep the native URL, including its final file= parameter for avatar clicks.
  for (const url of [thumb, cover]) {
    const r = await fetch(url, {
      cache: 'reload',
      mode: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    check(r.ok);
    await r.blob();
  }
  for (const img of document.images) {
    const src = img.getAttribute('src');
    if (src === thumb || src === cover) {
      img.src = '';
      img.src = src;
    }
  }
}
async function sync(file, events) {
  if (busy(file)) return 'busy';
  const index = host.characters.findIndex((c) => c.avatar === file);
  const old = host.characters[index];
  const group = selected_group;
  const active = !group && !!old && String(host.this_chid) === String(index);
  const chatName = active ? old.chat : null;
  const target = await post('characters/get', { avatar_url: file });
  check(target?.avatar === file && typeof target.name === 'string' && typeof target.json_data === 'string');
  target.name = DOMPurify.sanitize(target.name);
  target.chat = String(target.chat);
  let chat;
  if (active) {
    // A new default chat on disk is for the next open. Never redirect the
    // current chat's save destination or replace an unsent composer draft.
    target.chat = chatName;
    const key = await hash(chatName);
    const history = events.flatMap((e) => e.chats.filter((c) => c.key === key));
    if (history.length) {
      chat = await planChat(target, chatName, history);
      if (!chat) return 'conflict';
    }
  }
  if (events.some((e) => e.world)) await updateWorldInfoList();
  // No await between this check and the in-memory changes.
  if (
    busy(file) ||
    selected_group !== group ||
    host.characters.findIndex((c) => c.avatar === file) !== index ||
    (old && host.characters[index] !== old) ||
    active !== (!selected_group && !!old && String(host.this_chid) === String(index)) ||
    (active && old.chat !== chatName) ||
    (chat && !chat.clean())
  )
    return 'busy';
  if (old) host.characters[index] = target;
  else host.characters.push(target);
  if (active) host.setCharacterName(target.name);
  chat?.apply();
  if (
    old &&
    $id('avatar_url_pole')?.value === file &&
    $id('form_create')?.getAttribute('actiontype') === 'editcharacter'
  ) {
    host.select_selected_character(index, { switchMenu: false });
  }
  await host.printCharacters(false);
  if (events.some((e) => e.cover !== false)) await artwork(file);
  return 'done';
}
function warn(text) {
  if (Date.now() - lastWarning < 30000) return;
  lastWarning = Date.now();
  window.toastr?.warning(text, 'Quill Live', { timeOut: 10000, preventDuplicates: true });
}
function schedule(ms) {
  clearTimeout(timer);
  if (!stopped) timer = setTimeout(tick, ms);
}
async function tick() {
  if (running || stopped) return;
  running = true;
  try {
    const data = await readJSON(journal, { cache: 'no-cache' }, 1024 * 1024);
    check(data?.version === 1);
    collect(data.events);
    document.documentElement.dataset.quillLive = 'ready';
    for (const [file, events] of pending) {
      try {
        if (events.retryAt > Date.now()) continue;
        const state = await sync(file, events);
        if (state === 'done') pending.delete(file);
        if (state === 'conflict')
          warn(
            'The active conversation changed in two places. Your current edits are untouched. Compare the saved copy before continuing.'
          );
      } catch {
        events.failures = (events.failures || 0) + 1;
        events.retryAt = Date.now() + Math.min(30000, 1000 * 2 ** events.failures);
        if (events.failures >= 6) pending.delete(file);
        warn(
          events.failures >= 6
            ? 'Could not load a saved update. Check your connection and reopen the character.'
            : 'Could not load a saved update. Quill Live will retry.'
        );
      }
    }
  } catch {
    document.documentElement.dataset.quillLive = 'waiting';
    warn('Waiting for the profile notification file. Check the Quill Live installation.');
  } finally {
    running = false;
    schedule(document.hidden ? 5000 : 1200);
  }
}
host.eventSource.on(host.event_types.APP_READY, () => {
  document.addEventListener('input', markEdit, true);
  document.addEventListener('change', markEdit, true);
  document.addEventListener(
    'click',
    (e) => {
      if (e.target.closest?.('#favorite_button')) markEdit(e);
    },
    true
  );
  host.eventSource.on(host.event_types.CHARACTER_EDITED, (e) => acknowledge(e?.detail?.character));
  host.eventSource.on(host.event_types.CHAT_CHANGED, () => {
    if ($id('avatar_url_pole')?.value !== editing) setEditing(null);
  });
  document.addEventListener('visibilitychange', () => schedule(0));
  window.addEventListener('focus', () => schedule(0));
  window.addEventListener('pagehide', () => {
    stopped = true;
    clearTimeout(timer);
  });
  window.addEventListener('pageshow', () => {
    stopped = false;
    schedule(0);
  });
  schedule(0);
});
