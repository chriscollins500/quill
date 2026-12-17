# Contributing to Quill

A useful change can be as small as a clearer warning before an export loses a field. To get started, pick a task you can reproduce with the built-in Lyra example or a tiny character you wrote yourself.

[Report a bug](https://github.com/chriscollins500/quill/issues/new/choose) · [Discuss an idea](https://github.com/chriscollins500/quill/discussions/categories/ideas) · [Report a vulnerability privately](SECURITY.md)

## Run the editor

Use Node.js 26 from the repository root. The standalone editor itself needs only a browser.

```sh
npm run build
npm test
```

## Preview the website

Run `npm run site:build` and then `npm run site:preview`. Follow the printed loopback address, including the project prefix. The builder refuses to overwrite an existing output folder. To compare another build, give both commands the same fresh folder with `-- --out=dist-next`.

The website and its browser editor are generated separately from the portable download. The editor runs inside a sandbox without profile access. Use the [optional browser tools](docs/testing.md) with `npm run test:studio` and `npm run test:website -- --export`. The second check uses the default `dist` output and requires a browser that can decode H.264. Set `SITE_URL=https://chriscollins500.github.io/quill/` to check the live version. Run `npm run site:media` only to replace the public sample screenshots and movie, with FFmpeg, Chromium and Playwright available.

The [release guide](docs/release.md) covers the version tag, checksums and signed build provenance.

Open the generated `Quill.html` in a browser. To work on the source editor or local API, run `node server.mjs` and visit the loopback address it prints. Keep the session token out of screenshots, terminal recordings and logs.

Edit the source files, then rebuild to test the exact download. The build regenerates both the standalone HTML and the optional Quill Live ZIP. Hand edits to generated files disappear on the next build.

| If you want to change | Start here | Check |
| --- | --- | --- |
| Guided creation and editor controls | [Guide](js/guide.js), [sections](js/sections.js), [app](js/app.js) | Finish a card, switch views, edit with the keyboard and reopen the export. |
| Imports and exports | [Card fields](js/card.js), [codec](js/codec.js), [packaging](js/package.js) | Reopen a tiny fixture. Check the exact changed fields, unchanged extensions and attachment bytes. |
| Scenarios, backgrounds and replies | [BYAF](js/byaf.js), [scenarios](js/tavern-scenes.js) | Use two chats with different openings. Check the selected reply, ordering and images after a round trip. |
| Live changes | [Watcher](js/tavern-watch.js), [merge](js/tavern-merge.js), [companion](extensions/Quill-Live/index.js) | Edit the same field twice while an earlier save is pending. A new chat turn must survive undo. |
| Automation | [Operations](lib/automation.mjs), [HTTP](server.mjs), [MCP](mcp.mjs) | Check both interfaces, including an invalid request and an existing output filename. |

## Show what changed

1. Create a branch from the latest default branch. Keep the change focused. For a broad redesign or a format change, [share a concrete example](https://github.com/chriscollins500/quill/discussions/categories/ideas) first.
2. For a bug, show the failing behavior before the fix. Add a repeatable test where practical. Include a control that would catch the data loss or other defect you fixed.
3. Use disposable data. A screenshot of a test name is safer than attaching a real PNG with hidden card fields. Keep personal profiles, transcripts, backups, credentials and files in `exchange/` out of commits.
4. Open a pull request with the commands you ran, the observed result and anything still untested. For visual work, include the keyboard path and a narrow-screen check. For host integration, give the browser and SillyTavern versions.

## A small preservation test

Set a custom extension to `{"count":0,"enabled":false,"caption":""}`. Change only the card's personality. Reopen the export. All three values should remain present with their original types. Then repeat with a format that cannot represent part of the character and check the warning.

Use a separate throwaway profile for live writes and a different empty folder for recovery. Verify the untouched files as well as the edited ones. A successful import alone cannot establish that the card reached the prompt. Check the host settings and the assembled prompt when changing prompt behavior.

Review the [license](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md) and [community expectations](CODE_OF_CONDUCT.md). Only submit code, artwork and examples you have permission to contribute.
