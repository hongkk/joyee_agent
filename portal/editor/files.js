import {nameOf,dirname,inside,join,prettyTime,size,validPath,kind} from './rules.js';
import {copyText,splitter} from './ui.js';
import {fileTree} from './tree.js';
import {previewPanel} from './preview.js';
import {importFiles,droppedFiles,downloadGroup} from './imports.js';
import {assetHistory} from './asset-history.js';
import {inspectAsset,inspectionLabel} from './inspector.js';

const fileState=new Map();
const studioKinds=['image','audio','sprite','animation','video','model','tasks','process'];
const imports=['local','clipboard','archive','cloud','link'];

export function mountFiles(ui) {
  const {root,ctx,esc,icon,button:b}=ui;
  const key='pc.editor.v1.'+ui.id+'.'+(ctx.tabId||'main');
  const s={path:'',active:'',focused:'',query:'',filter:'all',sort:'name',descending:false,grid:false,multi:false,full:false,
    sensitive:false,expanded:new Set(),selection:new Set(),width:260,hidden:false,draft:null,...fileState.get(key),
    files:[],matches:[],loading:true,error:'',searching:false};
  if (!s.draft)try {
    const stored=JSON.parse(sessionStorage.getItem(key));
    if(stored && validPath(stored.path) && typeof stored.base==='string' && typeof stored.content==='string' && typeof stored.etag==='string'){
      s.path=stored.path;s.active=s.path;s.draft=stored;
    }
  }catch{}
  let tree,preview,latest=0,source=ctx.project.sourceHash,focusRequest=0,dragPath='',timer,draftTimer,warned=false;
  root.innerHTML=`<div class="ed-files"><aside aria-label="项目文件"></aside>
    <div class="ed-divider" role="separator" tabindex="0" aria-label="调整文件列表宽度" aria-orientation="vertical"></div>
    <section class="ed-preview" aria-label="文件预览"></section>
    <div class="ed-drop" hidden>${icon('upload',28)}<span>将文件或目录拖到这里</span></div></div>`;
  const frame=root.firstElementChild,sidebar=frame.querySelector('aside'),main=frame.querySelector('.ed-preview'),drop=frame.querySelector('.ed-drop');
  const entry=path=>s.files.find(f=>f.path===path);
  const dir=()=>tree.selectedParent()||'assets';
  function persistNow(){
    clearTimeout(draftTimer);
    try {
      if(s.draft)sessionStorage.setItem(key,JSON.stringify(s.draft));
      else sessionStorage.removeItem(key);
    }catch{
      if(!warned){warned=true;ui.toast('当前浏览器无法保存草稿，刷新前请先保存文件。','error');}
    }
  }
  function persist(){
    clearTimeout(draftTimer);
    if(s.draft)draftTimer=setTimeout(persistNow,360);else persistNow();
  }
  function layout() {
    frame.classList.toggle('ed-hidden',s.hidden);
    frame.classList.toggle('ed-picked',!!s.path);
    frame.classList.toggle('ed-mobile-list',!!s.mobileList);
  }
  function dirty(){
    tree?.highlight();
    frame.classList.toggle('ed-has-draft',!!s.draft);
  }
  function hide(value) {
    s.hidden=value;s.mobileList=!value;layout();
  }
  function locate(path) {hide(false);tree.reveal(path);}
  async function open(path,opts={}) {
    const current=++focusRequest;
    if(!path||!validPath(path))return;
    if(entry(path)?.type==='directory'){s.expanded.add(path);locate(path);return;}
    const same=path===s.path;
    if(!same && !(await preview.canLeave()))return;
    if(current!==focusRequest||!ui.active())return;
    s.path=s.focused=s.active=path;s.mobileList=false;
    if(opts.reveal)tree.reveal(path,false);else tree.highlight();
    layout();
    if(same&&preview.file&&!opts.text&&!opts.edit){if(opts.line)preview.goTo(opts.line,opts.column);return;}
    await preview.load(path,opts);
  }
  async function refresh() {
    const request=++latest;
    s.loading=true;s.error='';tree.render();
    try{
      const data=await ui.get('tree');
      if(request!==latest)return;
      s.files=data.files;
      for(const p of s.selection)if(!entry(p))s.selection.delete(p);
      for(const p of s.expanded)if(!entry(p))s.expanded.delete(p);
      if(!entry(s.active))s.active=s.path;
      if(s.path&&!s.draft&&!preview.saving&&preview.file){
        const next=entry(s.path);
        if(!next){s.path='';s.active='';s.mobileList=true;layout();await preview.load('');}
        else if(next.etag!==preview.file.etag)await preview.load(s.path);
      }
    }catch(e){if(request===latest)s.error=e.message;}
    finally{
      if(request===latest&&ui.active()){s.loading=false;tree.refreshSearch();}
    }
  }
  function changed() {
    clearTimeout(timer);timer=setTimeout(()=>ui.run(refresh),140);
  }
  async function mutate(path){
    ui.notify(path);
    await refresh();
  }
  function requireClean(path) {
    if(s.draft && (inside(s.draft.path,path)||s.draft.path===path+'.meta'))throw Error('请先保存当前编辑器中的修改。');
  }
  async function create(directory,parent){
    const head=(parent?parent+'/':'');
    const path=await ui.ask({
      title:directory?'新建文件夹':'新建文件',description:directory?'在当前项目创建目录，空目录也会随项目保存。':'输入工程内的相对路径，例如 assets/scripts/Level.ts。',
      label:directory?'文件夹名称':'文件路径',value:head,select:head.length,
      validate:p=>p!==head && validPath(p.trim()),confirm:directory?'创建文件夹':'创建文件',
      action:async path=>{
        await ui.post(directory?'mkdir':'write',directory?{path}:{path,content:'',etag:null});
        return path;
      }
    });
    if(!path)return;
    await mutate(path);
    if(directory){s.expanded.add(path);locate(path);}else await open(path,{reveal:true,edit:true});
  }
  async function rename(item,destination,move=false) {
    if(!item)throw Error('请刷新文件列表。');
    const {path,etag,type}=item;
    requireClean(path);
    const isDir=type==='directory';
    const title=move?'移动到':isDir?'重命名目录':'重命名文件';
    const initial=destination||path;
    const to=await ui.ask({
      title,label:'项目相对路径',description:isDir?'更名后请检查工程中使用原路径的引用。':path,
      value:initial,select:destination?'all':initial.lastIndexOf('/')+1,
      validate:value=>value.trim()!==path&&validPath(value.trim()),confirm:move?'移动':'重命名',
      action:async to=>{await ui.post('move',{path,to,etag});return to;}
    });
    if(!to)return;
    const moved=inside(s.path,path)||s.path===path+'.meta'?to+s.path.slice(path.length):null;
    await mutate(to);
    if(moved)await open(moved,{reveal:true});else locate(to);
  }
  async function remove(item) {
    if(!item)throw Error('请刷新文件列表。');
    const {type,path,etag}=item,isDir=type==='directory',name=nameOf(path);
    requireClean(path);
    const ok=await ui.ask({
      title:isDir?'删除目录':'删除文件',description:'将 '+path+(isDir?' 及其全部内容':'')+' 移入回收站。关联的 Cocos .meta 文件会一并移动。',
      label:isDir?'输入“'+name+'”确认删除':'',validate:value=>value===name,danger:true,confirm:'移入回收站',
      action:()=>ui.post('delete',{path,etag})
    });
    if(ok){await mutate(path);ui.toast('已移入回收站，可从「更多操作」恢复。');}
  }
  async function trash() {
    const {items}=await ui.get('trash');
    const recovered=await ui.dialog({title:'回收站',width:520,html:items.length?items.map(item=>
      `<div class="ed-trash-row">${icon(item.type==='directory'?'folder':'file',16)}
      <div><strong>${esc(item.path)}</strong><small>${prettyTime(item.created)} · ${size(item.size)}</small></div>
      ${b('recover','恢复','undo-2',{text:true,style:'ed-outline',path:item.id})}</div>`).join(''):ui.state('回收站为空'),
      mount(el,{submit}){el.addEventListener('click',e=>{
        const btn=e.target.closest('[data-ed="recover"]');
        if(btn)submit(()=>ui.post('recover',{id:btn.dataset.path}));
      });}
    });
    if(recovered){await mutate(recovered.path);locate(recovered.path);ui.toast('已恢复到原位置。');}
  }
  function download(path) {
    const anchor=document.createElement('a');
    anchor.href=path?ui.url('download',{path}):ctx.api('source.zip');
    anchor.download=path?nameOf(path):ctx.project.name+'.zip';anchor.click();
  }
  async function downloadAll(){
    if(s.draft)throw Error('请先保存当前编辑器中的修改，下载时才能包含这些内容。');
    if(await ui.ask({title:'下载当前目录',description:'将当前工程的文件（含尚未提交的修改）打包为 ZIP 下载。不包含依赖、Git 元数据和凭证文件。',confirm:'下载 ZIP'}))download();
  }
  function pop(el,items,path,point){ui.popup(el,items,key=>dispatch(key,el,path),point);}
  function menu(el,path,point){
    const item=entry(path),folder=item?.type==='directory',asset=kind(path);
    const list=[
      ...folder?[['subdir','新增子目录','folder-plus'],['new-file','新建文件','file-plus'],['local','本地上传','upload']]:
        [['open','打开','file'],['add-file','添加文件到聊天','message-square-plus'],
         ...(['image','audio','video','model'].includes(asset)?[['process','处理素材','sliders-horizontal']]:[]),
         ...(inspectionLabel(path)?[['inspect',inspectionLabel(path),asset==='model'?'box':'link-2']]:[]),
         ...(item&&!item.binary&&asset!=='code'?[['as-text','以文本方式查看','file-code']]:[]),
         ['contribute','保存到素材库','library']],
      ['copy','复制路径','copy'],['download',folder?'下载文件夹':'下载当前文件','download'],
      null,['rename',folder?'重命名目录':'重命名文件','pencil'],['move','移动到','folder-input'],
      ['delete',folder?'删除目录':'删除文件','trash-2',{style:'ed-danger'}]
    ];
    pop(el,list,path,point);
  }
  function importMenu(el,path){
    pop(el,[['local','本地上传','upload'],['clipboard','剪贴板粘贴','clipboard-paste'],['archive','压缩包导入','file-archive'],
      ['link','链接导入','link-2'],['cloud','从云盘导入','cloud'],['library','素材库导入','library'],null,
      'AIGC 生成',['image','生成图片','image'],['audio','生成音频','music-2'],['model','生成三维模型','box'],
      ['sprite','生成精灵图','grid-2x2'],['animation','生成帧动画','film'],['video','生成视频','video']],path);
  }
  async function studio(key,path,base) {
    const {pickAssets,openStudio,contributeAssets}=await import('../media.js');
    ui.check();
    if(key==='library'){
      const copied=await pickAssets(ctx,{mode:'import',dir:base,multiple:true});
      if(copied?.length){await refresh();locate(copied[0].path);}
    }else if(key==='contribute')await contributeAssets(ctx,{paths:path?[path]:[...s.selection]});
    else {
      const paths=key==='process'?[path]:[];
      const type=paths.length?kind(paths[0]):key;
      if(!['image','audio','sprite','animation','video','model','tasks'].includes(type)){
        throw Error('请选择图片、音频、视频或三维模型进行处理。');
      }
      if(paths.length)for(const p of paths)requireClean(p);
      await openStudio(ctx,{kind:type,paths,dir:base});
      if(ui.active())await refresh();
    }
  }
  async function dispatch(key,el,path,opts={}) {
    const item=path?entry(path):null;
    const base=item?(item.type==='directory'?path:dirname(path)||'assets'):dir();
    if(studioKinds.includes(key)||key==='library'||key==='contribute')return studio(key,path,base);
    if(imports.includes(key))return importFiles(ui,s,{dir:base,mode:key,refresh});
    switch(key){
      case 'refresh':return refresh();
      case 'history':{
        const chosen=await assetHistory(ui,s.path);
        if(chosen && ui.active()){await refresh();await open(chosen,{reveal:true});}
        return;
      }
      case 'inspect':{
        if(!item)throw Error('请先刷新文件列表。');
        const chosen=await inspectAsset(ui,item,s.files);
        if(chosen && ui.active())await open(chosen,{reveal:true});
        return;
      }
      case 'open':return open(path,opts);
      case 'as-text':return open(path,{text:true});
      case 'hide-tree':return hide(true);
      case 'show-tree':return hide(false);
      case 'locate':return locate(path);
      case 'more':return pop(el,[
        ['new-file','新建文件','file-plus'],['trash','回收站','trash-2'],['checkpoints','检查点','history'],
        ...(s.selection.size?[null,['download-selection','下载所选文件','download'],['contribute','保存到素材库','library']]:[])
      ]);
      case 'checkpoints':return ctx.open('git',{checkpoints:true});
      case 'file-menu':return menu(el,path,opts.x===undefined?null:opts);
      case 'mkdir':return create(true,'assets');
      case 'subdir':return create(true,path);
      case 'new-file':return create(false,base);
      case 'rename':case 'move':return rename(item,null,key==='move');
      case 'delete':return remove(item);
      case 'trash':return trash();
      case 'copy':return copyText(path,ui);
      case 'download-all':return downloadAll();
      case 'download-selection':return downloadGroup(ui,s.files.filter(f=>s.selection.has(f.path)),ctx.project.name);
      case 'download':return item?.type==='directory'?downloadGroup(ui,s.files.filter(f=>f.type==='file'&&inside(f.path,path)),nameOf(path)):download(path);
      case 'import':return importMenu(el,path);
      case 'add-context':return preview.attach();
      case 'add-file':if(s.path===path&&s.draft)throw Error('请先保存编辑。');
        return ctx.emit('compose',item?.binary?{text:'请查看工程素材 '+path+'，'}:{text:'',files:[{path}]});
      case 'batch':case 'agent-task':{
        const files=[...s.selection].map(path=>{requireClean(path);return entry(path);});
        if(!files.length || files.some(f=>!f||f.type!=='file'))throw Error('请刷新资产列表后重新选择。');
        const {batchDialog,prepareTask}=await import('./batch.js');
        ui.check();
        if(key==='agent-task')return prepareTask(ui,files);
        const saved=await batchDialog(ui,s,files,refresh);
        if(saved?.length && ui.active())await open(saved[0],{reveal:true});
        return;
      }
    }
  }
  tree=fileTree(ui,sidebar,s,dispatch);
  preview=previewPanel(ui,main,s,{dispatch,persist,refresh,dirty});
  splitter(ui,frame,frame.querySelector('.ed-divider'),s.width,w=>{s.width=w;});
  function clearDrop(){
    drop.hidden=true;
    frame.querySelector('.ed-target')?.classList.remove('ed-target');
  }
  ui.on(frame,'dragstart',e=>{
    const el=e.target.closest('[data-file-row]');
    if(el){dragPath=el.dataset.fileRow;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragPath);}
  });
  ui.on(frame,'dragover',e=>{
    if(!dragPath&&!e.dataTransfer.types.includes('Files'))return;
    e.preventDefault();e.stopPropagation();
    e.dataTransfer.dropEffect=dragPath?'move':'copy';
    clearDrop();
    const target=e.target.closest('[data-file-row]');
    if(entry(target?.dataset.fileRow)?.type==='directory')target.classList.add('ed-target');
    else if(!dragPath)drop.hidden=false;
  });
  ui.on(frame,'dragleave',e=>{if(!frame.contains(e.relatedTarget))clearDrop();});
  ui.on(frame,'dragend',()=>{clearDrop();dragPath='';});
  ui.on(frame,'drop',e=>{
    if(!dragPath&&!e.dataTransfer.types.includes('Files'))return;
    e.preventDefault();e.stopPropagation();clearDrop();
    const target=entry(e.target.closest('[data-file-row]')?.dataset.fileRow);
    const dest=target?.type==='directory'?target.path:dir();
    if(dragPath){
      const source=dragPath;dragPath='';
      if(dest!==dirname(source)&&!inside(dest,source))ui.run(()=>rename(entry(source),join(dest,nameOf(source)),true));
    }else{
      const files=droppedFiles(e.dataTransfer);
      ui.run(async()=>importFiles(ui,s,{dir:dest,initial:await files,refresh}));
    }
  });
  ui.on(window,'pagehide',persistNow);
  ui.on(window,'beforeunload',e=>{if(s.draft){persistNow();e.preventDefault();e.returnValue='';}});
  const off=ctx.on('fileChanged',ev=>{if(ev?.origin!==root && (!ev?.projectId||ev.projectId===ui.id))changed();});
  const stateOff=ctx.on('state',()=>{
    if(source!==ctx.project?.sourceHash){source=ctx.project?.sourceHash;changed();}
  });
  layout();
  preview.load('');
  const detail=ctx.detail||{};
  ui.run(async()=>{
    const mark=focusRequest;
    await refresh();
    if(!ui.active()||mark!==focusRequest)return;
    // Resolve a direct target first. Loading the prior preview as well changes
    // the tree's scroll position while the user is starting a drag.
    if(detail.path && !s.draft)await open(detail.path,{...detail,reveal:true});
    else {
      if(s.path)await open(s.path,{reveal:!s.query && !s.grid});
      else await preview.load('');
      if(detail.path)await open(detail.path,{...detail,reveal:true});
    }
  });
  return {
    update(event){if(event?.type==='openFile'&&event.path)ui.run(()=>open(event.path,{...event,reveal:true}));},
    destroy(){
      off?.();stateOff?.();
      clearTimeout(timer);persistNow();latest++;focusRequest++;
      const {files,matches,error,loading,searching,...saved}=s;
      fileState.set(key,saved);
    }
  };
}
