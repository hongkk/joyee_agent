import {MAX_COUNT,MAX_TOTAL,MAX_UPLOAD,collectFiles,planImport,nameOf,size,join,validPath} from './rules.js';
import {readArchive} from './archive.js';

async function fromEntry(entry,prefix,out){
  if(out.length>=MAX_COUNT)throw Error('一次最多导入 '+MAX_COUNT+' 项。');
  const name=join(prefix,entry.name);
  if(entry.isDirectory){
    out.push({name,directory:true,group:true});
    const reader=entry.createReader();
    for(;;){
      const children=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
      if(!children.length)break;
      for(const child of children)await fromEntry(child,name,out);
    }
  }else if(entry.isFile){
    const blob=await new Promise((resolve,reject)=>entry.file(resolve,reject));
    out.push({name,blob,group:!!prefix});
  }
}

export async function droppedFiles(transfer) {
  const files=Array.from(transfer.files);
  const entries=Array.from(transfer.items||[]).filter(i=>i.kind==='file').map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
  if(!entries.some(entry=>entry.isDirectory))return collectFiles(files);
  const out=[];
  for(const entry of entries)await fromEntry(entry,'',out);
  return out;
}

function readBase64(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
}

export async function downloadGroup(ui,files,filename) {
  if(files.length>MAX_COUNT || files.reduce((n,f)=>n+f.size,0)>MAX_TOTAL)throw Error('当前选择超出浏览器打包上限，请使用「下载当前目录」。');
  const {zipSync}=await import('/vendor/fflate.js');
  const content=Object.create(null);
  for(const {path} of files) {
    ui.check();
    const res=await fetch(ui.url('raw',{path}),{signal:ui.signal});
    if(!res.ok)throw Error(path+' 读取失败，请刷新列表。');
    content[path]=new Uint8Array(await res.arrayBuffer());
  }
  ui.check();
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([zipSync(content,{level:0})],{type:'application/zip'}));
  a.download=filename+'.zip';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

export async function importFiles(ui,s,{dir='assets',mode='local',initial=[],refresh}) {
  const {button:b,esc}=ui;
  let items=initial,readTicket=0,done=[],plan=null,closed=false;
  const archive=mode==='archive';
  const batchId=crypto.randomUUID();
  const hint=({clipboard:'在此粘贴图片或文件。仅在主动粘贴或点击下方按钮时读取剪贴板。',
    archive:'在本地解压 ZIP 并预览内容，确认导入前不会上传文件。',cloud:'当前环境尚未配置可用云盘。可从已同步到本机的云盘目录选择文件。',
    link:'本机工作台未接入公网文件下载服务。请先下载到本机，再从这里选择。'})[mode]||'拖拽文件到此处，或选择文件、文件夹。上传文件夹会保留目录结构。';
  const title=({clipboard:'导入粘贴资产',archive:'导入压缩包资产',cloud:'从云盘导入',link:'导入链接资产',processed:'保存处理结果'})[mode]||'本地上传资产';
  const directories=s.files.filter(item=>item.type==='directory').map(f=>f.path);
  const listId='ed-import-'+crypto.randomUUID();
  const result=await ui.dialog({
    title,width:560,
    html:`<div class="ed-upload-settings">
        <div class="ed-upload-zone" tabindex="0" ${mode==='processed'?'hidden':''}>
          ${ui.icon(archive?'file-archive':'upload',24)}
          <p>${hint}</p>
          <div class="ed-actions ed-center">${b('browse',archive?'选择 ZIP 文件':'选择文件','file-plus',{text:true,style:'ed-outline'})}
            ${archive?'':b('folder','选择文件夹','folder',{text:true,style:'ed-outline'})}
            ${mode==='clipboard'?b('read','读取剪贴板图片','clipboard-paste',{text:true,style:'ed-outline'}):''}</div>
          <small>单文件 ${size(MAX_UPLOAD)}，合计 ${size(MAX_TOTAL)}，最多 ${MAX_COUNT} 项</small>
          <input type="file" hidden ${archive?'accept=".zip"':'multiple'}><input type="file" webkitdirectory multiple hidden>
        </div>
        ${archive?'<label class="ed-field">整包目录名<input class="ed-input" name="archive" maxlength="200" placeholder="同名目录"></label>':''}
        <label class="ed-field">目标目录<input list="${listId}" class="ed-input" name="dir" value="${esc(dir)}" placeholder="assets" autocomplete="off">
        <datalist id="${listId}">${directories.map(d=>'<option value="'+esc(d)+'"></option>').join('')}</datalist></label>
        <label class="ed-field">遇到同名文件时<select class="ed-input" name="mode">
          <option value="rename">保留两者（自动重命名）</option><option value="skip">跳过同名项</option><option value="replace">替换已有文件</option>
        </select></label>
      </div>
      <div class="ed-upload-status" role="status"></div><div class="ed-import-list"></div>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'})+b('submit','导入到项目','',{text:true,style:'ed-primary',disabled:!items.length}),
    mount(el,{submit,problem}){
      const find=selector=>el.querySelector(selector);
      const ok=find('[data-ed="submit"]'),zone=find('.ed-upload-zone'),list=find('.ed-import-list'),status=find('.ed-upload-status');
      const [file,folder]=el.querySelectorAll('[type="file"]');
      const input=find('[name="dir"]'),prefix=find('[name="archive"]'),collision=find('[name="mode"]');
      let reading=false;
      function draw(){
        ok.disabled=!items.length||reading;
        const files=items.filter(x=>!x.directory);
        status.textContent=items.length?files.length+' 个文件 · '+(items.length-files.length)+' 个目录 · '+size(files.reduce((n,x)=>n+x.blob.size,0)):'';
        list.innerHTML=items.map((item,i)=>`<div>
          ${ui.icon(item.directory?'folder':'file',14)}
          ${plan?'<span>'+esc(plan[i].path)+'</span>':'<input class="ed-input" data-i="'+i+'" aria-label="文件名 '+(i+1)+'" value="'+esc(item.name)+'">'}
          <small>${item.status||size(item.blob?.size)}</small>
          ${plan?'':b('remove','移除 '+item.name,'x',{path:String(i),size:14})}</div>`).join('');
      }
      async function receive(promise) {
        const ticket=++readTicket;
        problem();ok.disabled=true;reading=true;
        status.textContent=archive?'正在检查并解压…':'正在读取文件…';
        try {
          const batch=await promise;
          if(!batch.length)throw Error('未找到图片或文件。文本和链接不会作为文件导入。');
          if(archive){
            const source=batch[0].blob;
            const contents=await readArchive(source,(i,n)=>{if(!closed && ticket===readTicket)status.textContent='正在解压 '+i+'/'+n;});
            if(closed||ticket!==readTicket)return;
            prefix.value=nameOf(batch[0].name).replace(/\.zip$/i,'');
            // ZIP entries need not be ordered. Create parents before children
            // so a later explicit directory is not mistaken for a collision.
            items=contents.sort((a,b)=>Number(!!b.directory)-Number(!!a.directory)||a.name.split('/').length-b.name.split('/').length);
          }else if(!closed && ticket===readTicket){
            if(batch.length+items.length>MAX_COUNT)throw Error('一次最多选择 '+MAX_COUNT+' 项。');
            items=items.concat(batch);
          }
        }catch(e){if(!closed)problem(e.message);}
        finally{if(!closed&&ticket===readTicket){reading=false;draw();}}
      }
      for(const picker of [file,folder])picker.onchange=()=>{if(picker.files.length)receive(collectFiles(picker.files));picker.value='';};
      zone.ondragover=e=>{e.preventDefault();e.stopPropagation();};
      zone.ondrop=e=>{e.preventDefault();e.stopPropagation();receive(droppedFiles(e.dataTransfer));};
      el.onpaste=e=>{if(mode!=='processed'&&!plan&&e.clipboardData.files.length){e.preventDefault();receive(collectFiles(e.clipboardData.files));}};
      list.oninput=e=>{if(e.target.dataset.i!==undefined)items[Number(e.target.dataset.i)].name=e.target.value;};
      el.addEventListener('click',e=>{
        const el=e.target.closest('button');
        if(!el||plan)return;
        if(el.dataset.ed==='browse')file.click();
        if(el.dataset.ed==='folder')folder.click();
        if(el.dataset.ed==='remove'){items.splice(Number(el.dataset.path),1);draw();}
        if(el.dataset.ed==='read')receive((async()=>{
          let data;
          try {data=await navigator.clipboard.read();} catch {throw Error('剪贴板读取不可用，请点击粘贴区域，再按 Ctrl+V。');}
          const images=[];
          for(const item of data){
            const type=item.types.find(type=>type.startsWith('image/'));
            if(type)images.push({blob:await item.getType(type),name:'clipboard-'+(images.length+1)+'.'+type.split('/')[1]});
          }
          return images;
        })());
      });
      ok.onclick=()=>submit(async()=>{
        if(!plan){
          const base=input.value.trim();
          let batch=items;
          if(prefix){
            const bundle=prefix.value.trim();
            if(!validPath(bundle)||bundle.includes('/'))throw Error('请填写有效的整包目录名。');
            batch=items.map(item=>({...item,name:join(bundle,item.name),group:true}));
          }
          const next=planImport(batch,base,collision.value,s.files);
          if(next.some(item=>!item.skipped && item.path===s.draft?.path))throw Error('请先保存当前编辑器中的修改。');
          plan=next;
          find('.ed-upload-settings').inert=true;
          draw();
        }
        const errors=[];
        for(let i=0;i<plan.length;i++){
          ui.check();
          const entry=plan[i];
          if(items[i].status==='已保存')continue;
          if(entry.skipped){items[i].status='已跳过';continue;}
          status.textContent='正在导入 · 已保存 '+done.length+' / 已选 '+plan.length;
          try{
            if(entry.directory)await ui.post('mkdir',{path:entry.path});
            else {
              const saved=await ui.post('upload',{path:entry.path,base64:await readBase64(entry.blob),etag:entry.etag,
                source:items[i].source||items[i].name,tool:items[i].tool||(archive||mode==='clipboard'?mode:'upload'),batchId});
              if(saved.warning)ui.toast(saved.warning,'error');
            }
            items[i].status='已保存';done.push(entry.path);
          }catch(e){items[i].status='失败';errors.push(entry.path+' · '+e.message);}
          list.children[i].querySelector('small').textContent=items[i].status;
        }
        if(errors.length){
          draw();ok.textContent='重试未完成项';problem(errors.length+' 项导入失败。'+errors.slice(0,3).join('\n'));
          return false;
        }
        return true;
      });
      draw();
      if(mode==='clipboard')zone.focus();
      return ()=>{closed=true;readTicket++;};
    }
  });
  if(done.length && ui.active()){
    ui.notify(done[0]);await refresh();
  }
  if(result)ui.toast('已保存 '+done.length+' 项，跳过 '+(items.length-done.length)+' 项。');
  return done;
}
