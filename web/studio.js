'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const html = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (t) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[t]
  );
const units = (n) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const date = (n) =>
  new Date(n).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
const clock = (n) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false });
const btn = (action, content, cls = '', attrs = '') =>
  `<button type="button" data-action="${action}" class="${cls}" ${attrs}>${content}</button>`;
const iconBtn = (a, i, t, other = '') => btn(a, ico(i), 'icon', `title="${t}" aria-label="${t}" ${other}`);
const tip = (t) =>
  `<span class="tip" tabindex="0" aria-label="${html(t)}" title="${html(t)}">${ico('info', 14)}</span>`;
const phases = { queued: '排队中', running: '构建中', success: '成功', failed: '失败', cancelled: '已取消' };
const pages = { preview: '游戏预览', files: '工程文件', tracking: '埋点验证', history: '构建记录' };
const devices = [
  [390, 760, '自适应手机'],
  [390, 844, 'iPhone 14'],
  [360, 640, '移动端 9:16'],
  [412, 915, 'Android'],
  [768, 1024, '平板 3:4'],
];
const ui = {
  page: 'preview',
  id: localStorage.getItem('project'),
  project: null,
  data: null,
  frame: null,
  host: 'applovin',
  loaded: false,
  events: [],
  jobKey: null,
  device: Number(localStorage.getItem('device')) || 0,
  wide: false,
  draft: null,
  tracking: null,
  file: '',
  files: [],
  dirty: false,
  pending: null,
  logTimer: null,
  timer: null,
  busy: false,
  modal: null,
  read: 0,
};
if (!devices[ui.device]) ui.device = 0;
const jobs = () => ui.data?.jobs.filter((j) => j.projectId === ui.id) || [];
const job = (id) => ui.data?.jobs.find((j) => j.id === id);
const active = (j) => j && ['running', 'queued'].includes(j.status);
const live = () => jobs().find(active);
const built = () => job(ui.project?.previewId);
const channel = (id) => ui.data.channels.find((c) => c.id === id) || { id, name: String(id || '') };
const api = (s) => '/api/projects/' + ui.id + '/' + s;
const jobUrl = (id, s) => '/api/jobs/' + id + '/' + s;
const getExport = (id, text = '打包下载') =>
  `<a href="${jobUrl(id, 'all.zip')}" class="btn accent">${ico('export', 16)}${text}</a>`;
const blank = (i, t, detail = '') => `<div class="empty">${ico(i, 36)}<h3>${t}</h3><p>${detail}</p></div>`;
const pic = (p) =>
  p.kind === 'jelly'
    ? '<img src="/jelly.svg" width="36" height="36" alt="">'
    : '<span class="cube">' + ico('box', 22) + '</span>';
function toast(message, type = 'success') {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML =
    ico(type === 'error' ? 'warning' : type === 'info' ? 'info' : 'success') +
    '<span>' +
    html(message) +
    '</span>';
  $('#toasts').append(t);
  setTimeout(() => t.remove(), type === 'error' ? 5800 : 3200);
}
async function request(url, body) {
  const opts =
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  let r;
  try {
    r = await fetch(url, { ...opts, cache: 'no-store', signal: AbortSignal.timeout(20000) });
  } catch {
    throw new Error('连接已中断，请检查本机工作台是否还在运行。');
  }
  const result = r.headers.get('content-type')?.includes('application/json')
    ? await r.json()
    : await r.text();
  if (!r.ok) throw new Error(result.error || '工作台请求失败');
  return result;
}
function modal(name, title, body, foot = '', extra = '') {
  closePopup();
  closeModal();
  const el = $('#dialog');
  el.className = extra;
  ui.modal = name;
  el.innerHTML = `<header><h2 id="dialogTitle">${title}</h2>${iconBtn('close', 'close', '关闭窗口')}</header><div class="modalBody">${body}</div>${foot ? '<footer>' + foot + '</footer>' : ''}`;
  el.showModal();
  el.querySelector('[autofocus]')?.focus();
}
function closeModal() {
  clearTimeout(ui.logTimer);
  if ($('#dialog').open) $('#dialog').close();
  ui.modal = null;
}
function closePopup() {
  $('#popup').hidden = true;
  ui.pop = null;
}
function popup(key, target, body, min = 190) {
  if (ui.pop === key) {
    closePopup();
    return;
  }
  ui.pop = key;
  const el = $('#popup'),
    r = target.getBoundingClientRect();
  el.className = key;
  el.innerHTML = body;
  el.hidden = false;
  el.style.minWidth = Math.min(innerWidth - 24, min) + 'px';
  el.style.left = Math.max(12, Math.min(innerWidth - 12 - el.offsetWidth, r.left)) + 'px';
  el.style.top =
    Math.max(
      8,
      Math.min(
        innerHeight - 12 - el.offsetHeight,
        r.bottom + 7 + el.offsetHeight > innerHeight - 12 ? r.top - el.offsetHeight - 7 : r.bottom + 7
      )
    ) + 'px';
}
function dismiss() {
  closePopup();
  $('#shell').classList.remove('menuOpen', 'inspectOpen');
  $('#veil').hidden = true;
}
function drawer(mode) {
  dismiss();
  $('#shell').classList.add(mode + 'Open');
  $('#veil').hidden = false;
}
function showGuide() {
  modal(
    'help',
    '使用指南',
    `<div class="guide">
  <section><h3>01　从模板创建工程</h3><p>左侧选择「新建工程」，使用果冻消消乐示例或 Cocos 基础模板。点工程名称可切换工程或重命名。</p></section>
  <section><h3>02　修改与编译</h3><p>在「工程文件」中复制目录，用本地编辑器修改 assets/scripts/game/GameRoot.ts 等文件。保存后点「重新编译」，工作台会在独立副本中运行 Cocos CLI。</p></section>
  <section><h3>03　试玩与埋点</h3><p>点相邻的同色果冻，12 步内消除 28 颗即可获胜。切到「埋点验证」看 SDK 消息。切换左上角的 AppLovin 或 Mintegral 可更换模拟宿主。下载按钮会被拦截。</p></section>
  <section><h3>04　打包与交付</h3><p>设置版本号、商店链接和渠道。源码未变时可复用编译结果。「构建记录」里可以查看日志、单独下载渠道包或下载包含检查报告的整包。</p></section>
  <p class="hint">当前 Devkit 通过 Facebook 适配器导出 Moloco。实时埋点仅覆盖 AppLovin 和 Mintegral。正式投放前，请替换测试链接，在目标广告平台进行真机验收。</p></div>`,
    btn('close', '知道了', 'btn accent')
  );
}
function showEnv() {
  const e = ui.data.environment;
  const fields = [
    ['Node.js', e.node],
    ['Cocos 起始模板', e.template],
    ['Cocos CLI', e.cli],
    ['实际编译引擎', e.engine],
    ['@playcraft/devkit', e.devkit],
    ['@playcraft/adsdk', e.adsdk],
    ['@playcraft/ads-tracking', e['ads-tracking']],
  ];
  modal(
    'env',
    '本机环境',
    `<div class="pairs">${fields.map(([k, v]) => `<div><span>${k}</span><b>${html(v || '未检测到')} <b class="light ${v ? 'green' : 'yellow'}"></b></b></div>`).join('')}</div>
  <p class="hint">版本根据本机安装信息读取。模板标注的 Creator 版本和实际编译的引擎版本分开显示。</p>
  <label class="label">工作区目录</label><div class="pathBox">${html(ui.data.home)}</div>`,
    btn('copyBase', ico('copy', 16) + '复制目录', 'btn') + btn('close', '完成', 'btn accent')
  );
}

function showProjects(el) {
  popup(
    'projects',
    el,
    `<strong class="popupTitle">切换工程</strong>${ui.data.projects.map((p) => btn('chooseProject', pic(p) + `<b>${html(p.name)}</b>${p.id === ui.id ? ico('check', 16) : ''}`, p.id === ui.id ? 'selected' : '', 'data-id="' + p.id + '"')).join('')}
  <hr>${btn('rename', ico('edit', 16) + '重命名当前工程')}${btn('new', ico('plus', 16) + '新建工程')}`,
    237
  );
}
function projectForm(rename = false) {
  dismiss();
  let index = 1;
  while (ui.data.projects.some((x) => x.name === '我的工程 ' + index)) index++;
  const value = rename ? ui.project.name : '我的工程 ' + index;
  modal(
    'project',
    rename ? '重命名工程' : '新建工程',
    `<form id="projectForm" data-rename="${rename}">
  <label class="label" for="projectName">工程名称</label>
  <input id="projectName" value="${html(value)}" required maxlength="40" placeholder="输入工程名称" autofocus autocomplete="off">
  ${
    rename
      ? ''
      : `<div class="label">选择 Cocos 模板</div><div class="templates">
  <label><input type="radio" name="kind" value="jelly" checked>${pic({ kind: 'jelly' })}<span><b>果冻消消乐</b><small>可直接试玩，含完整玩法和埋点示例</small></span>${ico('success')}</label>
  <label><input type="radio" name="kind" value="starter">${pic({ kind: 'starter' })}<span><b>Cocos 基础模板</b><small>内置示例按钮、广告 SDK 和场景入口</small></span>${ico('success')}</label></div>
  <p class="hint">新工程将保存在独立的本地目录，并自动编译一次。</p>`
  }
  <div class="formError" role="alert"></div></form>`,
    btn('close', '取消', 'btn') +
      `<button class="btn accent" form="projectForm">${rename ? '保存名称' : '创建并编译'}</button>`
  );
  $('#projectName').select();
}
function showStores() {
  modal(
    'stores',
    '商店链接',
    `<form id="storesForm">
  <label for="android" class="label">Google Play</label><input type="url" id="android" placeholder="https://play.google.com/store/apps/details?id=…" value="${html(ui.draft.android)}">
  <label for="ios" class="label">App Store</label><input type="url" id="ios" placeholder="https://apps.apple.com/app/id…" value="${html(ui.draft.ios)}">
  <p class="hint">空白项将使用示例地址，导出的文件仅供测试。正式投放前请填写对应商店中的真实应用链接。</p>
  <div class="formError" role="alert"></div></form>`,
    btn('close', '取消', 'btn') + '<button class="btn accent" form="storesForm">保存链接</button>'
  );
}
function renderInspector() {
  const tracking = ui.page === 'tracking';
  $('#inspectorTitle').innerHTML =
    `<h2>${ico(tracking ? 'tracking' : 'options', 19)}${tracking ? '埋点验证' : '导出设置'}</h2>${tracking ? iconBtn('rescan', 'refresh', '重新扫描源码') : iconBtn('defaults', 'reset', '恢复渠道、版本与构建选项默认值')}${iconBtn('dismiss', 'close', '收起面板', 'id="closeSide"')}`;
  if (tracking) {
    $('#inspectorBody').innerHTML = '<div id="checks"></div><div id="events"></div>';
    $('#inspectorFooter').innerHTML = btn('eventsDownload', ico('export') + '导出本次验证记录', 'btn block');
    drawEvents();
    checkSource();
    return;
  }
  const { channels, version, compress, obfuscate, android, ios } = ui.draft;
  const links = android && ios ? '已设置' : android || ios ? '已设置 1 项' : '未设置';
  $('#inspectorBody').innerHTML = `<section class="channelSection">
    <div class="line"><h3>投放渠道<span id="channelCount"></span></h3>${btn('all', '', 'link', 'id="toggleAll"')}</div>
    <div class="channels">${ui.data.channels.map((c) => `<label class="channel">${mark(c.id)}<span>${c.name}</span><small>${c.format.toUpperCase()}</small><input type="checkbox" class="check" name="net" aria-label="${c.name}" value="${c.id}" ${channels.includes(c.id) ? 'checked' : ''}><b>${ico('check', 13)}</b></label>`).join('')}</div>
    </section>
    <section class="optionsSection"><h3>构建选项</h3>
    <label class="line">版本号<input type="text" id="version" spellcheck="false" autocomplete="off" value="${html(version)}" aria-label="版本号" maxlength="11"></label>
    <label class="line">资源压缩 ${tip('使用 fflate 压缩最终 HTML。文件更小，首次打开时需解压。')}<input class="toggle" type="checkbox" role="switch" id="compress" ${compress ? 'checked' : ''}></label>
    <label class="line">代码混淆 ${tip('使用 Devkit 混淆业务脚本，耗时可能稍长。')}<input class="toggle" type="checkbox" role="switch" id="obfuscate" ${obfuscate ? 'checked' : ''}></label>
    </section>
    <section class="stores">${btn('stores', ico('link', 16) + '商店链接<span>' + links + '</span>' + ico('right', 15), 'line')}</section>`;
  $('#inspectorFooter').innerHTML = btn('export', '', 'btn accent block', 'id="export"');
  updateChoices();
}
function updateChoices() {
  if (!$('#export')) return;
  const n = ui.draft.channels.length;
  $('#channelCount').textContent = n + ' / ' + ui.data.channels.length;
  $('#toggleAll').textContent = n === ui.data.channels.length ? '取消全选' : '全选';
  const busy = live();
  $('#export').innerHTML =
    busy?.mode === 'export'
      ? '<i class="spinner"></i>正在导出 ' + busy.progress + '%'
      : ico('export', 19) + '导出渠道包' + (n ? ' (' + n + ')' : '');
  $('#export').disabled = !!busy || ui.busy || !n || !ui.data.environment.installed || !!ui.project.issue;
}
function markChanged() {
  ui.dirty = true;
  if ($('#version')) {
    ui.draft.version = $('#version').value.trim();
    ui.draft.channels = $$('input[name=net]:checked').map((e) => e.value);
    ui.draft.obfuscate = $('#obfuscate').checked;
    ui.draft.compress = $('#compress').checked;
    updateChoices();
  }
  localStorage.setItem('draft-' + ui.id, JSON.stringify(ui.draft));
}
async function saveDraft() {
  if (!ui.dirty || !ui.draft.channels.length) return;
  const body = JSON.stringify(ui.draft),
    id = ui.id;
  const result = await request(api('settings'), ui.draft);
  if (ui.id === id && body === JSON.stringify(ui.draft)) {
    ui.project.settings = result;
    ui.dirty = false;
    localStorage.removeItem('draft-' + id);
  }
}
async function startBuild(mode, confirmed = false) {
  if (ui.busy || live()) return;
  if (mode === 'export') {
    if (!ui.draft.channels.length) throw new Error('请至少选择一个渠道');
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ui.draft.version)) throw new Error('请输入 1.0.0 格式的版本号');
    if (!confirmed && (!ui.draft.android || !ui.draft.ios)) {
      modal(
        'confirm',
        '导出测试包',
        `<p class="bigText">${!ui.draft.android && !ui.draft.ios ? '两个商店链接均为空' : !ui.draft.android ? '尚未填写 Google Play 链接' : '尚未填写 App Store 链接'}。空白项将使用示例地址，无法跳转到你的应用。</p><p class="hint">测试包可用来验证包体、渠道适配和埋点。正式投放前请填写真实链接。</p>`,
        btn('stores', '填写商店链接', 'btn') + btn('exportTest', '导出测试包', 'btn accent')
      );
      return;
    }
  }
  dismiss();
  closeModal();
  ui.busy = true;
  updateChoices();
  try {
    const body = mode === 'export' ? { mode, settings: ui.draft } : { mode };
    const entry = await request(api('build'), body);
    ui.pending = entry.id;
    if (mode === 'export') {
      ui.dirty = false;
      localStorage.removeItem('draft-' + ui.id);
    }
    await sync();
  } finally {
    ui.busy = false;
    updateChoices();
  }
}

const labels = {
  LOADING: '开始加载',
  LOADED: '资源就绪',
  DISPLAYED: '画面已展示',
  CHALLENGE_STARTED: '首次交互',
  CHALLENGE_PASS_25: '进度 25%',
  CHALLENGE_PASS_50: '进度 50%',
  CHALLENGE_PASS_75: '进度 75%',
  CHALLENGE_SOLVED: '挑战成功',
  CHALLENGE_FAILED: '挑战失败',
  CHALLENGE_RETRY: '再次挑战',
  ENDCARD_SHOWN: '展示结算页',
  CTA_CLICKED: '点击下载',
  action1: '初始化',
  action2: '首次交互',
  action3: '挑战成功',
  action5: '挑战结束',
  action4: '点击下载',
};
function eventTitle(code) {
  return labels[code] || code;
}
function drawEvents() {
  const parent = $('#events');
  if (!parent || ui.page !== 'tracking') return;
  const c = channel(ui.host),
    n = ui.events.length;
  const activeChannels = ['applovin', 'mintegral'].includes(ui.host);
  parent.innerHTML = `<div class="line"><h3>实时事件<span class="count">${n}</span></h3>${iconBtn('clearEvents', 'trash', '清空当前事件')}</div>
  <div class="hostNote">${mark(c.id, 17)}${c.name} · 本地模拟宿主</div>
  ${activeChannels ? '<p class="hint">事件来自试玩页的 SDK 消息，不代表渠道服务器已入库。</p>' : '<p class="hint">此渠道可预览画面，当前 SDK 未绑定此渠道的事件。切换 AppLovin 或 Mintegral 可查看实时事件。</p>'}
  <div class="eventsList">${
    n
      ? [...ui.events]
          .reverse()
          .map(
            (e) =>
              `<div class="event"><span class="light green"></span><div><b>${html(eventTitle(e.code))}</b><code>${html(e.code)}</code></div><time>${clock(e.time)}</time></div>`
          )
          .join('')
      : '<div class="noEvents">暂无事件，可点击游戏或重启试玩</div>'
  }</div>`;
}
async function checkSource() {
  const parent = $('#checks'),
    id = ui.id;
  if (!parent) return;
  parent.innerHTML = '<p class="hint">正在扫描工程脚本…</p>';
  try {
    const r = await request(api('tracking'));
    if (ui.id !== id) return;
    ui.tracking = r;
    const required = r.methods.filter((x) => x.required),
      all = required.length,
      num = required.filter((x) => x.found).length;
    parent.innerHTML = `<details class="checks"><summary>${ico(r.success ? 'success' : 'warning', 20)}
      <div><b>源码检查 · ${num}/${all} 必需项</b><small>已扫描 ${r.stats.scannedFiles} 个脚本，展开查看</small></div>${ico('down', 16)}</summary>
      <div class="checkRows">${r.methods.map((x) => `<div title="${html(x.method)}">${ico(x.found ? 'success' : 'info', 15)}<span>${html(x.description.replace('（可选）', ''))}</span><small>${x.required ? '必需' : '可选'}</small></div>`).join('')}</div></details>`;
  } catch (e) {
    parent.innerHTML = '<p class="fault">' + html(e.message) + '</p>';
  }
}
function saveEvents() {
  const data = {
    projectId: ui.id,
    job: built()?.id || null,
    sourceHash: built()?.sourceHash || null,
    host: ui.host,
    mode: 'local-simulation',
    currentSourceScan: ui.tracking,
    buildScan: built()?.report,
    events: ui.events,
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = 'tracking-' + ui.id + '-' + ui.host + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
window.addEventListener('message', (e) => {
  if (!ui.frame || e.source !== ui.frame.contentWindow || e.origin !== 'null') return;
  let m = e.data;
  if (typeof m === 'string' && m.length < 4096) {
    try {
      m = JSON.parse(m);
    } catch {
      return;
    }
  }
  if (!m || typeof m !== 'object') return;
  if (
    m.type === 'trackingEvent' &&
    m.channel === channel(ui.host)?.name &&
    typeof m.event === 'string' &&
    /^[a-zA-Z0-9_]{1,64}$/.test(m.event)
  ) {
    ui.events.push({ code: m.event, time: Date.now(), channel: m.channel });
    if (ui.events.length > 300) ui.events.shift();
    if (ui.page === 'tracking') drawEvents();
    else if (ui.events.length > 3) $('#trackDot').hidden = false;
  }
  if (m.type === 'playcraftInit') {
    ui.loaded = true;
    ui.frameError = '';
    clearTimeout(ui.frameTimer);
    status();
  }
  if (m.type === 'studioHost' && m.name === 'error') {
    ui.frameError = String(m.detail || '游戏脚本错误').slice(0, 260);
    status();
    toast(ui.frameError, 'error');
  }
  if (m.type === 'studioHost' && m.name === 'install') toast('已拦截商店跳转，当前为本地试玩。', 'info');
});
function available() {
  const j = built();
  const ids = new Set([...(j?.artifacts || []), ...(j?.previews || [])].map((c) => c.id));
  return ui.data.channels.filter((c) => ids.has(c.id));
}
function showHosts(el) {
  popup(
    'hosts',
    el,
    `<strong class="popupTitle">试玩渠道</strong>${available()
      .map((c) =>
        btn(
          'chooseHost',
          mark(c.id, 17) + c.name + (ui.host === c.id ? ico('check', 16) : ''),
          c.id === ui.host ? 'selected' : '',
          'data-id="' + c.id + '"'
        )
      )
      .join('')}
    <p>切换后将重新加载游戏</p>`
  );
}
function showDevices(el) {
  popup(
    'devices',
    el,
    devices
      .map(([w, h, name], i) =>
        btn(
          'chooseDevice',
          `<span>${name}</span><small>${w} × ${h}</small>`,
          i === ui.device ? 'selected' : '',
          'data-id="' + i + '"'
        )
      )
      .join(''),
    233
  );
}
function fit() {
  let [w, h] = devices[ui.device];
  if (ui.wide) [w, h] = [h, w];
  $('#size').innerHTML = w + ' × ' + h + ico('down', 15);
  $('[data-action=portrait]').classList.toggle('on', !ui.wide);
  $('[data-action=landscape]').classList.toggle('on', ui.wide);
  if (!ui.frame) return;
  const box = $('#playArea'),
    screen = $('#screen');
  if (!box.clientWidth || !box.clientHeight) return;
  const host = $('#host'),
    area = box.getBoundingClientRect(),
    corner = host.getBoundingClientRect();
  const allowance = (area.width - 20) / w,
    unobstructed = Math.min(allowance, (area.height - 20) / h);
  const avoid =
    area.left + (area.width - w * unobstructed) / 2 < corner.right + 16 &&
    area.top + (area.height - h * unobstructed) / 2 < corner.bottom + 14;
  const inset = avoid ? Math.max(0, corner.bottom - area.top + 13) : 0;
  const s = Math.max(0.02, Math.min(allowance, (area.height - inset - 20) / h));
  $('#device').style.marginTop = inset + 'px';
  screen.style.width = Math.round(w * s) + 'px';
  screen.style.height = Math.round(h * s) + 'px';
  ui.frame.style.width = w + 'px';
  ui.frame.style.height = h + 'px';
  ui.frame.style.transform = 'scale(' + s + ')';
}
function reload(force) {
  const j = built(),
    list = available();
  if (!list.some((c) => c.id === ui.host)) ui.host = 'applovin';
  const key = ui.id + '-' + (j?.id || '') + '-' + ui.host;
  if (ui.jobKey === key && !force) return;
  ui.jobKey = key;
  ui.loaded = false;
  ui.events = [];
  ui.frameError = '';
  $('#trackDot').hidden = true;
  clearTimeout(ui.frameTimer);
  $('#screen').replaceChildren();
  ui.frame = null;
  $('#device').hidden = !j;
  $('#placeholder').hidden = !!j;
  $('#host').hidden = !j;
  if (j) {
    const c = channel(ui.host);
    $('#host').innerHTML = mark(c.id, 18) + html(c.name) + ico('down', 15);
    ui.frame = document.createElement('iframe');
    ui.frame.title = ui.project.name + ' · ' + c.name + ' 试玩';
    ui.frame.setAttribute('sandbox', 'allow-scripts');
    ui.frame.src = jobUrl(j.id, 'view/' + c.id);
    $('#screen').append(ui.frame);
    fit();
    const checkReady = () => {
      if (ui.loaded) return;
      if (document.hidden || $('#studio').hidden) {
        ui.frameTimer = setTimeout(checkReady, 18000);
        return;
      }
      ui.frameError = '未收到游戏初始化消息，请重启试玩或检查日志。';
      status();
    };
    ui.frameTimer = setTimeout(checkReady, 18000);
  }
  drawEvents();
  status();
}
function toggleFull() {
  const el = $('#stage');
  el.classList.toggle('expanded');
  const on = el.classList.contains('expanded');
  $('#full').innerHTML = ico(on ? 'shrink' : 'full');
  $('#full').title = on ? '退出全屏' : '全屏预览';
  $('#full').setAttribute('aria-label', $('#full').title);
  fit();
}

const testMode = (j) => !j.settings.ios || !j.settings.android;
const duration = (j) =>
  j.started
    ? (j.ended || Date.now()) - j.started < 1000
      ? '< 1 秒'
      : Math.round(((j.ended || Date.now()) - j.started) / 1000) + ' 秒'
    : '–';
const logButton = (j, label = '日志') =>
  btn('log', ico('log', 15) + label, 'btn compact', 'data-id="' + j.id + '"');
const cancelButton = (j) => btn('cancel', '取消任务', 'btn compact', 'data-id="' + j.id + '"');
const kind = (j) => (j.mode === 'preview' ? '完整编译' : '渠道导出');
function showResult(j) {
  const item = (c) => {
    const x = channel(c.id);
    return `<div class="artifact">
      ${mark(c.id, 21)}<div><b>${x.name}</b><small>${c.format.toUpperCase()} · ${units(c.bytes)}</small></div>
      <span class="checkHint" title="渠道、协议、SDK、埋点库和游戏画布通过产物检查">${ico('success', 14)}已检查</span>
      <a href="${jobUrl(j.id, 'download/' + c.id)}" class="icon" title="下载 ${x.name}" aria-label="下载 ${x.name}">${ico('export', 17)}</a>
    </div>`;
  };
  modal(
    'result',
    '导出完成',
    `<div class="resultHead"><b>v${html(j.settings.version)}</b> · ${j.artifacts.length} 个渠道 · ${html(duration(j))}${testMode(j) ? '<span class="tag test">测试包</span>' : ''}</div>
    <div class="artifacts">${j.artifacts.map(item).join('')}</div>
    <p class="hint">${testMode(j) ? '包含示例商店地址，请勿直接投放。' : ''}检查覆盖包内渠道、协议、SDK 与埋点库。正式投放前仍需在广告宿主验收。</p>`,
    logButton(j, '构建日志') + getExport(j.id, '下载全部'),
    'result'
  );
}
function showHistory() {
  const items = jobs();
  const rows = items
    .map((j) => {
      const state = active(j);
      const channels =
        j.mode === 'preview' ? 'web-mobile' : j.settings.channels.map((id) => mark(id, 18)).join('');
      const info = j.status === 'success' && j.mode === 'export';
      return `<div class="job">
    <div class="jobMain"><div class="jobIcon ${j.status}">${ico(j.mode === 'preview' ? 'box' : 'export', 20)}</div>
    <div><h3>${kind(j)} <small>v${html(j.settings.version)}</small>${info && testMode(j) ? '<span class="tag test">测试</span>' : ''}</h3><time>${date(j.created)}</time></div></div>
    <div class="buildTargets">${channels}</div>
    <div class="jobInfo"><span class="jobStatus ${j.status}"><b class="light"></b>${state ? html(j.stage) : phases[j.status]}</span><small>${html(duration(j))}${j.reused ? ' · 已复用编译' : ''}</small></div>
    <div class="controls">${logButton(j)}${state ? cancelButton(j) : info ? btn('result', ico('export', 15) + '产物', 'btn compact soft', 'data-id="' + j.id + '"') : `<a class="btn compact" href="${jobUrl(j.id, 'report')}">报告</a>`}</div></div>`;
    })
    .join('');
  $('#other').innerHTML =
    `<section class="historyPage"><div class="line"><h2>全部记录<span class="count">${items.length}</span></h2>${btn('refresh', ico('refresh', 15) + '刷新', 'btn compact')}</div>
    <div class="historyList">${rows || blank('history', '还没有构建记录', '完整编译或导出后，日志与产物会保存在这里。')}</div></section>`;
}
async function showLog(j) {
  modal(
    'log',
    '构建日志',
    `<div class="logMeta"><span>${kind(j)} · ${date(j.created)}</span><code>${html(j.sourceHash?.slice(0, 12) || j.id)}</code></div>
    <pre class="logs" id="logs">读取日志中…</pre>`,
    `<a class="btn" href="${jobUrl(j.id, 'log')}" download="build-${j.id}.log">${ico('export', 16)}下载日志</a>${btn('close', '关闭', 'btn accent')}`,
    'wide'
  );
  const target = $('#logs');
  async function load() {
    if (!target.isConnected) return;
    try {
      const content = await request(jobUrl(j.id, 'log'));
      const follow = target.scrollHeight - target.scrollTop - target.clientHeight < 40;
      target.textContent = content;
      if (follow) target.scrollTop = target.scrollHeight;
    } catch (e) {
      target.textContent = e.message;
    }
    if (target.isConnected && active(job(j.id))) ui.logTimer = setTimeout(load, 900);
  }
  await load();
}
async function showFiles() {
  const id = ui.id;
  $('#other').innerHTML =
    `<div class="filePage"><div class="pathBar">${ico('folder', 17)}<span title="${html(ui.project.directory)}">${html(ui.project.directory)}</span>${btn('copyFolder', ico('copy', 15) + '复制路径', 'btn compact')}</div>
  <div class="fileLayout"><section class="fileTree"><div class="search">${ico('search', 16)}<input id="filter" type="search" placeholder="搜索文件…" aria-label="搜索文件"></div><div id="tree">读取中…</div></section>
  <section class="fileContent"><header id="filename"></header><div id="source"></div><footer>只读预览 · 在本地编辑器中保存后，点击「重新编译」查看更改。</footer></section></div></div>`;
  const { files } = await request(api('files'));
  if (ui.id !== id || ui.page !== 'files') return;
  ui.files = files;
  if (!files.some((f) => f.name === ui.file)) {
    ui.file = files.find((f) => f.name.endsWith('JellyBoard.ts'))?.name || 'assets/scripts/game/GameRoot.ts';
  }
  renderTree('');
  await loadFile(ui.file);
}
function renderTree(query) {
  const tree = Object.create(null);
  for (const f of ui.files) {
    if (!f.name.toLowerCase().includes(query.toLowerCase())) continue;
    const parts = f.name.split('/');
    let here = tree;
    for (const [index, name] of parts.entries()) {
      if (index === parts.length - 1) here[name] = { file: f };
      else here = here[name] ??= Object.create(null);
    }
  }
  const render = (t, root = '') =>
    Object.entries(t)
      .sort((a, b) => Number(!!a[1].file) - Number(!!b[1].file))
      .map(([name, n]) => {
        const path = root + name;
        if (n.file) {
          const ts = /\.ts$/.test(path);
          return btn(
            'file',
            (ts ? '<em>TS</em>' : ico('file', 14)) + '<span>' + html(name) + '</span>',
            path === ui.file ? 'selected' : '',
            'title="' + html(path) + '" data-file="' + html(path) + '"'
          );
        }
        return `<details ${query || ui.file.startsWith(path + '/') ? 'open' : ''}><summary>${ico('right', 13)}${ico('folder', 16)}${html(name)}</summary><div>${render(n, path + '/')}</div></details>`;
      })
      .join('');
  $('#tree').innerHTML = render(tree) || '<p class="hint">没有匹配的文件</p>';
  if (!query) $('#tree .selected')?.scrollIntoView({ block: 'nearest' });
}
async function loadFile(file) {
  const target = $('#source');
  ui.file = file;
  for (const el of $$('[data-file]')) el.classList.toggle('selected', el.dataset.file === file);
  const entry = ui.files.find((f) => f.name === file);
  $('#filename').innerHTML =
    ico('code', 17) +
    `<span title="${html(file)}">${html(file)}</span><small>${units(entry?.size || 0)}</small>` +
    iconBtn('copyFile', 'copy', '复制文本');
  target.textContent = '正在读取…';
  ui.text = null;
  try {
    const response = await request(api('files?path=' + encodeURIComponent(file)));
    if (!target.isConnected || file !== ui.file) return;
    ui.text = response.text;
    const code = ui.text.split(/\r?\n/);
    target.innerHTML = `<pre class="lines">${code.map((_, i) => i + 1).join('\n')}</pre><pre class="raw">${html(ui.text)}</pre>`;
  } catch (e) {
    target.textContent = e.message;
  }
  target.scrollTop = target.scrollLeft = 0;
}

function status() {
  if (!ui.project) return;
  const inProgress = live(),
    latest = jobs()[0],
    last = built();
  const stale = last && ui.project.sourceHash && ui.project.sourceHash !== last.sourceHash;
  const message = ui.project.issue || ui.frameError;
  const err = latest?.status === 'failed';
  const q = $('#notice');
  const state = $('#status');
  const [className, label] = message
    ? ['red', '异常']
    : inProgress
      ? ['yellow', inProgress.stage + ' ' + inProgress.progress + '%']
      : stale
        ? ['yellow', '源码已更新']
        : err
          ? ['red', '构建失败']
          : !last
            ? ['', '待编译']
            : ui.loaded
              ? ['green', '运行中']
              : ['yellow', '加载中'];
  state.className = 'status ' + className;
  state.innerHTML = '<b class="light"></b>' + html(label);
  $('#buildCount').textContent = jobs().length;
  $('#compile').disabled = !!inProgress || ui.busy || !ui.data.environment.installed || !!ui.project.issue;
  const notReady = !ui.data.environment.installed;
  q.hidden = !(message || inProgress || err || stale || notReady);
  q.className = message || err || notReady ? 'issue' : '';
  if (inProgress) {
    q.innerHTML = `<div class="busyLine"><i class="spinner"></i><span>${html(inProgress.stage)} · ${inProgress.progress}%${last ? '　当前保留上次试玩' : ''}</span>${logButton(inProgress)}${cancelButton(inProgress)}</div><b class="progress" style="width:${inProgress.progress}%"></b>`;
  } else if (notReady)
    q.innerHTML = ico('warning', 16) + '本机编译环境不完整。' + btn('env', '查看环境', 'link');
  else if (message) q.innerHTML = ico('warning', 16) + '<span>' + html(message) + '</span>';
  else if (err)
    q.innerHTML =
      ico('warning', 16) +
      `<span title="${html(latest.error)}">${last ? '保留上次试玩。' : ''}${html(latest.error)}</span>${logButton(latest)}`;
  else if (stale) q.innerHTML = ico('info', 16) + '源文件有更改，重新编译后更新画面。';
  if (!last) {
    $('#placeholder').innerHTML = inProgress
      ? `<div class="loader"></div><h3>${html(inProgress.stage)}</h3><p>正在准备试玩，请稍候…</p>`
      : blank(
          err ? 'warning' : 'box',
          err ? '构建未完成' : '等待编译',
          err ? logButton(latest, '查看日志') : btn('compile', '编译并试玩', 'btn accent')
        );
  }
  updateChoices();
}
function selectPage(name) {
  if (!pages[name]) return;
  dismiss();
  const previous = ui.page;
  ui.page = name;
  const play = ['preview', 'tracking'].includes(name);
  $('#shell').dataset.page = name;
  $$('#nav [data-page]').forEach((el) => el.classList.toggle('chosen', el.dataset.page === name));
  $('#mainTitle').textContent = pages[name];
  $('#studio').hidden = !play;
  $('#other').hidden = play;
  $('#other').innerHTML = '';
  $('.mobileSettings').hidden = !play;
  $('.mobileSettings span').textContent = name === 'tracking' ? '事件' : '导出';
  if (name === 'tracking') $('#trackDot').hidden = true;
  if (play) {
    renderInspector();
    fit();
  } else if (name === 'history') showHistory();
  else if (name === 'files') showFiles().catch((e) => toast(e.message, 'error'));
  if (previous === 'preview' && name !== 'preview' && ui.dirty)
    saveDraft().catch((e) => toast(e.message, 'error'));
}
function selectProject(id) {
  const p = ui.data.projects.find((p) => p.id === id) || ui.data.projects[0];
  if (!p) throw new Error('尚未创建工程');
  ui.id = p.id;
  ui.project = p;
  ui.tracking = null;
  ui.host = 'applovin';
  ui.file = '';
  ui.wide = false;
  const saved = localStorage.getItem('draft-' + p.id);
  ui.draft = JSON.parse(saved || 'null') || structuredClone(p.settings);
  ui.dirty = !!saved;
  localStorage.setItem('project', p.id);
  document.title = p.name + ' · PlayCraft';
  $('#project').innerHTML =
    pic(p) +
    `<span class="projectLabel"><b>${html(p.name)}</b><small>Cocos Creator</small></span>${ico('swap', 17)}`;
  $('#srcZip').href = api('source.zip');
  selectPage('preview');
  reload();
  status();
}
function schedule(ms) {
  clearTimeout(ui.timer);
  ui.timer = setTimeout(() => sync().catch(() => {}), ms);
}
async function sync(id = null) {
  const serial = ++ui.read;
  try {
    const before = ui.data?.jobs.filter(active) || [];
    const result = await request('/api/state' + (!id && before.length ? '?brief=1' : ''));
    if (serial !== ui.read) return;
    const finished = before.some((x) => !active(result.jobs.find((j) => j.id === x.id)));
    if (before.length && !id)
      for (const p of result.projects) p.sourceHash = ui.data.projects.find((o) => o.id === p.id)?.sourceHash;
    ui.data = result;
    $('#service').innerHTML = '<b class="light green"></b>本地服务已连接';
    $('#envDot').className = 'light ' + (result.environment.installed ? 'green' : 'yellow');
    if (!ui.project || id || !ui.data.projects.some((p) => p.id === ui.id)) selectProject(id || ui.id);
    else {
      const old = ui.project,
        now = result.projects.find((p) => p.id === ui.id);
      ui.project = now;
      if (now.name !== old.name) $('#project b').textContent = now.name;
      if (old.previewId !== now.previewId) {
        reload();
        if (ui.page === 'tracking') checkSource();
      }
      status();
      if (ui.page === 'history') showHistory();
    }
    const task = job(ui.pending);
    if (task && !active(task)) {
      ui.pending = null;
      if (task.status === 'success') {
        if (task.projectId === ui.id && task.mode === 'export' && !ui.modal) showResult(task);
        else toast(task.stage + '，可在构建记录中查看。');
      } else if (task.status === 'cancelled') toast('已取消任务', 'info');
      else toast(task.error || '构建失败', 'error');
    }
    schedule(finished ? 80 : result.jobs.some(active) ? 850 : 15000);
  } catch (e) {
    if (serial !== ui.read) return;
    $('#service').innerHTML = '<b class="light red"></b>连接中断，正在重试';
    if (!ui.project) {
      $('#placeholder').innerHTML = blank('warning', '连接失败', html(e.message));
    } else if (!$('#notice').classList.contains('issue')) {
      $('#notice').hidden = false;
      $('#notice').innerHTML = html(e.message);
    }
    schedule(3500);
    if (id) throw e;
  }
}
function copy(value) {
  if (!value) throw new Error('没有可以复制的内容');
  return navigator.clipboard.writeText(value).then(() => toast('已复制到剪贴板'));
}
function setDraft(all) {
  ui.draft = { ...ui.draft, ...all };
  renderInspector();
  markChanged();
}
async function action(a, el) {
  const id = el.dataset.id;
  if (!['hosts', 'device', 'projects'].includes(a)) closePopup();
  switch (a) {
    case 'dismiss':
      dismiss();
      break;
    case 'menu':
      drawer('menu');
      break;
    case 'inspector':
      drawer('inspect');
      break;
    case 'guide':
      showGuide();
      break;
    case 'env':
      showEnv();
      break;
    case 'close':
      closeModal();
      break;
    case 'projects':
      showProjects(el);
      break;
    case 'chooseProject':
      dismiss();
      if (ui.id !== id) selectProject(id);
      break;
    case 'new':
      projectForm(false);
      break;
    case 'rename':
      projectForm(true);
      break;
    case 'compile':
      await startBuild('preview');
      break;
    case 'export':
      await startBuild('export');
      break;
    case 'exportTest':
      await startBuild('export', true);
      break;
    case 'all':
      setDraft({
        channels:
          ui.draft.channels.length === ui.data.channels.length ? [] : ui.data.channels.map((c) => c.id),
      });
      await saveDraft();
      break;
    case 'defaults':
      setDraft({
        channels: ui.data.channels.map((c) => c.id),
        version: '1.0.0',
        compress: true,
        obfuscate: false,
      });
      await saveDraft();
      toast('已恢复默认构建选项，保留商店链接。');
      break;
    case 'stores':
      showStores();
      break;
    case 'portrait':
      ui.wide = false;
      fit();
      break;
    case 'landscape':
      ui.wide = true;
      fit();
      break;
    case 'device':
      showDevices(el);
      break;
    case 'chooseDevice':
      ui.device = Number(id);
      localStorage.setItem('device', id);
      fit();
      break;
    case 'hosts':
      showHosts(el);
      break;
    case 'chooseHost':
      ui.host = id;
      reload();
      break;
    case 'reload':
      reload(true);
      break;
    case 'full':
      toggleFull();
      break;
    case 'cancel':
      await request(jobUrl(id, 'cancel'), {});
      await sync();
      break;
    case 'log':
      await showLog(job(id));
      break;
    case 'result':
      showResult(job(id));
      break;
    case 'refresh':
      await sync();
      break;
    case 'file':
      await loadFile(el.dataset.file);
      break;
    case 'copyFolder':
      await copy(ui.project.directory);
      break;
    case 'copyFile':
      await copy(ui.text);
      break;
    case 'copyBase':
      await copy(ui.data.home);
      break;
    case 'rescan':
      await checkSource();
      break;
    case 'clearEvents':
      ui.events = [];
      drawEvents();
      break;
    case 'eventsDownload':
      saveEvents();
      break;
  }
}

async function submit(e) {
  e.preventDefault();
  const f = e.target;
  const button = $('button[form="' + f.id + '"]');
  button.disabled = true;
  try {
    if (f.id === 'projectForm') {
      const name = $('#projectName').value.trim(),
        rename = f.dataset.rename === 'true';
      if (rename) {
        await request(api('rename'), { name });
        await sync(ui.id);
      } else {
        const result = await request('/api/projects', { name, kind: $('input[name=kind]:checked').value });
        ui.pending = result.job?.id;
        await sync(result.project.id);
      }
      closeModal();
    } else if (f.id === 'storesForm') {
      const next = { ...ui.draft, android: $('#android').value.trim(), ios: $('#ios').value.trim() };
      const result = await request(api('settings'), {
        ...next,
        channels: next.channels.length ? next.channels : ui.project.settings.channels,
      });
      ui.project.settings = result;
      ui.draft = next;
      closeModal();
      renderInspector();
      markChanged();
      toast('商店链接已保存');
    }
  } catch (error) {
    f.querySelector('.formError').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
for (const el of $$('[data-i]')) el.outerHTML = ico(el.dataset.i);
document.addEventListener('submit', submit);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action],button[data-page]');
  if (!el) {
    if (!e.target.closest('#popup')) closePopup();
    return;
  }
  if (el.dataset.page) {
    selectPage(el.dataset.page);
    return;
  }
  action(el.dataset.action, el).catch((err) => toast(err.message, 'error'));
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'filter') renderTree(e.target.value.trim());
  if (e.target.closest('#inspectorBody') && ui.page === 'preview') markChanged();
});
document.addEventListener('change', (e) => {
  if (e.target.closest('#inspectorBody') && ui.page === 'preview')
    saveDraft().catch((err) => toast(err.message, 'error'));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#dialog').open) {
    if (ui.pop || !$('#veil').hidden) dismiss();
    else if ($('#stage').classList.contains('expanded')) toggleFull();
  }
});
$('#dialog').addEventListener('cancel', (e) => {
  e.preventDefault();
  closeModal();
});
$('#dialog').addEventListener('click', (e) => {
  if (e.target === $('#dialog')) {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeModal();
  }
});
window.addEventListener('focus', () => {
  if (!live() && !ui.busy && ui.data) sync().catch(() => {});
});
window.addEventListener('resize', () => {
  closePopup();
  if (innerWidth > 950) dismiss();
});
new ResizeObserver(fit).observe($('#playArea'));
sync();
