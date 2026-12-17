# Spelling and grammar

Open [Quill](https://github.com/chriscollins500/quill/releases/latest/download/Quill.html) and press **F7** or choose **Proofread** beside Preview. The built-in English checker runs on this device, including when the computer is offline. Quill sends no text to a proofreading service or chat model.

1. Choose **All writing** or a single field. Choose American, British, Canadian, Australian or Indian English.
2. Read the highlighted passage. Choose a replacement to apply that one change and check again. **Remove** deletes the highlighted text. Choose **Ignore** to leave an intentional voice or dialect choice alone for this review.
3. Use **Add word** or **My dictionary** for invented names. The dictionary and dialect are saved in this browser across cards and stay out of exports. Remove a word under **My dictionary** to check it again.
4. Choose **Done** to return to the draft. **Undo** and **Redo** work on accepted corrections. Closing the dialog cancels a running check.

## What gets reviewed

Quill checks the description, personality, scenario, greetings, example dialogue, system prompt, post-history instructions, character’s note, creator notes, English translation, lorebook description and lore entry content. It skips metadata, other translations, activation keys, image prompts, assets and regex scripts. Character, nickname and creator names and capitalized single-word lore keys help the checker recognize fictional terms.

The [field and range checks](../js/proof.js) protect nested double-brace macros, tags such as `<START>`, backtick-delimited code and links starting with `https://`, `http://` or `www.`. A suggestion can only replace the matching passage in the text that was reviewed. Check again if it has changed. Suggestions can miss errors or misread creative prose.

**Partial review** means some writing or findings may be missing. Each scan covers up to 512 nonempty fields, 131,072 UTF-16 code units in total and 100 issues. Fields over 16,384 units are skipped. Select a single field to narrow the scan. Split oversized passages in a duplicate draft. A scan has 20 seconds to finish. The dictionary accepts 500 words up to 64 units each. Some emoji count as two units.

The [HTTP and MCP interfaces](automation.md) return suggestions without changing files. Custom words supplied through those interfaces apply to one request.

## Engine and rebuild

[Harper.js 3.2.0](https://github.com/Automattic/harper), by Automattic and contributors, ships under Apache-2.0. The [bundled file](../js/harper.js) includes its license and a modification notice. Quill bundles LocalLinter and replaces URL loading with embedded gzip bytes. On December 15, 2026, the decompressed WebAssembly in Quill matched all 20,624,501 bytes of the original module in the npm archive.

| Artifact | SHA-256 |
| --- | --- |
| `harper.js-3.2.0.tgz` | `99bbcbb4cbd630d2e802fd693a826926b1726ca1ac40ef109127a215d9fa2da6` |
| `package/dist/harper_wasm_bg.wasm` | `59594a825a04c152a5e0a47ccbd3d2c89efc98469658de0f0d2a1df27093ba00` |
| `js/harper.js` | `f4a456f658cd400f052418b0a909fa7881a4d9b9e2187cc026f46c00fb1166f4` |

For ordinary editor changes, `node scripts/build.mjs` uses the bundled engine. To regenerate the engine itself, use the reviewed local archive, Node.js 26.13.0, tar and esbuild 0.28.2. The [bundler](../scripts/bundle-harper.mjs) checks the archive’s pinned SHA-512 and the esbuild version before generating the file. Supply the path to the local esbuild module via `ESBUILD_PATH` if it cannot be resolved by name. Run `node scripts/bundle-harper.mjs /path/to/harper.js-3.2.0.tgz`.
