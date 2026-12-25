'use strict';

// Only a server-selected build root may be passed here. Browser requests are
// answered from an immutable snapshot, never resolved against the filesystem.
const fs = require('node:fs');
const path = require('node:path');
const { assert, AppError, sha } = require('./project.cjs');

const MiB = 1024 * 1024;
const maxHtml = 32 * MiB;
const types = new Map(Object.entries({
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.atlas': 'text/plain', '.txt': 'text/plain', '.xml': 'application/xml',
  '.cconb': 'application/octet-stream', '.fnt': 'text/plain',
  '.plist': 'application/xml', '.ktx': 'image/ktx', '.ktx2': 'image/ktx2',
}));

function htmlSource(bytes) {
  assert(bytes instanceof Uint8Array && bytes.length, '参考 HTML 必须提供非空字节。');
  assert(bytes.length <= maxHtml, '单个 HTML 超过 32 MiB，无法进行隔离试玩。', 413);
  return { html: Buffer.from(bytes), assets: new Map() };
}

function bundleSource(bundle) {
  assert(bundle && bundle.files instanceof Map, '需要提供已检查的 HTML 资源包。');
  const { entry, files } = bundle;
  const valid = name => typeof name === 'string' && name.length <= 1024 && name.isWellFormed() &&
    !/[\x00-\x1f\x7f\\:#?%]/.test(name) &&
    name.split('/').every(s => s && !s.startsWith('.') && s !== 'node_modules');
  assert(valid(entry) && !entry.includes('/') && /\.html?$/i.test(entry), '资源包中的 HTML 入口无效。');
  assert(files.size < 512, '资源包最多包含 512 个文件。', 413);
  const source = htmlSource(bundle.html);
  const notes = new Set();
  if (Array.isArray(bundle.warnings)) {
    for (const warning of bundle.warnings.slice(0, 12)) {
      if (typeof warning === 'string' && warning) notes.add(warning.slice(0, 400));
    }
  }
  let left = 96 * MiB - source.html.length;
  for (const [key, bytes] of files) {
    assert(valid(key) && key.split('/').length <= 13 && !/\.html?$/i.test(key),
      '资源包中的静态资源路径无效。');
    assert(bytes instanceof Uint8Array, '资源包文件必须使用字节数据。');
    assert(bytes.length <= 32 * MiB && (left -= bytes.length) >= 0,
      '资源包单个文件最多 32 MiB，合计最多 96 MiB。', 413);
    const contentType = types.get(path.posix.extname(key).toLowerCase());
    if (!contentType || contentType.startsWith('audio/')) {
      notes.add('已跳过独立音频或不支持的资源类型。');
      continue;
    }
    source.assets.set(key, { body: Buffer.from(bytes), contentType });
  }
  return { ...source, entry, warnings: [...notes] };
}

function info(file) {
  const st = fs.lstatSync(file);
  assert(!st.isSymbolicLink() && (st.isDirectory() || (st.isFile() && st.nlink === 1)),
    '构建目录不允许链接、硬链接或特殊文件。', 409);
  return st;
}

function read(file, limit) {
  const st = info(file);
  assert(st.isFile() && st.size <= limit, '构建文件无效或超出采集大小限制。', 413);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    assert(opened.isFile() && opened.nlink === 1 && opened.dev === st.dev &&
      opened.ino === st.ino && opened.size === st.size, '采集时构建文件已改变。', 409);
    const data = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < st.size) {
      const n = fs.readSync(fd, data, offset, st.size - offset, offset);
      assert(n, '构建文件已截断，请重新构建。', 409);
      offset += n;
    }
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

function packaged(root, manifest) {
  const meta = JSON.parse(read(manifest, 4 * MiB).toString('utf8').replace(/^\uFEFF/, ''));
  for (const [folder, items] of [['preview', meta.previews], ['files', meta.artifacts]]) {
    if (!Array.isArray(items)) continue;
    const html = items.filter(i => i && i.format === 'html');
    const entry = html.find(i => (i.channel || i.id) === 'applovin') || html[0];
    if (!entry) continue;
    assert(typeof entry.filename === 'string' && /^[a-z\d_-][a-z\d_.-]{0,240}\.html$/i.test(entry.filename) &&
      typeof entry.sha256 === 'string' && /^[a-f\d]{64}$/.test(entry.sha256),
    '试玩清单中的 HTML 文件名或摘要无效。', 409);
    const base = path.join(root, folder);
    assert(info(base).isDirectory(), '找不到试玩目录。', 409);
    const bytes = read(path.join(base, entry.filename), maxHtml);
    assert((entry.bytes === undefined || entry.bytes === bytes.length) && sha(bytes) === entry.sha256,
      '试玩 HTML 已改变，摘要与构建清单不符。请重新构建。', 409);
    return { ...htmlSource(bytes), artifact: { filename: entry.filename, sha256: entry.sha256 } };
  }
  throw new AppError('构建清单中没有可试玩的单 HTML 产物。', 409);
}

function staticBuild(root) {
  const source = htmlSource(read(path.join(root, 'index.html'), maxHtml));
  let left = 96 * MiB - source.html.length, count = 0;
  function visit(dir, rel, depth) {
    assert(depth <= 12, '构建目录层级过深。', 413);
    const handle = fs.opendirSync(dir);
    try {
      let file;
      while ((file = handle.readSync())) {
        assert(++count <= 4096, '构建目录文件过多。', 413);
        const name = file.name;
        if (name.startsWith('.') || name === 'node_modules' || name === 'index.html') continue;
        assert(!/[\\:]/.test(name), '静态文件名无效。', 409);
        const full = path.join(dir, name), key = rel + name;
        if (info(full).isDirectory()) {
          visit(full, key + '/', depth + 1);
          continue;
        }
        const contentType = types.get(path.extname(name).toLowerCase());
        if (!contentType) continue;
        const body = read(full, Math.min(left, 32 * MiB));
        source.assets.set(key, { body, contentType });
        left -= body.length;
      }
    } finally {
      handle.closeSync();
    }
  }
  visit(root, '', 0);
  return source;
}

function buildSource(buildDir) {
  assert(typeof buildDir === 'string' && path.isAbsolute(buildDir) &&
    !/^[\\/]{2}/.test(buildDir) && !buildDir.includes('\0'), '请提供本机构建的绝对目录。');
  const root = path.resolve(buildDir);
  assert(root !== path.parse(root).root, '不能将磁盘根目录用于试玩。');
  try {
    for (let dir = root; dir !== path.dirname(dir); dir = path.dirname(dir))
      assert(info(dir).isDirectory(), '构建目录无效。', 409);
    const manifest = path.join(root, 'manifest.json');
    return fs.lstatSync(manifest, { throwIfNoEntry: false }) ? packaged(root, manifest) : staticBuild(root);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError('无法读取构建，请检查 manifest.json 或 web-mobile 的静态文件。', 409);
  }
}

module.exports = { htmlSource, buildSource, bundleSource };
