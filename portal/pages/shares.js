import { fmt, copyText, currentLink, setHash } from './ui.js'

export function localShares(ui) {
  const { h, ctx, row, dialog, submitRow, request, tool, button, empty, alive } = ui
  const link = id => currentLink('share/' + id)
  const copy = id => copyText(link(id),ctx,'本机分享链接已复制')
  function view(share) {
    const box = dialog(share.name, `<div class="pg-showcase"><div class="pg-media"></div>
      <div class="pg-showcase-side"><p class="pg-note">仅本机可用 · ${fmt(share.created)}</p>
      <div class="pg-list">${share.items.map((item,i)=>
        button('preview-share',(row(item.projectId)?.name || item.projectId) + ' · ' + item.channel,'play',i)).join('')}</div>
      ${button('copy-share','复制链接','link','','pg-outlined')}</div></div>`,810)
    const show = i => {
      const {jobId, channel} = share.items[i]
      box.q('.pg-media').innerHTML = `<iframe sandbox="allow-scripts" src="/api/jobs/${h(jobId)}/view/${h(channel)}" title="作品预览"></iframe>`
      for (const button of box.body.querySelectorAll('[data-pg=preview-share]'))
        button.classList.toggle('is-active', Number(button.dataset.key) === Number(i))
    }
    box.click('copy-share',()=>copy(share.id))
    box.click('preview-share',show)
    box.node.addEventListener('close',()=>{
      if (location.hash === '#share/' + share.id) setHash('')
    },{once:true})
    show(0)
  }
  async function list(selected) {
    const { shares } = await request('shares')
    if (!alive()) return
    if (selected) {
      const share = shares.find(s=>s.id===selected)
      if (share) { view(share); return }
      setHash('')
      ctx.toast('分享不存在或已撤回','error')
    }
    const box = dialog('我的分享', '<p class="pg-note">链接仅在本机服务运行时可用。撤回只移除分享记录，构建产物仍会保留。</p><div data-shares></div>',620)
    const area = box.q('[data-shares]')
    const draw = () => {
      area.innerHTML = shares.map(s=>`<div class="pg-line">
        <div class="pg-grow"><b>${h(s.name)}</b><p class="pg-note">${s.items.length} 个作品 · ${fmt(s.created)}</p></div>
        ${tool('view-share','预览','play',s.id)}${tool('copy-share','复制分享链接','link',s.id)}
        ${tool('revoke','撤回分享','unlink',s.id)}</div>`).join('') || empty('share-2','暂无分享')
    }
    box.click('view-share',id=>view(shares.find(s=>s.id===id)))
    box.click('copy-share',copy)
    box.click('revoke',id=>{
      const target = shares.find(s=>s.id===id)
      const confirm = dialog('撤回分享',`<form><p>确定撤回「${h(target.name)}」的本机分享吗？</p>${submitRow('撤回')}</form>`,420)
      confirm.submit(async()=>{
        const next = await request('shares',{action:'revoke',id})
        shares.splice(0,shares.length,...next.shares)
        draw(); confirm.close()
        ctx.toast('已撤回分享','success')
      })
    })
    draw()
  }
  function create(items, onDone) {
    if (!items.length) throw new Error('请选择已有预览的作品')
    const first = row(items[0].projectId)
    const name = first?.name ? first.name + (items.length > 1 ? ' 等 ' + items.length + ' 个作品' : '') : '我的分享'
    const box = dialog('创建分享',`<p class="pg-note">链接仅在当前电脑上可用，不会上传到外部平台。</p>
      <form class="pg-form"><label>分享名称<input class="pg-field" name="name" maxlength="80" required value="${h(name)}"></label>
      <div class="pg-list">${items.map(item=>`<span>${h(row(item.projectId)?.name || item.projectId)} · ${h(item.channel)}</span>`).join('')}</div>
      ${submitRow('创建分享')}</form>`)
    box.submit(async data=>{
      const saved = (await request('shares',{action:'create',name:data.name,items})).shares[0]
      box.close()
      onDone?.()
      const done = dialog('分享链接已创建',`<div class="pg-form">
        <input class="pg-field" readonly value="${h(link(saved.id))}" aria-label="本机分享链接">
        <div class="pg-toolbar">${button('preview-share','查看','play')}${button('copy-share','复制链接','copy','','pg-primary')}</div></div>`)
      done.click('preview-share',()=>view(saved))
      done.click('copy-share',()=>copy(saved.id))
    })
  }
  const startup = () => location.hash.startsWith('#share/') && list(location.hash.slice(7))
  window.addEventListener('hashchange',()=>{ Promise.resolve(startup()).catch(ui.error) },{signal:ui.signal})
  return { create, list, startup }
}
