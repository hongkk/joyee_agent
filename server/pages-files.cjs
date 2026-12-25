'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { zipSync } = require('fflate');
const { structuredPatch, formatPatch } = require('diff');
const { assert, shortId, home, walk, dirOf } = require('./project.cjs');
const io = require('./workfiles-io.cjs');

const MB = 1024 * 1024;
const coverDir = path.join(home, 'pages', 'covers');
// Match the composer whitelist. Nothing is attached until the user selects it.
const sourceTypes = /\.(?:png|jpe?g|gif|webp|txt|md|json5?|ya?ml|xml|[mc]?js|ts|tsx|jsx|css|html|csv|svg|glsl|frag|vert|shader|prefab|scene|meta|lua|py|ejs)$/i;

function decode(value, max, label) {
  assert(typeof value === 'string' && value && value.length <= Math.ceil(max / 3) * 4,
    label + '为空或超出大小限制', 413);
  const bytes = Buffer.from(value, 'base64');
  assert(bytes.length && bytes.length <= max && value === bytes.toString('base64'),
    label + '数据格式错误');
  return bytes;
}
function saveCover(projectId, input) {
  if (input === null) return null;
  const bytes = decode(input, 2 * MB, '封面');
  const mime = bytes.length >= 16 && (
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png'
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
      : '');
  assert(mime, '封面应为 PNG、JPEG 或 WebP 图片', 415);
  fs.mkdirSync(coverDir, { recursive: true });
  const id = shortId();
  fs.writeFileSync(path.join(coverDir, projectId + '-' + id), bytes, { flag: 'wx' });
  return { id, mime };
}
function cover(ctx, cover) {
  assert(cover && /^[\da-f]{12}$/.test(cover.id) && /^image\/(png|jpeg|webp)$/.test(cover.mime),
    '封面不存在', 404);
  const file = path.join(coverDir, ctx.project.id + '-' + cover.id);
  assert(io.stat(file)?.isFile(), '封面已丢失', 404);
  return ctx.send(cover.mime, fs.readFileSync(file));
}

// Native diff is limited to small textual files. Large and binary assets still get
// precise added/removed/changed entries from their hashes without exposing bytes.
function compare(base, other) {
  const catalog = p => new Map(io.scan(p.id).files.filter(f => f.type === 'file').map(f => [f.path, f]));
  const a = catalog(base), b = catalog(other);
  const files = [];
  let additions = 0, deletions = 0, remaining = MB;
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const left = a.get(name), right = b.get(name);
    if (left?.etag === right?.etag) continue;
    const entry = {
      path: name, status: !left ? 'added' : !right ? 'removed' : 'modified',
      before: left?.size || 0, after: right?.size || 0, binary: !!(left?.binary || right?.binary),
    };
    files.push(entry);
    if (entry.binary || entry.before + entry.after > Math.min(remaining, 256 * 1024)) continue;
    const oldText = left ? io.getBytes(base.id, name).data.toString() : '';
    const newText = right ? io.getBytes(other.id, name).data.toString() : '';
    const patch = structuredPatch('a/' + name, 'b/' + name, oldText, newText, '', '',
      { context: 3, maxEditLength: 1500, timeout: 60 });
    if (!patch) continue;
    for (const hunk of patch.hunks) for (const line of hunk.lines) {
      if (line.startsWith('+')) additions++;
      if (line.startsWith('-')) deletions++;
    }
    entry.patch = formatPatch(patch);
    remaining -= Buffer.byteLength(entry.patch);
  }
  return { files, additions, deletions, truncated: files.some(f => !f.binary && f.patch === undefined) };
}
function entries(project, pattern) {
  const dir = dirOf(project.id);
  assert(fs.existsSync(dir), '工程目录不存在', 404);
  return walk(dir).filter(file => pattern.test(file)).map(rel => {
    const s = io.location(project.id, rel, { kind: 'file' }).stat;
    assert(s, '文件发生变化，请刷新后重试。', 409);
    return { path: rel, size: s.size, updated: s.mtimeMs };
  });
}
function reference(project, args) {
  const files = entries(project, sourceTypes).filter(f => f.size <= 6 * MB && f.size > 0);
  if (!args) {
    const rank = file => /\.meta$/i.test(file.path) ? 4 : /\/game\/.*\.ts$/i.test(file.path) ? 0
      : /^(README\.md|game\.config\.json)$/.test(file.path) ? 1
      : /^(assets\/scripts|src)\//.test(file.path) ? 2 : 3;
    files.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path, 'zh-CN'));
    return { files };
  }
  assert(Array.isArray(args.paths) && args.paths.length && args.paths.length <= 8, '请选择 1 至 8 个文件');
  const result = [];
  let remaining = 12 * MB;
  for (const name of new Set(args.paths)) {
    const file = files.find(f => f.path === name);
    assert(file, '不支持的参考文件', 404);
    assert(file.size <= remaining, '附件总计不能超过 12 MB', 413);
    const { entry, data } = io.getBytes(project.id, name);
    assert(data.length === file.size, '文件已更新，请刷新后再选择。', 409);
    assert(!entry.binary || entry.mime.startsWith('image/'), '仅支持图片和文本文件');
    result.push({ path: name, name: entry.name, mime: entry.mime, data: data.toString('base64') });
    remaining -= data.length;
  }
  return { files: result };
}
function zip(ctx, args) {
  assert(Array.isArray(args.items) && args.items.length && args.items.length <= 64,
    '请选择 1 至 64 个已完成的渠道包');
  const { getFile } = require('./pack.cjs');
  const entries = {}, manifest = [];
  let remaining = 140 * MB;
  for (const item of args.items) {
    const job = ctx.data.jobs.find(j => j.id === item?.jobId && j.status === 'success');
    assert(job && job.mode === 'export', '所选构建尚未完成', 404);
    const file = getFile(job, item.channel);
    const key = job.id + '/' + file.meta.filename;
    if (Object.hasOwn(entries, key)) continue;
    remaining -= file.data.length;
    assert(remaining >= 0, '单批次最多 140 MB，请分批下载', 413);
    entries[key] = file.data;
    manifest.push({ projectId: job.projectId, jobId: job.id, file: key, channel: item.channel,
      sha256: file.meta.sha256 });
  }
  entries['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2));
  return ctx.download('playables-' + shortId() + '.zip', Buffer.from(zipSync(entries, { level: 0 })));
}
module.exports = { decode, cover, saveCover, compare, reference, zip };
