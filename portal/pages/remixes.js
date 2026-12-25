import { fmt, searchMatch, prefs, remember, unique, templateIcons } from './ui.js'
import { remixActions } from './remix-actions.js'
import { localShares } from './shares.js'

// Columns and defaults are from the original RemixListContent in 073ec8ca9f02d89f.js.
const columns = { name:'名称',visibility:'可见性',template:'模板',branch:'分支',creator:'创建者',
  stats:'统计',updatedAt:'更新时间',engine:'引擎',projectType:'项目类型',tags:'标签' }
const widths = { name:250,visibility:100,template:160,branch:130,creator:130,stats:140,updatedAt:140,
  engine:100,projectType:100,tags:140,actions:110 }
const defaults = Object.keys(columns).slice(0,7)
const templates = [
  ['jelly','果冻消除','Cocos · 三消','果冻棋盘、有限步数、目标计数与结束引导。'],
  ['moon','月港点灯','Cocos · 点灯引航','按提示交替点亮左右灯塔，连续点对六次送小船归港。点错可重试。'],
  ['starter','Cocos 空白模板','Cocos · 3.8.6','生成可编辑的 Cocos 工程，保留广告 SDK、构建配置与入口脚本。'],
]

export function remixes(ui) {
  const { el, ctx, q, h, icon, button, tool, select, search, heading, viewSwitch, empty, row, library, loadLibrary,
    request, open, cover, tag, dialog, submitRow, on, register, alive, chooseColumns } = ui
  const gallery = ctx.view === 'gallery'
  const pick = ctx.detail?.action === 'pick' || ctx.detail?.reference
  const shares = localShares(ui)
  const actions = remixActions(ui, paint)
  let view = prefs('remixes-layout','grid') === 'table' ? 'table' : 'grid'
  let shown = prefs('remixes-columns',defaults).filter(k=>Object.hasOwn(columns,k))
  if (!shown.length) shown = defaults
  const sizing = {...widths,...prefs('remixes-widths',{})}
  const filters = { search:'', type:'', engine:'', author:'', source:'', sandbox:'', gameplay:'',
    favorite:false, tags:[], logic:'or' }
  let selected = new Set(), batch = false, folder = 'all', collapsed = false, recommendedSearch='', recommendedKind=''
  const sizes = gallery ? [12,24,36,60,120] : [10,20,30,50,100]
  let size = prefs(ctx.view + '-size',sizes[1]), page = 1
  if (!sizes.includes(size)) size = sizes[1]
  const archived = () => folder === 'archived'
  const inScope = p => (gallery ? p.visibility === 'team' && !p.archived : p.archived === archived())
  const choices = () => library.items.filter(inScope)
  const visible = () => choices().filter(p =>
    (folder==='all' || archived() || (folder==='none' ? !p.folderId : p.folderId === folder))
    && (!filters.search || searchMatch([p.name,p.template,p.branch,p.description,p.gameplay,...p.tags].join(' '), filters.search))
    && (!filters.engine || p.engine === filters.engine)
    && (!filters.type || filters.type === p.projectType)
    && (!filters.author || filters.author === 'me')
    && (!filters.source || (filters.source === 'main' ? !p.sourceId : !!p.sourceId))
    && (!filters.sandbox || (filters.sandbox === 'running' ? p.busy : filters.sandbox === 'draft' ?
      !p.previewId && !p.busy : p.previewId && !p.busy))
    && (!filters.favorite || p.favorite)
    && (!filters.gameplay || p.gameplay === filters.gameplay)
    && (!filters.tags.length || (filters.logic === 'or' ? filters.tags.some(t=>p.tags.includes(t)) :
      filters.tags.every(t=>p.tags.includes(t))))
  ).sort((a,b)=>b.updated-a.updated)
  const folderTree = (parent=null, depth=0) => library.folders.filter(f=>f.parentId===parent)
    .flatMap(f=>[{...f,depth},...folderTree(f.id,depth+1)])
  const folderButtons = (key, label, glyph, count, depth=0, editable=false) =>
    `<div class="pg-folder-row ${folder===key?'is-active':''}" style="--pg-depth:${depth}">
      <button class="pg-folder" type="button" data-pg="folder" data-key="${h(key)}" title="${h(label)}">
      ${icon(glyph)}<span>${h(label)}</span><small>${count}</small></button>${editable?tool('folder-edit','目录操作','ellipsis',key):''}</div>`
  const sidebar = () => `<aside class="pg-folder-tree ${collapsed?'is-folded':''}">
    <div class="pg-line">${collapsed?'':button('folder-add','新建目录','plus')}
      ${tool('fold',collapsed?'展开目录':'收起目录',collapsed?'panel-left-open':'panel-left-close')}</div>
    ${collapsed?'':`${folderButtons('all','全部','folders',library.items.filter(p=>!p.archived).length)}
      ${folderButtons('none','未分类','folder',library.items.filter(p=>!p.archived && !p.folderId).length)}
      ${folderTree().map(f=>folderButtons(f.id,f.name,'folder',library.items.filter(p=>!p.archived && p.folderId===f.id).length,f.depth,true)).join('')}
      ${library.items.some(p=>p.archived) || archived() ? folderButtons('archived','已归档','archive',library.items.filter(p=>p.archived).length):''}`}</aside>`
  const galleryIntro = () => `<section class="pg-recommended">
    <div class="pg-line"><h2 title="本机模板">系统推荐</h2><div class="pg-spacer"></div>
      ${button('templates','更多','arrow-right','','pg-plain')}</div>
    <div class="pg-filters">${search('搜索名称...',recommendedSearch,'recommended')}
      <label class="pg-template-kind">${icon('list-filter',14)}
      ${select('recommendedKind','玩法',{'':'玩法',jelly:'三消',moon:'点灯引航',starter:'空白模板'},recommendedKind)}</label></div>
      <div class="pg-card-grid pg-six">${templates.map(([kind,name,hook]) => `<article class="pg-phone-card pg-template" data-template="${kind}">
      <button type="button" class="pg-card-face" data-pg="template" data-key="${kind}" title="${h(name)}">
        <span class="pg-cover" data-kind="${kind}">${templateIcons[kind] ?
          `<img src="${templateIcons[kind]}" alt="${h(name)}" data-cover>` : icon('boxes',44)}</span>
        <span class="pg-badge">${icon('sparkles',11)} 系统推荐</span><span class="pg-peek">${h(name)}</span>
      </button><div class="pg-drawer"><strong>${h(name)}</strong><small>${h(hook)}</small>
        ${button('template','从模板创建','git-fork',kind,'pg-primary')}</div>
      </article>`).join('')}</div><div data-no-templates hidden>${empty('search','没有符合筛选条件的内容','可调整搜索或玩法筛选，或清除筛选查看全部。')}</div>
      </section><div class="pg-rule"></div>`
  function recommended(){
    const empty=q('[data-no-templates]')
    if(!empty)return
    for(const node of el.querySelectorAll('[data-template]')){
      const template=templates.find(t=>t[0]===node.dataset.template)
      node.hidden=!!((recommendedKind && template[0]!==recommendedKind)||!searchMatch(template.join(' '),recommendedSearch))
    }
    empty.hidden=!!q('[data-template]:not([hidden])')
  }
  const batchButtons = () => !batch
    ? button('batch',gallery?'选择 Remix':'批量操作',gallery?null:'square-check','','pg-outlined')
    : `${button('batch',gallery?'退出选择':'取消批量操作','x','','pg-outlined')}
      ${selected.size ? button('apply-batch',gallery?`创建合集 (${selected.size})` :
        `${archived()?'恢复':'归档'} (${selected.size})`,gallery?'share-2':'archive','','pg-primary') : ''}`
  function paint() {
    if (!alive()) return
    const gameplays = unique(choices().map(p=>p.gameplay))
    el.innerHTML = `<div class="pg-screen ${gallery?'pg-gallery':'pg-remixes'}">
      ${gallery?heading('Remix 画廊','浏览团队中的 Remix 和 Playables',
        pick ? button('back-chat','返回对话','arrow-left','','pg-outlined') :
          button('shares','我的分享',null,'','pg-outlined')+batchButtons())+(!pick?galleryIntro():''):
        heading('我的 Remixes','创建 Remix 来尝试不同玩法，不会影响原模板',
          batchButtons()+button('import-project','导入外部项目','folder-input','','pg-outlined')+button('create','创建 Remix','plus','','pg-primary'))}
      ${gallery?`<h2>${pick?'选择引用的 Remix':'团队'}</h2>`:''}
      <div class="pg-filters">${search('搜索...',filters.search)}
        ${select('type','按项目类型',{'':'全部类型',internal:'内部项目',external:'外部项目'},filters.type)}
        ${select('engine','按引擎',['','PlayCanvas','Phaser','PixiJS','Three.js','Cocos','Babylon.js','LayaAir','Egret']
          .map(v=>[v,v||'全部引擎']),filters.engine)}
        ${gallery ? (gameplays.length ? select('gameplay','玩法',[['','全部玩法'],...gameplays],filters.gameplay):''):
          select('source','按类型',{'':'全部类型',main:'基础工程',remix:'我创建的 Remix'},filters.source)
          +select('sandbox','按沙箱状态',{'':'全部状态',running:'运行中',closed:'已关闭',draft:'草稿'},filters.sandbox)}
        ${select('author','按创建者',{'':'全部创建者',me:'我'},filters.author)}
        <div class="pg-segment pg-tag-toggle">
          ${button('tags',filters.tags.length?'标签 ('+filters.tags.length+')':'标签筛选','list-filter','',''+(filters.tags.length?' is-active':''))}
          ${button('logic','∪  OR','','or',filters.logic==='or'?'is-active':'')}
          ${button('logic','∩  AND','','and',filters.logic==='and'?'is-active':'')}
        </div>
        ${gallery&&!choices().length?'':tool('favorites','仅显示收藏','star','','pg-outlined'+(filters.favorite?' is-favorite':''))}
        <div class="pg-spacer"></div>${viewSwitch(view)}
      </div>
      <div class="pg-browse">${gallery?'':sidebar()}<div class="pg-results"></div></div>${ui.footer()}
      ${batch && gallery && selected.size ? `<div class="pg-selection"><b>已选 ${selected.size} 个 Remix</b>
        ${button('apply-batch',`创建合集 (${selected.size})`,'share-2','','pg-primary')}</div>`:''}
    </div>`
    recommended();results()
  }
  function checkbox(p) {
    if (!batch) return ''
    const unavailable = gallery ? !p.previewId : p.busy
    return `<input type="checkbox" class="pg-batch-check" data-id="${p.id}" aria-label="选择 ${h(p.name)}"
      ${selected.has(p.id)?'checked':''} ${unavailable?'disabled title="正在编辑或暂无可用预览"':''}>`
  }
  const primary = p => archived() ? button('archive','恢复','archive-restore',p.id,'pg-primary') :
    pick ? button('pick','引用','message-square-plus',p.id,'pg-primary') :
      gallery ? button('quick','Remix','git-fork',p.id,'pg-primary') : button('agent','编辑','pencil',p.id,'pg-primary')
  const card = p => `<article class="pg-phone-card ${selected.has(p.id)?'is-selected':''}">
    <button type="button" class="pg-card-face" data-pg="${batch?'toggle':'preview'}" data-key="${p.id}" title="${h(p.name)}">
      ${cover(p)}${p.busy?`<span class="pg-badge">运行中</span>`:p.visibility==='private'?`<span class="pg-badge">${icon('lock',11)} 私密</span>`:''}
      ${p.previewId?`<span class="pg-play-icon">${icon('play',21)}</span>`:''}<span class="pg-peek">${h(p.name)}</span>
    </button>${checkbox(p)}
    ${batch?'':tool('favorite',p.favorite?'取消收藏':'收藏','star',p.id,'pg-star'+(p.favorite?' is-favorite':''))}
    <div class="pg-drawer"><strong>${h(p.name)}</strong><small>${h(p.branch)} · ${fmt(p.updated)}</small>
      <div class="pg-row">${primary(p)}${tool('more','更多操作','ellipsis',p.id,'pg-outlined')}</div>
    </div></article>`
  function table(items) {
    return `<div class="pg-table-wrap"><table class="pg-table"><thead><tr>
      ${shown.map(k=>`<th style="width:${Number(sizing[k])}px;min-width:${Number(sizing[k])}px">
        ${h(columns[k])}<span data-resize="${k}" role="separator" title="拖动调整列宽"></span></th>`).join('')}
      <th>操作</th></tr></thead><tbody>${items.map(p=>{
        const value = {
          name: `<div class="pg-row">${checkbox(p)}<button type="button" class="pg-name" data-pg="preview" data-key="${p.id}">
            ${cover(p)}<b>${h(p.name)}</b></button></div>`,
          visibility:button('visibility',p.visibility==='team'?'团队':'私密',p.visibility==='team'?'users':'lock',p.id),
          template:h(p.template),branch:h(p.branch),creator:'我',stats:`${p.plays} 次播放 · ${p.views} 次浏览`,
          updatedAt:fmt(p.updated),engine:h(p.engine),projectType:p.projectType==='external'?'外部项目':'内部项目',
          tags:p.tags.map(t=>tag(t)).join('') || '—',
        }
        return `<tr>${shown.map(k=>`<td>${value[k]}</td>`).join('')}<td><div class="pg-row">
          ${primary(p)}${tool('more','更多操作','ellipsis-vertical',p.id)}</div></td></tr>`
      }).join('')}</tbody></table></div>`
  }
  function results() {
    const items = visible(), total = items.length
    const container = q('.pg-results')
    if (!container) return
    if (!total) {
      container.innerHTML = empty('git-branch',archived()?'没有已归档的 Remix':
        choices().length?'没有符合筛选条件的内容':'还没有 Remix',
        choices().length?'可调整搜索或玩法筛选，或清除筛选查看全部。':'创建一个新的 Remix 来开始你的实验吧',
        choices().length?button('clear','清除筛选','rotate-ccw','','pg-outlined'):button('create','创建第一个 Remix','plus','','pg-primary'))
      return
    }
    const pages = Math.ceil(total/size)
    page = Math.min(Math.max(1,page),pages)
    const from = (page-1)*size, slice = items.slice(from,from+size)
    container.innerHTML = (view==='grid' ?
      `<div class="pg-card-grid ${gallery?'pg-six':'pg-five'}">${slice.map(card).join('')}</div>` : table(slice)) +
      `<div class="pg-pagination"><span>显示 ${from+1}-${from+slice.length}，共 ${total} 条</span>
      <div class="pg-row">每页显示 ${select('size','每页显示',sizes,size)} 条</div>
      <div class="pg-row">${page>1?tool('page','上一页','chevron-left',page-1):''}
        <span>${page} / ${pages}</span>${page<pages?tool('page','下一页','chevron-right',page+1):''}</div></div>`
  }
  function template(kind) {
    const [_,name,engine,description] = templates.find(t=>t[0]===kind)
    const box = dialog('从模板创建',`<form class="pg-form"><h3>${name}</h3><span class="pg-note">${engine} · ${description}</span>
      <label>展示名字<input class="pg-field" name="name" required maxlength="40" autofocus placeholder="输入工程名称"></label>
      <label class="pg-check"><input type="checkbox" name="build" checked>创建后编译预览</label>
      ${submitRow('创建工程')}</form>`)
    box.submit(async data=>{
      await ctx.newProject({name:data.name,kind,build:!!data.build})
      box.close()
    })
  }
  function templatesAll() {
    const box = dialog('系统推荐 Remix', `<p class="pg-note">此处列出安装在本机的工程模板。</p>
      ${templates.map(([kind,name,hook,note])=>`<div class="pg-line">
        <div><h3>${name}</h3><small>${hook}</small><p>${note}</p></div>${button('template','从模板创建','git-fork',kind,'pg-outlined')}</div>`).join('')}`)
    box.click('template',kind=>{box.close();template(kind)})
  }
  function editFolder(action, id) {
    const f = library.folders.find(x=>x.id===id)
    const title = action==='delete'?'删除目录':action==='rename'?'重命名':id?'新建子目录':'新建目录'
    const box = dialog(title,`<form class="pg-form">${action==='delete'
      ?`<p>确定删除「${h(f.name)}」及子目录吗？其中的工程将保留在未分类中。</p>`
      :`<input name="name" required maxlength="40" class="pg-field" aria-label="目录名称" autofocus placeholder="输入目录名称"
        value="${action==='rename'?h(f.name):''}">`}${submitRow(action==='delete'?'删除':'确定')}</form>`,400)
    box.submit(async values=>{
      await request('folder',{action,name:values.name,id:action==='create'?undefined:id,parentId:action==='create'?id:undefined})
      box.close()
      if (action==='delete') folder='all'
      await loadLibrary(); paint()
    })
  }
  function folderMenu(id) {
    const f = library.folders.find(x=>x.id===id)
    const box = dialog(f.name,`<div class="pg-list">${button('new','新建子目录','folder-plus')}
      ${button('rename','重命名','pencil')}${button('remove','删除目录','trash-2','','pg-negative')}</div>`,320)
    for (const [key,action] of [['new','create'],['rename','rename'],['remove','delete']])
      box.click(key,()=>{box.close();editFolder(action,id)})
  }
  function move(id) {
    const p = row(id)
    const box = dialog('移动到',`<form class="pg-form">
      ${select('folder','移动到',[['','未分类'],...folderTree().map(f=>[f.id,'　'.repeat(f.depth)+f.name])],p.folderId||'')}
      ${submitRow('确定')}</form>`,380)
    box.submit(async data=>{await actions.update(p,{folderId:data.folder||null},'已移动到目录');box.close()})
  }
  function rename(id) {
    const p = row(id)
    const box = dialog('重命名 Remix',`<form class="pg-form">
      <label>新名称<input class="pg-field" required name="name" maxlength="40" autofocus value="${h(p.name)}"></label>
      ${submitRow('重命名')}</form>`,410)
    box.submit(async data=>{await actions.update(p,{name:data.name},'重命名成功');box.close()})
  }
  function visibility(id) {
    const p = row(id)
    const box = dialog('设置可见性',`<form class="pg-form">
      ${select('visibility','设置可见性',{team:'团队',private:'私密'},p.visibility)}
      <p class="pg-note">团队作品在本机画廊中显示。私密作品仅在我的 Remixes 中显示。</p>${submitRow()}</form>`,410)
    box.submit(async data=>{await actions.update(p,data,'可见性已更新');box.close()})
  }
  function more(id) {
    const p = row(id)
    const box = dialog(p.name,`<div class="pg-menu">
      ${button('details','详情','info')}${button('agent','打开编辑','pencil')}
      ${button('remix','复制 Remix','git-fork')}${button('compare','对比差异','git-compare-arrows')}
      ${button('pick','引用到对话','message-square-plus')}${button('rename','重命名','case-sensitive')}
      ${button('favorite',p.favorite?'取消收藏':'收藏','star')}${button('visibility','设置可见性','eye')}
      ${button('move','移动到','folder-input')}${button('archive',p.archived?'恢复':'归档','archive')}
    </div>`,410)
    for (const key of ['details','agent','remix','compare','pick','rename','favorite','visibility','move','archive'])
      box.click(key,()=>{box.close();return events[key](id)})
  }
  function chooseTags() {
    const tags = unique(choices().flatMap(p=>p.tags))
    const box = dialog('筛选标签',`<form class="pg-form">
      ${select('logic','标签匹配',{or:'满足任意标签',and:'满足全部标签'},filters.logic)}
      <div class="pg-column-chooser">${tags.map(name=>`<label class="pg-check"><input type="checkbox" name="tags"
        value="${h(name)}" ${filters.tags.includes(name)?'checked':''}>${h(name)}</label>`).join('')||
        '<p class="pg-note">在 Remix 详情中添加标签后即可筛选。</p>'}</div>
      ${submitRow('确定')}</form>`,420)
    box.submit((data,form)=>{filters.logic=data.logic; filters.tags=new FormData(form).getAll('tags');page=1;box.close();paint()})
  }
  async function archive(ids) {
    const restore = archived()
    const consent = await ctx.confirm(restore?`恢复选中的 ${ids.length} 个 Remix？`:
      `归档选中的 ${ids.length} 个 Remix？它们将从画廊隐藏，工程源码与构建记录会保留。`,
      restore?'恢复 Remix':'归档 Remix')
    if (!consent) return
    await request('archive',{ids,archived:!restore})
    selected.clear(); batch=false
    await loadLibrary(); paint()
    ctx.toast(restore?'已恢复':'已归档','success')
  }
  function toggle(id) {
    const p = row(id)
    if (!batch || (gallery ? !p.previewId : p.busy)) return
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    paint()
  }
  const events = {
    page:key=>{page=Number(key);results();q('.pg-filters').scrollIntoView({block:'start'})},
    view:key=>{view=key;remember('remixes-layout',key);paint()},
    columns:()=>chooseColumns(columns,shown,defaults,keys=>{shown=keys;remember('remixes-columns',keys);results()}),
    'back-chat':()=>ctx.open('agent'),
    'import-project':()=>ctx.open('project-new',{repo:true}),
    clear:()=>{Object.assign(filters,{search:'',type:'',engine:'',author:'',source:'',sandbox:'',gameplay:'',favorite:false,tags:[]});folder='all';page=1;paint()},
    favorites:()=>{filters.favorite=!filters.favorite;page=1;paint()},
    logic:key=>{filters.logic=key;page=1;paint()},
    favorite:id=>actions.update(row(id),{favorite:!row(id).favorite}),
    create:()=>actions.create(), quick:id=>actions.quick(id), remix:id=>actions.create(id), details:id=>actions.edit(id),
    preview:id=>actions.preview(id), pick:id=>actions.reference(id), compare:id=>actions.compare(id),
    agent:id=>open(id), archive:id=>archive([id]), shares:()=>shares.list(),
    fold:()=>{collapsed=!collapsed;paint()},
    folder:id=>{folder=id;page=1;selected.clear();paint()},
    'folder-add':()=>editFolder('create'), 'folder-edit':folderMenu,
    move,rename,visibility,more,tags:chooseTags,template,templates:templatesAll,
    batch:()=>{
      if(gallery&&!batch&&!choices().length)return ctx.toast('当前没有可供分享的团队作品。请先创建 Remix。','info')
      batch=!batch;selected.clear();paint()
    },
    toggle,
    'apply-batch':()=>{
      if (!gallery) return archive([...selected])
      const refs = [...selected].map(id=>{
        const j=ctx.data.jobs.find(x=>x.id===row(id).previewId)
        return {projectId:id,jobId:j?.id,channel:j?.previews?.[0]?.id||j?.artifacts?.[0]?.id}
      })
      shares.create(refs,()=>{batch=false;selected.clear();paint()})
    },
  }
  register(events)
  on('input','[data-filter=search]',n=>{filters.search=n.value;page=1;results()})
  on('input','[data-filter=recommended]',n=>{recommendedSearch=n.value;recommended()})
  on('change','.pg-batch-check',n=>toggle(n.dataset.id))
  on('change','select[data-filter]',node=>{
    if (node.dataset.filter==='recommendedKind') {recommendedKind=node.value;recommended();return}
    if (node.dataset.filter==='size') {size=Number(node.value);remember(ctx.view+'-size',size)}
    else filters[node.dataset.filter]=node.value
    page=1; results()
  })
  on('pointerdown','[data-resize]',(node,event)=>{
    event.preventDefault()
    node.setPointerCapture(event.pointerId)
    const header=node.parentElement, key=node.dataset.resize, initial=header.getBoundingClientRect().width
    node.onpointermove = e=>{
      const width = Math.min(550,Math.max(75,initial+e.clientX-event.clientX))
      sizing[key]=Math.round(width)
      header.style.width=header.style.minWidth=width+'px'
    }
    node.onlostpointercapture = ()=>{node.onpointermove=null;remember('remixes-widths',sizing)}
  })
  return {
    async load() {
      await loadLibrary()
      if (!alive()) return
      paint()
      if (ctx.detail?.action === 'save' || ctx.detail?.action === 'create')
        actions.create(ctx.project.id,ctx.detail?.jobId)
      if (ctx.detail?.id && row(ctx.detail.id)) actions.edit(ctx.detail.id)
      if(gallery&&!pick&&templates.some(t=>t[0]===ctx.detail?.template))template(ctx.detail.template)
      await shares.startup()
    },
    async state() { await loadLibrary(); if (alive()) results() },
  }
}
