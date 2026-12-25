import {ask,baseName,button,categories,compose,dialog,E,ext,folderOptions,formatSize,importToProject,join,mediaKind,modes,options,origins,preview,request,scope,stem,subcategories,subOptions,symbols,tags,thumbnail,time,types,url} from './media/ui.js'
import {contributeAssets,readDrop,uploadDialog} from './media/upload.js'
import {mountTasks} from './media/tasks.js'

export {contributeAssets}
export async function openStudio(ctx,detail={}){
  ctx=scope(ctx)
  const {studio}=await import('./media/studio.js')
  return studio(ctx,detail)
}
const sortTypes={modifiedAtDesc:'最近修改',modifiedAtAsc:'最早修改',createdAtDesc:'最近上传',createdAtAsc:'最早上传',nameAsc:'名称 A-Z',referenceCountDesc:'引用次数',sizeDesc:'文件大小'}
const countLabel=n=>n+' 个素材'
const inside=(x,parent)=>!parent||x===parent||x.startsWith(parent+'/')
const parentOf=x=>x.split('/').slice(0,-1).join('/')
const naturalOrder=new Intl.Collator('zh-CN',{numeric:true})
const pageSize=20
const categoryIcons={image:'image',animation:'clapperboard',model3d:'box',audio:'music-2',sprite2d:'paintbrush'}
function elapsed(value){
  const age=Math.max(0,(Date.now()-value)/1000)
  return age<60?'刚刚':age<3600?Math.floor(age/60)+'分钟前':age<86400?Math.floor(age/3600)+'小时前':Math.floor(age/86400)+'天前'
}
function library(el,ctx,picker={}){
  el.classList.add('pc-media')
  const projectId=ctx.project.id
  const btn=(...args)=>button(ctx,...args),isPicker=!!picker.mode
  const multiple=picker.multiple!==false&&picker.mode!=='replace'
  const filters={search:'',visibility:'team',category:'',subcategory:'',type:'',tag:'',sort:'modifiedAtDesc'}
  const selected=new Set(),collapsed=new Set()
  const dirChildren=new Map()
  const lifetime=new AbortController()
  let db,path=null,page=1,list=false,disposed=false,drag=null,visible=[],total=0,loading=0,dropDepth=0
  const q=s=>el.querySelector(s),current=()=>db.items.filter(x=>selected.has(x.id))
  const now=()=>isPicker?picker:ctx.detail||{}
  const active=()=>!disposed&&el.isConnected&&ctx.project?.id===projectId
  const match=(item,ignoreCategory=false)=>{
    if(picker.target&&ext(picker.target)!==item.ext)return false
    if(picker.filter&&!(typeof picker.filter==='function'?picker.filter(item):mediaKind(item)===picker.filter))return false
    if(filters.visibility!==item.visibility||filters.type&&item.type!==filters.type)return false
    if(!ignoreCategory)for(const key of ['category','subcategory']){
      const v=filters[key]
      if(v&&(v==='__uncategorized__'?!!item[key]:item[key]!==v))return false
    }
    if(filters.tag&&!item.tags.includes(filters.tag))return false
    const text=[item.name,item.path,...item.tags].join(' ').toLowerCase()
    return text.includes(filters.search.trim().toLowerCase())
  }
  function layout(){
    const desc=picker.mode==='source'?'选择素材作为工作室的输入。':picker.mode==='context'?'选择多个素材，确认后复制到项目作为上下文。':picker.target?'选择素材以替换当前资产，保存前将创建工程检查点。':'选择素材库资产，将其作为文件导入当前项目。'
    el.innerHTML=`<div class="pm-library ${isPicker?'pm-picker':''}">
      <div class="pm-top"><div><h1>素材库</h1><p>${isPicker?desc:'本机项目共享素材，可在不同 Remix 中重复使用。未连接云端团队。'}</p></div>
        <div class="pm-row">
          ${!isPicker?btn('studio-image','image','AI 生图','', 'AI 生图 · 可选本机绘制')+btn('studio-audio','music-2','AI 音频生成','','AI 音频生成 · 可选本机合成'):''}
          ${btn('upload','upload','上传','pm-primary')}
          ${isPicker?btn('cancel','x','','pm-quiet','关闭'):''}</div></div>
      <div class="pm-scope"><div class="pm-tabstrip"><button type="button" class="pm-tab pm-active" data-act="team" title="本机团队共享。未接入线上团队和平台通用资产。">${ctx.icon('users',15)}团队 <small>0</small></button></div>
        <div class="pm-row pm-extra">${btn('tasks','list-checks','生成任务','pm-quiet')}${btn('contribute','folder-input','从工程导入','pm-quiet','保存到团队素材库')}</div></div>
      <div class="pm-filters">
        ${btn('show-tree','panel-left','','pm-tree-toggle','显示目录')}
        <label class="pm-search">${ctx.icon('search',15)}<input type="search" data-filter="search" placeholder="搜索" aria-label="搜索素材" autocomplete="off"></label>
        ${btn('filters','sliders-horizontal','','pm-filter-toggle','筛选与排序')}
        <select data-filter="tag" aria-label="标签"></select>
        <select data-filter="sort" aria-label="排序">${options(sortTypes,filters.sort)}</select>
        <select data-filter="type" aria-label="按类型">${options({'':'全部类型',...types})}</select>
        <select data-filter="subcategory" aria-label="子类"></select>
        <div class="pm-segment">${btn('grid','layout-grid','','pm-quiet pm-on','卡片视图')}${btn('list','menu','','pm-quiet','列表视图')}</div>
      </div>
      <div class="pm-categories pm-tabstrip"></div>
      <div class="pm-library-main">
        <aside class="pm-sidebar"><div class="pm-tree-card"><div class="pm-sidebar-title"><strong>目录 · 团队</strong><span class="pm-folder-total">0 个素材</span>
          ${btn('toggle-tree','chevrons-up-down','','pm-quiet','展开或折叠目录')}</div>
          <div class="pm-tree"></div><div class="pm-tree-actions"></div><div class="pm-tree-bundle"></div>
          <div class="pm-sidebar-bottom">${btn('new-folder','plus','新建目录','pm-quiet')}</div></div><div class="pm-usage"></div></aside>
        <div class="pm-body">
          <div class="pm-tools"></div>
          <div class="pm-content"><div class="pm-loading" role="status">正在读取…</div></div>
          <div class="pm-pages"></div>
          <div class="pm-selection"></div>
        </div>
      </div>
      <div class="pm-drag" hidden>${ctx.icon('cloud-upload',32)}松开以添加文件或文件夹</div>
    </div>`
  }
  function tree(items){
    const counts=new Map()
    for(const item of items)counts.set(item.path,(counts.get(item.path)||0)+1)
    const rootCount=counts.get('')||0
    // Count filtered descendants once, including subtrees that are closed.
    for(const [folder,count] of [...counts]){
      for(let p=parentOf(folder);p;p=parentOf(p))counts.set(p,(counts.get(p)||0)+count)
    }
    const entry=(p,label,depth,icon,count,canExpand)=>`<div class="pm-folder${p===path?' pm-active':''}" style="--depth:${depth}" data-path="${E(p??'*')}" ${p?'draggable="true"':''}>
        ${canExpand?btn('toggle',collapsed.has(p)?'chevron-right':'chevron-down','','pm-quiet',collapsed.has(p)?'展开目录':'折叠目录'):'<i></i>'}
        <button type="button" data-act="folder" title="${E(p||label)}">${ctx.icon(icon,15)}<span>${E(label)}</span><small>(${count})</small></button></div>`
    q('.pm-folder-total').textContent=countLabel(items.length)
    const rows=[entry(null,'全部资产',0,'folder',items.length,false)]
    if(rootCount)rows.push(entry('','根目录',0,'folder',rootCount,false))
    function appendChildren(parent,depth){
      for(const p of dirChildren.get(parent)||[]){
        const expand=dirChildren.has(p)
        rows.push(entry(p,baseName(p),depth,p===path?'folder-open':'folder',counts.get(p)||0,expand))
        if(expand&&!collapsed.has(p))appendChildren(p,depth+1)
      }
    }
    if(filters.visibility!=='public')appendChildren('',0)
    q('.pm-tree').innerHTML=rows.join('')
    q('.pm-tree-actions').innerHTML=path&&filters.visibility==='team'?`<span title="${E(path)}">${E(baseName(path))}</span>${btn('rename-folder','pencil','','pm-quiet','重命名目录')}${btn('move-folder','folder-input','','pm-quiet','移动目录')}${btn('delete-folder','trash-2','','pm-quiet','删除目录')}`:''
    q('.pm-tree-bundle').innerHTML=path&&items.some(x=>inside(x.path,path))?
      (/\.(aiimage|aiaudio)$/i.test(path)?btn('preview-package','package-open','预览素材包','pm-quiet')+
        (!isPicker||picker.mode==='context'?btn('compose-package','message-square-plus','整组添加到上下文','pm-quiet'):''):'')+
      (!isPicker?btn('import-folder','folder-down','整组导入','pm-quiet','导入该目录及所有子目录中的文件')+
      btn('download-folder','download','下载','pm-quiet','下载该目录及所有子目录中的文件'):''):''
  }
  function row(item){
    const checked=selected.has(item.id)
    const tr=`<input type="${multiple?'checkbox':'radio'}" aria-label="选择 ${E(item.name)}" data-act="select" ${checked?'checked':''}>`
    const title=[item.name,categories[item.category],subcategories[item.subcategory],item.tags.join('、'),time(item.createdAt)].filter(Boolean).join(' · ')
    const category=categories[item.category]||'未分类',titleTag=subcategories[item.subcategory]||category
    const thumb=['other','font'].includes(mediaKind(item))?ctx.icon('package',38):thumbnail(ctx,item)
    const body=`<button type="button" data-act="open" title="${E(title)}" class="pm-open">
        <span class="pm-thumb">${thumb}</span><span class="pm-file-name">${E(item.name)}</span></button>`
    const actions=`<span class="pm-card-actions">${btn('preview','eye','','pm-quiet','素材预览')}${btn('edit','pencil','','pm-quiet','编辑素材')}</span>`
    const tags=[titleTag,item.type,...item.tags].slice(0,5)
    return `<div draggable="true" class="pm-card ${checked?'pm-selected':''}" data-id="${item.id}">${tr}${body}
      ${list?`<span class="pm-file-type">${E(titleTag)}</span>`:`<span class="pm-card-category">${E(category)}</span><div class="pm-file-tags">${tags.map(x=>`<span>${E(x)}</span>`).join('')}</div>
      <div class="pm-file-owner"><i>PC</i><span>${E(origins[item.origin]||'本机')}</span><time title="${E(time(item.createdAt))}">${elapsed(item.createdAt)}</time></div>`}
      <span class="pm-size">${formatSize(item.size)}</span><span class="pm-reference" title="引用 ${item.referenceCount}">${ctx.icon('tag',11)} 引用 ${item.referenceCount}</span>
      ${actions}</div>`
  }
  function selection(){
    const chosen=current(),n=chosen.length,all=visible.length>0&&visible.every(x=>selected.has(x.id))
    const isVideo=chosen.length&&chosen.every(x=>mediaKind(x)==='video')
    const process=chosen.length&&chosen.every(x=>mediaKind(x)===mediaKind(chosen[0]))&&['image','audio','video'].includes(mediaKind(chosen[0]))
    q('.pm-tools').innerHTML=`${multiple?`<label><input type="checkbox" data-act="all" ${all?'checked':''} ${!visible.length?'disabled':''}>${all?'取消全选':'全选当前页'}</label>`:''}
      <span class="pm-breadcrumb" title="${E(path||'')}">${E(path===null?'全部资产':path||'根目录')}</span><span class="pm-spacer"></span>
      <span>${countLabel(total)}</span>${btn('refresh','refresh-cw','','pm-quiet','刷新')}`
    q('.pm-tools').hidden=!isPicker&&!n
    const foot=q('.pm-selection')
    foot.hidden=!isPicker&&!n
    foot.innerHTML=`<span>已选 ${n} 项</span>${n?btn('clear','x','','pm-quiet','取消选择'):''}<span class="pm-spacer"></span>
      ${!isPicker&&n?`${process?btn('process',isVideo?'film':'sliders-horizontal',n>1?'批量处理':'处理'):''}${btn('move','folder-input','移动')}${btn('download','download','下载')}${btn('delete','trash-2','','','删除素材')}${btn('compose','message-square-plus','添加到上下文')}`:''}
      ${btn('import',isPicker&&picker.mode==='context'?'plus':'folder-down',picker.target?'替换':picker.mode==='source'?'选择素材':isPicker&&picker.mode==='context'?'添加到上下文':isPicker?'选择并导入资产':'导入工程','pm-primary','',n?'':'disabled')}`
    for(const card of el.querySelectorAll('.pm-card')){
      const checked=selected.has(card.dataset.id)
      card.classList.toggle('pm-selected',checked)
      card.querySelector('input').checked=checked
    }
  }
  function render(reset=false){
    if(!db||!active())return
    const counts=db.items.filter(x=>match(x,true))
    q('.pm-categories').innerHTML=Object.entries({'':'全部大类',...categories}).map(([key,label])=>`<button type="button" data-act="category" data-category="${key}" class="pm-tab ${filters.category===key?'pm-active':''}">${ctx.icon(categoryIcons[key]||'layout-grid',15)}${label}<small>${key?counts.filter(x=>x.category===key).length:counts.length}</small></button>`).join('')
    const filtered=db.items.filter(x=>match(x))
    tree(filtered)
    const matching=filtered.filter(item=>path===null||(!path?!item.path:inside(item.path,path)))
    const sort=filters.sort.replace(/Asc$|Desc$/,''),dir=filters.sort.endsWith('Asc')?1:-1
    matching.sort((a,b)=>dir*(sort==='name'?naturalOrder.compare(a.name,b.name):a[sort]-b[sort]))
    total=matching.length
    const pages=Math.max(1,Math.ceil(total/pageSize))
    page=reset?1:Math.min(Math.max(1,page),pages)
    visible=matching.slice((page-1)*pageSize,page*pageSize)
    const area=q('.pm-content')
    const guide=!db.items.length&&!db.folders.length&&filters.visibility==='team'
    area.innerHTML=visible.length?`<div class="${list?'pm-list':'pm-grid'}">
        ${list?'<div class="pm-list-head"><span></span><span>预览　名称</span><span>类型</span><span>大小</span><span>引用</span><span></span></div>':''}${visible.map(row).join('')}</div>`:
      `<div class="pm-empty">${ctx.icon('package-open',44)}<h3>${filters.visibility==='public'?'通用资产服务未接入':guide?'开始整理你的素材库':db.items.length?'没有匹配的素材':'暂无素材，点击上传添加'}</h3>
        <p>${filters.visibility==='public'?'本机工作台可上传自有文件，或使用本地生成工具。':guide?'创建默认目录结构，按游戏类型组织素材，之后可将素材上传或生成到对应目录中。':db.items.length?'可更改目录或筛选条件，也可将文件拖到这里。':'拖拽文件或文件夹到此处，或点击上传。'}</p>
        ${filters.visibility==='public'||db.items.length?btn('reset','rotate-ccw','查看全部资产'):guide?btn('defaults','folder-plus','创建默认目录','pm-primary'):btn('upload','upload','上传','pm-primary')}</div>`
    if(reset)area.scrollTop=0
    q('.pm-pages').hidden=!total
    const start=Math.max(1,Math.min(pages-4,page-2))
    q('.pm-pages').innerHTML=`<span>显示 ${(page-1)*pageSize+1} - ${Math.min(page*pageSize,total)}，共 ${total} 条</span><span class="pm-spacer"></span>${btn('prev','','上一页','','',page<=1?'disabled':'')}${Array.from({length:Math.min(5,pages)},(_,i)=>btn('page','',String(start+i),start+i===page?'pm-primary':'pm-quiet','第 '+(start+i)+' 页','data-page="'+(start+i)+'"')).join('')}${btn('next','','下一页','','',page>=pages?'disabled':'')}`
    selection()
  }
  function filtersUI(){
    q('[data-filter=tag]').innerHTML=options({'':'全部标签',...Object.fromEntries(db.tags.map(t=>[t,t]))},filters.tag)
    const category=filters.category
    q('[data-filter=subcategory]').innerHTML=category?subOptions(db,category,filters.subcategory,'全部子类'):options({'':'全部子类',...subcategories,__uncategorized__:'未分类'},filters.subcategory)
    for(const element of el.querySelectorAll('[data-filter]'))element.value=filters[element.dataset.filter]
    q('.pm-scope small').textContent=db.items.length
    const expanded=q('.pm-filters').classList.contains('pm-expanded')
    q('[data-filter=type]').hidden=!expanded&&!filters.type
    q('[data-filter=subcategory]').hidden=!expanded&&!filters.category&&!filters.subcategory
    const amount=db.available===null?null:db.available+db.usage
    const pct=amount?Math.round(100*db.usage/amount):0
    q('.pm-usage').innerHTML=`<div>容量使用 <strong>${formatSize(db.usage)}${amount?' / '+(amount/1073741824).toFixed(1)+' GB':''}</strong></div>
      <div><progress value="${pct}" max="100"></progress><span>${pct}%</span></div>
      <span title="本机共享，不连接线上资源库">本机共享 · 按磁盘可用容量计算</span>`
  }
  async function reload(){
    const rev=++loading
    try{
      const data=await request(ctx,'list')
      if(!active()||rev!==loading)return
        dirChildren.clear()
        for(const p of data.folders){
          const parent=parentOf(p)
          if(!dirChildren.has(parent))dirChildren.set(parent,[])
          dirChildren.get(parent).push(p)
        }
        for(const entries of dirChildren.values())entries.sort(naturalOrder.compare)
        if(!db&&!isPicker)for(const p of dirChildren.get('')||[])if(dirChildren.has(p))collapsed.add(p)
        for(const p of collapsed)if(!dirChildren.has(p))collapsed.delete(p)
      db=data
      if(path&&!db.folders.includes(path))path=null
      if(filters.tag&&!db.tags.includes(filters.tag))filters.tag=''
        const ids=new Set(db.items.map(item=>item.id))
        for(const id of selected)if(!ids.has(id))selected.delete(id)
      filtersUI();render()
    }catch(err){
      if(active())q('.pm-content').innerHTML=`<div class="pm-empty" role="alert"><h3>素材加载失败</h3><p>${E(err.message)}</p>${btn('refresh','refresh-cw','重试')}</div>`
    }
  }
  function clearFilters(){
    Object.assign(filters,{visibility:'team',category:'',subcategory:'',type:'',tag:'',search:''});path=null
    filtersUI();render(true)
  }
  function toggle(id){
    if(selected.has(id))selected.delete(id)
    else{if(!multiple)selected.clear();selected.add(id)}
    selection()
  }
  async function uploaded(data){
    if(data?.length){
      clearFilters()
      selected.clear()
      if(isPicker)for(const item of (multiple?data:data.slice(0,1)))selected.add(item.id)
    }
    await reload()
  }
  async function upload(initial){await uploaded(await uploadDialog(ctx,db,{path:path||'',initial}))}
  async function edit(item){
    const result=await ask(ctx,{title:'编辑素材',body:`<label>名称<div class="pm-name-input"><input autofocus required name="stem" value="${E(stem(item.name))}"><span>.${E(item.ext)}</span></div></label>
        <label>目录<select name="path">${folderOptions(db,item.path)}</select></label>
        <div class="pm-pair"><label>大类<select name="category">${options({'':'不设置大类',...categories},item.category)}</select></label>
        <label>子类<select name="subcategory">${subOptions(db,item.category,item.subcategory)}</select></label></div>
        <label>标签（可选）<input name="tags" value="${E(item.tags.join('，'))}" placeholder="多个标签用逗号分隔"></label>`,
      init:form=>{form.category.onchange=()=>{form.subcategory.innerHTML=subOptions(db,form.category.value,'')}},
      submit:data=>request(ctx,'edit',{...data,ids:[item.id],name:data.stem+'.'+item.ext,tags:tags(data.tags)}),confirm:'保存'})
    if(result){ctx.toast('素材已更新','success');await reload()}
  }
  async function folderAction(action){
    const del=action==='delete-folder',move=action==='move-folder',create=action==='new-folder'
    if(!create&&!path)return
    const previous=path||''
    const result=await ask(ctx,{title:del?'删除目录':move?'移动目录':create?'新建目录':'重命名目录',danger:del,
      body:del?`<p>确定删除「${E(previous)}」吗？该目录、子目录及其中素材将被删除，此操作不可撤销。工程已复制的文件保留。</p>`:
        move?`<label>目标目录<select name="parent">${folderOptions({...db,folders:db.folders.filter(x=>!inside(x,previous))},parentOf(previous))}</select></label>`:
          `<label>${create?'目录名称':'新名称'}<input name="name" value="${create?'':E(baseName(previous))}" autofocus required placeholder="如 textures/icons"></label>`,
      confirm:del?'删除':move?'移动':create?'创建':'保存',submit:async data=>{
        if(del){await request(ctx,'remove',{folder:previous,confirmed:true});return {path:parentOf(previous)}}
        if(create){await request(ctx,'folders',{paths:[data.name],base:previous});return {path:join(previous,data.name)}}
        return request(ctx,'move-folder',{from:previous,to:move?join(data.parent,baseName(previous)):join(parentOf(previous),data.name)})
      }})
    if(result){path=result.path;filters.visibility='team';collapsed.clear();await reload()}
  }
  async function move(items,target){
    const perform=p=>request(ctx,'edit',{ids:items.map(x=>x.id),path:p})
    const result=target!==undefined?await perform(target):await ask(ctx,{title:'移动素材',body:`<label>目标目录<select name="path">${folderOptions(db,items[0].path)}</select></label>`,confirm:'移动',submit:d=>perform(d.path)})
    if(result){selected.clear();ctx.toast('素材已移动','success');await reload()}
  }
  async function apply(items,asContext,sourceFolder){
    if(!items.length)return
    if(picker.mode==='source')return picker.finish(items)
    const target=picker.target,dir=picker.dir||db.defaultDir
    const references=sourceFolder&&asContext?items.filter(x=>x.path===sourceFolder&&
      /^(?:(?:manifest|layout)\.json|(?:image|audio|sprite|preview)\.(?:png|jpe?g|webp|gif|ogg|wav|mp3|flac))$/i.test(x.name)):null
    if(references&&!references.length)throw new Error('找不到可引用的主文件或清单，请单独选择素材')
    const description=target?'将覆盖 '+target+'，原文件可从检查点恢复。':sourceFolder?
      `将「${sourceFolder}」下的全部 ${items.length} 个文件复制到「${ctx.project.name}」，包含子目录中未显示的文件。保留相对路径，遇到内容冲突会将整个目录编号另存。${references?'草稿只引用 '+references.map(x=>x.name).join('、')+'。':''}`:
      `将复制 ${items.length} 个素材到工程「${ctx.project.name}」，同名文件会自动另存。${asContext?'复制完成后可作为本条消息的上下文。':''}`
    const execute=async data=>{
      return importToProject(ctx,items,{target,etag:picker.etag,dir:data.dir||dir,preservePath:!!data.preserve,sourceFolder,asContext,contextIds:references?.map(x=>x.id)})
    }
    const files=asContext&&isPicker&&!sourceFolder?await execute({}):await ask(ctx,{title:target?'替换素材':asContext?'添加到上下文':'导入工程',
      subtitle:description,body:`<div class="pm-apply-items">${items.map(x=>`<span>${E(sourceFolder?join(x.path,x.name):x.name)} · ${formatSize(x.size)}</span>`).join('')}</div>
      ${target?'':`<label>目标目录<input name="dir" value="${E(dir)}" required></label>`}
      ${target||sourceFolder?'':'<label class="pm-inline"><input type="checkbox" name="preserve">保留素材库目录结构</label>'}`,
      submit:execute,confirm:target?'确认替换':asContext?'添加到上下文':'导入'})
    if(!files?.length||!active())return
    if(isPicker){picker.finish(files);return}
    selected.clear()
    if(asContext)await compose(ctx,files)
    else{ctx.toast('已导入 '+files.length+' 个素材，编译后可在作品中引用','success');await reload()}
  }
  function download(items,folder=false){
    if(!items.length||items.length>500)throw new Error('每次可下载 1–500 项，请缩小选择范围')
    const zip=folder||items.length>1
    if(zip&&items.reduce((n,x)=>n+x.size,0)>128*1048576)throw new Error('打包下载最多 128 MB，请分批或逐个下载')
    const a=document.createElement('a')
    a.download=zip?'playcraft-assets.zip':items[0].name
    a.href=zip?ctx.api('media/zip?'+items.map(x=>'id='+x.id).join('&')):url(ctx,items[0],true)
    a.click()
  }
  async function run(action,item,element){
    if(action==='cancel')return picker.finish([])
    if(action==='refresh')return reload()
    if(!db||!active())return
    const chosen=item?[item]:current()
    if(action==='reset')return clearFilters()
    if(action==='upload')return upload()
    if(action==='contribute')return uploaded(await contributeAssets(ctx,{path:path||''}))
    if(action==='defaults'){await request(ctx,'folders',{defaults:true});ctx.toast('默认目录已创建','success');await reload();return}
    if(action==='tasks'||action.startsWith('studio-')||action==='process'){
      const kind=action==='tasks'?'tasks':action==='process'?mediaKind(chosen[0]):action.slice(7)
      await openStudio(ctx,{kind,items:action==='process'?chosen:[],path:path||'',host:!isPicker?q('.pm-library'):null,signal:lifetime.signal})
      return reload()
    }
    if(action==='show-tree'){q('.pm-sidebar').classList.toggle('pm-show');return}
    if(action==='filters'){
      const expanded=q('.pm-filters').classList.toggle('pm-expanded')
      element.classList.toggle('pm-on',expanded)
      q('[data-filter=type]').hidden=!expanded&&!filters.type
      q('[data-filter=subcategory]').hidden=!expanded&&!filters.category&&!filters.subcategory
      return
    }
    if(action==='toggle-tree'){if(collapsed.size)collapsed.clear();else for(const p of db.folders)if(!p.includes('/'))collapsed.add(p);return render()}
    if(action==='category'){filters.category=element.dataset.category;filters.subcategory='';filtersUI();return render(true)}
    if(action==='team'){clearFilters();return reload()}
    if(action==='page'){page=Number(element.dataset.page);q('.pm-content').scrollTop=0;return render()}
    if(action==='toggle'||action==='folder'){
      const p=element.closest('[data-path]').dataset.path
      if(action==='toggle'){if(collapsed.has(p))collapsed.delete(p);else collapsed.add(p);return render()}
      path=p==='*'?null:p;q('.pm-sidebar').classList.remove('pm-show');return render(true)
    }
    if(action==='preview-package'){
      const {previewPackage}=await import('./media/bundle.js')
      return previewPackage(ctx,db,path)
    }
    if(action==='import-folder'||action==='download-folder'||action==='compose-package'){
      if(!path)return
      const items=db.items.filter(x=>inside(x.path,path))
      if(action==='download-folder')return download(items,true)
      if(items.length>500)throw new Error('每次最多可导入 500 个素材，请选择较小的子目录')
      return apply(items,action==='compose-package',path)
    }
    if(action.endsWith('-folder'))return folderAction(action)
    if(action==='next'||action==='prev'){page+=action==='next'?1:-1;q('.pm-content').scrollTop=0;return render()}
    if(action==='grid'||action==='list'){
      list=action==='list'
      for(const b of el.querySelectorAll('.pm-segment button'))b.classList.toggle('pm-on',b.dataset.act===action)
      return render()
    }
    if(action==='select'||action==='open'&&isPicker)return toggle(item.id)
    if(action==='open'||action==='preview'){
      const kind=mediaKind(item)
      return preview(ctx,item,{actions:(['image','audio','video'].includes(kind)?btn('process','sliders-horizontal','处理'):'')+
        btn('edit','pencil','编辑素材')+btn(isPicker?'select':'import',isPicker?'plus':'folder-down',isPicker?'选择':'导入工程','pm-primary'),
        onAction:a=>safe(a,item)})
    }
    if(action==='all'){
      const remove=visible.every(x=>selected.has(x.id))
      for(const x of visible)if(remove)selected.delete(x.id);else selected.add(x.id)
      return selection()
    }
    if(action==='clear'){selected.clear();return selection()}
    if(action==='edit')return edit(item)
    if(!chosen.length)return
    if(action==='move')return move(chosen)
    if(action==='delete'){
      const result=await ask(ctx,{title:'删除素材',danger:true,body:`<p>确定删除${chosen.length===1?'素材「'+E(chosen[0].name)+'」':chosen.length+' 个素材'}吗？此操作不可撤销。已复制到工程中的文件不受影响。</p>`,confirm:'删除',submit:()=>request(ctx,'remove',{ids:chosen.map(x=>x.id),confirmed:true})})
      if(result){selected.clear();await reload()}
    }
    if(action==='download')return download(chosen)
    if(action==='import'||action==='compose')return apply(chosen,action==='compose'||picker.mode==='context')
  }
  async function safe(...args){try{await run(...args)}catch(e){(picker.error||((err)=>ctx.toast(err.message,'error')))(e)}}
  layout()
  el.onclick=e=>{
    const element=e.target.closest('[data-act]')
    if(!element)return
    const id=element.closest('[data-id]')?.dataset.id
    const item=id?db?.items.find(x=>x.id===id):undefined
    safe(element.dataset.act,item,element)
  }
  el.oninput=e=>{
    const key=e.target.dataset.filter
    if(!key||!db)return
    filters[key]=e.target.value
    if(key==='category'){filters.subcategory='';filtersUI()}
    if(key==='visibility'){selected.clear();path=null}
    render(true)
  }
  el.onkeydown=e=>{
    if(!db||e.isComposing||e.target.closest('input,select,textarea,[contenteditable]'))return
    if(e.key==='/'){e.preventDefault();q('[data-filter=search]').focus()}
    if(multiple&&(e.ctrlKey||e.metaKey)&&e.key==='a'){e.preventDefault();safe('all')}
    if(e.key==='Delete'&&!isPicker&&selected.size){e.preventDefault();safe('delete')}
  }
  el.ondragstart=e=>{
    const card=e.target.closest('[data-id]'),folder=e.target.closest('[data-path]')
    if(!card&&!folder)return
    drag=card?{items:selected.has(card.dataset.id)?current():db.items.filter(x=>x.id===card.dataset.id)}:{path:folder.dataset.path}
    e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',card?.dataset.id||drag.path)
  }
  const endDrag=()=>{drag=null;dropDepth=0;q('.pm-drag').hidden=true;el.querySelectorAll('.pm-over').forEach(x=>x.classList.remove('pm-over'))}
  el.ondragend=endDrag
  el.ondragenter=e=>{if(!drag&&e.dataTransfer.types.includes('Files')){e.preventDefault();dropDepth++;q('.pm-drag').hidden=false}}
  el.ondragleave=e=>{if(!drag&&--dropDepth<=0)endDrag();e.target.closest('[data-path]')?.classList.remove('pm-over')}
  el.ondragover=e=>{
    if(!db)return
    e.preventDefault()
    const folder=e.target.closest('[data-path]')
    if(folder&&drag&&folder.dataset.path!=='*'){folder.classList.add('pm-over');e.dataTransfer.dropEffect='move'}
    else if(!drag)e.dataTransfer.dropEffect='copy'
  }
  el.ondrop=async e=>{
    e.preventDefault()
    const source=drag,target=e.target.closest('[data-path]')?.dataset.path
    endDrag()
    if(!db)return
    try{
      if(!source&&e.dataTransfer.types.includes('Files'))return await upload(readDrop(e.dataTransfer))
      if(!source||target===undefined||target==='*')return
      if(source.items)await move(source.items,target)
      else if(source.path){const result=await request(ctx,'move-folder',{from:source.path,to:join(target,baseName(source.path))});path=result.path;await reload()}
    }catch(err){ctx.toast(err.message,'error')}
  }
  const detail=now()
  reload().then(()=>{
    if(!active()||!db)return
    if(detail.action==='upload')safe('upload')
    else if(detail.studio&&Object.hasOwn(modes,detail.studio))safe('studio-'+detail.studio)
  })
  return {destroy(){disposed=true;lifetime.abort();for(const name of ['click','input','keydown','dragstart','dragenter','dragleave','dragend','dragover','drop'])el['on'+name]=null;el.replaceChildren()}}
}
export async function pickAssets(ctx,config={}){
  ctx=scope(ctx)
  const mode=config.mode||'import',target=config.target
  if(mode==='replace'&&!target)throw new Error('请先选择需要替换的工程文件')
  const etag=target?(await request(ctx,'project-file?info&path='+encodeURIComponent(target))).etag:undefined
  let view
  const d=dialog(ctx,{title:'素材库',body:'<div class="pm-picker-root"></div>',width:1280,className:'pm-picker-dialog',destroy:()=>view?.destroy()})
  view=library(d.el.querySelector('.pm-picker-root'),ctx,{...config,mode,etag,finish:d.close,error:d.error})
  return (await d.result)||[]
}
export function mount(el,ctx){
  ctx=scope(ctx)
  return ctx.view==='aigc'?mountTasks(el,ctx,{openStudio}):library(el,ctx)
}
