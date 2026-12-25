import { delivery as d, batch as b } from './delivery/zh.js';
import { active, bytes, configure, showSpecs, text, versionIds } from './delivery/form.js';

const statusKey = { success: 'succeeded', failed: 'failed', cancelled: 'canceled', interrupted: 'interrupted' };
const statusColor = { success: 'ok', queued: 'muted', running: 'accent', cancelled: 'muted', failed: 'bad' };
const displayTime = (stamp) => new Date(stamp).toLocaleString('zh-CN', { hour12: false });
const duration = (job) => {
  if (!job.started || !job.ended) return '';
  const secs = Math.max(0, Math.round((job.ended - job.started) / 1000));
  return text(d.exportTotalElapsed, {
    duration: text(secs >= 60 ? d.durationMinutes : d.durationSeconds, {
      minutes: Math.floor(secs / 60), seconds: secs % 60,
    }),
  });
};
const channelOf = (item) => item.channel || item.id;
const channelKey = (item) => item.redirectVersion || 'FULL';
const versionLabel = (version) => version.toLowerCase().replace(/(click|shot)s$/, '$1');
const warnings = (report) => report.results.filter((item) => ['fail', 'warning'].includes(item.status));
const artifactKey = (job, item) => job.id + ':' + item.id;

export function mount(el, ctx) {
  const { icon, esc } = ctx;
  const initial = ctx.detail || {};
  const embedded = ctx.view === 'batch-export' || initial.batchPanel === true;
  let catalog;
  let channels = new Map();
  let filter = initial.channel?.split('-')[0] || '';
  let expanded = initial.jobId || initial.buildId || '';
  let current = initial.channel || initial.artifactId || '';
  let logId = '';
  let firstLoad = true;
  let stopped = false;
  let prevState = '';
  let sequence = 0;
  let loading = false;
  let modal;
  let error = '';
  const query = (id) => el.querySelector(id);
  const names = (list) => list.map((key) => channels.get(key)?.name || key).join('、');
  const jobs = () => ctx.jobs.filter((job) => job.mode === 'export');
  const busy = () => ctx.jobs.some(active);
  const find = (id) => jobs().find((job) => job.id === id);
  const jobUrl = (job, operation) => '/api/jobs/' + job.id + '/' + operation;
  const detailUrl = (job, item, op) => ctx.api('delivery/' + op) +
    '?jobId=' + encodeURIComponent(job.id) + '&artifactId=' + encodeURIComponent(item.id);
  const status = (job) => job.partial ? '部分导出成功' : d.status[statusKey[job.status] || job.status] || job.stage;
  const disabled = (value) => value ? ' disabled' : '';
  const button = (action, title, symbol, options = '') =>
    `<button type="button" class="dl-btn" data-action="${action}" ${options}>${icon(symbol, 14)}${title}</button>`;
  const link = (href, label, attr = '') => `<a class="dl-btn" href="${esc(href)}" download ${attr}>${icon('download', 14)}${label}</a>`;
  const isBusy = () => disabled(busy() || loading);

  el.classList.add('pc-delivery');
  el.innerHTML = `<div class="dl-root" data-testid="runtime-delivery">
    <header class="dl-head"></header><div class="dl-alert" role="alert" hidden></div>
    <div class="dl-records"><p class="dl-empty">${d.loading}</p></div></div>`;
  function alert(message) {
    error = message || '';
    const box = query('.dl-alert');
    if (!box) return;
    box.hidden = !error;
    box.textContent = error;
  }
  function renderHeader() {
    const title = query('.dl-head');
    if (!title) return;
    title.innerHTML = `<div class="dl-title"><h2>${d.title}</h2><p>${d.subtitle}</p></div>
      <div class="dl-flex">
        <select aria-label="${d.channel}" name="history-channel">
          <option value="">${d.allChannels}</option>
          ${[...channels.values()].map((c) => `<option value="${c.id}"${filter === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>
        <button class="dl-btn dl-ghost dl-square" type="button" data-action="refresh" aria-label="${d.refresh}" title="${d.refresh}">${icon('refresh-cw', 15)}</button>
      </div>
      `;
  }
  function filterJobs() {
    return jobs().filter((job) => !filter || job.settings.channels.includes(filter));
  }
  function selected(job) {
    const items = job.artifacts.filter((row) => !filter || channelOf(row) === filter);
    return items.find((row) => row.id === current) || items[0];
  }
  function size(item) {
    const channel = channels.get(channelOf(item));
    return bytes(item.bytes) + ' / ' + bytes(item.sizeLimitBytes || channel?.sizeLimitBytes);
  }
  function checkBadge(summary) {
    if (!summary) return '';
    const tone = { pass: 'ok', failed: 'bad', warning: 'warn', 'manual-required': 'muted' }[summary.status] || 'muted';
    return `<span class="dl-badge dl-${tone}">${esc(d.summaryStatus[summary.status] || summary.status)}</span>`;
  }
  function product(job, item) {
    const id = item.id;
    const channel = channels.get(channelOf(item));
    const pct = Math.min(100, Math.round(100 * item.bytes / (item.sizeLimitBytes || channel?.sizeLimitBytes || 1)));
    return `<div class="dl-product dl-stack" data-item="${esc(id)}">
      <div class="dl-flex">
        <b>${esc(channel?.name || id)}</b><span class="dl-badge">${item.format.toUpperCase()}</span>
        ${job.settings.redirectSelection ? `<span class="dl-badge">${esc(channelKey(item))}</span>` : ''}
        ${checkBadge(item.summary)}
        <button type="button" class="dl-btn dl-ghost" data-action="spec">${icon('info', 13)}渠道规格</button>
      </div>
      <div class="dl-meta"><span>${d.size} · ${size(item)}</span><code>${esc(item.filename)}</code></div>
      <progress max="100" value="${pct}" aria-label="包体占比"></progress>
      ${item.adapter ? '<p class="dl-muted">此包由本机适配 Adikteev 的 Cocos 页面结构。</p>' : ''}
      <div class="dl-flex">
        ${button('preview', '试玩', 'play')}${button('tracking', '埋点', 'activity')}
        ${button('validate', d.validate, 'list-checks')}
        ${link(jobUrl(job, 'download/' + id), d.download)}
        ${link(detailUrl(job, item, 'report'), '校验报告')}
      </div>
      <div class="dl-report" aria-live="polite"><span class="dl-muted">${d.loading}</span></div>
    </div>`;
  }
  function reportHTML(report) {
    const issues = warnings(report);
    const allPassed = report.results.filter((rule) => rule.status === 'pass');
    const rows = (rules) => rules.map((rule) =>
      `<li class="dl-rule"><span class="dl-${rule.status === 'fail' ? 'bad' : rule.status === 'warning' ? 'warn' : 'muted'}">${esc(rule.message)}</span>
        ${rule.status !== 'pass' && rule.recommendation ? `<p>${esc(text(d.ruleRecommendation, rule))}</p>` : ''}
        ${rule.evidence ? `<code>${esc(text(d.ruleEvidence, rule))}</code>` : ''}</li>`).join('');
    const section = (key, rules, open = false) =>
      `<details class="dl-rules"${open ? ' open' : ''}><summary>${icon('chevron-right', 14)}${key} (${rules.length})</summary>
        <ul>${rows(rules)}</ul></details>`;
    return `<div class="dl-stack">
      <div class="dl-flex"><b>${d.checkResults}</b>${checkBadge(report.summary)}
      <span class="dl-muted">${allPassed.length} 项本地检查通过</span>
      ${issues.length ? button('fix', d.agentFix, 'message-square', 'data-issue="true"') : ''}</div>
      ${issues.length ? `<ul>${rows(issues)}</ul>` : `<p class="dl-ok">${d.noFailingRules}</p>`}
      <div>${section('通过的规则', allPassed)}${section(d.manual, report.manualChecklist)}
      ${section(d.external, report.externalChecklist)}</div>
      <p class="dl-muted">SDK 模块由本机检查。事件是否送达、真机兼容性和平台审核仍需另外验证。</p>
    </div>`;
  }
  function jobHTML(job) {
    const open = expanded === job.id;
    const running = active(job);
    const selectedChannels = filter ? [filter] : job.settings.channels;
    const ids = versionIds(job.settings.redirectSelection);
    const many = selectedChannels.length * ids.length > 1;
    const items = job.artifacts.filter((item) => !filter || channelOf(item) === filter);
    const artifact = selected(job);
    const available = selectedChannels.filter((id) => items.some((item) => channelOf(item) === id));
    const validIds = artifact ? ids.filter((id) => items.some((item) =>
      channelOf(item) === channelOf(artifact) && channelKey(item) === id)) : [];
    const failed = (job.failures || []).filter((item) => !filter || item.channel === filter);
    const grouped = many && !!job.settings.redirectSelection;
    const tag = selectedChannels.length > 1
      ? text(b.groupChannels, { channels: selectedChannels.length }) : names(selectedChannels);
    const heading = job.settings.buildName || (grouped ? displayTime(job.created) + ' · ' + tag : names(selectedChannels));
    const total = selectedChannels.length * ids.length;
    const done = job.status === 'success';
    const summary = (job.settings.buildName || job.settings.redirectSelection ? tag + ' · ' : '') +
      (ids.length > 1 ? ids.length + ' 个版本 · ' : '') +
      (done ? items.length + ' 个产物 · ' : '') + 'v' + job.settings.version;
    const archive = job.settings.redirectSelection
      ? ctx.api('delivery/batch') + '?jobId=' + job.id : jobUrl(job, 'all.zip');
    return `<li class="dl-record" data-job="${job.id}">
      <div class="dl-summary">
        <button type="button" class="dl-toggle" data-action="expand" aria-expanded="${open}">
          ${icon(open ? 'chevron-down' : 'chevron-right', 15)}
          <span class="dl-job-label"><b title="${esc(heading)}">${esc(heading)}</b>
            ${grouped ? `<small>${esc(ids.map(versionLabel).join(' / '))}</small>
              <span class="dl-counts"><progress max="100" value="${running ? Number(job.progress) : 100}"></progress>
              ${running ? esc(status(job)) : failed.length || !done
                ? text(b.groupPartial, { succeeded: items.length, failed: failed.length || total })
                : text(b.groupDone, { succeeded: items.length, total })}</span>` :
                `<small>${esc(summary)} · ${displayTime(job.created)}</small>`}</span>
        </button>
        <span class="dl-${job.partial ? 'warn' : statusColor[job.status] || 'muted'}">${esc(status(job))}</span>
        ${running ? button('cancel', d.cancel, 'square') :
          button('rerun', job.partial ? '重试失败渠道' : b.rerun, 'rotate-ccw', isBusy())}
        ${done && (job.artifacts.length > 1 || job.partial) ? link(archive, b.download) : ''}
      </div>
      ${running ? `<div class="dl-progress"><progress max="100" value="${Number(job.progress) || 0}"></progress><span>${esc(job.stage)} · ${Number(job.progress) || 0}%</span></div>` : ''}
      ${open ? `<div class="dl-record-content dl-stack">
        <div class="dl-meta"><code title="${esc(job.sourceHash || '')}">#${job.id} · ${esc(job.sourceHash?.slice(0, 10) || '')}</code>
          ${duration(job)} <span>${job.settings.compress ? 'fflate' : '无压缩'}${job.settings.obfuscate ? ' · 混淆' : ''}</span></div>
        ${job.optimization && (job.settings.compressImages || job.settings.jsMinify || job.settings.cssMinify || job.settings.convertToWebP)
          ? `<p class="dl-muted">图片 ${job.optimization.images} 张 · 转 WebP ${job.optimization.webp} 张 · 图片节省 ${bytes(job.optimization.imageBytesSaved)} · CSS ${job.optimization.css} · JS ${job.optimization.js}</p>` : ''}
        ${job.error ? `<p class="dl-bad" role="alert">${esc(job.error)}</p>` : ''}
        ${failed.length ? `<details class="dl-rules dl-bad" open>
          <summary>${icon('chevron-right', 14)}${d.failureDetails} (${failed.length})</summary>
          <ul>${failed.map((item) => `<li>${esc(names([item.channel]))} · ${esc(channelKey(item))} · ${esc(item.error)}</li>`).join('')}</ul></details>` : ''}
        <div class="dl-flex">
          ${button('log', logId === job.id ? d.hideLog : d.showLog, 'terminal', 'aria-expanded="' + (logId === job.id) + '"')}
          ${!running ? button('edit', d.reexport, 'settings-2', isBusy()) : ''}
          ${job.error || failed.length ? button('fix', d.agentFix, 'message-square') : ''}
          ${done ? link(jobUrl(job, 'report'), '构建记录') : ''}
        </div>
        ${logId === job.id ? `<div class="dl-log"><div class="dl-flex"><b>${d.log}</b>
          ${button('copy', d.copyLog, 'copy')}</div><pre tabindex="0">${d.loading}</pre></div>` : ''}
        ${many && done && artifact ? `<div class="dl-pickers">
          ${available.length > 1 ? `<label>${d.channel}<select name="item-channel" aria-label="产物渠道">${available.map((id) =>
            `<option value="${id}"${id === channelOf(artifact) ? ' selected' : ''}>${esc(names([id]))}</option>`).join('')}</select></label>` : ''}
          ${validIds.length > 1 ? `<label>版本<select name="item-version" aria-label="产物版本">${validIds.map((id) =>
            `<option value="${id}"${id === channelKey(artifact) ? ' selected' : ''}>${id}</option>`).join('')}</select></label>` : ''}
        </div>` : ''}
        ${done && artifact ? product(job, artifact) : ''}
      </div>` : ''}
    </li>`;
  }

  let loadedReport = null;
  let reportRequest = 0;
  let cachedLog;
  async function readLog(job, token) {
    const pre = query('.dl-log pre');
    if (!pre) return;
    if (cachedLog?.id === job.id) pre.textContent = cachedLog.value;
    try {
      const value = await ctx.request(jobUrl(job, 'log'));
      if (token !== sequence || stopped || logId !== job.id) return;
      cachedLog = { id: job.id, value: String(value) };
      pre.textContent = cachedLog.value || d.logEmpty;
      pre.scrollTop = pre.scrollHeight;
    } catch (e) {
      if (token === sequence) pre.textContent = e.message;
    }
  }
  async function readReport(job, item, force = false) {
    const box = query('.dl-report');
    const button = query('.dl-product [data-action=validate]');
    if (!box) return;
    const key = artifactKey(job, item);
    const seq = ++reportRequest;
    if (!force && loadedReport?.key === key) {
      box.innerHTML = reportHTML(loadedReport.value);
      return;
    }
    if (button) button.disabled = true;
    box.textContent = force ? d.validating : d.loading;
    try {
      const data = force
        ? await ctx.request(ctx.api('delivery/validate'), { jobId: job.id, artifactId: item.id })
        : await ctx.request(detailUrl(job, item, 'detail'));
      if (seq !== reportRequest || stopped || !box.isConnected) return;
      loadedReport = { key, value: data.report };
      box.innerHTML = reportHTML(data.report);
      if (force) ctx.toast('已重新读取并校验本地产物', 'success');
    } catch (e) {
      if (seq !== reportRequest || stopped) return;
      loadedReport = null;
      box.textContent = d.validationUnavailable + ' · ' + e.message;
    } finally {
      if (button && seq === reportRequest) button.disabled = false;
    }
  }
  function render() {
    if (stopped) return;
    const token = ++sequence;
    renderHeader();
    const container = query('.dl-records');
    if (!container) return;
    const scroll = container.scrollTop;
    const list = filterJobs();
    if (firstLoad && catalog) {
      if (!expanded && list[0]?.settings?.redirectSelection) expanded = list[0].id;
      firstLoad = false;
    }
    if (!catalog) {
      container.innerHTML = `<p class="dl-empty">${error ? d.loadFailed : d.loading}</p>`;
      return;
    }
    container.innerHTML = list.length
      ? `<ul class="dl-stack" aria-label="${d.exportsTab}">${list.map(jobHTML).join('')}</ul>
        <button type="button" class="dl-all" data-action="playables">查看全部构建记录</button>`
      : `<div class="dl-empty"><span class="dl-empty-mark">${icon('rocket', 28)}</span>
        <h3>${filter ? esc(text(d.channelNoExports, { channel: names([filter]) })) : d.exportsEmpty}</h3>
        <p>${d.exportsEmptyHint}</p></div>`;
    container.scrollTop = scroll;
    const job = list.find((job) => job.id === expanded);
    if (job) {
      if (logId === job.id) void readLog(job, token);
      const item = selected(job);
      if (item) void readReport(job, item);
    }
    alert(error);
  }
  function submitted(job) {
    if (stopped) return;
    filter = '';
    current = logId = '';
    expanded = job?.id || jobs()[0]?.id || '';
    alert('');
    render();
    query('.dl-records').scrollTop = 0;
    ctx.toast('导出任务已提交', 'success');
  }
  function setup(batch, settings) {
    if (modal?.open || !catalog) return;
    if (busy()) { ctx.toast('当前工程正在构建，请等待完成或取消。'); return; }
    modal = configure(el, ctx, catalog, { batch, settings, onSubmitted: submitted });
  }
  async function load() {
    try {
      catalog = await ctx.request(ctx.api('delivery/catalog'));
      if (stopped) return;
      channels = new Map(catalog.channels.map((row) => [row.id, row]));
      if (embedded) {
        el.replaceChildren();
        modal = configure(el, ctx, catalog, {
          batch: true, embedded: true, settings: initial.settings,
          onSubmitted(job) { ctx.open('export', { jobId: job?.id }); },
        });
        return;
      }
      if (!channels.has(filter)) filter = '';
      alert('');
      render();
      if (initial.batch || initial.configure) {
        const settings = initial.settings || find(initial.jobId || initial.buildId)?.settings;
        setup(!!(initial.batch || settings?.redirectSelection), settings);
      }
    } catch (e) {
      if (!stopped) { alert(e.message); render(); }
    }
  }
  function fix(job, item, issue) {
    const lines = [];
    if (job.error || (job.partial && !issue)) {
      const error = job.error || job.failures.slice(0, 5).map((f) => f.id + ' · ' + f.error).join('\n');
      lines.push(text(d.fixPromptBuildFailed, { channel: names(job.settings.channels) }),
        text(d.fixPromptError, { error }), text(d.fixPromptStage, { stage: job.stage }));
    } else if (item && loadedReport?.key === artifactKey(job, item)) {
      const issues = warnings(loadedReport.value);
      const rule = issues.find((r) => r.status === 'fail') || issues[0];
      if (!rule) return;
      lines.push(text(d.fixPromptTitle, { channel: names([channelOf(item)]), ruleId: rule.ruleId }),
        text(d.fixPromptRule, rule), text(d.fixPromptRecommendation, rule));
      if (rule.evidence) lines.push(text(d.fixPromptEvidence, rule));
    }
    if (!lines.length) return;
    lines.push('本机构建 ' + job.id + '，源码摘要 ' + (job.sourceHash || '未知') + '。',
      '请先查看工程和本机构建日志，给出最小修改并验证。不要猜测商店链接，不要对外发布。');
    ctx.emit('compose', { text: lines.join('\n') });
    ctx.toast('修复说明已填入对话框');
  }
  async function click(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn || !btn.closest('.dl-root') || btn.disabled || stopped || (embedded && catalog)) return;
    const action = btn.dataset.action;
    const job = find(btn.closest('[data-job]')?.dataset.job);
    const item = job && selected(job);
    try {
      if (action === 'new') return setup(false);
      if (action === 'batch') return setup(true);
      if (action === 'playables') return ctx.open('playables');
      if (action === 'refresh') {
        btn.disabled = true;
        loadedReport = null;
        await ctx.refresh();
        if (!catalog) return load();
        alert(''); render(); return;
      }
      if (!job) return;
      if (action === 'expand') {
        expanded = expanded === job.id ? '' : job.id;
        current = logId = '';
        render();
      }
      if (action === 'edit') setup(!!job.settings.redirectSelection, job.settings);
      if (action === 'log') { logId = logId === job.id ? '' : job.id; render(); }
      if (action === 'spec' && item) showSpecs(el, ctx, channels.get(channelOf(item)));
      if (action === 'fix') fix(job, item, btn.dataset.issue);
      if (action === 'validate' && item) await readReport(job, item, true);
      if (['preview', 'tracking'].includes(action) && item) ctx.open(action, { jobId: job.id, channel: item.id });
      if (action === 'copy') {
        const pre = query('.dl-log pre');
        try {
          await navigator.clipboard.writeText(pre.textContent);
          ctx.toast(d.logCopied, 'success');
        } catch {
          const range = document.createRange();
          range.selectNodeContents(pre);
          const selection = window.getSelection();
          selection.removeAllRanges(); selection.addRange(range);
          ctx.toast(d.logCopyFailed);
        }
      }
      if (action === 'cancel') {
        btn.disabled = true;
        await ctx.request(jobUrl(job, 'cancel'), {});
        await ctx.refresh();
        if (!stopped) render();
      }
      if (action === 'rerun' && !busy() && !loading) {
        loading = true;
        render();
        const settings = job.partial
          ? { ...job.settings, channels: [...new Set(job.failures.map((f) => f.channel))] } : job.settings;
        try { submitted(await ctx.build('export', settings)); }
        finally { loading = false; render(); }
      }
    } catch (e) {
      if (!stopped) { btn.disabled = false; alert(e.message); }
    }
  }
  function change(event) {
    const { name, value } = event.target;
    if (name === 'history-channel') {
      filter = value;
      expanded = filter && filterJobs()[0]?.id || '';
      logId = current = '';
      render();
      return;
    }
    if (name !== 'item-channel' && name !== 'item-version') return;
    const job = find(expanded);
    const item = job && selected(job);
    if (!item) return;
    const channel = name === 'item-channel' ? value : channelOf(item);
    const version = name === 'item-version' ? value : channelKey(item);
    current = job.artifacts.find((row) => channelOf(row) === channel && channelKey(row) === version)?.id ||
      job.artifacts.find((row) => channelOf(row) === channel)?.id || channel;
    render();
  }
  const update = () => {
    const fingerprint = ctx.jobs.map((job) =>
      [job.id, job.status, job.stage, job.progress, job.ended, job.artifacts?.length].join('/')).join('|');
    if (stopped || fingerprint === prevState) return;
    prevState = fingerprint;
    modal?.syncBuildState?.();
    if (embedded && catalog) {
      query('.dl-builder')?.syncBuildState?.();
      return;
    }
    render();
  };
  const off = ctx.on('state', update);
  el.addEventListener('change', change);
  el.addEventListener('click', click);
  renderHeader();
  void load();
  return {
    destroy() {
      stopped = true;
      off?.();
      el.removeEventListener('change', change);
      el.removeEventListener('click', click);
      for (const dialog of el.querySelectorAll('dialog.dl-modal')) dialog.close();
      el.replaceChildren();
    },
    update,
  };
}
