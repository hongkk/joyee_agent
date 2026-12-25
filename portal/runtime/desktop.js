const apps = [
  ['folder', '工程文件', 'folder-open'], ['environment', '运行环境', 'monitor-cog'],
  ['preview', '试玩', 'gamepad-2'], ['terminal', '终端', 'square-terminal'],
  ['tasks', '任务', 'list-todo'], ['git', '版本', 'git-branch'],
];
const units = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB';
const parent = path => path.split('/').slice(0, -1).join('/');
const name = path => path.split('/').at(-1);
const fileIcon = entry => {
  if (entry.type === 'directory') return 'folder';
  if (entry.mime.startsWith('image/')) return 'image';
  if (entry.mime.startsWith('audio/')) return 'file-audio';
  if (entry.mime.startsWith('video/')) return 'film';
  if (/\.json5?$/.test(entry.path)) return 'braces';
  return entry.binary ? 'file' : 'file-code-2';
};

export function show({ el, ctx, esc, icon, button, copy, listen, request, click, on, available }) {
  let state, released = false, hidden = false, maximized = false, folder = '';
  let app = ['folder', 'environment', 'preview'].includes(ctx.detail?.app) ? ctx.detail.app : 'folder';
  let epoch = 0, clock, drag, lastSignature = '', lastRefresh;
  const current = () => apps.find(([id]) => id === app);
  const textButton = (action, label, symbol, css = '') => button(action, label, symbol, { text: true, css: 'rt-small ' + css });
  const query = sel => el.querySelector(sel);
  el.dataset.testid = 'runtime-desktop';
  el.classList.add('rt-desktop');

  function bar() {
    if (released) {
      return `<span class="rt-fill">本地桌面已释放</span>${textButton('reopen', '重新打开', 'monitor', 'rt-primary')}`;
    }
    return `<span class="rt-indicator"></span><span class="rt-ellipsis">本地桌面已就绪</span>
      <span class="rt-fill rt-ellipsis rt-dim">${esc(state.project.name)}</span>
      ${button('refresh', '刷新桌面', 'refresh-cw')}${textButton('release', '释放桌面')}`;
  }
  function wall() {
    return `<div class="rt-desk-wall">
      <div class="rt-apps" aria-label="桌面快捷方式">${apps.map(([id, title, mark]) =>
        `<button type="button" data-rt="app" data-value="${id}" title="${title}">
          <span data-app="${id}">${icon(mark, 23)}</span>${title}</button>`).join('')}</div>
      <section class="rt-window"></section>
    </div>
    <footer class="rt-taskbar"><span class="rt-desk-brand">${icon('layers', 18)} PlayCraft</span>
      <div class="rt-dock">${apps.slice(0, 5).map(([id, title, mark]) =>
        button('app', title, mark, { value: id })).join('')}</div>
      <time></time></footer>`;
  }
  function tick() {
    const value = query('time');
    if (value) value.textContent = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  function explorer() {
    const rows = state.files.filter(row => parent(row.path) === folder)
      .sort((a, b) => a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.path.localeCompare(b.path, 'zh-CN'));
    const parts = folder ? folder.split('/') : [];
    const crumbs = [state.project.name, ...parts].map((part, index) =>
      `${index ? icon('chevron-right', 13) : ''}<button data-rt="folder" type="button"
        data-value="${esc(parts.slice(0, index).join('/'))}">${esc(part)}</button>`).join('');
    return `<div class="rt-crumbs">
        ${button('parent', '返回上一级', 'arrow-up', { disabled: !folder })}
        <nav aria-label="当前目录">${crumbs}</nav>
        ${button('copy-path', '复制本机目录', 'copy')}
      </div>
      <div class="rt-explorer">
      ${rows.length ? rows.map(entry => `<button data-rt="${entry.type === 'directory' ? 'folder' : 'file'}"
          data-value="${esc(entry.path)}" type="button" title="${esc(entry.path)} · ${units(entry.size)}">
          ${icon(fileIcon(entry), 32)}<span>${esc(name(entry.path))}</span></button>`).join('') :
        '<div class="rt-empty"><p>空目录</p></div>'}
      </div>
      <footer class="rt-dir-line"><span>${rows.length} 个项目</span><span class="rt-ellipsis">${esc(state.project.directory)}</span></footer>`;
  }
  function environment() {
    const { project, environment: e, cli } = state;
    const fields = [
      ['工程', project.kind === 'jelly' ? '果冻消消乐' : 'Cocos Starter'],
      ['源码', project.fileCount + ' 个文件 · ' + units(project.size)],
      ['当前版本', project.sourceHash.slice(0, 12)], ['Node.js', e.node],
      ['Cocos Creator', e.engine || e.template], ['Cocos CLI', e.cli],
      ['PlayCraft Devkit', e.devkit], ['Ad SDK', e.adsdk], ['Ad Tracking', e['ads-tracking']],
      ['Codex CLI', cli.installed === false ? '未安装' :
        cli.authenticated ? [cli.version, '已登录'].filter(Boolean).join(' · ') : cli.authenticated === false ? '未登录' : '待检查'],
    ];
    return `<div class="rt-env"><div class="rt-line">${icon('monitor-check', 30)}
        <div class="rt-fill"><h3>${esc(project.name)}</h3><p class="rt-dim">${e.installed ? '本机构建环境就绪' : '请检查本机构建依赖'}</p></div>
        ${textButton('terminal', '终端', 'square-terminal')}</div>
      <dl>${fields.map(([title, value]) => `<div><dt>${title}</dt><dd>${esc(value || '未检测到')}</dd></div>`).join('')}</dl>
      <div class="rt-line">${textButton('copy-path', '复制工程路径', 'copy')}<span class="rt-ellipsis rt-dim" title="${esc(project.directory)}">${esc(project.directory)}</span></div>
    </div>`;
  }
  function preview() {
    const job = state.preview;
    if (!job?.current) {
      return `<div class="rt-empty">${icon('gamepad-2', 28)}
        <h3>${esc(job?.issue || (job ? '源码已更新，请重新编译' : '还没有可试玩的构建'))}</h3>
        <p>${state.busy ? '当前工程有任务正在执行。' : '使用当前工程在本机编译预览。'}</p>
        <div class="rt-line">${state.busy ? textButton('tasks', '查看任务', 'list-todo') :
          textButton('build', '生成预览', 'play', 'rt-primary')}${textButton('open-preview', '打开试玩面板', 'arrow-up-right')}</div></div>`;
    }
    const url = '/api/jobs/' + encodeURIComponent(job.id) + '/view/' + encodeURIComponent(job.channel);
    return `<div class="rt-game"><iframe title="当前版本试玩" sandbox="allow-scripts" allow="autoplay" src="${esc(url)}"></iframe></div>
      <footer class="rt-dir-line"><span class="rt-ellipsis">${esc(job.id)} · ${esc(job.channel)}</span>
        ${textButton('open-preview', '打开试玩面板', 'arrow-up-right')}</footer>`;
  }
  function drawWindow() {
    const win = query('.rt-window');
    if (!win) return;
    for (const btn of el.querySelectorAll('.rt-dock button')) {
      btn.setAttribute('aria-pressed', String(!hidden && btn.dataset.value === app));
    }
    win.hidden = hidden;
    if (hidden) { win.replaceChildren(); return; }
    const [, title, mark] = current();
    win.dataset.app = app;
    win.classList.toggle('rt-max', maximized);
    win.innerHTML = `<header class="rt-win-head">
      ${icon(mark, 15)}<strong class="rt-ellipsis rt-fill">${title}</strong>
      ${button('minimize', '最小化', 'minus')}${button('maximize', maximized ? '还原窗口' : '最大化',
        maximized ? 'copy' : 'square')}${button('close', '关闭窗口', 'x')}
      </header>${app === 'folder' ? explorer() : app === 'preview' ? preview() : environment()}`;
    const crumbs = query('.rt-crumbs nav');
    if (crumbs) crumbs.scrollLeft = crumbs.scrollWidth;
  }
  function draw() {
    clearInterval(clock);
    el.innerHTML = `<header class="rt-desk-bar">${bar()}</header>${released ?
      '<p class="rt-dim rt-released">已关闭本地桌面视图。项目文件与后台任务会保留。</p>' : wall()}`;
    if (!released) { drawWindow(); tick(); clock = setInterval(tick, 15000); }
  }
  const signature = () => [ctx.project?.sourceHash, ctx.project?.previewId, !!ctx.busy, ctx.agent?.cli?.authenticated].join('/');
  async function refresh(initial = false) {
    if (released || !available()) return;
    const mine = ++epoch;
    lastSignature = signature();
    try {
      const value = await request('state');
      if (!available() || mine !== epoch || released) return;
      const previous = state;
      state = value;
      if (!state.files.some(e => e.path === folder && e.type === 'directory')) folder = '';
      if (initial || !query('.rt-desk-wall')) draw();
      else {
        query('.rt-desk-bar').innerHTML = bar();
        const sameGame = state.preview?.current && previous?.preview?.current &&
          previous.preview.id === state.preview.id && previous.preview.channel === state.preview.channel;
        if (app !== 'preview' || !sameGame) drawWindow();
      }
    } catch (e) {
      if (!available() || mine !== epoch) return;
      if (state) ctx.toast(e.message, 'error');
      else el.innerHTML = `<div class="rt-empty"><p>${esc(e.message)}</p>${textButton('refresh', '重试', 'refresh-cw')}</div>`;
    }
  }
  function defer() {
    clearTimeout(lastRefresh); lastRefresh = setTimeout(() => refresh(), 250);
  }
  function maximize() {
    maximized = !maximized;
    const win = query('.rt-window');
    win.classList.toggle('rt-max', maximized);
    const btn = win.querySelector('[data-rt=maximize]');
    btn.outerHTML = button('maximize', maximized ? '还原窗口' : '最大化', maximized ? 'copy' : 'square');
  }
  click(async (action, value, btn) => {
    if (action === 'refresh') { await refresh(true); return; }
    if (action === 'release') { epoch++; released = true; draw(); return; }
    if (action === 'reopen') { released = false; await refresh(true); return; }
    if (!state || released) return;
    if (action === 'app') {
      if (['tasks', 'terminal', 'git'].includes(value)) { await ctx.open(value); return; }
      hidden = app === value && !hidden && !!btn.closest('.rt-dock');
      app = value; drawWindow();
    }
    if (action === 'minimize' || action === 'close') {
      hidden = true;
      if (action === 'close') { maximized = false; folder = ''; }
      drawWindow();
    }
    if (action === 'maximize') maximize();
    if (action === 'parent' || action === 'folder') { folder = action === 'parent' ? parent(folder) : value; drawWindow(); }
    if (action === 'file') await ctx.open('files', { path: value });
    if (action === 'copy-path') {
      const separator = state.project.directory.includes('\\') ? '\\' : '/';
      await copy([state.project.directory, ...(app === 'folder' && folder ? folder.split('/') : [])].join(separator));
    }
    if (action === 'terminal' || action === 'tasks') await ctx.open(action);
    if (action === 'open-preview') await ctx.open('preview');
    if (action === 'build') {
      btn.disabled = true;
      try {
        const job = await ctx.build('preview');
        if (available()) await ctx.open('tasks', { jobId: job.id });
      } finally { btn.disabled = false; }
    }
  });
  on(el, 'dblclick', e => { if (e.target.closest('.rt-win-head') && !e.target.closest('button')) maximize(); });
  on(el, 'pointerdown', e => {
    if (maximized || e.button !== 0 || e.target.closest('button') || !e.target.closest('.rt-win-head')) return;
    const win = query('.rt-window'), r = win.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    win.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  on(el, 'pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const win = query('.rt-window'), wall = query('.rt-desk-wall')?.getBoundingClientRect();
    if (!win || !wall) return;
    const left = Math.max(0, Math.min(wall.width - win.offsetWidth, e.clientX - wall.left - drag.dx));
    const top = Math.max(0, Math.min(wall.height - win.offsetHeight, e.clientY - wall.top - drag.dy));
    win.style.left = left / wall.width * 100 + '%';
    win.style.top = top / wall.height * 100 + '%';
  });
  on(el, 'lostpointercapture', () => { drag = null; });
  on(el, 'pointerup', () => { drag = null; });
  const resize = new ResizeObserver(() => {
    const win = query('.rt-window');
    if (win && !maximized) { win.style.left = ''; win.style.top = ''; }
  });
  resize.observe(el);
  listen('fileChanged', defer);
  for (const name of ['state', 'agent']) listen(name, () => { if (lastSignature !== signature()) defer(); });
  refresh(true);
  return () => { resize.disconnect(); clearInterval(clock); clearTimeout(lastRefresh); };
}
