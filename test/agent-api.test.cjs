'use strict';
// Exercise the real HTTP API, session store, validation, approvals and patch
// planner. Only the runtime transport is replaced, within this test file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

const tempRoot = path.resolve(__dirname, '../.local/agent-api');
fs.mkdirSync(tempRoot, { recursive: true });
const home = fs.mkdtempSync(path.join(tempRoot, 'run-'));
process.env.PLAYCRAFT_HOME = home;
const { createStudio } = require('../server/index.cjs');
const P = require('../server/project.cjs');
const { storeDir } = require('../server/agent-context.cjs');
assert.equal(P.home, home);

test.after(() => {
  assert.equal(path.dirname(home), tempRoot);
  assert.match(path.basename(home), /^run-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(home).isSymbolicLink(), false);
  fs.rmSync(home, { recursive: true, maxRetries: 4 });
});

const script = 'assets/scripts/game/JellyBoard.ts';
const patch = { path: script, before: 'GOAL = 28,', after: 'GOAL = 35,' };
const proposal = { answer: '请检查修改', changes: [patch], build: false };
const current = view => view.sessions.find(s => s.id === view.currentId);
const byId = (view, id) => view.sessions.flatMap(s => s.turns).find(t => t.id === id);
const active = t => ['queued', 'running', 'approval', 'building'].includes(t?.status);

class ControlledRuntime {
  constructor() {
    this.info = { installed: true, authenticated: true, models: [{ id: 'fixture-only' }] };
    this.calls = [];
    this.steps = [];
    this.releases = [];
    this.steering = [];
    this.threads = new Map();
    this.forcedInspections = 0;
  }
  status() { return { ...this.info }; }
  async inspect(force = false) {
    if (force) this.forcedInspections++;
    return this.status();
  }
  async run(args) {
    if (args.signal.aborted) throw new P.AppError('任务已停止', 409);
    const step = this.steps.shift();
    if (!step) throw new Error('未安排测试响应');
    const fresh = !this.threads.has(args.key);
    if (fresh) this.threads.set(args.key, 'test-thread-' + (this.calls.length + 1));
    const threadId = this.threads.get(args.key);
    const context = {
      key: args.key, fresh, threadId, input: args.input(fresh), schema: args.schema,
      tools: args.tools.map(t => t.name), model: args.model, effort: args.effort,
    };
    this.calls.push(context);
    args.onEvent({ type: 'thread', threadId, model: 'fixture-only' });
    args.onEvent({ type: 'turn', turnId: 'test-turn-' + this.calls.length });
    const result = typeof step === 'function' ? await step(args) : step;
    return { text: typeof result === 'string' ? result : JSON.stringify(result) };
  }
  async steer(key, message) {
    this.steering.push({ key, message });
    if (this.failSteer) throw new P.AppError('本次追加未发送', 409);
  }
  release(key) {
    this.releases.push(key);
    this.threads.delete(key);
  }
  stop() { this.threads.clear(); }
}

function pause(onStart = () => {}) {
  const resumed = Promise.withResolvers();
  async function step(args) {
    onStart(args);
    const aborted = () => resumed.reject(new P.AppError('任务已停止', 409));
    args.signal.addEventListener('abort', aborted, { once: true });
    try { return await resumed.promise; }
    finally { args.signal.removeEventListener('abort', aborted); }
  }
  return { step, finish: resumed.resolve };
}

async function studio(t) {
  const env = {};
  env.start = async () => {
    const runtime = new ControlledRuntime();
    const server = createStudio({ demo: false, agentOptions: { runtime } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    env.server = server;
    env.runtime = runtime;
    env.origin = 'http://127.0.0.1:' + server.address().port;
  };
  env.stop = async () => {
    if (!env.server?.listening) return;
    const closed = once(env.server, 'close');
    env.server.stop();
    await closed;
  };
  env.json = async (route, data, expected = 200) => {
    const res = await fetch(env.origin + route, {
      signal: AbortSignal.timeout(30000),
      ...(data === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    });
    const payload = await res.json();
    assert.equal(res.status, expected, route + ' ' + (payload.error || ''));
    return payload;
  };
  env.project = async () => {
    const response = await env.json('/api/projects', { name: '测试-' + P.shortId(), kind: 'jelly', build: false }, 201);
    assert.equal(response.job, null);
    const { id, directory, sourceHash } = response.project;
    assert.equal(directory, P.dirOf(id));
    const prefix = '/api/projects/' + id + '/';
    const api = (op, data, expected) => env.json(prefix + 'agent/' + op, data, expected);
    const send = (body, expected = 202) => api('turn', body, expected);
    const state = () => api('state');
    const files = (op, data, expected) => env.json(prefix + 'workfiles/' + op, data, expected);
    const until = async (turnId, check) => {
      const deadline = Date.now() + 30000;
      let seen;
      do {
        seen = byId(await state(), turnId);
        if (seen && check(seen)) return seen;
        if (seen && !active(seen)) break;
        await wait(20);
      } while (Date.now() < deadline);
      assert.fail('未收到预期的回合状态 ' + JSON.stringify({ status: seen?.status, error: seen?.error }));
    };
    const finish = async (turnId, status = 'completed') => {
      const result = await until(turnId, value => !active(value));
      assert.equal(result.status, status, result.error || '回合状态');
      return result;
    };
    return { id, directory, sourceHash, prefix, api, send, state, files, until, finish };
  };
  t.after(env.stop);
  await env.start();
  return env;
}

async function stream(env, project) {
  const response = await fetch(env.origin + project.prefix + 'agent/events', { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let body = '';
  async function next(check = () => true) {
    for (;;) {
      const end = body.indexOf('\n\n');
      if (end < 0) {
        const { done, value } = await reader.read();
        assert.equal(done, false, 'SSE 意外关闭');
        body += decoder.decode(value, { stream: true });
        continue;
      }
      const frame = body.slice(0, end);
      body = body.slice(end + 2);
      const line = frame.split('\n').find(row => row.startsWith('data: '));
      if (!line) continue;
      const result = JSON.parse(line.slice(6));
      if (check(result)) return result;
    }
  }
  return { next, close: () => reader.cancel() };
}

test('会话 API · SSE 增量、断线重连、重复发送、追加和运行中停止', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  const gate = pause(({ onEvent }) => {
    onEvent({ type: 'delta', text: '{"answer":"正在检查脚本' });
    onEvent({ type: 'tokens', total: { totalTokens: 24, inputTokens: 20, outputTokens: 4 },
      last: { totalTokens: 24 }, modelContextWindow: 1000 });
  });
  rt.steps.push(gate.step);
  const first = await stream(env, p);
  const start = await first.next();
  assert.equal(start.projectId, p.id);
  assert.equal(start.sessions.length, 0);
  const body = { requestId: 'stream.1', message: '检查脚本', model: 'fixture-only', effort: 'medium' };
  const sent = await p.send(body), session = current(sent), turn = session.turns[0];
  const partial = await first.next(state => byId(state, turn.id)?.answer === '正在检查脚本');
  assert.ok(partial.version > start.version);
  assert.equal(byId(partial, turn.id).status, 'running');
  await first.close();
  const duplicate = await p.send(body);
  assert.equal(current(duplicate).turns.length, 1);
  assert.equal(rt.calls.length, 1);
  assert.equal(rt.calls[0].effort, 'medium');
  await p.send({ requestId: 'other-turn', message: '另一次' }, 409);
  await p.files('write', { path: 'src/blocked.txt', content: 'busy', etag: null }, 409);
  await p.api('archive', { sessionId: session.id }, 409);
  const connection = await stream(env, p);
  const ongoing = byId(await connection.next(), turn.id);
  assert.equal(ongoing.answer, '正在检查脚本');
  assert.equal(ongoing.tokenUsage.totalTokens, 24);
  const detail = { sessionId: session.id, turnId: turn.id };
  const extra = { ...detail, message: '核对行号', requestId: 'extra-1' };
  rt.failSteer = true;
  await p.api('steer', extra, 409);
  rt.failSteer = false;
  await p.api('steer', extra);
  await p.api('steer', extra);
  assert.deepEqual(rt.steering.map(s => s.message), ['核对行号', '核对行号']);
  assert.deepEqual(rt.steering.map(s => s.key), [rt.calls[0].key, rt.calls[0].key]);
  await p.api('interrupt', { ...detail, requestId: 'stop-1' });
  const stopped = await connection.next(view => byId(view, turn.id)?.status === 'cancelled');
  await connection.close();
  const result = byId(stopped, turn.id);
  assert.deepEqual(result.supplements, ['核对行号']);
  assert.equal(result.answer, '正在检查脚本');
  assert.ok(result.activity.every(a => a.status !== 'running'));
  assert.equal(result.beforeHash, result.afterHash);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
  assert.equal(rt.releases.at(-1), rt.calls[0].key);
  await p.api('interrupt', { ...detail, requestId: 'stop-1' });
  await p.api('steer', { ...detail, message: '已结束' }, 409);
  assert.equal(current(await p.send(body)).turns.length, 1);
  assert.equal(rt.calls.length, 1);
});

test('会话 API · 只读工具、范围引用、附件保存及跨项目隔离', async t => {
  const env = await studio(t), p = await env.project(), other = await env.project(), rt = env.runtime;
  const excerpt = '一份 UTF-8 文本说明';
  const attachment = { name: '说明.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from(excerpt).toString('base64') };
  const observations = {};
  rt.steps.push(({ callTool }) => {
    observations.file = JSON.parse(callTool('read_file', { path: script, startLine: 1, endLine: 3 }));
    observations.search = JSON.parse(callTool('search_files', { text: 'GOAL = 28' }));
    observations.project = JSON.parse(callTool('get_project'));
    return { answer: '已读取示例文件。', question: '' };
  });
  const body = {
    requestId: 'project-read', mode: 'read', message: '只检查，不改动',
    files: [{ path: script, startLine: 1, endLine: 3 }], attachments: [attachment],
  };
  const sent = await p.send(body), session = current(sent);
  const done = await p.finish(session.turns[0].id);
  assert.deepEqual(Object.keys(rt.calls[0].schema.properties).sort(), ['answer', 'question']);
  assert.equal(observations.project.sourceHash, p.sourceHash);
  assert.equal(observations.file.endLine, 3);
  assert.ok(observations.search.matches.some(m => m.path === script));
  assert.ok(rt.calls[0].input[0].text.includes(excerpt));
  assert.ok(rt.calls[0].input[0].text.includes(script));
  assert.ok(done.activity.some(a => a.tool === 'read_file' && a.status === 'completed'));
  assert.equal(done.answer, '已读取示例文件。');
  const meta = done.attachments[0];
  assert.equal(meta.key, P.sha(excerpt));
  assert.equal(Object.hasOwn(meta, 'dataUrl'), false);
  const raw = await fetch(env.origin + meta.url);
  assert.equal(raw.status, 200);
  assert.match(raw.headers.get('content-security-policy'), /sandbox/);
  assert.equal(await raw.text(), excerpt);
  await other.api('attachment/' + meta.key, undefined, 404);
  await other.api('select', { sessionId: session.id }, 404);
  await other.send({ message: '范围限制', conversationIds: [session.id] }, 400);
  await p.send({ message: '文件类型不匹配', attachments: [{ name: 'x.png', dataUrl: 'data:image/png;base64,QUJD' }] }, 400);
  assert.equal((await other.state()).sessions.length, 0);
  assert.equal(P.snapshot(other.directory), other.sourceHash);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
  assert.equal(rt.calls.length, 1);
});

test('会话 API · 只读、审查和计划模式均不执行修改与构建建议', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  const cases = [
    ['turn', { mode: 'read' }, proposal],
    ['review', { mode: 'auto' }, { answer: 'build', build: true }],
    ['turn', { mode: 'auto', workMode: 'plan' }, { answer: 'play', playtest: [{ action: 'wait', ms: 1 }] }],
  ];
  for (const [op, args, response] of cases) {
    rt.steps.push(response);
    const view = await p.api(op, { message: '只读测试', ...args }, op === 'turn' ? 202 : 200);
    const turn = await p.finish(current(view).turns.at(-1).id, 'failed');
    assert.equal(turn.mode, 'read');
    assert.match(turn.error, /只读/);
    assert.equal(turn.changes.length, 0);
    assert.equal(turn.jobIds.length, 0);
    assert.equal(turn.checkpointId, undefined);
    assert.equal(P.snapshot(p.directory), p.sourceHash);
  }
  assert.equal((await p.files('checkpoints')).items.length, 0);
  assert.equal(rt.calls.length, cases.length);
  assert.ok(rt.calls.every(call => !Object.hasOwn(call.schema.properties, 'changes')));
});

test('会话 API · 编辑待批、错误审批编号、主动拒绝和确认期间源码变化', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  for (const approved of [false, true]) {
    rt.steps.push(proposal);
    const view = await p.send({ message: '目标改为 35', mode: 'edit' });
    const session = current(view);
    const turn = await p.until(session.turns.at(-1).id, item => item.status === 'approval');
    const request = { sessionId: session.id, turnId: turn.id, approvalId: turn.approval.id, approved };
    assert.equal(turn.proposedChanges[0].path, script);
    assert.equal(P.snapshot(p.directory), p.sourceHash);
    await p.api('respond', { ...request, approvalId: 'stale' }, 409);
    await p.api('respond', { ...request, approved: 'yes' }, 400);
    assert.equal(byId(await p.state(), turn.id).status, 'approval');
    const file = path.join(p.directory, script);
    if (approved) {
      const external = fs.readFileSync(file, 'utf8').replace(patch.before, 'GOAL = 40,');
      fs.writeFileSync(file, external);
    }
    const before = P.snapshot(p.directory);
    await p.api('respond', request);
    const done = await p.finish(turn.id, approved ? 'failed' : 'cancelled');
    assert.equal(done.approval, undefined);
    assert.equal(done.proposedChanges, undefined);
    if (approved) assert.match(done.error, /变化/);
    else assert.equal(done.rejected, true);
    assert.equal(P.snapshot(p.directory), before);
    assert.equal(done.jobIds.length, 0);
    assert.equal(done.changes.length, 0);
    await p.api('respond', request, 409);
  }
  assert.equal((await p.files('checkpoints')).items.length, 0);
  assert.equal(rt.calls.length, 2);
});

test('会话 API · 分支只继承指定回合，单独压缩、重命名、切换及归档', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  const original = current(await p.api('new', { title: '第一条会话', requestId: 's-1' }));
  rt.steps.push({ answer: '原答案甲' }, { answer: '原答案乙' });
  for (const message of ['主线甲', '主线乙']) {
    const response = await p.send({ sessionId: original.id, message, mode: 'read' });
    await p.finish(current(response).turns.at(-1).id);
  }
  assert.equal(rt.calls[0].threadId, rt.calls[1].threadId);
  assert.equal(rt.calls[1].fresh, false);
  const lineage = current(await p.state());
  const forkBody = { sessionId: original.id, turnId: lineage.turns[0].id, requestId: 'fork-1' };
  const child = current(await p.api('fork', forkBody));
  assert.equal(child.originId, original.id);
  assert.notEqual(child.id, original.id);
  assert.equal(child.turns.length, 1);
  assert.equal(child.turns[0].answer, '原答案甲');
  assert.notEqual(child.turns[0].id, lineage.turns[0].id);
  assert.equal(child.turns[0].inherited, true);
  assert.equal(child.turns[0].requestId, undefined);
  assert.equal((await p.api('fork', forkBody)).sessions.length, 2);
  await p.api('rename', { sessionId: child.id, title: '独立分支' });
  rt.steps.push({ answer: '分支回答' }, { answer: '压缩后回答' });
  const branched = await p.send({ sessionId: child.id, mode: 'read', message: '分支问题' });
  await p.finish(current(branched).turns.at(-1).id);
  const fresh = rt.calls[2];
  assert.notEqual(fresh.threadId, rt.calls[0].threadId);
  assert.equal(fresh.fresh, true);
  assert.match(fresh.input[0].text, /原答案甲/);
  assert.doesNotMatch(fresh.input[0].text, /原答案乙/);
  const compacted = current(await p.api('compact', { sessionId: child.id }));
  assert.equal(compacted.title, '独立分支');
  assert.match(compacted.summary, /分支回答/);
  assert.equal(compacted.compressedUntil, compacted.turns.at(-1).id);
  assert.equal(rt.releases.at(-1), fresh.key);
  const follow = await p.send({ mode: 'read', message: '继续', conversationIds: [original.id] });
  await p.finish(current(follow).turns.at(-1).id);
  assert.equal(rt.calls[3].fresh, true);
  assert.match(rt.calls[3].input[0].text, /分支回答/);
  assert.match(rt.calls[3].input[0].text, /原答案乙/);
  const back = current(await p.api('select', { sessionId: original.id }));
  assert.equal(back.id, original.id);
  assert.equal(back.turns.length, 2);
  assert.deepEqual(back.turns.map(t => t.answer), ['原答案甲', '原答案乙']);
  const remaining = await p.api('archive', { sessionId: child.id });
  assert.equal(remaining.currentId, original.id);
  assert.equal(remaining.sessions.length, 1);
  await p.api('select', { sessionId: child.id }, 404);
  await p.send({ message: '归档引用', conversationIds: [child.id] }, 400);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
});

test('会话 API · 切会话时不串写，同工程串行，另一工程可并发', async t => {
  const env = await studio(t), p = await env.project(), other = await env.project(), rt = env.runtime;
  const gate = pause();
  rt.steps.push(gate.step, { answer: '第二个工程' });
  const first = current(await p.send({ requestId: 'same-id', message: '第一个工程', mode: 'read' }));
  const turn = first.turns[0];
  await p.until(turn.id, t => t.status === 'running' && t.codexTurnId);
  const next = current(await p.api('new', { title: '新窗口' }));
  await p.send({ message: '同工程新请求', sessionId: next.id }, 409);
  await p.api('interrupt', { sessionId: next.id, turnId: turn.id }, 409);
  await p.api('fork', { sessionId: first.id, turnId: turn.id }, 409);
  const otherSession = current(await other.send({ requestId: 'same-id', mode: 'read', message: '独立请求' }));
  const otherDone = await other.finish(otherSession.turns[0].id);
  assert.equal(otherDone.answer, '第二个工程');
  assert.notEqual(rt.calls[0].key, rt.calls[1].key);
  gate.finish({ answer: '第一个工程的回合已结束' });
  await p.finish(turn.id);
  const view = await p.state();
  assert.equal(view.currentId, next.id);
  assert.equal(current(view).turns.length, 0);
  assert.equal(byId(view, turn.id).answer, '第一个工程的回合已结束');
  assert.equal(byId(view, otherDone.id), undefined);
  assert.equal(byId(await other.state(), turn.id), undefined);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
  assert.equal(P.snapshot(other.directory), other.sourceHash);
});

test('会话 API · 运行时不可用、未登录、未知模型、响应中断后重试和补充问题', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  const body = { requestId: 'unavailable-1', mode: 'read', message: '查询' };
  rt.info.installed = false;
  await p.send(body, 503);
  rt.info.installed = true;
  rt.info.authenticated = false;
  await p.send(body, 403);
  rt.info.authenticated = true;
  await p.send({ ...body, model: 'missing' }, 400);
  await p.send({ ...body, workMode: 'unsupported' }, 400);
  const available = await p.api('retryCli', {});
  assert.equal(rt.forcedInspections, 1);
  assert.equal(available.cli.authenticated, true);
  assert.equal(available.sessions.length, 0);
  assert.equal(rt.calls.length, 0);
  rt.steps.push('{"answer":"不完整', { answer: '', question: '目标是多少颗？' }, { answer: '仅记录 35 颗' });
  const failed = current(await p.send(body)).turns[0];
  const result = await p.finish(failed.id, 'failed');
  assert.match(result.error, /不完整/);
  assert.equal(rt.releases.length, 1);
  assert.equal(current(await p.send(body)).turns.length, 1);
  const fresh = current(await p.send({ ...body, requestId: 'retry-2' }));
  const asking = await p.until(fresh.turns.at(-1).id, t => t.status === 'approval');
  assert.equal(asking.approval.questions[0].id, 'reply');
  assert.equal(asking.approval.questions[0].question, '目标是多少颗？');
  await p.api('respond', {
    sessionId: fresh.id, turnId: asking.id, approvalId: asking.approval.id,
    approved: true, answers: { reply: ['35 颗'] },
  });
  const done = await p.finish(asking.id);
  assert.deepEqual(done.supplements, ['35 颗']);
  assert.deepEqual(done.codexTurnIds, ['test-turn-2', 'test-turn-3']);
  assert.equal(done.answer, '仅记录 35 颗');
  assert.equal(rt.calls[1].fresh, true);
  assert.equal(rt.calls[2].fresh, false);
  assert.match(rt.calls[2].input[0].text, /35 颗/);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
});

test('会话 API · 服务重启保留已完成记录，待批准回合失效且不会自动重发', async t => {
  const env = await studio(t), p = await env.project(), rt = env.runtime;
  rt.steps.push({ answer: '持久化的回答' }, proposal);
  const original = current(await p.send({ requestId: 'kept', mode: 'read', message: '先检查' }));
  await p.finish(original.turns[0].id);
  const body = { requestId: 'interrupted', sessionId: original.id, mode: 'edit', message: '等待批准' };
  const interrupted = current(await p.send(body)).turns.at(-1);
  const waiting = await p.until(interrupted.id, item => item.status === 'approval');
  const file = path.join(storeDir(p.id), 'sessions.json');
  assert.equal(path.relative(home, file).startsWith('..'), false);
  const unfinished = P.readJSON(file);
  assert.equal(unfinished.sessions[0].turns.at(-1).status, 'approval');
  // Recreate the on-disk boundary of an unclean process exit without killing
  // any process, including the other local studios used during development.
  await p.api('interrupt', { sessionId: original.id, turnId: interrupted.id });
  await p.finish(interrupted.id, 'cancelled');
  await env.stop();
  P.jsonWrite(file, unfinished);
  await env.start();
  const recovered = current(await p.state());
  assert.equal(recovered.id, original.id);
  assert.equal(recovered.turns[0].answer, '持久化的回答');
  const stale = recovered.turns.at(-1);
  assert.equal(stale.id, interrupted.id);
  assert.equal(stale.status, 'failed');
  assert.equal(stale.approval, undefined);
  assert.ok(stale.activity.every(a => a.status !== 'running'));
  assert.match(stale.error, /未自动重发/);
  assert.equal(current(await p.send(body)).turns.length, 2);
  await p.api('respond', { sessionId: original.id, turnId: stale.id, approvalId: waiting.approval.id, approved: true }, 409);
  assert.equal(env.runtime.calls.length, 0);
  env.runtime.steps.push({ answer: '明确重试' });
  const retried = current(await p.send({ ...body, mode: 'read', requestId: 'fresh-after-restart' }));
  const done = await p.finish(retried.turns.at(-1).id);
  assert.equal(done.answer, '明确重试');
  assert.equal(env.runtime.calls[0].fresh, true);
  assert.match(env.runtime.calls[0].input[0].text, /持久化的回答/);
  await env.stop();
  await env.start();
  assert.equal(current(await p.state()).turns.at(-1).id, done.id);
  assert.equal(env.runtime.calls.length, 0);
  assert.equal(P.snapshot(p.directory), p.sourceHash);
  assert.equal(stale.proposedChanges, undefined);
});
