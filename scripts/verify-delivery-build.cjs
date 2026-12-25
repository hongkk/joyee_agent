'use strict';
// Usage: node scripts/verify-delivery-build.cjs [--cached=browser-XXXXXX] [--plain] [--variants]
// A fresh home is always made inside .local/delivery. A cache import copies
// only the existing jelly fixture and matching engine output, never studio jobs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '.local');
const staging = path.join(root, 'delivery');
fs.mkdirSync(staging, { recursive: true });
process.env.PLAYCRAFT_HOME = fs.mkdtempSync(path.join(staging, 'run-'));
const p = require('../server/project.cjs');
const { engineKey, webDigest } = require('../server/engine.cjs');
const { build, getFile } = require('../server/pack.cjs');
const { checkPackage } = require('../server/delivery-checks.cjs');
const { versions } = require('../server/delivery-channels.cjs');
const cacheOption = process.argv.find((arg) => arg.startsWith('--cached='));
function seed() {
  if (!cacheOption) return p.makeProject('导出验收', 'jelly');
  const requested = cacheOption.slice('--cached='.length);
  assert(/^(browser-[\w-]+|delivery\/run-[\w-]+)$/.test(requested), '仅接受 .local 下的隔离测试缓存');
  const old = fs.realpathSync(path.join(root, requested));
  assert(old.startsWith(fs.realpathSync(root) + path.sep));
  const prior = p.readJSON(path.join(old, 'studio.json')).projects.find((proj) => proj.kind === 'jelly');
  const folder = p.dirOf(prior.id);
  const hash = p.snapshot(path.join(old, 'projects', prior.id), folder);
  const key = engineKey(hash, p.findCLI());
  const entry = p.readJSON(path.join(old, '.cache', key + '.json'));
  assert.equal(entry.sourceHash, hash);
  assert(/^engine-[\w-]+$/.test(entry.dir));
  const dest = path.join(p.cache, entry.dir);
  const src = path.join(old, '.cache', entry.dir);
  assert.equal(webDigest(src), entry.webHash);
  p.snapshot(src, dest);
  fs.cpSync(path.join(src, 'build', 'web-mobile'), path.join(dest, 'build', 'web-mobile'), { recursive: true });
  assert.equal(webDigest(dest), entry.webHash);
  p.jsonWrite(path.join(p.cache, key + '.json'), entry);
  return { id: prior.id, name: '导出验收', kind: 'jelly', created: Date.now(), settings: p.settings(), previewId: null };
}
const channels = process.argv.find((a) => a.startsWith('--channels='))?.slice(11).split(',') ||
  p.deliveryChannels.map((c) => c.id);
const settings = p.settings({
  channels, compress: !process.argv.includes('--plain'),
  obfuscate: process.argv.includes('--obfuscate'),
  ...(process.argv.includes('--optimize') ? {
    compressImages: true, imageQuality: 75, convertToWebP: true, jsMinify: true, cssMinify: true,
  } : {}),
  ...(process.argv.includes('--variants') ? {
    redirectSelection: { clicks: [1, 2], shots: [1], seconds: [1], redirect: true },
  } : process.argv.includes('--batch') ? {
    redirectSelection: { clicks: [1, 2, 3, 4, 5], shots: [], seconds: [30], redirect: true },
  } : {}),
});
async function main() {
  console.log('HOME', p.home);
  const data = p.initialize();
  const project = seed();
  const job = {
    projectId: project.id, id: p.shortId(), mode: 'export', settings,
    hasSource: true, status: 'running', created: Date.now(), started: Date.now(),
  };
  const dir = p.buildDir(job.id);
  fs.mkdirSync(dir);
  job.sourceHash = p.snapshot(p.dirOf(project.id), path.join(dir, 'source'));
  data.jobs.push(job);
  data.projects.push(project);
  p.jsonWrite(p.stateFile, data);
  const result = await build(job, {
    log(message) {
      fs.appendFileSync(path.join(dir, 'build.log'), message + '\n');
      if (!cacheOption || !message.includes('模块存在')) console.log(message);
    },
    progress(stage) {
      if (cacheOption) assert.notEqual(stage, '准备独立构建目录', '隔离缓存校验未通过，停止以免误触发编译');
    },
    tracking(report) { job.report = report; },
  });
  assert.equal(result.reused, !!cacheOption);
  assert.equal(result.sourceHash, p.snapshot(path.join(dir, 'source')));
  assert.equal(result.artifacts.length, settings.channels.length * versions(settings.redirectSelection).length);
  assert.equal(new Set(result.artifacts.map((item) => item.filename)).size, result.artifacts.length);
  Object.assign(job, result, { ended: Date.now(), progress: 100, stage: '导出完成', status: 'success' });
  project.previewId = job.id;
  project.settings = settings;
  p.jsonWrite(p.stateFile, data);
  const reports = [];
  for (const item of job.artifacts) {
    const { data: bytes } = getFile(job, item.id);
    const row = p.deliveryChannels.find((c) => c.id === item.channel);
    const report = checkPackage(bytes, row, item, settings, job.report);
    assert.deepEqual(report.summary, item.summary);
    reports.push(report);
    console.log(item.id, item.bytes, item.summary.status, report.results.filter((x) => x.status === 'fail').map((x) => x.ruleId).join(','));
  }
  p.jsonWrite(path.join(p.home, 'reports.json'), reports);
  console.log('Verified', result.artifacts.length, 'packages, snapshot and manifest', p.home, job.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
