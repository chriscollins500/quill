# Automate Quill

Both interfaces run locally on Node.js 26. They use the editor's parser, normalization, validation and exporter. They do not need a model, an npm install or a running SillyTavern. Browser drafts live in IndexedDB. Pass a card or use the project’s `exchange/` directory to share a file between tools.

## Preview and apply an upgrade

Call `card_inspect` or authenticated `POST /api/v1/inspect` with `{"input":"Legacy.png"}`. The `upgrade` object contains `label`, `legacy`, `changes` and `warnings`. A false top-level `valid` describes the original, which can still produce a usable V3 draft. Review the changes. For legacy YAML the diagnostics refer to the mapped fields.

Use `card_export` or `POST /api/v1/export` with `{"input":"Legacy.png","output":"Updated.png","format":"png"}`. Reuse the source filename to keep the portrait and files. For attached media use CHARX. Each operation handles one card. A file must be unchanged between inspection and export for the preview to apply.

The same file rules apply to [legacy YAML](yaml.md) with the additional 512 KiB limit. `.yaml` and `.yml` are input formats only. Quill 1.3 adds read access for these two extensions in the existing exchange directory. The authentication and write boundaries remain the same.

## MCP over stdio

Set the command to `node` and pass the absolute path to `mcp.mjs` as a single argument. Use a trusted MCP host. No server port or API token is needed. Replace the example path with the absolute path to your checkout in either configuration.

```json
{
  "mcpServers": {
    "quill": {
      "command": "node",
      "args": ["/absolute/path/to/quill/mcp.mjs"]
    }
  }
}
```

For Codex TOML the equivalent entry is

```toml
[mcp_servers.quill]
command = "node"
args = ["/absolute/path/to/quill/mcp.mjs"]
```

Call `card_export` with the following arguments for a ready-to-import PNG. Save artwork as `Nia portrait.png` in `exchange/` first, or omit `portrait` to use Quill’s default image.

```json
{
  "data": {
    "name": "Nia",
    "description": "A railway cartographer who remembers every station by its bell.",
    "first_mes": "Wait, {{user}}. That bell belongs to a line they closed in 1890.",
    "tags": ["Mystery"],
    "extensions": {"talkativeness": 0.4}
  },
  "format": "png",
  "portrait": "Nia portrait.png",
  "output": "Nia.png"
}
```

For a second version using the same artwork, send these arguments to `card_export`.

```json
{
  "input": "Nia.png",
  "patch": {"scenario": "A disused station, ten minutes before midnight."},
  "format": "png",
  "output": "Nia v2.png"
}
```

## HTTP API

From the project directory run `node server.mjs`. Open [127.0.0.1:4198](http://127.0.0.1:4198/) for the editor. The server prints a private, random session token in your terminal. Keep it local. Alternatively provide `ST_CARD_TOKEN` in the process environment using 32–128 random URL-safe characters. The server uses this value without printing it. Set `PORT` to choose another local port.

Requests under `/api/v1/` require `Authorization: Bearer <token>`. Use `application/json` for POST bodies. Send `GET /api/v1/tools` for a compact catalog or `GET /api/v1/openapi.json` for the full OpenAPI description. This PowerShell 7 example connects to the running server. Enter the session token locally when prompted.

```powershell
$token = Read-Host 'Local session token' -MaskInput
$headers = @{ Authorization = "Bearer $token" }
$url = 'http://127.0.0.1:4198/api/v1'
$opts = @{ Headers=$headers; Method='Post'; ContentType='application/json' }
$inputJson = @{data=@{name='Nia'; first_mes='Welcome, {{user}}.'}} | ConvertTo-Json -Depth 20
$created = Invoke-RestMethod "$url/create" @opts -Body $inputJson
$check = @{card=$created.card} | ConvertTo-Json -Depth 20
Invoke-RestMethod "$url/validate" @opts -Body $check
```

## Operations

| MCP tool | HTTP under `/api/v1/` | Arguments and result |
|---|---|---|
| `card_schema` | GET `schema` | V3 JSON schema, blank template and supported format names |
| `card_create` | POST `create` | `data` with at least a name. Returns an editable V3 `card` plus diagnostics. |
| `card_inspect` | POST `inspect` | A source. Returns a normalized V3 `card`, diagnostics on the original, an `upgrade` report, `hasPortrait` and `fileCount`. |
| `card_validate` | POST `validate` | A source. Returns `valid`, `errors` and `warnings` before repairs or defaults. |
| `card_proofread` | POST `proofread` | A source, optional English `dialect` and optional `words`. Returns suggested spelling and grammar fixes without changing files. |
| `card_edit` | POST `edit` | A source and `patch`. Returns the edited V3 `card` in memory. |
| `card_export` | POST `export` | A source or `data`, plus `format`, optional `patch`, optional PNG `portrait`, and `output` (optional for HTTP). |

Choose exactly one source. Use `card` for a complete JSON object or `input` for a filename in `exchange/`. For a new card, `data` supplies fields inside the card’s data object. Use the original `input` and a `patch` on export to retain artwork and attachments. An in-memory JSON object alone cannot carry separate archive files. A patch applies [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7396) to `card.data`. Objects merge recursively, arrays replace and null deletes. Removing a required field fails validation.

| Format | Extension | Contents |
|---|---|---|
| `png` | .png | Artwork with V2 and V3 text chunks. Supply PNG artwork when converting a non-PNG portrait. |
| `json` | .json | V3 card fields |
| `v2` | .json | V2 projection without V3-only fields |
| `charx` | .charx | V3 card and bundled files |
| `byaf` | .byaf | Backyard Archive Format v1 with Quill companion data as needed |
| `stbyaf` | .byaf | SillyTavern 1.19.1 import copy with native backup records |

Only `card_export` with an `output` creates a file. It returns `output`, `size` in bytes, `sha256`, `format` and `warnings`. Without `output`, HTTP returns the file body, content type, attachment filename and `X-Card-SHA256`. HTTP can inline small files as standard padded `sourceBase64` with `input` naming the file type, or `portraitBase64` in place of `portrait`. No data URL prefix is accepted. HTTP errors have an `error` string. Invalid arguments use 400, authentication failures 401, denied access 403, conflicts 409, oversized bodies 413, invalid cards 422 and overload 429. MCP tools return text and structured JSON or a tool error.

## Backyard archives

Use `{"input":"Story.byaf"}` with `card_inspect` or `POST /api/v1/inspect`. An archive also returns `backyard.portraits` (labels) and `backyard.scenarios` with titles, message counts, AI reply counts including the selected reply, background flags and a flag for possible reordering by the standard host importer. The history text stays in the archive. The inspect response's V3 card contains greetings, scenarios, examples and lore, which may also be private.

For a fresh SillyTavern import, pass these arguments to `card_export` or `POST /api/v1/export`.

```json
{
  "input": "Story.byaf",
  "format": "stbyaf",
  "output": "Story - SillyTavern.byaf",
  "history": "omit",
  "patch": { "scenario": "The clock strikes midnight." }
}
```

Use `"history": "include"` or omit the argument to keep all conversations. The option applies to both BYAF outputs and a CHARX carrying a Backyard archive. The patch changes the first scenario. For other scenarios use [Scenarios & images](byaf.md). Supply the original archive as input to preserve native records. PNG and JSON exports from a Backyard archive fail before writing. Both transports now authorize `.byaf` alongside `.charx` within the same 128 MiB exchange limit. The session token, loopback checks, path rules and exclusive writes still apply.

## English spelling and grammar

Pass the following arguments to `card_proofread` or the authenticated `POST /api/v1/proofread`. Use `input` instead of `card` to check a file in `exchange/`.

```json
{
  "card": {
    "name": "Dana",
    "description": "🌙 {{char}} is a cartogapher. She walk to Lurvareth."
  },
  "dialect": "American",
  "words": ["Lurvareth"]
}
```

The bundled Harper engine checks prose locally. The example should suggest “cartographer” and “walks” while preserving the speaker macro. The default dialect is American. British, Canadian, Australian and Indian are also available. The optional dictionary accepts up to 500 nonblank strings, each up to 64 UTF-16 code units, for one request only. Use it for invented names and terminology.

The result contains `checked` (number of fields), `truncated` and `issues`. Each issue includes a `path` in the normalized card, a field `label`, `kind`, `message`, `original`, `start`, `end` and possible `replacements`. For a legacy card, inspect the normalized copy with `card_inspect` before following the path. The example uses `["data", "description"]`. Offsets use **UTF-16 code units** and exclude the end position, matching JavaScript `field.slice(start, end)`. Verify the whole field is unchanged before applying a suggestion. Review edits manually, especially for dialogue written in a character's voice.

Each check uses a fresh Node worker with a 20-second deadline. Its permission grants cover reading the worker and two language modules, with no network, filesystem writes, subprocesses or nested workers. The V8 old and young generation limits are 256 and 32 MiB respectively. These limits exclude WebAssembly and other external allocations. HTTP returns 503 if the worker cannot run and 504 at the deadline. Cancelling terminates the worker. The operation never accepts an output filename or patch.

Treat `truncated: true` as an incomplete review. Each check covers up to 512 nonempty fields, 131,072 UTF-16 code units total and 100 issues. Fields longer than 16,384 units are skipped. Shorten or split text in a temporary card for review while keeping the source intact.

## Local access and recovery

The HTTP listener binds only to IPv4 loopback. It rejects mismatched Host, Origin and cross-site requests. Static editor files are public locally. The bearer token grants all seven API operations for the server's lifetime. MCP trusts the process connected to its stdio pipes. A configured host can read every supported file placed in `exchange/` by name and create new cards there. Grant access only to trusted clients. Review untrusted card text and scripts before using them as instructions. Quill does not execute imported scripts or fetch asset URLs.

Use simple filenames of at most 128 characters starting with a letter or number. Letters, numbers, spaces, dots, hyphens, underscores and parentheses are accepted. Subdirectories, Windows device names, links and existing output files are rejected. Keep the project directory under your control. These checks do not isolate the process from another program running with the same local account and permission to replace the project.

The first export creates `exchange/` when needed. A file named `<output>.pending` reserves the destination while Quill writes and syncs the bytes. On NTFS the server publishes a complete file using an exclusive hard link. A sandbox which denies hard links uses an exclusive copy and keeps the pending file until completion. Other applications should wait for the receipt before reading the destination. A crash or interrupted copy may leave a pending file. Stop writers, preserve both files and compare their hashes before choosing what to keep. Use a new name for a retry. Cancellation before publication aborts the export. A request cancelled during publication can leave a completed card.

The JSON body or stdio line limit is 8 MiB. Use files for larger packages. [Binary limits](codec.md) apply separately. Each process accepts two concurrent operations and 120 calls in a burst, replenishing two calls per second. A severely oversized upload may see the connection close. Use `node --test tests/automation.test.mjs` for local HTTP and subprocess checks.

### Export checks

Before returning bytes or writing an output file, Quill reads the encoded card fields and checks them against the normalized draft. PNG checks cover both V2 and V3. CHARX checks cover `card.json`. Output-file responses include warnings for any V3 fields omitted by V2 and string lore IDs that needed renumbering. Direct HTTP downloads return binary content.

A patch that removes or changes the main icon invalidates the old portrait. Formerly referenced files are dropped once their last asset reference disappears. Extra files that were never listed as assets stay in the archive. An explicit replacement portrait takes priority. A missing embedded portrait fails the export unless replaced.

### SillyTavern profile access

The browser and the [local backup CLI](tavern.md#local-command-line) have separate, explicit access to a profile folder. REST and MCP cannot enumerate profiles, post Quill Live notices, open `.qst` files or restore folders. The editor’s server can serve the bundled [Quill Live ZIP](../assets/quill-live.zip) from `/assets/quill-live.zip`. This is a static package containing an empty notification file. To automate edits, place a reviewed card or archive in `exchange/`. Its contents may include chats and personal information.

### Protocol references checked December 15, 2026

The local proofreading worker uses [Node worker resource limits](https://nodejs.org/api/worker_threads.html) and explicit [worker permission flags](https://nodejs.org/api/permissions.html).

The authenticated API description uses [OpenAPI 3.2.1](https://spec.openapis.org/oas/v3.2.1.html) with the card schema shared by the editor.

Quill supports [MCP 2026-07-28 per-request metadata](https://modelcontextprotocol.io/specification/2026-07-28/basic/index), [discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover), [stdio framing](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) and [tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). It also accepts [legacy initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) for revisions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. HTTP serves the separate REST API. The MCP entry point uses stdio exclusively.
