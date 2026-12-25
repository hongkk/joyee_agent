'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

const sandbox = path.resolve(__dirname, '../.local/runtime');
fs.mkdirSync(sandbox, { recursive: true });
const home = fs.mkdtempSync(path.join(sandbox, 'test-'));
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
const runtime = require('../server/runtime.cjs');
const P = require('../server/project.cjs');
const { logPath } = require('../server/jobs.cjs');
const { readProjectFile } = require('../server/workfiles.cjs');
assert.equal(home, P.home);
const db = P.initialize();
const p = P.makeProject('运行控制测试', 'jelly'), other = P.makeProject('范围控制', 'starter');
const script = 'assets/scripts/game/JellyBoard.ts';
const dir = P.dirOf(p.id), initial = P.snapshot(dir);
db.projects.push(p, other);

// Test-only records exercise listing, log redaction and project scoping. These
// intentionally failed fixtures are not presented as a build or recording pass.
const job = {
  id: P.shortId(), projectId: p.id, created: Date.now(), started: Date.now(), ended: Date.now(),
  mode: 'export', status: 'failed', stage: '导出失败', error: '测试夹具', settings: p.settings,
  sourceHash: initial, artifacts: [], previews: [],
};
db.jobs.push(job);
fs.mkdirSync(P.buildDir(job.id));
fs.writeFileSync(logPath(job), '开始测试\napi_key=placeholder-for-redaction\n结束测试');
P.jsonWrite(P.stateFile, db);
const runId = P.shortId();
const reportDir = path.join(home, 'playtest', p.id, runId);
fs.mkdirSync(reportDir, { recursive: true });
const reportPath = path.join(reportDir, 'report.json');
P.jsonWrite(reportPath, {
  id: runId, projectId: p.id, created: Date.now(), jobId: job.id, status: 'failed',
  mode: 'record', channel: 'applovin', error: '测试夹具', steps: { passed: 1, total: 2 },
  trace: [{ step: 1, action: 'tap', passed: true }, { step: 2, action: 'assert', passed: false, error: '测试夹具' }],
});

const controlled = {
  status: () => ({ installed: true, authenticated: true, models: [] }),
  async inspect() {}, release() {}, stop() {},
  async run() { return { text: JSON.stringify({ answer: '', question: '继续检查吗？' }) }; },
};
let server, base;
test.before(async () => {
  server = createStudio({ demo: false, agentOptions: { runtime: controlled } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/projects/';
});
test.after(async () => {
  if (server?.listening) {
    const done = once(server, 'close');
    server.stop();
    await done;
  }
  assert.equal(path.dirname(home), sandbox);
  assert.match(path.basename(home), /^test-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(home).isSymbolicLink(), false);
  fs.rmSync(home, { recursive: true, maxRetries: 3 });
});
async function api(route, body, status = 200, id = p.id) {
  const response = await fetch(base + id + '/' + route, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, route + ' ' + (result.error || ''));
  return result;
}
const command = (command, cwd = '', status = 200) => api('runtime/command', { command, cwd }, status);

test('本地桌面读取工程目录、真实工具版本、预览状态与项目边界', async () => {
  const data = await api('runtime/state');
  assert.equal(data.project.name, p.name);
  assert.equal(data.project.directory, dir);
  assert.equal(data.project.sourceHash, initial);
  assert.equal(data.project.fileCount, P.walk(dir).length);
  assert.ok(data.files.some(e => e.path === script));
  assert.ok(data.files.every(e => !Object.hasOwn(e, 'content')));
  assert.equal(data.environment.node, process.versions.node);
  assert.equal(data.preview, null);
  assert.equal(data.busy, false);
  const second = await api('runtime/state', undefined, 200, other.id);
  assert.equal(second.project.name, other.name);
  assert.equal(second.files.some(e => e.path === script), false);
  assert.equal((await api('runtime/tasks', undefined, 200, other.id)).items.length, 0);
  // The first channel may be missing or have changed on disk. In that case
  // only serve a channel that still matches the stored digest and source.
  const render = Buffer.from('<!doctype html><title>预览完整性测试</title>');
  const record = { ...job, status: 'success', mode: 'preview', previews: [
    { id: 'applovin', filename: 'a.html', sha256: P.sha(render) },
    { id: 'mintegral', filename: 'b.html', sha256: P.sha(render) },
  ] };
  const getState = () => runtime.handle({
    project: { ...p, previewId: job.id }, dir, req: { method: 'GET' }, op: 'state', json: v => v,
    data: { jobs: [record] }, busy: () => false,
  });
  assert.match((await getState()).preview.issue, /缺失/);
  const folder = path.join(P.buildDir(job.id), 'preview');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.html'), '已变更', { flag: 'wx' });
  assert.match((await getState()).preview.issue, /校验失败/);
  fs.writeFileSync(path.join(folder, 'b.html'), render, { flag: 'wx' });
  assert.deepEqual((await getState()).preview, { id: job.id, channel: 'mintegral', current: true });
  record.sourceHash = 'changed';
  assert.equal((await getState()).preview.current, false);
  record.projectId = other.id;
  assert.equal((await getState()).preview, null);
});

test('受控终端切换目录、列文件、检索与读取文本，拒绝任意进程或工程外路径', async () => {
  assert.match((await command('help')).output, /build preview/);
  assert.match((await command('status')).output, new RegExp(initial));
  assert.match((await command('doctor')).output, /Cocos CLI/);
  assert.match((await command('ls')).output, /assets\//);
  const { cwd } = await command('cd assets/scripts/game');
  assert.equal(cwd, 'assets/scripts/game');
  assert.equal((await command('pwd', cwd)).output, '/' + cwd);
  assert.equal((await command('cd ..', cwd)).cwd, 'assets/scripts');
  assert.equal((await command('cd /', cwd)).cwd, '');
  assert.match((await command('tree', cwd)).output, /JellyBoard.ts/);
  const text = await command('cat "JellyBoard.ts"', cwd);
  assert.match(text.output, /GOAL = 28/);
  assert.equal(text.link.detail.path, script);
  assert.match((await command('find GOAL = 28')).output, /JellyBoard.ts:/);
  assert.equal((await command('clear')).clear, true);
  for (const raw of ['unknown', 'ls && pwd', 'cat text > file', 'build release', 'git push', 'help\nstatus']) {
    await command(raw, '', 400);
  }
  await command('cd ..', '', 403);
  await command('cat ../README.md', '', 403);
  await command('cat assets/.env', '', 400);
  await command('cat missing.txt', cwd, 404);
  await command('cd assets/missing', '', 404);
  await api('runtime/command', { command: 'cat ' + script }, 404, other.id);
  assert.equal(P.snapshot(dir), initial);
});

test('任务面板汇集导出、会话、录制和素材，日志脱敏、详情及停止受工程约束', async () => {
  const media = await api('media/local', { kind: 'image', prompt: '测试输入', error: '离线生成器不可用' });
  const launched = await api('agent/turn', { mode: 'read', message: '需要澄清的测试请求' }, 202);
  const id = launched.sessions[0].turns[0].id;
  let tasks, turn;
  for (let n = 0; n < 80; n++) {
    tasks = await api('runtime/tasks');
    turn = tasks.items.find(item => item.itemId === id);
    if (turn?.status === 'approval') break;
    await wait(25);
  }
  assert.deepEqual(tasks.warnings, []);
  assert.equal(tasks.items.length, 4);
  assert.equal(tasks.items[0].status, 'approval');
  assert.equal(turn.active, true);
  assert.ok(tasks.items.some(item => item.source === 'media' && item.itemId === media.task.id));
  const item = await api('runtime/task?id=build:' + job.id);
  assert.match(item.output, /已隐藏/);
  assert.doesNotMatch(item.output, /placeholder-for-redaction/);
  assert.equal(item.item.mode, 'export');
  const report = await api('runtime/task?id=playtest:' + runId);
  assert.equal(report.item.record, true);
  assert.equal(report.events.length, 2);
  assert.equal(report.events[0].status, 'completed');
  assert.equal(report.events[1].status, 'failed');
  const original = P.readJSON(reportPath);
  P.jsonWrite(reportPath, { ...original, trace: [], dryRun: { ok: false, trace: [
    { step: 5, action: 'wait', passed: true }, { step: 6, action: 'assert', passed: false, error: '预跑失败' },
  ] } });
  const preliminary = await api('runtime/task?id=playtest:' + runId);
  assert.equal(preliminary.events[1].title, '步骤 6 · assert');
  assert.equal(preliminary.events[1].status, 'failed');
  assert.equal(preliminary.events[1].detail, '预跑失败');
  P.jsonWrite(reportPath, { ...original, trace: [{ action: 'assert', ok: false }] });
  assert.equal((await api('runtime/task?id=playtest:' + runId)).events[0].status, 'failed');
  P.jsonWrite(reportPath, original);
  assert.match((await command('tasks')).output, /试玩录制/);
  assert.match((await command('log')).output, /结束测试/);
  await api('runtime/task?id=turn:' + id, undefined, 404, other.id);
  await api('runtime/command', { command: 'log ' + job.id }, 404, other.id);
  await api('runtime/cancel', { id: turn.id }, 404, other.id);
  await api('runtime/cancel', { id: item.item.id }, 409);
  await command('build preview', '', 409);
  const cancelled = await api('runtime/cancel', { id: turn.id });
  assert.equal(cancelled.requested, true);
  for (let n = 0; n < 60; n++) {
    turn = (await api('runtime/task?id=turn:' + id)).item;
    if (!turn.active) break;
    await wait(20);
  }
  assert.equal(turn.status, 'cancelled');
  await api('runtime/cancel', { id: turn.id }, 409);
  assert.equal(P.snapshot(dir), initial);
});

test('终端只允许预览和导出两种队列参数，不透传额外配置或命令', async () => {
  const calls = [];
  const invoke = command => runtime.handle({
    project: p, dir, req: { method: 'POST' }, op: 'command', json: value => value,
    body: async () => ({ command, settings: { channels: ['unrelated'] }, projectId: other.id }),
    busy: () => false, queue: {
      enqueue(...args) { calls.push(args); return { id: P.shortId() }; },
    },
  });
  assert.equal((await invoke('build preview')).link.view, 'tasks');
  assert.equal((await invoke('build export')).link.view, 'tasks');
  await assert.rejects(invoke('build preview other'), { status: 400 });
  assert.deepEqual(calls, [[p, 'preview'], [p, 'export']]);
  assert.equal(P.snapshot(dir), initial);
});

test('终端版本诊断读自动建库后的真实 Git 状态、历史与改动', async t => {
  const status = await command('git status');
  assert.equal(status.link.view, 'git');
  const git = await api('workfiles/git/status');
  if (!git.available) { t.diagnostic('Git 不可用，已验证降级入口'); return; }
  assert.equal(git.initialized,true);
  assert.match(status.output, /工作区干净/);
  assert(status.output.includes(git.head.slice(0,10)));
  const init = await api('workfiles/git/init', {});
  assert.equal(init.head,git.head);
  assert.match((await command('git status')).output, /工作区干净/);
  assert.match((await command('git log')).output, new RegExp(init.head.slice(0, 7)));
  const before = readProjectFile(p.id, script);
  const updated = await api('workfiles/write', {
    path: script, content: before.content.replace('GOAL = 28,', 'GOAL = 35,'), etag: before.etag,
  });
  assert.match((await command('git diff ' + script)).output, /GOAL = 35/);
  await api('workfiles/write', { path: script, content: before.content, etag: updated.etag });
  assert.equal(P.snapshot(dir), initial);
});
