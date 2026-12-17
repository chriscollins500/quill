# Binary card interchange

This part of the editor only works on bytes in memory. The caller owns user consent to open or save files, file size checks before reading, image decoding, card schema validation and any decision to replace an existing draft. A parse or write error returns no partial result. Archive paths are keys in a Map, never filesystem operations. Imported text, scripts and URIs are inert data. No code in the codec executes them, follows links or contacts a server.

## Acceptance criteria

For [direct creation](tavern.md#add-a-new-imported-or-upgraded-character), the caller can supply an `attachments` map to `CardCodec.writePng`. Quill checks attachment paths, duplicate keys, the PNG keyword limit, the file count and the encoded size. It writes `chara-ext-asset_:` text chunks and verifies the recovered bytes. Names that cannot fit a PNG keyword receive short aliases and a reverse mapping under `data.extensions.quill_asset_names` or a numbered variant when the key already exists. Keep the original CHARX for tools that require its exact archive paths. Direct creation also materializes supported gallery images and expressions as native files. See the [browser and host checks](testing.md).

The target is SillyTavern 1.19.1 at `82b64a45c34facbc98ff4b9f33c067d3ccab6a17`. Its own readers are the compatibility baseline. The browser codec should deliver the same UTF-8 V3 object to its PNG and CHARX readers, deliver the V2 fallback in isolation, and retain portrait bytes, embedded files and arbitrary JSON fields through edits. A single mismatch or accepted corrupt test fixture fails the check. The tests use a generated pixel, the distribution's default Seraphina card when available, synthetic multilingual cards, legacy PNG attachments, STORE and raw DEFLATE entries, sprite and background fixtures, and malformed variants. Run `node --test tests/codec.test.cjs` locally. Set `SILLYTAVERN_ROOT` to include the optional parser checks. No server or user profile is needed.

PNG writes splice chunks around the original image stream. Re-encoding the image for a metadata edit could discard animation, color profiles or pixel precision. The first `ccv3` text chunk wins over `chara`, including when the V3 payload is malformed. Rewriting removes old copies. Setting `stripMetadata` removes ordinary text chunks, eXIf and tIME, and retains legacy embedded asset chunks. It does not anonymize arbitrary private binary chunks. The codec checks PNG framing, dimensions and CRCs. Decoding pixel data is the browser's responsibility.

CHARX exports put root `card.json` first, then preserve each supplied file's path and contents. Callers use an explicit `embeded://assets/icon/images/main.png` asset for the avatar. ZIP STORE makes output deterministic with no recompression of previously compressed artwork. Directory records, archive comments, timestamps, prefixes and ZIP metadata do not survive repacking. ZIP64, split archives, encryption, unsupported compression, links, unsafe or duplicate paths and overlapping entries fail closed. Input supports conventional UTF-8 or ASCII names and optional leading bytes before the ZIP archive.

[BYAF v1](byaf.md) uses the same bounded ZIP reader. Every native JSON file has an 8 MiB ceiling. A Quill CHARX reserves `quill-byaf/` for native records and a BYAF may carry a separate `quill-v1/` companion. Entry counts, path limits and size budgets include these additional files. A BYAF export verifies every file and reopens the V3 view. A CHARX carrying BYAF also verifies all attachment bytes.

## Resource bounds

| Resource | Limit |
| --- | --- |
| PNG input or output | 64 MiB, 16,384 pixels per side, 33,554,432 pixels, 65,536 chunks |
| Each decoded JSON payload | 8 MiB |
| CHARX or BYAF input or output | 128 MiB |
| Archive path | 1,024 UTF-8 bytes |
| Archive entries including card.json | 1,024 |
| Uncompressed entry | 64 MiB |
| Total uncompressed data | 128 MiB |

The ZIP reader verifies the directory before expanding content. It bounds decompression to the declared length and verifies the exact length and CRC before exposing bytes. Repacking a highly compressed input as STORE can exceed the output limit. In that case export fails without truncating assets.

## Primary references checked 2026-12-15

- [Character Card V3 embedding and assets](https://github.com/kwaroran/character-card-spec-v3/blob/main/SPEC_V3.md)
- [SillyTavern PNG parser](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/character-card-parser.js) and [CHARX parser](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/src/charx.js)
- [W3C PNG Third Edition](https://www.w3.org/TR/png-3/) and [PKWARE ZIP format](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)
