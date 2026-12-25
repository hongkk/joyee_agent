import {panelBounds} from './rules.js';

export function createUI(root,ctx) {
  const {esc,icon}=ctx;
  const base=ctx.api('workfiles/');
  const id=ctx.project.id;
  const controller=new AbortController(), {signal}=controller;
  const active=()=> !signal.aborted && ctx.project?.id===id;
  const check=()=>{ if (!active()) throw new DOMException('当前项目已切换','AbortError'); };
  const on=(el,name,callback,opts={})=>el.addEventListener(name,callback,{...opts,signal});
  const url=(op,params={})=>base+op+(Object.keys(params).length?'?'+new URLSearchParams(params):'');
  async function request(path,body) {
    check();
    const result=await ctx.request(path,body);
    check();
    return result;
  }
  const get=(op,params)=>request(url(op,params));
  const post=(op,body={})=>request(url(op),body);
  const toast=(message,tone='success')=>{if(active())ctx.toast(message,tone);};
  const fail=error=>{ if (error?.name!=='AbortError') toast(error?.message||String(error),'error'); };
  const run=fn=>Promise.resolve().then(fn).catch(fail);
  const button=(key,label,glyph='',opt={})=>{
    const {text=false,style='',disabled=false,pressed,path,title=label,size=16}=opt;
    return `<button type="button" data-ed="${key}" title="${esc(title)}" aria-label="${esc(label)}"
      class="ed-btn ${text?'ed-label':'ed-icon'} ${style}" ${disabled?'disabled':''}
      ${path===undefined?'':'data-path="'+esc(path)+'"'} ${pressed===undefined?'':'aria-pressed="'+!!pressed+'"'}>
      ${glyph?icon(glyph,size):''}${text?'<span>'+esc(text===true?label:text)+'</span>':''}</button>`;
  };
  const state=(msg,mode='empty',retryKey='')=>`<div class="ed-state ed-${mode}" role="${mode==='error'?'alert':'status'}">
    ${mode==='loading'?icon('loader-circle',20):mode==='error'?icon('circle-alert',20):''}
    <span>${esc(msg)}</span>${retryKey?button(retryKey,'重试','refresh-cw',{text:true,style:'ed-outline'}):''}</div>`;

  let menu;
  const dismiss=()=>{menu?.remove();menu=null;};
  function popup(anchor,items,select,point) {
    dismiss();
    const panel=document.createElement('div');
    menu=panel;
    panel.className='ed-pop';
    panel.setAttribute('role','menu');
    if ('showPopover' in panel) panel.popover='manual';
    panel.innerHTML=items.map(item=>{
      if (!item) return '<hr>';
      if (typeof item==='string') return '<p>'+esc(item)+'</p>';
      const [key,label,glyph,extra={}] = item;
      return button(key,label,glyph,{...extra,text:true});
    }).join('');
    root.append(panel);
    panel.showPopover?.();
    const pos=anchor.getBoundingClientRect();
    const {width,height}=panel.getBoundingClientRect();
    panel.style.left=Math.max(6,Math.min(innerWidth-width-6,point?.x??pos.left))+'px';
    let y=point?.y??pos.bottom+4;
    if (y+height>innerHeight-6) y=point?innerHeight-height-6:Math.max(6,pos.top-height-4);
    panel.style.top=Math.max(6,y)+'px';
    const buttons=[...panel.querySelectorAll('button:not(:disabled)')];
    buttons.forEach(b=>b.setAttribute('role','menuitem'));
    buttons[0]?.focus({preventScroll:true});
    panel.onclick=event=>{
      event.stopPropagation();
      const item=event.target.closest('button[data-ed]');
      if (!item || item.disabled) return;
      dismiss();
      anchor.focus({preventScroll:true});
      run(()=>select(item.dataset.ed));
    };
    panel.onkeydown=e=>{
      const index=buttons.indexOf(document.activeElement);
      if (e.key==='Escape' || e.key==='Tab') {
        e.preventDefault();e.stopPropagation();dismiss();anchor.focus({preventScroll:true});
      } else if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault();
        buttons[(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
      }
    };
  }
  on(document,'pointerdown',e=>{if(menu && !menu.contains(e.target))dismiss();},{capture:true});
  on(window,'resize',dismiss);

  function dialog({title,html,width=480,footer='',className='',mount}) {
    check();
    dismiss();
    return new Promise((resolve,reject)=>{
      const el=document.createElement('dialog');
      el.className='ed-dialog '+className;
      el.setAttribute('aria-label',title);
      el.style.width=width+'px';
      el.innerHTML=`<header><strong>${esc(title)}</strong>${button('close','关闭','x')}</header>
        <section class="ed-body">${html}</section><p class="ed-problem" role="alert" hidden></p>
        ${footer?'<footer>'+footer+'</footer>':''}`;
      root.append(el);
      let finished=false, busy=false, cleanup;
      const problem=msg=>{const p=el.querySelector('.ed-problem');p.hidden=!msg;p.textContent=msg||'';};
      function close(value=null) {
        if(finished)return;
        finished=true;
        signal.removeEventListener('abort',cancel);
        if (typeof cleanup==='function') cleanup();
        el.close();el.remove();
        resolve(value);
      }
      const cancel=()=>close();
      signal.addEventListener('abort',cancel,{once:true});
      const setBusy=state=>{
        busy=state;
        el.setAttribute('aria-busy',String(state));
        el.querySelector('header button').disabled=state;
        const footer=el.querySelector(':scope > footer');
        if (footer) footer.inert=state;
      };
      const submit=async fn=>{
        if (busy || finished) return;
        problem();
        setBusy(true);
        try { const value=await fn(); if(value!==false)close(value); }
        catch(error){problem(error.message);}
        finally {if(!finished)setBusy(false);}
      };
      el.addEventListener('cancel',e=>{e.preventDefault(); if(!busy)close();});
      el.addEventListener('click',e=>{
        e.stopPropagation();
        if(e.target.closest('[data-ed="close"]')&&!busy)close();
      });
      el.addEventListener('keydown',e=>e.stopPropagation());
      el.showModal();
      try { cleanup=mount?.(el,{close,submit,setBusy,problem}); }
      catch(e){el.close();el.remove();signal.removeEventListener('abort',cancel);reject(e);}
    });
  }

  function ask({title,description='',value='',label,confirm='确认',cancel='取消',danger=false,details='',validate,action,select='all',limit=512}) {
    return dialog({
      title,html:(description?'<p>'+esc(description)+'</p>':'')+details+(label?
        `<label class="ed-field">${esc(label)}<input class="ed-input" autofocus autocomplete="off"
        aria-label="${esc(label)}" maxlength="${limit}" value="${esc(value)}"></label>`:''),
      footer:button('close',cancel,'',{text:true,style:'ed-outline'})+button('accept',confirm,'',{text:true,style:danger?'ed-red':'ed-primary'}),
      mount(el,{submit}){
        const input=el.querySelector('input'),ok=el.querySelector('[data-ed="accept"]');
        const sync=()=>{ok.disabled=input && !(validate?validate(input.value):input.value.trim());};
        if (input) {
          input.oninput=sync;
          input.focus();
          if (select==='all') input.select();
          else input.setSelectionRange(select,input.value.length);
          input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing && e.keyCode!==229){e.preventDefault();ok.click();}};
          sync();
        }
        ok.onclick=()=>submit(()=>action?action(input?.value.trim()):input?.value.trim()??true);
      }
    });
  }
  const notify=path=>{
    if (!active())return;
    ctx.emit('fileChanged',{path,projectId:id,origin:root});
    run(()=>ctx.refresh());
  };
  return {root,ctx,id,esc,icon,active,signal,check,on,url,get,post,toast,fail,run,button,state,popup,dismiss,dialog,ask,notify,
    destroy(){controller.abort();dismiss();}};
}

export function splitter(ui,frame,divider,start,changed) {
  let preferred=start||260,drag;
  function fit(value=preferred) {
    const {min,max}=panelBounds(frame.clientWidth);
    const px=Math.round(Math.max(min,Math.min(max,value)));
    frame.style.setProperty('--ed-sidebar',px+'px');
    for (const [key,v] of Object.entries({min,max,now:px})) divider.setAttribute('aria-value'+key,String(Math.round(v)));
    return px;
  }
  const commit=value=>{preferred=fit(value);changed(preferred);};
  ui.on(divider,'dblclick',()=>commit(260));
  ui.on(divider,'keydown',e=>{
    const step=e.shiftKey?40:10;
    const value={ArrowLeft:fit()-step,ArrowRight:fit()+step,Home:0,End:Infinity}[e.key];
    if (value!==undefined){e.preventDefault();commit(value);}
  });
  ui.on(divider,'pointerdown',e=>{
    if (e.button!==0) return;
    e.preventDefault();
    drag={x:e.clientX,width:fit(),id:e.pointerId};
    divider.setPointerCapture(e.pointerId);
    frame.classList.add('ed-resizing');
  });
  ui.on(divider,'pointermove',e=>{
    if(drag?.id===e.pointerId) preferred=fit(drag.width+e.clientX-drag.x);
  });
  ui.on(divider,'lostpointercapture',()=>{
    drag=null;frame.classList.remove('ed-resizing');commit(preferred);
  });
  const observer=new ResizeObserver(()=>{if(!drag)fit();});
  observer.observe(frame);
  ui.signal.addEventListener('abort',()=>observer.disconnect(),{once:true});
  fit();
}

export async function copyText(text,ui) {
  try {await navigator.clipboard.writeText(text);ui.toast('已复制');}
  catch {
    await ui.dialog({title:'复制失败，请选中后手动复制',html:'<textarea class="ed-input" readonly>'+ui.esc(text)+'</textarea>',
      mount(el){el.querySelector('textarea').select();}});
  }
}
