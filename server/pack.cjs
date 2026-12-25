'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { mergeWebMobile } = require('@playcraft/devkit/core/engines/cocos/merge');
const { emitChannel } = require('@playcraft/devkit/core/artifacts/emit');
const { settings, sha, assert, dirOf, buildDir, jsonWrite, snapshot } = require('./project.cjs');
const { compile, webDest, folders } = require('./engine.cjs');
const { deliveryChannels, itemId, versions } = require('./delivery-channels.cjs');
const { checkPackage } = require('./delivery-checks.cjs');
const { optimize } = require('./delivery-optimize.cjs');
const { entries, unpack, variantWriter, restoreAdikteevPage } = require('./delivery-variants.cjs');

const demoLinks = {
  android: 'https://play.google.com/store/apps/details?id=com.example.app',
  ios: 'https://apps.apple.com/app/id0000000000',
};
function inspect(file, c, compressed, options, version = { id: 'FULL' }, tracking) {
  const data = fs.readFileSync(file),
    format = path.extname(file).slice(1);
  assert(format === c.format, '渠道输出格式异常 ' + c.name);
  const channel = deliveryChannels.find((ch) => ch.id === c.id);
  assert(channel, '未知渠道');
  const meta = {
    id: itemId(c.id, version), channel: c.id, filename: path.basename(file), format,
    redirectVersion: version.id, compressed, bytes: data.length,
    sizeLimitBytes: channel.sizeLimitBytes,
    ...(c.id === 'adikteev' && !compressed ? { adapter: 'local-cocos-dom' } : {}),
  };
  const { checks, summary, artifact } = checkPackage(data, channel, meta, options, tracking);
  const missed = Object.keys(checks).filter((k) => !checks[k]);
  assert(!missed.length, c.name + ' 未通过成品检查 ' + missed.join('、'));
  return { ...meta, sha256: artifact.sha256, expandedBytes: artifact.expandedBytes, checks, summary };
}
async function output(templateHtml, themePayload, job, channel, outDir, compressed) {
  const s = job.settings;
  const label = s.buildName?.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  const buildOptions = {
    engine: 'cocos',
    network: channel.devkitId,
    protocol: channel.protocol,
    playcraftOrientationValue: 'both',
    app: 'Playable',
    filename: (label ? label + '_' : '') + 'pc_' + job.projectId.slice(0, 6) +
      '_v' + s.version.replaceAll('.', '_') + '_{network}',
    isChannelFold2Zip: false,
    dev: false,
    name: 'game-' + job.projectId,
    language: 'zh',
    version: s.version,
    adNetworkNames: {},
    googlePlayUrl: s.android || demoLinks.android,
    appStoreUrl: s.ios || demoLinks.ios,
    fflateCompression: compressed,
  };
  const args = { templateHtml, buildOptions, themePayload, themeConfig: folders, outDir };
  const file = await emitChannel(args);
  if (channel.id === 'adikteev' && !compressed) restoreAdikteevPage(file, args);
  return file;
}
// Keep independently produced artifacts if another channel or variant fails.
// A common compilation failure is handled by the worker before we reach here.
async function collectOutputs(channels, variants, prepare, log, progress, requireOutput = true) {
  const artifacts = [];
  const failures = [];
  const fail = (channel, version, cause) => {
    if (['ENOSPC', 'ENOMEM'].includes(cause?.code)) throw cause;
    const error = String(cause?.message || cause || '打包失败').slice(0, 650);
    failures.push({ id: itemId(channel.id, version), channel: channel.id, redirectVersion: version.id, error });
    log(channel.name + ' · ' + version.id + ' · 导出失败 · ' + error);
  };
  for (const channel of channels) {
    let produce;
    try {
      produce = await prepare(channel);
    } catch (error) {
      for (const version of variants) {
        progress(channel, version);
        fail(channel, version, error);
      }
      continue;
    }
    for (const version of variants) {
      progress(channel, version);
      try {
        const item = produce(version);
        artifacts.push(item);
      } catch (error) {
        fail(channel, version, error);
      }
    }
  }
  if (requireOutput && failures.length && !artifacts.length) {
    throw new Error('本次没有可用产物 · ' + failures[0].channel + ' · ' + failures[0].error);
  }
  return { artifacts, ...(failures.length ? { partial: true, failures } : {}) };
}
async function build(job, hooks) {
  const dir = buildDir(job.id);
  const source = job.hasSource ? path.join(dir, 'source') : dirOf(job.projectId);
  const { progress, log } = hooks;
  job = { ...job, settings: settings(job.settings) };
  const compiled = await compile(source, {
    ...hooks, force: job.mode === 'preview', expectedHash: job.hasSource ? job.sourceHash : undefined,
  });
  const { src, sourceHash, reused, payload, report } = compiled;
  const old = process.cwd();
  const result = { sourceHash, reused, artifacts: [], previews: [] };
  const exported = job.mode === 'export';
  const merged = path.join(dir, 'merged.html');
  try {
    process.chdir(src);
    progress('合并场景与引擎', 65);
    const { resMapper } = await mergeWebMobile(webDest(src), merged, {
      isZip: false,
      enableSplash: false,
      obfuscateLevel: exported && job.settings.obfuscate ? 2 : 0,
    });
    const originalHtml = fs.readFileSync(merged, 'utf8');
    const { html, theme, summary } = await optimize(originalHtml, resMapper, payload, exported ? job.settings : {}, log);
    if (exported) result.optimization = summary;
    log('已内嵌 web-mobile 资源 · ' + Math.round(Buffer.byteLength(html) / 1024) + ' KB');
    const channels = exported ? job.settings.channels.map((id) => deliveryChannels.find((c) => c.id === id)) : [];
    const secondary = deliveryChannels.filter(
      (c) => ['applovin', 'mintegral'].includes(c.id) && !channels.includes(c)
    );
    const variants = versions(job.settings.redirectSelection);
    const count = channels.length * variants.length + secondary.length;
    let i = 0;
    if (exported) {
      log(channels.length + ' 个渠道 × ' + variants.length + ' 个版本 · 本机 Cocos / Devkit');
      if (!job.settings.android || !job.settings.ios) log('提示：未填写的商店链接使用示例值。');
      if (variants.length > 1) log('条件版本由本机注入，跳转策略需要各渠道独立复核。');
    }
    const prepare = (target) => async (c) => {
      const compressed = !!(target && job.settings.compress);
      progress((target ? '打包 ' : '生成试玩 ') + c.name, 70 + Math.round((i / count) * 26));
      const file = await output(
        html,
        theme,
        job,
        c,
        path.join(dir, target ? 'files' : 'preview'),
        compressed
      );
      const write = target && variants.length > 1 ? variantWriter(file, c, compressed) : null;
      return (version) => {
        const produced = version.redirect ? write(version) : file;
        const item = inspect(produced, c, compressed, job.settings, version, report);
        log(c.name + ' · ' + version.id + ' · ' + item.format.toUpperCase() + ' · ' +
          Math.round(item.bytes / 1024) + ' KB · 渠道、协议、SDK 和埋点模块存在' +
          (target ? ' · 校验 ' + item.summary.errorCount + ' 项失败，' + item.summary.warningCount + ' 项警告' : ''));
        return item;
      };
    };
    const tick = (channel, version) => progress(channel.name + ' · ' + version.id, 70 + Math.round((i++ / count) * 26));
    if (exported) Object.assign(result, await collectOutputs(channels, variants, prepare(true), log, tick));
    const preview = await collectOutputs(secondary, [variants[0]], prepare(false), log, tick, !exported);
    result.previews = preview.artifacts;
    if (preview.partial) {
      if (!exported) throw new Error('试玩产物不完整 · ' + preview.failures[0].error);
      result.previewFailures = preview.failures;
    }
    progress('核对构建产物', 98);
    if (snapshot(dirOf(job.projectId)) !== sourceHash) log('编译过程中源文件已更改，请重新编译以查看最新修改。');
    jsonWrite(path.join(dir, 'manifest.json'), {
      ...result,
      projectId: job.projectId,
      jobId: job.id,
      mode: job.mode,
      created: Date.now(),
      settings: job.settings,
    });
    return result;
  } finally {
    process.chdir(old);
    if (fs.existsSync(merged)) fs.unlinkSync(merged);
  }
}
function getFile(job, id, preview = false) {
  const item = job.artifacts?.find((x) => x.id === id);
  const chosen = item || (preview && job.previews?.find((x) => x.id === id));
  assert(
    job.status === 'success' && chosen && /^[a-zA-Z0-9_.-]+\.(?:zip|html)$/i.test(chosen.filename),
    '找不到此构建产物',
    404
  );
  const file = path.join(buildDir(job.id), item ? 'files' : 'preview', chosen.filename);
  assert(fs.existsSync(file), '成品已从磁盘移除，请重新构建。', 404);
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && stat.nlink === 1 && !fs.lstatSync(path.dirname(file)).isSymbolicLink(),
    '成品文件无效或含链接，请重新构建。', 409);
  const data = fs.readFileSync(file);
  assert(sha(data) === chosen.sha256, '成品已被更改，请重新构建后再试。', 409);
  return { meta: chosen, data };
}
module.exports = { build, getFile, entries, unpack, inspect, demoLinks, collectOutputs };
