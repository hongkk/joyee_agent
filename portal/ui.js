export const $=(selector,parent=document)=>parent.querySelector(selector);
export const esc=s=>String(s??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const iconCache=new Map();
export function icon(name,size=16) {
  const k=name+':'+size;
  if(iconCache.has(k))return iconCache.get(k);
  const normalized=name.replace(/[-_]/g,'').toLowerCase();
  const lib=window.lucide?.icons||{};
  const id=Object.keys(lib).find(id=>id.toLowerCase()===normalized);
  if(!lib[id])return '';
  const element=window.lucide.createElement(lib[id]);
  element.setAttribute('width',String(size));element.setAttribute('height',String(size));
  element.setAttribute('stroke-width','1.75');element.setAttribute('aria-hidden','true');
  element.classList.add('lucide','lucide-'+name);
  const html=element.outerHTML;iconCache.set(k,html);return html;
}
export const button=(action,symbol,title,cls='')=>`<button type="button" class="pc-quick ${cls}" data-pc="${esc(action)}" title="${esc(title)}" aria-label="${esc(title)}">${icon(symbol,16)}</button>`;
export const item=(value,symbol,label,status='',check=false)=>`<button class="pc-item" data-value="${esc(value)}" type="button" role="menuitem">${icon(symbol)}<span>${esc(label)}</span>${check?icon('check',14):status?' <small>'+esc(status)+'</small>':''}</button>`;
export const storage={
  get(k,d){try{return JSON.parse(localStorage.getItem('studio.'+k))??d}catch{return d}},
  set(k,v){try{localStorage.setItem('studio.'+k,JSON.stringify(v))}catch{}}
};
export async function request(url,body,signal) {
  const dest=new URL(url,location.origin);
  if(dest.origin!==location.origin||!dest.pathname.startsWith('/api/'))throw new Error('本地请求地址无效。');
  let res;
  try{
    res=await fetch(dest,{method:body===undefined?'GET':'POST',
      ...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
      ...(signal instanceof AbortSignal?{signal}:{}),cache:'no-store',redirect:'error'});
  }catch{throw new Error(signal?.aborted?'本次请求已取消。':'连接本机服务失败。请检查启动窗口后重试。')}
  const json=res.headers.get('content-type')?.includes('application/json');
  const data=json?await res.json():await res.text();
  if(!res.ok){
    const error=new Error(data?.error||'请求失败 ('+res.status+')');
    error.status=res.status;error.data=data;throw error;
  }
  return data;
}
let currentMenu;
const allDialogs=[];
export function dismiss(){currentMenu?.()}
export function toast(text,type='info'){
  const box=document.createElement('div');
  box.className='pc-toast '+type;
  box.innerHTML=icon(type==='error'?'circle-alert':type==='success'?'circle-check':'info',17)+'<span>'+esc(text)+'</span>';
  const host=$('#notifications');
  if(host.lastElementChild?.textContent===String(text))return;
  host.append(box);
  while(host.childElementCount>4)host.firstChild.remove();
  box.addEventListener('click',()=>box.remove());
  setTimeout(()=>box.remove(),type==='error'?7600:3600);
}
export function popup(anchor,html,choose,{width=210,align='left',above=false,onMount}={}){
  dismiss();
  const box=document.createElement('div');
  box.className='pc-popup';box.setAttribute('role','menu');
  box.innerHTML=html;box.style.width=width+'px';box.style.zIndex=String(2000+allDialogs.length*10);
  document.body.append(box);
  const r=anchor?.getBoundingClientRect?.()||anchor||{x:20,y:20,left:20,bottom:20};
  const x=align==='right'?r.right-box.offsetWidth:r.left;
  let y=above?r.top-box.offsetHeight-5:r.bottom+5;
  if(y+box.offsetHeight>innerHeight-5&&r.top>box.offsetHeight+12)y=r.top-box.offsetHeight-5;
  box.style.left=Math.max(6,Math.min(x,innerWidth-box.offsetWidth-6))+'px';
  box.style.top=Math.max(6,Math.min(y,innerHeight-box.offsetHeight-6))+'px';
  const controller=new AbortController();
  const close=currentMenu=()=>{box.remove();controller.abort();if(currentMenu===close)currentMenu=null};
  box.addEventListener('click',ev=>{
    const b=ev.target.closest('[data-value]');
    if(!b||b.disabled)return;
    close();Promise.resolve().then(()=>choose?.(b.dataset.value)).catch(e=>toast(e.message,'error'));
  });
  window.addEventListener('resize',close,{signal:controller.signal});
  document.addEventListener('pointerdown',ev=>{if(!box.contains(ev.target))close()},{capture:true,signal:controller.signal});
  document.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'){close();ev.preventDefault();ev.stopPropagation();anchor?.focus?.()}
    else if(['ArrowDown','ArrowUp'].includes(ev.key)){
      const items=Array.from(box.querySelectorAll('[data-value]:not([disabled]):not([hidden])'));
      if(!items.length)return;
      const i=items.indexOf(document.activeElement),inc=ev.key==='ArrowUp'?-1:1;
      items[(i+inc+items.length)%items.length].focus();ev.preventDefault();
    }
  },{capture:true,signal:controller.signal});
  onMount?.(box,close);return close;
}
export function modal({title,html,width=520,onMount,onClose}){
  dismiss();
  const current=document.activeElement;
  const layer=document.createElement('div');layer.className='pc-glass';
  layer.style.zIndex=String(1000+(allDialogs.length+1)*10);
  const key='pc-modal-'+crypto.randomUUID();
  layer.innerHTML=`<section class="pc-dialog" role="dialog" aria-modal="true" aria-labelledby="${key}"><header class="pc-dialog-heading"><h2 id="${key}">${esc(title)}</h2>${button('close','x','关闭')}</header><div class="pc-dialog-body">${html}</div></section>`;
  $('.pc-dialog',layer).style.width=typeof width==='number'?width+'px':width;
  document.body.append(layer);
  let closed=false,cleanup;
  const close=()=>{
    if(closed)return;closed=true;
    if(typeof cleanup==='function')cleanup();
    allDialogs.splice(allDialogs.indexOf(close),1);
    layer.remove();onClose?.();
    if(current?.isConnected)current.focus?.({preventScroll:true});
  };
  allDialogs.push(close);
  let outside=false;
  layer.onpointerdown=e=>{outside=e.target===layer};
  layer.addEventListener('click',e=>{if((e.target===layer&&outside)||e.target.closest('[data-pc=close]'))close()});
  const body=$('.pc-dialog-body',layer);
  layer.addEventListener('keydown',e=>{
    if(e.key==='Tab'){
      const list=Array.from(layer.querySelectorAll('input,select,button,textarea,a[href],[tabindex="0"]')).filter(b=>!b.disabled&&b.offsetWidth);
      const idx=list.indexOf(document.activeElement);
      if((e.shiftKey&&idx<=0)||(!e.shiftKey&&idx===list.length-1)){
        e.preventDefault();(e.shiftKey?list.at(-1):list[0])?.focus();
      }
    }
  });
  $('.pc-dialog-heading button',layer).focus();
  cleanup=onMount?.(body,close);
  return close;
}
document.addEventListener('keydown',ev=>{
  if(ev.key==='Escape'&&!ev.defaultPrevented&&!currentMenu&&allDialogs.length){
    allDialogs.at(-1)();ev.preventDefault();
  }
});
export function confirm(message,title='请确认'){
  return new Promise(resolve=>modal({title,width:418,html:`<div class="pc-shell-form"><p>${esc(message)}</p><div class="pc-foot"><button class="pc-btn" data-pc="close">取消</button><button class="pc-btn strong">确认</button></div></div>`,
    onMount(el,close){$('.strong',el).onclick=()=>{resolve(true);close()}},onClose(){resolve(false)}}));
}
export function failure(el,msg,retry){
  el.innerHTML=`<section class="pc-failure">${icon('circle-alert',26)}<h3>暂时无法加载</h3><span>${esc(msg)}</span><button class="pc-btn" type="button">${icon('refresh-cw')}重试</button></section>`;
  $('button',el).onclick=retry;
}
export function bus(){
  const channels=new Map();
  return {
    on(name,fn){if(!channels.has(name))channels.set(name,new Set());const set=channels.get(name);set.add(fn);return()=>set.delete(fn)},
    emit(name,detail){for(const fn of [...(channels.get(name)||[])]){
      try{Promise.resolve(fn(detail)).catch(e=>{toast(e.message,'error');console.error(e)})}
      catch(e){toast(e.message,'error');console.error(e)}
    }}
  };
}
