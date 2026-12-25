'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  root, home, assert, AppError, sha, shortId, readJSON, jsonWrite,
} = require('./project.cjs');
const { stat, folder, projectRoot, classify } = require('./workfiles-io.cjs');
const { csp, prepare, render } = require('./preview.cjs');
const { getFile } = require('./pack.cjs');
const { bridge } = require('./playtest.cjs');

const previewHeaders = { 'Content-Security-Policy': csp };
const frameCode = fs.readFileSync(path.join(root, 'portal', 'works', 'frame.js'), 'utf8');
const limits = { files: 4096, file: 100 * 1024 * 1024, total: 512 * 1024 * 1024 };
const hidden = /^(?:\.|node_modules$|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.|$))|\.(?:key|pem|pfx|p12|jks|keystore)$/i;

function injectBridge(html) {
  const tag = '<script>' + frameCode + '</script>' + bridge();
  const head = /<head(?:\s[^>]*)?>/i;
  // Use a callback so dollar sequences in a script remain literal.
  return head.test(html) ? html.replace(head, s => s + tag) : tag + html;
}

function store(projectId) {
  projectRoot(projectId);
  const base = folder(path.join(home, '.works'), true);
  const dir = folder(path.join(base, projectId), true);
  const index = path.join(dir, 'index.json');
  const items = stat(index) ? readJSON(index) : [];
  assert(Array.isArray(items), '产物索引不可用', 409);
  return { dir, index, items };
}

function typeOf(name, mime, binary) {
  if (/\.html?$/i.test(name)) return 'playable';
  if (/\.(?:glb|gltf|fbx|obj)$/i.test(name)) return 'model';
  if (/^(image|video|audio)\//.test(mime)) return mime.split('/')[0];
  return binary ? 'file' : 'document';
}

// dist/ is a read-only discovery source. Never serve a requested path directly.
// Version blobs live outside the project so neither Git nor the build hash is
// affected, and a previous selection keeps working if a new file replaces it.
function inventory(projectId) {
  const src = projectRoot(projectId);
  const base = fs.realpathSync.native(src);
  const dist = path.join(src, 'dist');
  const archive = store(projectId);
  const known = new Map(archive.items.map(item => [item.path, item]));
  const seen = new Set();
  let changed = false, skipped = 0, count = 0, bytes = 0;
  const exactLocation = (full, key) =>
    path.relative(path.join(base, key), fs.realpathSync.native(full)) === '';
  function scan(dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      assert(++count <= limits.files, 'dist 文件和子目录超过 4096 个，请分批整理后刷新。', 413);
      const name = entry.name;
      if (hidden.test(name) || /[\\/:?*"<>|\x00-\x1f\x7f]/.test(name) ||
          name.trim() !== name || name.endsWith('.') || !name.isWellFormed()) { skipped++; continue; }
      const key = rel + '/' + name;
      const full = path.join(dir, name);
      if (entry.isSymbolicLink() || key.length > 2048) { skipped++; continue; }
      let s;
      try { s = stat(full); }
      catch (error) {
        // Hard links and special entries do not belong to a project version.
        if (error instanceof AppError && error.status === 409) { skipped++; continue; }
        throw error;
      }
      if (!s) continue;
      if (!exactLocation(full, key)) { skipped++; continue; }
      if (s.isDirectory()) { scan(full, key); continue; }
      if (s.size > limits.file || bytes + s.size > limits.total) { skipped++; continue; }
      const data = fs.readFileSync(full);
      const after = stat(full);
      assert(after?.size === s.size && after.mtimeMs === s.mtimeMs && data.length === s.size &&
          exactLocation(full, key),
        '产物正在写入，请稍后重试。', 409);
      bytes += data.length;
      const hash = sha(data);
      const { mime, binary } = classify(key, data);
      seen.add(key);
      let item = known.get(key);
      if (!item) {
        item = { id: shortId(), name, path: key, versions: [] };
        archive.items.unshift(item);
        known.set(key, item);
      }
      const blob = path.join(archive.dir, hash);
      if (!stat(blob)) fs.writeFileSync(blob, data, { flag: 'wx' });
      if (item.versions[0]?.sha256 === hash) continue;
      const version = {
        id: shortId(), size: data.length, sha256: hash, mime, createdAt: Date.now(),
        generatedAt: Math.round(s.mtimeMs), kind: typeOf(key, mime, binary),
      };
      item.versions.unshift(version);
      changed = true;
    }
  }
  if (stat(dist)?.isDirectory()) {
    assert(exactLocation(dist, 'dist'), '产物目录不可用', 409);
    scan(dist, 'dist');
  }
  if (changed) jsonWrite(archive.index, archive.items);
  return { items: archive.items.map(item => ({ ...item, missing: !seen.has(item.path) })), skipped, limits };
}

function versionFile(projectId, id) {
  assert(/^[a-f0-9]{12}$/.test(id), '产物版本编号不正确');
  const archive = store(projectId);
  for (const item of archive.items) {
    const version = item.versions.find(v => v.id === id);
    if (!version) continue;
    assert(/^[a-f0-9]{64}$/.test(version.sha256), '产物摘要不可用', 409);
    const file = path.join(archive.dir, version.sha256);
    assert(stat(file)?.isFile(), '此产物版本暂不可用', 404);
    const data = fs.readFileSync(file);
    assert(sha(data) === version.sha256, '产物校验失败，请核对文件。', 409);
    return { item, version, data };
  }
  throw new AppError('此产物版本暂不可用', 404);
}

function sendArtifact(ctx, params) {
  const { item, version, data } = versionFile(ctx.project.id, params.get('id'));
  const headers = {
    'Content-Security-Policy': "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
  if (params.get('download') === '1') {
    headers['Content-Disposition'] = "attachment; filename*=UTF-8''" +
      encodeURIComponent(item.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
    return ctx.send('application/octet-stream', data, 200, headers);
  }
  // Active markup is available as plain text here. Only /view executes HTML,
  // with the same opaque origin and network policy as a built preview.
  const { mime, binary } = classify(item.name, data);
  const type = ['image', 'video', 'audio'].includes(version.kind) ? mime :
    (binary ? 'application/octet-stream' : 'text/plain; charset=utf-8');
  if (version.kind === 'audio' || version.kind === 'video') {
    // A browser may seek to the metadata at the end of an MP4 before
    // playing. Verify the archived bytes before serving any requested slice.
    headers['Accept-Ranges'] = 'bytes';
    const range = ctx.req.headers.range;
    if (range) {
      const [, first, last] = /^bytes=(\d*)-(\d*)$/i.exec(range) || [];
      const start = first ? Number(first) : Math.max(0, data.length - Number(last));
      const end = first && last ? Math.min(Number(last), data.length - 1) : data.length - 1;
      if (!Number.isSafeInteger(start) || start > end || start < 0) {
        headers['Content-Range'] = 'bytes */' + data.length;
        return ctx.send(type, Buffer.alloc(0), 416, headers);
      }
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + data.length;
      headers['Content-Length'] = String(end - start + 1);
      return ctx.send(type, data.subarray(start, end + 1), 206, headers);
    }
    headers['Content-Length'] = String(data.length);
  }
  return ctx.send(type, data, 200, headers);
}

function built(ctx, params) {
  const job = ctx.data.jobs.find(j => j.id === params.get('job') && j.projectId === ctx.project.id);
  assert(job?.status === 'success', '此项目没有对应的成功构建', 404);
  const channel = params.get('channel');
  assert(typeof channel === 'string' && /^[\w-]{1,80}$/.test(channel), '请选择有效的预览渠道');
  return { job, channel };
}

function view(ctx, params) {
  const mime = 'text/html; charset=utf-8';
  try {
    let html;
    if (params.has('artifactId')) {
      const { version, data } = versionFile(ctx.project.id, params.get('artifactId'));
      assert(version.kind === 'playable', '此产物不是可玩 HTML');
      html = data.toString('utf8');
      if (!/<head(?:\s[^>]*)?>/i.test(html)) html = '<head></head>' + html;
      html = prepare(html);
    } else {
      const { job, channel } = built(ctx, params);
      html = render(job, channel);
    }
    return ctx.send(mime, injectBridge(html), 200, previewHeaders);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    const message = JSON.stringify(err.message).replaceAll('<', '\\u003c');
    // An opaque iframe cannot read or inspect the HTTP status. Return a
    // bounded reason in the sandbox as well as the correct HTTP status.
    const html = '<!doctype html><meta charset="utf-8"><body><script>const reason=' + message +
      ';document.body.textContent=reason;if(parent!==window)parent.postMessage({type:"studioHost",name:"unavailable",detail:reason},"*")</script>';
    return ctx.send(mime, html, err.status, previewHeaders);
  }
}

async function handle(ctx) {
  const params = ctx.url.searchParams;
  if (ctx.req.method === 'POST' && ctx.op === 'inventory') {
    await ctx.body();
    return ctx.json(inventory(ctx.project.id));
  }
  assert(ctx.req.method === 'GET', '不支持该请求方式', 405);
  if (ctx.op === 'view') return view(ctx, params);
  if (ctx.op === 'artifact') return sendArtifact(ctx, params);
  if (ctx.op === 'download') {
    const { job, channel } = built(ctx, params);
    const file = getFile(job, channel, true);
    return ctx.download(file.meta.filename, file.data);
  }
  throw new AppError('没有此作品操作', 404);
}

module.exports = { handle, inventory, versionFile, injectBridge };
