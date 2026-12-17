# Keyboard walkthrough

Use **Ctrl+K**, type **First message**, then press **Enter** to get straight to the greeting. **F7** opens the local English checker. To see warnings or choose an export, use **Ctrl+K** again and enter **Check card** or **Export options**. **Escape** closes a dialog and returns to where you started.

## What we checked

The [keyboard test](../tests/keyboard-browser.mjs) starts with a fresh copy of Lyra Vale. It runs with the same Tab sequence at 320 × 640 and 768 × 900 CSS pixels. Use the [browser setup](testing.md#browser-checks) and run these commands from the repository root.

```sh
npm run build
node tests/keyboard-browser.mjs
node tests/keyboard-browser.mjs --http
```

The offline HTML and the locally served editor both passed in Chromium 159.0.8154.59 on Windows. The steps below record the observed order. The test also logs every stop.

| Step | Keyboard route and observed focus |
| --- | --- |
| Start | Tab through My cards → New card → Import card → Export card as PNG → Export options. |
| Portrait | Favorite in My cards → View full portrait → Change portrait → Crop portrait → Portrait options → Token estimate. |
| Introduction | Dismiss introduction → Create with guide → Upgrade cards → Profile → Dialogue. Press Enter. Focus stays on Dialogue. |
| Greeting | Lorebook → Prompts → Advanced → Card tools → Proofread → Preview → About First message → Expand First message → First message. A Ctrl+K search followed by Escape returns to the field. |
| Proofread | Replace the greeting with `I am a cartogapher. Hello, {{user`. Press F7. Tab from Close through Writing to review and English dialect to the correction. Enter applies **cartographer** and returns to Writing to review. Escape returns to the end of First message. |
| Warning | Search for Check card. Close receives focus. The dialog description includes the missing closing braces. Escape returns to First message. Type `}}!` to finish the greeting. |
| Validation | Search for Character name, clear it and press Ctrl+S. Focus returns to Character name and Quill requests a name. Restore Lyra Vale. |
| Export | Search for Export options. Tab from Close through Compare exports before downloading → Save to SillyTavern → PNG character card. Escape returns to Character name. Repeat, then press Enter to download. |
| Reopen | Change the draft greeting. Press Ctrl+O and select the saved PNG. Search for First message. Both embedded card versions and the reopened field contain `I am a cartographer. Hello, {{user}}!`. |

## Findings and limits

The original editor lost focus when switching sections, rebuilding the form after a correction and opening another dialog from search. In Chromium, typing after Escape could also fail even though the field appeared focused. The section and split-button containers clipped their outer focus outlines. At 320 pixels, hiding the save indicator also hid its live status from assistive technology.

After the fixes, the test detected no covered focus targets at either size. It checks the center and four edge midpoints of each stop, focus visibility, dialog containment, horizontal overflow and the affected focus outlines. It observes live-region changes for saving, proofreading progress and results, the missing-name error, export and import. It checks the warning through the dialog's accessible description.

The test supplies the downloaded bytes to the native file chooser. It does not exercise operating-system dialogs, verify spoken output with a screen reader or cover every possible browser and zoom level.
