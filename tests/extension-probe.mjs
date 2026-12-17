// Runs only on a disposable SillyTavern page with the two fixed synthetic cards.
import assert from 'node:assert/strict';

export async function extensionProbe(page, [mainId, unsharedId], expectedScripts) {
  const unexpected = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (
      /^\/api\/(sd|extra|backends|openai|generate)\//.test(pathname) &&
      pathname !== '/api/sd/comfy/workflows'
    )
      unexpected.push(pathname);
  });
  page.on('response', (response) => {
    if (!response.ok() && new URL(response.url()).pathname.startsWith('/api/'))
      unexpected.push(new URL(response.url()).pathname + ' ' + response.status());
  });
  page.on('pageerror', (error) => unexpected.push(error.message));
  const active = await page.evaluate(
    async ({ mainId, unsharedId }) => {
      const a = await import('/script.js');
      const { extension_settings: settings } = await import('/scripts/extensions.js');
      const sd = await import('/scripts/extensions/stable-diffusion/index.js');
      await sd.init();
      const imageState = () => ({
        positive: document.querySelector('#sd_character_prompt').value,
        negative: document.querySelector('#sd_character_negative_prompt').value,
        share: document.querySelector('#sd_character_prompt_share').checked,
        macros: a.substituteParams('{{charPrefix}}|{{charNegativePrefix}}'),
      });
      // The second card is a native unshare value: null, not an empty object.
      await a.selectCharacterById(String(unsharedId));
      const unshared = imageState();
      await a.selectCharacterById(String(mainId));
      const shared = imageState();
      const character = a.characters[mainId],
        extensions = character.data.extensions;
      // Exercise precedence with one field removed per step. Only the in-memory
      // test character changes, and the original values are restored immediately.
      const sources = [];
      const original = character.data.extensions;
      try {
        character.data.extensions = structuredClone(original);
        for (const key of ['chub', 'pygmalion_id', 'github_repo', 'source_url', 'risuai', 'perchance_data']) {
          sources.push(a.getCharacterSource());
          delete character.data.extensions[key];
        }
        sources.push(a.getCharacterSource());
      } finally {
        character.data.extensions = original;
      }
      const { getCharaFilename } = await import('/scripts/utils.js');
      const key = getCharaFilename();
      settings.sd.character_prompts[key] = 'local cotton jacket';
      settings.sd.character_negative_prompts[key] = 'local fog';
      const local = a.substituteParams('{{charPrefix}}|{{charNegativePrefix}}');
      delete settings.sd.character_prompts[key];
      delete settings.sd.character_negative_prompts[key];
      const fallback = a.substituteParams('{{charPrefix}}|{{charNegativePrefix}}');
      return {
        unshared,
        shared,
        sources,
        local,
        fallback,
        scripts: extensions.regex_scripts,
        risuai: extensions.risuai,
        custom: extensions.local_test,
        storedNull: a.characters[unsharedId].data.extensions.sd_character_prompt === null,
      };
    },
    { mainId, unsharedId }
  );
  // Never give permission to run scripts unless their complete data agrees
  // with the hardcoded fixture. No user-supplied card is loaded by this test.
  assert.deepEqual(active.scripts, expectedScripts);
  const regex = await page.evaluate(async (mainId) => {
    const a = await import('/script.js');
    const engine = await import('/scripts/extensions/regex/engine.js');
    const { extension_settings: settings } = await import('/scripts/extensions.js');
    const regexPanel = await import('/scripts/extensions/regex/index.js');
    await regexPanel.init();
    const labels = Array.from(
      document.querySelectorAll('#saved_scoped_scripts .regex_script_name'),
      (n) => n.textContent
    );
    const char = a.characters[mainId];
    const placements = engine.regex_placement;
    const apply = engine.getRegexedString;
    const source = 'Signal[blue  moon]';
    const asPrompt = { isPrompt: true, depth: 0 };
    const prompt = async () => {
      const history = structuredClone(a.chat);
      a.chat.push({
        name: a.name1,
        is_user: true,
        is_system: false,
        mes: source,
        extra: {},
        send_date: Date.now(),
      });
      let messages;
      const capture = (data, dry) => {
        if (dry) messages = structuredClone(data.prompt);
      };
      a.eventSource.on(a.event_types.GENERATE_AFTER_DATA, capture);
      try {
        await a.Generate('normal', {}, true);
        if (!messages?.length) throw Error('Expected a dry-run chat completion');
        return messages;
      } finally {
        a.eventSource.removeListener(a.event_types.GENERATE_AFTER_DATA, capture);
        a.chat.splice(0, a.chat.length, ...history);
      }
    };
    const before = await prompt();
    const grant = () => {
      const allowed = engine.isScopedScriptsAllowed(char);
      const ids = engine.getScriptsByType(engine.SCRIPT_TYPES.SCOPED, { allowedOnly: true }).map((s) => s.id);
      return { allowed, ids };
    };
    const denied = grant();
    let enabled, during, outputs;
    try {
      engine.allowScopedScripts(char);
      enabled = grant();
      during = await prompt();
      outputs = {
        rawUser: apply(source, placements.USER_INPUT),
        promptUser: apply(source, placements.USER_INPUT, asPrompt),
        deep: apply(source, placements.USER_INPUT, { ...asPrompt, depth: 1 }),
        wrongPlacement: apply(source, placements.AI_OUTPUT, asPrompt),
        rawOutput: apply('quartz', placements.AI_OUTPUT),
        editedOutput: apply('quartz', placements.AI_OUTPUT, { isEdit: true }),
        rawDisplay: apply('cobalt', placements.AI_OUTPUT),
        markdown: apply('cobalt', placements.AI_OUTPUT, { isMarkdown: true }),
        displayInPrompt: apply('cobalt', placements.AI_OUTPUT, asPrompt),
        slash: apply('Mira + Finch', placements.SLASH_COMMAND),
        escaped: apply('Mira  Finch', placements.SLASH_COMMAND),
        rawMacro: apply('Ari', placements.WORLD_INFO),
        reasoning: apply('echo', placements.REASONING, { depth: 2, isEdit: true }),
        tooShallow: apply('echo', placements.REASONING, { depth: 1 }),
        tooDeep: apply('echo', placements.REASONING, { depth: 3 }),
        disabled: apply('daylight', placements.USER_INPUT),
      };
      settings.disabledExtensions.push('regex');
      try {
        outputs.extensionOff = apply('quartz', placements.AI_OUTPUT);
      } finally {
        settings.disabledExtensions.pop();
      }
    } finally {
      engine.disallowScopedScripts(char);
    }
    const after = await prompt();
    return { labels, denied, enabled, revoked: grant(), outputs, before, during, after };
  }, mainId);

  const write = page.waitForResponse(
    (r) => r.url().endsWith('/api/characters/merge-attributes') && r.request().method() === 'POST'
  );
  await page.evaluate(() => {
    const share = document.querySelector('#sd_character_prompt_share');
    share.checked = false;
    share.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const result = await write;
  assert(result.ok(), 'Native unshare did not save');
  assert.equal(result.request().postDataJSON().data.extensions.sd_character_prompt, null);
  const savedNull = await page.evaluate(async (id) => {
    const a = await import('/script.js');
    const response = await fetch('/api/characters/get', {
      method: 'POST',
      headers: a.getRequestHeaders(),
      body: JSON.stringify({ avatar_url: a.characters[id].avatar }),
    });
    if (!response.ok) throw Error('Character read failed ' + response.status);
    const persisted = await response.json();
    return persisted.data.extensions.sd_character_prompt === null;
  }, mainId);

  // Manual expressions only. The shipped selector uses the local sprite route.
  const sprites = await page.evaluate(async () => {
    const { extension_settings: settings } = await import('/scripts/extensions.js');
    settings.expressions.api = 99; // EXPRESSION_API.none
    settings.expressions.showDefault = false;
    settings.expressions.fallback_expression = 'joy';
    const panel = await import('/scripts/extensions/expressions/index.js');
    await panel.init();
    const a = await import('/script.js');
    const listed = await (await fetch('/api/sprites/get?name=' + encodeURIComponent(a.name2))).json();
    const result = {};
    for (const { label, path } of listed) {
      const url = new URL(path, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/characters/'))
        throw Error('Unexpected sprite source');
      const response = await fetch(url);
      if (!response.ok) throw Error('Sprite fetch failed');
      const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
      result[label] = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
    }
    return result;
  });
  // Wait for the extension's initial fallback animation. Its selector skips
  // redundant selections of the already-displayed file, so change labels first.
  await page.waitForFunction(
    () => {
      const img = document.querySelector('#expression-image');
      return (
        img?.dataset.spriteFilename === 'joy.png' &&
        img.complete &&
        img.naturalWidth > 0 &&
        !img.classList.contains('expression-animating')
      );
    },
    null,
    { timeout: 6000 }
  );
  const shown = [];
  for (const label of ['surprise', 'joy']) {
    await page.evaluate(async (emotion) => {
      const { name2 } = await import('/script.js');
      const { sendExpressionCall } = await import('/scripts/extensions/expressions/index.js');
      await sendExpressionCall(name2, emotion, { force: true, vnMode: false });
    }, label);
    await page
      .waitForFunction(
        (emotion) => {
          const img = document.querySelector('#expression-image');
          return (
            img?.dataset.expression === emotion &&
            img.complete &&
            img.naturalWidth > 0 &&
            !img.classList.contains('expression-animating')
          );
        },
        label,
        { timeout: 6000 }
      )
      .catch(async (error) => {
        console.error(
          'Sprite failed to load',
          label,
          sprites,
          await page.evaluate(() => document.querySelector('#expression-holder')?.outerHTML.slice(-700))
        );
        throw error;
      });
    shown.push(await page.locator('#expression-image').getAttribute('data-sprite-filename'));
  }
  assert.deepEqual(unexpected, [], 'No unexpected provider calls, API failures or page errors');
  return { active, regex, savedNull, sprites, shown };
}
