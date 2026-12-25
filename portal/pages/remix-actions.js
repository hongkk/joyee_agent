import { api, bytes, base64, fmt, currentLink, copyText, unique } from './ui.js'

// Same slug, local date and unique suffix as 525a3aab006031d4.js / module 873857.
export function generateAutoRemixName(baseName, options = {}) {
  const stem = baseName.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-').replace(/^-|-$/g, '') || 'remix'
  const now = options.now ?? new Date()
  const date = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}`
  const uuid = options.unique ?? (globalThis.crypto?.randomUUID?.().slice(0,8) || Date.now().toString(36).slice(-6))
  return `${stem}-${date}-${uuid}`
}

export function parseRemixNames(text) {
  const body = text.trim().replace(/^(?:请|帮我|新建|创建|生成|制作|做|为我)[^,，\n:：]{0,50}[:：]\s*/, '')
    .replace(/(?:^|\s)\d{1,2}[.、)）]\s*/g, '\n')
  const names = body.split(/[,，、;\n；]+/).flatMap(part => part.trim().split(/\s+/))
    .map(s => s.replace(/^(?:[-*]|["“‘'【])|[”"’'】。]$/g, '')).filter(Boolean)
  if (!names.length || names.length > 12) throw new Error('请提供 1 至 12 个 Remix 名称，用逗号、空格或换行分隔。')
  return names.map(name => ({ name, branch: generateAutoRemixName(name) }))
}

export const itemSummary = p => [
  `本机 Remix 参考「${p.name}」`, `模板 ${p.template} · ${p.branch} · ${p.engine}`,
  p.description, p.gameplay && '玩法 ' + p.gameplay, p.tags.length && '标签 ' + p.tags.join('、'),
].filter(Boolean).join('\n')

const tagsFrom = text => unique(text.split(/[,，、;\s；]+/).map(s => s.trim()))

export function remixActions(ui, redraw) {
  const { h, icon, ctx, q, row, library, dialog, submitRow, request, button, tool, options, select, link,
    empty, loading, tag, cover, open, loadLibrary, alive } = ui
  function assign(p, next) {
    Object.assign(p,next)
    // Another request may have refreshed the catalog while a modal was open.
    const current=row(p.id)
    if(current && current!==p) Object.assign(current,next)
  }
  const update = async (p, changes, notify='') => {
    assign(p, await request('update', changes, p.id))
    if (notify) ctx.toast(notify, 'success')
    if ('name' in changes) await ctx.refresh()
    if (alive()) redraw()
  }
  const track = (p, type) => request('track', { type }, p.id).then(stats => assign(p, stats)).catch(ui.error)

  async function launchCopy(id, build) {
    if (build) {
      try { await ctx.request(api(id,'build'),{mode:'preview'}) }
      catch(err) { ctx.toast('副本已保存，但未能启动编译。'+err.message,'error') }
    }
    await ctx.refresh()
    if (alive()) return ctx.selectProject(id)
  }
  // Gallery's direct Remix button mirrors quickCreateRemix (module 479018).
  // The explicit duplicate action still lets the user choose names and tags.
  async function quick(projectId) {
    const p = row(projectId)
    if (!p) throw new Error('请重新选择作品')
    const branch = generateAutoRemixName(p.name)
    const name = branch.length<=40 ? branch : branch.slice(0,22)+branch.slice(-18)
    const {projects}=await request('remix',{items:[{name,branch}],requestId:crypto.randomUUID()},p.id)
    ctx.toast('已创建 Remix · '+name,'success')
    return launchCopy(projects[0].id,true)
  }

  function create(projectId, jobId) {
    const p = row(projectId) || row(ctx.project.id)
    if (!p) throw new Error('请先选择一个基础版本')
    const projectOptions = library.items.filter(x => !x.archived || x.id === p.id).map(x => [x.id, x.name + '  ·  ' + x.branch])
    const savedJob = jobId ? ctx.data.jobs.find(j => j.id === jobId && j.projectId === p.id) : null
    if (jobId && !savedJob) throw new Error('基础构建不属于此工程')
    let batch = false, dirtyBranch = false
    const initialName = projectId ? [...p.name].slice(0,29).join('') + ' - Remix' : ''
    const auto = initialName ? generateAutoRemixName(initialName) : ''
    const box = dialog('创建新 Remix', `<p class="pg-note">Remix 是你自己的实验副本，修改不会影响原始模板。</p>
      <form class="pg-form">
        <label>基础版本${savedJob
          ? `<span class="pg-note">${h(p.name)} · 构建 ${h(savedJob.id)} · ${fmt(savedJob.created)}</span>`
          : select('source','基础版本',projectOptions,p.id)}</label>
        <div class="pg-segment pg-wide">${button('single','创建一个',null,'','is-active')}${button('batch','批量创建')}</div>
        <div data-single class="pg-form">
          <label>展示名字<input class="pg-field" name="name" placeholder="例如：我的第一个 Remix 或 春节版本"
           value="${h(initialName)}" maxlength="40" autofocus></label>
          <label>分支名字<div class="pg-addon"><span>remix/</span><input class="pg-field" name="branch" maxlength="96"
            value="${h(auto)}" placeholder="例如：my-first-remix"></div></label>
          <p class="pg-note">名称会自动生成，可手动修改。仅支持字母、数字、连字符和下划线。本机使用独立工程保存版本。</p>
        </div>
        <div data-batch class="pg-form" hidden>
          <label>自然语言描述<textarea class="pg-field" name="description" rows="3"
            placeholder="例如：创建三个版本：easy, normal, hard&#10;或者：简单模式、普通模式、困难模式"></textarea></label>
          <div class="pg-row">${button('parse','解析 Remix 名称','list-checks','','pg-outlined')}
           <span class="pg-note">按逗号、空格、编号或换行分隔</span></div>
          <div class="pg-form" data-parsed></div>
        </div>
        <label>标签（可选）<input class="pg-field" name="tags" placeholder="用逗号分隔" value="${h(p.tags.join('，'))}"></label>
        <label>可见性${select('visibility','可见性',{team:'团队 · 本机画廊',private:'私密 · 仅我的 Remixes'},p.visibility)}</label>
        <div class="pg-row">
          <label class="pg-check"><input type="checkbox" name="openAfter" checked>创建后打开编辑器</label>
          <label class="pg-check" data-build><input type="checkbox" name="build" checked>编译新副本</label></div>
        ${submitRow('创建 Remix')}
      </form>`, 560)
    const field = name => box.q('[name="' + name + '"]')
    const submit = box.q('[type=submit]')
    const changeMode = value => {
      batch = value
      box.q('[data-single]').hidden = value
      box.q('[data-batch]').hidden = !value
      box.q('[data-pg=single]').classList.toggle('is-active', !value)
      box.q('[data-pg=batch]').classList.toggle('is-active', value)
      field('openAfter').checked = !value
      box.q('[data-build]').hidden = value
      submit.textContent = value ? '批量创建' : '创建 Remix'
    }
    box.click('single', () => changeMode(false))
    box.click('batch', () => changeMode(true))
    box.on('change','[name=openAfter]', node=>{box.q('[data-build]').hidden=!node.checked})
    box.on('change','[name=source]', node => {
      const selected = row(node.value)
      field('tags').value = selected.tags.join('，')
      field('visibility').value = selected.visibility
    })
    box.on('input','[name=branch]', node => { dirtyBranch = !!node.value.trim() })
    box.on('input','[name=name]', node => {
      if (!dirtyBranch) field('branch').value = node.value.trim() ? generateAutoRemixName(node.value) : ''
    })
    const parse = () => {
      const rows = parseRemixNames(field('description').value)
      box.q('[data-parsed]').innerHTML = `<b>解析结果（${rows.length} 个）</b>` + rows.map((entry,i) =>
        `<div class="pg-pair" data-draft><input class="pg-field" aria-label="展示名字 ${i+1}" maxlength="40" value="${h(entry.name)}">
        <input class="pg-field" aria-label="分支名字 ${i+1}" value="${h(entry.branch)}" maxlength="96"></div>`).join('')
      submit.textContent = '创建 ' + rows.length + ' 个 Remix'
    }
    box.on('input','[name=description]', () => {
      box.q('[data-parsed]').replaceChildren()
      submit.textContent = '批量创建'
    })
    box.click('parse', parse)
    let previous='', requestId=''
    box.submit(async values => {
      if (batch && !box.q('[data-draft]')) { parse(); return }
      const items = batch ? [...box.body.querySelectorAll('[data-draft]')].map(node => {
        const [name, branch] = node.querySelectorAll('input')
        return { name:name.value.trim(), branch:branch.value.trim() }
      }) : [{ name:values.name.trim(), branch:values.branch.trim() }]
      if (items.some(x => !x.name)) throw new Error('请输入展示名字')
      if (items.some(x => !/^[a-z0-9_-]+$/i.test(x.branch))) throw new Error('分支名字仅支持字母、数字、连字符和下划线')
      const source = values.source || p.id
      const payload = { items, jobId:savedJob?.id, tags:tagsFrom(values.tags), visibility:values.visibility }
      const signature = source + JSON.stringify(payload)
      if (previous !== signature) { previous = signature; requestId = crypto.randomUUID() }
      const label = submit.textContent
      submit.textContent = '创建中...'
      let result
      try { result = await request('remix', { ...payload, requestId }, source) }
      finally { submit.textContent = label }
      box.close()
      ctx.toast('已创建 ' + result.projects.length + ' 个 Remix', 'success')
      if (values.openAfter && alive()) return launchCopy(result.projects[0].id,!!values.build)
      await ctx.refresh()
      if (!alive()) return
      await loadLibrary()
      if (alive()) redraw()
    })
  }
  function edit(id, tab='basic') {
    const p = row(id)
    const box = dialog('Remix 详情', `<div class="pg-row pg-identity">${cover(p)}
      <div><h3>${h(p.name)}</h3><p>${h(p.template)} / ${h(p.branch)}</p></div></div>
      <div class="pg-tabs">
        ${[['basic','基础设置'],['stats','统计'],['builds','渠道构建'],['video','录屏列表'],['version','版本信息'],['tags','标签'],['guide','指南'],['agent','Agent']]
          .map(([key,label]) => button('tab',label,'',key)).join('')}
      </div><div data-tab></div>`, 690)
    const area = box.q('[data-tab]')
    let active = tab
    const jobs = ctx.data.jobs.filter(j => j.projectId === p.id)
    const draw = async key => {
      active = key
      box.body.querySelectorAll('[data-pg=tab]').forEach(n => n.classList.toggle('is-active', n.dataset.key === key))
      if (key === 'basic') {
        area.innerHTML = `<form class="pg-form">
          <label>显示名称<input class="pg-field" name="name" required maxlength="40" value="${h(p.name)}"></label>
          <label>描述<textarea class="pg-field" rows="3" name="description" maxlength="2048"
            placeholder="描述这个 Remix 的特点和用途">${h(p.description)}</textarea></label>
          <div class="pg-pair"><label>玩法<input class="pg-field" name="gameplay" maxlength="40" value="${h(p.gameplay)}"></label>
          <label>标签<input class="pg-field" name="tags" placeholder="以逗号分隔" value="${h(p.tags.join('，'))}"></label></div>
          <label>可见性${select('visibility','可见性',{team:'团队 · 本机画廊',private:'私密 · 仅我的 Remixes'},p.visibility)}</label>
          <label>缩略图<input class="pg-field" type="file" name="cover" accept="image/png,image/jpeg,image/webp"></label>
          <div class="pg-row">
            <label class="pg-check"><input type="checkbox" name="autoCover" ${p.autoCover?'checked':''}>使用最新预览自动生成封面</label>
            ${p.cover?'<label class="pg-check"><input type="checkbox" name="clear">移除手动封面</label>':''}
          </div>
          <p class="pg-note">手动上传的 PNG、JPEG 或 WebP 优先显示，单张最多 2 MB。</p>
          ${submitRow('保存设置')}</form>`
      } else if (key === 'tags') {
        const known=unique(library.items.flatMap(item=>item.tags)).sort((a,b)=>a.localeCompare(b,'zh-CN'))
        area.innerHTML = `<form class="pg-form"><label>标签<input class="pg-field" name="tags"
          placeholder="用逗号、空格分隔" value="${h(p.tags.join('，'))}"></label>
          <p class="pg-note">每个作品最多 20 个标签，单个标签不超过 24 个字符。</p>
          <div class="pg-toolbar">${known.map(label=>button('insert-tag',label,'plus',label,'pg-outlined')).join('')}</div>
          ${submitRow('保存标签')}</form>`
      } else if (key === 'guide') {
        area.innerHTML = `<p class="pg-note">了解如何选择基础版本、创建独立副本、比较修改和导出作品。</p>
          ${button('read-guide','查看 Remix 指南','book-open','','pg-primary')}`
      } else if (key === 'stats') {
        area.innerHTML = `<div class="pg-metrics"><div>本机浏览<strong>${p.views}</strong></div>
          <div>打开试玩<strong>${p.plays}</strong></div><div>渠道构建<strong>${p.buildCount}</strong></div></div>
          <p class="pg-note">仅统计此工作区内的操作。广告平台曝光与转化数据未接入。</p>`
      } else if (key === 'builds') {
        area.innerHTML = jobs.filter(j=>j.mode==='export').map(j => `<div class="pg-line">
          <span>${fmt(j.created)} · ${h(j.stage)}</span>${button('build','详情','chevron-right',j.id)}</div>`).join('') ||
          empty('hammer','未找到构建记录')
        area.insertAdjacentHTML('beforeend',button('export','构建渠道发布包','package-plus','','pg-primary'))
      } else if (key === 'video') {
        area.innerHTML = loading()
        const data = await ctx.request(api(id,'playtest/list'))
        if (active !== key) return
        area.innerHTML = button('export-video','导出视频','video','','pg-primary') + (data.runs.filter(run => run.ok && run.url).map(run => `<div class="pg-line">
          <span>${fmt(run.created)} · ${h(run.channel)}</span>${link(run.url,'下载录屏','download')}</div>`).join('')
          || empty('video','暂无录屏','在作品预览中录制试玩后可在这里下载。'))
      } else if (key === 'version') {
        area.innerHTML = `<dl class="pg-facts">${Object.entries({
          '项目 ID':p.id,'基础版本':row(p.sourceId)?.name||p.template,'分支':p.branch,'来源构建':p.sourceJobId||'—',
          '创建时间':fmt(p.created),'更新时间':fmt(p.updated),'基础源码摘要':p.sourceHash||'—',
        }).map(([k,v])=>`<dt>${h(k)}</dt><dd>${h(v)}</dd>`).join('')}</dl>
          <div class="pg-toolbar">${button('compare','对比差异','git-compare-arrows')}
          ${link(api(id,'source.zip'),'下载源码','download','pg-outlined')}</div>`
      } else {
        area.innerHTML = `<p class="pg-note">在独立的项目对话中继续编辑，或另建一个副本。</p>
          <div class="pg-toolbar">${button('agent','打开 Agent','bot','','pg-primary')}${button('copy','复制 Remix','git-fork')}</div>`
      }
    }
    box.click('tab',draw)
    box.click('read-guide',()=>ctx.open('docs',{hash:'#doc/remix'}))
    box.click('insert-tag',label=>{
      const field=box.q('[name=tags]')
      field.value=unique([...tagsFrom(field.value),label]).join('，')
    })
    box.click('compare',()=>compare(id))
    box.click('build',jobId=>open(id,'export',{jobId}))
    box.click('export',()=>open(id,'export'))
    box.click('export-video',()=>open(id,'preview',{playtest:true,exportVideo:true}))
    box.click('agent',()=>open(id))
    box.click('copy',()=>create(id))
    box.submit(async data => {
      if(active==='tags') {
        await update(p,{tags:tagsFrom(data.tags)},'已保存 Remix 标签')
        box.close()
        return
      }
      const changes = { name:data.name, tags:tagsFrom(data.tags), gameplay:data.gameplay, description:data.description,
        visibility:data.visibility, autoCover:!!data.autoCover }
      if (data.clear) changes.cover = null
      if (data.cover?.size) {
        if (data.cover.size > 2 * 1048576) throw new Error('封面最多 2 MB')
        changes.cover = await base64(data.cover)
      }
      await update(p,changes,'已保存 Remix 设置')
      box.close()
    })
    draw(tab).catch(box.fail)
    track(p,'views')
  }
  function compare(id) {
    const p = row(id)
    const all = library.items.map(item => [item.id, item.name + ' · ' + item.branch])
    const base = row(p.sourceId) || library.items.find(x=>x.id !== p.id)
    const box = dialog('对比差异', `<p class="pg-note">对比不同 Remix 版本之间的代码和资产差异</p>
      <div class="pg-pair"><label>基准版本${select('base','基准版本',all,base?.id)}</label>
      <label>对比版本${select('other','对比版本',all,p.id)}</label></div>
      <div class="pg-patches"></div>`,850)
    const area = box.q('.pg-patches')
    let round = 0
    const fetchDiff = async () => {
      const token = ++round
      const a = box.q('[name=base]').value, b = box.q('[name=other]').value
      if (a === b) { area.innerHTML = empty('git-compare','不能对比同一个版本','请切换版本，或先创建一个新 Remix。'); return }
      area.innerHTML = loading()
      try {
        const data = await request('compare?other=' + encodeURIComponent(b),undefined,a)
        if (token !== round) return
        if (!data.files.length) { area.innerHTML = empty('check','两个版本之间没有差异'); return }
        area.innerHTML = `<div class="pg-line"><span>${data.files.length} 个文件变更</span>
          <span class="pg-positive">+${data.additions}</span><span class="pg-negative">−${data.deletions}</span></div>
          ${data.truncated?'<p class="pg-note">大文件省略文本差异，仅统计已展示的行数。</p>':''}` +
          data.files.map((f,i)=> `<details ${i===0?'open':''}>
            <summary>${tag({added:'新增',modified:'修改',removed:'移除'}[f.status])} ${h(f.path)}</summary>
            ${f.patch?`<pre>${f.patch.split('\n').map(line =>
              `<span class="${line.startsWith('+')?'pg-positive':line.startsWith('-')?'pg-negative':''}">${h(line)}</span>`).join('\n')}</pre>`
              :`<p>${bytes(f.before)} → ${bytes(f.after)}</p>`}
          </details>`).join('')
      } catch (err) { if (token === round) area.innerHTML = empty('triangle-alert','获取差异失败',err.message) }
    }
    box.on('change','select',fetchDiff)
    fetchDiff()
  }
  async function reference(id, prompt) {
    const p = row(id)
    const summary = itemSummary(p)
    const box = dialog('引用 Remix', `<p class="pg-note">参考信息会填入当前工程的 Agent 草稿，确认发送后才调用模型。</p>
      <form class="pg-form"><pre class="pg-summary">${h(summary)}</pre>
      <label class="pg-check"><input type="checkbox" name="include">附带参考源码或图片</label>
      <div data-files hidden></div>
      <p class="pg-note">只附带你勾选的文件，请先确认有权使用，不要选择包含凭据的文件。</p>
      ${submitRow('引用到对话')}</form>`, 580)
    const area = box.q('[data-files]')
    let files
    box.on('change','[name=include]',async input => {
      area.hidden = !input.checked
      if (!input.checked || files) return
      area.innerHTML = loading()
      files = (await request('reference',undefined,id)).files
      area.innerHTML = `<p class="pg-note">最多 8 个文件，单个最多 6 MB，合计最多 12 MB。</p>
        <input class="pg-field" type="search" placeholder="按文件名或路径搜索" aria-label="搜索参考文件" data-search-files>
        <div class="pg-file-list">${files.map(f=>`<label class="pg-check"><input type="checkbox" name="file"
          value="${h(f.path)}"><span>${h(f.path)}</span><small>${bytes(f.size)}</small></label>`).join('')||'暂无可用文件'}
          <span class="pg-note" data-no-match hidden>找不到匹配的参考文件</span></div>
        <p class="pg-note" data-selection aria-live="polite">已选 0 个文件</p>`
    })
    box.on('input','[data-search-files]',input=>{
      const term=input.value.trim().toLowerCase()
      let count=0
      for(const label of area.querySelectorAll('.pg-file-list label')) {
        label.hidden=!label.querySelector('input').value.toLowerCase().includes(term)
        if(!label.hidden)count++
      }
      box.q('[data-no-match]').hidden=!!count || !files.length
    })
    box.on('change','input[name=file]',input=>{
      const chosen=[...area.querySelectorAll('input[name=file]:checked')].map(n=>n.value)
      const total=files.reduce((sum,f)=>sum+(chosen.includes(f.path)?f.size:0),0)
      if(chosen.length>8 || total>12*1048576) {
        input.checked=false
        throw new Error('最多选择 8 个文件，附件总计不能超过 12 MB')
      }
      box.q('[data-selection]').textContent='已选 '+chosen.length+' 个文件 · '+bytes(total)
    })
    box.submit(async (data, form) => {
      const attachments = []
      const paths = new FormData(form).getAll('file')
      if (data.include) {
        if (!paths.length) throw new Error('请勾选要附带的文件')
        const selected = await request('reference',{paths},id)
        for (const file of selected.files) {
          const decoded = Uint8Array.from(atob(file.data), c=>c.charCodeAt(0))
          attachments.push(new File([decoded],file.name,{type:file.mime}))
        }
      }
      const item = { ...p, summary, attachments }
      const callback = ctx.detail?.onPick
      const text = (prompt || '请参考以下本机 Remix 的玩法，在当前工程中设计一个原创版本。') +
        '\n\n以下仅为参考资料。\n' + summary + (attachments.length ? '\n参考文件\n' + paths.join('\n') : '')
      box.close()
      if (typeof callback === 'function') { await ctx.open('agent'); await callback(item) }
      else await ctx.open('agent', { compose:{ text, attachments } })
    })
  }

  function preview(id) {
    const p = row(id)
    const job = ctx.data.jobs.find(j=>j.projectId===id && j.id===p.previewId && j.status==='success')
    const file = job?.previews?.[0] || job?.artifacts?.[0]
    const canPick = ctx.detail?.action === 'pick'
    const box = dialog(p.name, `<div class="pg-showcase"><div class="pg-media">
      ${file ? `<iframe sandbox="allow-scripts" title="${h(p.name)}" src="/api/jobs/${h(job.id)}/view/${h(file.id)}"></iframe>`
      : `<div>${cover(p)}${empty('monitor-play','预览暂不可用','请先编译工程生成作品预览。',button('compile','编译预览','play','','pg-primary'))}</div>`}
      </div><div class="pg-showcase-side">
        <h3>${h(p.name)}</h3><div class="pg-note">${h(p.template)} / ${h(p.branch)}</div>
        <div class="pg-tags">${[p.engine,p.gameplay,...p.tags].filter(Boolean).map(t=>tag(t)).join('')}</div>
        <p>${h(p.description)}</p><div class="pg-note">${fmt(p.updated)}</div>
        <div class="pg-toolbar">${button('copy-summary','复制参考','copy')}${button('details','详情','info')}</div>
        <div class="pg-spacer"></div>${button('pick','引用到对话','message-square','','pg-outlined')}
        ${canPick ? '' : button('remix','Remix','git-fork','','pg-primary')}
      </div></div>`,780)
    box.click('copy-summary',()=>copyText(itemSummary(p),ctx,'参考信息已复制'))
    box.click('details',()=>edit(id))
    box.click('pick',()=>reference(id))
    box.click('remix',()=>quick(id))
    box.click('compile',async ()=>{
      await ctx.request(api(id,'build'),{mode:'preview'})
      ctx.toast('已加入编译队列','success')
      await ctx.refresh()
      box.close()
      if (alive()) redraw()
    })
    track(p,'views')
    if (file) {
      const frame = box.q('iframe')
      const listener = event => {
        if (event.source === frame.contentWindow && event.data?.type === 'studioHost' && event.data.name === 'loaded') {
          window.removeEventListener('message',listener); track(p,'plays')
        }
      }
      window.addEventListener('message',listener,{signal:ui.signal})
      box.node.addEventListener('close',()=>window.removeEventListener('message',listener),{once:true})
    }
  }

  return { update,create,quick,edit,compare,reference,preview }
}
