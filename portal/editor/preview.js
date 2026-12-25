import { dirname,nameOf,kind,size,prettyTime,extension } from './rules.js';
import { codeSurface } from './code.js';
import { mergeDialog } from './merge.js';
import { copyText } from './ui.js';
import { inspectionLabel } from './inspector.js';

export function previewPanel(ui,host,s,actions) {
  const {button:b,icon,esc}=ui;
  let file=null,editor,model,ticket=0,editing=false,saving=false,location,selection=null,forceText=false;
  const query=selector=>host.querySelector(selector);
  const show=b('show-tree','显示文件列表','panel-left-open',{text:'资产',style:'ed-show-files'});
  const clean=()=>{
    editor?.destroy();editor=null;model?.destroy();model=null;
    for (const item of host.querySelectorAll('audio,video')){item.pause();item.removeAttribute('src');item.load();}
    selection=null;
  };
  function sync(){
    const dirty=!!s.draft;
    const save=query('[data-ed="save"]'),reload=query('[data-ed="reload"]'),add=query('[data-ed="add-context"]');
    if(save)save.disabled=!dirty||saving;
    if(add){
      add.disabled=dirty||saving;
      add.title=dirty?'请先保存编辑，再引用更新后的文件或选区。':selection?'添加选区到聊天':'添加文件到聊天';
      add.setAttribute('aria-label',add.title);
    }
    if(reload) {
      const label=dirty?'放弃编辑并重新读取':'刷新';
      reload.title=label;reload.setAttribute('aria-label',label);
      reload.disabled=saving;
      reload.classList.toggle('ed-warning',dirty);
    }
    query('.ed-filename')?.classList.toggle('ed-dirty',dirty);
    actions.dirty();
  }
  function change(content) {
    const before=s.draft;
    s.draft=content===file.content?null:{path:s.path,content,base:file.content,etag:file.etag};
    if(!!before!==!!s.draft)sync();
    actions.persist();
  }
  function forget(){s.draft=null;actions.persist();}
  async function canLeave(){
    if(saving){ui.toast('文件正在保存，请稍候。','info');return false;}
    if(!s.draft)return true;
    const proceed=await ui.ask({title:'有未保存的修改',description:'切换文件会丢弃当前编辑内容。',cancel:'继续编辑',confirm:'放弃修改',danger:true});
    if(!proceed)return false;
    forget();
    return true;
  }
  function attach(range=selection) {
    if(!file || s.draft || saving) return;
    if(file.binary || kind(file.path)==='image' || kind(file.path)==='audio' || kind(file.path)==='video'){
      ui.ctx.emit('compose',{text:'请查看工程素材 '+file.path+'，'});
      return;
    }
    ui.ctx.emit('compose',{text:'',files:[{path:file.path,...(range||{})}]});
  }
  async function save() {
    if(saving||!s.draft||!editing)return;
    const {path,content,etag}=s.draft;
    let merged=false;
    const write=async (text,version)=>{
      const updated=await ui.post('write',{path,content:text,etag:version});
      file={...updated,content:text};
      forget();
    };
    saving=true;editor?.setReadOnly(true);sync();
    try {
      try {await write(content,etag);}
      catch (err) {
        if(!ui.active())return;
        let pending=await ui.get('file',{path}).catch(()=>null);
        if(!pending || pending.etag===etag || pending.content==null)throw err;
        while(pending && ui.active()){
          const latest=pending;
          pending=null;
          if(latest.content===s.draft.content){file=latest;forget();break;}
          const result=await mergeDialog(ui,{path,base:s.draft.base,theirs:latest.content,ours:s.draft.content,
            save:async text=>{
              try{await write(text,latest.etag);}
              catch(e){
                const next=await ui.get('file',{path}).catch(()=>null);
                if(!next||next.etag===latest.etag||next.content==null)throw e;
                // Another writer won while the user was resolving conflicts.
                // Use their confirmed result as the next draft, including
                // any manual changes. Each retry still needs confirmation.
                pending=next;
                file=latest;
                s.draft={path,base:latest.content,etag:latest.etag,content:text};
                actions.persist();
              }
            }});
          if(!ui.active())return;
          if(result==='latest'){forget();await load(path);return;}
          if(result!=='saved'){if(merged)render();return;}
          merged=true;
          if(pending)ui.toast('文件又有更新。已保留刚才确认的合并结果，请核对最新改动。','info');
        }
      }
      editing=false;
      render();
      ui.toast(merged?'已保存合并结果':'文件已保存');
      ui.notify(path);
      await actions.refresh();
    }catch(e){ui.fail(e);}
    finally{saving=false;if(ui.active()){if(editing)editor?.setReadOnly(false);sync();}}
  }

  function toolbar(textMode) {
    const {path}=file;
    const saveKey=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘S':'Ctrl+S';
    return `<div class="ed-view-head">${show}
       <div class="ed-file-id"><strong title="${esc(path)}" class="ed-filename">${esc(nameOf(path))}</strong>
       ${b('locate','在文件列表中定位','',{text:dirname(path)||'根目录',title:path,style:'ed-path'})}</div>
       ${inspectionLabel(path)?b('inspect',inspectionLabel(path),kind(path)==='model'?'box':'link-2',{style:'ed-narrow-hide'}):''}
       ${b('copy','复制路径','copy',{style:'ed-narrow-hide'})}
       ${b('download','下载当前文件','download',{style:'ed-narrow-hide'})}
       ${b('reload','刷新','refresh-cw')}
       ${b('add-context','添加文件到聊天','message-square-plus',{style:'ed-attach'})}
       ${textMode?editing?
         '<button type="button" class="ed-btn ed-label ed-primary" data-ed="save" aria-label="保存文件" title="保存文件 '+saveKey+'">保存文件<kbd>'+saveKey+'</kbd></button>':
         b('edit','编辑','pencil'):''}${b('file-menu','文件操作','ellipsis')}</div>`;
  }

  function media(content,type) {
    const {path,etag}=file;
    const src=esc(ui.url('raw',{path,v:etag}));
    const metadata=`<section class="ed-meta"><b>素材信息</b><span>格式 <strong>${esc(extension(path).toUpperCase())}</strong></span>
       <span>大小 ${size(file.size)}</span><span class="ed-details"></span><span>修改时间 ${prettyTime(file.mtime)}</span></section>`;
    const stage=type==='image'?
      `<div class="ed-img-viewport" aria-label="可滚动的图片预览"><img alt="${esc(path)}" src="${src}"></div>
      <div class="ed-actions ed-zoom">${b('fit','适应窗口','maximize')}
        ${b('fit-width','适应宽度','move-horizontal')}${b('original','原始大小','scan')}
        ${b('out','缩小','minus')}<span>适应</span>${b('in','放大','plus')}
        ${b('process','处理图片','sliders-horizontal',{text:true,style:'ed-outline'})}</div>`:
      type==='audio'?`<div class="ed-player">${icon('music-2',44)}<audio controls preload="metadata" src="${src}"></audio>
        ${b('process','编辑音频','sliders-horizontal',{text:true,style:'ed-outline'})}</div>`:
      `<div class="ed-player"><video controls playsinline preload="metadata" src="${src}"></video></div>`;
    content.innerHTML=stage+metadata;
    const asset=content.querySelector('img,audio,video'),info=query('.ed-details');
    asset.onerror=()=>{info.textContent='无法预览这个文件，请下载后查看。';info.classList.add('ed-danger');};
    if(type==='image') {
      let scale;
      asset.onload=()=>{info.textContent='尺寸 '+asset.naturalWidth+' × '+asset.naturalHeight+' 像素';};
      const zoom=query('.ed-zoom');
      zoom.onclick=e=>{
        const key=e.target.closest('button')?.dataset.ed;
        if(!['fit','fit-width','original','in','out'].includes(key)||!asset.naturalWidth)return;
        const current=asset.getBoundingClientRect().width/asset.naturalWidth;
        scale=key==='fit'?null:key==='original'?1:key==='fit-width'?asset.parentElement.clientWidth/asset.naturalWidth:
          Math.min(20,Math.max(.05,current*(key==='in'?1.25:.8)));
        asset.style.maxWidth=scale?'none':'';asset.style.maxHeight=scale?'none':'';
        asset.style.width=scale?asset.naturalWidth*scale+'px':'';
        zoom.querySelector(':scope > span').textContent=scale?Math.round(scale*100)+'%':'适应';
      };
    } else asset.onloadedmetadata=()=>{
      info.textContent=(asset.videoWidth?'尺寸 '+asset.videoWidth+' × '+asset.videoHeight+'   ':'')+
        (Number.isFinite(asset.duration)?'时长 '+asset.duration.toFixed(2)+' 秒':'');
    };
  }
  function render(){
    clean();
    const path=s.path;
    if(!file){
      host.innerHTML=`<div class="ed-view-head ed-empty-head">${show}</div><div class="ed-hint">
        ${icon('file-code-2',24)}<strong>选择文件即可预览内容</strong><p>展开文件夹可同时浏览多个目录，或搜索整个项目。</p></div>`;
      return;
    }
    const type=kind(path);
    const textMode=file.content!==null && (forceText||editing||!['audio','image','video','model'].includes(type)||extension(path)==='json');
    host.innerHTML=toolbar(textMode)+'<div class="ed-content"></div>';
    const content=query('.ed-content');
    if(textMode) {
      editor=codeSurface(content,{path,content:s.draft?.content??file.content,readOnly:!editing,
        location,onChange:change,onSave:save,onAttach:attach,onSelection:range=>{
          const changed=!!selection!==!!range;
          selection=range;
          if(changed)sync();
        }});
    }else if(type==='model'){
      const request=ticket;
      content.classList.add('ed-model');
      content.innerHTML=ui.state('正在载入模型…','loading');
      ui.run(async()=>{
        try{
          const {mountModel}=await import('../params.js');
          if(request!==ticket || !content.isConnected)return;
          content.replaceChildren();
          model=mountModel(content,ui.ctx,{path,embedded:true});
        }catch(e){if(request===ticket)content.innerHTML=ui.state(e.message,'error','reload');}
      });
    }else if(['image','audio','video'].includes(type))media(content,type);
    else content.innerHTML=ui.state(file.tooLarge?'文件超过 2 MB，请下载后查看。':'暂不支持预览')+
      '<div class="ed-actions ed-center">'+b('download','下载当前文件','download',{text:true,style:'ed-outline'})+'</div>';
    sync();
  }
  async function load(path,opts={}) {
    const request=++ticket;
    location=opts;editing=false;forceText=!!opts.text;
    clean();file=null;
    if(!path){render();return;}
    host.innerHTML='<div class="ed-view-head">'+show+'</div>'+ui.state('正在读取…','loading');
    try{
      const latest=await ui.get('file',{path});
      if(ticket!==request)return;
      file=latest;
      if(s.draft?.path===path) {
        if(s.draft.content===file.content)forget();
        else {editing=true;file={...file,content:s.draft.base,etag:s.draft.etag};}
      }
      render();
      if(opts.edit && !editing && file.content!==null){editing=true;render();}
    }catch(e){
      if(ticket!==request||!ui.active())return;
      if(s.draft?.path===path){
        editing=true;file={path,etag:s.draft.etag,content:s.draft.base};
        render();ui.toast('原文件无法读取，已保留草稿。请复制编辑内容后另存。','error');
      }else host.innerHTML='<div class="ed-view-head">'+show+'</div>'+ui.state(e.message,'error','reload');
    }
  }
  ui.on(host,'keydown',e=>{
    if(editing && !e.isComposing && (e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
      e.preventDefault();e.stopPropagation();ui.run(save);
    }
  },{capture:true});
  ui.on(host,'click',e=>{
    const button=e.target.closest('button[data-ed]');
    if(!button||button.disabled)return;
    const action=button.dataset.ed;
    ui.run(async()=>{
      if(action==='edit'){editing=true;render();}
      else if(action==='save')await save();
      else if(action==='copy')await copyText(s.path,ui);
      else if(action==='add-context')attach();
      else if(action==='reload'){if(await canLeave())await load(s.path);}
      else if(['show-tree','locate','download','file-menu','process','inspect'].includes(action))await actions.dispatch(action,button,s.path);
    });
  });
  ui.signal.addEventListener('abort',()=>{ticket++;clean();},{once:true});
  return {load,canLeave,attach,save,goTo:(line,column)=>editor?.goTo(line,column),
    get file(){return file;},get saving(){return saving;},get editing(){return editing;}};
}
