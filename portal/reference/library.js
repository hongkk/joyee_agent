import { esc, frames, image, title, meta } from './data.js';

export function library(root,{ctx,request,refs,maxRefs,choose,upload}) {
  root.innerHTML = `<div class="rf-library">
    ${upload?`<button class="rf-drop" data-rf="upload" type="button">
      ${ctx.icon('cloud-upload',30)}
      <strong>选择本机文件，或拖到这里</strong>
      <span>图片、视频、HTML 或可玩 ZIP · 每个文件最多 100 MB · 视频最长 3 分钟</span>
      <span>可选择带一个入口 HTML 的目录，支持配套脚本、Cocos 动画配置（.cconb）和位图字体（.fnt）。</span><span class="rf-auto-hint">HTML 会在本机隔离试玩，可勾选“HTML 仅解析代码”跳过。</span>
      <span class="rf-static-hint">当前仅解析 HTML 代码，可稍后手动采样。</span>
    </button>`:''}
    <div class="rf-bar">
      <h3>本项目已解析</h3><input type="search" placeholder="搜索素材名称" aria-label="搜索已解析素材">
      <button type="button" class="pc-quick" title="刷新已解析素材" aria-label="刷新已解析素材" data-refresh>${ctx.icon('refresh-cw',15)}</button>
    </div>
    <div class="rf-known"></div>
  </div>`;
  const output = root.querySelector('.rf-known');
  const input = root.querySelector('input');
  const refresh = root.querySelector('[data-refresh]');
  let items = [];
  function render() {
    const needle = input.value.trim().toLowerCase();
    const filtered = items.filter(item=>title(item).toLowerCase().includes(needle));
    if (!filtered.length) {
      output.innerHTML = `<p class="rf-empty">${needle?'没有匹配的素材。':'这个项目还没有已解析的素材。'}</p>`;
      return;
    }
    output.innerHTML = filtered.map(item=>{
      const active = refs.some(r=>r.id===item.id);
      const full = !active && refs.length>=maxRefs;
      const created = new Date(item.createdAt);
      const date = Number.isFinite(+created) ? created.toLocaleString('zh-CN',{hour12:false}) : '';
      return `<button type="button" data-item="${esc(item.id)}" title="${esc(title(item))}" ${full?'disabled':''}>
        ${image(frames(item)[0]?.url,'',ctx.project.id,true)}
        <span><strong>${esc(title(item))}</strong><small>${esc(meta(item))}</small>
          <small>${esc(date)} · ${frames(item).length} 帧</small></span>
        <span>${active?'已选 · 查看':full?'已满':'添加'}${ctx.icon(active?'chevron-right':'plus',14)}</span></button>`;
    }).join('');
  }
  async function load() {
    refresh.disabled = input.disabled = true;
    output.innerHTML = '<div class="pc-loading">正在读取已解析素材…</div>';
    try {
      const response = await request('list');
      if (!output.isConnected) return;
      items = response.items;
      render();
      input.disabled = false;
    } catch (e) {
      output.innerHTML = `<p role="alert">${esc(e.message)}</p><button type="button" class="pc-btn">重试</button>`;
      output.querySelector('button').onclick = load;
    } finally {refresh.disabled=false}
  }
  refresh.onclick = load;
  input.oninput = render;
  output.addEventListener('click',e=>{
    const button = e.target.closest('[data-item]');
    if (!button || button.disabled) return;
    const item = items.find(r=>r.id===button.dataset.item);
    if (item) choose(item);
  });
  void load();
}
