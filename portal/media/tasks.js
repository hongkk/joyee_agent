import {ask,button,dialog,E,ext,formatSize,importToProject,mediaKind,options,preview,request,thumbnail,time,url} from './ui.js'

const modes={image:'图片',audio:'音频',model:'三维模型',sprite:'精灵图',animation:'帧动画',video:'视频'}
const icons={image:'image-plus',audio:'music-2',model:'box',sprite:'grid-2x2',animation:'sparkles',video:'film'}
const paths={image:'images',audio:'audio',model:'models',sprite:'sprites',animation:'animations',video:'videos'}
const statuses={completed:'已完成',running:'生成中',failed:'失败',cancelled:'已取消',interrupted:'已中断'}
const sourceNames={agent:'Agent',local:'本机工具',endpoint:'生成接口',project:'工程文件'}
const sourceName=t=>t.source==='agent'&&t.settings?.engine==='codex-design'?'Codex 设计':sourceNames[t.source]

// Project-specific receipts remain accessible after the underlying studio closes.
export function mountTasks(el,ctx,{all=false,kind='image',openStudio}={}){
  el.classList.add('pc-media')
  const btn=(...args)=>button(ctx,...args)
  const root=document.createElement('div')
  root.className='pm-tasks'
  el.append(root)
  const q=s=>root.querySelector(s)
  let query='',scope='project',source='',status='',jobs=[],db,files=[],version=0,timer,disposed=false
  let type=all?'':kind
  const projectId=ctx.project.id
  const key='playcraft-aigc-dir-'+projectId
  const prefix=()=>localStorage.getItem(key)||'assets/resources'
  const target=()=>prefix()+'/aigc/'+(paths[type]||'images')
  root.innerHTML=`<div class="pm-task-title"><strong>AIGC</strong><span>查看 Agent 制作进度，预览并管理生成结果。</span><span class="pm-spacer"></span>${btn('generate','plus','新建','pm-quiet')}</div>
    <div class="pm-task-modes"></div>
    <div class="pm-task-filters">
      <select data-filter="scope" aria-label="生成记录范围">${options({project:'项目生成记录',files:'工程素材文件'})}</select>
      <select data-filter="source" aria-label="生成来源">${options({'':'全部来源',...sourceNames})}</select>
      <span class="pm-count">0 项结果</span>
      <label class="pm-search">${ctx.icon('search',14)}<input data-filter="query" type="search" placeholder="搜索描述或文件名" aria-label="搜索描述或文件名"></label>
      <select data-filter="status" aria-label="任务状态">${options({'':'全部',...statuses})}</select>
      ${btn('refresh','refresh-cw','','pm-quiet','刷新')}
    </div><div class="pm-task-body"><div class="pm-loading">正在读取…</div></div>`
  function tabs(){
    q('.pm-task-modes').innerHTML=Object.entries(all?{'':'全部',...modes}:modes).map(([k,v])=>btn('tab',icons[k]||'layers',v,'pm-quiet '+(type===k?'pm-on':''),v,'data-kind="'+k+'"')).join('')+
    `<span class="pm-spacer"></span><button type="button" class="pm-button pm-quiet pm-task-dir" data-act="dir" title="${E(target())}">${ctx.icon('folder-open',15)}aigc/${paths[type]||'images'} ${ctx.icon('chevron-down',12)}</button>`
  }
  function render(){
    const filtered=jobs.filter(job=>(!type||job.kind===type)&&(!source||job.source===source)&&(!status||job.status===status)&&
      [job.prompt,...job.outputs.map(x=>x.name)].join(' ').toLowerCase().includes(query.toLowerCase().trim()))
    q('.pm-count').textContent=filtered.length+' 项结果'
    const area=q('.pm-task-body')
    area.innerHTML=filtered.length?`<div class="pm-task-grid">${filtered.map(task=>{
      const main=task.source==='project'?task.outputs[0]:db.items.find(item=>item.id===task.outputs[0]?.id)
      const missing=!main&&task.status==='completed'
      return `<article data-task="${E(task.id)}"><div class="pm-row"><span class="pm-task-status ${task.status==='failed'?'pm-failure':''}">${E(statuses[task.status])}</span><span class="pm-spacer"></span><small>${E(sourceName(task))} · ${time(task.createdAt)}</small></div>
        ${main?`<button type="button" data-act="preview" class="pm-thumb">${thumbnail(ctx,main)}</button>`:''}
        <strong>${E(task.prompt||task.outputs[0]?.name||modes[task.kind])}</strong>
        <p>${E(task.error||(missing?'素材已从库中移除':task.outputs.length?task.outputs.length+' 个文件 · '+formatSize(task.outputs.reduce((n,x)=>n+x.size,0)):'正在等待生成服务'))}</p>
        <div class="pm-row">${btn('detail','info','详情')}${task.status==='running'?btn('stop','square','停止','pm-danger'):task.source!=='project'?btn('retry','rotate-ccw','复用参数'):''}${main&&task.source!=='project'?btn('adopt','folder-down','导入','pm-primary'):''}</div></article>`
    }).join('')}</div>`:`<div class="pm-empty">${ctx.icon('clock-3',24)}<span>${query||source||status?'没有匹配的生成结果。':scope==='project'?'还没有生成记录。':'当前工程没有匹配的素材。'}</span></div>`
  }
  async function refresh(){
    const seq=++version
    clearTimeout(timer)
    try{
      const [data,tasks]=await Promise.all([request(ctx,'list'),request(ctx,scope==='project'?'tasks':'project-list')])
      if(disposed||seq!==version||ctx.project.id!==projectId)return
      db=data
      files=tasks.files||[]
      jobs=tasks.tasks||files.map((file,i)=>({id:'file-'+i,kind:mediaKind(file),status:'completed',source:'project',prompt:file.path,createdAt:file.mtime,outputs:[file]}))
      render()
      if(jobs.some(j=>j.status==='running'))timer=setTimeout(refresh,1800)
    }catch(err){if(!disposed)q('.pm-task-body').innerHTML=`<div class="pm-empty" role="alert">${E(err.message)}${btn('refresh','refresh-cw','重试')}</div>`}
  }
  const launch=async job=>{
    const launchStudio=openStudio||(await import('../media.js')).openStudio
    const mode=job?.kind||type||'image'
    const settings={...job?.settings}
    if(job?.source==='agent'&&settings.engine==='codex-design'){
      const {designStudio}=await import('./design.js')
      if(disposed||ctx.project?.id!==projectId)return
      await designStudio(ctx,{kind:mode,state:settings,prompt:job.prompt})
      if(!disposed)await refresh()
      return
    }
    if(job?.source==='agent'&&mode==='image'){
      settings.shape=settings.preset
      if(settings.color)settings.customColor=true
      else delete settings.color
    }
    await launchStudio(ctx,{kind:mode,prompt:job?.prompt,settings,dir:prefix()+'/aigc/'+paths[mode]})
    if(!disposed)await refresh()
  }
  function itemsFor(job){
    if(job.source==='project')return job.outputs
    return job.outputs.map(x=>db.items.find(item=>item.id===x.id)).filter(Boolean)
  }
  function detail(task){
    const items=itemsFor(task)
    const d=dialog(ctx,{title:'生成任务详情',width:660,body:`<div class="pm-form"><h3>${E(modes[task.kind])} · ${E(statuses[task.status])}</h3>
      <p>${E(sourceName(task))} · ${time(task.createdAt)}${task.endedAt?' — '+time(task.endedAt):''}</p>
      ${task.hasDesign?btn('saved-design','download','导出设计稿','','下载图层或音符 JSON，不含提示词'):''}
      ${task.prompt?`<p>${E(task.prompt)}</p>`:''}${task.error?`<p role="alert" class="pm-failure">${E(task.error)}</p>`:''}
      ${task.settings?`<details><summary>生成参数</summary><pre class="pm-task-json">${E(JSON.stringify(task.settings,null,2))}</pre></details>`:''}
      <div class="pm-task-items">${items.map((item,i)=>`<div><button type="button" data-index="${i}">${ctx.icon('eye',14)} ${E(item.name)}</button><small>${formatSize(item.size)}</small><a class="pm-button" download="${E(item.name)}" href="${E(url(ctx,item,true))}">下载</a></div>`).join('')}</div></div>`})
    d.el.onclick=e=>{const node=e.target.closest('[data-index]');if(node)preview(ctx,items[Number(node.dataset.index)])}
    const download=d.el.querySelector('[data-act=saved-design]')
    if(download)download.onclick=async()=>{
      download.disabled=true
      try{
        const {exportFile}=await import('./design.js')
        if(!d.el.isConnected||ctx.project?.id!==projectId)return
        const content=await request(ctx,'design?id='+encodeURIComponent(task.id))
        if(d.el.isConnected&&ctx.project?.id===projectId)exportFile({...content,name:task.settings?.name})
      }catch(error){d.error(error)}
      finally{download.disabled=false}
    }
  }
  async function action(e){
    const b=e.target.closest('[data-act]'),act=b?.dataset.act
    if(!b||disposed)return
    const job=jobs.find(x=>x.id===b.closest('[data-task]')?.dataset.task)
    if(act==='tab'){type=b.dataset.kind;tabs();render();return}
    if(act==='refresh')return refresh()
    if(act==='generate'||act==='retry')return launch(job)
    if(act==='dir'){
      const next=await ask(ctx,{title:'设置生成目录',body:`<label>工程素材根目录<input name="path" required value="${E(prefix())}"></label><p>将按类型保存到对应的 aigc 子目录，仅在确认导入时写入工程。</p>`,
        submit:({path})=>{
          if(!/^(assets|resources|src)(\/[^\\:*?"<>|.][^\\:*?"<>|]*)*$/.test(path)||path.split('/').some(x=>!x||x.startsWith('.')||x.trim()!==x))throw new Error('请使用 assets、resources 或 src 下的相对目录')
          return path
        }})
      if(next){localStorage.setItem(key,next);tabs()}
      return
    }
    if(!job)return
    if(act==='detail')return detail(job)
    if(act==='stop'){await request(ctx,'cancel',{id:job.id});return refresh()}
    if(act==='preview')return preview(ctx,itemsFor(job)[0])
    if(act==='adopt'){
      const items=itemsFor(job),dir=prefix()+'/aigc/'+paths[job.kind]
      if(items.length!==job.outputs.length)throw new Error('部分输出已移除，请在详情中检查')
      const result=await ask(ctx,{title:'导入工程',body:`<p>将 ${items.length} 个文件复制到本机工程，写入前将建立检查点。</p><label>目标目录<input name="dir" value="${E(dir)}" required></label>`,confirm:'导入',
        submit:({dir})=>importToProject(ctx,items,{dir})})
      if(result)ctx.toast('已导入 '+result.length+' 个素材','success')
    }
  }
  root.oninput=e=>{
    const key=e.target.dataset.filter,v=e.target.value
    if(key==='query')query=v
    if(key==='status')status=v
    if(key==='source')source=v
    if(key==='scope'){scope=v;source='';q('[data-filter=source]').value='';return refresh()}
    render()
  }
  root.onclick=e=>{e.stopPropagation();action(e).catch(e=>ctx.toast(e.message,'error'))}
  const changed=()=>{
    if(disposed||ctx.project?.id!==projectId)return
    clearTimeout(timer)
    timer=setTimeout(refresh,160)
  }
  const unsubscribe=ctx.on?.('fileChanged',changed)
  tabs();refresh()
  return {destroy(){disposed=true;unsubscribe?.();clearTimeout(timer);root.remove()},update(event){if(event?.type==='fileChanged')changed()}}
}
