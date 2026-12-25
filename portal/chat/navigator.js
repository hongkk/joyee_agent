// Adapted from 99116627f5deab2c.js (conversationNavigator). All measurements are
// relative to the chat viewport so project-panel resize never scrolls the document.
import { ACTIVE, elapsed, esc, setHTML } from './shared.js';
const short = (s,n) => String(s || '').replace(/\s+/g,' ').trim().slice(0,n);
const prompt = t => short(t.message,140) || '附件消息';
const status = t => ACTIVE.has(t.status) ? 'running' : t.status;
const label = {running:'进行中',failed:'未完成',cancelled:'已中断'};

export function turnNavigator(nav, viewport, signal) {
  const ticks=nav.querySelector('.chat-ticks');
  const hint=nav.querySelector('.chat-nav-preview');
  const listen=(el,event,fn,options={})=>el.addEventListener(event,fn,{signal,...options});
  let turns=[], index=-1, hover=-1, focus=-1, drag=-1, moved=false, raf=0, lastWheel=0, closeTimer;
  const buttons=()=>Array.from(ticks.children);
  const items=()=>Array.from(viewport.querySelectorAll('.chat-turn[data-turn]'));
  function select(next) {
    if (next<0 || next>=turns.length) return;
    index=next;
    const list=buttons();
    list.forEach((el,i)=>{
      if (next===i) el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');
      el.tabIndex=i===(focus<0?index:focus) ? 0 : -1;
    });
    const active=list[next];
    if (!active || ticks.clientHeight===0) return;
    const current=active.getBoundingClientRect();
    const view=ticks.getBoundingClientRect();
    if (current.top<view.top) ticks.scrollTop+=current.top-view.top;
    else if (current.bottom>view.bottom) ticks.scrollTop+=current.bottom-view.bottom;
  }
  function updateIndex() {
    raf=0;
    if (nav.hidden || signal.aborted) return;
    const list=items();
    const line=viewport.getBoundingClientRect().top+Math.min(.3*viewport.clientHeight,160);
    let next=0;
    for (const [i,el] of list.entries()) {
      if (el.getBoundingClientRect().top>line) break;
      next=i;
    }
    const bottom=viewport.scrollHeight>viewport.clientHeight && viewport.scrollTop+viewport.clientHeight>=viewport.scrollHeight-8;
    if (bottom) next=list.length-1;
    else if (index>=0 && index!==next && list[index] && list[next]) {
      const diff=line-list[Math.max(index,next)].getBoundingClientRect().top;
      if (next>index ? diff<24 : diff>-24) next=index;
    }
    if (index!==next) select(next);
    position();
  }
  function measure() { if (!raf && !nav.hidden) raf=requestAnimationFrame(updateIndex); }
  function jump(next) {
    const el=items()[next];
    if (!el) return;
    select(next);
    viewport.scrollTo({
      top:Math.max(0,viewport.scrollTop+el.getBoundingClientRect().top-viewport.getBoundingClientRect().top-16),
      behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
  function position() {
    if (hint.hidden || nav.hidden || hover<0) return;
    const button=ticks.children[hover];
    if (!button) return;
    const half=hint.offsetHeight/2;
    const owner=viewport.getBoundingClientRect();
    const rect=button.getBoundingClientRect();
    const y=Math.max(owner.top+half+8,Math.min(owner.bottom-half-8,rect.top+rect.height/2));
    hint.style.top=(y-nav.getBoundingClientRect().top)+'px';
  }
  function hide() {
    clearTimeout(closeTimer);hover=-1;
    hint.hidden=true;
    ticks.querySelector('[aria-describedby]')?.removeAttribute('aria-describedby');
  }
  function preview(i) {
    hide();
    const t=turns[i];
    if (!t || !ticks.children[i]) return;
    hover=i;
    const state=status(t);
    hint.hidden=false;
    ticks.children[i].setAttribute('aria-describedby',hint.id);
    setHTML(hint,`<p><strong>第 ${i+1} / ${turns.length} 轮</strong>${esc(elapsed(t))}
        ${label[state]?`<span data-state="${esc(state)}">${esc(label[state])}</span>`:''}</p>
      <div>${esc(prompt(t))}</div><div>${esc(short(t.answer,280) || '等待回复')}</div>`);
    position();
  }
  function render(session) {
    turns=session?.turns || [];
    nav.hidden=turns.length<2;
    if (nav.hidden) {hide();index=-1;focus=-1;return;}
    const changed=setHTML(ticks,turns.map((t,i)=>
      `<button type="button" data-tick="${i}" data-status="${esc(status(t))}" tabindex="-1"
        aria-label="跳转到第 ${i+1} 轮：${esc(prompt(t))}"><span aria-hidden="true"></span></button>`).join(''));
    if (changed) {hide();index=-1;focus=-1;}
    if (hover>=0) preview(hover);
    measure();
  }
  function hit(e) {
    const button=e.target.closest('[data-tick]');
    return button ? +button.dataset.tick : -1;
  }
  listen(nav,'wheel',e=>{
    if (nav.hidden) return;
    e.preventDefault();
    const now=Date.now();
    if (now-lastWheel<150 || !e.deltaY) return;
    lastWheel=now;
    const next=Math.max(0,Math.min(turns.length-1,index+Math.sign(e.deltaY)));
    if (next!==index) jump(next);
  },{passive:false});
  listen(ticks,'focusin',e=>{focus=hit(e);preview(focus);select(index);});
  listen(ticks,'focusout',e=>{if (!nav.contains(e.relatedTarget)) {focus=-1;select(index);hide();}});
  listen(ticks,'pointerover',e=>{
    const i=hit(e);
    if (i<0) return;
    preview(i);
    if (drag>=0 && drag!==i) {drag=i;moved=true;jump(i);}
  });
  listen(nav,'pointerleave',()=>{clearTimeout(closeTimer);closeTimer=setTimeout(hide,120);});
  listen(ticks,'pointerdown',e=>{if (e.button===0) {drag=hit(e);moved=false;}});
  listen(window,'pointerup',()=>{drag=-1;});
  listen(window,'pointercancel',()=>{drag=-1;moved=false;});
  listen(ticks,'click',e=>{if (!moved) jump(hit(e));moved=false;});
  listen(ticks,'keydown',e=>{
    if (e.key==='Escape') {hide();return;}
    const i=hit(e);
    const next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:turns.length-1}[e.key];
    if (next!=null) {e.preventDefault();ticks.children[Math.max(0,Math.min(turns.length-1,next))]?.focus();}
  });
  listen(viewport,'scroll',measure,{passive:true});
  listen(ticks,'scroll',position,{passive:true});
  const ro=new ResizeObserver(measure);
  ro.observe(viewport);
  ro.observe(viewport.querySelector('.chat-content'));
  signal.addEventListener('abort',()=>{ro.disconnect();cancelAnimationFrame(raf);clearTimeout(closeTimer);},{once:true});
  return {render};
}
