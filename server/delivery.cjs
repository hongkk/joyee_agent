'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { assert, AppError, defaults, settings, walk } = require('./project.cjs');
const { deliveryChannels, limits, versions, itemId } = require('./delivery-channels.cjs');
const { getFile } = require('./pack.cjs');
const { checkPackage } = require('./delivery-checks.cjs');
const { capabilities } = require('./delivery-optimize.cjs');
const { Zip, ZipPassThrough } = require('fflate');
const { once } = require('node:events');

function catalog() {
  return { engine: 'cocos', buildChain: 'devkit', channels: deliveryChannels, defaults, limits, optimization: capabilities() };
}
function records(data, projectId) {
  return data.jobs.filter((j) => j.projectId === projectId && j.mode === 'export');
}
function plan(data, projectId, opts, sourceHash) {
  const configured = settings(opts);
  const list = records(data, projectId).filter((job) =>
    job.status === 'success' && job.settings?.compress === configured.compress &&
    job.settings?.obfuscate === configured.obfuscate);
  const previousById = new Map();
  for (const job of list) {
    for (const artifact of job.artifacts || []) {
      if (!previousById.has(artifact.id)) previousById.set(artifact.id, { job, artifact });
    }
  }
  const pending = versions(configured.redirectSelection);
  const items = configured.channels.flatMap((id) => {
    const channel = deliveryChannels.find((row) => row.id === id);
    return pending.map((version) => {
      const key = itemId(id, version);
      const { job: previous, artifact } = previousById.get(key) || {};
      const sameOptions = !!previous && ['android', 'ios', 'version', 'cssMinify', 'jsMinify',
        'compressImages', 'convertToWebP', 'imageQuality'].every((k) => configured[k] === previous.settings[k]);
      return {
        id: key, channel: id, format: channel.format, redirectVersion: version.id,
        sizeLimitBytes: channel.sizeLimitBytes, sizeAdvisory: channel.sizeAdvisory,
        // Historic bytes, never a claim that a new package will pass review.
        lastBytes: (id === 'snapchat' ? artifact?.expandedBytes : null) ?? artifact?.bytes ?? null,
        sameSource: !!sourceHash && sourceHash === previous?.sourceHash, sameOptions,
      };
    });
  });
  return { settings: configured, items, total: items.length };
}
function sourceSizes(folder) {
  const media = [];
  let bytes = 0;
  for (const relative of walk(folder)) {
    if (!/\.(?:webp|png|jpe?g|gif|mp3|wav|aac|ogg|mp4|webm|ttf|otf|woff2?|glb|gltf|fbx|atlas)$/i.test(relative)) continue;
    const size = fs.lstatSync(path.join(folder, relative)).size;
    media.push({ path: relative, bytes: size });
    bytes += size;
  }
  return { count: media.length, bytes, largest: media.sort((a, b) => b.bytes - a.bytes).slice(0, 10) };
}
function detail(data, projectId, jobId, artifactId) {
  const job = records(data, projectId).find((row) => row.id === jobId);
  assert(job, '没有找到当前项目的导出记录', 404);
  const { meta, data: bytes } = getFile(job, artifactId);
  const channel = deliveryChannels.find((row) => row.id === (meta.channel || meta.id));
  assert(channel, '不支持的渠道', 404);
  const report = checkPackage(bytes, channel, meta, job.settings, job.report);
  return {
    buildId: job.id, workspaceId: job.projectId, channel: channel.id, artifactId: meta.id,
    engine: 'cocos', buildChain: 'devkit', format: meta.format, sizeBytes: bytes.length,
    sizeLimitBytes: channel.sizeLimitBytes, sourceHash: job.sourceHash,
    summary: report.summary, report,
  };
}

// Mirror hierarchicalBatchDownload locally. A large batch can contain over
// 100 binary files, so stream one verified artifact at a time in ZIP STORE mode.
async function downloadBatch(res, data, projectId, jobId) {
  const job = records(data, projectId).find((row) => row.id === jobId);
  assert(job?.status === 'success' && job.artifacts?.length, '此批次尚无可下载的产物', 404);
  const length = job.artifacts.reduce((size, item) => size + item.bytes + 1024, 0);
  assert(length < 0xfff00000, '批次超过 ZIP32 限制，请按版本分别下载。', 413);
  const first = getFile(job, job.artifacts[0].id);
  const label = job.settings.buildName?.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 32) || 'batch-export';
  let waiting = false;
  const zip = new Zip((error, bytes, final) => {
    if (error) throw error;
    if (final) res.end(bytes);
    else if (!res.write(bytes)) waiting = true;
  });
  res.writeHead(200, {
    'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'attachment; filename="' + label + '_' + job.id + '.zip"',
  });
  const append = (name, bytes) => {
    const file = new ZipPassThrough(name);
    zip.add(file);
    file.push(bytes, true);
  };
  try {
    for (const [index, item] of job.artifacts.entries()) {
      if (res.destroyed) return;
      const file = index === 0 ? first : getFile(job, item.id);
      const version = item.redirectVersion || 'FULL';
      assert(/^[A-Z0-9]{1,16}$/.test(version), '无效导出版本');
      append(version + '/' + item.filename, file.data);
      if (waiting) {
        waiting = false;
        const controller = new AbortController();
        const close = () => controller.abort();
        res.once('close', close);
        try { await once(res, 'drain', { signal: controller.signal }); }
        finally { res.off('close', close); }
      }
    }
    append('checks.json', Buffer.from(JSON.stringify({
      id: job.id, sourceHash: job.sourceHash, settings: job.settings, artifacts: job.artifacts,
      ...(job.partial ? { partial: true, failures: job.failures } : {}), tracking: job.report,
    }, null, 2)));
    zip.end();
  } catch (error) {
    zip.terminate();
    if (!res.destroyed) res.destroy(error);
  }
}

async function handle({ req, res, url, op, project, dir, body, json, download, data, refresh }) {
  const get = req.method === 'GET';
  const post = req.method === 'POST';
  if (get && op === 'catalog') return json(catalog());
  if (get && op === 'batch') return downloadBatch(res, data, project.id, url.searchParams.get('jobId'));
  if (post && op === 'plan') {
    const opts = await body();
    const result = plan(data, project.id, opts, project.sourceHash || refresh?.()?.sourceHash);
    if (dir) result.assets = sourceSizes(dir);
    return json(result);
  }
  if ((get && ['detail', 'report'].includes(op)) || (post && op === 'validate')) {
    const query = post ? await body() : Object.fromEntries(url.searchParams);
    assert(query && typeof query === 'object', '请指定构建和产物');
    const result = detail(data, project.id, query.jobId || query.buildId, query.artifactId || query.channel);
    if (op === 'report') {
      return download('delivery-' + result.buildId + '-' + result.artifactId + '.json',
        Buffer.from(JSON.stringify(result, null, 2)));
    }
    return json(result);
  }
  throw new AppError('没有这个交付操作', 404);
}
module.exports = { handle, catalog, plan, detail };
