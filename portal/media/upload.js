import {ask,b64,baseName,button,categories,dialog,E,ext,folderOptions,formatSize,join,options,preview,request,scope,stem,subOptions,tags,thumbnail,url} from './ui.js'

const CHUNK=2*1024*1024
const reserved=name=>name.startsWith('.')||/^(?:node_modules|id_(?:rsa|dsa|ecdsa|ed25519)|(?:auth|credentials?|secrets?|(?:access|auth|refresh)[_-]?tokens?)\.(?:json5?|env|ya?ml|toml))$/i.test(name)
const validFolder=s=>s&&s.length<=768&&s.split('/').length<=25&&s.split('/').every(x=>x&&[...x].length<=30&&x.trim()===x&&!x.startsWith('.')&&!x.endsWith('.')&&!x.includes('..')&&!/[\\:*?"<>|]/.test(x))
async function readEntry(entry,result,prefix=''){
  if(reserved(entry.name)){result.skipped.push(entry.name);return}
  const rel=join(prefix,entry.name)
  if(entry.isFile){
    const file=await new Promise((resolve,reject)=>entry.file(resolve,reject))
    result.files.push({file,folder:prefix})
  }else if(entry.isDirectory){
    if(!validFolder(rel))throw new Error('无法完整读取文件夹，请确认目录名不超过 30 个字符且不含连续句点或首尾空格')
    result.folders.add(rel)
    const reader=entry.createReader()
    while(true){
      const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject))
      if(!batch.length)break
      for(const child of batch)await readEntry(child,result,rel)
    }
  }
}
export function readFiles(files){
  const result={files:[],folders:new Set(),skipped:[]}
  for(const file of files){
    const parts=(file.webkitRelativePath||'').split('/').slice(0,-1)
    if(parts.some(reserved)){result.skipped.push(file.name);continue}
    const folder=parts.join('/')
    if(folder&&!validFolder(folder))throw new Error('目录路径无效，请检查文件夹名')
    for(let n=1;n<=parts.length;n++)result.folders.add(parts.slice(0,n).join('/'))
    result.files.push({file,folder})
  }
  return result
}
export async function readDrop(transfer){
  // Capture all entries during drop, before the browser clears DataTransfer.
  const items=Array.from(transfer.items||[]).filter(x=>x.kind==='file')
  const entries=items.map(x=>x.webkitGetAsEntry?.())
  if(!entries.length||entries.some(x=>!x))return readFiles(transfer.files)
  const result={files:[],folders:new Set(),skipped:[]}
  for(const entry of entries)await readEntry(entry,result)
  return result
}
async function uploadFile(ctx,row,payload,progress){
  const {file}=row
  if(file.size<=CHUNK)return request(ctx,'upload',{...payload,data:await b64(file)})
  let position={offset:0}
  while(position.offset<file.size){
    const chunk=file.slice(position.offset,position.offset+CHUNK)
    position=await request(ctx,'chunk',{...position,data:await b64(chunk)})
    progress(Math.floor(100*position.offset/file.size))
  }
  return request(ctx,'upload',{...payload,uploadId:position.id})
}
function infer(name){
  const extension=ext(name)
  if(/^(png|jpe?g|bmp|webp|avif|svg|ico)$/.test(extension))return {category:'image',subcategory:/icon|图标/i.test(name)?'icon':/背景|bg\b|background/i.test(name)?'background':''}
  if(/^(mp3|wav|flac|m4a|ogg|aac|opus|mid|midi)$/.test(extension))return {category:'audio',subcategory:/bgm|音乐|loop/i.test(name)?'bgm':/sfx|音效/i.test(name)?'sfx':''}
  if(/^(glb|obj|gltf|fbx|stl|dae)$/.test(extension))return {category:'model3d',subcategory:'static'}
  if(/^(mp4|webm|mov|m4v|gif)$/.test(extension))return {category:'animation',subcategory:extension==='gif'?'gif':'video'}
  return {category:'',subcategory:''}
}
export function uploadDialog(ctx,db,{path='',initial}={}){
  const rows=[],folders=new Set(),saved=[]
  let base=path,locked=false,mapping=null,reading=false
  const btn=(...a)=>button(ctx,...a)
  const d=dialog(ctx,{title:'上传素材',subtitle:'支持拖入文件和文件夹，保留文件夹内的目录结构。逐行编辑后统一上传，点击缩略图可放大预览。',width:1150,className:'pm-upload',
    body:`<div class="pm-drop" tabindex="0" role="button">${ctx.icon('cloud-upload',26)}<span>拖拽文件或文件夹到此处，或点击选择多个文件</span><small>单个素材不超过 200 MB</small></div>
      <input type="file" multiple hidden data-files accept="${db.extensions.map(x=>'.'+x).join(',')}"><input type="file" multiple webkitdirectory hidden data-directory>
      <div class="pm-row">${btn('select-files','file-plus','选择文件')}${btn('select-dir','folder-up','上传目录')}${btn('recommend','tags','本机推荐标签','','结合文件名、图片配色、尺寸和时长生成标签，可手动修改')}<span class="pm-spacer"></span>
        <label>统一目录 <select data-folder>${folderOptions(db,path)}</select></label>${btn('apply-folder','','应用到待上传项')}</div>
      <p class="pm-note pm-folder-note" hidden>文件夹默认放在根目录，同名目录整体编号另存。保留原文件名、相对引用和空目录，重复文件保留副本。</p>
      <div class="pm-queue"></div>`,
    footer:`<span class="pm-summary" role="status"></span>${btn('close','','取消')}${btn('upload','upload','上传 0 个素材','pm-primary')}`,
    beforeClose:()=>!locked&&!reading,destroy:()=>{for(const row of rows)URL.revokeObjectURL(row.url)}})
  const el=d.el,q=s=>el.querySelector(s),table=q('.pm-queue')
  const status=row=>row.done?(row.reused?'已使用已有素材':'已完成'):row.error||row.progress||(
    row.checking?'检测中':row.deferred?'上传时查重':row.duplicate?'已存在相同素材':'待上传')
  function summary(){
    const pending=rows.filter(x=>!x.done).length,failed=rows.filter(x=>x.error).length
    q('.pm-summary').textContent=reading?'正在读取文件夹，请稍候…':`共 ${rows.length} 个文件${folders.size?' · '+folders.size+' 个目录':''}${saved.length?' · 成功 '+saved.length+' 个':''}${failed?' · 失败 '+failed+' 个':''}`
    const upload=q('[data-act=upload]')
    upload.disabled=locked||reading||rows.some(r=>r.checking)||!pending&&(!folders.size||!!mapping)
    upload.innerHTML=ctx.icon('upload',15)+(locked?'上传中':pending?(failed?'重试 '+pending+' 个素材':'上传 '+pending+' 个素材'):'上传目录')
    q('.pm-folder-note').hidden=!folders.size
  }
  function render(){
    table.innerHTML=rows.length?`<table><thead><tr><th>预览</th><th>名称 / 标签</th><th>目录</th><th>大类 / 子类</th><th>状态 / 查重</th><th>操作</th></tr></thead><tbody>${rows.map((r,i)=>`<tr data-index="${i}">
      <td><button type="button" data-act="zoom" class="pm-thumb" title="放大预览 ${E(r.name)}">${thumbnail(ctx,r)}</button></td>
      <td><div class="pm-name-input"><input aria-label="素材名称" data-field="stem" value="${E(r.stem)}" maxlength="160" ${r.folder?'readonly':''}><span>.${E(ext(r.name))}</span></div><input aria-label="标签" data-field="tags" value="${E(r.tags)}" placeholder="标签（逗号分隔）"></td>
      <td>${r.folder?`<span class="pm-path">${E(mapping?.[r.folder]||join(base,r.folder))}</span>`:`<select data-field="path" aria-label="目录">${folderOptions(db,r.path)}</select>`}<small>${formatSize(r.size)}</small></td>
      <td><select data-field="category" aria-label="大类">${options({'':'不设置大类',...categories},r.category)}</select><select data-field="subcategory" aria-label="子类">${subOptions(db,r.category,r.subcategory)}</select></td>
      <td><span class="pm-status ${r.done?'pm-success':r.error?'pm-failure':''}">${E(status(r))}</span>${r.duplicate&&!r.folder&&!r.done?`<select data-field="action" aria-label="重复素材处理方式">${options({reuse:'使用已有的（推荐）',copy:'仍要保存为副本'},r.action)}</select>`:''}</td>
      <td>${r.done?ctx.icon('check',16):btn('remove','x','','pm-quiet','从列表移除 '+r.name)}</td></tr>`).join('')}</tbody></table>`:'<p>尚未添加文件，可继续选择或拖拽多个文件</p>'
    for(const tr of table.querySelectorAll('tr[data-index]')){
      if(locked||rows[tr.dataset.index].done)tr.querySelectorAll('input,select,button:not([data-act=zoom])').forEach(x=>{x.disabled=true})
    }
    q('[data-folder]').disabled=locked||!!mapping
    q('[data-act=recommend]').disabled=locked||reading||!rows.some(r=>!r.done)
    q('[data-act=apply-folder]').disabled=locked||!!mapping
    summary()
  }
  async function add(promise){
    if(locked||reading)return
    reading=true;summary();d.error('')
    try{
      const incoming=await promise
      if(mapping&&incoming.folders.size)throw new Error('请结束本次上传后再添加新目录')
      if(rows.length+incoming.files.length>1500||incoming.folders.size>5000)throw new Error('每批最多 1500 个文件、5000 个目录')
      if(!folders.size&&incoming.folders.size){base='';q('[data-folder]').value=''}
      incoming.folders.forEach(x=>folders.add(x))
      const skipped=[...(incoming.skipped||[])],fresh=[]
      for(const {file,folder} of incoming.files){
        if(reserved(file.name)||!file.size||file.size>db.maxSize||!db.extensions.includes(ext(file.name))||
          (ext(file.name)==='meta'&&(!folder||file.size>CHUNK))){skipped.push(file.name);continue}
        if(folder&&rows.some(r=>r.folder===folder&&r.name.toLowerCase()===file.name.toLowerCase())){skipped.push(file.name);continue}
        const row={file,folder,name:file.name,stem:stem(file.name),size:file.size,mime:file.type,
          url:URL.createObjectURL(file),tags:'',path:base,checking:true,action:'reuse',...infer(file.name)}
        rows.push(row);fresh.push(row)
      }
      render()
      if(skipped.length)d.error('已跳过 '+skipped.length+' 个不支持、保留、为空、超限或路径重复的文件。Cocos 元数据请随目录上传。'+skipped.slice(0,3).join('、'))
      for(const row of fresh){
        try{
          if(row.size<=32*1024*1024&&crypto.subtle){
            const hash=await crypto.subtle.digest('SHA-256',await row.file.arrayBuffer())
            row.hash=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
            const same=r=>r!==row&&r.hash===row.hash&&ext(r.name)===ext(row.name)
            row.duplicate=db.items.some(same)||rows.some(same)
          }else row.deferred=row.duplicate=true
        }catch{row.deferred=row.duplicate=true}
        row.checking=false
      }
    }catch(e){d.error(e)}
    finally{reading=false;render()}
  }
  async function suggest(){
    if(locked||reading)return
    locked=true;render()
    try{
      const {recommend}=await import('./inspect.js')
      const pending=rows.filter(row=>!row.done)
      for(let i=0;i<pending.length&&el.isConnected;i++){
        q('.pm-summary').textContent='本机分析标签 '+(i+1)+' / '+pending.length
        pending[i].tags=await recommend(pending[i])
      }
    }catch(err){d.error(err)}
    finally{locked=false;if(el.isConnected)render()}
  }
  async function perform(){
    if(locked||reading||rows.some(x=>x.checking))return
    locked=true;render();d.error('')
    try{
      if(folders.size&&!mapping)mapping=(await request(ctx,'folders',{base,paths:[...folders],numbered:true})).mapping
      for(const row of rows){
        if(!el.isConnected)return
        if(row.done)continue
        row.error=''
        const elem=table.querySelector(`tr[data-index="${rows.indexOf(row)}"] .pm-status`)
        const progress=n=>{row.progress='上传中 '+n+'%';elem.textContent=row.progress}
        progress(0)
        try{
          const result=await uploadFile(ctx,row,{name:row.folder?row.name:row.stem+'.'+ext(row.name),path:row.folder?mapping[row.folder]:row.path,
            tags:tags(row.tags),category:row.category,subcategory:row.subcategory,hash:row.hash,size:row.size,
            duplicate:row.folder?'copy':row.action,preserveName:!!row.folder},progress)
          row.done=true;row.reused=result.reused;saved.push(result.item)
        }catch(e){row.error=e.message}
        elem.textContent=status(row);summary()
      }
      if(rows.every(x=>x.done)){
        ctx.toast(saved.length?'已完成 '+saved.length+' 个素材':'已保存 '+folders.size+' 个目录','success')
        d.close(saved,true)
      }else d.error('部分素材上传失败，已保留成功项。请检查后重试失败项。')
    }catch(e){d.error(e)}
    finally{locked=false;if(el.isConnected)render()}
  }
  const drop=q('.pm-drop')
  drop.onclick=()=>{if(!locked&&!reading)q('[data-files]').click()}
  drop.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();drop.click()}}
  for(const input of el.querySelectorAll('input[type=file]'))input.onchange=()=>{add(Promise.resolve().then(()=>readFiles(input.files)).finally(()=>{input.value=''}))}
  el.ondragover=e=>{e.preventDefault();drop.classList.add('pm-over')}
  el.ondragleave=e=>{if(!el.contains(e.relatedTarget))drop.classList.remove('pm-over')}
  el.ondrop=e=>{e.preventDefault();drop.classList.remove('pm-over');if(!locked&&!reading)add(readDrop(e.dataTransfer))}
  table.oninput=e=>{
    const key=e.target.dataset.field
    if(!key)return
    const tr=e.target.closest('tr'),row=rows[tr.dataset.index]
    row[key]=e.target.value
    if(key==='category'){
      row.subcategory=''
      tr.querySelector('[data-field=subcategory]').innerHTML=subOptions(db,row.category,'')
    }
  }
  el.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act
    if(locked||reading||!action)return
    const index=Number(e.target.closest('tr')?.dataset.index)
    if(action==='remove'){URL.revokeObjectURL(rows[index].url);rows.splice(index,1);render()}
    if(action==='zoom')preview(ctx,rows[index])
    if(action==='select-files')q('[data-files]').click()
    if(action==='select-dir')q('[data-directory]').click()
    if(action==='recommend')suggest()
    if(action==='apply-folder'){
      base=q('[data-folder]').value
      for(const r of rows)if(!r.done&&!r.folder)r.path=base
      render()
    }
    if(action==='upload')perform()
  }
  render();if(initial)add(initial)
  return d.result
}

export async function contributeAssets(ctx,{paths=[],path=''}={}){
  ctx=scope(ctx)
  const db=await request(ctx,'list')
  const files=paths.length?paths.map(p=>({path:p,name:baseName(p)})):(await request(ctx,'project-list')).files
  if(!files.length){ctx.toast('当前工程中没有可贡献的素材','info');return []}
  const result=await ask(ctx,{title:'保存到团队素材库',subtitle:'素材只保存在本机，可供本工作台的其他工程使用。',width:650,
    body:`<label>贡献的素材</label><input data-search type="search" placeholder="搜索工程文件…"><div class="pm-checklist">${files.map((f,n)=>`<label><input type="checkbox" name="files" value="${n}" ${paths.length?'checked':''}><span>${E(f.path)}</span>${f.size?`<small>${formatSize(f.size)}</small>`:''}</label>`).join('')}</div>
      <label>目标目录<select name="path">${folderOptions(db,path)}</select></label><label>标签（可选）<input name="tags" placeholder="逗号分隔"></label>
      <label>发现重复素材时<select name="duplicate">${options({reuse:'使用已有的（推荐）',copy:'仍要保存为副本'})}</select></label>`,
    init:form=>{
      form.querySelector('[data-search]').oninput=e=>{for(const l of form.querySelectorAll('.pm-checklist label'))l.hidden=!l.textContent.toLowerCase().includes(e.target.value.toLowerCase())}
    },confirm:'保存到团队库',submit:async(data,form)=>{
      const chosen=new FormData(form).getAll('files').map(i=>files[i].path)
      if(!chosen.length)throw new Error('请至少选择一个工程文件')
      return (await request(ctx,'contribute',{paths:chosen,path:data.path,tags:tags(data.tags),duplicate:data.duplicate})).results.map(x=>x.item)
    }})
  if(result?.length)ctx.toast('成功贡献 '+result.length+' 个素材','success')
  return result||[]
}
