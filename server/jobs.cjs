'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { fork } = require('node:child_process');
const { stateFile, jsonWrite, shortId, buildDir, dirOf, snapshot, assert, settings } = require('./project.cjs');
const active = (job) => ['running', 'queued'].includes(job.status);
const logPath = (job) => path.join(buildDir(job.id), 'build.log');
function jobs(data) {
  let current = null,
    closing = false;
  const save = () => jsonWrite(stateFile, data);
  const find = (id) => data.jobs.find((j) => j.id === id);
  const log = (job, line) => fs.appendFileSync(logPath(job), String(line).trim() + '\n');
  const startNext = () => {
    if (current || closing) return;
    const job = data.jobs.findLast((x) => x.status === 'queued');
    if (!job) return;
    const p = data.projects.find((p) => p.id === job.projectId);
    job.status = 'running';
    job.stage = '启动任务';
    job.started = Date.now();
    job.progress = 1;
    log(
      job,
      p.name +
        ' · ' +
        (job.mode === 'preview' ? '完整编译' : '导出 ' + job.settings.channels.join(', ')) +
        ' · ' +
        new Date(job.started).toISOString()
    );
    save();
    let failure, result;
    const child = fork(path.join(__dirname, 'worker.cjs'), [], {
      env: require('./build-env.cjs').buildEnv(),
      silent: true,
      windowsHide: true,
      execArgv: [],
    });
    current = { child, job };
    const capture = (s) => {
      s.setEncoding('utf8');
      s.on('data', (chunk) => log(job, chunk));
    };
    capture(child.stdout);
    capture(child.stderr);
    child.on('message', (msg) => {
      if (msg.type === 'log') log(job, msg.message);
      if (msg.type === 'progress') {
        job.stage = msg.stage;
        job.progress = msg.pct;
      }
      if (msg.type === 'tracking') job.report = msg.report;
      if (msg.type === 'result') result = msg.result;
      if (msg.type === 'failure') failure = msg.error;
    });
    child.once('error', (e) => {
      failure = e.message;
    });
    child.once('close', (code) => {
      job.ended = Date.now();
      if (current.cancel) {
        job.status = 'cancelled';
        job.stage = '已取消';
        log(job, job.stage);
      } else if (!result || failure || code !== 0) {
        job.status = 'failed';
        job.stage = '构建失败';
        job.error = failure || '构建进程已结束（' + code + '），请查看日志。';
        log(job, job.error);
      } else {
        Object.assign(job, result, {
          status: 'success',
          stage: job.mode === 'preview' ? '编译完成' : result.partial ? '部分导出成功' : '导出完成',
          progress: 100,
        });
        if (!job.sourceJobId) p.previewId = job.id;
        log(job, job.stage + ' · ' + ((job.ended - job.started) / 1000).toFixed(1) + ' s');
      }
      save();
      current = null;
      setImmediate(startNext);
    });
    child.send({ type: 'build', job });
  };
  function enqueue(p, mode, options, {sourceJobId}={}) {
    assert(!closing, '正在关闭工作台，请稍后重试', 503);
    assert(['export', 'preview'].includes(mode), '请选择编译预览或渠道导出');
    assert(
      !data.jobs.some((x) => x.projectId === p.id && active(x)),
      '该工程有任务正在执行，请等待完成或取消。',
      409
    );
    const history = sourceJobId ? find(sourceJobId) : null;
    if (sourceJobId) {
      assert(history && history.projectId===p.id && history.hasSource && ['success','failed','cancelled'].includes(history.status),
        '此版本没有可用的历史源码，或不属于当前项目。',404);
    }
    const requested = options ? settings(options) : history?.settings || p.settings;
    const previous = p.settings;
    const job = {
      id: shortId(),
      projectId: p.id,
      mode,
      settings: requested,
      status: 'queued',
      stage: '等待编译',
      progress: 0,
      created: Date.now(),
      artifacts: [],
      previews: [],
    };
    const destination = buildDir(job.id);
    fs.mkdirSync(destination);
    const original = history ? path.join(buildDir(history.id),'source') : dirOf(p.id);
    const hash = snapshot(original);
    if (history) {
      assert(hash===history.sourceHash,'历史源码校验失败，无法重跑。',409);
      job.sourceJobId=history.id;
    }
    job.sourceHash = snapshot(original, path.join(destination, 'source'));
    assert(hash === job.sourceHash, '保存构建版本时源码发生变化，请重新构建。', 409);
    if (history?.gitCommit) {
      job.gitCommit=history.gitCommit;
      job.gitBranch=history.gitBranch;
    } else require('./agent-git.cjs').linkSource(p,job);
    job.hasSource = true;
    if (options && !history) p.settings = requested.rememberStoreLinks === false
      ? { ...requested, android: previous.android, ios: previous.ios }
      : requested;
    log(job, '等待开始');
    data.jobs.unshift(job);
    save();
    startNext();
    return job;
  }
  function cancel(job) {
    assert(job && active(job), '任务已经结束', 409);
    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.stage = '已取消';
      job.ended = Date.now();
      log(job, job.stage);
      save();
    } else {
      current.cancel = true;
      const proc = current.child;
      if (proc.connected) proc.send({ type: 'stop' });
      setTimeout(() => {
        if (current?.child === proc) proc.kill();
      }, 6000).unref();
    }
    return job;
  }
  function shutdown() {
    closing = true;
    if (current) cancel(current.job);
  }
  return { save, enqueue, cancel, find, shutdown };
}
module.exports = { jobs, active, logPath };
