'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { zipSync } = require('fflate');

const root = path.resolve(__dirname, '..');
const home = path.resolve(process.env.PLAYCRAFT_HOME || path.join(root, 'workspace'));
const template = path.join(root, 'templates/cocos');
const base = path.join(home, 'projects');
const cache = path.join(home, '.cache');
const out = path.join(home, 'builds');
const stateFile = path.join(home, 'studio.json');
const { deliveryChannels, normalizeSelection } = require('./delivery-channels.cjs');
// The original local UI and saved projects retain the same six defaults.
const channelList = [
  ['applovin', 'AppLovin', 'html', 'mraid', 'applovin'],
  ['google', 'Google Ads', 'zip', 'none', 'google'],
  ['unity', 'Unity Ads', 'html', 'mraid', 'unity'],
  ['mintegral', 'Mintegral', 'zip', 'none', 'mintegral'],
  ['liftoff', 'Liftoff', 'zip', 'mraid', 'liftoff'],
  ['moloco', 'Moloco', 'html', 'none', 'facebook'],
].map(([id, name, format, protocol, network]) => ({ id, name, format, protocol, network }));
const defaults = {
  channels: channelList.map((c) => c.id),
  compress: true,
  obfuscate: false,
  android: '',
  ios: '',
  version: '1.0.0',
};
class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function assert(test, msg, status = 400) {
  if (!test) throw new AppError(msg, status);
}
const shortId = () => randomBytes(6).toString('hex');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function jsonWrite(file, data) {
  const part = file + '.' + shortId() + '.tmp';
  fs.writeFileSync(part, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  // Windows indexers can hold the previous file for a few milliseconds.
  // Only retry the final atomic rename. Never truncate a user's last version.
  for (let attempt=0;;attempt++) {
    try { fs.renameSync(part, file); return }
    catch (e) {
      if(attempt>=5||!['EBUSY','EPERM','EACCES'].includes(e.code)) {
        try { fs.unlinkSync(part) } catch {}
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8*2**attempt);
    }
  }
}
function initialize() {
  for (const p of [home, base, cache, out]) fs.mkdirSync(p, { recursive: true });
  const data = fs.existsSync(stateFile) ? readJSON(stateFile) : { schema: 1, projects: [], jobs: [] };
  assert(
    data.schema === 1 && Array.isArray(data.projects) && Array.isArray(data.jobs),
    '工作区数据格式不匹配，已停止以保护数据。'
  );
  for (const job of data.jobs) {
    if (['queued', 'running'].includes(job.status)) {
      job.status = 'failed';
      job.stage = '构建已中断';
      job.ended = Date.now();
      job.error = '上次工作台关闭时任务尚未完成，请重新构建。';
    }
  }
  return data;
}
function dirOf(id) {
  assert(typeof id === 'string' && /^[a-f0-9]{12}$/.test(id), '无效工程编号');
  return path.join(base, id);
}
function buildDir(id) {
  assert(typeof id === 'string' && /^[a-f0-9]{12}$/.test(id), '无效构建编号');
  return path.join(out, id);
}
function title(s) {
  assert(
    typeof s === 'string' && s.trim().length > 0 && [...s.trim()].length <= 40,
    '工程名需要 1 至 40 个字符'
  );
  assert(!/[<>:"/\\|?*\u0000-\u001F]/.test(s), '工程名中请不要使用路径符号或特殊字符');
  return s.trim();
}
function storeUrl(value, platform) {
  assert(typeof value === 'string' && value.length < 1500, '商店链接过长');
  if (!value.trim()) return '';
  let u;
  try {
    u = new URL(value.trim());
  } catch {}
  const ios = platform === 'ios';
  const names = ios ? ['apps.apple.com', 'itunes.apple.com'] : ['play.google.com'];
  assert(
    u &&
      u.protocol === 'https:' &&
      names.includes(u.hostname) &&
      !u.username &&
      !u.password &&
      !u.port &&
      !/[<>"'\\]/.test(value) &&
      !/%0[ad]/i.test(value) &&
      (ios
        ? /\/id\d+/.test(u.pathname)
        : u.pathname === '/store/apps/details' && u.searchParams.has('id') && !!u.searchParams.get('id')),
    ios ? '请填写含应用 ID 的 App Store HTTPS 链接' : '请填写含应用 ID 的 Google Play HTTPS 链接'
  );
  return u.href;
}
function settings(values = {}) {
  assert(values && typeof values === 'object' && !Array.isArray(values), '导出配置格式不正确');
  const s = { ...defaults, ...values };
  assert(
    Array.isArray(s.channels) &&
      s.channels.length > 0 &&
      s.channels.length <= deliveryChannels.length &&
      s.channels.every((x) => deliveryChannels.some((c) => c.id === x)),
    '请至少选择一个可用渠道'
  );
  assert(typeof s.compress === 'boolean' && typeof s.obfuscate === 'boolean', '压缩或混淆参数错误');
  assert(s.rememberStoreLinks == null || typeof s.rememberStoreLinks === 'boolean', '商店链接保存选项错误');
  assert(s.buildName == null || typeof s.buildName === 'string', '构建名称格式不正确');
  const optimize = {};
  for (const key of ['compressImages', 'convertToWebP', 'cssMinify', 'jsMinify']) {
    if (s[key] === undefined) continue;
    assert(typeof s[key] === 'boolean', '资源优化参数格式不正确');
    optimize[key] = s[key];
  }
  if (s.imageQuality !== undefined) {
    assert(Number.isInteger(s.imageQuality) && s.imageQuality >= 40 && s.imageQuality <= 95,
      '图片质量需要 40–95 之间的整数');
    optimize.imageQuality = s.imageQuality;
  }
  assert(
    typeof s.version === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s.version),
    '版本号应类似 1.0.0'
  );
  return {
    channels: [...new Set(s.channels)],
    ...optimize,
    ...(s.buildName?.trim() ? { buildName: title(s.buildName) } : {}),
    ...(s.rememberStoreLinks == null ? {} : { rememberStoreLinks: s.rememberStoreLinks }),
    ...(s.redirectSelection == null ? {} : { redirectSelection: normalizeSelection(s.redirectSelection, assert) }),
    compress: s.compress,
    obfuscate: s.obfuscate,
    version: s.version,
    android: storeUrl(s.android, 'android'),
    ios: storeUrl(s.ios, 'ios'),
  };
}
const sourceRoots = new Set([
  'assets',
  'build-configs',
  'build-templates',
  'cocos-cli',
  'scripts',
  'settings',
  'src',
  'tools',
  'SKILL',
  'extensions',
  'types',
  'resources',
]);
const sourceFiles = new Set([
  '.gitignore',
  'globals.d.ts',
  'builds.config.js',
  'package.json',
  'tsconfig.json',
  'README.md',
  'game.config.json',
  'playcraft.config.json',
  'jsconfig.json',
]);
// The editor, Git mirror, archives, build snapshots and checkpoints must agree
// on which bytes belong to the source tree, including nested exclusions.
function sourceRootAllowed(name, kind) {
  if (kind === 'directory') return sourceRoots.has(name);
  if (kind === 'file') return sourceFiles.has(name);
  return sourceRoots.has(name) || sourceFiles.has(name);
}
function excludedSourceName(name) {
  return (
    /^(?:\.git|\.gitattributes|\.gitmodules|\.gitconfig|node_modules|\.env(?:\..*)?|\.aws|\.ssh|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.codex|\.agents|\.pc-temp-.*|id_(?:rsa|dsa|ecdsa|ed25519))$/i.test(name) ||
    /\.(?:pem|key|pfx|p12|jks|keystore)$/i.test(name) ||
    /^(?:auth|credentials?|secrets?|(?:access|auth|refresh)[_-]?tokens?)\.(?:json5?|env|ya?ml|toml)$/i.test(name)
  );
}
function validSourceName(name) {
  return (
    name.length > 0 && name.length <= 255 && name.isWellFormed() && name.trim() === name &&
    !/[\\/:?*"<>|\u0000-\u001f\u007f]/.test(name) && !name.endsWith('.') &&
    !/^(?:nul|aux|prn|con|clock\$|conin\$|conout\$|lpt[0-9¹²³]|com[0-9¹²³])(?:\s*\.|$)/i.test(name) &&
    !excludedSourceName(name)
  );
}
function walk(folder) {
  const result = [];
  function checkDirectory(dir) {
    const s = fs.lstatSync(dir);
    assert(!s.isSymbolicLink() && s.isDirectory(), '工程目录无效或包含链接', 409);
  }
  function visit(dir, rel) {
    checkDirectory(dir);
    for (const name of fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en'))) {
      if ((!rel && !sourceRootAllowed(name)) || excludedSourceName(name)) continue;
      const part = rel ? rel + '/' + name : name;
      assert(part.length <= 2048 && validSourceName(name), '工程中包含不支持的文件名', 409);
      const filename = path.join(dir, name);
      const s = fs.lstatSync(filename);
      assert(
        !s.isSymbolicLink() && (s.isDirectory() || (s.isFile() && s.nlink === 1)),
        '工程内不支持链接或特殊文件',
        409
      );
      if (!rel) {
        assert(sourceRootAllowed(name, s.isDirectory() ? 'directory' : 'file'), '工程根目录类型不符合模板', 409);
      }
      if (s.isDirectory()) visit(filename, part);
      else result.push(part);
    }
  }
  if (path.dirname(path.resolve(folder)) === base) {
    checkDirectory(home);
    checkDirectory(base);
  }
  visit(folder, '');
  return result;
}
function snapshot(src, dest = null, archive = false) {
  const h = createHash('sha256'),
    entries = {};
  for (const rel of walk(src)) {
    const b = fs.readFileSync(path.join(src, rel));
    h.update(rel + '\0' + b.length + '\0').update(b);
    if (archive) entries[rel] = b;
    if (dest) {
      const file = path.join(dest, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, b, { flag: 'wx' });
    }
  }
  return archive ? Buffer.from(zipSync(entries, { level: 5 })) : h.digest('hex');
}
function sourceText(id, relative) {
  const src = dirOf(id);
  assert(typeof relative === 'string' && walk(src).includes(relative), '未找到该工程文件', 404);
  assert(
    /\.(?:json5?|ts|tsx|[cm]?js|jsx|html|svg|css|md|txt|ejs|meta|scene|prefab|sh|ps1|gitignore)$/i.test(
      relative
    ),
    '该文件不支持文本预览',
    415
  );
  const f = path.join(src, relative);
  assert(fs.statSync(f).size < 1_500_000, '文件过大，请在本地编辑器中查看', 415);
  return fs.readFileSync(f, 'utf8');
}
function makeProject(name, kind = 'jelly') {
  name = title(name);
  assert(['jelly', 'starter', 'moon'].includes(kind), '未知的 Cocos 模板');
  const id = shortId(),
    folder = dirOf(id);
  fs.mkdirSync(folder);
  snapshot(template, folder);
  const config = readJSON(path.join(folder, 'package.json'));
  config.uuid = randomUUID();
  config.name = 'playable-' + id;
  config.dependencies = { '@playcraft/adsdk': '1.0.31', '@playcraft/ads-tracking': '1.2.2' };
  config.devDependencies = { '@playcraft/devkit': '1.0.36' };
  jsonWrite(path.join(folder, 'package.json'), config);
  if (kind === 'jelly' || kind === 'moon') {
    const game = path.join(folder, 'assets/scripts/game');
    const f = path.join(game, 'GameRoot.ts');
    const source = path.join(root, 'templates', kind);
    const script = kind === 'jelly' ? 'JellyBoard.ts' : 'MoonHarbor.ts';
    fs.copyFileSync(path.join(source, 'GameRoot.ts'), f);
    fs.copyFileSync(path.join(source, script), path.join(game, script));
    const meta = readJSON(f + '.meta');
    meta.uuid = randomUUID();
    jsonWrite(path.join(game, script + '.meta'), meta);
  }
  return { id, name, kind, created: Date.now(), settings: settings(), previewId: null };
}
function findCLI() {
  let candidates = [];
  const custom = process.env.COCOS_CLI_JS;
  if (custom) candidates.push(custom);
  const user = process.env.USERPROFILE || process.env.HOME || '';
  if (process.env.APPDATA)
    candidates.push(path.join(process.env.APPDATA, 'npm/node_modules/cocos-cli/dist/cli.js'));
  candidates.push(
    path.join(user, 'cocos-cli/dist/cli.js'),
    path.join(root, 'node_modules/cocos-cli/dist/cli.js')
  );
  for (const entry of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(
      path.join(entry, 'node_modules/cocos-cli/dist/cli.js'),
      path.join(entry, '../lib/node_modules/cocos-cli/dist/cli.js')
    );
  }
  const file = candidates.find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
  if (!file) return null;
  const cli = fs.realpathSync(file),
    dir = path.resolve(path.dirname(cli), '..');
  const engine = path.resolve(process.env.COCOS_ENGINE || path.join(dir, 'packages/engine'));
  let engineVersion = null,
    version = null;
  try {
    version = readJSON(path.join(dir, 'package.json')).version;
  } catch {}
  try {
    engineVersion = readJSON(path.join(engine, 'package.json')).version;
  } catch {}
  return { cli, dir, version, engine, engineVersion };
}
function environment() {
  const cc = findCLI();
  const deps = Object.fromEntries(
    ['devkit', 'adsdk', 'ads-tracking'].map((n) => {
      let v;
      try {
        v = readJSON(path.join(root, 'node_modules/@playcraft', n, 'package.json')).version;
      } catch {}
      return [n, v || null];
    })
  );
  return {
    installed: !!(cc?.version && Object.values(deps).every(Boolean)),
    node: process.versions.node,
    template: '3.8.6',
    cli: cc?.version || null,
    engine: cc?.engineVersion || null,
    ...deps,
  };
}
module.exports = {
  root,
  home,
  base,
  cache,
  out,
  stateFile,
  defaults,
  channelList,
  deliveryChannels,
  AppError,
  assert,
  shortId,
  sha,
  readJSON,
  jsonWrite,
  initialize,
  dirOf,
  buildDir,
  title,
  settings,
  sourceRootAllowed,
  excludedSourceName,
  validSourceName,
  walk,
  snapshot,
  sourceText,
  makeProject,
  findCLI,
  environment,
};
