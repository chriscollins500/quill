# Upgrading older character cards

To add a verified upgrade directly, click **Save to SillyTavern** on its result row. Quill opens the original as a V3 draft, preserving local fields that a shared download can omit. This leaves batch review, so download any other pending results first. The [direct save](tavern.md#add-a-new-imported-or-upgraded-character) creates a fresh character and verifies an encrypted backup. You can leave SillyTavern open.

Open **Upgrade cards** and choose the originals. Read the changes and warnings before downloading. Quill builds a separate V3 copy. PNG, JSON and CHARX keep their format. [Backyard BYAF v1](byaf.md) becomes a V3 CHARX with native scenario files. Batch copies include chat histories. For a copy without conversations, open a single BYAF in Quill and uncheck **Include saved chats and swipes** in the export menu. [Legacy YAML](yaml.md) becomes V3 JSON. To add artwork and export a PNG, choose **Edit as new draft**, add the portrait, then use **Export card**.

For a batch, select up to 32 files or drop them together. The total input limit is 128 MiB. The editor reserves one MiB for the report and ZIP headers. Results exceeding the remaining output budget are skipped and can be retried separately. Inspect warnings and download individual files or a ZIP of verified copies. This staging area is temporary. Closing it discards the pending downloads. Ordinary single-file **Import** creates a new editable draft and keeps its upgrade report across reloads.

Keep the original files. A batch ZIP includes a private report with source filenames, character names and file digests. Anyone receiving an exported card may be able to read its hidden lore, original prompt instructions, extensions and attached files.

## What Quill recognizes

| Source | What to expect |
| --- | --- |
| Flat Tavern V1 | Quill places the character fields inside V3 data, fills empty defaults and maps old SillyTavern controls. |
| Pygmalion or Gradio | Quill recovers the name, persona, scenario, first message, example dialogue and creator comment from the six aliases below. |
| Character Card V2 | The description, prompts, greetings, tags, character version, lore and scoped extensions carry forward. A missing group-only greeting list starts empty. |
| Incomplete V3 or hybrid | An older host may put a V3 label on V2-shaped data. Quill inspects the fields even when the version already says 3.0. |
| Backyard BYAF v1 | The first scenario supplies the V3 profile. Quill retains the full set of scenes, settings, images and messages. Reopen the CHARX in Quill to export a SillyTavern BYAF. |
| Complete V3 | Quill checks the data, retains supported and opaque extensions, and refreshes the export's modification time unless explicitly hidden. |

**An upgrade preserves the writer's choices.** Empty text, zero, false and empty lists can be deliberate. A duplicate top-level field never overrides an explicit contemporary value under `data`. Review any conflict in the original if you prefer the alternate value. Arrays, including lore entries, are treated as a unit. Quill does not combine different drafts or run scripts automatically.

### Field rules

| Legacy name | Current field |
| --- | --- |
| `char_name` | `name` |
| `char_persona` | `description` |
| `char_greeting` | `first_mes` |
| `world_scenario` | `scenario` |
| `example_dialogue` | `mes_example` |
| `creatorcomment` | `creator_notes` |

1. For these six fields, preference runs from current nested name to current flat name, then nested alias and flat alias. Existing object fields can inherit missing siblings from a flat copy. Older cards with null standard fields receive empty defaults, apart from the required name. The original file remains available for review.
2. Comma-separated tag text becomes a list. One text alternate greeting remains a single greeting, including any commas. Quill preserves the author's character version and converts numeric versions to text.
3. Known older group, speaker note, favorite and World Info controls map to `data.extensions`. Review the linked world before use. A reference needs a matching local book. Quill does not fetch it. The privacy filter clears the exported favorite and drops the host's chat, avatar-path, creation-string and recursive-JSON fields. Unknown metadata can still contain private information.
4. An incomplete script receives safe disabled defaults. Complete older scripts retain their enabled state. Only allow trusted scripts in SillyTavern. Quill does not promote arbitrary script arrays outside the recognized scope.
5. A missing lorebook extensions object becomes an empty object. Missing entry extensions and V3 regex switches receive defaults. Quill retains existing keywords and dialogue syntax, including older `<USER>`, `<BOT>` and `<CHAR>` tokens recognized by [SillyTavern's macro code](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/macros.js).
6. A PNG also includes a V2 fallback for older software. [Format differences](../README.md) still apply. Keep CHARX for separate attachments. Unknown document types, unsupported versions above 3.0, invalid structures and ambiguous unsafe lore IDs stop conversion. Keep the source and use a compatible editor when a future format adds semantics Quill cannot yet reproduce.

### Imported third-party variants

Quill 1.5 also recognizes a paired `data.mes_example` object with exactly two strings named `user` and `char`, and a text-only `data.extensions.depth_prompt`. The former becomes a dialogue block and the latter a structured character note. If either variant accompanies out-of-range numeric talkativeness, Quill limits the value to 0–1. The original values stay under `data.extensions.quill_import` or a free numbered suffix. They can contain private text. Review them before sharing. A [native profile backup](tavern.md) keeps the original PNG unchanged.
