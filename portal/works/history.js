import { action, active, available, cancel, channelTitle, dateTime, empty, fileSize, handleDownloads,
  jobStatus, jobType, jobUrl, link, reportError, setHTML, showLog, workUrl } from './common.js';

export function mount(el, ctx) {
  const { icon, esc } = ctx;
  const projectId = ctx.project.id;
  const query = selector => el.querySelector(selector);
  const expanded = new Set(ctx.detail?.jobId ? [ctx.detail.jobId] : []);
  let catalog = ctx.data.channels, live = true, closeLog;
  const listener = new AbortController();
  const { signal } = listener;
  const jobs = () => ctx.jobs.filter(j => j.projectId === projectId);
  const turnOf = job => ctx.agent?.sessions?.find(s=>s.id===job.sessionId)?.turns?.find(t=>t.id===job.turnId);

  el.innerHTML = '<section class="wk-history"><header class="wk-actions"><strong>构建记录</strong>' +
    '<span class="wk-count"></span>' + action(ctx, 'refresh', '刷新', 'refresh-cw', 'wk-square wk-ghost') +
    '</header><div class="wk-filters"><input type="search" class="wk-input" placeholder="搜索构建编号、版本或渠道" aria-label="搜索构建记录">' +
    '<select aria-label="任务类型" class="wk-input" data-mode>' +
    '<option value="">全部任务</option><option value="preview">生成预览</option><option value="export">渠道导出</option></select>' +
    '<select aria-label="任务状态" class="wk-input" data-status><option value="">全部状态</option>' +
    Object.entries(jobStatus).map(([key, name]) => '<option value="' + key + '">' + name + '</option>').join('') +
    '</select></div><div class="wk-jobs"></div></section>';

  function row(job) {
    const status = job.partial ? '部分导出成功' : jobStatus[job.status] || job.status;
    const busy = active(job);
    const current = job.id === ctx.project.previewId;
    const files = available(job);
    const done = job.status === 'success' && files.length;
    const started = job.started || job.created;
    const seconds = job.ended ? Math.max(0, (job.ended - started) / 1000).toFixed(1) + ' 秒' : '';
    const btn = (op, name, glyph, cls) => action(ctx, op, name, glyph, cls, job.id);
    const expandedRow = expanded.has(job.id);
    const turn=turnOf(job);
    const commit=job.gitCommit||job.gitTurnCommit;
    const comparison=turn?.comparisons?.find(c=>c.jobId===job.id);
    return '<article class="wk-job" data-id="' + esc(job.id) + '"><div class="wk-job-name">' +
      icon(job.mode === 'preview' ? 'play' : 'package', 16) + '<strong>' + jobType(job) +
      '</strong><code>' + esc(job.id) + '</code>' +
      (current ? '<span class="wk-tag">当前作品</span>' : '') +
      '<span data-state="' + esc(job.partial ? 'partial' : job.status) + '">' + esc(status) + '</span></div>' +
      '<p class="wk-hint">' + esc([dateTime(job.created), seconds, 'v' + job.settings.version,
        job.sourceHash?.slice(0, 12), job.reused ? '复用已编译资源' : ''].filter(Boolean).join(' · ')) + '</p>' +
      (busy ? '<div class="wk-progress" role="status">' + esc(job.stage) + ' · ' + Number(job.progress) +
        '%<progress max="100" value="' + Number(job.progress) + '"></progress></div>' : '') +
      (job.error ? '<p role="alert">' + esc(job.error) + '</p>' : '') +
      (job.partial ? '<details class="wk-partial"><summary>' + job.failures.length + ' 项导出失败</summary>' +
        job.failures.map(item => '<p>' + esc(item.id + ' · ' + item.error) + '</p>').join('') + '</details>' : '') +
      '<div class="wk-actions">' + btn('log', '日志', 'scroll-text') +
      (commit ? btn('commit',(job.gitCommit?'提交 ':'同轮提交 ')+commit.slice(0,9),'git-commit-horizontal') : '') +
      (turn ? btn('conversation','来源对话','message-circle') : '') +
      (comparison ? btn('compare','查看对比'+(comparison.usable?' · '+comparison.score+' 分':''),'columns-2') : '') +
      (busy ? btn('cancel', '取消任务', 'x') : link(ctx, jobUrl(job, 'report'), '报告')) +
      (done ? btn('preview', '试玩', 'play') + btn('tracking', '埋点', 'activity') +
        btn('files', (expandedRow ? '收起' : '产物') + ' · ' + files.length,
          expandedRow ? 'chevron-up' : 'chevron-down') : '') +
      (job.artifacts?.length ? link(ctx, jobUrl(job, 'all.zip'), '下载全部') : '') +
      (!busy && (!done || job.partial) && !jobs().some(active) ?
        btn('retry', job.partial ? '重试失败渠道' : '重试', 'rotate-cw') : '') +
      '</div>' + (expandedRow && done ? '<div class="wk-job-files">' + files.map(item => {
        const url = workUrl(ctx, 'download', { job: job.id, channel: item.id });
        return '<div data-channel="' + esc(item.id) + '"><div><strong>' +
          esc(channelTitle(item, catalog)) + '</strong><p class="wk-hint">' + esc(item.filename) + ' · ' +
          fileSize(item.bytes) + (job.previews?.includes(item) ? ' · 试玩产物' : '') + '</p></div>' +
          '<div class="wk-actions">' + btn('dist', '详情', 'box') + btn('preview', '试玩', 'play') +
          link(ctx, url, '下载', item.filename) + '</div></div>';
      }).join('') + '</div>' : '') + '</article>';
  }

  function render() {
    if (!live || ctx.project?.id !== projectId) return;
    const list = jobs();
    const term = query('input').value.trim().toLowerCase();
    const status = query('[data-status]').value, mode = query('[data-mode]').value;
    const filtered = list.filter(job => (!status || (job.partial ? status === 'partial' : job.status === status)) && (!mode || job.mode === mode) &&
      (!term || [job.id, job.sourceHash, job.settings.version, job.error, jobType(job),job.gitCommit,job.gitTurnCommit,job.turnId,job.sessionId,
        ...available(job).flatMap(a => [a.id, a.filename, channelTitle(a, catalog)])]
        .join(' ').toLowerCase().includes(term)));
    query('.wk-count').textContent = filtered.length === list.length ? list.length : filtered.length + ' / ' + list.length;
    setHTML(query('.wk-jobs'), filtered.length ? filtered.map(row).join('') :
      empty(ctx, list.length ? '没有符合条件的构建记录' : '还没有构建记录',
        list.length ? '请调整关键词或筛选条件。' : '生成预览或导出渠道包后，可以在这里查看日志、版本和产物。', 'history'));
  }

  async function perform(e) {
    const node = e.target.closest('[data-wk]');
    if (!node || !el.contains(node)) return;
    const op = node.dataset.wk;
    if (op === 'refresh') { await ctx.refresh(); render(); return; }
    const job = jobs().find(j => j.id === node.dataset.value);
    if (!job) return;
    const channel = node.closest('[data-channel]')?.dataset.channel;
    if (op === 'log') closeLog = showLog(ctx, job);
    else if (op === 'commit') await ctx.open('git',{commit:job.gitCommit||job.gitTurnCommit});
    else if (op === 'conversation'){
      await ctx.open('agent',{sessionId:job.sessionId});
      ctx.emit('focusTurn',{projectId,sessionId:job.sessionId,turnId:job.turnId});
    } else if(op === 'compare'){
      const turn=turnOf(job),comparison=turn?.comparisons?.find(c=>c.jobId===job.id);
      if(!comparison)throw new Error('未找到这次构建的对比记录。');
      const {openReferences}=await import('../reference.js');
      if(live&&ctx.project?.id===projectId)openReferences(ctx,{turn,readOnly:true,comparisonId:comparison.id,signal});
    } else if (op === 'cancel') await cancel(ctx, job);
    else if (op === 'files') {
      if (expanded.has(job.id)) expanded.delete(job.id);
      else expanded.add(job.id);
      render();
      query('[data-id="' + job.id + '"] [data-wk=files]')?.focus({ preventScroll: true });
    } else if (op === 'retry') {
      if (job.mode === 'export') {
        const settings = job.partial ? {
          ...job.settings, channels: [...new Set(job.failures.map(f => f.channel))],
        } : job.settings;
        ctx.open('export', { jobId: job.id, settings, configure: true });
      } else await ctx.build('preview');
    } else if (['preview', 'tracking', 'dist'].includes(op)) ctx.open(op, { jobId: job.id, channel });
  }

  handleDownloads(el, ctx, signal);
  el.addEventListener('input', render, { signal });
  el.addEventListener('click', e => perform(e).catch(err => reportError(ctx, err)), { signal });
  const off = ctx.on('state', render);
  render();
  if (ctx.detail?.jobId)
    [...el.querySelectorAll('[data-id]')].find(n => n.dataset.id === ctx.detail.jobId)?.scrollIntoView({ block: 'nearest' });
  ctx.request(ctx.api('delivery/catalog')).then(data => { catalog = data.channels; render(); }).catch(() => {});
  return { destroy() { live = false; listener.abort(); off?.(); closeLog?.(); } };
}
