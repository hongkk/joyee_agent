'use strict';
// Local integration test. Only the model's responses are controlled. The HTTP
// server, file changes, checkpoints, Git, build workers and browser are real.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const parent = path.resolve(__dirname, '../.local/p0-git-qa');
fs.mkdirSync(parent, { recursive: true });
const dir = fs.mkdtempSync(path.join(parent, 'run-'));
process.env.PLAYCRAFT_HOME = path.join(dir, 'home');
const { createStudio } = require('../server/index.cjs');
const { open } = require('../server/git-local-repo.cjs');
const { home, snapshot, buildDir, sha } = require('../server/project.cjs');
const { openBrowser } = require('./browser.cjs');
const { verifyJelly } = require('./qa-jelly.cjs');
assert.equal(home, path.join(dir, 'home'));

const src = 'assets/scripts/game/JellyBoard.ts';
const edit = (before, after) => ({ path: src, before, after });
const omit = edit('sdk.playcraftRecordSuccess()', 'void 0 /* QA missing success */');
const target = edit('GOAL = 28,', 'GOAL = 35,');
const moves = edit('TURNS = 12;', 'TURNS = 15;');
const more = edit('TURNS = 15;', 'TURNS = 18;');
const result = { started: new Date(), model: 'controlled-patches', ports: [], checks: [], jobs: [], previews: [] };
const save = () => fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
function pass(name, details = {}) {
  result.checks.push({ name, ...details });
  save();
  console.log('通过', name);
}
let app, base, project, sessionId, browser;
let calls = 0;
const replies = [];
const runtime = {
  status() { return { installed: true, label: '受控测试补丁' }; },
  async inspect() { return this.status(); },
  release() {}, stop() {},
  async run({ key }) {
    calls++;
    assert.equal(key, project.id + '/' + sessionId);
    assert.ok(replies.length, '出现计划外的模型调用');
    const changes = replies.shift();
    return { text: JSON.stringify({ answer: '受控测试补丁', changes }) };
  },
};
async function start() {
  app = createStudio({ demo: false, agentOptions: { runtime } });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const { port } = app.address();
  assert.notEqual(port, 4380);
  base = 'http://127.0.0.1:' + port;
  result.ports.push(port);
  const initial = await state();
  assert.equal(initial.home, home);
  assert.ok(initial.environment.installed, '请检查本机 Cocos 和 PlayCraft 依赖');
  result.environment = initial.environment;
}
async function stop() {
  if (!app?.listening) return;
  const closed = once(app, 'close');
  app.stop();
  await closed;
}
async function api(route, body, expected) {
  const response = await fetch(base + route, {
    signal: AbortSignal.timeout(60000), redirect: 'error',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const value = await response.json();
  assert.ok(expected ? response.status === expected : response.ok, route + ' HTTP ' + response.status + ' ' + (value.error || ''));
  return value;
}
const state = () => api('/api/state');
const call = (op, ...args) => api('/api/projects/' + project.id + '/' + op, ...args);
const git = (op, ...args) => call('workfiles/git/' + op, ...args);
const agent = (op, ...args) => call('agent/' + op, ...args);
const turns = view => view.sessions.find(s => s.id === sessionId).turns;
const current = data => data.projects.find(p => p.id === project.id);
const points = async () => (await call('workfiles/checkpoints')).items;
const rollbackArgs = (commit, expectedHead) => ({ commit, expectedHead, expectedBranch: 'main' });
async function poll(label, test) {
  const end = Date.now() + 600000;
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    await wait(400);
  }
  throw Error('等待超时 ' + label);
}
async function turn(requestId, patches, expected = 'completed', mode = 'auto') {
  replies.push(...patches);
  const sent = await agent('turn', { sessionId, mode, requestId, message: '本地验收 ' + requestId }, 202);
  const id = turns(sent).at(-1).id;
  const finished = await poll(requestId, async () => {
    const t = turns(await agent('state')).find(v => v.id === id);
    if (t.status === 'approval') {
      assert.equal(mode, 'edit');
      assert.ok(t.proposedChanges.length > 0);
      assert.equal(snapshot(project.directory), t.beforeHash);
      await agent('respond', { sessionId, turnId: id, approvalId: t.approval.id, approved: expected !== 'cancelled' });
    }
    if (['completed', 'failed', 'cancelled'].includes(t.status)) return t;
  });
  if (finished.status !== expected) {
    const job = (await state()).jobs.find(j => j.id === finished.jobId);
    assert.fail(requestId + ' 期望 ' + expected + '，实际 ' + finished.status +
      ' ' + [finished.error, job?.error].filter(Boolean).join(' / '));
  }
  assert.equal(replies.length, 0, requestId + ' 未按预期执行补丁或修复');
  assert.equal(finished.requestId, requestId);
  return finished;
}
const history = [];
async function revision(kind, details = {}) {
  const status = await git('status');
  assert.ok(status.available && status.initialized);
  assert.equal(status.branch, 'main');
  assert.deepEqual(status.files, []);
  const { commits } = await git('log');
  const head = commits[0];
  assert.equal(status.head, head.id);
  assert.deepEqual(commits.slice(1).map(c => c.id), history);
  assert.deepEqual(head.parents, history.slice(0, 1));
  const expected = { kind, projectId: project.id, branch: 'main', ...details };
  for (const [name, value] of Object.entries(expected)) {
    assert.deepEqual(head.playcraft?.[name], value, 'Git 历史关联错误 ' + name);
  }
  // Query the actual object database independently of the API's projection.
  const repo = open(project.id);
  const native = args => repo.run(args).text().trim();
  assert.deepEqual(native(['rev-list', 'HEAD']).split('\n'), [head.id, ...history]);
  const original = fs.readFileSync(path.join(project.directory, src));
  assert.equal(sha(repo.run(['cat-file', 'blob', head.id + ':' + src]).data), sha(original));
  assert.equal(sha((await git('file?ref=' + head.id + '&path=' + encodeURIComponent(src))).content), sha(original));
  if (kind !== 'init') assert.equal(native(['diff-tree', '-r', '--name-only', '--no-commit-id', head.id]), src);
  history.unshift(head.id);
  result.history = commits;
  return { id: head.id, tree: native(['rev-parse', 'HEAD^{tree}']), hash: snapshot(project.directory) };
}
async function checkJob(id, status, commit, exact = true) {
  const job = await poll(id, async () => {
    const job = (await api('/api/state?brief')).jobs.find(j => j.id === id);
    if (job && !['queued', 'running'].includes(job.status)) return job;
  });
  assert.equal(job.status, status, job.error || id);
  assert.equal(job.projectId, project.id);
  assert.equal(job.sourceHash, snapshot(path.join(buildDir(id), 'source')));
  assert.equal(job.gitCommit, exact ? commit.id : undefined);
  if (exact) {
    assert.equal(job.gitBranch, 'main');
    assert.equal(job.sourceHash, commit.hash);
  } else assert.notEqual(job.sourceHash, commit.hash);
  const log = await (await fetch(base + '/api/jobs/' + id + '/log')).text();
  if (status === 'success') {
    assert.match(log, /Cocos CLI .*web-mobile/);
    assert.ok(job.previews.some(p => p.id === 'applovin'));
  } else {
    assert.match(job.error, /playcraftRecordSuccess|成功/);
    assert.equal((await fetch(base + '/api/jobs/' + id + '/view/applovin')).status, 404);
  }
  result.jobs.push({ id, status, commit: job.gitCommit, turnCommit: job.gitTurnCommit, turn: job.turnId,
    session: job.sessionId, sourceHash: job.sourceHash, error: job.error });
  return job;
}
async function edited(t, previous, statuses) {
  assert.equal(t.git?.status, 'committed', t.gitIssue || t.git?.message);
  assert.deepEqual(t.git.paths, [src]);
  assert.equal(t.activity.filter(a => a.type === 'git' && a.status === 'completed').length, 1);
  assert.equal(t.beforeHash, previous.hash);
  assert.equal(t.jobIds.length, statuses.length);
  assert.equal(t.jobIds.at(-1), t.jobId);
  const point = (await points()).find(p => p.id === t.checkpointId);
  assert.equal(point.sourceHash, previous.hash);
  assert.equal(point.turnId, t.id);
  assert.equal(point.sessionId, sessionId);
  const commit = await revision('turn', { sessionId, turnId: t.id, checkpointId: t.checkpointId, jobIds: t.jobIds, status: t.status });
  assert.equal(commit.id, t.git.id);
  assert.equal(commit.hash, t.afterHash);
  for (const [i, id] of t.jobIds.entries()) {
    const job = await checkJob(id, statuses[i], commit, id === t.jobId);
    assert.equal(job.sessionId, sessionId);
    assert.equal(job.turnId, t.id);
    assert.equal(job.gitTurnCommit, commit.id);
  }
  return { ...commit, job: t.jobId };
}
async function play(prefix, expected, goal, moves) {
  const data = await state();
  assert.equal(current(data).previewId, expected.job);
  const job = data.jobs.find(j => j.id === expected.job);
  assert.equal(job.sourceHash, expected.hash);
  assert.equal(job.gitCommit, expected.id);
  browser ??= await openBrowser();
  result.browser = browser.version();
  const page = await browser.newPage({ viewport: { width: 420, height: 860 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    const host = base + '/qa-preview';
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url === host) return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><iframe width="390" height="844" style="border:0" sandbox="allow-scripts" src="/api/jobs/' +
        expected.job + '/view/applovin"></iframe>' });
      return url.startsWith(base + '/') ? route.continue() : route.abort();
    });
    await page.goto(host);
    const hud = await verifyJelly(page, { goal, turns: moves, dir, prefix });
    assert.equal(hud.remaining, moves - 1);
    assert.deepEqual(errors, []);
    result.previews.push({ prefix, job: expected.job, goal: hud.goal, remaining: hud.remaining, events: hud.events });
  } finally { await page.close(); }
}
async function rollback(target, reused) {
  const before = snapshot(project.directory);
  const response = await git('rollback', rollbackArgs(target.id, history[0]));
  assert.equal(response.git.status, 'committed');
  assert.equal(response.reused, reused, response.warning);
  const saved = (await points()).find(p => p.id === response.undoId);
  assert.equal(saved.sourceHash, before);
  assert.ok(response.job, response.warning);
  const commit = await revision('rollback', { checkpointId: response.undoId, target: target.id, jobIds: [response.job.id] });
  assert.equal(commit.id, response.head);
  assert.equal(commit.id, response.git.id);
  assert.equal(commit.tree, target.tree);
  assert.equal(commit.hash, target.hash);
  if (reused) {
    assert.equal(response.job.id, target.job);
    assert.equal(response.job.gitCommit, target.id);
  } else await checkJob(response.job.id, 'success', commit);
  assert.equal(current(await state()).previewId, response.job.id);
  return { ...commit, job: response.job.id };
}

async function run() {
  console.log('隔离目录', dir);
  await start();
  const create = async kind => (await api('/api/projects', { name: 'Git 验收 ' + kind, kind, build: false }, 201)).project;
  project = await create('jelly');
  assert.equal(project.directory, path.join(home, 'projects', project.id));
  result.project = project.id;
  const init = await revision('init');
  const other = await create('starter');
  const otherGit = () => api('/api/projects/' + other.id + '/workfiles/git/status');
  const branch = await otherGit();
  assert.ok(branch.initialized && branch.head !== init.id);
  pass('两个工程各有独立初始提交', { other: other.id, head: init.id, otherHead: branch.head });

  sessionId = result.session = (await agent('new', { title: 'Git 回归' })).currentId;
  for (const args of [
    ['read', [[]], 'completed', 'read'],
    ['unchanged', [[edit(target.before, target.before)]]],
    ['decline', [[target]], 'cancelled', 'edit'],
    ['invalid', Array(3).fill([edit('GOAL = 99991,', 'GOAL = 35,')]), 'failed'],
  ]) {
    const t = await turn(...args);
    if (args[0] === 'decline') assert.ok(t.rejected);
    if (args[0] === 'invalid') assert.equal(t.repairAttempts, 2);
    assert.equal(t.checkpointId, undefined);
    assert.equal(t.git?.id, undefined);
    assert.deepEqual(t.jobIds, []);
    assert.equal(snapshot(project.directory), init.hash);
    pass('无落盘和提交 · ' + args[0], { turn: t.id, status: t.status });
  }
  assert.equal((await points()).length, 0);
  assert.equal((await state()).jobs.length, 0);
  assert.deepEqual((await git('log')).commits.map(c => c.id), history);

  const one = await turn('first', [[target, moves]], 'completed', 'edit');
  const first = await edited(one, init, ['success']);
  await play('first', first, 35, 15);
  pass('批准后改目标和步数，编译并点击 35/15 预览', first);
  const two = await turn('second', [[more, omit], [edit(omit.after, omit.before)]]);
  assert.equal(two.repairAttempts, 1);
  const second = await edited(two, first, ['failed', 'success']);
  const changes = (await git('diff?commit=' + second.id)).diff.split('\n').filter(s => /^[+-][^+-]/.test(s));
  assert.deepEqual(changes.map(s => s.slice(1).trim()), [more.before, more.after]);
  await play('second', second, 35, 18);
  pass('同轮失败再修复，两次构建只提交一次，净变化仅步数', second);

  await stop();
  await start();
  const count = calls;
  const again = await agent('turn', { sessionId, requestId: 'second', message: '重发' }, 202);
  assert.equal(turns(again).length, 6);
  assert.deepEqual(turns(again).slice(-2), [one, two]);
  assert.equal(calls, count);
  assert.deepEqual((await git('log')).commits, result.history);
  assert.equal((await state()).jobs.length, 3);
  pass('服务重启保留关联，重复请求不新增回合、提交或构建');

  const failed = await turn('failed', [[omit], []], 'failed');
  const bad = await edited(failed, second, ['failed']);
  assert.notEqual(bad.hash, second.hash);
  await play('previous', second, 35, 18);
  pass('构建失败保留可恢复的源码提交，旧预览仍能操作', bad);
  const undone = turns(await agent('undo', { sessionId, turnId: failed.id })).at(-1);
  assert.equal(undone.restoreJobId, second.job);
  assert.ok(undone.restoreReused);
  const undo = await revision('undo', { sessionId, turnId: failed.id, target: bad.id, checkpointId: undone.undoId, jobIds: [second.job] });
  assert.equal(undo.id, undone.undoGit.id);
  assert.equal(undo.tree, second.tree);
  assert.equal(current(await state()).previewId, second.job);
  pass('撤销失败回合追加提交，复用之前成功构建', undo);

  await git('rollback', { commit: first.id }, 428);
  await git('rollback', rollbackArgs(first.id, second.id), 409);
  await git('rollback', { ...rollbackArgs(first.id, undo.id), expectedBranch: 'other' }, 409);
  await git('rollback', rollbackArgs(branch.head, undo.id), 404);
  assert.equal(snapshot(project.directory), undo.hash);
  pass('拒绝缺少版本、旧提交、错误分支和其他工程的回滚');
  const back = await rollback(first, true);
  await play('rollback-first', first, 35, 15);
  pass('回滚到首轮，保留旧构建归属，点击后剩 14 步', back);
  const original = await rollback(init, false);
  await play('rollback-init', original, 28, 12);
  pass('回滚到无预览的初始提交，自动编译，点击后剩 11 步', original);
  const forward = await rollback(second, true);
  await play('rollback-second', second, 35, 18);
  const noop = await git('rollback', rollbackArgs(second.id, forward.id));
  assert.equal(noop.git.status, 'unchanged');
  assert.equal(noop.head, forward.id);
  assert.equal(noop.job.id, second.job);
  pass('再次回滚到第二轮，同内容回滚不新增提交和构建', forward);

  await stop();
  await start();
  const data = await state();
  assert.equal(data.jobs.length, 5);
  for (const item of result.jobs) {
    const job = data.jobs.find(j => j.id === item.id);
    assert.equal(job.gitCommit, item.commit);
    assert.equal(job.gitTurnCommit, item.turnCommit);
    assert.equal(job.sourceHash, item.sourceHash);
  }
  assert.equal(current(data).previewId, second.job);
  assert.deepEqual((await git('log')).commits, result.history);
  assert.deepEqual(await otherGit(), branch);
  assert.deepEqual(turns(await agent('state')).slice(-3), [one, two, undone]);
  pass('再次重启，回滚历史、原会话、构建归属和独立工程保持完整');
  result.passed = true;
}
run().catch(e => {
  result.passed = false;
  result.error = e.stack.slice(0, 1800);
  console.error(result.error);
  process.exitCode = 1;
}).finally(async () => {
  result.finished = new Date();
  save();
  await browser?.close();
  await stop();
});
