<p align="center">
  <a href="https://chriscollins500.github.io/quill/"><img src="site/media/social.png" width="100%" alt="Quill — Character studio for SillyTavern. Lyra Vale beside a map of the stars."></a>
</p>

<p align="center">
  <strong><a href="https://chriscollins500.github.io/quill/studio/">Open the studio</a> · <a href="https://github.com/chriscollins500/quill/releases/latest/download/Quill.html">Download Quill.html</a> · <a href="https://chriscollins500.github.io/quill/media/tour.mp4">Watch the 30-second tour</a></strong>
</p>

<p align="center">
  <a href="https://github.com/chriscollins500/quill/actions/workflows/checks.yml"><img src="https://github.com/chriscollins500/quill/actions/workflows/checks.yml/badge.svg?branch=main" alt="Linux and Windows project checks"></a>
  <a href="https://github.com/chriscollins500/quill/actions/workflows/codeql.yml"><img src="https://github.com/chriscollins500/quill/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL"></a>
  <a href="https://github.com/chriscollins500/quill/actions/workflows/pages.yml"><img src="https://github.com/chriscollins500/quill/actions/workflows/pages.yml/badge.svg?branch=main" alt="Publish and verify GitHub Pages"></a>
</p>

**Quill** helps you write a character, see how their first conversation opens and carry them into [SillyTavern](https://github.com/SillyTavern/SillyTavern). Start with a guided draft or drop in an existing card. You can edit, proofread and export without an account, API key or model.

| Where to start | What to expect |
| --- | --- |
| [Online studio](https://chriscollins500.github.io/quill/studio/) | Try the editor with Lyra Vale. Drafts stay in memory. **Export before closing or reloading.** This edition has no SillyTavern profile access. |
| [Quill.html](https://github.com/chriscollins500/quill/releases/latest/download/Quill.html) | Download one file and double-click it. Work offline with browser autosave, checkpoints and optional access to a local profile. Use desktop Chrome or Edge for folder access. |
| [Quill Live](https://github.com/chriscollins500/quill/releases/latest/download/quill-live.zip) | Optional SillyTavern extension that picks up Quill saves in an open tab. [Setup instructions](https://github.com/chriscollins500/quill/wiki/Live-editing) |

[Website](https://chriscollins500.github.io/quill/) · [Field guide](https://github.com/chriscollins500/quill/wiki) · [Release notes](CHANGELOG.md) · [All downloads](https://github.com/chriscollins500/quill/releases/latest) · [SHA-256 checksums](https://github.com/chriscollins500/quill/releases/latest/download/SHA256SUMS)

## Make your first card

1. Choose **Create with guide**. Give the character a name, a habit and a reason to talk to the reader. Add a portrait if you have one.
2. Write a **First message**. Use `{{user}}` for the reader's name. Choose **Preview** and try to answer the opening yourself.
3. Choose **Check card**, then **Download PNG**. The picture carries your writing inside it. Keep the original file, as a screenshot loses the card data.
4. In SillyTavern, choose **Character Management → Import Character** and select the PNG. Open a new chat and connect your model to start the conversation.

[![Quill's guided editor showing Lyra's opening and how it appears to a reader](site/media/guide.webp)](https://github.com/chriscollins500/quill/wiki/Your-first-card)

**Need a premise?** [Write a museum keeper from scratch](https://github.com/chriscollins500/quill/wiki/Your-first-card), or try the [Lyra Vale PNG](https://github.com/chriscollins500/quill/raw/main/examples/Lyra%20Vale.png). Lyra maps the stars above a floating city. Tonight, someone is taking them away.

## Go deeper

| Task | Try this |
| --- | --- |
| Give the character a voice | [Compose example dialogue](docs/dialogue.md), add alternate greetings and compare the openings in Preview. Press **F7** for [offline English spelling and grammar](docs/proofreading.md) with Harper. |
| Find a missing instruction | Use the [Prompt inspector](docs/lab.md) to check a Chat Completion preset or Text Completion template. It estimates how a field can enter a one-to-one prompt. Host settings, groups, extensions and the model can change the outcome. |
| Update older cards | Open [Tools → Upgrade cards](docs/upgrade.md). Review mappings and warnings before saving new V3 copies. **Compare cards** lets you bring selected edits across. |
| Give each scene its own artwork | Drop in the [two-scene Lyra archive](https://github.com/chriscollins500/quill/raw/main/examples/Lyra%20Vale%20-%20SillyTavern.byaf). Use [Scenarios & images](https://github.com/chriscollins500/quill/wiki/Scenarios-and-artwork) to change a background, opening or preferred scene. |
| Find a specific field | Press **Ctrl+K** to jump to a field or tool. Edit the lorebook, group greetings, prompt overrides, assets and extension data in the full editor. |

### Pick the file that fits

Open **Export options → Compare exports before downloading** to [review what each file carries](docs/export-review.md). Choose **PNG · profile only** to share the portrait and basic writing while keeping your archive private. Read the included text before sharing.

- **PNG** carries a portrait with V3 card data and a V2 fallback. **JSON** is useful for inspecting or scripting the text. Check warnings when exporting V2.
- **CHARX** bundles V3 data and attachments. A Quill CHARX can also carry original Backyard scenario records. Other readers may only use the V3 view.
- **BYAF** keeps Backyard scenarios, artwork and settings together. To bring them into SillyTavern 1.19.1 as separate chats with backgrounds, export **SillyTavern BYAF** and import as a **new** character. A replacement can skip these files.

> [!IMPORTANT]
> Scenario archives can include private chats and alternate replies. In the full export menu, clear **Include saved chats and swipes** to exclude them from that download. Inspect the remaining text, files and metadata before sharing. Keep a private working copy.

[Format guide](https://github.com/chriscollins500/quill/wiki/Formats-and-upgrades) · [BYAF conversion details](docs/byaf.md) · [Binary format limits](docs/codec.md)

## Work with a running SillyTavern

In the downloaded editor, choose **SillyTavern → Choose profile folder** and select the folder containing `characters` and `chats`.

- **Follow edits.** Open a character from the profile. Quill follows saved changes to the linked draft, including solo chats and supported artwork. Independent changes merge. If both apps edit the same field, review each choice or keep both copies.
- **Save deliberately.** Let an active reply finish. **Save to SillyTavern** shows the proposed changes. Choose a backup folder outside the profile and a passphrase. **Back up and save** verifies an encrypted backup before writing. New and imported cards get new filenames.
- **Update an open tab.** Install [Quill Live](https://github.com/chriscollins500/quill/releases/latest/download/quill-live.zip) once per profile and reload the tab once. It can defer updates while the tab is busy. Following changes from SillyTavern into Quill works without the extension.

For recovery, close SillyTavern and choose **Back up full profile**. This includes group conversations, settings and credentials for the selected profile. Store the encrypted `.qst` file and passphrase separately. Verify before restoring to an empty folder. Keep separate exports of browser drafts.

[Live editing tutorial](https://github.com/chriscollins500/quill/wiki/Live-editing) · [Backups and recovery](https://github.com/chriscollins500/quill/wiki/Backups-and-recovery) · [Profile and command-line reference](docs/tavern.md)

## Build and automate

Use Node.js 26 or later in the source checkout. The checked-in components are enough to build the standalone editor and run the standard tests.

```sh
npm run build
npm test
```

The build produces `Quill.html` and `assets/quill-live.zip`. See [testing](docs/testing.md) for the optional browser and SillyTavern 1.19.1 checks, including group chats, presets, extensions and concurrent edits.

| Interface | Start | Discover |
| --- | --- | --- |
| Local REST API | Run `node server.mjs`. Use the bearer token it prints. | Authenticated `GET /api/v1/openapi.json` |
| MCP over stdio | Configure your client to run `node` with the absolute path to `mcp.mjs` as one argument. | List tools in the client. Try `card_inspect` or `card_export`. |

Both interfaces accept card data or files in `exchange/`. Use trusted clients and keep private files elsewhere. They have no access to browser drafts or the linked profile. [API examples and MCP configuration](docs/automation.md)

## Join the project

[Project board](https://github.com/users/chriscollins500/projects/4) · [Release verification](docs/release.md) · [Site development](CONTRIBUTING.md#preview-the-website)

[Ask a question](https://github.com/chriscollins500/quill/discussions/categories/q-a) · [Get help](SUPPORT.md) · [Report a bug](https://github.com/chriscollins500/quill/issues/new/choose) · [Report a vulnerability privately](SECURITY.md)

[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md)

Quill's original code is [MIT licensed](LICENSE) © 2026 Chris Collins. Bundled components retain [their own terms](THIRD_PARTY_NOTICES.md).
