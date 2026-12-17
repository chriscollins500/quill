// Isolated child of capture.mjs. Mount the distribution's real frontend and
// local routes without invoking server-main's migrations or model backends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
assert.equal(path.dirname(root), import.meta.dirname);
assert.match(path.basename(root), /^\.capture-[\w-]+$/);
assert(process.permission?.has('fs.write', root));
assert(!process.permission.has('fs.write', process.cwd()));
assert(!process.permission.has('fs.write', import.meta.dirname));
assert(!process.permission.has('child'));
for (const privatePath of ['data', 'data/default-user/settings.json', 'config.yaml', 'plugins']) {
  assert(!process.permission.has('fs.read', path.resolve(privatePath)));
}
const restored = process.argv.includes('--restored');
assert.deepEqual(fs.readdirSync(root), restored ? ['default-user'] : []);
// Only a loopback listener is needed. The app cannot reach model providers.
net.Socket.prototype.connect = function () {
  throw Error('Outgoing connections disabled in the capture fixture.');
};
const load = (file) => import(pathToFileURL(path.resolve(file)).href);
const require = createRequire(path.resolve('package.json'));
const express = require('express');
const multer = require('multer');
const webpack = require('webpack');
const atomic = require('write-file-atomic');
const write = atomic.sync;
// As in interop.mjs, Node's permission model denies fsync. These are throwaway writes.
atomic.sync = (file, bytes, opts) => write(file, bytes, { ...opts, fsync: false });
const { setConfigFilePath, getVersion } = await load('src/util.js');
setConfigFilePath('default/config.yaml');
globalThis.DATA_ROOT = root;
globalThis.COMMAND_LINE_ARGS = { dataRoot: root, listen: false };
await load('src/fetch-patch.js');
const { getUserDirectories, router: userFiles } = await load('src/users.js');
const { DEFAULT_USER } = await load('src/constants.js');
const dirs = getUserDirectories(DEFAULT_USER.handle);
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
if (process.argv[3] === '--presets') {
  for (const [type, target] of Object.entries({
    context: 'context',
    instruct: 'instruct',
    openai: 'openAI_Settings',
    sysprompt: 'sysprompt',
    textgen: 'textGen_Settings',
  })) {
    const source = path.resolve('default/content/presets', type);
    assert.equal(fs.realpathSync(source), source);
    assert(dirs[target].startsWith(root + path.sep));
    for (const name of fs.readdirSync(source)) {
      const file = path.join(source, name);
      if (!name.endsWith('.json') || !fs.lstatSync(file).isFile()) continue;
      fs.copyFileSync(file, path.join(dirs[target], name), fs.constants.COPYFILE_EXCL);
    }
  }
}
const settings = JSON.parse(fs.readFileSync('default/content/settings.json', 'utf8'));
Object.assign(settings, { firstRun: false, main_api: 'openai', username: 'Ari' });
const settingsFile = path.join(dirs.root, 'settings.json');
const avatarFile = path.join(dirs.avatars, 'user-default.png');
if (!restored || !fs.existsSync(settingsFile)) fs.writeFileSync(settingsFile, JSON.stringify(settings));
if (!restored || !fs.existsSync(avatarFile)) fs.copyFileSync('default/content/user-default.png', avatarFile);
const { pkgVersion } = await getVersion();
// Recompile the bundled library locally. No use of installed data/_webpack.
const config = (await load('webpack.config.js')).default();
config.cache = false;
config.resolve = { symlinks: false };
config.resolveLoader = { symlinks: false };
config.optimization = { minimize: false };
config.plugins = [new webpack.IgnorePlugin({ resourceRegExp: /^\.\/locale$/, contextRegExp: /moment$/ })];
const compiler = webpack(config);
await new Promise((resolve, reject) =>
  compiler.run((error, stats) => {
    compiler.close(() => {
      if (error || stats?.hasErrors()) reject(error || Error(stats.toString('errors-only')));
      else resolve();
    });
  })
);
const app = express();
const token = randomBytes(32).toString('hex');
// The opt-in session exercises native local-extension discovery and file
// serving. Never run other installed extensions or allow management APIs.
const quillLive = process.argv.includes('--quill-live');
const extensionFiles = new Set();
if (quillLive) {
  assert(restored && dirs.extensions === path.join(root, 'default-user', 'extensions'));
  for (const name of ['manifest.json', 'index.js', 'changes.json']) {
    const local = path.join(dirs.extensions, 'Quill-Live', name);
    const stat = fs.lstatSync(local);
    assert(stat.isFile() && stat.nlink === 1 && fs.realpathSync(local) === local);
    extensionFiles.add('/scripts/extensions/third-party/Quill-Live/' + name);
  }
}
app.use((req, res, next) => {
  if (req.get('X-Quill-Capture') !== token || req.get('Host') !== '127.0.0.1:' + server.address().port)
    return res.sendStatus(403);
  req.user = { profile: DEFAULT_USER, directories: dirs };
  if (req.path.includes('third-party')) {
    if (req.method !== 'GET' || !extensionFiles.has(req.path)) return res.sendStatus(403);
    return userFiles(req, res, () => res.sendStatus(404));
  }
  next();
});
if (quillLive) {
  const discovery = (await load('src/endpoints/extensions.js')).router;
  app.use('/api/extensions', (req, res, next) => {
    if (req.method !== 'GET' || req.path !== '/discover') return res.sendStatus(403);
    const send = res.send;
    res.send = function (body) {
      res.send = send;
      if (Array.isArray(body)) {
        body = body.filter((entry) => entry.type === 'local' && entry.name === 'third-party/Quill-Live');
      }
      return send.call(this, body);
    };
    return discovery(req, res, next);
  });
}
app.use(express.json({ limit: '8mb' }));
app.get('/csrf-token', (_, res) => res.json({ token: randomBytes(32).toString('hex') }));
app.get('/version', async (_, res) => res.json(await getVersion()));
app.get('/lib.js', (_, res) => res.sendFile(path.join(config.output.path, 'lib.js')));
app.get('/css/user.css', (_, res) => res.sendFile(path.resolve('default/content/user.css')));
app.get('/backgrounds/__transparent.png', (_, res) =>
  res.sendFile(path.resolve('default/content/backgrounds/__transparent.png'))
);
app.use(express.static(path.resolve('public')));
app.use('/User Avatars', express.static(dirs.avatars));
app.use('/characters', express.static(dirs.characters));
app.use('/user/images', express.static(dirs.userImages));
app.use('/user/files', express.static(dirs.files));
app.post('/api/ping', (_, res) => res.sendStatus(204));
app.use(
  multer({
    dest: path.join(root, 'uploads'),
    limits: { fileSize: 64 * 1024 * 1024, fieldSize: 8 * 1024 * 1024 },
  }).single('avatar')
);
const allowed = {
  avatars: 'get',
  settings: 'get|save',
  secrets: 'read|settings',
  characters: 'import|export|all|get|edit|edit-attribute|merge-attributes|chats',
  chats: 'get|save|recent|search|group/get|group/save|group/info',
  groups: 'all|create|edit',
  worldinfo: 'list|get|edit',
  backgrounds: 'all|folders',
  'image-metadata': 'all',
  tokenizers: 'openai/count|openai/encode|openai/decode|llama/encode|llama/decode',
  // sendMessageAsUser updates local per-character statistics in memory.
  stats: process.argv.includes('--native-messages') ? 'get|update' : 'get',
  sprites: 'get',
  ...(process.argv.includes('--gallery') ? { images: 'list|folders' } : {}),
};
for (const [name, routes] of Object.entries(allowed)) {
  const route = (await load('src/endpoints/' + name + '.js')).router;
  const paths = routes.split('|').map((s) => '/' + s);
  app.use('/api/' + name, (req, res, next) =>
    paths.includes(req.path) ? route(req, res, next) : res.sendStatus(403)
  );
}
app.use('/thumbnail', (await load('src/endpoints/thumbnails.js')).router);
// Image generation UI initialization reads the disposable workflow directory.
const sd = (await load('src/endpoints/stable-diffusion.js')).router;
app.use('/api/sd', (req, res, next) =>
  req.method === 'POST' && req.path === '/comfy/workflows' ? sd(req, res, next) : res.sendStatus(403)
);
const server = app.listen(0, '127.0.0.1', () => {
  process.send({ port: server.address().port, token, version: pkgVersion });
});
process.on('disconnect', () => {
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
