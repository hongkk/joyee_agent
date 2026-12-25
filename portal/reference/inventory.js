import { bytes, countText, disabled, esc } from './data.js';

const entries = value=>Array.isArray(value)?value.filter(Boolean):[];
const count = (data,kind)=>countText(data.replica?.[kind+'Count'] ?? data[kind+'s']?.length);
const size = item=>Number.isFinite(item.size)?bytes(item.size):'—';
const pixels = t=>t.width && t.height?countText(t.width)+' × '+countText(t.height):'尺寸未知';
const name = t=>t.name || t.path || t.key || '纹理 '+countText(t.index);
const pageSize=24;

// Only render the local, project-scoped, indexed image endpoint. Never use a
// package path, data URL, source or MIME reported in HTML as a browser URL.
function texture(t,projectId,id) {
  if (!/^[a-f\d]{12}$/.test(projectId) || !/^[a-f\d]{12}$/.test(id) ||
      !['image/png','image/jpeg','image/webp'].includes(t.mime) ||
      !Number.isSafeInteger(t.index) || t.index<0 ||
      t.url!==`/api/projects/${projectId}/references/texture?id=${id}&index=${t.index}`)
    return '<span>无法预览</span>';
  return `<img src="${esc(t.url)}" loading="lazy" decoding="async" draggable="false" alt="${esc(name(t))}">`;
}

export function inventorySummary(ref,projectId) {
  const images=entries(ref.textures).slice(0,4);
  const strip=images.length?`<span class="rf-texture-strip">${images.map(t=>texture(t,projectId,ref.id)).join('')}</span>`:'';
  return `<div class="rf-inventory-summary" role="group" aria-label="HTML 解析明细">
    <button type="button" data-inspect="textures">${strip}<span>原图 <b>${count(ref,'texture')}</b></span></button>
    <button type="button" data-inspect="modules">脚本模块 <b>${count(ref,'module')}</b></button>
    <button type="button" data-inspect="scenes">场景 <b>${count(ref,'scene')}</b></button>
  </div>`;
}

function showTextures(root,data,projectId,observed) {
  const items=entries(data.textures);
  if (!items.length) {
    root.innerHTML='<p>未提取到可预览的 PNG、JPEG 或 WebP 纹理。可前往“全部区段”查看原始记录。</p>';
    return;
  }
  root.innerHTML=`${observed?.size?`<label class="rf-observed"><input type="checkbox" data-observed checked>仅看试玩观察到的原图 · ${observed.size} 张</label>`:''}
    <div class="rf-bar rf-filter">
    <input type="search" placeholder="搜索名称、路径或来源" aria-label="搜索原图">
    <span role="status"></span>
    <button class="pc-btn" type="button" data-back>上一页</button>
    <button class="pc-btn" type="button" data-more>下一页</button></div>
    <div class="rf-textures"><div class="rf-texture-grid" role="group" aria-label="选择原图"></div>
    <div class="rf-texture-details"></div></div>`;
  const $=selector=>root.querySelector(selector);
  const grid=$('.rf-texture-grid'), detail=$('.rf-texture-details'), query=$('input[type=search]'), only=$('[data-observed]');
  const back=$('[data-back]'), more=$('[data-more]'), status=$('[role=status]');
  let page=0, results=items;
  function select(index) {
    const item=results[index];
    for (const b of grid.querySelectorAll('button')) b.setAttribute('aria-pressed',String(Number(b.dataset.texture)===index));
    if (!item) {detail.replaceChildren();return}
    const info=[['拟写入路径',item.path],['来源路径',item.source],['资源键',item.key],['SHA-256',item.sha256]];
    detail.innerHTML=`<div class="rf-texture-image">${texture(item,projectId,data.id)}</div>
      <h3>${esc(name(item))}</h3><p>${pixels(item)} · ${esc(item.mime)} · ${size(item)}</p>
      <dl>${info.filter(([,value])=>value).map(([key,value])=>`<dt>${key}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
  }
  function draw() {
    const start=page*pageSize;
    const chunk=results.slice(start,start+pageSize);
    const end=start+chunk.length;
    status.textContent=results.length?(start+1)+'–'+end+' / '+results.length+' 张':'无匹配原图';
    back.disabled=page===0;
    more.disabled=end>=results.length;
    grid.innerHTML=chunk.map((t,i)=>`<button type="button" data-texture="${start+i}" title="${esc(name(t))}">
      <span class="rf-texture-image">${texture(t,projectId,data.id)}</span>
      <span>${esc(name(t))}</span><small>${pixels(t)}</small></button>`).join('');
    for (const b of grid.querySelectorAll('button')) b.onclick=()=>select(Number(b.dataset.texture));
    grid.scrollTop=0;
    select(start);
  }
  function filter() {
    const text=query.value.trim().toLowerCase();
    results=items.filter(t=>(!only?.checked || observed.has(t.index)) &&
      [t.name,t.path,t.source,t.key].some(value=>String(value||'').toLowerCase().includes(text)));
    page=0;
    draw();
  }
  query.oninput=filter;
  if (only) only.onchange=filter;
  back.onclick=()=>{page--;draw()};
  more.onclick=()=>{page++;draw()};
  filter();
}

function listing(label,rows,kind) {
  const assets=kind==='assets';
  return `<h3>${label} · ${rows.length}</h3>${rows.length ?
    `<ol class="rf-assets">${rows.map((item,i)=>{
      const index=kind==='modules'?item.section:item.index??i;
      const valid=Number.isSafeInteger(index)&&index>=0;
      return `<li><span>${esc(item.name)}
        ${item.mime?`<small>${esc(item.mime)}</small>`:''}</span>
        <span>${assets?size(item):countText(item.size)+' 字符'}</span>
        ${assets?'':`<button type="button" class="rf-link" data-section="${valid?index:''}"${disabled(!valid)}>${kind==='scenes'?'查看文本':'查看代码'} ›</button>`}
        </li>`;
    }).join('')}</ol>` : '<p>未检测到记录。</p>'}`;
}

export function inventory(root,data,projectId,initial,openSection,observed) {
  const modules=entries(data.replica?.modules), assets=entries(data.assets);
  const sections=entries(data.sections).map((s,index)=>({...s,index}));
  const tabs=[['textures','原图 · '+count(data,'texture')],['modules','脚本模块 · '+count(data,'module')],
    ['scenes','场景 · '+count(data,'scene')],['all','全部区段']];
  root.innerHTML=`<div class="rf-inventory">
    <div class="rf-pills" role="group" aria-label="解析内容">${tabs.map(([id,label])=>
      `<button type="button" data-inventory="${id}">${label}</button>`).join('')}</div>
    <div class="rf-inventory-content"></div></div>`;
  root.addEventListener('error',event=>{
    if (event.target instanceof HTMLImageElement) event.target.replaceWith('加载失败');
  },true);
  const content=root.querySelector('.rf-inventory-content'), buttons=root.querySelectorAll('[data-inventory]');
  function choose(tab) {
    for (const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.inventory===tab));
    if (tab==='textures') return showTextures(content,data,projectId,observed);
    if (tab==='modules') {
      const scripts=sections.filter(item=>/^\[J\d+\]|内联脚本/.test(item.name));
      content.innerHTML=`<p>这里的浏览操作不会计入工具读取记录。</p>
        ${modules.length+scripts.length>8?'<div class="rf-bar rf-filter"><input type="search" placeholder="搜索模块或脚本" aria-label="搜索模块或脚本"><span role="status"></span></div>':''}
        ${listing('可读模块',modules,'modules')}
        ${scripts.length?listing('脚本区段',scripts,'scripts'):''}`;
      const query=content.querySelector('input');
      if (query) query.oninput=()=>{
        const term=query.value.trim().toLowerCase();
        let found=0;
        for (const row of content.querySelectorAll('li')) {
          row.hidden=!row.firstElementChild.textContent.toLowerCase().includes(term);
          if (!row.hidden) found++;
        }
        content.querySelector('[role=status]').textContent=term?'找到 '+found+' 项':'';
      };
    } else if (tab==='scenes') {
      const scenes=sections.filter(item=>/scene|场景/i.test(item.name));
      content.innerHTML=`<h3>场景摘要</h3>
        <p>${esc(data.replica?.format || 'HTML')} · 已识别 ${count(data,'scene')} 个场景</p>
        <p class="rf-scene-summary">${esc(data.replica?.summary || data.summary || '暂无场景说明。')}</p>
        ${scenes.length?listing('场景相关区段',scenes,'scenes'):''}`;
    } else {
      content.innerHTML=listing('代码区段',sections,'sections')+listing('内嵌资源',assets,'assets');
    }
    for (const b of content.querySelectorAll('[data-section]:not(:disabled)')) b.onclick=()=>{
      const index=Number(b.dataset.section);
      openSection({index,name:sections[index]?.name||'区段 '+(index+1)});
    };
  }
  for (const b of buttons) b.onclick=()=>choose(b.dataset.inventory);
  choose(initial||'all');
  const active=root.querySelector('[data-inventory][aria-pressed=true]');
  if (active) active.parentElement.scrollLeft=active.offsetLeft-(active.parentElement.clientWidth-active.clientWidth)/2;
}
