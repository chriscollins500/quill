// Runs entirely within the isolated SillyTavern browser. Never call Generate without dryRun.
export async function nativeSweep({ index, cases, user, book, catalog }) {
  const app = await import('/script.js');
  const wi = await import('/scripts/world-info.js');
  const { power_user: settings } = await import('/scripts/power-user.js');
  const { textgenerationwebui_settings: sampler } = await import('/scripts/textgen-settings.js');
  const chat = await import('/scripts/openai.js');
  const { tokenizers } = await import('/scripts/tokenizers.js');
  const require = (value, message) => {
    if (!value) throw Error(message);
  };
  function update(id, value, type = 'change') {
    const control = document.getElementById(id);
    require(control, 'Missing control ' + id);
    if (typeof value === 'boolean') control.checked = value;
    else {
      control.value = String(value);
      require(control.value === String(value), 'Cannot select ' + value + ' in ' + id);
    }
    control.dispatchEvent(new Event(type, { bubbles: true }));
    if (id === 'instruct_enabled') control.dispatchEvent(new Event('change', { bubbles: true }));
  }
  await app.selectCharacterById(String(index));
  require(app.chat.length === 1 && !app.chat[0].is_user, 'Not a fresh character');
  const first = structuredClone(app.chat[0]);
  await wi.importEmbeddedWorldInfo(true);
  await app.createOrEditCharacter();
  require(app.characters[index].data.extensions.world === book &&
    Object.keys((await wi.loadWorldInfo(book)).entries).length === 4, 'Lore import failed');
  const option = Array.from(document.getElementById('settings_preset_openai').options).find(
    (o) => o.text === 'Default'
  );
  require(option, 'Missing Chat Completion Default');
  update('settings_preset_openai', option.value);
  await chat.getPresetApplicationPromise();
  require(chat.oai_settings.preset_settings_openai === 'Default', 'Chat preset not applied');
  const captures = [];
  for (const test of cases) {
    const { id, mode, context, instruct, system, sampling, preferSystem, preferAfter, enabled, story } = test;
    if (mode === 'text') {
      if (app.main_api !== 'textgenerationwebui') {
        update('tokenizer', tokenizers.LLAMA);
        update('main_api', 'textgenerationwebui');
        update('instruct_bind_to_context', false, 'input');
      }
      require(app.main_api === 'textgenerationwebui' &&
        settings.tokenizer === tokenizers.LLAMA, 'Failed to select text completion');
      if (sampler.preset !== sampling || captures.at(-1)?.mode === 'chat')
        update('settings_preset_textgenerationwebui', sampling);
      if (instruct) update('instruct_presets', instruct);
      update('instruct_enabled', Boolean(instruct), 'input');
      update('context_presets', context);
      if (story !== undefined) update('context_story_string', story, 'input');
      update('sysprompt_select', system);
      update('sysprompt_enabled', enabled, 'input');
      require(settings.instruct.enabled === Boolean(instruct) &&
        (!instruct || settings.instruct.preset === instruct), id + ' instruct mismatch');
      require(settings.context.preset === context &&
        (story === undefined || settings.context.story_string === story), id + ' context mismatch');
      require(settings.sysprompt.name === system && settings.sysprompt.enabled === enabled, id +
        ' system mismatch');
      require(sampler.preset === sampling, id + ' sampler mismatch');
      // The selected label alone cannot establish that a template took effect.
      // Verify its actual settings against the installed files independently.
      for (const [key, value] of Object.entries(catalog.context[context])) {
        if (key === 'name') continue;
        const actual = ['always_force_name2', 'single_line', 'trim_sentences'].includes(key)
          ? settings[key]
          : settings.context[key];
        const expected = key === 'story_string' && story !== undefined ? story : value;
        require(actual === expected, id + ' context property ' + key);
      }
      if (instruct)
        for (const [key, value] of Object.entries(catalog.instruct[instruct])) {
          if (key === 'name') continue;
          require(settings.instruct[key] === value, id + ' instruct property ' + key);
        }
      require(settings.sysprompt.content === catalog.sysprompt[system].content, id + ' system text');
    } else require(app.main_api === 'openai', 'Not using chat completion');
    update('prefer_character_prompt', preferSystem, 'input');
    update('prefer_character_jailbreak', preferAfter, 'input');
    require(settings.prefer_character_prompt === preferSystem &&
      settings.prefer_character_jailbreak === preferAfter, id + ' preference mismatch');
    app.chat.splice(0, app.chat.length, structuredClone(first), {
      name: app.name1,
      is_user: true,
      is_system: false,
      mes: user,
      extra: {},
      send_date: Date.now(),
    });
    let result;
    const capture = (data, dry) => {
      if (!dry) throw Error('Unexpected live generation');
      const { prompt, temperature, top_p, top_k } = data;
      result = { id, mode, prompt: structuredClone(prompt) };
      if (mode === 'text') result.parameters = { temperature, top_p, top_k };
    };
    app.eventSource.on(app.event_types.GENERATE_AFTER_DATA, capture);
    try {
      await app.Generate('normal', {}, true);
    } finally {
      app.eventSource.removeListener(app.event_types.GENERATE_AFTER_DATA, capture);
    }
    require(result &&
      (mode === 'chat' ? Array.isArray(result.prompt) : typeof result.prompt === 'string'), id +
      ' missing prompt');
    captures.push(result);
  }
  return captures;
}
