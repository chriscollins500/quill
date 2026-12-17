# Import and recover a SillyTavern library

**For recovery, choose Back up full profile.** This keeps the original files, including chats, settings, backgrounds and credentials. Treat the encrypted `.qst` file as private. Keep its passphrase separately. Quill has no password reset.

## Start with a folder

1. Double-click [Quill.html](https://github.com/chriscollins500/quill/releases/latest/download/Quill.html) in desktop Chrome or Edge. Leave SillyTavern running for character saves. Close it for a full profile backup or recovery.
2. Choose **SillyTavern** in the toolbar or **Tools → SillyTavern backups**. You can also press Ctrl+K and search for “SillyTavern”.
3. Click **Choose profile folder**. Usually this is `SillyTavern/data/default-user`. For a named account, choose its folder inside `data`. If you select the installation or the data folder using the desktop picker, choose one of the profiles Quill finds there. You can also drop a profile folder onto the panel.
4. Check the character list and any library notices. Choose the action below that matches what you want to do.

| Action | What you get |
| --- | --- |
| **Open** beside a character | A new local, autosaved draft with the original card defaults, solo chats as scenarios, available alternate portraits and supported chat backgrounds. The active chat is first when identified. |
| **Open card only** then **Open** | A new draft from the PNG alone. Useful when you want to share a card without bringing private conversations into the editor. |
| Check one or more characters and choose **Back up selection** | The selected native files and known links. Review the list carefully. A shared group brings in its other members, their individual histories and further groups. |
| **Back up full profile** | Every readable regular file and directory under the chosen profile, including empty folders, all characters and chats, groups, drafts stored there, alternate artwork, shared backgrounds, lore, attachments, presets, settings, local extensions, credentials, backups and unknown files. |

The profile ends at that folder. Installation code, external links, globally installed extensions, other accounts, server configuration, the account database, external model files and browser storage such as Quill drafts are outside it. Opening a character makes a local draft. Changes reach the profile only when you confirm a direct save.

## Follow SillyTavern in Quill

Open a character from a profile folder in desktop Chrome or Edge. **Following SillyTavern** appears below the filename. The same connection starts after a successful direct save of a new or imported character. No extension is needed for incoming changes. Quill watches the **open linked draft**. A plain exported PNG or a folder opened through a file upload is a snapshot.

- **While chatting**, save changes in SillyTavern as usual. Quill picks up the PNG, solo conversations, scenario overrides, selected replies, available alternate portraits and linked backgrounds. **Open card only** follows just the PNG. Group conversations, shared settings and files outside this editable view remain in SillyTavern. Use a full profile backup for recovery.
- **While editing**, Quill waits for open dialogs, text composition, pending local saves and unfinished controls like the tag box. It combines independent changes. For example, a new reply and description from SillyTavern can arrive alongside an unpublished personality and chat scenario in Quill. **Saved locally** means the draft is in this browser. Publishing back always requires **Back up and save**.
- **If both editors change the same thing**, choose **Review changes**. Pick **Keep mine** or **Use SillyTavern** for each field, then **Apply choices**. You can close the review without applying anything. If another update arrives during review, close it to compare again. When chats, media or attachments cannot be matched safely, Quill offers to use the native version or to keep separate copies.
- **Keep both copies** opens the current native version and stores the complete previous editable draft as an independent checkpoint in **My cards**. **Apply choices** also makes a checkpoint. Open it to compare or create a separate editable copy. Quill also checkpoints a draft before it accepts a removed chat, reduced message or swipe count, or smaller gallery. These local copies can include private conversations. They use browser storage and never replace a profile backup.
- **Undo** begins at the latest native version after an update. Remaining local edits can be undone together without taking new turns out of the conversation. Quill sets aside the older undo steps because they referred to an earlier set of native files.
- **While browsing the profile**, new and removed characters update the library list. Search and remaining backup selections stay in place. Quill never switches your editor to a newly discovered card.
- **Pause** stops following the draft. Choose **Reconnect** after a pause or browser reload and select the original profile. Quill remembers what you edited locally, including when changes arrived while disconnected. For a pre-1.9 linked draft whose source changed before it could be compared, choose **Keep both copies**. Missing, renamed or unreadable sources leave your draft in place. For a renamed PNG, open it as a separate draft and use **Tools → Compare cards**.

Only changes saved to the selected local profile are visible to Quill. The browser can suspend an inactive tab. Leave it open and return to it to catch up. No folder handle, password or profile access is given to REST or MCP. See the [two-way tests](../tests/tavern-incoming-native.mjs).

## Automatic updates with Quill Live

**One-time setup**

Use the optional **Quill Live 1.0.2** for the opposite direction, from Quill into an already-open SillyTavern tab. If you already use an older copy, let pending updates finish and keep the existing `changes.json` when updating `index.js` and `manifest.json`.

1. In Quill, open **SillyTavern → Quill Live · Automatic updates → Get Quill Live**. The same [quill-live.zip](../assets/quill-live.zip) is included with this project.
2. Extract the ZIP into `SillyTavern/data/default-user/extensions` or the equivalent folder for your account. The resulting path should end in `extensions/Quill-Live/manifest.json`. The same folder contains `index.js` and an initially empty `changes.json`. Avoid an extra nested folder. Keep the exact folder name.
3. If SillyTavern is running, finish any unsaved edits and reload each open tab **once** to load the extension. Check **Extensions → Manage extensions** for **Quill Live**. No server restart is needed. Each profile needs its own copy. Quill does not install the extension automatically.

**While chatting**

- Save through Quill’s direct save flow. **Update sent to Quill Live** confirms a local notification. An enabled tab normally checks about every 1.2 seconds while visible and on return to the tab. Background tabs can take longer. Downloading an exported card or manually copying files does not send a notification.
- New characters appear without changing your selection, search or open chat. Changes to your active character can update its fields, portrait, scenario, saved opening and selected swipe. The current conversation stays pinned even when the character’s preferred chat changes on disk. Existing conversation turns remain separate from default card greetings.
- Leave a draft reply in the composer if you like. Finish generation and avoid saving the same fields from both apps at once. Quill Live defers changes while an editor, dialog, swipe, generation or native save is busy. It checks again after reading from the server. If you see a conflict warning, preserve your local edits and compare the saved copy before deciding which version to keep. Never force an overwrite to dismiss an integrity warning.
- When the extension is missing, disabled or cannot read the signal, the native save still works. If Quill reports a notification failure, let any pending edits finish and refresh the tab manually. Repeating the import could create a duplicate. Disable Quill Live in the account’s extension manager and reload once to turn it off.

**What the extension reads**

Quill writes a short notification only after verifying the backup and new files. The profile’s `extensions/Quill-Live/changes.json` keeps at most 64 recent notices or 1 MiB, including character filenames, timestamps, identifiers, change flags, counts and hashes. Keep that metadata private. Chat titles, text, prompts, portraits, credentials and passphrases are excluded from the notices. The running client reads the current character, images and any relevant active chat through its own signed-in SillyTavern server. Quill Live has no external service, API key, separate port or background executable. Its changes affect the open tab. Profile saves still require the Quill editor and a writable local folder. See the [tested scope](../tests/tavern-auto-native.mjs).

## Add a new, imported or upgraded character

1. Start in the guide, use **New card**, import a file or choose **Upgrade cards**. Choose **Save to SillyTavern** in the guide’s final step, on a verified upgrade row, under **SillyTavern** or in **Export options**. The upgrade action opens that source as a new V3 draft and exits batch review.
2. Select your local account folder. Review the proposed PNG, extra files and any warnings. A name collision produces an unused filename. When required to keep artwork separate, the internal name changes too. An unlinked draft always adds a new character. To update an existing one, follow the next section.
3. Choose a **Backup folder** outside the profile and enter the same passphrase twice. **Back up and save** verifies an encrypted copy of the new native files before writing anything into the profile. Keep the passphrase separately.
4. With Quill Live enabled, look for your new character in the list. Otherwise refresh the tab. The saved draft in Quill now links to the new PNG. If the source included archive files, the source draft also stays under **My cards** for archive-specific details.

### What gets added
Quill writes a PNG with both V3 and V2 card data. A missing portrait uses a neutral image. A non-PNG cover gets a PNG rendering with the original image retained separately. Supported archive images can appear in the character’s artwork or gallery. A BYAF save includes every scenario, saved message and swipe, even if you unchecked a box for a separate BYAF download. Review those private contents before choosing a shared account. Preserve the original archive for fields outside SillyTavern’s native formats. The new native files are limited to 64 MiB each and 256 MiB in total. The [format limits](codec.md) also apply.

A missing, explicitly linked World Info book can be created from a matching embedded book. Review this file carefully because other characters may already reference it. Existing books remain unchanged. For an embedded book without a link, choose **More → Import Card Lore** in SillyTavern to activate it. Direct save does not enable scripts or extensions.

## Save edits back to SillyTavern

1. **Open it from the library.** Choose **SillyTavern → Choose profile folder → Open** beside the character. Use the profile that contains the original. The filename appears above the editor. Quill also keeps your working draft in this browser.
2. **Edit the character.** Edit the card normally. For a particular conversation use **Scenarios & images**. **Make first** changes the active chat. Picking a swipe previews it. Use **Make active** to save that reply choice, then **Apply changes**. The card's default scenario and prompts stay separate from existing chat overrides.
3. **Review the file changes.** Let any active reply finish. Pause edits to this character and its linked chats in all tabs. Click **Save to SillyTavern** above the editor or in **Tools**. If prompted, reconnect the original profile. Check the filename, changes, backup contents and missing references. A group can bring other characters and their private chats into the backup.
4. **Choose Backup folder** outside the profile. Enter and confirm a passphrase. Click **Back up and save** and grant the browser write access if requested. Quill saves a fresh, uniquely named encrypted `.qst`, reads it back and compares the decrypted bytes to the original files before editing. It remembers the folder for further saves to this draft in the same page session. Keep the passphrase separately.
5. **Wait for Saved to SillyTavern.** Quill checks each changed file and reopens the character. The local undo stack starts over. Keep the backup name shown on the confirmation screen. Wait for the automatic update in each active tab. If Quill Live is unavailable, refresh before continuing.

**What stays linked.** Quill keeps the original character PNG filename and patches the relevant fields inside its native records. A new character name leaves the chat directory and group memberships linked to the same PNG. When needed, it copies expression images to the new name and preserves the originals. Changing the cover adds the previous portrait to the gallery. Non-PNG covers use a single frame in the PNG, while existing alternate files stay unchanged. New artwork receives unique filenames. Unchanged chats, groups and backgrounds stay in place. Existing chat titles and portrait labels correspond to filenames. To preserve links, use **Duplicate** for a new scene title or add a new portrait instead of renaming an existing one.

**Which drafts can update an existing character?** A draft opened from a profile in Quill 1.6 or later or successfully saved directly in 1.7 carries a source fingerprint. To apply changes from a different draft, open the original from the library and use **Tools → Compare cards**. Use **Open card only** for PNG fields. Open the full character to work on saved chats and their images. Quill never stores folder permissions or passphrases in the draft.

### While the server is running
Quill writes directly to the profile folder on this computer. The hosting account must have local filesystem access. Changes in unrelated settings, chats and caches can continue. Quill requests exclusive browser writes, checks the originals again after creating the backup and updates the character PNG last. Changing a portrait clears its unchanged, derived thumbnail so SillyTavern can regenerate it. Changed chats receive a new integrity value. SillyTavern 1.19.1 can reject an old tab’s chat save when both versions have integrity values and the server check is enabled. Older chats can lack these values. The server and other programs do not share Quill’s browser lock. Avoid concurrent edits to the same files.

### If a save stops
Changed originals, conflicting names, unsupported edits or a failed backup can stop a save. If SillyTavern saved another change, close the save review and let Quill catch up. Choose **Reconnect** if needed. Check the merged draft before starting a new save. After a write error, Quill tries to reverse completed writes in reverse order, provided each destination still matches its intended content. It reports files requiring recovery. A crash or loss of access can interrupt this process. Close SillyTavern for recovery. Use **Open backup** to recover into a separate empty folder and compare with the affected files. See the [running server tests](../tests/tavern-live-native.mjs).

The automatic backup covers the original character and its linked selection. Use **Back up full profile** for global settings, credentials, unrelated characters and every background. The browser needs writable directory handles for saving. The fallback file picker alone cannot grant write access. The scene planner limits changes to 64 MiB per file and 128 MiB combined, with a 384 MiB limit for staged originals and replacements. See [native save checks](../tests/tavern-save-native.mjs).

## Make and verify a backup

1. Close SillyTavern for a full backup. Review **File breakdown** and **Files to include**. Selected backups also show **Chats and scenarios** and any missing references. Check that you intended to include each additional character.
2. Enter and confirm a unique passphrase of 10–1,024 characters. Use a long random one stored in your password manager. Choose **Save backup** and a fresh filename outside the source profile. Allow enough space for the source file sizes, the inventory and authentication tags.
3. Wait for **Backup verified**. Quill reopens the file and verifies its contents. If your browser offers **Download backup**, open the downloaded file separately with **Open backup → Verify backup**. The download path cannot verify the file on disk automatically.
4. Keep the original until you have tested a restore. If the profile changes during capture, close all writers, reselect the profile and retry with a new filename.

The alternate folder picker can omit hidden files and empty folders, so Quill only offers selected backups in that mode. If a browser refuses access to a file, use the command line below. For complete Windows recovery use the command line if your browser or device policy filters entries. Quill can only inventory what the operating system and picker expose.

## Restore safely

1. Close SillyTavern. Open the same **SillyTavern** panel and choose **Open backup**, or drop a `.qst` on that panel. Use **Verify backup** and review the file list. This step writes nothing.
2. Choose **Restore to empty folder** and select a new, empty directory outside the live profile. Keep this window open. Quill authenticates the entire backup before writing, then verifies each file against the backup as it restores it.
3. Wait for **Restore complete**. Use **Open restored folder** to inspect the characters. The destination now contains the profile contents directly, such as `characters`, `chats` and `backgrounds`.
4. To use a complete recovery, keep the previous profile intact under a separate name while SillyTavern is closed. Put the verified recovered folder in its place under the same account handle, for example `data/default-user`. For a different installation, follow [SillyTavern's data migration instructions](https://docs.sillytavern.app/installation/updating/). Confirm the expected account, chat list, active replies, groups and artwork before retiring an old copy. Only activate a trusted profile. Extensions may execute when the host starts.

A selection restores a partial directory tree. Inspect it in a separate test profile before transferring anything to an existing account. Quill never merges histories or replaces an occupied profile. Do not import a `.qst` using SillyTavern's **Import Character** command.

If verification fails, check the passphrase and the original archive. If a restore stops or a directory contains `quill-restore-incomplete.txt`, keep that directory out of service. Partial output can contain plaintext secrets. Correct the problem and retry in a **different empty directory**. A restore is not an atomic filesystem transaction. Do not let another process write to the source or destination during either operation.

## What the editor and selected backups cover

- **Editing** — Open **Tools → Scenarios & images**. Each solo JSONL can supply a narrative, prompt, examples, model settings, active reply, alternatives and art. Card greetings and prompts stay independent from saved scenarios when edited. CHARX and both BYAF variants carry that separation for Quill. SillyTavern's BYAF importer uses the first scenario for character fields. Its PNG export cannot carry the external chats.
- **Privacy** — A draft and ordinary exports are unencrypted. For a direct import with saved chats, uncheck **Include saved chats and swipes** to remove all turns, including scene openings. Card greetings, scene titles, narrative overrides, examples, settings, images and unrelated attachments remain. Review them before sharing. Embedded character payloads in secondary PNG artwork are removed only from the editable copy.
- **Limits of editing** — A scenario supports one active background. Additional pictures stay available in the picker. System messages are labeled, dates may be approximated and messages may contain host metadata that has no BYAF field. An unreadable date uses the Unix epoch with a warning. Keep native backups for exact timestamps, roles, branches, group settings, all swipes, links and unsupported data. Overlarge or malformed drafts can still be backed up as native files.
- **Selection** — The planner reads explicit local references and uses profile settings for links. It includes recognized character galleries, sprite folders, group definitions and histories, referenced World Info, persona images, local chat media and supported attachments. It does not download URLs or interpret chat prose as paths. A selection excludes global settings, secrets, extension code, unlinked files and other data outside the supported categories. Some links depend on settings that only a full recovery can reestablish. Missing or ambiguous links are reported where detectable. The full profile preserves even unknown formats and unreferenced backgrounds.

## Local command line

Run these examples from the project root with Node.js 26. Replace the example paths and use the actual PNG filename from `list`. The parent directory for each output must already exist.

```powershell
node tavern.mjs list './SillyTavern/data/default-user'
node tavern.mjs backup './SillyTavern/data/default-user' './Backups/library.qst' --all
node tavern.mjs backup './SillyTavern/data/default-user' './Backups/characters.qst' --characters 'Lyra Vale.png'
node tavern.mjs verify './Backups/library.qst'
node tavern.mjs restore './Backups/library.qst' './Recovery/default-user'
```

Enter the passphrase at the hidden prompt. For an automated local process, send one UTF-8 line over standard input and close it. Never put credentials in arguments, scripts or shell history. The CLI accepts a new or empty restore folder and creates backup files exclusively. Use an exact, unlinked path. A failed backup may leave an incomplete file that should not be used. No profile filesystem authority is exposed to HTTP or MCP.

## QST1 format and limits

The [shared implementation](../js/tavern-vault.js) uses Web Crypto for offline, streamed operation. The [independent Node decoder test](../tests/tavern-vault.test.mjs) checks the layout. This is a Quill-specific format without an independent cryptographic audit.

| Component | Encoding |
| --- | --- |
| Header | 36 bytes. ASCII `QUILLST1`, 16 random salt bytes, 8 random nonce-prefix bytes, then the unsigned big-endian 32-bit plaintext inventory length. |
| Key | UTF-8 passphrase without trimming or normalization. PBKDF2-HMAC-SHA-256 with 600,000 iterations produces a 256-bit AES key. |
| Frames | AES-256-GCM with the full header as additional authenticated data. The IV is the 8-byte prefix followed by the unsigned 32-bit big-endian frame number. Every ciphertext ends in a 16-byte tag. |
| Inventory | Frame zero. UTF-8 JSON with `mode`, `created`, `characters`, `dirs`, `files`, `missing` and `warnings`. File entries are ordered pairs of relative path and byte count. Directory entries precede descendants. |
| Data | Starting at frame one, concatenate the files in inventory order. Start a new frame per 4 MiB chunk within a file, shortening the last chunk as needed. Empty files consume zero frames. No compression or trailing bytes. |

The header, total size and outside filename are visible. Filenames inside, file bodies and the reference report are encrypted. Limits are 100,000 entries, 256 GiB plaintext, 32 MiB inventory, 64 path components, 4,096 characters per path and 255 per component. The memory download fallback has a 384 MiB limit. Quill rejects unsafe paths, normalized case collisions and reserved names. Native files are copied as bytes. Filesystem times, access permissions, links and NTFS alternate streams are outside the format. The CLI rejects symbolic links and hard-linked files. Browser checks use the handles, sizes and timestamps exposed by the picker.

Checked December 16, 2026 against [SillyTavern 1.19.1](https://github.com/SillyTavern/SillyTavern/releases/tag/1.19.1), its [profile directories](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/constants.js), [background handling](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/backgrounds.js), [MDN's AES-GCM parameters](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams) and [writable file handles](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable). See [the compatibility test guide](testing.md).
