import assert from 'node:assert/strict';
import test from 'node:test';
import { entrypoints } from '../scripts/entrypoints.mjs';
import { readFile } from 'node:fs/promises';

test('portable and hosted builders handle script end-tag whitespace and retain source order', async () => {
  const text = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const expected = entrypoints(text);
  assert.equal(expected.paths[0], 'js/codec.js');
  assert.equal(expected.paths.at(-1), 'js/app.js');
  for (const end of ['</script >', '</SCRIPT>', '</script\n>', '</script\t>']) {
    assert.deepEqual(entrypoints(text.replaceAll('</script>', end)), expected);
  }
});

test('reject unknown script forms and duplicate entries before reading sources', () => {
  const tag = '<script src="js/app.js"></script>';
  for (const extra of [
    '<script>inline</script>',
    '<script async src="js/app.js"></script>',
    '<script src="js/../other.js"></script>',
    '<script src="https://example.invalid/tool.js"></script>',
    '<script src="js/tool.js">',
    tag,
  ]) {
    assert.throws(() => entrypoints(tag + extra), /Duplicate|only local/);
  }
});

