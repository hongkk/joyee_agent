'use strict';
// node scripts/verify-replica-web.cjs --account --file="...html"
// node scripts/verify-replica-web.cjs --account --observe=<project id>
// node scripts/verify-replica-web.cjs --self-test
// Only the portal creates, uploads and sends. The driver uses GET for evidence.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { isDeepStrictEqual: same } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const { once } = require('node:events');
const { version } = require('../package.json');

const ROOT = path.resolve(__dirname, '..');
const PRIVATE = path.join(ROOT, '.local', 'driver-new');
const SITE = 'http://127.0.0.1:4380';
const MESSAGE = '帮我复刻这个可玩广告';
const ID = /^[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const token = s => typeof s === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(s) ? s : undefined;
const now = () => new Date().toISOString();
class Halt extends Error {}
function check(ok, msg) { if (!ok) throw new Halt(msg); }

function parseArgs(args) {
  const usage = '请使用 --self-test，或明确指定 --account 和 --file=本机HTML / --observe=工程编号 之一。';
  if (same(args, ['--self-test'])) return { mode: 'self-test', timeout: 30000 };
  const opts = {};
  for (const arg of args) {
    const m = /^--(file|observe|timeout-ms)=(.+)$/.exec(arg);
    const k = arg === '--account' ? 'account' : m?.[1];
    check(k && !Object.hasOwn(opts, k), usage);
    opts[k] = m ? m[2] : true;
  }
  check(opts.account && Boolean(opts.file) !== Boolean(opts.observe), usage);
  check(opts.observe ? ID.test(opts.observe) : /\.html?$/i.test(opts.file), usage);
  const timeout = Number(opts['timeout-ms'] ?? 7200000);
  check(Number.isSafeInteger(timeout) && timeout >= 1000 && timeout <= 86400000, '跟踪时间应为 1000 至 86400000 毫秒。');
  return { mode: opts.observe ? 'observe' : 'account', file: opts.file, projectId: opts.observe, timeout };
}

// Keep a durable marker before allowing the POST to leave the browser. Only a
// matching terminal turn can retire it. A lost response never triggers a retry.
function pending(root, digest) {
  check(SHA.test(digest), '无效附件摘要。');
  const file = path.join(root, 'pending-' + digest + '.json');
  const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  return {
    read,
    claim(marker) {
      try { fs.writeFileSync(file, JSON.stringify(marker), { flag: 'wx', flush: true }); }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        throw new Halt('同一附件已有待核对的提交，请使用 --account --observe=工程编号。');
      }
    },
    finish(projectId, turn) {
      if (!TERMINAL.has(turn.status)) return;
      const marker = read();
      if (marker?.projectId === projectId && marker.requestId === turn.requestId) {
        fs.renameSync(file, path.join(root, 'submitted-' + projectId + '.json'));
      }
    },
  };
}

function auditLog(mode) {
  fs.mkdirSync(PRIVATE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(PRIVATE, mode + '-'));
  const state = { version, mode, run: path.basename(dir), started: now(), clicks: 0, sends: 0, pageErrors: 0, screenshots: [] };
  function save() {
    const temp = path.join(dir, 'result.tmp');
    fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n');
    fs.renameSync(temp, path.join(dir, 'result.json'));
  }
  function log(stage, info = {}) {
    state.stage = stage;
    state.updated = now();
    const event = { at: state.updated, stage, ...info };
    fs.appendFileSync(path.join(dir, 'events.ndjson'), JSON.stringify(event) + '\n');
    save();
    console.log(event.at, stage, JSON.stringify(info));
  }
  log('开始', { mode, run: state.run });
  return { dir, state, save, log };
}

function reader(site) {
  return async function get(endpoint, binary = false) {
    const url = new URL('/api/' + endpoint, site);
    check(url.origin === site && url.pathname.startsWith('/api/'), '证据地址无效。');
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    check(r.ok, '本机工作台读取失败，HTTP ' + r.status);
    return binary ? Buffer.from(await r.arrayBuffer()) : r.json();
  };
}

async function until(read, timeout, reason, delay = 400) {
  const end = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await wait(delay);
  } while (Date.now() < end);
  throw new Halt(reason);
}

function validatePost(body, ref, model) {
  const expected = {
    requestId: body.requestId, message: MESSAGE, mode: 'auto', workMode: 'execute', model,
    files: [], skills: [], conversationIds: [], attachments: [], referenceIds: [ref.id],
    referenceOptions: { primaryId: ref.id, compare: true, iterations: 1, target: 85,
      times: ref.frames.map(f => f.atMs), actions: ref.actions || [] },
  };
  check(/^[a-f0-9-]{36}$/.test(body.requestId) && same(body, expected),
    '网页提交与原句、唯一主参考或默认选项不符，已阻止发送。');
}

function identifyTurn(db, state) {
  check(db.projectId === state.projectId, '读取到其他工程，已停止。');
  if (!db.sessions.length) return null;
  check(db.sessions.length === 1 && !db.archivedSessions?.length && db.sessions[0].turns.length === 1,
    '目标工程已有其他会话或回合，无法唯一确认首次提交。');
  const s = db.sessions[0], t = s.turns[0], ref = t.references?.[0];
  check(ID.test(s.id) && ID.test(t.id) && !t.inherited && t.message === MESSAGE &&
    t.mode === 'auto' && t.workMode === 'execute' && t.references?.length === 1 &&
    ID.test(ref.id) && ref.kind === 'html' && ref.id === t.referenceOptions?.primaryId &&
    !t.referenceOptions.routes && !t.files?.length && !t.skills?.length && !t.conversationIds?.length &&
    !t.attachments?.length && (!state.ref || state.ref.id === ref.id) &&
    (!state.requestId || t.requestId === state.requestId) && (!state.sessionId || state.sessionId === s.id) &&
    (!state.turnId || state.turnId === t.id), '会话或提交证据不符，停止跟踪。');
  return { sessionId: s.id, turn: t, ref };
}

// Listen without changing request bodies. The only other POST is the portal's
// own empty inventory query when the new project opens the default output tab.
async function protect(page, run) {
  const { site, state, log } = run;
  const digest = createHash('sha256');
  let nextPart = 0;
  function allow(req, url) {
    check(url.origin === site, '已阻止非本机连接。');
    if (req.method() === 'GET') return;
    check(req.method() === 'POST' && !url.search, '网页尝试了意外操作。');
    const body = req.postDataJSON();
    const resource = url.pathname;
    if (resource === '/api/projects' && run.creating) {
      check(same(body, { name: run.creating, kind: 'starter', build: false }), '创建参数不是空白工程。');
      run.creating = null;
      return;
    }
    const base = '/api/projects/' + state.projectId + '/';
    check(ID.test(state.projectId) && resource.startsWith(base), '网页写入目标不是本次新建的工程。');
    const op = resource.slice(base.length);
    if (op === 'works/inventory' && same(body, {})) return;
    if (run.uploading && /^references\/(upload|init|part|complete|cancel)$/.test(op)) {
      if (op === 'references/init' || op === 'references/upload') {
        check(body.name === path.basename(run.file) && body.size === state.fileBytes, '网页选择的附件不符。');
      }
      if (op === 'references/part') check(body.index === nextPart++, '附件分片顺序不符。');
      if (op === 'references/upload' || op === 'references/part') digest.update(Buffer.from(body.data, 'base64'));
      if (op === 'references/upload' || op === 'references/complete') {
        check(!body.staticOnly && digest.digest('hex') === state.fileSha256, '上传字节或解析方式不符。');
        state.uploadVerified = true;
      }
      return;
    }
    check(op === 'agent/turn' && state.clicks === 1 && !state.sends, '已阻止额外提交或其他写入。');
    validatePost(body, run.reference, state.defaultModel);
    const { projectId, run: name } = state;
    const marker = { projectId, run: name, requestId: body.requestId, sha256: state.fileSha256, at: now() };
    run.guard.claim(marker);
    state.requestId = body.requestId;
    state.sends++;
    state.message = MESSAGE;
    state.defaults = { model: body.model, effort: 'default', mode: body.mode, workMode: body.workMode,
      iterations: body.referenceOptions.iterations, target: body.referenceOptions.target,
      compare: body.referenceOptions.compare, matchesUpload: true, userRoutes: 0 };
    log('已核对唯一网页提交', { projectId, requestId: state.requestId });
  }
  await page.context().route('**/*', async route => {
    const req = route.request();
    try {
      allow(req, new URL(req.url()));
    } catch (e) {
      run.blocked ??= e instanceof Halt ? e : new Halt('无法核对网页请求，已阻止。');
      return route.abort('blockedbyclient').catch(() => {});
    }
    await route.continue().catch(() => {});
  });
}

async function screenshot(page, run, file, target = '#conversation') {
  const { dir, state } = run;
  // Crop away other project titles, local profile and any environment paths.
  const bytes = await page.locator(target).screenshot({
    animations: 'disabled', timeout: 12000, path: path.join(dir, file),
    mask: [page.locator('.chat-slot-reply, .chat-failure, .chat-warning, .chat-slot-approval, .chat-step pre, .chat-notices [role=alert]')],
  });
  state.screenshots.push({ file, sha256: sha(bytes), at: now() });
  run.save();
}

async function newProject(page, run, seed = false) {
  const { site, state } = run;
  const name = (seed ? '隔离起始工程 ' : '可玩广告复刻 ') + now().slice(0, 16).replace('T', ' ').replace(':', '') +
    ' ' + randomBytes(3).toString('hex');
  const form = page.locator('#project-form');
  if (!run.empty) {
    await page.locator('.chat-project-new[data-action=project-new]').click();
  }
  await form.waitFor();
  const tile = form.locator('label').filter({ has: page.locator('input[value=starter]') });
  check((await tile.innerText()).includes('空白项目'), '未找到空白项目入口。');
  await tile.click();
  check(await tile.locator('input').isChecked(), '未选中空白项目。');
  await form.locator('#project-name').fill(name);
  if (!seed) await screenshot(page, run, '01-create.png', '#project-form');
  run.creating = name;
  const [result] = await Promise.all([
    page.waitForResponse(r => r.url() === site + '/api/projects' && r.request().method() === 'POST'),
    form.locator('button[type=submit]').click(),
  ]);
  check(result.status() === 201, '创建空白工程失败。');
  const { project: p, job } = await result.json();
  check(ID.test(p?.id) && p.name === name && p.kind === 'starter' && SHA.test(p.sourceHash) &&
    !p.previewId && !job && !run.initialIds.has(p.id), '未确认新的空白工程。');
  state.projectId = p.id;
  run.empty = false;
  if (!seed) {
    state.starter = { kind: p.kind, sourceHash: p.sourceHash, name, created: p.created };
    run.log('网页已新建空白工程', { projectId: p.id, sourceHash: p.sourceHash });
  }
  await form.waitFor({ state: 'detached' });
  await page.locator('#chat-input').waitFor();
  const url = new URL(page.url());
  check(url.origin === site && url.searchParams.get('workspace') === p.id && !url.searchParams.get('sessionId'),
    '网页未选中新工程，已停止。');
  run.initialIds.add(p.id);
}

async function blank(run) {
  const { state, get } = run, id = state.projectId;
  const [db, fresh] = await Promise.all([get('projects/' + id + '/agent/state'), get('state')]);
  const project = fresh.projects.find(p => p.id === id);
  check(project?.kind === 'starter' && project.sourceHash === state.starter.sourceHash && !project.previewId &&
    !fresh.jobs.some(j => j.projectId === id) && db.projectId === id && !db.currentId &&
    !db.sessions.length && !db.archivedSessions.length, '新工程已有历史、构建或源码变更。');
  return db.cli;
}

async function draft(page, run) {
  const { get, state, log } = run;
  const base = 'projects/' + state.projectId + '/';
  const cli = await until(async () => {
    const cli = (await get(base + 'agent/state')).cli;
    return !cli?.checking && cli;
  }, 90000, 'CLI 登录状态尚未核实。', 1200);
  const selected = cli.models?.find(m => m.id === cli.defaultModel) || cli.models?.[0];
  check(cli.installed && cli.authenticated === true && selected?.image !== false && token(selected?.id),
    'CLI 未确认登录、默认模型或图像能力。请在工作台查看。');
  state.defaultModel = selected.id;
  state.modelCount = cli.models.length;
  await blank(run);
  const input = page.locator('#chat-input');
  const chips = page.locator('.chat-uploads .chat-upload, .chat-context .chat-chip');
  const list = async () => (await get(base + 'references/list')).items;
  check(!await input.inputValue() && !await chips.count() && !await page.locator('.chat-turn').count() &&
    !(await list()).length, '新工程已有草稿、历史或附件。');
  await screenshot(page, run, '02-blank.png');
  state.blank = { sessions: 0, jobs: 0, attachments: 0, references: 0, emptyDraft: true };
  log('空白工程和默认模型已核实', { model: selected.id, modelCount: cli.models.length });
  run.uploading = true;
  await page.locator('input[data-upload]').setInputFiles(run.file);
  const chip = page.locator('.chat-uploads .rf-chip[data-primary=true] [data-action=reference-edit]');
  await until(async () => {
    if (run.blocked) throw run.blocked;
    check(!await page.locator('.chat-notices [role=alert]').count(), '网页报告附件或对话错误。');
    return await chip.count() === 1 && await chip.isEnabled();
  }, 300000, '等待附件解析超时，尚未发送。', 800);
  run.uploading = false;
  const id = await chip.getAttribute('data-value');
  const refs = await list();
  check(state.uploadVerified && ID.test(id) && refs.length === 1 && refs[0].id === id && await chips.count() === 1,
    '唯一附件未在网页和工程中同时确认。');
  const ref = run.reference = await get(base + 'references/detail?id=' + id);
  check(ref.id === id && ref.kind === 'html' && ref.size === state.fileBytes && ref.sectionCount > 0 &&
    ref.frames?.length > 0, 'HTML 未解析出分段及试玩画面，尚未发送。');
  state.ref = { id, kind: ref.kind, frames: ref.frames.length, sections: ref.sectionCount, warnings: ref.warnings?.length,
    textures: ref.replica?.textureCount, sounds: ref.replica?.soundCount, modules: ref.replica?.moduleCount,
    scenes: ref.replica?.sceneCount };
  log('HTML 已上传并解析', state.ref);
  await input.fill(MESSAGE);
  const send = page.locator('#chat-send[data-action=send]:enabled');
  await send.waitFor({ timeout: 90000 });
  await screenshot(page, run, '03-draft.png');
  await blank(run);
  check(new URL(page.url()).searchParams.get('workspace') === state.projectId && await input.inputValue() === MESSAGE &&
    await chip.getAttribute('data-value') === id && !run.blocked, '当前工程、原句或附件状态变化，停止发送。');
  state.clicks++;
  run.clickedAt = Date.now();
  log('点击发送一次', { projectId: state.projectId });
  // Never retry a click, including when the browser times out awaiting a response.
  try { await send.click({ timeout: 15000 }); }
  catch (e) { if (!state.sends) throw run.blocked || e; }
  await until(() => {
    if (run.blocked) throw run.blocked;
    return state.sends === 1;
  }, 15000, '未观察到提交请求，未重试。');
}

function summarize(t) {
  const r = t.replica, p = t.playtest;
  return {
    model: token(t.model), effort: token(t.effort) || 'default', status: token(t.status),
    threadId: token(t.threadId), codexTurnIds: t.codexTurnIds?.map(token),
    started: t.started, ended: t.ended, beforeHash: token(t.beforeHash), afterHash: token(t.afterHash),
    sourceChanges: t.changes?.length, checkpointId: token(t.checkpointId), supplementCount: t.supplements?.length,
    git: t.git && { status: token(t.git.status), id: token(t.git.id) },
    jobId: token(t.jobId), jobIds: t.jobIds?.map(token), hasWarning: !!t.warning, hasError: !!t.error,
    answerHash: t.answer ? sha(t.answer) : undefined,
    activity: t.activity?.map(a => ({ type: token(a.type), tool: token(a.tool), status: token(a.status), at: a.created })),
    replica: r && { state: token(r.state), textureCount: r.textureCount, importedCount: r.importedCount,
      usedCount: r.usedCount, importedSounds: r.importedSounds, requestedSounds: r.requestedSounds,
      readModules: r.readModules?.length, surveys: r.surveys?.length, routeOrigin: token(r.routeOrigin),
      routes: r.routes?.length, receiptSHA256: token(r.receipt?.sha256) },
    comparisonState: token(t.comparisonState),
    comparisons: t.comparisons?.map(c => ({
      id: token(c.id), jobId: token(c.jobId), width: c.width, height: c.height, score: c.score,
      usable: c.usable, reasons: c.reviewReasons?.length,
      views: c.views?.map(v => ({ id: token(v.reportId), width: v.width, height: v.height, score: v.score, usable: v.usable })),
      routeReport: c.routeReport && { id: token(c.routeReport.id), ok: c.routeReport.ok, origin: token(c.routeReport.origin),
        results: c.routeReport.results.map(x => ({ goal: token(x.goal), ok: x.ok, score: x.score })) },
    })),
    recording: p && { id: token(p.id), ok: p.ok, sha256: token(p.sha256), bytes: p.bytes,
      passed: p.steps?.passed, total: p.steps?.total, jobId: token(p.jobId) },
  };
}

async function track(run) {
  const { state, get, log } = run;
  let last, misses = 0;
  const id = state.projectId;
  const t = await until(async () => {
    let db;
    try { db = await get('projects/' + id + '/agent/state'); }
    catch (e) {
      if (++misses >= 5) throw e;
      log('暂时无法读取状态，仅重查', { misses });
      return;
    }
    misses = 0;
    const found = identifyTurn(db, state);
    if (!found) {
      check(state.mode !== 'observe' && Date.now() - run.clickedAt < 60000, '未核实已提交回合，未重试。');
      return;
    }
    const { sessionId, turn, ref } = found;
    if (!state.turnId) {
      state.sessionId = sessionId;
      state.turnId = turn.id;
      state.requestId = token(turn.requestId);
      state.ref ??= { id: ref.id, kind: 'html', frames: ref.frames.length };
      state.url = run.site + '/agent?workspace=' + id + '&environment=local&sessionId=' + sessionId;
      log('已核实会话和回合', { projectId: id, sessionId, turnId: turn.id, url: state.url });
    }
    Object.assign(state, summarize(turn));
    const latest = state.activity.at(-1);
    const stamp = { status: state.status, stageCount: state.activity.length, type: latest?.type, tool: latest?.tool,
      jobId: state.jobId, calls: state.codexTurnIds.length, comparisons: state.comparisons?.length };
    if (JSON.stringify(stamp) !== last) {
      last = JSON.stringify(stamp);
      log('回合进度', stamp);
    }
    if (turn.status === 'approval') throw new Halt('等待用户在网页确认。未代为批准，可稍后继续观察。');
    return TERMINAL.has(turn.status) && turn;
  }, run.timeout, '跟踪超时，未中止任务，也未重新发送。', state.mode === 'self-test' ? 200 : 3000);
  run.guard?.finish(id, t);
  await checkBuild(run, t);
  check(t.status === 'completed', '本次任务未完成，请在网页查看回合。');
}

async function checkBuild(run, t) {
  const { get, state, log } = run, id = state.projectId;
  const db = await get('state');
  const project = db.projects.find(p => p.id === id);
  const jobs = db.jobs.filter(j => j.projectId === id && t.jobIds.includes(j.id));
  state.builds = jobs.map(j => ({ id: token(j.id), status: token(j.status), sourceHash: token(j.sourceHash),
    gitCommit: token(j.gitCommit), sessionId: token(j.sessionId), turnId: token(j.turnId) }));
  const final = jobs.find(j => j.id === t.jobId);
  const proof = state.proof = {
    sameStarter: state.starter && t.beforeHash === state.starter.sourceHash,
    currentSource: project?.sourceHash === t.afterHash, changed: t.beforeHash !== t.afterHash,
    successfulBuild: final?.status === 'success', currentPreview: !!final && project?.previewId === final.id,
    linkedTurn: !!final && final.turnId === t.id && final.sessionId === state.sessionId,
    linkedCommit: t.git?.status === 'committed' && !!t.git.id && final?.gitCommit === t.git.id,
    linkedSource: !!final && final.sourceHash === t.afterHash,
    runtimeTurn: !!state.threadId && !!state.codexTurnIds?.length,
  };
  log('核对源码、构建和提交', proof);
  const key = t.replica?.receipt?.sha256;
  if (key) {
    check(SHA.test(key), '执行记录摘要无效。');
    const bytes = await get('projects/' + id + '/references/receipt?id=' + t.id + '&sha256=' + key, true);
    check(sha(bytes) === key, '执行记录校验失败。');
    const entries = require('fflate').unzipSync(bytes, { filter: file => file.name === 'playcraft.config.json' && file.originalSize < 1000000 });
    const info = JSON.parse(Buffer.from(entries['playcraft.config.json']).toString());
    check(info.projectId === id && info.turnId === t.id && info.source?.referenceId === state.ref.id &&
      (!state.fileSha256 || state.fileSha256 === info.source.sha256) && info.gitCommit === t.git?.id &&
      same(info.jobIds, t.jobIds), '执行记录与附件、构建或回合不符。');
    state.fileSha256 = info.source.sha256;
    proof.receipt = true;
    log('已核对执行记录及原附件摘要', { sha256: key, bytes: bytes.length });
  }
  if (state.mode === 'self-test') {
    check(!jobs.length && !proof.changed && proof.currentSource && !state.pageErrors && state.sends === 1 &&
      run.calls === 1 && !run.blocked, '受控自测未通过。');
  } else if (t.status === 'completed') {
    check(Object.values(proof).every(value => value !== false),
      '回合已结束，尚未确认全部源码、模型、提交或构建证据。');
  }
}

async function selfTest(run) {
  // Load server modules only after selecting a fresh private home. No CLI,
  // sample game, build, generated patch or user attachment in this exercise.
  run.home = process.env.PLAYCRAFT_HOME = path.join(run.dir, 'home');
  run.file = path.join(run.dir, 'fixture.html');
  fs.writeFileSync(run.file, '<!doctype html><meta charset=utf-8><body style="background:#e7f7ee"><h1>网页附件自测</h1></body>');
  run.calls = 0;
  const runtime = {
    status: () => ({ installed: true, authenticated: true, defaultModel: 'offline-ui',
      models: [{ id: 'offline-ui', image: true }] }),
    async inspect() { return this.status(); },
    stop() {}, release() {},
    async run() {
      run.calls++;
      return { text: JSON.stringify({ answer: '受控页面测试', build: false, changes: [], playtest: [], question: '' }) };
    },
  };
  run.app = require('../server/index.cjs').createStudio({ demo: false, agentOptions: { runtime } });
  run.app.listen(0, '127.0.0.1');
  await once(run.app, 'listening');
  run.site = 'http://127.0.0.1:' + run.app.address().port;
  check(run.site !== SITE, '隔离测试端口异常。');
}

function prepareFile(run) {
  run.file = path.resolve(run.file);
  const stat = fs.statSync(run.file);
  check(stat.isFile() && stat.size > 0 && stat.size <= 100000000, 'HTML 附件须在 1 至 100,000,000 字节之间。');
  run.state.fileBytes = stat.size;
  run.state.fileSha256 = sha(fs.readFileSync(run.file));
  run.guard = pending(run.app ? run.dir : PRIVATE, run.state.fileSha256);
  const marker = run.guard.read();
  if (marker) {
    check(ID.test(marker.projectId), '同一附件的提交记录异常，未重复发送。');
    throw new Halt('请跟踪原提交，未重复发送。使用 --account --observe=' + marker.projectId);
  }
}

function recoverGuard(run) {
  for (const name of fs.readdirSync(PRIVATE)) {
    if (!/^pending-[a-f0-9]{64}\.json$/.test(name)) continue;
    const digest = name.slice(8, 72);
    const guard = pending(PRIVATE, digest), marker = guard.read();
    if (marker?.projectId !== run.state.projectId) continue;
    check(token(marker.requestId) && digest === marker.sha256, '待核对的网页提交记录无效。');
    run.state.fileSha256 = digest;
    run.state.requestId = marker.requestId;
    run.state.submittedRun = token(marker.run);
    run.guard = guard;
    break;
  }
}

async function submit(run) {
  const { state, log } = run;
  const browser = await require('./browser.cjs').openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1680, height: 960 }, locale: 'zh-CN', serviceWorkers: 'block' });
    page.setDefaultTimeout(30000);
    page.on('pageerror', () => { state.pageErrors++; });
    await protect(page, run);
    // Open history to avoid automatically playing a previous project's game.
    await page.goto(run.site + '/agent?view=history', { waitUntil: 'domcontentloaded' });
    if (run.app) await newProject(page, run, true);
    await newProject(page, run);
    await draft(page, run);
    try {
      await page.locator('.chat-turn .chat-user .chat-plain').first().waitFor({ timeout: 8000 });
      await screenshot(page, run, '04-sent.png');
    } catch {
      log('未拍到提交后页面，转为只读核实');
    }
  } catch (e) {
    if (!state.sends) throw run.blocked || e;
    log('提交后网页连接异常，仅查询原回合');
  } finally {
    await browser.close().catch(() => {});
  }
}

async function main(args) {
  const opts = parseArgs(args);
  const run = { ...auditLog(opts.mode), timeout: opts.timeout, file: opts.file, site: SITE, home: path.join(ROOT, 'workspace') };
  const { state, log } = run;
  try {
    if (opts.mode === 'self-test') await selfTest(run);
    if (opts.mode !== 'observe') prepareFile(run);
    const get = run.get = reader(run.site);
    const health = await get('health');
    check(health.ok && health.app === 'playcraft-local-studio' && health.version === version, '本机服务或版本不符。');
    const init = await get('state?brief');
    check(path.relative(run.home, init.home) === '', '服务未使用当前工作台的预期工作区。');
    run.initialIds = new Set(init.projects.map(p => p.id));
    run.empty = !run.initialIds.size;
    if (opts.mode === 'observe') {
      check(init.projects.some(p => p.id === opts.projectId && p.kind === 'starter'), '找不到目标空白模板工程。');
      state.projectId = opts.projectId;
      recoverGuard(run);
      log('只读跟踪已有提交', { projectId: state.projectId });
    } else {
      await submit(run);
    }
    await track(run);
    check(!run.blocked, '本次网页有被阻止的意外请求，请检查记录。');
    log(run.app ? '隔离自测通过' : '网页回合已结束，画面和玩法须独立验收', { projectId: state.projectId, jobId: state.jobId });
  } catch (e) {
    state.failure = e instanceof Halt ? e.message : '操作失败，请按阶段排查。错误类型 ' + (token(e.code) || token(e.name) || 'unknown');
    state.failedAt = state.stage;
    if (state.sends && !run.app && !TERMINAL.has(state.status)) state.resume = '--account --observe=' + state.projectId;
    log('停止', { failedAt: state.failedAt, reason: state.failure, resume: state.resume });
    process.exitCode = 1;
  } finally {
    run.app?.stop();
    state.endedAt = now();
    run.save();
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => {
  console.error(e instanceof Halt ? e.message : '启动或记录失败，未自动重试。');
  process.exitCode = 1;
});
module.exports = { parseArgs, validatePost, identifyTurn, pending, summarize };
