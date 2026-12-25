// Shared primitives for the six full-page views and their local dialogs.
export const bytes = n => n < 1024 ? n + ' B' :
  n < 1024 * 1024 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB'
export const fmt = t => !t ? '—' : new Intl.DateTimeFormat('zh-CN', {
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,
}).format(new Date(t))
export const duration = ms => ms > 0 ? (ms / 1000).toFixed(1) + ' 秒' : '—'
export const searchMatch = (value, term) => String(value).normalize('NFKC').toLowerCase()
  .includes(term.trim().normalize('NFKC').toLowerCase())
export const prefs = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem('pc.pages.' + key) ?? 'null') ?? fallback }
  catch { return fallback }
}
export const remember = (key, value) => {
  try { localStorage.setItem('pc.pages.' + key, JSON.stringify(value)) } catch {}
}
export const unique = array => [...new Set(array.filter(Boolean))]
export const templateIcons = {jelly:'/jelly.svg',moon:'/portal/brand/lighthouse.png'}
export const api = (id, op) => '/api/projects/' + encodeURIComponent(id) + '/' + op
export const coverURL = (id, job, channel) => api(id, 'playtest/cover?job=' + encodeURIComponent(job)
  + (channel ? '&channel=' + encodeURIComponent(channel) : ''))
export const base64 = file => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result.split(',', 2)[1])
  reader.onerror = () => reject(new Error('无法读取文件，请重新选择'))
  reader.readAsDataURL(file)
})
export const currentLink = hash => {
  const url = new URL(location.href)
  url.hash = hash
  return url.href
}
export const setHash = hash => history.replaceState(history.state, '', currentLink(hash))
export async function copyText(text, ctx, message = '链接已复制') {
  try { await navigator.clipboard.writeText(text); ctx.toast(message, 'success') }
  catch { throw new Error('复制失败，请检查浏览器剪贴板权限。') }
}
export async function downloadZip(ctx, items) {
  if (!items.length) throw new Error('请选择至少一个渠道包')
  const response = await fetch(ctx.api('pages/zip'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({items}),
  })
  if (!response.ok) {
    const reason = await response.json().catch(() => ({}))
    throw new Error(reason.error || '批量下载失败')
  }
  const ref = URL.createObjectURL(await response.blob())
  const a = document.createElement('a')
  a.href = ref
  a.download = 'playables-' + new Date().toISOString().slice(0, 10) + '.zip'
  a.click()
  setTimeout(() => URL.revokeObjectURL(ref), 30000)
}

export function createUI(el, ctx) {
  const h = value => ctx.esc(String(value ?? ''))
  const icon = (name, size=16) => ctx.icon(name, size)
  const ctrl = new AbortController()
  const alive = () => !ctrl.signal.aborted
  const actions = Object.create(null)
  const dialogs = new Set()
  const q = selector => el.querySelector(selector)
  const library = { items: [], folders: [] }
  const row = id => library.items.find(p => p.id === id)
  const request = (op, payload, id = ctx.project.id) => ctx.request(api(id, 'pages/' + op), payload)
  const loadLibrary = async () => {
    const data = await request('list')
    if (alive()) Object.assign(library, data)
    return library
  }
  const open = async (projectId, page = 'agent', detail) => {
    if (ctx.project.id !== projectId) {
      await ctx.selectProject(projectId)
      if (page === 'agent' && !detail) return
    }
    return ctx.open(page, detail)
  }
  const error = err => { if (alive()) ctx.toast(err.message || String(err), 'error') }
  const button = (action, label, glyph, key='', style='', title='') =>
    `<button type="button" class="pg-btn ${style}" data-pg="${h(action)}" data-key="${h(key)}"
     ${title ? `aria-label="${h(title)}" title="${h(title)}"` : ''}>${glyph ? icon(glyph, 16) : ''}${h(label)}</button>`
  const tool = (action, title, glyph, key='', style='') =>
    button(action, '', glyph, key, 'pg-icon ' + style, title)
  const link = (href, label, glyph, style='') =>
    `<a class="pg-btn ${style}" href="${h(href)}" download>${glyph ? icon(glyph) : ''}${h(label)}</a>`
  const options = (items, value) => (Array.isArray(items) ? items : Object.entries(items)).map(item => {
    const [key, text] = Array.isArray(item) ? item : [item, item]
    return `<option value="${h(key)}" ${String(value) === String(key) ? 'selected' : ''}>${h(text)}</option>`
  }).join('')
  const select = (key, title, items, value, style='') =>
    `<select class="pg-field pg-select ${style}" title="${h(title)}" aria-label="${h(title)}"
      data-filter="${h(key)}" name="${h(key)}">${options(items, value)}</select>`
  const search = (placeholder, value='', key='search') =>
    `<label class="pg-search">${icon('search')}<input class="pg-field" type="search" data-filter="${h(key)}"
     aria-label="${h(placeholder)}" placeholder="${h(placeholder)}" value="${h(value)}"></label>`
  const heading = (title, description='', extra='', style='') =>
    `<header class="pg-heading ${style}"><div><h1>${h(title)}</h1>${description ? `<p>${h(description)}</p>` : ''}</div>${extra ? `<div class="pg-toolbar">${extra}</div>` : ''}</header>`
  const empty = (glyph, title, hint='', action='') =>
    `<div class="pg-empty">${icon(glyph, 35)}<b>${h(title)}</b>${hint ? `<p>${h(hint)}</p>` : ''}${action}</div>`
  const loading = () => `<div class="pg-loading" role="status">${icon('loader-circle')}加载中…</div>`
  const tag = (text, style='') => `<span class="pg-tag ${style}">${h(text)}</span>`
  const cover = (p, jobId=p.previewId, channel='') => {
    const custom = p.cover && !channel
    const preview = custom ? api(p.id, 'pages/cover?id=' + p.cover.id)
      : jobId && (p.autoCover !== false || channel) ? coverURL(p.id, jobId, channel) : ''
    const poster = !preview && p.kind==='moon'
    const url = poster ? templateIcons.moon : preview
    return `<span class="pg-cover${poster?' pg-template-icon':''}" data-kind="${h(p.kind)}">${icon('gamepad-2', 32)}
    ${url ? `<img loading="lazy" decoding="async" src="${h(url)}" alt="${h(p.name)}" data-cover>` : ''}</span>`
  }
  const viewSwitch = (value, columns=true) =>
    `<div class="pg-segment">${columns && value === 'table' ? tool('columns','显示列','columns-3') : ''}
      ${tool('view','网格视图','layout-grid','grid',value === 'grid' ? 'is-active' : '')}
      ${tool('view','列表视图','list','table',value === 'table' ? 'is-active' : '')}</div>`
  function bind(root, type, selector, fn, fail=error, signal=ctrl.signal) {
    root.addEventListener(type, event => {
      const node = event.target.closest?.(selector)
      if (!node || !root.contains(node)) return
      try { Promise.resolve(fn(node, event)).catch(fail) } catch (err) { fail(err) }
    }, { signal })
  }
  function on(type, selector, fn) { bind(el, type, selector, fn) }
  function handleCoverError(event) {
    if (event.target.matches?.('img[data-cover]')) event.target.remove()
  }
  el.addEventListener('error', handleCoverError, { capture: true, signal: ctrl.signal })
  function register(entries) { Object.assign(actions, entries) }
  on('click','[data-pg]', async (node, event) => {
    const action = actions[node.dataset.pg]
    if (!action || node.dataset.pending) return
    event.preventDefault()
    node.dataset.pending = 'true'
    try { await action(node.dataset.key, node, event) } finally { delete node.dataset.pending }
  })
  function dialog(title, content, width=520) {
    const node = document.createElement('dialog')
    node.className = 'pc-pages pg-dialog'
    node.style.setProperty('--pg-width', width + 'px')
    node.setAttribute('aria-label', title)
    node.innerHTML = `<div class="pg-dialog-head"><h2>${h(title)}</h2>${tool('close','关闭','x')}</div>
      <div class="pg-dialog-body">${content}</div><div class="pg-dialog-error" role="alert" hidden></div>`
    const body = node.querySelector('.pg-dialog-body')
    const alert = node.querySelector('.pg-dialog-error')
    const events = new AbortController()
    const close = () => { events.abort(); if (node.open) node.close(); node.remove(); dialogs.delete(close) }
    const fail = err => { alert.hidden = false; alert.textContent = err.message || String(err) }
    const on = (type, selector, callback) => bind(node, type, selector, callback, fail, events.signal)
    const click = (action, fn) => on('click', '[data-pg="' + action + '"]', async (target, event) => {
      event.preventDefault()
      if (target.dataset.pending) return
      target.dataset.pending = 'true'
      alert.hidden = true
      try { await fn(target.dataset.key, target, event) }
      finally { delete target.dataset.pending }
    })
    const submit = fn => on('submit','form', async (form, event) => {
      event.preventDefault()
      if (form.dataset.pending) return
      alert.hidden = true
      form.dataset.pending = 'true'
      const submit = event.submitter
      if (submit) submit.disabled = true
      try { await fn(Object.fromEntries(new FormData(form)), form) }
      finally { if (submit) submit.disabled = false; delete form.dataset.pending }
    })
    click('close', close)
    node.addEventListener('close', close, { once: true })
    node.addEventListener('error', handleCoverError, true)
    node.addEventListener('click', event => {
      if (event.target !== node) return
      const rect = node.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
    })
    dialogs.add(close)
    document.body.append(node)
    node.showModal()
    return { node, body, on, submit, close, fail, click, q: selector => node.querySelector(selector) }
  }
  const submitRow = (text='保存') =>
    `<div class="pg-dialog-foot">${button('close','取消',null,'','pg-outlined')}
    <button class="pg-btn pg-primary" type="submit">${h(text)}</button></div>`
  function chooseColumns(columns, current, defaults, done) {
    const box = dialog('显示列', `<p class="pg-note">选择要在表格中显示的列</p>
      <form><div class="pg-toolbar">${button('all','全选')}${button('none','全不选')}${button('reset','恢复默认')}</div>
      <div class="pg-column-chooser">${Object.entries(columns).map(([key, label]) =>
        `<label class="pg-check"><input name="${h(key)}" type="checkbox" ${current.includes(key)?'checked':''}>${h(label)}</label>`
      ).join('')}</div>${submitRow('确定')}</form>`, 420)
    for (const [kind, keys] of Object.entries({ all:Object.keys(columns), none:[], reset:defaults })) {
      box.click(kind, () => box.body.querySelectorAll('input').forEach(input => { input.checked = keys.includes(input.name) }))
    }
    box.submit(data => {
      if (!Object.keys(data).length) throw new Error('至少显示一列')
      done(Object.keys(data)); box.close()
    })
  }
  function destroy() {
    ctrl.abort()
    for (const close of dialogs) close()
    el.replaceChildren()
  }
  function footer(){
    return `<footer class="pg-footer"><span>© ${new Date().getFullYear()} PlayCraft. Playable ads 管理平台 · 本机版</span>
      ${['使用说明','隐私说明','数据处理说明','开源软件许可'].map((label,i)=>button('notice',label,'',i)).join('')}</footer>`
  }
  register({notice:async index=>{
    const notes=[
      ['使用说明','此版本只通过本机服务打开。请使用你拥有或已获授权的工程与素材。保存 Remix、打包和生成本机分享链接都不会将作品发布到广告平台。'],
      ['隐私说明','工程、会话、素材、反馈和构建记录保存在本机。使用 Codex CLI 发送对话时，相关内容可能由已登录账号的在线模型处理并产生额度消耗。发送前请检查文件和附件。'],
      ['数据处理说明','作品与反馈通过当前本机工作区关联。归档作品只改变列表显示。上传的反馈附件不会自动发给第三方。导出 ZIP 后，请自行核对包内文件再决定是否转交。'],
    ]
    if(notes[index]){const [title,text]=notes[index];dialog(title,`<p>${h(text)}</p>`);return}
    const modal=dialog('开源软件许可',loading(),680)
    try {
      const {packages}=await request('licenses')
      modal.body.innerHTML=`<p class="pg-note">本机版直接使用的开源组件，完整许可见安装目录中的相应软件包。</p><div class="pg-patches">${packages.map(p=>
        `<details><summary>${h(p.name)} ${h(p.version)} · ${h(p.license)}</summary>${p.text?`<pre>${h(p.text)}</pre>`:'<p>请查阅组件附带的许可说明。</p>'}</details>`).join('')}</div>`
    }catch(e){modal.body.replaceChildren();modal.fail(e)}
  }})
  return { el, ctx, h, icon, alive, signal:ctrl.signal, destroy, q, row, library, request, loadLibrary, open,
    error, button, tool, link, options, select, search, heading, empty, loading, tag, cover, viewSwitch,
    on, register, dialog, submitRow, chooseColumns, footer }
}
