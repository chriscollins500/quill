import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
assert(process.env.SILLYTAVERN_ROOT, 'Set SILLYTAVERN_ROOT to your installed SillyTavern source directory.');
export const st = fs.realpathSync(
  process.env.SILLYTAVERN_ROOT
);
export const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_PATH || 'playwright'
);
const tests = fs.realpathSync(import.meta.dirname);

export async function withSession(probe, options = {}) {
  const root = fs.mkdtempSync(path.join(tests, '.capture-'));
  const identity = fs.lstatSync(root);
  function clean() {
    assert.equal(path.dirname(root), tests);
    assert.match(path.basename(root), /^\.capture-[\w-]+$/);
    const current = fs.lstatSync(root);
    assert(current.dev === identity.dev && current.ino === identity.ino);
    const directories = [root],
      files = [];
    const expected = ['default-user', 'uploads', '_webpack'];
    if (options.diskCache) expected.push('_cache');
    for (const dir of directories) {
      assert.equal(fs.realpathSync(dir), dir);
      assert(!fs.lstatSync(dir).isSymbolicLink());
      for (const name of fs.readdirSync(dir)) {
        if (dir === root) assert(expected.includes(name), 'Unexpected scratch object ' + name);
        const file = path.join(dir, name),
          stat = fs.lstatSync(file);
        assert(!stat.isSymbolicLink() && fs.realpathSync(file) === file && file.startsWith(root + path.sep));
        if (stat.isDirectory()) directories.push(file);
        else {
          assert(stat.isFile() && stat.nlink === 1);
          files.push(file);
        }
      }
    }
    for (const file of files) fs.unlinkSync(file);
    for (const dir of directories.reverse()) fs.rmdirSync(dir);
    assert(!fs.existsSync(root));
  }
  const childPath = path.join(tests, 'capture-host.mjs');
  const reads = ['default', 'public', 'src', 'package.json', 'webpack.config.js', 'node_modules'].map(
    (file) => path.join(st, file)
  );
  if (options.prepare) {
    try {
      await options.prepare(root);
    } catch (e) {
      clean();
      throw e;
    }
  }
  const child = fork(
    childPath,
    [
      root,
      ...(options.presets ? ['--presets'] : []),
      ...(options.prepare ? ['--restored'] : []),
      ...(options.gallery ? ['--gallery'] : []),
      ...(options.quillLive ? ['--quill-live'] : []),
      ...(options.nativeMessages ? ['--native-messages'] : []),
    ],
    {
      cwd: st,
      windowsHide: true,
      execArgv: [
        '--permission',
        '--allow-net',
        ...[root, childPath, ...reads].map((f) => '--allow-fs-read=' + f),
        '--allow-fs-write=' + root,
      ],
      env: {
        SystemRoot: process.env.SystemRoot,
        SILLYTAVERN_PERFORMANCE_USEDISKCACHE: options.diskCache ? 'true' : 'false',
        SILLYTAVERN_PERFORMANCE_REQUESTCOMPRESSION_ENABLED: 'false',
        SILLYTAVERN_EXTENSIONS_ENABLED: options.quillLive ? 'true' : 'false',
        SILLYTAVERN_EXTENSIONS_AUTOUPDATE: 'false',
        SILLYTAVERN_EXTENSIONS_MODELS_AUTODOWNLOAD: 'false',
        SILLYTAVERN_ENABLEDOWNLOADABLETOKENIZERS: 'false',
      },
    }
  );
  const exited = once(child, 'exit');
  let browser;
  async function run() {
    const [{ port, token, version }] = await Promise.race([
      once(child, 'message'),
      exited.then(([n]) => {
        throw Error('Isolated fixture exited ' + n);
      }),
    ]);
    const origin = 'http://127.0.0.1:' + port;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.BROWSER_PATH,
    });
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.on('pageerror', (e) => console.error(e));
    page.on('console', (m) => {
      if (m.type() === 'error' || process.env.CAPTURE_DEBUG)
        console.warn(
          m
            .text()
            .slice(0, 300)
            .replace(/[\r\n]+/g, ' ')
        );
    });
    page.on('response', (r) => {
      if (r.status() >= 400) console.warn('Capture HTTP', r.status(), new URL(r.url()).pathname);
    });
    const blocked = [];
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) {
        blocked.push(url.origin);
        return route.abort();
      }
      return route.continue({ headers: { ...req.headers(), 'X-Quill-Capture': token } });
    });
    await page.goto(origin);
    await page.evaluate(async () => {
      const a = await import('/script.js');
      await Promise.race([
        new Promise((ok) => a.eventSource.on(a.event_types.APP_READY, ok)),
        new Promise((_, bad) => setTimeout(() => bad(Error('ST initialization timed out')), 20000)),
      ]);
    });
    console.log('Ready', version, browser.version());

    const result = await probe(page, version, browser.version(), root);
    assert.equal(blocked.length, 0, 'Attempted external fetch blocked: ' + blocked.join(', '));
    return result;
  }
  let timer;
  try {
    return await Promise.race([
      run(),
      new Promise((_, bad) => {
        timer = setTimeout(() => bad(Error('Capture timed out')), 90000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    try {
      await browser?.close();
    } finally {
      if (child.connected) child.disconnect();
      const kill = setTimeout(() => child.kill(), 3000);
      await exited;
      clearTimeout(kill);
      clean();
    }
  }
}
