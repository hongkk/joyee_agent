import { bytes, fmt, duration, searchMatch, prefs, remember, downloadZip, unique, coverURL } from './ui.js'
import { localShares } from './shares.js'
import { remixActions } from './remix-actions.js'
import { chooseRange } from './date-range.js'

const statuses={queued:'排队中',running:'构建中',success:'成功',failed:'失败',cancelled:'已取消'}
const times={'':'全部时间',today:'今天',yesterday:'昨天',week:'最近 7 天',month:'最近 30 天',current:'本月',custom:'自定义区间'}
const columns={creative:'创意名称',id:'构建 ID',project:'模板',remix:'Remix',platform:'平台',format:'格式',status:'状态',
  size:'大小',warnings:'警告',source:'源码版本',submitter:'提交人',createdAt:'创建时间',duration:'耗时'}
const defaults=['creative','project','remix','platform','format','status','size','warnings','submitter','createdAt','duration']
const initialFilters=()=>({search:'',name:'',time:'',start:'',end:'',status:'',platform:'',project:'',branch:'',submitter:'',source:''})
const groupPageSize=10
// A cache miss starts a real browser on the server. Don't occupy every HTTP
// connection while thumbnails render, or downloads can stall behind them.
function gridCovers(signal){
  const images=new Map(),slots=new Map(),pending=new Set()
  let active=0
  function next(){
    while(active<2&&pending.size&&!signal.aborted){
      const url=pending.values().next().value
      pending.delete(url)
      if(images.has(url)||!slots.has(url))continue
      const image=new Image()
      images.set(url,image)
      image.decoding='async'
      image.alt=''
      active++
      image.onload=image.onerror=()=>{
        image.onload=image.onerror=null
        active--
        const slot=slots.get(url)
        if(slot&&image.naturalWidth)slot.append(image)
        else if(!slot)images.delete(url)
        next()
      }
      image.src=url
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const url=target.dataset.thumbnail
      if(slots.get(url)!==target)continue
      if(isIntersecting)pending.add(url)
      else pending.delete(url)
    }
    next()
  },{rootMargin:'120px'})
  const clear=()=>{observer.disconnect();slots.clear();pending.clear()}
  signal.addEventListener('abort',()=>{clear();images.clear()},{once:true})
  return area=>{
    clear()
    for(const slot of area.querySelectorAll('[data-thumbnail]')){
      const url=slot.dataset.thumbnail,image=images.get(url)
      slots.set(url,slot)
      if(image?.complete&&image.naturalWidth)slot.append(image)
      else if(!image)observer.observe(slot)
    }
    for(const [url,image] of images)if(!slots.has(url)&&image.complete)images.delete(url)
  }
}
// Keep failed variants visible alongside the successful files of a partial job.
export function buildParts(job,channels) {
  const parts=[...(job.artifacts||[]),...(job.failures||[])]
  const fallback=(job.settings?.channels||[]).map(id=>({channel:id,id,format:channels.find(c=>c.id===id)?.format}))
  return (parts.length ? parts : fallback).map(file=>{
    const channel=file.channel||file.id.split('-')[0]
    const status=file.error?'failed':job.status
    return {job,file,status,channel,key:job.id+':'+file.id,done:status==='success'&&!!file.filename}
  })
}
function dateRange(filters) {
  if(!filters.time) return [0,Infinity]
  const now=new Date()
  now.setHours(0,0,0,0)
  const at=days=>{const date=new Date(now); date.setDate(now.getDate()+days);return date.getTime()}
  const custom=(d,offset)=>{ const value=new Date(d+'T00:00:00');value.setDate(value.getDate()+offset);return value.getTime()}
  switch(filters.time) {
    case 'yesterday':return [at(-1),at(0)]
    case 'week':return [at(-6),at(1)]
    case 'month':return [at(-29),at(1)]
    case 'current':return [new Date(now.getFullYear(),now.getMonth(),1).getTime(),at(1)]
    case 'custom':return [filters.start?custom(filters.start,0):0,filters.end?custom(filters.end,1):Infinity]
    default:return [at(0),at(1)]
  }
}

export function playables(ui) {
  const {el,ctx,h,icon,q,button,tool,link,heading,select,viewSwitch,search,empty,tag,cover,open,library,
    loadLibrary,row,alive,dialog,on,register,chooseColumns}=ui
  const shares = localShares(ui)
  const remix = remixActions(ui,paint)
  const loadCovers=gridCovers(ui.signal)
  let channels=[], selected=new Set(), items=[], limit=groupPageSize, expanded=new Set(), firstPass=true, scope='mine'
  let view=prefs('playables-layout','table')==='grid'?'grid':'table'
  let shown=prefs('playables-columns',defaults).filter(k=>Object.hasOwn(columns,k))
  if(!shown.length)shown=defaults
  const filters=initialFilters()
  if(ctx.detail?.projectId) filters.project=ctx.detail.projectId
  const platform=id=>channels.find(c=>c.id===id)?.name||id
  function collect() {
    items=[]
    for(const job of ctx.data.jobs) {
      if(job.mode!=='export') continue
      const p=row(job.projectId)
      if(!p) continue
      for(const part of buildParts(job,channels))items.push({...part,p})
    }
    items.sort((a,b)=>b.job.created-a.job.created)
  }
  const visible=()=>{
    const [start,end]=dateRange(filters)
    return items.filter(({p,job,file,channel,status})=>
      (!filters.search||searchMatch([p.name,p.template,p.branch,job.id,file.filename,job.settings.version,job.settings.buildName,platform(channel)].join(' '),filters.search))
      && (!filters.name||searchMatch([job.settings.buildName,p.name,file.filename].join(' '),filters.name))
      && (scope!=='team'||p.visibility==='team')
      && (!filters.status||status===filters.status||(filters.status==='running'&&status==='queued'))
      && (!filters.platform||channel===filters.platform)
      && (!filters.project||p.id===filters.project)
      && (!filters.branch||p.branch===filters.branch)
      && (!filters.source||(filters.source==='main'?!p.sourceId:!!p.sourceId))
      && (!filters.submitter||filters.submitter==='me')
      && job.created>=start && job.created<end)
  }
  const picked=()=>shownItems().filter(item=>selected.has(item.key)&&item.done).map(({p,job,file})=>
    ({projectId:p.id,jobId:job.id,channel:file.id}))
  const byKey=key=>items.find(item=>item.key===key)
  const busy=j=>j.status==='running'||j.status==='queued'
  const status=j=>tag(statuses[j.status]||j.status,'pg-status-'+j.status)
  const summary=group=>group.filter(i=>i.done).length+'/'+group.length+' 完成'
  const downloadURL=item=>'/api/jobs/'+item.job.id+'/download/'+item.file.id
  const perItem=item=>{
    const {key,job,done}=item
    return `<div class="pg-row pg-result-actions">
      ${done?tool('preview','预览','play',key)+`<a class="pg-btn pg-icon" title="下载" aria-label="下载" href="${h(downloadURL(item))}" download>${icon('download')}</a>`:
        busy(job)?tool('cancel','取消构建','square',key):tool('retry','重试','rotate-cw',key)}
      ${tool('details','详情','ellipsis-vertical',key)}
    </div>`
  }
  const checkbox=item=>`<input type="checkbox" title="选择" aria-label="${h('选择 '+(item.job.settings.buildName||item.p.name)+' '+platform(item.channel))}"
     data-select="${h(item.key)}" ${item.done?'':'disabled'} ${selected.has(item.key)?'checked':''}>`
  function groupRows(rows){
    const groups=new Map()
    for(const item of rows){
      if(!groups.has(item.job.id))groups.set(item.job.id,[])
      groups.get(item.job.id).push(item)
    }
    return [...groups.values()]
  }
  function table(slice) {
    const available=slice.filter(item=>item.done), all=available.length&&available.every(item=>selected.has(item.key))
    const printRow=values=>shown.map(k=>{
      const value=values[k]??''
      const title=typeof value==='string'&&!value.includes('<')?` title="${value}"`:''
      return `<td data-column="${k}"${title}>${value}</td>`
    }).join('')
    const size={creative:275,id:140,project:224,remix:175,platform:120,format:100,status:140,
      size:160,warnings:100,source:115,submitter:120,createdAt:180,duration:80}
    // Keep the selection and sticky action columns fixed. With auto table
    // layout Chromium otherwise gives them most of a wide screen's extra room.
    const sum=shown.reduce((total,k)=>total+size[k],0)
    const width=k=>`max(${size[k]*.88}px,calc(${100*size[k]/sum}cqw - ${148*size[k]/sum}px))`
    return `<div class="pg-table-wrap pg-build-wrap"><table class="pg-table pg-build-table" style="min-width:${148+Math.ceil(sum*.88)}px">
      <thead><tr><th style="width:68px"><input type="checkbox" aria-label="全选当前列表" data-all ${all?'checked':''} ${available.length?'':'disabled'}></th>
      ${shown.map(k=>`<th style="width:${width(k)}">${columns[k]}</th>`).join('')}<th style="width:80px">操作</th></tr></thead>
      <tbody>${groupRows(slice).map(group=>{
        const {p,job:j,key}=group[0]
        const isOpen=expanded.has(j.id)
        const allowed=group.some(i=>i.done)
        const checked=allowed&&group.every(i=>!i.done||selected.has(i.key))
        const names=unique(group.map(i=>i.channel))
        const failed=group.filter(i=>i.status==='failed').length
        const groupStatus=j.partial?summary(group):
          j.status==='success'?'全部完成':statuses[j.status]
        const columns={
          creative:`<button type="button" class="pg-group-title" data-pg="expand" data-key="${j.id}" aria-expanded="${isOpen}"><b>${h(j.settings.buildName||p.name)}</b>
          <span>（${names.length} 个渠道）</span></button>`,
          id:h(j.id),status:tag(groupStatus),
          submitter:'我',createdAt:fmt(j.created),
        }
        const header=`<tr class="pg-build-header">
          <td><div class="pg-row"><input type="checkbox" aria-label="选择本组构建 · ${h(j.settings.buildName||p.name)}" data-group="${j.id}" ${checked?'checked':''}
          ${allowed?'':'disabled'}>${tool('expand',isOpen?'收起本组构建':'展开本组构建',isOpen?'chevron-down':'chevron-right',j.id)}</div></td>
          ${printRow(columns)}<td>${failed?tool('retry-failed','重跑失败','refresh-cw',key,'pg-negative'):''}</td></tr>`
        if(!isOpen)return header
        return header+group.map(item=>{
          const f=item.file
          const part={
            creative:button('details',f.channel||f.id,null,item.key,'pg-plain'),id:h(j.id),project:h(p.template),
            remix:p.sourceId?h(p.name):'—',platform:tag(platform(item.channel))+(f.redirectVersion&&f.redirectVersion!=='FULL'?tag(f.redirectVersion):''),
            format:tag(f.format?.toUpperCase()||'—'),status:item.done?
              `<span class="pg-positive" title="成功">${icon('circle-check',17)}</span>`:status(item),
            size:f.bytes?bytes(f.bytes):'—', warnings:j.report?.warnings?.length||'—',
            source:h(j.sourceHash?.slice(0,8)||'—'),submitter:'我',createdAt:fmt(j.created),
            duration:duration((j.ended||Date.now())-j.started),
          }
          return `<tr class="pg-build-file"><td>${checkbox(item)}</td>${printRow(part)}<td>${tool('details','详情','ellipsis-vertical',item.key)}</td></tr>`
        }).join('')
      }).join('')}</tbody></table></div>`
  }
  const shownItems=(rows=visible())=>groupRows(rows).slice(0,limit).flat()
  function resetPage(){
    limit=groupPageSize
    expanded.clear()
    firstPass=true
  }
  function grid(slice) {
    return `<div class="pg-build-grid">${groupRows(slice).map(group=>{
      const first=group[0],{p,job:j,key,done}=first
      return `<article class="pg-build-card"><button type="button" data-pg="${done?'preview':'details'}"
        data-key="${h(key)}" class="pg-build-cover" title="${done?'预览':'详情'}">${done?
          `<span class="pg-cover" data-kind="${h(p.kind)}" data-thumbnail="${h(coverURL(p.id,j.id,first.file.id))}">${icon('gamepad-2',32)}</span>`:
          cover(p,null,first.file.id)}
        ${j.partial?tag(summary(group)):status(j)}</button>
        <div class="pg-line"><div class="pg-grow"><h3>${h(j.settings.buildName||p.name)}</h3><small>${fmt(j.created)}</small></div>
          ${button('expand',unique(group.map(i=>i.channel)).length+' 个渠道',expanded.has(j.id)?'chevron-up':'chevron-down',j.id)}
        </div>
        ${(expanded.has(j.id)?group:group.slice(0,1)).map(item=>`<div class="pg-line">${checkbox(item)}
          <span class="pg-grow">${h(platform(item.channel))} ${h(item.file.redirectVersion||'')}</span>
          ${item.file.bytes?`<small>${bytes(item.file.bytes)}</small>`:status(item)}${perItem(item)}</div>`).join('')}
      </article>`
    }).join('')}</div>`
  }
  function results() {
    const area=q('.pg-builds')
    if(!area)return
    const scrollLeft=area.querySelector('.pg-build-wrap')?.scrollLeft||0
    const all=visible(),slice=shownItems(all)
    if(firstPass&&slice.length){expanded.add(slice[0].job.id);firstPass=false}
    // A collapsed group is still in scope. Filtered or not-yet-loaded groups
    // must never be silently included in a download or share.
    const available=slice.filter(i=>i.done)
    selected=new Set(available.filter(i=>selected.has(i.key)).map(i=>i.key))
    const finished=all.filter(i=>i.done).length, running=all.filter(i=>busy(i.job)).length
    const failed=all.filter(i=>i.status==='failed').length
    const rate=all.length?Math.round(finished/all.length*100):0
    const part=(n)=>all.length?100*n/all.length:0
    q('.pg-stats').innerHTML=`<div class="pg-build-summary">
      <div><div>总构建数</div><strong>${all.length}</strong> <b>${rate}% 成功率</b></div>
      <div class="pg-donut"><span style="--success:${part(finished)}%;--running:${part(finished+running)}%;--failed:${part(finished+running+failed)}%"></span>
      <small>${finished} 成功 · ${running} 进行中 · ${failed} 失败</small></div>
      ${icon('package',72)}</div>${[['success','成功','circle-check',finished],['running','构建中','loader-circle',running],
        ['failed','失败','circle-x',failed]].map(([status,label,glyph,n])=>
        `<button type="button" class="pg-build-count pg-count-${status}" data-pg="stats" data-key="${status}">
          <span>${icon(glyph,14)} ${label}</span><strong>${n}</strong>${icon(glyph,48)}</button>`).join('')}`
    q('.pg-multi').innerHTML=selected.size?`${button('clear-selection','取消选择','x')}
      ${button('share','创建分享','share-2','','pg-outlined')}
      ${button('zip','下载选中 ('+selected.size+')','download','','pg-primary')}`:
      ''
    const more=slice.length<all.length
    area.classList.toggle('pg-more-builds',more&&view==='table')
    area.innerHTML = !all.length ? empty('package-open','未找到构建记录',
      items.length?'尝试其他搜索条件':'在交付面板中选择渠道并生成广告包。',
      items.length?button('reset','清除筛选','rotate-ccw','','pg-outlined'):button('new','创建构建','plus','','pg-primary'))
      : (view==='grid'?grid(slice):table(slice))+
      (more?`<div class="pg-centered">${button('more','加载更多','','','pg-outlined')}</div>`:'')
    loadCovers(area)
    const scroller=area.querySelector('.pg-build-wrap')
    if(scroller){
      scroller.scrollLeft=scrollLeft
      const allBox=scroller.querySelector('[data-all]')
      allBox.indeterminate=selected.size>0&&selected.size<available.length
      const partial=new Set(available.filter(i=>selected.has(i.key)).map(i=>i.job.id))
      for(const node of scroller.querySelectorAll('[data-group]')){
        node.indeterminate=!node.checked&&partial.has(node.dataset.group)
      }
    }
  }
  function paint() {
    if(!alive())return
    collect()
    const scopes=`<div class="pg-segment pg-build-scope">${button('scope','我的构建','user','mine',scope==='mine'?'is-active':'')}
      ${button('scope','团队构建','users','team',scope==='team'?'is-active':'')}</div>`
    const templateOptions=[['','全部模板'],...library.items.map(p=>[p.id,p.name])]
    el.innerHTML=`<div class="pg-screen pg-playables">
      ${heading('我的 Playables',scope==='mine'?'查看和管理由我提交的构建产物':'查看当前工作区内团队可见工程的构建产物',
        scopes+button('shares','我的分享','share-2','','pg-outlined')+button('refresh','刷新状态','refresh-cw','','pg-outlined'))}
      <div class="pg-stats"></div>
      <div class="pg-filters">${search('搜索项目或场景...',filters.search)}
        <input class="pg-field" data-filter="name" value="${h(filters.name)}" placeholder="按名称搜索" aria-label="按名称搜索">
        ${select('project','模板',templateOptions,filters.project)}
        ${select('source','按 Remix',{'':'全部',main:'仅模板',remix:'仅 Remix'},filters.source)}
        ${select('status','状态筛选',{'':'全部状态',...statuses},filters.status)}
        ${select('platform','渠道',[['','全部渠道'],...channels.map(c=>[c.id,c.name])],filters.platform)}
        <label class="pg-time-filter">${icon('calendar-days',14)}${select('time','时间',times,filters.time)}</label>
        ${filters.time==='custom'?`<div class="pg-row">
          ${button('range',filters.start+' — '+filters.end,'calendar-days','','pg-outlined')}
          ${tool('clear-range','清除日期','x')}</div>`:''}
        ${scope==='team'?select('submitter','构建人',{'':'全部构建人',me:'我'},filters.submitter)
          +select('branch','按分支',[['','全部分支'],...unique(library.items.map(p=>p.branch))],filters.branch):''}
        <div class="pg-row">${viewSwitch(view,false)}${view==='table'?tool('columns','显示列','columns-3','','pg-outlined'):''}</div>
      </div>
      <div class="pg-toolbar pg-multi"></div>
      <div class="pg-builds"></div>${ui.footer()}</div>`
    results()
  }
  async function retry(key, scope='one') {
    const {p,job,channel}=byKey(key)
    if(!job.hasSource){
      const copy=await ctx.confirm('此记录未保存源码快照。要复制配置，改用当前版本生成吗？','历史版本不可用')
      if(copy)return open(p.id,'export',{jobId:job.id,configure:true})
      return
    }
    const target=scope==='one'?platform(channel):scope==='failed'?'失败渠道':'本组全部渠道'
    const accepted=await ctx.confirm('将按构建 '+job.id+' 的历史源码和配置重跑'+target+'的全部已选版本。当前工程的源码、预览和设置保持不变。','重新构建')
    if(!accepted)return
    const created=await ui.request('rerun',{jobId:job.id,channel:scope==='one'?channel:undefined,failedOnly:scope==='failed'},p.id)
    await ctx.refresh()
    ctx.toast('构建已入队 · '+created.id,'success')
    if(alive())paint()
  }
  function details(key) {
    const item=byKey(key)
    const {p,job:j,file:f,channel,done}=item
    const fields={
      '构建 ID':j.id,'模板':p.template,'Remix':p.name,'分支':p.branch,'平台':platform(channel),
      '格式':f.format?.toUpperCase()||'—','版本':j.settings.version,'大小':f.bytes?bytes(f.bytes):'—',
      '创建时间':fmt(j.created),'状态':f.error?'渠道构建失败':j.stage,'构建耗时':duration((j.ended||Date.now())-j.started),
      ...(j.sourceJobId?{'重跑来源':j.sourceJobId}:{}),
      '源码摘要':j.sourceHash||'—','成品摘要':f.sha256||'—',
    }
    const box=dialog('构建详情',`<div class="pg-line"><h3>${h(p.name)}</h3>${status(item)}</div>
      ${f.error||j.error?`<p class="pg-negative pg-break">${h(f.error||j.error)}</p>`:''}
      <dl class="pg-facts">${Object.entries(fields).map(([label,value])=>`<dt>${label}</dt><dd>${h(value)}</dd>`).join('')}</dl>
      <div class="pg-toolbar">${done?
        button('preview','预览','play','','pg-primary')+link(downloadURL(item),'下载','download','pg-outlined')+
        link('/api/jobs/'+j.id+'/all.zip','下载本组','archive','pg-outlined')+button('save','保存为 Remix','git-fork') : ''}
        ${!busy(j)?button('retry','重跑此渠道','rotate-cw')+button('retry-all','重跑本组','repeat-2'):button('cancel-build','取消本组构建','square')}
        ${button('configure','复制配置','copy')}${button('delivery','交付详情','package')}
        ${link('/api/jobs/'+j.id+'/report','下载报告','file-text')}
      </div>`,650)
    box.click('delivery',()=>open(p.id,'export',{jobId:j.id}))
    box.click('save',()=>{box.close();remix.create(p.id,j.id)})
    box.click('configure',()=>open(p.id,'export',{jobId:j.id,configure:true}))
    box.click('retry',()=>{box.close();return retry(key)})
    box.click('retry-all',()=>{box.close();return retry(key,'group')})
    box.click('cancel-build',()=>{box.close();return cancel(key)})
    box.click('preview',()=>open(p.id,'preview',{jobId:j.id,channel:f.id}))
  }
  async function cancel(key) {
    const {job}=byKey(key)
    if(await ctx.confirm('确认取消此组正在进行的构建？','取消构建')){
      await ctx.request('/api/jobs/'+job.id+'/cancel',{});await ctx.refresh()
    }
  }
  function selectAll(checked) {
    for(const item of shownItems()) if(item.done) {
      if(checked)selected.add(item.key)
      else selected.delete(item.key)
    }
    results()
  }
  on('change','[data-select]',node=>{
    if(node.checked)selected.add(node.dataset.select)
    else selected.delete(node.dataset.select)
    results()
  })
  on('change','[data-group]',node=>{
    for(const item of shownItems().filter(item=>item.job.id===node.dataset.group&&item.done)){
      if(node.checked)selected.add(item.key)
      else selected.delete(item.key)
    }
    results()
  })
  on('change','[data-all]',node=>selectAll(node.checked))
  on('input','[data-filter=search],[data-filter=name]',node=>{filters[node.dataset.filter]=node.value;resetPage();results()})
  function applyRange(start='',end=''){
    Object.assign(filters,{time:start?'custom':'',start,end})
    resetPage()
    paint()
  }
  on('change','select[data-filter]',node=>{
    if(node.dataset.filter==='time'&&node.value==='custom'){
      node.value=filters.time
      return chooseRange(ui,filters,applyRange)
    }
    filters[node.dataset.filter]=node.value;resetPage()
    if(node.dataset.filter==='time'){filters.start=filters.end='';paint()}
    else results()
  })
  register({
    range:()=>chooseRange(ui,filters,applyRange),'clear-range':()=>applyRange(),
    'retry-failed':key=>retry(key,'failed'),
    scope:key=>{scope=key;filters.branch=filters.submitter='';selected.clear();resetPage();paint()},
    stats:key=>{filters.status=filters.status===key?'':key;resetPage();paint()},
    'clear-selection':()=>{selected.clear();results()},
    'select-all':()=>selectAll(true), reset:()=>{Object.assign(filters,initialFilters());resetPage();selected.clear();paint()},
    preview:key=>{const {p,job,file}=byKey(key);return open(p.id,'preview',{jobId:job.id,channel:file.id})},
    new:()=>ctx.open('export',{configure:true}), details, retry:key=>retry(key),
    cancel,
    columns:()=>chooseColumns(columns,shown,defaults,keys=>{shown=keys;remember('playables-columns',keys);results()}),
    view:key=>{view=key;remember('playables-layout',view);paint()},
    refresh:async()=>{await ctx.refresh();await loadLibrary();paint();ctx.toast('已刷新构建状态','success')},
    shares:()=>shares.list(), share:()=>shares.create(picked(),()=>{selected.clear();results()}),
    zip:()=>downloadZip(ctx,picked()),
    expand:id=>{if(expanded.has(id))expanded.delete(id);else expanded.add(id);results()},
    more:()=>{limit+=groupPageSize;results()},
  })
  return {
    async load(){
      const catalog=await Promise.all([loadLibrary(),ctx.request(ctx.api('delivery/catalog')).catch(()=>null)])
      channels=catalog[1]?.channels||ctx.data.channels
      paint()
      await shares.startup()
    },
    async state(){await loadLibrary();if(alive()){collect();results()}},
  }
}
