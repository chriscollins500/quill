# Quill security

**[Report a vulnerability privately](https://github.com/chriscollins500/quill/security/advisories/new)** if a card can execute code, disclose private content, bypass a file boundary, or change data without authorization. Keep the details out of public issues, discussions, pull requests and the wiki.

If the private form is unavailable, [request a private contact method](https://github.com/chriscollins500/quill/discussions) without describing the vulnerability. GitHub explains the [private reporting process](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

## What to send

- The Quill version or commit and how you ran it. Include the browser, operating system, SillyTavern and Quill Live versions when relevant.
- The smallest safe reproduction using invented data and a disposable workspace.
- What access was granted, what actually happened and which content could be affected.
- Whether you reproduced it on the [latest release](https://github.com/chriscollins500/quill/releases/latest), if safe to do so.

Never send a real profile, backup, passphrase, API token, chat history or session cookie. Keep any affected files private. A description of the relevant card fields or filenames is usually enough to start.

## What to protect

| Surface | Boundary |
| --- | --- |
| Online studio | A temporary editing session. Export before leaving. Use the standalone file for profile access. |
| Standalone editor | Drafts and checkpoints can include unencrypted conversation text and media in browser storage. Use a browser profile you control. |
| SillyTavern integration | A chosen folder can contain sensitive data. A full profile backup can include credentials and extension code. Keep the encrypted `.qst` and its passphrase separate. Restore only trusted files into an empty location. |
| Quill Live | The optional extension runs in SillyTavern. Its change journal includes filenames, timing information and hashes. Keep the journal private. |
| HTTP and MCP | A loopback bearer token or a connected MCP client can access supported items by name in `exchange/`. Keep the directory private, grant only trusted clients access and avoid exposing the local service to the network. |

A visible portrait can carry prompts, lore and scripts. Imported material may contain instructions intended for a model or another application. Review it before sharing, enabling scripts or passing it to an agent. The [backup guide](docs/tavern.md) and [automation guide](docs/automation.md) describe the data these features can access.

For accidental loss with no security impact, [start with recovery](https://github.com/chriscollins500/quill/wiki/Backups-and-recovery). Preserve the originals and avoid repeating a failed write against the same files.
