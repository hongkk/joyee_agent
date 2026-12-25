'use strict';
// Pass scratch run basenames only. No source paths, account information,
// mobile URLs, full logs or project contents go into the published evidence.
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { deliveryChannels } = require('../server/delivery-channels.cjs');
const root = path.resolve(__dirname, '..');
const stage = path.join(root, '.local', 'delivery');
const dest = path.join(root, 'docs', 'evidence', 'delivery');
const args = Object.fromEntries(process.argv.slice(2).map((value) => value.split('=')));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function folder(name) {
  assert(/^(?:run|ui)-[A-Za-z0-9_-]+$/.test(args[name]), '缺少独立测试目录 ' + name);
  const dir = fs.realpathSync(path.join(stage, args[name]));
  assert(dir.startsWith(fs.realpathSync(stage) + path.sep));
  return dir;
}
const check = (name, mode, count) => {
  const dir = folder(name);
  const state = read(path.join(dir, 'studio.json'));
  const job = state.jobs[0];
  assert.equal(job.artifacts.length, count);
  const reports = read(path.join(dir, 'reports.json'));
  assert.equal(reports.length, count);
  const checks = read(path.join(dir, mode, 'checks.json'));
  assert.equal(checks.length, count);
  const retries = name === 'batch' && fs.existsSync(path.join(dir, mode, 'filtered.json'))
    ? read(path.join(dir, mode, 'filtered.json')) : [];
  const modeChecks = new Map(checks.map((c) => [c.id, c]));
  for (const c of retries) {
    assert(modeChecks.has(c.id));
    modeChecks.set(c.id, c);
  }
  const results = job.artifacts.map((item, i) => {
    const row = modeChecks.get(item.id);
    assert.equal(reports[i].artifact.sha256, item.sha256);
    assert.equal(reports[i].summary.errorCount, 0);
    assert.equal(row.sha256, item.sha256);
    assert.equal(row.pass, true, name + ' ' + item.id);
    assert(row.init && row.board);
    assert(!row.blocked.some((url) => url.endsWith('/assets/logo.webp')), item.id + ' 缺失加载图');
    assert.deepEqual(row.errors, []);
    assert(item.redirectVersion === 'FULL' ? row.interaction : row.installIntercepted || row.autoBlocked);
    const file = path.join(dir, 'builds', job.id, 'files', item.filename);
    const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(item.sha256, digest);
    return {
      id: item.id, format: item.format, bytes: item.bytes, digest: digest.slice(0, 16),
      result: row.autoBlocked ? 'auto-blocked' : row.firstTapProtected ? 'protected-first-tap-then-install'
        : row.installIntercepted ? 'install-intercepted' : 'gameplay',
      ...(row.events?.length ? { events: row.events } : {}),
    };
  });
  return {
    ...(name === 'batch' ? { sourceTracking: {
      scripts: job.report.stats.scannedFiles, required: job.report.methods.filter((m) => m.required)
        .map((m) => ({ method: m.method, found: m.found })),
    }, realPlatformIngestion: 'not-tested' } : {}),
    mode, compressed: job.settings.compress, obfuscated: job.settings.obfuscate,
    optimization: job.optimization || null, generated: count, staticallyChecked: count,
    initialRuntimePassed: checks.filter((x) => x.pass).length, firstFailures: checks.filter((x) => !x.pass).map((x) => x.id),
    ...(retries.length ? { rerunCount: retries.length, rerunPassed: retries.filter((x) => x.pass).length,
      rerunChannels: [...new Set(retries.map((x) => x.id.split('-')[0]))] } : {}),
    finalRuntimePassed: results.length,
    ...(name === 'batch' || name === 'mixed' ? { results } : {
      channels: Object.fromEntries(results.map((x) => [x.id, { bytes: x.bytes, digest: x.digest }])),
    }),
  };
};
const raw = Object.fromEntries(['compressed', 'plain', 'obfuscated', 'optimized'].map((name) => [name, check(name, 'raw', 14)]));
const mixedJob = read(path.join(folder('mixed'), 'studio.json')).jobs[0];
assert([3, 14].includes(mixedJob.settings.channels.length));
const mixed = check('mixed', 'preview', mixedJob.settings.channels.length * 6);
assert.equal(new Set(mixed.results.map((x) => x.id.split('-')[0])).size, mixedJob.settings.channels.length);
const batch = check('batch', 'preview', 112);
// Verify the same files a second time with no preview bridge or injected host.
// This is a cross-check of gameplay and the first press. Conditional routing
// (timers and end-of-game included) is exercised by the preview suite above.
const rawBatch = read(path.join(folder('batch'), 'raw', 'checks.json'));
const rawResults = new Map(rawBatch.map((row) => [row.id, row]));
const originals = read(path.join(folder('batch'), 'studio.json')).jobs[0].artifacts;
assert.equal(rawBatch.length, originals.length);
assert.equal(rawResults.size, originals.length);
for (const artifact of originals) {
  const row = rawResults.get(artifact.id);
  assert(row && row.pass && row.init && row.board && row.interaction, '原始文件未通过 ' + artifact.id);
  assert(!row.blocked.some((url) => url.endsWith('/assets/logo.webp')), artifact.id + ' 缺失加载图');
  assert.deepEqual(row.errors, []);
  assert.equal(row.sha256, artifact.sha256);
  const outcome = batch.results.find((x) => x.id === artifact.id);
  outcome.rawFirstTap = row.sdkInstallRequested ? 'sdk-install-request' : 'gameplay';
}
batch.rawFirstTap = {
  count: rawBatch.length, passed: rawBatch.filter((x) => x.pass).length,
  sdkInstallRequested: rawBatch.filter((x) => x.sdkInstallRequested).length,
  blockedPopups: rawBatch.filter((x) => x.console?.some((msg) => msg.includes('Blocked opening'))).length,
  unexpectedConsoleErrors: rawBatch.filter((x) => x.console?.some((msg) => !msg.includes('Blocked opening'))).map((x) => x.id),
};
const ui = folder('ui');
const { steps, errors, comparisons, checkedJob } = read(path.join(ui, 'result.json'));
assert.deepEqual(errors, []);
for (const expected of ['112-artifact-archive', 'browser-download-batch-raw-report', 'cancel-from-record', 'restore-settings',
  'production-tabs-and-single-export'])
  assert(steps.includes(expected));
const uiJob = read(path.join(ui, 'studio.json')).jobs.find((j) => j.id === checkedJob);
const uiChecks = read(path.join(ui, 'preview/checks.json'));
assert.equal(uiChecks.length, 6);
for (const row of uiChecks) {
  assert(row.pass && (row.interaction || row.installIntercepted));
  assert(!row.blocked.some((url) => url.endsWith('/assets/logo.webp')), row.id + ' 缺失加载图');
  assert.equal(row.sha256, uiJob.artifacts.find((a) => a.id === row.id).sha256);
}
const result = {
  generatedAt: new Date().toISOString(),
  missingLogoRequests: 0,
  distinctChannelVersions: new Set([...batch.results, ...mixed.results, ...uiChecks].map((x) => x.id)).size,
  browserRuntimeCases: batch.generated + mixed.generated + uiChecks.length +
    Object.values(raw).reduce((n, suite) => n + suite.generated, 0),
  scope: 'Offline Cocos/Devkit fixture. Raw ZIP/HTML files and isolated previews. No ad platform or store contacted.',
  channels: deliveryChannels.map((c) => ({ id: c.id, format: c.format, protocol: c.protocol, sdkNetwork: c.network })),
  raw, mixed, batch, ui: { steps, errors, comparisons, playback: uiChecks.map((row) => row.id) },
};
fs.mkdirSync(dest, { recursive: true });
fs.writeFileSync(path.join(dest, 'results.json'), JSON.stringify(result, null, 2) + '\n');
// Only retain known test UI pages that contain no full logs, source paths or account metadata.
for (const image of ['delivery', 'batch', 'batch-mobile', 'confirm', 'spec-adikteev', 'records', 'records-light']) {
  fs.copyFileSync(path.join(ui, image + '.png'), path.join(dest, image + '.png'));
}
for (const image of ['delivery', 'batch']) {
  const ref = path.join(root, '.local', 'reference', image + '.jpg');
  if (fs.existsSync(ref)) fs.copyFileSync(ref, path.join(dest, image + '-reference.jpg'));
}
fs.copyFileSync(path.join(folder('compressed'), 'raw', 'applovin.png'), path.join(dest, 'jelly-raw.png'));
console.log('Saved verified metrics and screenshots. Batch', batch.finalRuntimePassed, '/', batch.generated);
