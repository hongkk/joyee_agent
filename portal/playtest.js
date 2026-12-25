// Mounted in the preview diagnostics drawer. The server owns runs and videos;
// only an explicitly started input capture can add events to the local draft.
const live = new Set(['checking', 'preparing', 'running', 'recording', 'encoding']);
const actions = {
  tap: ['mouse-pointer-click', '点击', { x: 0.5, y: 0.5, ms: 50 }],
  drag: ['move', '拖动', { x: 0.3, y: 0.5, x2: 0.7, y2: 0.5, ms: 350 }],
  press: ['keyboard', '按键', { key: 'Space', ms: 60 }],
  wait: ['clock', '等待', { ms: 500 }],
  assert: ['list-checks', '检查事件', { event: 'playcraftInit', ms: 2000 }],
  snapshot: ['camera', '关键帧', {}],
};
const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Space', 'Escape', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
function coords(step) {
  const pair = (x, y) => [x, y].map(n => Math.round(n * 1000) / 10 + '%').join(', ');
  if (step.action === 'tap') return pair(step.x, step.y);
  if (step.action === 'drag') return pair(step.x, step.y) + ' → ' + pair(step.x2, step.y2);
  if (step.action === 'press') return step.key;
  if (step.action === 'assert') return step.event;
  if (step.action === 'wait') return step.ms + ' ms';
  return '';
}
const statusNames = {
  checking: '正在校验', preparing: '准备录制', running: '正在试跑', recording: '正在录制',
  encoding: '正在编码', cancelled: '已取消', failed: '失败', completed: '已完成',
};
const bounded = (v, min, max) => Math.max(min, Math.min(max, Math.round(v)));
const blank = () => ({ width: 390, height: 844, dpr: 1, steps: [] });
const viewportText = v => v ? `${v.width} × ${v.height}${v.dpr > 1 ? ' @' + v.dpr + 'x' : ''}` : '—';
function jellyPlan(channel) {
  const steps = [
    { action: 'assert', event: 'playcraftInit' },
    { action: 'wait', ms: 450 },
    { action: 'tap', x: 0.428, y: 0.56 },
    { action: 'wait', ms: 680 },
  ];
  if (channel === 'applovin') steps.push({ action: 'assert', event: 'CHALLENGE_STARTED' });
  if (channel === 'mintegral') steps.push({ action: 'assert', event: 'action2' });
  steps.push({ action: 'snapshot' });
  return { ...blank(), steps };
}
function date(ms) {
  return new Date(ms).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
export function mount(el, ctx, options = {}) {
  const { iframe, jobId, channel } = options;
  const { icon, esc } = ctx;
  const base = ctx.api('playtest/');
  const project = ctx.project;
  const api = (op, body) => ctx.request(base + op, body);
  let destroyed = false, loading = true, pending = false, capture = null;
  let tab = 'plan', plan = options.plan ? structuredClone(options.plan) : blank();
  let jsonMode = false, raw = '', openStep = -1, message = '', messageType = 'info';
  let runs = [], active = null, report = null, selected = '', pollTimer = 0, captureTimer = 0;
  let autoReport = false, loadingReport = false, dirty = false, reconnecting = false;
  let exportDialog = null;
  function menuLocked() { return live.has(active?.status); }
  const busy = () => pending || capture !== null || live.has(active?.status);
  const disabled = condition => condition ? ' disabled' : '';
  const button = (op, glyph, label, title = label, extra = '') =>
    `<button type="button" data-pt="${op}" aria-label="${esc(title)}" title="${esc(title)}" ${extra}>${icon(glyph, 14)}${label ? '<span>' + esc(label) + '</span>' : ''}</button>`;
  el.classList.add('pc-playtest');
  function notice(text, type = 'info') {
    message = text;
    messageType = type;
  }
  function statusBar() {
    const a = active;
    if (!live.has(a?.status)) return '';
    return `<div class="pt-progress"><div class="pt-line"><span class="pt-dot"></span>
      <span class="pt-grow">${esc(a.detail || statusNames[a.status])}</span>${button('cancel','square','取消')}</div>
      <progress value="${a.elapsedMs ?? a.passed}" max="${a.targetMs ?? a.total}"></progress></div>`;
  }
  function fields(step, index) {
    const entries = Object.entries(actions[step.action][2]);
    const fields = entries.map(([key, fallback]) => {
      let input;
      if (key === 'key') {
        input = `<select data-field="key">${keys.map(k => `<option ${step.key === k ? 'selected' : ''}>${k}</option>`).join('')}</select>`;
      } else if (key === 'event') {
        input = `<input data-field="event" value="${esc(step.event || '')}" maxlength="80" spellcheck="false">`;
      } else {
        input = `<input data-field="${key}" type="number" ${key === 'ms' ? 'min="1" max="30000"' : 'min="0" max="1" step="0.01"'} value="${esc(String(step[key] ?? fallback))}">`;
      }
      return `<label class="pt-${key}">${key === 'event' ? '事件名' : key}${input}</label>`;
    }).join('');
    return `<div class="pt-fields">${fields}</div><div class="pt-line pt-end">
      ${button('up', 'arrow-up', '', '上移一步', disabled(index === 0))}
      ${button('down', 'arrow-down', '', '下移一步', disabled(index === plan.steps.length - 1))}
      ${button('duplicate','copy','','复制此步')}${button('remove','trash-2','','删除此步')}</div>`;
  }
  function editor() {
    if (jsonMode) return `<textarea class="pt-json" spellcheck="false" aria-label="试玩计划 JSON">${esc(raw)}</textarea>`;
    return `<div class="pt-line pt-size">
      <label>宽<input type="number" min="100" max="2160" data-size="width" value="${esc(String(plan.width))}"></label>
      <label>高<input type="number" min="100" max="2160" data-size="height" value="${esc(String(plan.height))}"></label>
      <label>DPR<select data-size="dpr">${[1, 2, 3].map(k => `<option ${(plan.dpr || 1) === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
    </div>
    ${plan.steps.length ? `<ol class="pt-steps">${plan.steps.map((s,i) => `<li data-index="${i}" class="${openStep === i ? 'pt-open' : ''}">
      <button type="button" data-pt="edit" aria-expanded="${openStep === i}"><span class="pt-number">${i + 1}</span>${icon(actions[s.action]?.[0] || 'circle', 14)}
      <span>${actions[s.action]?.[1] || '未知'}</span><span class="pt-coords">${esc(String(coords(s)))}</span>${icon(openStep === i ? 'chevron-up' : 'chevron-down', 12)}</button>
      ${openStep === i && Object.hasOwn(actions, s.action) ? fields(s, i) : ''}</li>`).join('')}</ol>` : `<div class="pt-empty">
        ${icon('mouse-pointer-click', 23)}<strong>尚无试玩计划</strong>
        <p>从游戏初始画面开始采集，或在下方添加动作。只会记录游戏内的点击、拖动和支持的按键。</p>
        ${project.kind === 'jelly' ? button('jelly', 'gamepad-2', '载入果冻示例') : ''}
      </div>`}
    <div class="pt-line pt-add"><select aria-label="动作" id="pt-action">${Object.entries(actions).map(([a, [, label]]) => `<option value="${a}">${label}</option>`).join('')}</select>
      ${button('add','plus','添加一步')}${button('clear','list-x','','清空计划',disabled(!plan.steps.length))}</div>`;
  }
  function planView() {
    if (capture) return `<div class="pt-capturing"><div class="pt-line"><span class="pt-dot"></span><strong>${capture.ready ? '正在采集操作' : '正在连接预览'}</strong>
      <span class="pt-grow"></span>${esc(String(plan.steps.length))} 步</div>
      <p>点击游戏开始。只采集游戏中的单指操作和方向键、空格、回车、Escape、WASD。停止后可编辑、试跑、录制。</p>
      <div class="pt-line">${button('stop-capture','square','停止采集','停止采集','class="pt-primary"')}${button('abandon','x','放弃')}</div>
      <ol class="pt-steps">${plan.steps.slice(-8).reverse().map(s => `<li>${actions[s.action][1]}　${esc(String(coords(s)))}</li>`).join('')}</ol></div>`;
    return `<fieldset ${disabled(busy())}><div class="pt-line">${button('capture','circle-dot','采集操作','重新从游戏中采集操作','class="pt-wide" ' + disabled(!iframe || !jobId))}
      ${button('assistant','sparkles','让 AI 规划','将试玩要求填入 Agent 对话框')}</div>
      <div class="pt-line pt-tools"><strong>试玩计划${dirty ? ' ·' : ''}</strong><span class="pt-grow"></span>
      ${button('mode',jsonMode ? 'list' : 'braces',jsonMode ? '列表' : 'JSON')}
      ${button('check','list-checks','','校验计划')}${button('save','save','','保存计划')}${button('restore','rotate-ccw','','恢复上次保存的计划')}</div>
      ${editor()}
      <div class="pt-line pt-import">
        ${button('import', 'file-up', '导入计划')}
        ${button('download', 'file-down', '下载计划', '下载 plan.json', disabled(!plan.steps.length && !jsonMode))}
      </div>
      <details class="pt-help"><summary>输入规则与录制范围</summary>
        <p>x、y 从左上角起，0 到 1 表示相对水平和垂直位置。ms 为毫秒。事件检查会等待当前游戏启动以来的对应事件。</p>
        <p>录制先在本机 Chrome 或 Edge 中试跑，再从初始画面重新执行，生成静音 MP4。不会录制桌面、对话或麦克风。游戏中的随机内容可能改变结果。</p></details></fieldset>`;
  }
  function footer() {
    if (menuLocked() || capture || tab !== 'plan' || loading) return '';
    const off = disabled(pending || !jobId || (!jsonMode && !plan.steps.length));
    return `<div class="pt-footer"><span>${jobId ? esc(`${channel || '默认渠道'} · ${jobId.slice(0, 8)}`) : '请先生成可用预览'}</span>
      <div class="pt-line">${button('run','play','试跑','在隔离浏览器试跑并保存计划',off)}
      ${button('record','clapperboard','录制','试跑通过后录制 MP4','class="pt-primary" ' + off)}
      ${button('export-video','video','导出视频','选择清晰度、帧率和最短时长',disabled(!jobId || pending))}</div></div>`;
  }

  function history() {
    if (!runs.length) return `<div class="pt-empty">${icon('clapperboard', 24)}<strong>暂无录屏记录</strong><p>完成一次试跑或录制后，报告会保存在本机工程中。</p>${button('refresh','refresh-cw','刷新')}</div>`;
    const current = runs.find(r => r.id === selected);
    if (current) {
      const r = current;
      const data = report?.id === r.id ? report : null;
      const steps = data?.trace?.length ? data : data?.dryRun;
      return `<div class="pt-line pt-heading">${button('all','chevron-left','录屏列表')}
        <span class="pt-grow"></span><span>${esc(date(r.created))}</span></div>
        <div class="pt-report"><strong>${r.mode === 'record' ? '试玩录像' : '试跑报告'} · ${statusNames[r.status] || '未知'}</strong>
        <span>${esc(r.channel)} · ${esc(r.jobId)} · ${esc(viewportText(r.viewport))}</span>
        ${r.url ? `<video controls playsinline preload="metadata" src="${esc(r.url)}" poster="${esc(r.coverUrl || '')}"></video>` : ''}
        <div class="pt-facts"><div><b>${r.steps.passed}/${r.steps.total}</b>步骤通过</div><div><b>${(r.durationMs / 1000).toFixed(1)} 秒</b>${r.url ? '视频时长' : '试跑时长'}</div><div><b>${r.endingReached ? '已到达' : '未观察到'}</b>结算事件</div></div>
        ${r.error ? `<p class="pt-error">${esc(r.error)}</p>` : ''}
        <div class="pt-line pt-wrap">
          ${r.url ? `<a href="${esc(r.url)}?download" download>${icon('download',13)} MP4</a>` : ''}
          <a download="playtest-${esc(r.id)}.json" href="${esc(r.reportUrl)}">${icon('file-down',13)} 报告</a>
          ${button('reuse','rotate-ccw','使用计划','载入此计划，在当前预览试跑',disabled(!data || busy()))}
        </div>
        ${r.url ? button('dist','folder-open','在产物中查看') : ''}
        ${loadingReport ? '<span>正在载入报告…</span>' : ''}
        ${r.url && data?.video ? `<span>${data.video.renderMode === 'offline' ? '逐帧渲染 ' + data.video.samples + ' 帧 · 实际速度' : '实时采样'} ${data.video.captureFps} 帧/秒 · 编码 ${data.video.fps} 帧/秒 · 静音</span>` : ''}
        ${data?.recordingSpec ? `<span>${esc(data.recordingSpec.quality)} · 最短 ${data.recordingSpec.duration} 秒</span>` : ''}
        ${data?.dryRun && data?.trace ? `<span>试跑 ${data.dryRun.steps.passed} / ${data.dryRun.steps.total} 步 · ${data.dryRun.endingReached ? '到达结算' : '未观察到结算'}</span>` : ''}
        ${steps?.events?.length ? `<details open><summary>运行事件 · ${steps.events.length}</summary>
          <ul class="pt-log">${steps.events.map(e => `<li><time>${e.at < 0 ? '启动' : '+' + e.at + 'ms'}</time>${esc(e.name)}</li>`).join('')}</ul></details>` : ''}
        ${steps?.trace?.length ? `<details open><summary>执行步骤 · ${steps.trace.length}</summary>
          <ul class="pt-log">${steps.trace.map(t => `<li class="${t.passed ? '' : 'pt-error'}">
            <time>${t.step} · ${t.at}ms</time><span>${esc(t.action)} ${t.assertion ? esc(t.assertion.requested) + ' ' : ''}${t.observed && t.observed.name !== t.assertion?.requested ? '→ ' + esc(t.observed.name) + ' ' : ''}${t.passed ? '✓' : esc(t.error || '中止')}</span></li>
            ${t.snapshot ? `<li><a href="${esc(base + 'runs/' + r.id + '/' + t.snapshot.name)}" download><img alt="第 ${t.step} 步关键帧" src="${esc(base + 'runs/' + r.id + '/' + t.snapshot.name)}" loading="lazy"></a></li>` : ''}`).join('')}</ul></details>` : ''}
        ${r.sha256 ? `<details><summary>SHA-256</summary><code>${esc(r.sha256)}</code></details>` : ''}
        </div>`;
    }
    return `<div class="pt-line pt-heading"><strong>录屏列表 · ${runs.length}</strong><span class="pt-grow"></span>${button('refresh','refresh-cw','','刷新')}</div>
      <div class="pt-runs">${runs.map(r => `<button type="button" data-pt="detail" data-id="${esc(r.id)}">
        ${r.coverUrl ? `<img src="${esc(r.coverUrl)}" loading="lazy" alt="">` : icon('clapperboard',24)}
        <span class="pt-grow"><b>${r.mode === 'record' ? '试玩录像' : '试跑'} · ${esc(r.channel)}</b>
        <small class="${r.ok ? 'pt-ok' : 'pt-error'}">${statusNames[r.status] || '未知'} · ${r.steps.passed}/${r.steps.total} 步</small>
        <small>${esc(date(r.created))} · ${esc(r.jobId.slice(0, 6))}</small></span>${icon('chevron-right',14)}
      </button>`).join('')}</div>`;
  }
  function paint(scroll = false) {
    if (destroyed) return;
    const previous = scroll ? 0 : el.querySelector('.pt-scroll')?.scrollTop || 0;
    el.innerHTML = `<div class="pt-tabs">
      <button data-pt="plan-tab" type="button" class="${tab === 'plan' ? 'pt-active' : ''}">${icon('list-ordered',14)}试玩计划</button>
      <button data-pt="history-tab" type="button" class="${tab === 'history' ? 'pt-active' : ''}" ${disabled(capture)}>${icon('film',14)}录屏列表</button>
    </div>${statusBar()}
    ${message ? `<div role="status" class="pt-message pt-${messageType}"><span>${esc(message)}</span>${button('dismiss','x','','关闭提示')}</div>` : ''}
    <div class="pt-scroll">${loading ? '<div class="pt-empty">正在载入计划…</div>' : tab === 'plan' ? planView() : history()}</div>
    ${footer()}`;
    el.querySelector('.pt-scroll').scrollTop = previous;
  }
  function fail(err) {
    notice(err.message || '操作失败，请重试。', 'error');
    paint();
  }
  function patchProgress() {
    const progress = el.querySelector('.pt-progress');
    if (progress && live.has(active?.status)) progress.outerHTML = statusBar();
    else paint();
  }
  function watch() {
    clearTimeout(pollTimer);
    if (!destroyed && menuLocked()) pollTimer = setTimeout(async () => {
      const previous = active;
      try {
        const { active: next } = await api('state');
        if (destroyed) return;
        const id = active?.id;
        active = next;
        if (!menuLocked()) {
          const list = await api('list');
          if (destroyed) return;
          runs = list.runs;
          if (autoReport && runs.some(r => r.id === id)) {
            tab = 'history';
            notice('');
            await detail(id);
          } else {
            notice(next?.detail || '试玩已结束', next?.status === 'completed' ? 'ok' : 'info');
            paint();
          }
          autoReport = false;
        } else if (reconnecting) {
          notice('');
          paint();
        } else patchProgress();
        reconnecting = false;
      } catch (e) {
        if (destroyed) return;
        // A disconnection between a terminal status and its report must
        // not lose the pending report or submit a second recording.
        active = previous;
        reconnecting = true;
        notice('暂时无法获取试玩状态。正在重连…', 'error');
        paint();
      }
      watch();
    }, 650);
  }
  async function detail(id) {
    selected = id;
    loadingReport = true;
    paint(true);
    try {
      const item = await api('runs/' + id + '/report.json');
      if (!destroyed && selected === id) report = item;
    } finally {
      loadingReport = false;
      paint();
    }
  }
  async function reload() {
    const list = await api('list');
    if (destroyed) return;
    runs = list.runs;
    active = list.active;
    watch();
  }
  function setPlan(value, unsaved = false) {
    plan = value || blank();
    dirty = unsaved;
    jsonMode = false;
    openStep = -1;
    tab = 'plan';
  }
  async function parsed() {
    if (!jsonMode) return plan;
    let input;
    try { input = JSON.parse(raw); }
    catch { throw new Error('JSON 格式错误，请检查引号、逗号和括号。'); }
    return (await api('check', { plan: input })).plan;
  }
  function choosePlan() {
    const field = document.createElement('input');
    field.type = 'file';
    field.accept = '.json,application/json';
    field.addEventListener('change', async () => {
      const file = field.files?.[0];
      if (destroyed || !file || busy()) return;
      try {
        if (file.size > 64000) throw new Error('计划文件应不超过 64 KB。');
        let input;
        try { input = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
        catch { throw new Error('请选择有效的 JSON 试玩计划。'); }
        const checked = await api('check', { plan: input });
        if (destroyed || busy()) return;
        setPlan(checked.plan, true);
        notice('已导入 ' + plan.steps.length + ' 步，请保存或试跑。', 'ok');
        paint(true);
      } catch (e) { fail(e); }
    }, { once: true });
    field.click();
  }
  function openExport() {
    if (destroyed || exportDialog) return;
    if (busy() || !jobId) {
      notice('请等待当前任务完成，并先生成可用的游戏预览。');
      paint();
      return;
    }
    const hasPlan = Boolean(plan.steps.length || jsonMode);
    const dialog = document.createElement('dialog');
    dialog.className = 'pt-export';
    dialog.setAttribute('aria-label','导出视频');
    dialog.innerHTML = `<form>
      <header class="pt-line">${icon('video',17)}<strong>导出视频</strong><span class="pt-grow"></span>
        <button type="button" data-export-close aria-label="关闭">${icon('x',17)}</button></header>
      <p>在本机隔离浏览器中录制游戏，输出静音 MP4。清晰度与帧率越高，视频编码时间越长。</p>
      <label><span>录制时长（秒）</span><input type="number" min="5" max="60" value="10" name="duration" required></label>
      <label><span>清晰度</span><select name="quality">
        <option value="360p">360p · 快速预览</option><option value="480p">480p · 日常检查</option>
        <option value="720p" selected>720p · 推荐</option><option value="1080p">1080p · 高清</option>
        <option value="1440p">1440p · 2K</option><option value="2160p">2160p · 4K</option>
      </select></label>
      <label><span>帧率</span><select name="frameRate"><option value="30">30 FPS</option><option value="60">60 FPS</option></select></label>
      <label><span>渲染方式</span><select name="renderMode"><option value="offline">离线逐帧渲染</option><option value="realtime">实时采样</option></select></label>
      <label class="pt-export-check"><input type="checkbox" name="usePlan" ${hasPlan ? 'checked' : 'disabled'}>使用当前试玩计划</label>
      <div class="pt-video-preview"></div>
      <p class="pt-render-help"></p>
      <div role="alert" class="pt-error"></div>
      <div class="pt-line pt-end"><button type="button" data-export-close>取消</button>
      <button type="submit" class="pt-primary">${icon('clapperboard',14)}开始录制</button></div></form>`;
    const form = dialog.querySelector('form');
    const controls = form.elements;
    function update() {
      const preview = dialog.querySelector('.pt-video-preview');
      try {
        const input = controls.usePlan.checked ? (jsonMode ? JSON.parse(raw) : plan) : { width:360, height:640 };
        const { width:w=390, height:h=844 } = input;
        if (![w,h].every(n=>Number.isInteger(n) && n>=100 && n<=2160)) throw new Error();
        const k = parseInt(controls.quality.value,10) / Math.min(w,h);
        const width = 2*Math.round(k*w/2), height = 2*Math.round(k*h/2);
        preview.textContent = `${width} × ${height} · ${controls.frameRate.value} FPS · ` +
          (controls.usePlan.checked ? '按计划操作' : '只录制自动运行画面');
      } catch {
        preview.textContent = '无法读取计划尺寸，请先校验当前试玩计划。';
      }
      const mode = controls.renderMode.value;
      dialog.querySelector('.pt-render-help').textContent = '至少录制所填时长。计划更长时会完整执行。' +
        (mode === 'offline'
          ? '逐帧推进浏览器时钟。部分依赖音频或工作线程的游戏请改用实时采样。'
          : '实时采样按本机性能输出，未及时捕获的帧会重复上一帧。报告显示实际取帧速度。');
    }
    dialog.querySelectorAll('[data-export-close]').forEach(b=>b.addEventListener('click',()=>dialog.close()));
    dialog.addEventListener('close',()=>{ dialog.remove(); exportDialog=null; },{once:true});
    dialog.addEventListener('input',update);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const use = controls.usePlan.checked;
        const input = use ? await parsed() : { width:360,height:640,steps:[{action:'assert',event:'playcraftInit'}] };
        if (destroyed || !dialog.open) return;
        const video = {quality:controls.quality.value,frameRate:+controls.frameRate.value,
          duration:+controls.duration.value,renderMode:controls.renderMode.value};
        const next = await api('export',{ jobId, channel, plan:input, video, savePlan:use });
        if (destroyed) return;
        if (use) setPlan(input);
        active = next.active;
        autoReport = true;
        dialog.close();
        paint(true);
        watch();
      } catch (e) {
        dialog.querySelector('[role=alert]').textContent = e.message;
        btn.disabled = false;
      }
    });
    exportDialog = dialog;
    el.appendChild(dialog);
    update();
    dialog.showModal();
  }
  function endCapture(discard) {
    clearTimeout(captureTimer);
    if (!capture) return;
    iframe?.contentWindow?.postMessage({ type: 'playtest-capture', session: capture.session, start: false }, '*');
    if (discard || !plan.steps.length) {
      setPlan(capture.previous, capture.dirty);
      notice(discard ? '已放弃本次采集' : '未采集到操作，已保留原计划。');
    } else {
      setPlan(plan, true);
      notice('已采集 ' + plan.steps.length + ' 步。试跑或保存后可在本机恢复。', 'ok');
    }
    capture = null;
    paint();
  }
  function beginCapture() {
    if (!iframe?.contentWindow) throw new Error('请先载入可玩的构建预览。');
    capture = { session: crypto.randomUUID(), previous: plan, dirty, last: 0, ready: false };
    setPlan(blank());
    iframe.contentWindow.postMessage({ type: 'playtest-capture', session: capture.session, start: true }, '*');
    captureTimer = setTimeout(() => {
      if (!capture?.ready) {
        endCapture(true);
        fail(new Error('未能连接当前预览。请等待游戏加载完成再采集。'));
      }
    }, 2500);
  }
  function receive(event) {
    const d = event.data;
    if (!capture || event.source !== iframe?.contentWindow || d?.type !== 'playtest-captured' || d.session !== capture.session) return;
    if (d.ready && !capture.ready) {
      capture.ready = true;
      clearTimeout(captureTimer);
      if ([d.width, d.height].every(Number.isFinite)) {
        plan.width = bounded(d.width, 100, 2160);
        plan.height = bounded(d.height, 100, 2160);
      }
      captureTimer = setTimeout(() => endCapture(false), 120000);
      paint();
      return;
    }
    const s = d.step;
    if (!capture.ready || !s || !['tap', 'drag', 'press'].includes(s.action) || !Number.isSafeInteger(d.at)) return;
    if (s.action === 'press' && !keys.includes(s.key)) return;
    const input = { action: s.action };
    for (const key of Object.keys(actions[s.action][2])) {
      if (key === 'key') input.key = s.key;
      else if (key === 'ms') input.ms = Number.isFinite(s.ms) ? bounded(s.ms, 1, 5000) : 60;
      else if (Number.isFinite(s[key])) input[key] = Math.max(0, Math.min(1, s[key]));
      else return;
    }
    const delay = bounded(d.at - capture.last, 0, 30000);
    if (delay >= 30) plan.steps.push({ action: 'wait', ms: delay });
    plan.steps.push(input);
    capture.last = d.at + (input.ms || 0);
    if (plan.steps.length >= 239) endCapture(false);
    else paint();
  }

  async function dispatch(btn) {
    const op = btn.dataset.pt;
    if (!op || btn.disabled || pending || destroyed) return;
    const index = Number(btn.closest('[data-index]')?.dataset.index);
    const current = plan.steps[index];
    const replace = async () => !dirty || ctx.confirm('当前计划尚未保存，确认替换？', '替换试玩计划');
    const startJson = () => { jsonMode = true; raw = JSON.stringify(plan, null, 2); };
    notice('');
    let scroll = false;
    pending = true;
    try {
      switch (op) {
        case 'dismiss': break;
        case 'plan-tab': tab = 'plan'; scroll = true; break;
        case 'history-tab': tab = 'history'; selected = ''; scroll = true; await reload(); break;
        case 'all': selected = ''; scroll = true; break;
        case 'refresh': await reload(); break;
        case 'detail': await detail(btn.dataset.id); break;
        case 'dist':
          if (report?.id === selected) ctx.open('dist', { recordingId: selected, sha256: report.video?.sha256 });
          break;
        case 'reuse':
          if (report && await replace()) {
            setPlan(structuredClone(report.plan), true);
            scroll = true;
            const failure = (report.trace || report.dryRun?.trace || []).find(t => !t.passed);
            if (failure) {
              openStep = failure.step - 1;
              notice('已定位第 ' + failure.step + ' 步。请检查动作或调整事件检查的时机。');
            } else notice('已载入历史计划，执行时将使用当前预览。');
          }
          break;
        case 'jelly': setPlan(jellyPlan(channel), true); break;
        case 'export-video': queueMicrotask(openExport); break;
        case 'import':
          if (await replace()) choosePlan();
          break;
        case 'download': {
          const checked = await api('check', { plan: await parsed() });
          const file = new Blob([JSON.stringify(checked.plan, null, 2)], { type: 'application/json' });
          const link = document.createElement('a');
          link.href = URL.createObjectURL(file);
          link.download = 'plan.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 30000);
          break;
        }
        case 'assistant':
          ctx.emit('compose', {
            text: '请读取当前游戏源码，制定可重放的试玩计划。先试跑并核对事件，再录制试玩视频。请分别报告步骤通过数、是否到达结算和录像保存结果。',
            skills: [{ id: 'playcraft-playtest-recording', name: '试玩与录屏' }],
          });
          break;
        case 'capture':
          if (jsonMode) setPlan(await parsed(), dirty);
          beginCapture();
          break;
        case 'stop-capture': endCapture(false); break;
        case 'abandon': endCapture(true); break;
        case 'mode':
          if (jsonMode && !raw.trim()) setPlan(blank(), true);
          else if (jsonMode && !dirty && !plan.steps.length) setPlan(blank());
          else if (jsonMode) setPlan(await parsed(), dirty);
          else startJson();
          break;
        case 'clear':
          if (await ctx.confirm('清空本次草稿中的所有步骤？已保存的计划仍可恢复。', '清空试玩计划')) setPlan(blank(), true);
          break;
        case 'edit': openStep = openStep === index ? -1 : index; break;
        case 'up': case 'down': {
          const other = index + (op === 'up' ? -1 : 1);
          if (!plan.steps[other]) break;
          [plan.steps[index], plan.steps[other]] = [plan.steps[other], current];
          openStep = other;
          dirty = true;
          break;
        }
        case 'duplicate': case 'add': {
          if (plan.steps.length >= 240) throw new Error('计划最多 240 步。');
          if (op === 'add') {
            const action = el.querySelector('#pt-action').value;
            plan.steps.push({ action, ...actions[action][2] });
            openStep = plan.steps.length - 1;
          } else {
            plan.steps.splice(index + 1, 0, structuredClone(current));
            openStep = index + 1;
          }
          dirty = true;
          break;
        }
        case 'remove': plan.steps.splice(index, 1); openStep = -1; dirty = true; break;
        case 'restore':
          if (await replace()) {
            const { plan: saved } = await api('plan');
            if (!saved) throw new Error('还没有保存过试玩计划。');
            setPlan(saved);
            notice('已恢复上次保存的计划。', 'ok');
          }
          break;
        case 'save': case 'check': {
          const checked = await api(op === 'save' ? 'plan' : 'check', { plan: await parsed() });
          const restoreJson = jsonMode;
          setPlan(checked.plan, op === 'check' && dirty);
          if (restoreJson) startJson();
          notice((op === 'save' ? '已保存' : '校验通过') + ' · ' + plan.steps.length + ' 步', 'ok');
          break;
        }
        case 'run': case 'record': {
          if (!jobId) throw new Error('当前预览没有可用构建。');
          const input = await parsed();
          const next = await api('run', { plan: input, record: op === 'record', jobId, channel });
          setPlan(input);
          active = next.active;
          autoReport = true;
          watch();
          scroll = true;
          break;
        }
        case 'cancel':
          await api('cancel', { id: active.id });
          notice('正在停止当前试玩…');
          break;
      }
    } catch (e) {
      notice(e.message || '操作失败，请重试。', 'error');
    } finally {
      pending = false;
      paint(scroll);
      if (!destroyed && ['add', 'duplicate', 'up', 'down', 'reuse'].includes(op)) {
        el.querySelector('.pt-open')?.scrollIntoView({ block: 'nearest' });
      }
    }
  }
  function click(event) {
    const btn = event.target.closest('[data-pt]');
    if (btn && el.contains(btn)) dispatch(btn);
  }
  function input(event) {
    const field = event.target;
    if (field.classList.contains('pt-json')) raw = field.value;
    else if (field.dataset.size) plan[field.dataset.size] = +field.value;
    else if (field.dataset.field) {
      const index = Number(field.closest('[data-index]')?.dataset.index);
      const s = plan.steps[index];
      if (!s) return;
      s[field.dataset.field] = field.type === 'number' ? +field.value : field.value;
      field.closest('li').querySelector('.pt-coords').textContent = coords(s);
    } else return;
    dirty = true;
    const heading = el.querySelector('.pt-tools strong');
    if (heading) heading.textContent = '试玩计划 ·';
  }

  el.addEventListener('input', input);
  el.addEventListener('click', click);
  window.addEventListener('message', receive);
  paint();
  Promise.all([reload(), options.plan ? api('check', { plan: options.plan }) : api('plan')])
    .then(([, data]) => {
      if (destroyed) return;
      setPlan(data.plan, !!options.plan);
      loading = false;
      paint();
      if (options.exportVideo) openExport();
    }).catch(e => { loading = false; setPlan(blank()); fail(e); });
  return {
    destroy() {
      destroyed = true;
      if (exportDialog?.open) exportDialog.close();
      clearTimeout(pollTimer);
      if (capture) endCapture(true);
      el.removeEventListener('click', click);
      el.removeEventListener('input', input);
      window.removeEventListener('message', receive);
      el.replaceChildren();
    },
  };
}
