# Quill changelog

[Latest downloads](https://github.com/chriscollins500/quill/releases/latest) · [Setup and recovery](https://github.com/chriscollins500/quill/wiki) · [Report a regression](https://github.com/chriscollins500/quill/issues/new/choose)

## Quill 1.10.0 · Quill Live 1.0.2

- [Review a download](docs/export-review.md) before saving it. Quill reopens the file and lists the fields, artwork, scenarios and conversations it contains. A separate profile PNG leaves custom extensions, extra files and chat history behind.
- [Trace the opening, scenario and character’s note](docs/prompt-trace.md) in Prompt inspector. Compare the stored words with the active preset and see how two speakers use shared history.
- [Compare full scene descriptions](docs/conflict-review.md) on both sides of a conflict. If another turn arrives while Quill saves a checkpoint, you now get a fresh review instead of applying a stale choice.
- [Use the keyboard](docs/keyboard-audit.md) to switch sections, proofread, review warnings and export. Focus returns to the editor after Escape. Narrow layouts keep focus outlines and announce save status.

Keep your original drafts and export important work before changing browser or file location. Quill Live remains at 1.0.2. No extension update is needed.

## Quill 1.9.0 · Quill Live 1.0.2

### Changes from SillyTavern reach the editor

- Open a character from a profile folder in the standalone editor to follow saved card, solo chat and artwork changes. New and removed cards also appear in the open library list.
- Independent changes combine. When both editors change a field, **Review changes** offers individual choices or **Keep both copies**. Quill keeps an independent checkpoint before applying those choices.
- Local comparison data survives a browser reload. **Reconnect** restores access to the original profile. A renamed or missing source leaves the draft in place.
- Undo now starts at the latest native version after a merge. Undoing an unpublished edit keeps newly received conversation turns.

### Fixes

- A delayed native save response could clear the protection on newer typing. Quill Live checks the saved value against the current edit. Leaving a field after a completed autosave no longer blocks updates indefinitely.
- A background refresh could clear an unfinished tag or move the cursor into another lore entry. Quill now waits for unfinished tag input and restores a matching lore view.
- Promoting a portrait and receiving a new chat turn could duplicate the cover in a BYAF or CHARX export. The merge now matches artwork and preserves the selected order when identity is clear.
- A smaller chat history or gallery now triggers a recovery checkpoint before the update is applied.

### Updating

Download [Quill.html](https://github.com/chriscollins500/quill/releases/latest/download/Quill.html) and export any drafts you need before changing the file location or browser. No companion is needed to receive changes in Quill. To update an existing Quill Live installation, finish pending edits, preserve `changes.json`, update `manifest.json` and `index.js`, and reload SillyTavern once.

## Earlier milestones

| Version | Change |
| --- | --- |
| 1.8 | Optional Quill Live delivery to an already-open SillyTavern tab. |
| 1.7 | Create new, imported and upgraded characters while SillyTavern is running. |
| 1.6 | Save edits back to a linked character after verifying an encrypted backup. |
| 1.5 | Import a profile, back up linked files or a whole profile and restore into an empty folder. |
| 1.4 | Edit Backyard archives, multiple scenarios, swipes, portraits and backgrounds. |
| 1.3 | Guided character creation and batch upgrades, including legacy YAML inputs. |
| 1.2 | Explain preset, group-chat and extension behavior in card checks. |

These milestones describe development history. Check [Releases](https://github.com/chriscollins500/quill/releases) for available builds.
