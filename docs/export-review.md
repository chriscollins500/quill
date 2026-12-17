# Check a download before sharing it

Open **Export options** next to **Export card**, then expand **Compare exports before downloading**. Pick a file, choose **Inspect file** and read the results. Quill builds the file in memory and reopens it before showing the report. **Download reviewed file** uses those exact bytes. Switching formats or changing the chat setting clears the previous review.

## Send a character without sending a conversation

Choose **PNG · profile only** for a separate copy with the main portrait. Expand **Check the included text** and read it. This copy carries the name, description, personality, card scenario, first message, example dialogue, creator and character version. Quill redraws the portrait as a still image. It starts the card from new defaults, so private extension data, scripts, lore, alternate openings, creator notes and supporting files stay behind. Quill keeps your full draft intact.

A greeting can quote a conversation. A portrait can contain a name. Check both yourself. If attribution or usage terms are in a field that this copy leaves behind, keep those terms with any copy you share.

## Compare the options

We used a fictional lighthouse keeper with a second portrait, a background, two scenarios, two saved messages, an alternate reply, a private file and a custom extension.

| File | In the copy | What to check |
| --- | --- | --- |
| Profile PNG | One still portrait, the selected profile fields and a V2 fallback | No saved turns, extra files or custom extensions. The scenario field survives even when the count of archive scenarios is zero. |
| CHARX | Both portraits, both scenarios, the background, extension and extra file | Quill recovers the scene records. SillyTavern reads the V3 card and supported assets. Importing that card alone does not recreate the conversations. |
| BYAF | The two native scenario records and their artwork, plus data for Quill to restore | SillyTavern reads the first scenario into the profile and skips the custom extension. Use **SillyTavern BYAF** and import it as a new character for separate chats. |
| Either archive with history cleared | Both scenarios, artwork, the custom extension and extra file | Zero saved messages or alternate replies. Titles, scene text and other files are still present. |

The full PNG shortcut stays available for ordinary cards. Quill does not silently flatten a multi-scenario archive into a PNG. **Profile only** is a deliberate choice. JSON exports can contain embedded data and references, but do not bundle separate files.

The details compare field values and file contents when reopened in Quill. A field can be restored by Quill even if another reader ignores it. An archive's file list reflects reopened paths, including scenario records. It does not list ZIP packaging details. Direct saves to SillyTavern keep their separate backup and history protections.

## Reproduce the comparison

Run `npm run build`, then `node --test tests/export-review.test.mjs` and `npm run test:exports` with the [local test setup](testing.md). Setting `SILLYTAVERN_ROOT` adds an independent check with the native PNG, CHARX and BYAF parsers. The browser check opens the portable file and the served editor, removes history from a single download, then reopens the profile PNG to verify both embedded card versions.
