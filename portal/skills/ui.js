// Match the public reader's front-matter rule. Untrusted Markdown is rendered
// with an explicit text-only element allowlist and no network-capable tags.
export function stripHeader(source) {
  const m=source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return m&&/^(?:name|description):/m.test(m[1]) ? source.slice(m[0].length).trim() : source;
}
export function readMarkdown(source,ctx){
  const body=stripHeader(source);
  if(globalThis.marked?.parse&&globalThis.DOMPurify){
    const markdown=globalThis.marked.parse(body,{async:false,gfm:true,breaks:true});
    return globalThis.DOMPurify.sanitize(markdown,{
      ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','p','ul','ol','li','br','hr','blockquote','code','pre','strong','em','del','s','table','tr','th','td','thead','tbody','span'],
      ALLOWED_ATTR:[],ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false
    });
  }
  return '<pre class="sk-text">'+ctx.esc(body)+'</pre>';
}
export function notice(el,error) {
  const node=el.querySelector('[data-alert]');
  if(!node)return;
  node.hidden=!error;
  node.textContent=error?.message||String(error||'');
  if(error)node.scrollIntoView({block:'nearest'});
}
export function popup(ui,title,html,wide=false){
  const {ctx,dialogs}=ui;
  const modal=document.createElement('dialog');
  modal.className='pc-skills-dialog'+(wide?' sk-wide':'');
  modal.setAttribute('aria-label',title);
  modal.innerHTML=`<div class="sk-dialog">
    <header><h2>${ctx.esc(title)}</h2>
    <button class="sk-icon" aria-label="关闭" data-close>${ctx.icon('x',17)}</button></header>
    <div class="sk-alert" role="alert" data-alert hidden></div>
    ${html}
  </div>`;
  document.body.append(modal);
  dialogs.add(modal);
  const controller=new AbortController();
  const close=()=>{if(modal.open)modal.close()};
  modal.addEventListener('close',()=>{
    controller.abort();
    dialogs.delete(modal);
    modal.remove();
  },{once:true});
  modal.querySelector('[data-close]').onclick=close;
  modal.addEventListener('keydown',event=>{
    if(event.key==='Escape')event.stopPropagation();
  });
  modal.addEventListener('click',e=>{
    if(e.target!==modal)return;
    const b=modal.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close();
  });
  modal.showModal();
  return {modal,close,signal:controller.signal};
}
export function onAction(el,fn){
  el.addEventListener('click',async event=>{
    const button=event.target.closest('[data-action]');
    if(!button||button.disabled||!el.contains(button))return;
    event.stopPropagation();
    try{
      const action=button.dataset.action;
      if(button.matches('button'))button.disabled=true;
      notice(el);
      await fn(action,button,event);
    }catch(error){notice(el,error)}
    finally{if(button.matches('button')&&button.isConnected)button.disabled=false}
  });
}
export const switchButton=(on,title,action,id='')=>`<button type="button" class="sk-switch" data-action="${action}" data-id="${id}" role="switch" aria-checked="${on}" aria-label="${title}"><span></span></button>`;
export function downloadText(name,text,type='text/plain') {
  const url=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);
  a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function markBusy(el,busy) {
  el.setAttribute('aria-busy',String(busy));
  for(const button of el.querySelectorAll('button:not([data-close])')){
    if(busy&&!button.disabled){button.disabled=true;button.dataset.waiting='true'}
    if(!busy&&button.dataset.waiting){button.disabled=false;delete button.dataset.waiting}
  }
}
export function compose(ui,skill,text,attachments) {
  const {ctx}=ui;
  for(const dialog of ui.dialogs)dialog.close();
  ctx.emit('compose',{text:text??skill.example,skills:[{id:skill.id,name:skill.name,title:skill.title,
    description:skill.description,revision:skill.revision}],...(attachments?.length?{attachments}:{})});
}
export function size(b){
  if(!Number.isFinite(b))return '—';
  return b<1024?b+' B':b<1048576?(b/1024).toFixed(1)+' KiB':(b/1048576).toFixed(2)+' MiB';
}
export const dateLabel=ts=>new Date(ts).toLocaleString('zh-CN',{hour12:false});
