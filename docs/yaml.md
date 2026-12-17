# Bringing in a SillyTavern YAML card

Choose a UTF-8 `.yaml` or `.yml` file. Quill maps `context` to **Description** and `greeting` to **First message**. Use a block scalar for long passages and lines that start with a macro. In this example, `|-` keeps line breaks, while `>-` joins the two lines of dialogue into one.

```yaml
name: Elodie
context: |-
  A cartographer of shifting islands.
  Carries a blue compass.
greeting: >-
  Welcome, {{user}}.
  What did you see?
```

Include a text name and at least one of context or greeting. Quote names that resemble numbers or booleans. A null context or greeting becomes empty text. Conflicting legacy and current fields stop the import so neither is silently overwritten. The reader preserves additional JSON-compatible fields through the regular [upgrade path](upgrade.md). Comments and YAML layout stay with your original file. YAML is an input format only.

## Reader boundaries

The [local reader](../js/legacy.js) accepts one YAML 1.2 core mapping. It rejects directives, explicit tags, anchors, aliases, merge keys, duplicate or unsafe keys, non-string keys, ill-formed text, non-finite numbers and unsafe integers. A versioned JSON-style card envelope belongs in a JSON file.

The input limit is 512 KiB, with at most 65,536 lexer tokens, 40 parser stack entries and 16,384 decoded values including keys, down to depth 32. These are Quill limits. A bounded token stream checks the pinned parser's stack before recursive composition. The reader visits scalar, sequence and mapping nodes directly. It never resolves aliases or calls the library's general object conversion. It checks each mapping key once while constructing the result. This replaces the parser's potentially quadratic pairwise duplicate scan.

## Provenance and reproduction

[The build script](../scripts/bundle-yaml.mjs) reuses two installed packages. It checks versions or exact file digests before invoking the local tool. No packages are installed or downloaded. The [generated browser code](../js/yaml.js) includes the complete ISC license. The browser and Node use those same bytes offline.

| Input | Environment variable and SHA-256 |
| --- | --- |
| [yaml 2.8.3](https://github.com/eemeli/yaml/releases/tag/v2.8.3), ISC | `QUILL_YAML_PATH` with source digest `a0ed313de39189740717716742c199c24c34db0ae3c37b6dc34fc58b8718c377` |
| esbuild 0.28.2, win32-x64 | `QUILL_ESBUILD_PATH` with digest `c7bee37877d0aa6a046e52783fa0a2cf1a9ce5579d68bb3083bda99d4bff18ef` |
| Generated `js/yaml.js` | 97,199 bytes, `a1dac98c5adaa5b4f20718c71e81e8211e37034bb41845c2e185a7357549daae` |
| Adapter `js/legacy.js` | `8eeba392b5e5ede433404d725a32b164f8e95f3d132515d0b4f63ddd1f48c6a8` |

Run `node scripts/bundle-yaml.mjs` only when regenerating the checked-in parser. The source digest covers LICENSE, package.json and all files in browser/ sorted by forward-slash path. Each contributes its relative path, a null byte, its raw bytes and a null byte. Set `QUILL_YAML_PATH` and `QUILL_ESBUILD_PATH` to the local yaml package directory and pinned Windows executable respectively. Rebuild the editor with `node scripts/build.mjs` after changes. Two parser builds produced identical bytes.
