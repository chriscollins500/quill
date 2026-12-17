# Third-party notices

The website uses [Space Grotesk](https://github.com/floriankarsten/space-grotesk), distributed under the [SIL Open Font License](site/assets/space-grotesk-OFL.txt).

Quill's original code is distributed under the [MIT License](LICENSE). The following components retain their own terms in both the source checkout and the portable editor.

| Component | Terms and provenance | Use in Quill |
| --- | --- | --- |
| [Harper.js 3.2.0](https://github.com/Automattic/harper) by Automattic and contributors | [Apache License 2.0](licenses/Harper-Apache-2.0.txt) | [Offline proofreading](docs/proofreading.md) in [js/harper.js](js/harper.js). Quill bundles LocalLinter and replaces URL loading with embedded gzip data. The decompressed WebAssembly is unchanged. |
| [yaml 2.8.3](https://github.com/eemeli/yaml) by Eemeli Aro | [ISC](licenses/yaml-ISC.txt) | [Browser parser](js/yaml.js) bundled for [legacy card import](docs/yaml.md). |

Both files include upstream license text. The ordinary build uses the checked-in bundles. Regenerating them requires the separately supplied tools and inputs listed in the linked guides.

The [sample portrait](docs/art.md) was generated for Quill from an original prompt. The included Lyra Vale cards are fictional examples. SillyTavern, Backyard AI and their names belong to their respective owners. Optional compatibility tests use separately supplied software and fixtures as described in the [testing guide](docs/testing.md).
