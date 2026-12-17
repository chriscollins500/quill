// This function is evaluated by Playwright in the isolated official frontend.
// No imports outside that frontend. No generation endpoint or model is used.
export async function probeGroup({ indices, tests }) {
  const a = await import('/script.js');
  const g = await import('/scripts/group-chats.js');
  const members = indices.map((i) => a.characters[i].avatar);
  const response = await fetch('/api/groups/create', {
    method: 'POST',
    headers: a.getRequestHeaders(),
    body: JSON.stringify({
      name: 'Observatory committee',
      members,
      generation_mode: g.group_generation_mode.SWAP,
      activation_strategy: g.group_activation_strategy.LIST,
      disabled_members: [],
      chats: ['First session'],
      chat_id: 'First session',
      fav: false,
    }),
  });
  if (!response.ok) throw Error('Group creation failed ' + response.status);
  const { id } = await response.json();
  await g.getGroups();
  const group = g.groups.find((group) => group.id === id);
  const random = Math.random;
  const status = a.online_status;
  const textarea = document.querySelector('#send_textarea');
  const results = [];
  const pick = () =>
    a.chat.map(({ name, mes, original_avatar }) => [name, mes, members.indexOf(original_avatar)]);
  // Both ends of the native greeting lottery, over a new chat each time.
  const openings = [];
  let errors = [],
    turns,
    armed,
    captured;
  const capture = (request, dryRun) => {
    if (!dryRun) {
      errors.push('Unexpected live generation');
      return;
    }
    if (armed) captured.push(structuredClone(request.prompt));
  };
  function queueReady() {
    // Native speaker selection requires a connected status. Switch to offline
    // as soon as its queue exists, before any member starts generating.
    Math.random = random;
    a.setOnlineStatus('no_connection');
  }
  async function record(chid) {
    try {
      if (a.online_status !== 'no_connection' || !g.is_group_generating || Number(a.this_chid) !== chid)
        throw Error('Unexpected group state.');
      const speaker = a.characters[chid].name;
      captured = [];
      armed = true;
      // Real speaker, real group, normal prompt path, no model. SillyTavern's
      // enclosing non-dry Generate then returns at its offline check.
      await a.Generate('normal', {}, true);
      if (captured.length !== 1 || !Array.isArray(captured[0]))
        throw Error('Expected one native dry prompt, got ' + captured.length);
      turns.push({ speaker, messages: captured[0] });
    } catch (error) {
      errors.push(String(error));
    } finally {
      armed = false;
    }
  }
  const hooks = [
    [a.event_types.GROUP_WRAPPER_STARTED, queueReady],
    [a.event_types.GROUP_MEMBER_DRAFTED, record],
    [a.event_types.GENERATE_AFTER_DATA, capture],
  ];
  try {
    Math.random = () => 0.125;
    if (!(await g.openGroupById(id))) throw Error('Group did not open');
    openings.push(pick());
    Math.random = () => 0.875;
    await g.createNewGroupChat(id);
    openings.push(pick());
    // Exercise persistence through the native group chat read and write routes.
    // An accidental fresh opening here would select primary greetings instead.
    a.chat.splice(0);
    Math.random = () => 0.125;
    await g.getGroupChat(id);
    Math.random = random;
    openings.push(pick());
    const fresh = structuredClone(a.chat);
    const metadata = structuredClone(a.chat_metadata);
    const loaded = g.getGroupMembers(id).map((c) => ({
      name: c.name,
      talkativeness: Number(c.talkativeness),
      stored: c.data.extensions.talkativeness,
      greetings: c.data.group_only_greetings,
      nickname: c.data.nickname,
    }));
    for (const [type, listener] of hooks) a.eventSource.on(type, listener);
    for (const test of tests) {
      group.activation_strategy = g.group_activation_strategy[test.strategy];
      group.generation_mode = g.group_generation_mode[test.mode];
      group.disabled_members = test.muted.map((i) => members[i]);
      await g.editGroup(id, true, false);
      a.updateChatMetadata({ ...metadata, ...test.overrides }, true);
      turns = [];
      a.chat.splice(0, a.chat.length, ...structuredClone(fresh));
      // The manual no-reply path commits this input itself. For the other
      // probes, put it in the chat that the native dry run will examine.
      if (!test.waitForManual)
        a.chat.push({
          is_user: true,
          is_system: false,
          name: a.name1,
          mes: test.input,
          send_date: Date.now(),
          extra: {},
        });
      textarea.value = test.automatic ? '' : test.input;
      a.setOnlineStatus('isolated group probe');
      Math.random = () => test.roll;
      const options = test.force === undefined ? {} : { force_chid: indices[test.force] };
      await g.generateGroupWrapper(Boolean(test.automatic), 'normal', options);
      Math.random = random;
      if (
        test.waitForManual &&
        (a.chat.length !== fresh.length + 1 || a.chat.at(-1)?.mes !== test.input || !a.chat.at(-1)?.is_user)
      )
        throw Error('Manual input was not committed by SillyTavern');
      if (errors.length) throw Error(test.id + ': ' + errors.join(' / '));
      results.push({ id: test.id, turns });
    }
    return { openings, loaded, results };
  } finally {
    Math.random = random;
    textarea.value = '';
    a.setOnlineStatus(status);
    for (const [type, listener] of hooks) a.eventSource.removeListener(type, listener);
  }
}
