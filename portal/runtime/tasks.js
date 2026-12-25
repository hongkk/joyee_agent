const tabs = [
  ['all', '全部'], ['queued', '排队中'], ['running', '运行中'], ['failed', '失败'], ['done', '已完成'],
];
const symbols = { turn: 'messages-square', media: 'sparkles', build: 'package', playtest: 'video' };
const group = t => t.status === 'queued' ? 'queued' : t.active ? 'running' :
  ['interrupted', 'failed'].includes(t.status) ? 'failed' : 'done';
const time = n => n ? new Date(n).toLocaleString('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}) : '';
const duration = t => t.ended && t.started ? ' · ' + Math.max(0, (t.ended - t.started) / 1000).toFixed(1) + 's' : '';

export function show({ el, ctx, esc, icon, button, listen, request, click, copy, available }) {
  let filter = 'all', selected = '', info, data, timer, refreshTimer, generation = 0, detailSeq = 0;
  let target = ctx.detail?.jobId || ctx.detail?.turnId || ctx.detail?.taskId || '';
  const byId = id => data?.items.find(t => t.id === id);
  const action = (name, text, id = '', css = '', symbol) => button(name, text, symbol, {
    text: true, value: id, css: 'rt-small ' + css,
  });
  el.dataset.testid = 'runtime-tasks';
  el.innerHTML = `<header class="rt-head">
    <div class="rt-line"><div class="rt-fill"><h2>任务</h2>
      <p class="rt-dim">当前项目的预览发布、渠道构建、AIGC、对话和试玩任务。</p></div>
      ${button('refresh', '刷新任务', 'refresh-cw')}</div>
    <div class="rt-filters" role="group" aria-label="筛选任务"></div>
    <p class="rt-alert" role="alert"></p>
  </header><ul class="rt-list" aria-label="任务列表"><li>正在读取任务…</li></ul>`;
  const list = el.querySelector('.rt-list'), filters = el.querySelector('.rt-filters');
  const alert = el.querySelector('.rt-alert'), refresh = el.querySelector('[data-rt="refresh"]');

  function details(item) {
    if (selected !== item.id) return '';
    const infoReady = info?.item?.id === item.id;
    const caption = [
      '编号 ' + item.itemId,
      item.jobId && item.source !== 'build' ? '构建 ' + item.jobId : '',
      item.hash ? '源码 ' + item.hash.slice(0, 12) : '',
    ].filter(Boolean).join(' · ');
    return `<section class="rt-task-more">
      <div class="rt-line"><code class="rt-dim rt-fill">${esc(caption)}</code>
      ${button('copy-id', '复制任务编号', 'copy', { value: item.itemId })}</div>
      ${item.detail ? '<div>' + esc(item.detail) + '</div>' : ''}
      ${infoReady ? info.events.map(row => `<div class="rt-event" data-status="${esc(row.status)}">
        ${icon(row.status === 'failed' ? 'circle-alert' : row.status === 'completed' ? 'circle-check' : 'clock', 14)}
        <span>${esc(row.title)}${row.detail ? ' · ' + esc(row.detail) : ''}</span></div>`).join('') :
        '<p class="rt-dim">正在读取任务详情…</p>'}
      ${infoReady && info.output ? `<pre tabindex="0">${esc(info.output)}</pre>
        <div>${action('copy-output', '复制输出', item.id, '', 'copy')}</div>` : ''}
    </section>`;
  }
  function actions(t) {
    const controls = [];
    if (t.active) controls.push(action('stop', '停止', t.id, 'rt-danger', 'square'));
    if (t.source === 'build') {
      controls.push(action('history', '构建记录', t.id));
      if (t.status === 'completed') controls.push(action('preview', '查看预览', t.id));
      if (!t.active) controls.push(action(t.mode === 'export' ? 'export' : 'rebuild',
        t.mode === 'export' ? '去交付' : '重新构建', t.id));
    }
    if (t.source === 'media') controls.push(action('media', '前往 AIGC', t.id));
    if (t.source === 'playtest') {
      controls.push(action('preview', '前往试玩', t.id));
      const path = ctx.api('playtest/runs/' + t.runId + '/');
      if (t.hasReport) controls.push(`<a class="rt-btn rt-small" href="${esc(path)}report.json" download>下载报告</a>`);
      if (t.hasVideo) controls.push(`<a class="rt-btn rt-small" href="${esc(path)}playtest.mp4?download=1" download>下载视频</a>`);
    }
    if (t.sessionId) controls.push(action('session', t.status === 'approval' ? '去确认' : '打开会话', t.id,
      t.status === 'approval' ? 'rt-primary' : ''));
    return `<div class="rt-line rt-task-actions">${controls.join('')}</div>`;
  }
  function row(t) {
    const opened = selected === t.id;
    const progress = t.active && Number.isFinite(t.progress) ? Math.min(100, Math.max(0, t.progress)) : null;
    return `<li id="workspace-task-${esc(t.id)}" data-selected="${opened}">
      <button class="rt-open-task" type="button" data-rt="detail" data-value="${esc(t.id)}" aria-expanded="${opened}">
        ${icon(t.mode === 'preview' ? 'play' : symbols[t.source] || 'activity', 17)}
        <span class="rt-task-copy"><strong class="rt-ellipsis">${esc(t.title)}</strong>
          ${!opened && t.detail ? `<small class="rt-ellipsis">${esc(t.detail)}</small>` : ''}
          <small class="rt-ellipsis">${esc(time(t.created))}${duration(t)} · ${esc(t.itemId)}</small>
          ${progress === null ? '' : `<span class="rt-progress" role="progressbar" aria-valuenow="${progress}" aria-label="进度">
            <span style="width:${progress}%"></span></span>`}
        </span>
        <span class="rt-tag" data-status="${esc(t.status)}">${esc(t.partial ? '部分完成' : t.statusLabel)}${progress === null ? '' : ' ' + progress + '%'}</span>
        ${icon(opened ? 'chevron-up' : 'chevron-down', 15)}
      </button>
      ${t.error ? `<p class="rt-alert">${esc(t.error)}</p>` : ''}
      ${actions(t)}${details(t)}</li>`;
  }
  function render() {
    const all = data?.items || [];
    const counts = Object.fromEntries(tabs.map(([id]) => [id, id === 'all' ? all.length : all.filter(t => group(t) === id).length]));
    filters.innerHTML = tabs.map(([id, label]) =>
      `<button type="button" data-rt="filter" data-value="${id}" aria-pressed="${filter === id}">${label}<small>${counts[id]}</small></button>`
    ).join('');
    const rows = filter === 'all' ? all : all.filter(t => group(t) === filter);
    const focused = el.contains(document.activeElement) ? document.activeElement.dataset : null;
    const previous = list.scrollTop;
    const logY = list.querySelector('pre')?.scrollTop;
    list.innerHTML = rows.length ? rows.map(row).join('') : `<li class="rt-empty">
      ${icon('circle-check', 24)}<h3>${filter === 'all' ? '当前没有任务' : '当前筛选下没有任务'}</h3>
      <p>预览发布、渠道构建、AIGC、对话和试玩任务会显示在这里。</p>
      <div class="rt-line">${button('export', '去构建交付', '', { text: true })}
      ${button('preview', '去生成预览', '', { text: true })}</div></li>`;
    list.scrollTop = previous;
    const output = list.querySelector('pre');
    if (output) output.scrollTop = logY ?? output.scrollHeight;
    if (focused?.rt) Array.from(el.querySelectorAll('[data-rt]'))
      .find(node => node.dataset.rt === focused.rt && node.dataset.value === focused.value)?.focus({ preventScroll: true });
  }
  async function loadDetails(id) {
    const seq = ++detailSeq;
    if (!id) return;
    try {
      const value = await request('task?id=' + encodeURIComponent(id));
      if (!available() || seq !== detailSeq || selected !== id) return;
      info = value;
    } catch (e) {
      if (!available() || seq !== detailSeq) return;
      info = { item: { id }, output: e.message, events: [] };
    }
    render();
  }
  async function load() {
    if (!available()) return;
    const seq = ++generation;
    clearTimeout(timer);
    refresh.querySelector('svg')?.classList.add('rt-spin');
    try {
      const snapshot = await request('tasks');
      if (!available() || seq !== generation) return;
      const before = byId(selected);
      data = snapshot;
      alert.textContent = data.warnings.join(' · ');
      const found = target && data.items.find(t => t.itemId === target || t.id === target);
      if (found) { selected = found.id; filter = 'all'; target = ''; }
      if (selected && !byId(selected)) { selected = ''; info = null; }
      render();
      if (found) list.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' });
      if (selected && (found || !info || before?.active || byId(selected)?.active)) loadDetails(selected);
    } catch (e) {
      if (!available() || seq !== generation) return;
      alert.textContent = e.message;
      if (!data) list.innerHTML = '';
    } finally {
      if (available() && seq === generation) {
        refresh.querySelector('svg')?.classList.remove('rt-spin');
        timer = setTimeout(load, data?.items.some(t => t.active) ? 2200 : 15000);
      }
    }
  }
  click(async (name, value) => {
    const item = byId(value);
    if (name === 'filter') { filter = value; render(); filters.querySelector('[aria-pressed=true]')?.focus(); }
    else if (name === 'refresh') await load();
    else if (name === 'detail') {
      selected = selected === value ? '' : value;
      info = null; render(); await loadDetails(selected);
    } else if (name === 'stop' && item?.active) {
      if (await ctx.confirm('将停止「' + item.title + '」。已写入的文件会保留。', '停止任务') && available()) {
        await request('cancel', { id: value }); await load(); await ctx.refresh();
      }
    } else if (name === 'copy-id') await copy(value);
    else if (name === 'copy-output') await copy(info?.output);
    else if (name === 'session' && item) await ctx.open('agent', { sessionId: item.sessionId });
    else if (name === 'history' && item) await ctx.open('history', { jobId: item.jobId });
    else if (name === 'preview') await ctx.open('preview', { jobId: item?.jobId, runId: item?.runId });
    else if (name === 'export') await ctx.open('export');
    else if (name === 'media') await ctx.open('aigc', { taskId: item?.itemId });
    else if (name === 'rebuild') {
      const job = await ctx.build('preview'); target = job.id; await load();
    }
  });
  function soon() {
    clearTimeout(refreshTimer); refreshTimer = setTimeout(load, 250);
  }
  listen('agent', soon);
  listen('state', soon);
  load();
  return () => { clearTimeout(timer); clearTimeout(refreshTimer); };
}
