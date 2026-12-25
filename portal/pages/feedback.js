import { base64, bytes, fmt, searchMatch, setHash } from './ui.js'

const categories = { bug:'缺陷', suggestion:'建议', question:'疑问', other:'其他' }
const statuses = { open:'待处理', in_progress:'处理中', resolved:'已解决', closed:'已关闭' }
const openStatus = t => ['open','in_progress'].includes(t.status)
const MB = 1024 * 1024

export function feedback(ui) {
  const { el, ctx, h, icon, q, button, tool, select, heading, empty, tag, dialog, submitRow, search,
    loading, request, register, on, link, alive } = ui
  const filters = {search:'',category:'',status:'',project:''}
  const projects = () => ctx.data.projects.map(p=>[p.id,p.name])
  const projectName = id => ctx.data.projects.find(p=>p.id===id)?.name || id
  let items=[], limit=20, ticket=null
  const badge = s => tag(statuses[s], 'pg-status-' + s)
  function list() {
    if (!alive()) return
    ticket=null
    el.innerHTML = `<div class="pg-screen pg-feedback">
      ${heading('我的反馈','提交问题或建议，保存在本机',button('new','提交反馈','plus','','pg-primary'))}
      <div class="pg-filters">
        ${icon('filter',16)}<b>我的反馈</b>
        ${items.length?`<span class="pg-note">共 ${items.length} 条 · ${items.filter(openStatus).length} 条进行中</span>`:''}
        <span class="pg-spacer"></span>
        ${items.length?search('搜索反馈…',filters.search)+select('project','关联项目',[['','全部项目'],...projects()],filters.project):''}
        ${select('category','分类',{'':'全部',...categories},filters.category)}
        ${select('status','状态',{'':'全部',...statuses},filters.status)}
      </div>
      <div class="pg-ticket-list"></div>
      ${ui.footer()}
    </div>`
    results()
  }
  function results() {
    const container=q('.pg-ticket-list')
    if (!container) return
    const found=items.filter(t=>(!filters.category||t.category===filters.category)
      && (!filters.status||t.status===filters.status)
      && (!filters.project||t.projectId===filters.project)
      && searchMatch([t.title,t.id,t.description,projectName(t.projectId)].join(' '),filters.search))
    if (!found.length) {
      container.innerHTML = items.length ? empty('messages-square','没有符合筛选条件的反馈',
        '可调整筛选条件，或清除筛选查看全部。',button('clear','清除筛选','rotate-ccw','','pg-outlined')) :
        empty('message-circle-more','还没有反馈','提交缺陷、建议或疑问，可在本机补充说明或导出给团队。',button('new','提交反馈','plus','','pg-primary'))
      return
    }
    container.innerHTML = found.slice(0,limit).map(t=>`<button type="button" class="pg-ticket" data-pg="thread" data-key="${t.id}">
      <div class="pg-row">${badge(t.status)}${tag(categories[t.category])}<h3>${h(t.title)}</h3>
      <span class="pg-spacer"></span><span class="pg-note">查看 →</span></div>
      <p>${h(t.description)}</p><div class="pg-row pg-note">${t.projectId?`<span>${h(projectName(t.projectId))}</span>`:''}
      <span>更新于 ${fmt(t.updated)}</span>${icon('message-circle',14)} ${t.comments}
      ${t.attachments?icon('paperclip',14)+' '+t.attachments:''}</div></button>`).join('') +
      `<div class="pg-pagination"><span>已显示 ${Math.min(limit,found.length)} / ${found.length} 条</span>
       ${found.length>limit?button('more','加载更多','chevron-down'):''}</div>`
  }
  const load = async () => {
    const data = await request('feedback')
    if (!alive()) return
    items=data.items
    const id = location.hash.match(/^#feedback\/([a-f0-9]{12})$/)?.[1]
    if (id) await thread(id); else list()
  }
  function create() {
    const box = dialog('提交反馈',`<form class="pg-form">
      <p class="pg-note">请尽量写清复现步骤、期望与实际结果，必要时附上截图。</p>
      <label>标题<input class="pg-field" placeholder="简要描述问题" name="title" required maxlength="120" autofocus></label>
      <label>分类${select('category','分类',categories,'bug')}</label>
      <label>详细描述<textarea class="pg-field" name="description" rows="5" required maxlength="12000"
        placeholder="请说明期望结果与实际现象，便于我们定位问题"></textarea></label>
      <div class="pg-pair">
        <label>关联项目 ID（可选）${select('projectId','关联项目',[['','不关联项目'],...projects()],ctx.project.id)}</label>
        <label>联系邮箱（可选）<input type="email" class="pg-field" maxlength="254" name="email" placeholder="仅随导出记录保存"></label>
      </div>
      <label class="pg-label">截图或附件</label>
      <input hidden type="file" multiple name="attachments" aria-label="添加附件"
        accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.log,.json,.zip,.mp4,.webm">
      <div class="pg-toolbar">${button('add','添加附件','paperclip','','pg-outlined')}<span class="pg-note">最多 5 个，单个 6 MB，合计 12 MB</span></div>
      <div class="pg-attachments"></div>
      <p class="pg-note">反馈和附件只保存在本机。你可以将反馈导出为 ZIP，自行交给支持团队。本机不会发邮件。</p>
      ${submitRow('提交')}</form>`,570)
    const files=[]
    const fileInput=box.q('[type=file]')
    const update = () => {
      box.q('.pg-attachments').innerHTML = files.map((file,i)=>`<div class="pg-line">
        <span class="pg-grow">${h(file.name)}</span><small>${bytes(file.size)}</small>${tool('remove','移除附件','x',i)}</div>`).join('')
    }
    const add = selection => {
      const next=[...files,...selection]
      if(next.length>5) throw new Error('最多上传 5 个附件')
      if(next.some(f=>!f.size||f.size>6*MB)) throw new Error('附件为空或大于 6 MB')
      if(next.reduce((n,f)=>n+f.size,0)>12*MB) throw new Error('附件合计最多 12 MB')
      files.splice(0,files.length,...next)
      update()
    }
    box.click('add',()=>fileInput.click())
    box.click('remove',i=>{files.splice(Number(i),1);update()})
    box.on('change','[type=file]',node=>{const selected=[...node.files];node.value='';add(selected)})
    box.on('paste','textarea',(node,event)=>{
      if (event.clipboardData?.files?.length) { event.preventDefault(); add([...event.clipboardData.files]) }
    })
    box.submit(async data=>{
      data.attachments=await Promise.all(files.map(async f=>({name:f.name,data:await base64(f)})))
      const result=await request('feedback',data)
      box.close()
      if (!alive()) return
      ctx.toast('反馈已保存到本机','success')
      await thread(result.id)
    })
  }
  function drawThread() {
    const t=ticket
    el.innerHTML=`<div class="pg-screen pg-feedback">
      <div class="pg-toolbar">${button('back','返回列表','arrow-left','','pg-plain')}<span class="pg-spacer"></span>
        ${link(ctx.api('pages/feedback/export?id='+t.id),'导出反馈','download','pg-outlined')}</div>
      <div class="pg-thread">
        <article><div class="pg-row">${badge(t.status)}${tag(categories[t.category])}</div><h2>${h(t.title)}</h2>
        <h3>问题描述</h3><p class="pg-break">${h(t.description)}</p>
        ${t.attachments.length ? `<h3>附件</h3><div class="pg-list">${t.attachments.map(f=>link(
          ctx.api('pages/feedback/file?id='+t.id+'&file='+f.id), f.name + ' · ' + bytes(f.size),'paperclip')).join('')}</div>`:''}
        <div class="pg-rule"></div><h3>对话</h3>
        ${t.comments.map(c=>`<div class="pg-comment"><b>我</b> <small>${fmt(c.created)}</small>
          <p class="pg-break">${h(c.text)}</p></div>`).join('')||'<p class="pg-note">暂无补充说明</p>'}
        ${t.status==='closed'?button('reopen','重新打开','rotate-ccw','','pg-outlined'):
          `<form class="pg-form" data-comment><textarea class="pg-field" name="comment" placeholder="补充说明或追问…"
          rows="3" required maxlength="6000"></textarea><div class="pg-toolbar"><p class="pg-note">发送后保存在本机</p>
          <span class="pg-spacer"></span><button class="pg-btn pg-primary" type="submit">${icon('send')}发送</button></div></form>`}
        </article>
        <aside><h3>工单信息</h3><dl class="pg-facts"><dt>编号</dt><dd>${t.id}</dd><dt>提交时间</dt><dd>${fmt(t.created)}</dd>
        ${t.projectId?`<dt>项目</dt><dd>${h(projectName(t.projectId))}</dd>`:''}
        ${t.email?`<dt>联系邮箱</dt><dd>${h(t.email)}</dd>`:''}</dl>
        <label>本机处理状态${select('ticketStatus','本机处理状态',statuses,t.status)}</label>
        <p class="pg-note">由你记录进度，不会同步到官方工单系统。</p></aside>
      </div></div>`
  }
  async function thread(id) {
    el.innerHTML=loading()
    try {
      const data=await request('feedback?id='+encodeURIComponent(id))
      if (!alive()) return
      ticket=data
      setHash('feedback/'+id)
      drawThread()
      el.scrollTop=0
    } catch (err) {
      if (alive()) el.innerHTML=empty('message-square-warning','加载失败',err.message,button('back','返回列表','arrow-left'))
    }
  }
  const changeStatus=async status=>{
    const updated=await request('feedback/update',{id:ticket.id,status})
    if (alive() && updated.id===ticket?.id) {
      const draft=q('[name=comment]')?.value
      ticket=updated;drawThread()
      if (draft && q('[name=comment]')) q('[name=comment]').value=draft
    }
  }
  register({new:create,thread,reload:load,more:()=>{limit+=20;results()},back:()=>{setHash('');return load()},
    reopen:()=>changeStatus('open'),
    clear:()=>{for(const key of Object.keys(filters))filters[key]='';list()},
  })
  on('input','[data-filter=search]',node=>{filters.search=node.value;limit=20;results()})
  on('change','.pg-filters select',node=>{filters[node.name]=node.value;limit=20;results()})
  on('change','[name=ticketStatus]',node=>changeStatus(node.value))
  on('submit','[data-comment]',async(form,event)=>{
    event.preventDefault()
    if (form.dataset.pending) return
    form.dataset.pending='true'
    const button=form.querySelector('button')
    button.disabled=true
    try {
      const updated=await request('feedback/update',{id:ticket.id,comment:new FormData(form).get('comment')})
      if (alive() && ticket?.id===updated.id) {
        ticket=updated;drawThread()
        q('[name=comment]')?.focus()
      }
    } finally {button.disabled=false;delete form.dataset.pending}
  })
  window.addEventListener('hashchange',()=>{load().catch(ui.error)},{signal:ui.signal})
  return {load}
}
