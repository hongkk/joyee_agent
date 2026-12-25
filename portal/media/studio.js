import {ask,b64,baseName,button,compose,dialog,E,fetchBlob,importToProject,mediaKind,modes,preview,request,stem,symbols,tags} from './ui.js'
import {controls,header,ratios,titles} from './controls.js'
import {loadImage,canvas} from './art.js'
import {viewer} from './viewer.js'
import {mountTasks} from './tasks.js'

const numeric=new Set(['bits','rate','rotate'])
function referenceColor(image){
  const tiny=canvas(32,32),g=tiny.getContext('2d')
  g.drawImage(image,0,0,32,32)
  const pixels=g.getImageData(0,0,32,32).data
  let best=-1,rgb=[95,108,243]
  for(let i=0;i<pixels.length;i+=4){
    const c=[pixels[i],pixels[i+1],pixels[i+2]],v=Math.max(...c)-Math.min(...c)
    if(v>best&&pixels[i+3]>120){rgb=c;best=v}
  }
  return '#'+rgb.map(x=>x.toString(16).padStart(2,'0')).join('')
}
function uniqueName(db,path,stem){
  let name=stem,n=2
  const used=new Set(db.items.filter(x=>x.path===path).map(x=>x.name.replace(/\.[^.]+$/,'').toLowerCase()))
  while(used.has(name.toLowerCase()))name=stem+' ('+(n++)+')'
  return name
}
function sourceKind(kind,state){
  if(kind==='audio')return 'audio'
  if(kind==='video'&&state.videoAction==='extract')return 'video'
  return 'image'
}
function taskDialog(ctx){
  let view
  const d=dialog(ctx,{title:'生成任务列表',width:1120,body:'<div class="pm-task-dialog"></div>',destroy:()=>view?.destroy()})
  view=mountTasks(d.el.querySelector('.pm-task-dialog'),ctx,{all:true})
  return d.result
}
async function downloadPack(result){
  const {zipSync}=await import('/vendor/fflate.js')
  const entries=Object.create(null)
  let size=0
  for(const file of result.files){
    size+=file.blob.size
    if(size>128*1048576)throw new Error('批量下载最多 128 MB，请逐个保存')
    entries[file.name]=new Uint8Array(await file.blob.arrayBuffer())
  }
  const blob=new Blob([zipSync(entries,{level:0})],{type:'application/zip'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob);a.download=result.name+(result.kind==='sprite'?'.aiimage.zip':'.zip')
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
export async function studio(ctx,detail={}){
  if(detail.kind==='tasks')return taskDialog(ctx)
  const projectId=ctx.project.id
  let kind=titles[detail.kind]?detail.kind:'image'
  let db=await request(ctx,'list'),sources=detail.items?[...detail.items]:[]
  if(detail.paths?.length){
    const files=await Promise.all(detail.paths.map(path=>request(ctx,'project-file?info&path='+encodeURIComponent(path))))
    sources.push(...files)
  }
  if(ctx.project.id!==projectId||detail.signal?.aborted)return
  const btn=(...args)=>button(ctx,...args)
  let state={path:detail.path||'',...detail.settings},prompt=detail.prompt||'',bgm='',processing=sources.length>0&&['audio','image'].includes(kind)
  if(kind==='video'&&mediaKind(sources[0]||{})==='video')state.videoAction='extract'
  if(kind==='audio'&&state.preset==='music'){bgm=prompt;prompt='';delete state.preset}
  if(sources.length)state.name=stem(sources[0].name)+'-处理'
  let job,view,result,finish,destroyed=false,busy=false,external=false,returnValue
  const tempUrls=new Set(),owner=detail.host
  const root=document.createElement('div');root.className='pm-studio'
  const q=s=>root.querySelector(s)
  function guard(){
    if(destroyed||ctx.project?.id!==projectId||!root.isConnected)throw new Error('当前工程已切换，请重新打开工作室')
  }
  function cleanup(){
    if(destroyed)return
    destroyed=true;job?.abort();view?.destroy()
    detail.signal?.removeEventListener('abort',finish)
    for(const u of tempUrls)URL.revokeObjectURL(u)
    if(owner)owner.querySelectorAll(':scope > [inert]').forEach(x=>x.inert=false)
    root.remove()
  }
  const done=new Promise(resolve=>{
    if(owner){
      for(const child of owner.children)child.inert=true
      owner.append(root)
      finish=()=>{cleanup();resolve(returnValue)}
    }else{
      const d=dialog(ctx,{title:titles[kind],width:1390,body:'',className:'pm-studio-dialog',beforeClose:()=>!busy,destroy:cleanup})
      d.el.querySelector('.pm-dialog-body').append(root)
      finish=()=>d.close(undefined,true)
      d.result.then(()=>resolve(returnValue))
    }
  })
  detail.signal?.addEventListener('abort',finish,{once:true})
  const local=(blob,name)=>{
    const url=URL.createObjectURL(blob);tempUrls.add(url)
    return {blob,url,mime:blob.type,name,size:blob.size}
  }
  function error(err){
    if(destroyed)return
    const text=err?.message||String(err||'')
    const box=q('.pm-studio-error')
    if(box){box.textContent=text;box.hidden=!text}
  }
  function clear(){
    view?.destroy();view=null;result=null
  }
  function empty(){
    return `<div class="pm-studio-empty">
      ${kind==='audio'?'<strong>生成结果</strong>':''}
      <div><i>${ctx.icon(symbols[kind]||'image',30)}</i>
      <p>${kind==='audio'?'还没有生成结果，在左侧填写描述后点击生成':processing?'选择素材并调整参数，点击处理查看结果':kind==='sprite'?'选择图集或生成新图片后，在这里查看检测框和切片。':'还没有生成结果，在左侧填写提示词后点击生成'}</p></div></div>`
  }
  function render(){
    clear()
    root.dataset.kind=kind
    root.innerHTML=header(ctx,kind)+`<div class="pm-studio-main"><form class="pm-studio-controls pm-form" autocomplete="off"></form>
      <div class="pm-studio-output">${empty()}</div></div>
      <div class="pm-studio-busy" role="status" hidden><span></span>${btn('stop','square','停止')}</div>
      <div class="pm-studio-error" role="alert" hidden></div>`
    renderForm()
  }
  function renderForm(){
    const form=q('form'),top=form.scrollTop
    form.innerHTML=controls(ctx,{kind,db,sources,state,prompt,bgm,processing})
    form.onsubmit=e=>{e.preventDefault();dispatch('generate')}
    form.scrollTop=top
    enabled()
  }
  function usesEndpoint(){
    return !processing&&!!db.origin&&state.provider==='endpoint'&&!(kind==='video'&&state.videoAction==='extract')
  }
  function enabled(){
    for(const button of root.querySelectorAll('.pm-generate')){
      const music=button.dataset.act==='bgm'
      const requires=(!sources.length&&!processing&&['image','audio'].includes(kind))||usesEndpoint()
      button.disabled=busy||(requires&&!(music?bgm:prompt).trim())||(processing&&!sources.length)
    }
  }
  function sync(){
    for(const el of q('form').elements){
      if(!el.name||el.disabled)continue
      if(el.name==='prompt')prompt=el.value
      else if(el.name==='bgm')bgm=el.value
      else if(el.type==='checkbox')state[el.name]=el.checked
      else if(el.type==='number'||numeric.has(el.name))state[el.name]=el.value===''?'':Number(el.value)
      else state[el.name]=el.value
    }
  }
  function show(data){
    clear();result=data
    view=viewer(q('.pm-studio-output'),ctx,data,{error,recut:show})
    if(root.clientWidth<=720)q('.pm-studio-output').scrollIntoView({block:'start'})
  }
  function setBusy(message='',remote=false){
    busy=!!message;external=remote
    const bar=q('.pm-studio-busy')
    bar.hidden=!busy;bar.querySelector('span').textContent=message
    bar.querySelector('button').hidden=busy&&!remote&&kind!=='video'
    q('form').inert=busy
    q('.pm-studio-output').inert=busy
    enabled()
  }
  async function save(){
    guard()
    if(result.saved?.length)return result.saved
    const total=result.files.reduce((n,f)=>n+f.blob.size,0)
    if(total>34*1048576||result.files.some(f=>f.blob.size>16*1048576))throw new Error('每个生成文件最多 16 MB，整组最多 34 MB。请降低清晰度或直接下载。')
    const files=[]
    for(const file of result.files)files.push({name:file.name,data:await b64(file.blob),category:file.category,subcategory:file.subcategory})
    const {kind,prompt,settings,started}=result
    guard()
    const out=await request(ctx,'local',{kind,prompt,settings,started,path:state.path||'',tags:tags(state.tags),files})
    result.saved=out.items;returnValue=out.items
    db.items.push(...out.items)
    if(out.items[0]?.path&&out.items[0].path!==state.path){
      if(!db.folders.includes(out.items[0].path))db.folders.push(out.items[0].path)
      ctx.toast('为保留原文件名，整组已存入 '+out.items[0].path,'info')
    }
    view.status()
    return out.items
  }
  async function generatedRemote(payload){
    const reference=sources[0]
    if(reference&&(!reference.id||sources.length!==1||mediaKind(reference)!=='image'))throw new Error('接口仅支持一张素材库参考图。请先上传并从素材库选择。')
    const accepted=await ask(ctx,{title:'确认调用生成服务',body:`<p>将向 ${E(db.origin)} 发送提示词、参数${reference?'及参考图「'+E(reference.name)+'」':''}。可能产生费用，结果将保存到本机素材库。</p>`,confirm:'确认发送'})
    if(!accepted)return null
    guard();setBusy('正在等待生成服务…',true)
    const out=await request(ctx,'generate',{...payload,approved:true,origin:db.origin,referenceId:reference?.id,includeReference:!!reference})
    guard()
    db.items.push(...out.items);returnValue=out.items
    const files=await Promise.all(out.items.map(async item=>({...item,blob:await fetchBlob(ctx,item)})))
    return {saved:out.items,files}
  }
  async function generate(music=false){
    guard()
    const form=q('form')
    if(!form.checkValidity()){
      const invalid=form.querySelector(':invalid')
      for(let p=invalid?.parentElement;p&&p!==form;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true
      form.reportValidity();return
    }
    sync()
    const path=state.path||'',started=Date.now()
    const raw=state.name?.trim()||modes[kind]
    if(/[\\/:?*"<>|\u0000-\u001f]/.test(raw)||raw.startsWith('.')||raw.endsWith('.'))throw new Error('请在保存选项中填写有效的素材名称')
    const name=uniqueName(db,path,raw)
    const {provider,autoSave,name:unused,tags:labels,path:folder,...settings}=state
    // After switching modes, exclude stale hidden processing options from
    // both local jobs and outbound requests.
    const fields=new Set([...form.elements].filter(x=>x.name&&!x.disabled).map(x=>x.name))
    for(const field of Object.keys(settings))if(!fields.has(field)&&field!=='ratio')delete settings[field]
    if(kind==='audio'&&music)settings.preset='music'
    if(kind==='audio'&&settings.repeat)settings.repeats=2
    if(kind==='image'&&settings.alpha==='chroma')settings.background=settings.background&&settings.background!=='transparent'?settings.background:'#00ff00'
    const text=(music?bgm:prompt).trim()
    if(!processing&&!sources.length&&['audio','image'].includes(kind)&&!text)throw new Error('请填写生成描述')
    const meta={kind,prompt:text,settings,name,started}
    job=new AbortController()
    let localFailure=false
    if(usesEndpoint()){
      const out=await generatedRemote({...meta,path,tags:tags(labels)})
      if(out)show({...meta,...out})
      return
    }
    setBusy(kind==='video'&&settings.videoAction!=='extract'?'正在本机编码视频…':'正在本机处理…')
    try{
      const blobs=[]
      for(const x of sources){job.signal.throwIfAborted();blobs.push(await fetchBlob(ctx,x))}
      if(kind==='image'&&!processing&&blobs.length){
        if(!settings.customColor){
          settings.color=referenceColor(await loadImage(blobs[0]))
          settings.customColor=true
        }
        blobs.length=0
      }
      guard()
      const args={...meta,blobs,signal:job.signal}
      let out
      localFailure=true
      if(kind==='image')out=await (await import('./image.js')).processImages(args)
      if(kind==='sprite')out=await (await import('./image.js')).sprite(args)
      if(kind==='audio')out=await (await import('./sound.js')).audio(args)
      if(kind==='model')out=await (await import('./model.js')).model(args)
      if(kind==='animation'||kind==='video')out=await (await import('./motion.js')).motion(args)
      job.signal.throwIfAborted();guard();localFailure=false
      show({...meta,...out})
      if(autoSave!==false)await save()
    }catch(err){
      if(localFailure&&err.name!=='AbortError'&&!destroyed&&ctx.project.id===projectId&&autoSave!==false){
        await request(ctx,'local',{...meta,error:err.message}).catch(()=>{})
      }
      throw err
    }
  }
  function addSources(items,replace=false){
    if(!items.length)return
    const target=sourceKind(kind,state)
    const matching=items.filter(x=>mediaKind(x)===target)
    if(!matching.length)throw new Error('请选择'+modes[target]+'文件')
    sources=replace?matching:[...sources,...matching]
    if(kind==='image'&&!processing&&sources.length>1)processing=true
    if(processing&&sources[0])state.name=stem(sources[0].name)+'-处理'
    renderForm()
  }
  function switchKind(next,source){
    sync();clear()
    kind=next;processing=!!source&&['audio','image'].includes(kind)
    sources=source?[local(source.blob,source.name)]:[]
    state={path:state.path||'',...(kind==='video'&&source?{videoAction:'extract'}:{})}
    if(source)state.name=stem(source.name)+'-处理'
    render()
  }
  async function adopt(asContext){
    if(!result)return
    const all=asContext?[view.selected()]:result.files
    const target=detail.dir||db.defaultDir
    const files=await ask(ctx,{title:asContext?'添加到上下文':'导入工程',subtitle:'先保存到本机素材库，再复制到工程。导入前将建立检查点。',
      body:`<label>目标目录<input name="dir" required value="${E(target)}"></label><p>${E(all.map(x=>x.name).join('、'))}</p>`,
      confirm:asContext?'添加到上下文':'导入',submit:async({dir})=>{
        const items=await save();guard()
        return importToProject(ctx,asContext?[items[result.files.indexOf(all[0])]]:items,{dir,asContext})
      }})
    if(files?.length){
      if(asContext){finish();await compose(ctx,files)}
      else{q('.pm-saved').textContent='已导入 '+files.length+' 个文件';ctx.toast('已导入 '+files.length+' 个素材','success')}
    }
  }
  async function dispatch(action,button){
    if(!action||destroyed)return
    if(busy&&action!=='stop')return
    error('')
    try{
      if(action==='stop'){
        if(!external)job?.abort()
        else{
          const tasks=await request(ctx,'tasks')
          const waiting=tasks.tasks.find(x=>x.status==='running'&&x.source==='endpoint')
          if(waiting)await request(ctx,'cancel',{id:waiting.id})
        }
        return
      }
      if(action==='back'){finish();return}
      guard()
        if(action==='design'){
          sync()
          const {designStudio}=await import('./design.js')
          guard()
          const out=await designStudio(ctx,{kind,state,prompt:prompt||bgm,music:!!bgm&&!prompt,signal:detail.signal})
          if(destroyed||!out)return
          db=await request(ctx,'list')
          const asset=db.items.find(x=>x.hash===out.hash&&x.origin==='agent')
          if(asset)returnValue=[asset]
          return
        }
      if(action==='generate'||action==='bgm'){try{await generate(action==='bgm')}finally{if(!destroyed)setBusy()}return}
      if(action==='save'){setBusy('正在保存…');try{await save()}finally{if(!destroyed)setBusy()}return}
      if(action==='adopt'||action==='context')return await adopt(action==='context')
      if(action==='result'){view?.show(Number(button.dataset.index));return}
      if(action==='bundle')return await downloadPack(result)
      if(action==='package'){
        const {savePackage}=await import('./bundle.js')
        guard()
        const out=await savePackage(ctx,db,result,view.selected(),state.path||'')
        if(out&&!destroyed){
          db=await request(ctx,'list')
          ctx.toast('素材包已保存到 '+out.path,'success')
          q('.pm-saved').textContent='已存为 '+out.path
        }
        return
      }
      if(action==='process-output'){
        const next=view.selected()
        switchKind(mediaKind(next),next);return
      }
      if(action==='mode-tasks')return await taskDialog(ctx)
      if(action.startsWith('mode-')){switchKind(action.slice(5));return}
      if(action==='peek')return await preview(ctx,sources[Number(button.dataset.index)])
      if(action==='remove-source'){
        const x=sources.splice(Number(button.dataset.index),1)[0]
        if(tempUrls.has(x.url)){URL.revokeObjectURL(x.url);tempUrls.delete(x.url)}
        renderForm();return
      }
      if(action==='source'){q('[data-input-files]').click();return}
      if(action==='library'){
        const {pickAssets}=await import('../media.js')
        const items=await pickAssets(ctx,{mode:'source',filter:sourceKind(kind,state),multiple:kind!=='video'||state.videoAction!=='extract'})
        if(items.length){db=await request(ctx,'list');addSources(items)}
        return
      }
      if(action==='toggle-input'){processing=!processing;if(!processing&&kind==='audio')sources=[];renderForm();return}
      if(action==='ratio'){
        state.ratio=button.dataset.ratio;[state.width,state.height]=ratios()[state.ratio]
        renderForm();return
      }
      if(action==='sketch'){
        const item=await (await import('./tools.js')).sketch(ctx)
        if(item){
          if(kind==='image')processing=true
          addSources([local(item.blob,item.name)],true)
        }
        return
      }
      if(action==='board'){
        await (await import('./tools.js')).soundboard(ctx,db,state.path||'')
        db=await request(ctx,'list');return
      }
      if(action==='mixer'||action==='spectral'){
        processing=true;state.spectrum=action==='spectral';renderForm()
        q('form').scrollTop=0
        return
      }
      if(action==='agent'){
        const skill=kind==='audio'?'playcraft-audio-generation':kind==='image'&&processing?'playcraft-image-processing':kind==='image'?'playcraft-image-generation':'playcraft-workspace-assets'
        const text='请在当前工程中设计并使用'+modes[kind]+'素材。'+(prompt||bgm||'请先根据当前玩法提出建议。')
        const files=sources.filter(x=>!x.id&&!x.blob&&x.path)
        finish();await compose(ctx,files,text,[skill])
      }
    }catch(err){error(err.name==='AbortError'?'已停止本机处理':err)}
  }
  root.onclick=e=>{
    e.stopPropagation()
    const b=e.target.closest('[data-act]')
    if(b)dispatch(b.dataset.act,b)
  }
  root.oninput=e=>{
    e.stopPropagation()
    if(!e.target.name||!e.target.closest('form'))return
    sync()
    const field=e.target.name
    if(field==='videoAction'){
      sources=sources.filter(x=>mediaKind(x)===sourceKind(kind,state));renderForm()
    }
    if(['prompt','bgm'].includes(field)){
      const counter=q('[data-counter='+field+']')
      if(counter)counter.textContent=e.target.value.length+'/'+e.target.maxLength
    }
    enabled()
  }
  root.onchange=e=>{
    if(e.target.matches('[data-input-files]')){
      try{addSources([...e.target.files].map(f=>local(f,f.name)))}catch(err){error(err)}
      e.target.value=''
    }
  }
  root.ondragover=e=>{e.stopPropagation();e.preventDefault();q('.pm-drop')?.classList.add('pm-over')}
  root.ondragenter=e=>e.stopPropagation()
  root.ondragleave=e=>{e.stopPropagation();if(!root.contains(e.relatedTarget))q('.pm-drop')?.classList.remove('pm-over')}
  root.ondrop=e=>{
    e.stopPropagation();e.preventDefault();q('.pm-drop')?.classList.remove('pm-over')
    if(!busy&&q('.pm-drop'))try{addSources([...e.dataTransfer.files].map(f=>local(f,f.name)))}catch(err){error(err)}
  }
  root.onkeydown=e=>{
    e.stopPropagation()
    if(e.isComposing)return
    if(e.key==='Escape'&&!busy)finish()
    if((e.ctrlKey||e.metaKey)&&e.key==='Enter')dispatch(e.target.name==='bgm'?'bgm':'generate')
  }
  render()
  return done
}
