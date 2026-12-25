import {$,esc,icon,button,popup,item,storage,failure,toast} from './ui.js';

const catalog={
  dist:['产物','package','works'],files:['资产','folder-open','editor'],aigc:['AIGC','sparkles','media'],
  export:['交付','rocket','delivery'],'batch-export':['批量导出','boxes','delivery'],
  git:['版本','git-branch','editor'],params:['调整参数','sliders-horizontal','params'],levels:['关卡 / 场景','layers','params'],
  tasks:['任务','list-todo','runtime'],desktop:['桌面','cloud','runtime'],terminal:['终端','square-terminal','runtime'],
  preview:['试玩','play','works'],tracking:['埋点检查','activity','works'],history:['构建记录','history','works'],
  model:['模型预览','box','params'],skills:['Skills 管理','sparkles','skills'],tools:['工具配置','puzzle','skills']
};
const initial=['dist','batch-export','export'];
export function inspector(ctx){
  const root=$('#studio'),outlet=$('#tool-content'),header=$('#tabs'),splitter=$('#splitter');
  let ids=[],active='',visible=false,max=false,details={},mounted,sequence=0,dragging,previousSize='',project='';
  let split=storage.get('split',48);
  function remember(){
    if(project)storage.set('tabs.'+project,{ids,active,visible:ctx.narrow?true:visible});
  }
  function paint(){
    root.style.setProperty('--inspector',Math.min(80,Math.max(20,split))+'%');
    splitter.setAttribute('aria-valuenow',String(Math.round(split)));
    splitter.setAttribute('aria-valuemin','20');splitter.setAttribute('aria-valuemax','80');
    const single=ctx.narrow||$('.pc-inner').clientWidth<720;
    root.toggleAttribute('data-fold',!visible);
    root.toggleAttribute('data-max',visible&&(max||single));
    header.innerHTML=`<div class="pc-tab-strip" role="tablist" aria-label="作品标签页">${ids.map(id=>{
      const [title,symbol]=catalog[id];
      return `<div class="pc-tab ${active===id?'active':''}" data-tab="${id}" draggable="true">
      <button role="tab" title="${title} · 拖动调整顺序，可按 Alt + 左右方向键移动标签页。" aria-label="${title}" aria-selected="${id===active}" data-show="${id}">${icon(symbol)}${title}</button>
      <button class="pc-drop-tab" data-drop="${id}" title="关闭${title}标签页" aria-label="关闭${title}标签页">${icon('x',13)}</button></div>`;
    }).join('')}</div>${button('new-tab','plus','打开新标签页')}
      <div class="pc-tab-tools">${button('maximize',max?'minimize-2':'maximize-2',max?'还原':'最大化','pc-maximize')}${button('fold','x','收起作品面板')}</div>`;
    const selected=$('.active',header);
    if(selected)selected.scrollIntoView({block:'nearest',inline:'nearest'});
    ctx.emit('layout');
  }
  function cleanup(){
    sequence++;
    try{
      if(typeof mounted==='function')mounted();else mounted?.destroy?.();
    }catch(err){console.error(err)}
    mounted=null;
    outlet.replaceChildren();
  }
  function reset(){
    cleanup();ids=[];active='';visible=false;max=false;details={};project='';
  }
  async function mount(view,detail) {
    cleanup();
    const seq=sequence;
    const mod=catalog[view][2];
    const el=document.createElement('div');el.className='pc-module pc-'+mod;
    el.dataset.view=view;el.innerHTML='<div class="pc-loading">正在加载…</div>';
    outlet.append(el);
    try{
      const module=await import('./'+mod+'.js');
      if(seq!==sequence)return;
      const sub=Object.create(ctx);sub.view=view;sub.detail=detail;
      el.replaceChildren();
      const value=await module.mount(el,sub);
      if(seq===sequence)mounted=value||{};
      else if(typeof value==='function')value();else value?.destroy?.();
    }catch(e){console.error(e);failure(el,e.message,()=>mount(view,detail))}
  }
  async function start(view){
    project=ctx.project.id;
    const s=storage.get('tabs.'+project,{});
    ids=Array.isArray(s.ids)?[...new Set(s.ids.filter(k=>Object.hasOwn(catalog,k)))]:initial.slice();
    active=Object.hasOwn(catalog,view)?view:ids.includes(s.active)?s.active:ids[0]||'dist';
    if(!ids.includes(active))ids.push(active);
    visible=!ctx.narrow&&$('.pc-inner').clientWidth>=725&&(!!view||s.visible!==false);
    paint();
    if(visible)await mount(active,{});
  }
  function responsive(){
    const mode=ctx.narrow?'phone':$('.pc-inner').clientWidth<720?'narrow':'normal';
    if(mode!==previousSize&&previousSize){
      if(mode!=='normal'){
        // An open native modal keeps the rest of the page inert. Its ancestors
        // must stay visible if the window is resized while choosing an option.
        max=false;
        visible=visible&&!!outlet.querySelector('dialog[open]');
      }
      else if(active&&project&&storage.get('tabs.'+project,{}).visible!==false){
        visible=true;if(!mounted)mount(active,details[active]||{});
      }
    }
    previousSize=mode;
    paint();
  }
  async function reveal(view,detail={}){
    if(view==='models')view='model';
    if(view==='delivery')view='export';
    if(!Object.hasOwn(catalog,view))throw new Error('未找到工具页。');
    const same=view===active&&mounted;
    if(!ids.includes(view))ids.push(view);
    active=view;visible=true;
    if(Object.keys(detail).length)details[view]=detail;
    paint();remember();ctx.emit('panel');
    if(same&&!Object.keys(detail).length)return;
    if(same&&view==='files'&&detail.path&&typeof mounted.update==='function'){
      mounted.update({type:'openFile',...detail});return;
    }
    if(same&&view==='dist'&&detail.runtime&&$('iframe[data-job-id]',outlet))return;
    await mount(view,detail);
  }
  function fold(){
    visible=false;max=false;paint();remember();ctx.emit('panel');
  }
  function drop(id){
    const i=ids.indexOf(id);
    if(i<0)return;
    ids.splice(i,1);delete details[id];
    if(!ids.length){cleanup();active='';fold();return}
    if(active===id)reveal(ids[Math.min(ids.length-1,i)]);
    else{paint();remember()}
  }
  function menu(anchor){
    if(!anchor)return;
    const render=k=>item(k,catalog[k][1],k==='aigc'?'新建 AIGC':catalog[k][0],'',ids.includes(k));
    const html=['dist','files','aigc','export','batch-export','git','params','levels'].map(render).join('')+
      '<hr><p>更多工具</p>'+['tasks','desktop','terminal'].map(render).join('')+
      '<hr><p>分享</p>'+item('share','share-2','分享当前对话')+item('shares','link-2','我的分享')+
      '<hr class="pc-extra-tools"><p>本机工具</p>'+['preview','tracking','history','model','skills','tools'].map(render).join('')+
      item('settings','settings','项目设置');
    return popup(anchor,html,v=>ctx.open(v),{width:192});
  }
  function reorder(id,index){
    const start=ids.indexOf(id);
    if(start<0||index<0||index>=ids.length)return;
    ids.splice(start,1);ids.splice(index,0,id);
    paint();remember();$('[data-show="'+id+'"]',header)?.focus();
  }
  header.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.drop)return drop(b.dataset.drop);
    if(b.dataset.show)return reveal(b.dataset.show).catch(err=>toast(err.message,'error'));
    if(b.dataset.pc==='new-tab')menu(b);
    if(b.dataset.pc==='fold')fold();
    if(b.dataset.pc==='maximize'){max=!max;paint();ctx.emit('layout')}
  };
  header.addEventListener('wheel',e=>{
    const strip=$('.pc-tab-strip',header);
    if(strip.scrollWidth>strip.clientWidth&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){strip.scrollLeft+=e.deltaY;e.preventDefault()}
  },{passive:false});
  header.addEventListener('keydown',e=>{
    const id=e.target.dataset.show;
    if(!id)return;
    if(e.key==='Delete'){drop(id);return}
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();const index=ids.indexOf(id)+(e.key==='ArrowLeft'?-1:1);
    if(e.altKey)reorder(id,index);
    else if(ids[index]){reveal(ids[index]);$('[data-show="'+ids[index]+'"]',header).focus()}
  });
  header.ondragstart=e=>{
    const tab=e.target.closest('[data-tab]');
    if(!tab)return;
    dragging=tab.dataset.tab;e.dataTransfer.setData('text/plain',dragging);e.dataTransfer.effectAllowed='move';
  };
  header.ondragover=e=>{if(!dragging)return;e.preventDefault();e.target.closest('[data-tab]')?.classList.add('dragover')};
  header.ondragleave=e=>e.target.closest('[data-tab]')?.classList.remove('dragover');
  header.ondrop=e=>{
    const tab=e.target.closest('[data-tab]');if(!dragging||!tab)return;
    e.preventDefault();reorder(dragging,ids.indexOf(tab.dataset.tab));dragging=null;
  };
  header.ondragend=()=>{dragging=null;header.querySelectorAll('.dragover').forEach(el=>el.classList.remove('dragover'))};
  function resize(next){
    split=Math.min(80,Math.max(20,next));
    root.style.setProperty('--inspector',split+'%');splitter.setAttribute('aria-valuenow',String(Math.round(split)));
    ctx.emit('layout');
  }
  splitter.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();splitter.setPointerCapture(e.pointerId);root.classList.add('pc-dragging');
    const r=$('.pc-inner').getBoundingClientRect();
    splitter.onpointermove=ev=>resize((r.right-ev.clientX)/r.width*100);
    splitter.onlostpointercapture=()=>{splitter.onpointermove=null;root.classList.remove('pc-dragging');storage.set('split',split)};
  };
  splitter.ondblclick=()=>{resize(48);storage.set('split',split)};
  splitter.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    resize(split+(e.key==='ArrowLeft'?3:-3));storage.set('split',split);
  };
  return {start,reveal,menu,fold,reset,responsive,get current(){return visible?active:''},get last(){return active}};
}
