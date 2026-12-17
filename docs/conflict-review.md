# When a reply arrives during conflict review

Suppose you edit a ferry scene in Quill and someone changes the same scene in SillyTavern. Your draft puts the ferry at the west pier. SillyTavern puts it at the east pier. Both descriptions start with the same schedule and end with different instructions.

1. Click **Review changes**. The short previews start near the first difference. For long text, expand **Compare full text** to read both endings. Tab into either text area to scroll with the keyboard.
2. Choose **Keep mine** or **Use SillyTavern** for the disputed field. **Keep both copies** opens the host version and leaves the previous draft in **My cards** as a separate checkpoint.
3. If SillyTavern changes again, close the warning and reopen **Review changes**. Quill requires a fresh choice. A checkpoint that finished just as a reply arrived stays in **My cards**.
4. **Apply choices** updates your draft. To write the result to the profile, use **Save to SillyTavern** and choose where to save the encrypted backup.

The automatic backup contains SillyTavern’s version immediately before the save. Restore it into an empty folder. In this example, the restored scene uses the east pier, even if you chose the west pier in Quill. Both versions should contain the latest reply and all its alternatives.

## Reproduce the timing test

Follow the browser and native setup in [Reproduce the checks](testing.md), build the portable editor with `npm run build`, then run `node tests/tavern-conflict-native.mjs`. The check uses two temporary profiles, a fictional card and a generated transcript. It needs no downloaded card fixtures or model service.

The first SillyTavern session opens a 513-turn conversation. The test drops the profile folder into the standalone editor, changes the same scene in both apps and pauses twice.

| Timing | Expected behavior |
| --- | --- |
| The host adds a question after **Keep mine** is selected but before **Apply choices**. | Quill rejects the stale decision. No checkpoint or profile write occurs. |
| The host adds a reply with three choices while the browser acknowledges the saved checkpoint. | Quill checks the source again. The old decision stays unapplied and the checkpoint is readable independently. |
| The writer reopens review and chooses again. | No radio choice carries over. Both full narratives are available. The new draft includes 515 turns with the second of the three replies selected. |

The second pause delays the return from the real IndexedDB save. It does not delay the host or replace the comparison logic. The test passes the reviewed browser draft to Quill’s save code using a filesystem adapter restricted to the synthetic chat. It compares every saved JSONL row, allowing only the selected scene and a refreshed integrity token to change. Finally it restores the encrypted backup in a second SillyTavern session, checks the original chat byte for byte and reopens both versions in Quill and SillyTavern.
