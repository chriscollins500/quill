# Prompt inspector

**Tools → Prompt inspector** shows where your writing can enter a new one-to-one conversation. Start with the built-in Chat Completion default or switch to ChatML for Text Completion. Set the switches to match the character preferences, examples and System Prompt settings in SillyTavern. These are local simulations.

To try your actual configuration, click **Load preset** or drop an exported JSON into the inspector. It accepts a Context Template, the context section of an Advanced Formatting export, or a Chat Completion preset with a global Prompt Manager order. Choose a context file when you want to inspect the Story String. Sampler and Instruct files configure other parts of generation.

| Result | Next step |
| --- | --- |
| Blocked | Follow the suggestion under the field. In Text Completion, try adding a missing slot to the temporary Story String and watch the report change. |
| Check | Look at the prompt in SillyTavern. The template depends on another condition, uses unsupported helpers, changes formatting or relies on custom placement. |
| Eligible | A normal route exists for this field. History limits, examples, linked lore, activation rules, extensions or local overrides can still change what reaches the model. |
| Empty | The card leaves the field blank. Add it only when useful. |

Close the inspector to discard all changes. **Restore template** resets the Story String trial. Neither action changes a character card or preset file. The editor reads files locally and does not run templates, send a model request, connect to a server specified by a preset or save the loaded preset in the draft. File size is capped at 2 MiB, a Story String at 65,536 UTF-16 units and each prompt list at 4,096 entries. Unsafe JSON keys and ambiguous or duplicate prompt identifiers are rejected. A failed file selection leaves the previous analysis in place.

## How it works

[Advanced Formatting](https://docs.sillytavern.app/usage/core-concepts/advancedformatting/) controls the Text Completion Story String. The scanner distinguishes a rendered field from its conditional guard or a comment. It accepts the current and legacy World Info slot names. The System Prompt switch gates both character instructions. Post-history instructions can work without a system placeholder. Regular examples are added separately. A custom template containing example slots can also introduce examples before the regular example filter runs. See the [native generation sequence](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/script.js#L4686-L4762) and [template renderer](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/power-user.js#L2234-L2267).

For Chat Completion, [Prompt Manager](https://docs.sillytavern.app/usage/prompts/prompt-manager/) uses global order 100001 in this release. The inspector checks enabled markers, normal generation triggers, character override locks, example and history switches, and selected formatting risks. A generated marker absent from the order can still be appended by SillyTavern. This gets a manual check because order and depth can change the result. See [settings and order](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/openai.js#L680-L702), [collection logic](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/PromptManager.js#L1516-L1551) and [native prompts and overrides](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/public/scripts/openai.js#L1367-L1516).

This tool estimates standard routes. Custom macro programs, arbitrary Handlebars expressions, token budgeting, example parsing, third-party injections, multi-character groups, other generation types and actual model replies remain outside the estimate. For real prompt assembly, run the [native preset and group checks](testing.md).
