# Backyard archives in Quill

**To move a character into SillyTavern, choose Export card → SillyTavern BYAF and import it as a new character.** SillyTavern 1.19.1 only creates separate scenario chats and backgrounds on a fresh import. A replacement can skip them. Keep an editable BYAF or Quill CHARX as your backup. The [native tests](../tests/byaf-native.mjs) show which information remains in a later SillyTavern PNG or JSON export.

**For characters already in SillyTavern**, use [direct profile import and native backups](tavern.md). An editable draft from a saved chat keeps card defaults separate from chat overrides. In those drafts the conversation exclusion also removes the first assistant turn in each scenario. It keeps card greetings, scenario titles, narrative text, settings and media. An ordinary authored BYAF retains its scenario openings when conversations are excluded.

## Try it with Lyra

1. Open [Quill.html](https://github.com/chriscollins500/quill/releases/latest/download/Quill.html) in Chrome or Edge. Drop [Lyra Vale - SillyTavern.byaf](../examples/Lyra%20Vale%20-%20SillyTavern.byaf) into the editor. It contains two scenarios and no saved conversations.
2. Choose **Scenarios & images** on the import banner or in **Tools**. Ctrl+K also finds it. Select **The second needle**. In **Story**, change the narrative, greeting, examples or instructions. Choose **Make first** if that should be the default chat.
3. Use **Images** to add a portrait, change the cover or set the selected scene's background. **Settings** includes the full display name, maturity flag and per-scene generation settings. **History** shows the conversation and alternative replies without editing them.
4. Choose **Apply changes**. This updates the open draft in one undoable step. Cancel discards the panel's changes. You can create an archive from a normal card by opening the same tool, or just choose BYAF from the export menu.
5. In SillyTavern, go to **Character Management → Import Character**, select the SillyTavern copy, and use the character's chat list to switch scenes. Import the embedded lore separately if you want it active. Model and preset choices can override saved settings.

## Which copy to keep

| Choice | Best use | What travels |
| --- | --- | --- |
| **BYAF archive** | Backyard v1 exchange and editing | Native manifest, character, independent scenarios, original image bytes, backgrounds, model settings, history and extra files. Unedited native records keep their original bytes. |
| **SillyTavern BYAF** | Fresh import in 1.19.1 | Adapts dates and placeholders, makes titles unique and handles AI-only and nonalternating histories. Original records are recoverable in Quill. This host-specific variant can fall outside the Backyard v1 schema. |
| **CHARX package** | V3 working copy, batch upgrades | V3 fields and assets alongside native BYAF records. Reopen in Quill to edit all scenarios. Other CHARX readers may use only the V3 view. |

**Privacy** — Saved conversations and every alternative reply are included by default. Clear **Include saved chats and swipes** in the full export menu to omit them from all scenario records and compatibility backups in that download. The open draft, scenario openings and examples stay intact. This does not scrub other files, metadata, authored text or pictures. The guided download and batch upgrade keep history. Review these before sharing.

Quill blocks PNG and JSON downloads from an archive because they cannot carry the full set of files. SillyTavern's own exports retain the profile. They leave the separate conversations, gallery and backgrounds behind. To bring later text edits back, open the saved archive in Quill and use **Tools → Compare cards** with the newer PNG or JSON. Review the specific text fields before applying.

## How the two views relate

- The first scenario supplies the card's narrative, opening, examples and system prompt. Other distinct openings populate alternate greetings. Repeated greetings, blank openings and untitled scenes keep their own native records. Change a particular scene in **Scenarios & images** to avoid ambiguity.
- Quill converts `{character}`, `{user}` and Backyard dialogue labels to SillyTavern macros. When creating a BYAF, each additional greeting starts a scene with its own empty history. Description and personality share a native persona. Enabled lore becomes key and text pairs. Disabled entries remain disabled in the Quill copy.
- V3-only features such as group greetings, post-history instructions, scoped regex, custom extensions and lore activation rules remain in a Quill companion when needed. SillyTavern's BYAF importer only consumes the fields it recognizes. Use CHARX to carry V3 data directly. Use PNG for ordinary standalone cards before adding archive-only features.
- Quill puts additional data under `quill-v1/` in BYAF and native records under `quill-byaf/` in CHARX. A companion verifies the native JSON record digests before restoring content. If another editor changes these records without updating the companion, Quill stops to prevent a stale copy from overwriting edits. Keep the unmodified export as a backup. These checks detect divergence, not authorship.
- ZIP compression, entry order and directory metadata can change. Each archive is limited to one v1 character, 1–512 scenarios, up to 512 portraits and the shared [file, entry and byte limits](codec.md). Portraits for Backyard use PNG, JPEG, WebP or GIF. The [HTTP and MCP guide](automation.md#backyard-archives) gives the equivalent file options.

The implementation targets the [Backyard v1 specification](https://github.com/backyardai/byaf/tree/main/specs/v1), its [schemas](https://github.com/backyardai/byaf/tree/main/schemas/v1), the [SillyTavern 1.19.1 parser](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/byaf.js) and [character import route](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/endpoints/characters.js), checked December 15, 2026. See the [native BYAF checks](../tests/byaf-native.mjs) for coverage and limitations.
