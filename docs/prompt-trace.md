# Where did my scenario go?

Mira’s card says she lights a beacon. Her opening still appears when Oren speaks in a group, but the beacon is missing from his prompt. Before you rewrite the card, check who is speaking and which prompt slots are enabled.

## Check your own card

1. Reopen the exported file in Quill. Open **Tools → Prompt inspector → Trace the opening, scenario and note**. The panel shows the wording stored in your draft, including any macros.
2. Choose **Load preset** and select a Chat Completion preset JSON exported from SillyTavern. The inspector checks a fresh solo reply. **Eligible** means the preset has a place for the field. **Blocked** means a setting prevents its normal use. **Check** means Quill needs more information to tell. Switching presets leaves the words on the card alone.
3. In SillyTavern, open **Prompt Itemization** for the specific reply. Look for a distinctive phrase after substituting the character and user names. Check separate replies for each speaker. If you started from an alternate greeting or set a scenario override in that chat, look for that text instead.

**Unobserved** means we have no prompt to inspect or cannot explain why something is missing. **Skipped** requires a captured prompt and a known reason, such as a disabled slot or a different turn in Swap mode. The inspector estimates eligibility locally. It does not read your live conversations.

## What the two cards contain

Ari asks “Which way do we go?” Both cards have just one greeting.

| Card field | Mira | Oren | What places it in the prompt |
| --- | --- | --- | --- |
| First message (`first_mes`) | `Mind the steps, {{user}}.` | `All aboard, {{user}}.` | Chat History includes the greeting as an assistant message. The host replaces `{{user}}` with Ari. In the group it prefixes each greeting with the speaker’s name. |
| Scenario (`scenario`) | `{{char}} lights the beacon.` | `{{char}} waits at the pier.` | The Scenario slot uses `{{scenario}}` and the character name replaces `{{char}}`. The resulting system message precedes history. |
| Character’s note (`extensions.depth_prompt`) | “Check the lamp.” · system · depth 1 | “Watch the tide.” · user · depth 2 | Count back from the end of chat history. Mira’s note comes just before Ari’s question. Oren’s comes before his own greeting. |

## What SillyTavern actually assembled

We compared **Default**, the stock Chat Completion preset, to **No scenario**, a copy created only in the test profile. The copy disables the Scenario marker in Prompt Manager’s global order (`100001`). Chat History stays enabled. Both group members are active, with List order and Swap mode. Each speaker sees the same history because the test stops before generating a reply.

Numbers are message positions starting at 1 in the assembled prompt. A dash means that character was outside the solo chat. “Preset” marks the active speaker’s disabled scenario. “Swap” means the other speaker’s card was excluded on that turn.

| Preset | Chat | Speaker | Mira opening | Oren opening | Mira scenario | Oren scenario | Mira note | Oren note | Ari’s question |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Default | Solo | Mira | 5 | — | 3 | — | 6 | — | 7 |
| Default | Solo | Oren | — | 6 | — | 3 | — | 5 | 7 |
| No scenario | Solo | Mira | 4 | — | Preset | — | 5 | — | 6 |
| No scenario | Solo | Oren | — | 5 | — | Preset | — | 4 | 6 |
| Default | Swap | Mira | 5 | 6 | 3 | Swap | 7 | Swap | 8 |
| Default | Swap | Oren | 5 | 7 | Swap | 3 | Swap | 6 | 8 |
| No scenario | Swap | Mira | 4 | 5 | Preset | Swap | 6 | Swap | 7 |
| No scenario | Swap | Oren | 4 | 6 | Swap | Preset | Swap | 5 | 7 |

For example, in Oren’s Default group turn, system message 3 reads “Oren waits at the pier.” Assistant message 5 still reads “Mira: Mind the steps, Ari.” The next message is Oren’s note, followed by his greeting and Ari’s question. A final system message requests a reply from Oren. The note’s depth counts history, so that final instruction doesn’t move it.

Switching off Scenario removed exactly one message in every comparison. The two openings remained in shared group history. Each speaker kept only their own note. Other group modes, longer chats, token limits and extensions may give different results.

## Reproduce the check

Set the [browser and native test paths](testing.md), then run these commands from the repository root.

```sh
npm run build
node tests/prompt-trace.mjs --show
```

The [test](../tests/prompt-trace.mjs) imports the original cards into a disposable profile and compares them to copies reopened and exported through the standalone Quill editor. It checks both preset settings, stored fields and every assembled message in the eight pairs. Omit `--show` for the compact position table. The test rejects a missing capture, an unexplained missing note, a wrong role, a note from the wrong speaker and a scenario that slipped past the disabled marker.

The recorded run used SillyTavern 1.19.1, Chrome 159.0.8154.59 and Node.js 26.13.0. All eight pairs matched. No model was contacted, so this measures prompt assembly only.
