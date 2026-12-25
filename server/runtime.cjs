'use strict';
// The workbench terminal dispatches project operations. No command here is a
// shell expression, and input is never passed to a process or network address.
const {
  assert, AppError, dirOf, home, out, buildDir, environment,
} = require('./project.cjs');
const io = require('./workfiles-io.cjs');
const { handle: files } = require('./workfiles.cjs');
const { logPath } = require('./jobs.cjs');
const { getFile } = require('./pack.cjs');
const { readLog, allowedPath } = require('./agent-tools.cjs');
const playtest = require('./playtest.cjs');
const media = require('./media-generate.cjs');

const commands = [
  ['help', '查看所有项目命令'],
  ['pwd', '显示当前工程位置'],
  ['ls [目录]', '列出文件和目录'],
  ['cd [目录]', '切换目录，cd .. 回到上一级'],
  ['tree [目录]', '查看目录树'],
  ['cat 文件', '读取工程文本文件'],
  ['find 文字', '按内容搜索源码'],
  ['git status', '查看分支与文件状态'],
  ['git log', '最近 20 次本地提交'],
  ['git diff [文件]', '当前工作区相对于 HEAD 的差异'],
  ['status', '工程摘要、文件和预览状态'],
  ['doctor', '本机工具与运行环境'],
  ['tasks', '最近的对话、构建、素材和试玩任务'],
  ['log [构建编号]', '读取本工程构建日志末尾'],
  ['build preview', '创建本机预览构建任务'],
  ['build export', '按当前项目设置构建渠道包'],
  ['clear', '清空当前终端显示'],
];
const stateLabels = {
  queued: '排队中', running: '运行中', approval: '等待确认',
  completed: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断',
};
const running = status => ['queued', 'running', 'approval'].includes(status);
const key = value => typeof value === 'string' && /^[a-f0-9]{12}$/.test(value);
const compact = (s, limit = 180) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, limit);
const trimOutput = (s, max = 64000) => s.length <= max ? s : s.slice(0, max) + '\n… 内容过长，已截断';
const safeText = text => String(text || '')
  .replace(/\u001b\[[0-9;?]*[a-z]/ig, '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/(?:Bearer\s+|sk-|access_token[=:]|api_key[=:])\S+/ig, '[已隐藏]');
const timestamp = n => n ? new Date(n).toLocaleString('zh-CN', { hour12: false }) : '';
const size = n => n < 1024 ? n + ' B' : n < 1048576 ?
  (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB';

function projectJobs(ctx) {
  return ctx.data.jobs.filter(job => job.projectId === ctx.project.id);
}
function projectAgent(ctx) {
  const view = ctx.assistant?.view(ctx.project.id);
  assert(!view || view.projectId === ctx.project.id, '会话与工程不匹配', 409);
  return view || { sessions: [] };
}
function getLog(ctx, id) {
  const jobs = projectJobs(ctx);
  const job = id ? jobs.find(row => row.id === id) : jobs[0];
  assert(job, '当前项目没有找到该构建记录', 404);
  io.folder(home); io.folder(out); io.folder(buildDir(job.id));
  const file = logPath(job);
  if (!io.stat(file)?.isFile()) return '暂无构建日志';
  return safeText(readLog(job, 48000)) || '暂无构建日志';
}

function statusOf(s) {
  if (s === 'success' || s === 'succeeded') return 'completed';
  if (s === 'canceled') return 'cancelled';
  if (Object.hasOwn(stateLabels, s)) return s;
  return 'running';
}
function collect(ctx) {
  const items = [], warnings = [], id = ctx.project.id;
  function add(source, itemId, status, fields) {
    if (!key(itemId)) return;
    status = statusOf(status);
    items.push({ id: source + ':' + itemId, source, itemId, status,
      statusLabel: stateLabels[status], active: running(status), ...fields });
  }
  for (const job of projectJobs(ctx)) {
    const exporting = job.mode === 'export';
    add('build', job.id, job.status, {
      title: exporting ? '渠道构建' : '预览发布',
      detail: [job.stage, exporting ? job.settings?.channels?.join(' · ') : null].filter(Boolean).join(' · '),
      error: compact(safeText(job.error), 700), jobId: job.id, mode: job.mode,
      created: job.created, started: job.started, ended: job.ended,
      progress: job.progress || 0, sessionId: job.sessionId, turnId: job.turnId,
      hash: job.sourceHash, count: job.artifacts?.length || 0, partial: !!job.partial,
    });
  }
  try {
    for (const session of projectAgent(ctx).sessions) {
      for (const turn of session.turns) {
        if (turn.inherited) continue;
        const detail = turn.status === 'approval' ? turn.approval?.title :
          turn.status === 'building' ? '正在编译预览' : turn.activity?.at(-1)?.title;
        add('turn', turn.id, turn.status, {
          title: compact(session.title, 92) || 'Agent 对话',
          detail: compact([detail, turn.message].filter(Boolean).join(' · ')),
          created: turn.created, started: turn.started, ended: turn.ended,
          sessionId: session.id, turnId: turn.id, jobId: turn.jobId, count: turn.changes?.length,
          error: compact(safeText(turn.error || turn.warning), 700),
        });
      }
    }
  } catch { warnings.push('未能读取当前工程的会话记录'); }
  try {
    const active = playtest.publicStatus(id);
    const reports = new Map(playtest.listRuns(id).map(row => [row.id, row]));
    if (active?.id && (running(statusOf(active.status)) || !reports.has(active.id))) reports.set(active.id, active);
    for (const run of reports.values()) {
      const passed = run.passed ?? run.steps?.passed ?? 0;
      const total = run.total ?? run.steps?.total ?? 0;
      const record = run.mode === 'record';
      add('playtest', run.id, run.status, {
        title: record ? '试玩录制' : '自动试玩',
        detail: [run.channel, run.detail, total ? passed + '/' + total + ' 步' : null].filter(Boolean).join(' · '),
        created: run.created, started: run.created,
        ended: !running(statusOf(run.status)) && run.durationMs ? run.created + run.durationMs : undefined,
        progress: total ? Math.round(100 * passed / total) : undefined,
        jobId: run.jobId, runId: run.id, record, error: compact(safeText(run.error), 700),
        hasVideo: !!run.url, hasReport: !!run.reportUrl,
      });
    }
  } catch { warnings.push('未能读取当前工程的试玩记录'); }
  try {
    const kinds = { image: '图片', video: '视频', sprite: '精灵图', audio: '音频', model: '模型', animation: '动画' };
    for (const task of media.list(id).tasks) {
      if (task.projectId !== id) continue;
      add('media', task.id, task.status, {
        title: 'AIGC · ' + (kinds[task.kind] || '素材') + '生成',
        detail: compact(task.prompt || task.outputs?.map(row => row.name).join(' · ')),
        created: task.createdAt, started: task.createdAt, ended: task.endedAt,
        error: compact(safeText(task.error), 700), count: task.outputs?.length || 0,
        mediaId: task.id, mediaKind: task.kind,
      });
    }
  } catch { warnings.push('未能读取当前工程的素材生成记录'); }
  items.sort((a, b) => Number(b.active) - Number(a.active) || b.created - a.created);
  return { items, warnings };
}

function detail(ctx, id) {
  const item = collect(ctx).items.find(t => t.id === id);
  assert(item, '当前项目没有找到该任务', 404);
  let output = '', events = [];
  if (item.source === 'build') output = getLog(ctx, item.jobId);
  else if (item.source === 'turn') {
    const s = projectAgent(ctx).sessions.find(s => s.id === item.sessionId);
    const turn = s?.turns?.find(t => t.id === item.turnId);
    events = (turn?.activity || []).slice(-80).map(row => ({
      title: compact(row.title), status: row.status, detail: compact(safeText(row.detail), 400),
    }));
  } else if (item.source === 'playtest' && item.hasReport) {
    const run = playtest.readReport(ctx.project.id, item.runId);
    const trace = run.trace?.length ? run.trace : run.dryRun?.trace || [];
    events = trace.slice(-80).map((row, index) => ({
      title: '步骤 ' + (Number.isInteger(row.step) ? row.step : Math.max(0, trace.length - 80) + index + 1)
        + ' · ' + compact(row.action || row.step?.action || ''),
      status: row.passed === false || row.ok === false ? 'failed' : 'completed',
      detail: compact(safeText(row.error || row.detail)),
    }));
  } else if (item.source === 'media') {
    const task = media.list(ctx.project.id).tasks.find(t => t.id === item.itemId);
    output = (task?.outputs || []).map(row => row.name + '  ' + size(row.size)).join('\n');
  }
  return { item, output, events };
}

async function cancel(ctx, id) {
  const task = collect(ctx).items.find(t => t.id === id);
  assert(task, '当前项目没有找到该任务', 404);
  assert(task.active, '任务已经结束', 409);
  if (task.source === 'build') ctx.queue.cancel(projectJobs(ctx).find(row => row.id === task.jobId));
  else if (task.source === 'turn') {
    await ctx.assistant.action(ctx.project, 'interrupt', { sessionId: task.sessionId, turnId: task.turnId });
  } else if (task.source === 'playtest') playtest.cancel(ctx.project.id, task.runId);
  else if (task.source === 'media') media.cancel(ctx.project.id, task.itemId);
  return { id, requested: true };
}

function previewState(ctx, sourceHash) {
  const preview = projectJobs(ctx).find(j => j.id === ctx.project.previewId && j.status === 'success');
  if (!preview) return null;
  const candidates = [...(preview.previews || []), ...(preview.artifacts || [])];
  const channels = [...new Set(candidates.map(c => c.id).filter(id => typeof id === 'string'
    && /^[a-z]+(?:-[A-Z0-9]{1,16})?$/.test(id)))];
  const item = { id: preview.id, channel: channels[0], current: false };
  if (preview.sourceHash !== sourceHash) return item;
  // Keep the current source and the playable in sync. Use the same integrity
  // check as the view route, and try another channel when one is unavailable.
  let issue = '试玩文件缺失，请重新编译';
  for (const channel of channels) {
    try {
      io.folder(out); io.folder(buildDir(preview.id));
      getFile(preview, channel, true);
      return { id: preview.id, channel, current: true };
    } catch (e) {
      if (e.status !== 404) issue = '试玩文件校验失败，请重新编译';
    }
  }
  return { ...item, issue };
}
function desktop(ctx) {
  const { files: entries, sourceHash } = io.scan(ctx.project.id);
  const source = entries.filter(row => row.type === 'file');
  const cli = ctx.assistant?.runtime?.status?.() || {};
  return {
    project: { id: ctx.project.id, name: ctx.project.name, kind: ctx.project.kind,
      directory: ctx.dir, sourceHash, fileCount: source.length,
      size: source.reduce((n, item) => n + item.size, 0),
    },
    preview: previewState(ctx, sourceHash),
    busy: ctx.busy(), environment: environment(),
    cli: { installed: cli.installed, authenticated: cli.authenticated, version: cli.version },
    files: entries.map(({ path, type, size, mtime, binary, mime }) => ({ path, type, size, mtime, binary, mime })),
    commands,
  };
}

function relativePath(cwd, value) {
  const parts = !cwd || value.startsWith('/') ? [] : cwd.split('/');
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      assert(parts.length, '不能离开当前工程', 403);
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? io.relative(parts.join('/')) : '';
}
function directory(ctx, rel) {
  if (rel) assert(io.location(ctx.project.id, rel, { kind: 'directory' }).stat, '目录不存在', 404);
  return rel;
}
function argument(text) {
  const raw = text.trim();
  if (!raw) return '';
  if (/^['"]/.test(raw)) {
    assert(raw.length >= 2 && raw.at(-1) === raw[0], '请补全两侧引号');
    return raw.slice(1, -1);
  }
  return raw;
}
function usage() {
  return commands.map(([cmd, label]) => cmd.padEnd(22) + label).join('\n');
}
function requireNone(args) { assert(!args, '此命令无需参数，输入 help 查看可用命令'); }
function fileQuery(ctx, op, params = {}) {
  const url = new URL('http://localhost/');
  url.search = new URLSearchParams(params).toString();
  return files({ ...ctx, req: { method: 'GET' }, op, url, json: result => result });
}
function listing(ctx, rel, recursive) {
  directory(ctx, rel);
  const prefix = rel ? rel + '/' : '';
  const list = io.scan(ctx.project.id).files.filter(row => row.path.startsWith(prefix) &&
    (recursive || !row.path.slice(prefix.length).includes('/')));
  if (!list.length) return '空目录';
  const rows = list.slice(0, 600).map(row => {
    const folder = row.type === 'directory';
    const name = row.path.slice(prefix.length);
    if (recursive) return '  '.repeat(name.split('/').length - 1) + '└─ ' + row.name + (folder ? '/' : '');
    return (folder ? '<DIR>' : size(row.size)).padStart(11) + '   ' + row.name + (folder ? '/' : '');
  });
  if (list.length > rows.length) rows.push('… 仅显示前 ' + rows.length + ' 条');
  return rows.join('\n');
}
function cleanCommand(command) {
  assert(typeof command === 'string' && command.trim() && command.length <= 1200 && command.isWellFormed(), '请输入一行工程命令');
  assert(!/[\u0000-\u001f\u007f\\;&|<>$`]/.test(command), '只支持单条项目命令，不支持脚本、重定向或管道');
  return command.trim();
}
function gitSummary(status) {
  const rows = [status.branch + ' · ' + status.head.slice(0, 10)];
  if (status.backup) rows.push('本地备份  ↑' + status.ahead + '  ↓' + status.behind);
  if (status.merging) rows.push('合并中');
  for (const [label, files] of [['冲突', status.conflicts], ['暂存区', status.staged], ['工作区', status.changes]]) {
    if (files.length) rows.push(label, ...files.map(row => '  ' + row.status + '  ' + row.path));
  }
  if (!status.conflicts.length && !status.staged.length && !status.changes.length) rows.push('工作区干净');
  return rows.join('\n');
}

async function command(ctx, body) {
  const raw = cleanCommand(body.command);
  const cwd = body.cwd ?? '';
  assert(typeof cwd === 'string', '目录参数无效');
  if (cwd) io.relative(cwd, 'directory');
  const match = /^([a-z?]+)(?:\s+(.+))?$/i.exec(raw);
  assert(match, '请选择 help 中的项目命令');
  const op = match[1].toLowerCase(), args = match[2] || '';
  if (op !== 'cd') directory(ctx, cwd);
  const rel = text => relativePath(cwd, argument(text));
  const result = (output, extra = {}) => ({ cwd, output: trimOutput(String(output)), ...extra });
  const link = (view, title, detail = {}) => ({ view, title, detail });
  switch (op) {
    case '?': case 'help':
      requireNone(args);
      return result(usage());
    case 'clear':
      requireNone(args);
      return result('', { clear: true });
    case 'pwd':
      requireNone(args);
      return result('/' + cwd);
    case 'cd': {
      const next = directory(ctx, args ? rel(args) : '');
      return result('', { cwd: next });
    }
    case 'ls': case 'dir': case 'tree':
      return result(listing(ctx, rel(args), op === 'tree'));
    case 'cat': case 'type': {
      assert(args, '用法为 cat 文件路径');
      const path = rel(args);
      assert(allowedPath(path), '只能读取当前项目的文本源码', 403);
      const info = io.readProjectFile(ctx.project.id, path);
      assert(!info.binary && !info.tooLarge, '请选择不超过 2 MiB 的文本文件', 415);
      return result(safeText(info.content), { link: link('files', '在编辑器中打开', { path }) });
    }
    case 'find': {
      const term = argument(args);
      const info = await fileQuery(ctx, 'search', { q: term, limit: 100 });
      const rows = info.matches.filter(row => allowedPath(row.path));
      const messages = rows.map(row => row.path + ':' + row.line + ':' + row.column + '  ' + safeText(row.text.trim()));
      if (info.truncated) messages.push('… 仅显示前 100 个匹配项');
      return result(messages.join('\n') || '没有找到匹配项',
        rows[0] ? { link: link('files', '打开首个匹配项', { path: rows[0].path, line: rows[0].line }) } : {});
    }
    case 'git': {
      const m = /^(status|log|diff)(?:\s+(.+))?$/.exec(args);
      assert(m && (!m[2] || m[1] === 'diff'), '支持 git status、git log 和 git diff [文件]');
      const open = { link: link('git', '打开版本管理') };
      if (m[1] === 'status') {
        const status = await fileQuery(ctx, 'git/status');
        if (!status.initialized) return result(status.error || '本项目尚未初始化 Git。请前往版本管理进行初始化。', open);
        return result(gitSummary(status), open);
      }
      if (m[1] === 'log') {
        const log = await fileQuery(ctx, 'git/log', { limit: 20 });
        return result(log.commits.map(c => c.shortId + '  ' + timestamp(c.created) + '  ' + safeText(c.message)).join('\n'), open);
      }
      const path = m[2] ? rel(m[2]) : '';
      if (m[2]) assert(path && allowedPath(path), '请选择项目内的代码文件', 403);
      const delta = await fileQuery(ctx, 'git/diff', { base: 'HEAD', ...(path ? { path } : {}) });
      return result(safeText(delta.diff) || '没有变更', open);
    }
    case 'status': {
      requireNone(args);
      const s = desktop(ctx), p = s.project;
      return result([p.name + ' · ' + p.fileCount + ' 个文件 · ' + size(p.size),
        '源码  ' + p.sourceHash,
        '预览  ' + (!s.preview ? '还未生成' : s.preview.id + ' · ' +
          (s.preview.current ? '当前版本' : s.preview.issue || '需要更新')),
        '工程  ' + (s.busy ? '任务执行中' : '空闲')].join('\n'), { link: link('desktop', '打开项目桌面') });
    }
    case 'doctor': {
      requireNone(args);
      const e = environment(), cli = ctx.assistant?.runtime?.status?.() || {};
      const rows = [
        ['Node.js', e.node], ['Cocos 模板', e.template], ['Cocos 引擎', e.engine], ['Cocos CLI', e.cli],
        ['PlayCraft Devkit', e.devkit], ['Ad SDK', e.adsdk], ['Ad Tracking', e['ads-tracking']],
        ['Codex CLI', cli.installed === false ? '未安装' : cli.authenticated === true ? '已登录' :
          cli.authenticated === false ? '未登录' : '待检查'],
      ];
      return result(rows.map(([name, value]) => name.padEnd(19) + (value || '未检测到')).join('\n'));
    }
    case 'tasks': {
      requireNone(args);
      const { items, warnings } = collect(ctx);
      const lines = items.slice(0, 25).map(row => row.itemId + '  ' + row.statusLabel + '  ' + row.title);
      return result([...warnings, ...lines].join('\n') || '当前没有任务', { link: link('tasks', '任务列表') });
    }
    case 'log': {
      assert(!args || key(args), '请使用本机 12 位构建编号');
      const output = getLog(ctx, args);
      return result(output, { link: link('tasks', '查看构建任务', { jobId: args || projectJobs(ctx)[0].id }) });
    }
    case 'build': {
      assert(['preview', 'export'].includes(args), '请使用 build preview 或 build export');
      assert(!ctx.busy(), '工程正在执行任务，请稍后重试', 409);
      const job = ctx.queue.enqueue(ctx.project, args);
      return result('已提交' + (args === 'preview' ? '预览' : '渠道') + '构建任务 ' + job.id + '\n用 log ' + job.id + ' 查看日志。',
        { jobId: job.id, link: link('tasks', '查看构建进度', { jobId: job.id }) });
    }
    default:
      throw new AppError('未识别该项目命令。输入 help 查看完整列表。');
  }
}

async function handle(ctx) {
  const { project, dir, req, op, json } = ctx;
  assert(dir === dirOf(project.id), '项目和目录不一致', 409);
  io.projectRoot(project.id);
  if (req.method === 'GET') {
    if (op === 'state') return json(desktop(ctx));
    if (op === 'tasks') return json(collect(ctx));
    if (op === 'task') return json(detail(ctx, ctx.url.searchParams.get('id')));
    if (op === 'help') return json({ commands });
  }
  if (req.method === 'POST') {
    const body = await ctx.body(12000);
    if (op === 'command') return json(await command(ctx, body));
    if (op === 'cancel') return json(await cancel(ctx, body.id));
  }
  throw new AppError('没有该工程运行操作', 404);
}
module.exports = { handle };
