# Reproduce the checks

Use Node.js 26 or later. Run the following commands at the repository root. The editor build and ordinary tests use only Node and the checked-in files.

```sh
npm run build
npm test
```

The build creates `Quill.html` and repacks `assets/quill-live.zip` from the extension source. The tests run the actual codec, migration, backup, recovery, update, API, MCP and proofreading implementations. They use generated cards and the included Lyra Vale examples. Optional fixture tests report skips when their inputs are absent.

## Browser checks

If you already have Playwright, supply `PLAYWRIGHT_PATH` as the absolute path to its Node package or let Node resolve `playwright` by name. Set `BROWSER_PATH` to the Chromium executable. These tools are optional and are never installed by the build.

- `npm run test:browser` opens the portable editor. `npm run test:served` opens its local HTTP counterpart.
- `npm run test:guide`, `npm run test:tools` and `npm run test:proofread` exercise editor workflows.
- `npm run test:storage` checks draft storage and quota handling in Chromium.
- `npm run test:exports` compares [reviewed downloads](export-review.md) and reopens a separate profile PNG on both builds.
- `npm run test:keyboard` checks the [keyboard path](keyboard-audit.md) at 320 and 768 CSS pixels in both builds.

The sandboxed studio check passed with Playwright 1.65.2 and Chrome 159. Playwright 1.62.1 tried to access the service worker API in the opaque frame when blocking workers. Keep the sandbox intact if you encounter this error.

Some browser checks write screenshots to `.validation/`. Keep these local.

## Native compatibility

Set `SILLYTAVERN_ROOT` to the root of a trusted SillyTavern installation with its dependencies. Use an isolated test installation. The reference here is SillyTavern 1.19.1. Supplying this path opts the test suite into loading code from that installation. Use `npm test` for the additional parser and sample checks, then `npm run test:st` for file interoperability.

The remaining commands also need the browser setup. [The session helper](../tests/session.mjs) starts a disposable host with temporary data. It uses the installed code and stock resources. Keep personal profiles, tokens and backups out of the checkout.

| npm script | Scope |
| --- | --- |
| `test:fields`, `test:upgrade`, `test:dialogue`, `test:lab` | Field bindings, old formats, dialogue and prompt assembly |
| `test:groups`, `test:presets`, `test:extensions` | Group chat, preset and extension effects |
| `test:trace` | [Eight prompt comparisons](prompt-trace.md) before and after a PNG round trip |
| `test:conflict` | [A new host reply during conflict review](conflict-review.md), save and encrypted restore |
| `test:byaf` | Backyard archive conversion and host import |
| `test:tavern`, `test:save`, `test:live` | Profile import, restore and live save paths |
| `test:auto`, `test:incoming` | Browser updates, active chats, concurrent edits and conflict handling |

The tests check file contents, browser state and assembled prompts. A language model can still respond differently to the same prompt.

## External BYAF fixtures

For the full BYAF and live profile checks, supply these public fixtures separately. The project does not redistribute or automatically download them.

These are the paths under `tests/external/byaf/`. The test pins their SHA-256 values. Sources checked on December 15, 2026.

- [Backyard AI archive fixtures](https://github.com/backyardai/byaf/tree/main/src/byaf/__tests__/test-archives/v1) supplied `1.byaf`, `2.byaf` and `3.byaf`, locally named `backyard-v1.byaf`, `backyard-v1-2.byaf` and `backyard-v1-3.byaf`.
- [SillyTavern PR 4701](https://github.com/SillyTavern/SillyTavern/pull/4701) supplied [Noor Shepard and Edwin Evy](https://github.com/user-attachments/files/23154025/Noor-Shepard-Edwin-Evy-Test-Characters.zip) as `st-import-pr-4701.zip`. The archive contains two BYAFs. Noor has four scenarios and shared background bytes. Edwin has two untitled scenarios and three alternate icons.
