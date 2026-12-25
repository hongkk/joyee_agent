import { esc, frames, image, meta, time, title, warnings } from './data.js';
import { detailDialog, sourceDialog, zoomDialog } from './detail.js';
import { inventorySummary } from './inventory.js';
import { renderSurveys, sampledViews } from './surveys.js';

export function preview(root,ctx,ref,modal,request) {
  const projectId = ctx.project.id;
  const list = frames(ref);
  const $ = selector=>root.querySelector(selector);
  const count = list.length, html = ref.kind==='html';
  let current = 0, timer;
  const button = (id,symbol,text,extra='')=>`<button type="button" class="pc-quick" data-preview="${id}"
    aria-label="${text}" title="${text}" ${extra}>${ctx.icon(symbol,15)}</button>`;
  root.innerHTML = `<section class="rf-preview">
    <div class="rf-bar"><div class="rf-caption"><h3 title="${esc(title(ref))}">${esc(title(ref))}</h3><p>${esc(meta(ref))}</p></div>
      ${html?`<button class="pc-btn" type="button" data-source>${ctx.icon('code-xml',15)}查看源码</button>`:''}
      ${count?button('zoom','maximize-2','放大参考画面'):''}
    </div>
    ${html && ref.replica?inventorySummary(ref,projectId):''}
    <div class="rf-board${html&&!count?' rf-no-preview':''}">
      <div class="rf-picture"></div><div class="rf-surface" hidden></div>
      <span class="rf-guide" hidden></span>
    </div>
    ${count ? `<div class="rf-bar rf-transport">
      ${count>1 ? button('play','play','轮播关键帧') + button('prev','chevron-left','上一帧') + button('next','chevron-right','下一帧') : ''}
      <span class="rf-time"></span>${count>1?'<span>关键帧轮播 · 每秒一帧</span>':''}
    </div>` : ''}
    ${count>1?`<div class="rf-strip" role="group" aria-label="选择参考帧">
      ${list.map((frame,i)=>`<button type="button" data-frame="${i}">
        ${image(frame.url,'',projectId)}<span>${time(frame.atMs)}</span></button>`).join('')}
    </div>`:''}
  </section>
  <div class="rf-surveys"></div>
  <section class="rf-analysis">
    <div class="rf-bar"><h3>解析摘要</h3>
      ${html?`<button class="rf-link" type="button" data-detail>
        ${Number(ref.sectionCount ?? ref.sections?.length ?? 0)} 个区段 · ${Number(ref.assetCount ?? ref.assets?.length ?? 0)} 个资源 ${ctx.icon('chevron-right',14)}</button>`:''}
    </div>
    <p>${esc(ref.summary || '未提供摘要。')}</p>${warnings(ref.warnings)}
    ${ref.events?.length ? `<details><summary>已记录事件 · ${ref.events.length}</summary>
      <ol>${ref.events.map(e=>`<li>${time(e.atMs)} · ${esc(e.name)}</li>`).join('')}</ol></details>` : ''}
  </section>`;
  if (html) {
    $('[data-source]').onclick = ()=>{stop();sourceDialog(modal,request,ref)};
    for (const b of root.querySelectorAll('[data-detail],[data-inspect]')) {
      b.onclick = ()=>{stop();detailDialog(modal,request,ref,projectId,b.dataset.inspect)};
    }
    root.querySelector('.rf-texture-strip')?.addEventListener('error',event=>event.target.remove(),true);
    renderSurveys($('.rf-surveys'),sampledViews(ref),projectId,args=>{stop();modal(args)},true);
  }
  const picture = $('.rf-picture'), surface = $('.rf-surface');
  const select = [...root.querySelectorAll('[data-frame]')];
  const play = $('[data-preview=play]');
  function stop() {
    clearInterval(timer);
    timer = undefined;
    if (play) {
      play.innerHTML = ctx.icon('play',15);
      play.setAttribute('aria-label',play.title='轮播关键帧');
    }
  }
  // Match the overlay to the visible image, excluding object-fit letterboxing.
  function align() {
    const img = picture.querySelector('img');
    if (!img?.naturalWidth || !img.naturalHeight) {surface.hidden=true;return}
    const scale = Math.min(picture.clientWidth/img.naturalWidth,picture.clientHeight/img.naturalHeight);
    surface.hidden = false;
    surface.style.width = img.naturalWidth*scale+'px';
    surface.style.height = img.naturalHeight*scale+'px';
  }
  const observer = new ResizeObserver(align);
  observer.observe(picture);
  function display(i) {
    current = i;
    const frame = list[i];
    if (!frame) {
      picture.innerHTML = '<span class="rf-missing">未生成预览帧，请查看解析摘要。</span>';
      return;
    }
    surface.hidden = true;
    picture.innerHTML = image(frame.url,'参考画面 · '+time(frame.atMs),projectId);
    const img = picture.querySelector('img');
    if (img) {
      img.onload = align;
      img.onerror = ()=>{
        if (!img.isConnected) return;
        stop();
        picture.innerHTML = '<div class="rf-missing">画面加载失败。请检查本机连接或重新上传。<button type="button" class="pc-btn" data-retry-frame>重试加载</button></div>';
        picture.querySelector('button').onclick = ()=>display(i);
        $('[data-preview=zoom]').disabled=true;
      };
      if (img.complete) align();
    }
    $('[data-preview=zoom]').disabled = !img;
    $('.rf-time').textContent = (i+1)+' / '+count+' · '+time(frame.atMs);
    if (count>1) {
      $('[data-preview=prev]').disabled = i===0;
      $('[data-preview=next]').disabled = i===count-1;
      for (const b of select) b.setAttribute('aria-pressed',String(Number(b.dataset.frame)===i));
      const active = select[i], strip = active.parentElement;
      strip.scrollLeft = active.offsetLeft - (strip.clientWidth-active.clientWidth)/2;
    }
  }
  if (count) $('[data-preview=zoom]').onclick = ()=>{
    stop();
    zoomDialog(modal,projectId,list.map(f=>({url:f.url,label:time(f.atMs)})),current);
  };
  if (count>1) {
    for (const b of select) b.onclick = ()=>{stop();display(Number(b.dataset.frame))};
    $('[data-preview=prev]').onclick = ()=>{stop();display(current-1)};
    $('[data-preview=next]').onclick = ()=>{stop();display(current+1)};
    play.onclick = ()=>{
      if (timer) return stop();
      play.innerHTML = ctx.icon('pause',15);
      play.setAttribute('aria-label',play.title='暂停轮播');
      if (current===count-1) display(0);
      timer = setInterval(()=>{
        display(current+1);
        if (current===count-1) stop();
      },1000);
    };
    surface.addEventListener('pointerdown',stop);
  }
  display(0);
  return {time:()=>list[current]?.atMs,dispose(){stop();observer.disconnect()}};
}
