// Shared DOM and file helpers. Only explicitly escaped values enter markup.
export const categories={image:'图片',animation:'动画',model3d:'3D 模型',audio:'音频',sprite2d:'2D 精灵'}
export const subcategories={background:'背景',ui:'UI',icon:'图标',reference:'参考图',photo:'照片',frame:'帧动画',spine:'Spine',lottie:'Lottie',video:'视频',gif:'GIF',static:'静态模型',skeleton:'骨骼',material:'材质',hdri:'HDRI',bgm:'BGM',sfx:'音效',voice:'语音',cta:'CTA','sprite-set':'精灵集','card-set':'卡牌集',particle:'粒子'}
export const types={texture:'贴图',image:'图片',audio:'音频',model:'模型',script:'脚本',json:'JSON',other:'其他'}
export const modes={image:'图片',audio:'音频',model:'3D 模型',sprite:'精灵图',animation:'动画',video:'视频',tasks:'生成任务列表'}
export const symbols={image:'image',audio:'music-2',model:'box',sprite:'grid-2x2',animation:'clapperboard',video:'film',tasks:'list-checks'}
export const origins={upload:'本机上传',project:'工程文件',local:'本机生成',endpoint:'AI 生成',agent:'Agent · 本机',bundle:'素材包'}
export const E=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
export const join=(...args)=>args.filter(Boolean).join('/')
export const baseName=name=>String(name).split('/').pop()
export const stem=name=>baseName(name).replace(/\.[^.]+$/,'')
export const ext=name=>/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase()||''
export const tags=s=>[...new Set(String(s||'').split(/[,，、\n]+/g).map(t=>t.trim()).filter(Boolean))]
export const formatSize=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(2)+' MB'
export const time=n=>new Date(n).toLocaleString('zh-CN',{hour12:false})
// The shell's project getter is live. A dialog may outlive its original tab
// while a command waits on a file picker or a network response.
const projectScope=Symbol('mediaProject')
export function scope(ctx){
  return ctx[projectScope]?ctx:Object.create(ctx,{[projectScope]:{value:ctx.project.id}})
}
function check(ctx){
  if(ctx[projectScope]&&ctx[projectScope]!==ctx.project?.id)throw new Error('当前工程已切换，请重新打开素材库')
}
export async function request(ctx,op,data){
  check(ctx)
  const result=await ctx.request(ctx.api('media/'+op),data)
  check(ctx)
  return result
}
export const url=(ctx,item,download=false)=>item.url||ctx.api('media/'+(item.id?'file?id='+encodeURIComponent(item.id):'project-file?path='+encodeURIComponent(item.path))+(download?'&download=1':''))
export const options=(pairs,current)=>Object.entries(pairs).map(([k,v])=>`<option value="${E(k)}"${String(current)===k?' selected':''}>${E(v)}</option>`).join('')
export const folderOptions=(db,folder)=>options({'':'根目录',...Object.fromEntries([...db.folders].sort((a,b)=>a.localeCompare(b,'zh-CN')).map(x=>[x,x]))},folder)
export const subOptions=(db,category,value,empty='不设置子类')=>options({'':empty,...Object.fromEntries((db.categories[category]||[]).map(k=>[k,subcategories[k]]))},value)
export const button=(ctx,action,icon,label='',style='',title='',attrs='')=>`<button type="button" data-act="${E(action)}" class="pm-button ${style}${!label?' pm-icon':''}" title="${E(title||label)}" aria-label="${E(title||label)}" ${attrs}>${icon?ctx.icon(icon,15):''}${E(label)}</button>`
export function mediaKind(item){
  if(item.type==='model'||/\.(glb|gltf|obj|fbx|stl|dae)$/i.test(item.name))return 'model'
  if(item.mime?.startsWith('image/')||/\.(png|jpe?g|webp|avif|svg|bmp|gif|ico)$/i.test(item.name))return 'image'
  if(item.mime?.startsWith('audio/')||/\.(mp3|wav|flac|ogg|opus|m4a|aac|mid)$/i.test(item.name))return 'audio'
  if(item.mime?.startsWith('video/')||/\.(mp4|mov|m4v|webm)$/i.test(item.name))return 'video'
  if(item.mime?.startsWith('font/')||/\.(ttf|otf|woff2?)$/i.test(item.name))return 'font'
  if(item.mime?.startsWith('text/')||item.type==='json')return 'text'
  return 'other'
}
export function thumbnail(ctx,item){
  const kind=mediaKind(item)
  if(kind==='image')return `<img src="${E(url(ctx,item))}" alt="${E(item.name)}" loading="lazy" decoding="async" draggable="false">`
  if(kind==='video')return `<video src="${E(url(ctx,item))}#t=0.1" preload="metadata" muted playsinline></video>`
  return `<span class="pm-type pm-type-${kind}">${ctx.icon(symbols[kind]||({font:'type',text:'file-text',other:'file'}[kind]),34)}<small>${E(ext(item.name).toUpperCase())}</small></span>`
}
export function b64(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(new Error('文件读取失败，请重新选择'))
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
}
export async function fetchBlob(ctx,item){
  check(ctx)
  if(item.blob)return item.blob
  const res=await fetch(url(ctx,item))
  check(ctx)
  if(!res.ok)throw new Error('读取素材失败，请刷新重试')
  return res.blob()
}
const overlays=[]
export function dialog(ctx,{title,subtitle='',body,footer='',className='',width=520,beforeClose,destroy}){
  check(ctx)
  const projectId=ctx.project.id
  const focused=document.activeElement
  const panel=document.createElement('div')
  panel.className='pc-media pc-media-overlay'
  panel.style.setProperty('--pm-width',width+'px')
  panel.innerHTML=`<section role="dialog" aria-modal="true" aria-label="${E(title)}" class="pm-dialog ${className}" tabindex="-1">
    <header class="pm-dialog-head"><div><h2>${E(title)}</h2>${subtitle?`<p>${E(subtitle)}</p>`:''}</div>${button(ctx,'close','x','','pm-quiet','关闭')}</header>
    <div class="pm-dialog-body">${body}</div>
    <div class="pm-error" role="alert" hidden></div>
    ${footer?`<footer class="pm-dialog-foot">${footer}</footer>`:''}</section>`
  const el=panel.firstElementChild
  let resolve,closed=false,offState,offAgent
  const result=new Promise(done=>{resolve=done})
  const error=value=>{
    const box=el.querySelector(':scope > .pm-error')
    box.textContent=value?.message||value||''
    box.hidden=!value
  }
  const close=(value,force=false)=>{
    if(closed||(!force&&beforeClose?.()===false))return
    closed=true
    document.removeEventListener('keydown',outsideKey,true)
    offState?.();offAgent?.()
    destroy?.()
    panel.remove()
    overlays.splice(overlays.indexOf(panel),1)
    if(focused?.isConnected)focused.focus({preventScroll:true})
    resolve(value)
  }
  const changed=event=>{
    if(projectId===ctx.project?.id)return
    if(event instanceof Event){event.preventDefault();event.stopImmediatePropagation()}
    close(undefined,true)
  }
  // Browsers move focus back to <body> when the currently focused control is
  // disabled or redrawn. Keep Escape and Tab with the active modal then too.
  function outsideKey(event){
    if(panel!==overlays.at(-1)||panel.contains(event.target)||event.isComposing)return
    if(event.key!=='Escape'&&event.key!=='Tab')return
    event.preventDefault();event.stopImmediatePropagation()
    if(event.key==='Escape')close()
    else el.focus({preventScroll:true})
  }
  document.addEventListener('keydown',outsideKey,true)
  offState=ctx.on?.('state',changed)
  offAgent=ctx.on?.('agent',changed)
  for(const type of ['click','submit','drop','keydown','change'])panel.addEventListener(type,changed,true)
  panel.addEventListener('click',e=>{
    if(e.target===panel||e.target.closest('[data-act=close]')?.closest('.pm-dialog')===el)close()
  })
  panel.addEventListener('keydown',e=>{
    if(panel!==overlays.at(-1))return
    e.stopPropagation()
    if(e.key==='Escape'&&!e.isComposing){e.preventDefault();close()}
    if(e.key==='Tab'){
      const focusable=[...el.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],[tabindex="0"]')].filter(x=>x.getClientRects().length)
      if(!focusable.length)return
      const next=e.shiftKey?focusable.at(-1):focusable[0]
      if(document.activeElement===(e.shiftKey?focusable[0]:focusable.at(-1))||!focusable.includes(document.activeElement)){e.preventDefault();next.focus()}
    }
  })
  overlays.push(panel);document.body.append(panel)
  ;(el.querySelector('[autofocus]')||el).focus({preventScroll:true})
  return {el,close,result,error}
}
export function ask(ctx,{title,body,subtitle,confirm='确定',danger=false,width,init,submit}){
  let busy=false
  const d=dialog(ctx,{title,subtitle,body:`<form class="pm-form">${body}<button type="submit" hidden></button></form>`,
    footer:button(ctx,'close','','取消')+button(ctx,'accept','',confirm,danger?'pm-danger':'pm-primary'),width,beforeClose:()=>!busy})
  const form=d.el.querySelector('form'),ok=d.el.querySelector('[data-act=accept]')
  init?.(form,d)
  ok.onclick=()=>form.requestSubmit()
  form.onsubmit=async e=>{
    e.preventDefault()
    if(busy)return
    busy=ok.disabled=true
    d.error('')
    try{
      const data=Object.fromEntries(new FormData(form))
      const result=submit?await submit(data,form):data
      d.close(result??true,true)
    }catch(err){d.error(err)}
    finally{busy=ok.disabled=false}
  }
  return d.result
}
export async function importToProject(ctx,items,{dir,target,etag,preservePath=false,sourceFolder,asContext=false,contextIds}={}){
  const projectId=ctx.project.id
  if(asContext&&(contextIds||items).length>24)throw new Error('每条消息最多可引用 24 个工程文件，请减少选择数量。')
  const out=await request(ctx,target?'replace':'import',{dir,target,etag,confirmed:!!target,ids:items.map(x=>x.id),preservePath,sourceFolder,asContext,contextIds})
  if(ctx.project?.id!==projectId)return []
  if(out.warning)ctx.toast(out.warning,'info')
  if(out.bundleRoot)ctx.toast('文件已成组保存在 '+out.bundleRoot,'info')
  const paths=out.files.filter(f=>!f.reused).map(f=>f.path)
  if(paths.length){
    ctx.emit('fileChanged',{path:paths[0],paths,projectId})
    await ctx.refresh().catch(()=>ctx.toast('文件已导入，请刷新查看最新工程状态','info'))
  }
  return contextIds?out.files.filter(f=>contextIds.includes(f.id)):out.files
}
export async function compose(ctx,files,text='',skills=[]){
  const projectId=ctx.project.id
  await ctx.open('agent')
  if(ctx.project?.id===projectId)ctx.emit('compose',{files,text,skills})
}
export function preview(ctx,item,{actions='',onAction}={}){
  const kind=mediaKind(item),src=E(url(ctx,item))
  const image=kind==='image',model=kind==='model'&&/\.glb$/i.test(item.name)
  const text=kind==='text'&&item.size<=1048576
  const markup=image?`<img alt="${E(item.name)}" src="${src}">`:
    kind==='video'?`<video controls playsinline preload="metadata" src="${src}"></video>`:
    kind==='audio'?`<div class="pm-play">${thumbnail(ctx,item)}<audio controls preload="metadata" src="${src}"></audio></div>`:
    kind==='font'?' <p class="pm-font">PlayCraft<br>游戏开始<br>1234567890</p>':
    text?'<pre>正在读取…</pre>':model?'<div class="pm-3d"></div>':`<div class="pm-play">${thumbnail(ctx,item)}<p>该格式可下载后查看</p></div>`
  let view,font,zoom=1
  const details=[['名称',item.name],['目录',item.path||'根目录'],['大小',formatSize(item.size)],['大类',categories[item.category]||'未分类'],['子类',subcategories[item.subcategory]],['标签',item.tags?.join('、')],['来源',origins[item.origin]],['上传时间',item.createdAt&&time(item.createdAt)],['更新时间',item.modifiedAt&&time(item.modifiedAt)],['引用',item.referenceCount],['提示词',item.generation?.prompt]]
  const d=dialog(ctx,{title:'素材预览',width:940,className:'pm-preview',
    body:`<div class="pm-preview-stage">${markup}${image?`<div class="pm-zoom">${button(ctx,'minus','minus','','','缩小')}${button(ctx,'reset','','100%')}${button(ctx,'plus','plus','','','放大')}</div>`:''}</div>
      <aside><dl>${details.filter(([,value])=>value!==undefined&&value!==null&&value!=='').map(([k,v])=>`<dt>${E(k)}</dt><dd>${E(v)}</dd>`).join('')}</dl><p class="pm-dim"></p>
      ${item.generation?.settings?`<details><summary>生成参数</summary><pre>${E(JSON.stringify(item.generation.settings,null,2))}</pre></details>`:''}</aside>`,
    footer:`<a download="${E(item.name)}" href="${E(url(ctx,item,true))}" class="pm-button">${ctx.icon('download',15)}下载</a>${actions}`,
    destroy:()=>{view?.destroy?.();if(font)document.fonts.delete(font)}})
  const media=d.el.querySelector('.pm-preview-stage img, audio, video')
  if(media){
    const info=d.el.querySelector('.pm-dim')
    media.onerror=()=>d.error('浏览器无法播放此素材，可下载到本机后查看')
    media.onload=()=>{info.textContent=media.naturalWidth+' × '+media.naturalHeight+' px'}
    media.onloadedmetadata=()=>{info.textContent=(media.videoWidth?media.videoWidth+' × '+media.videoHeight+' · ':'')+(Number.isFinite(media.duration)?media.duration.toFixed(2)+' 秒':'')}
  }
  if(text)fetchBlob(ctx,item).then(b=>b.text()).then(s=>{d.el.querySelector('pre').textContent=s}).catch(d.error)
  if(kind==='font')fetchBlob(ctx,item).then(b=>b.arrayBuffer()).then(async data=>{
    font=new FontFace('PlayCraft'+Date.now(),data)
    await font.load()
    if(d.el.isConnected){document.fonts.add(font);d.el.querySelector('.pm-font').style.fontFamily=font.family}
  }).catch(()=>d.error('该字体无法在当前浏览器中预览'))
  if(model)Promise.all([import('../params.js'),fetchBlob(ctx,item)]).then(([m,blob])=>{
    if(d.el.isConnected)view=m.mountModel(d.el.querySelector('.pm-3d'),ctx,{path:item.name,blob,embedded:true})
  }).catch(()=>d.error('模型预览暂不可用，请下载后查看'))
  d.el.onclick=async e=>{
    const action=e.target.closest('[data-act]')?.dataset.act
    if(!action||action==='close')return
    if(['minus','reset','plus'].includes(action)&&image){
      zoom=action==='reset'?1:Math.min(5,Math.max(.25,zoom+(action==='plus'?.25:-.25)))
      media.style.transform='scale('+zoom+')'
      d.el.querySelector('[data-act=reset]').textContent=Math.round(zoom*100)+'%'
    }else if(onAction){d.close();await onAction(action,item)}
  }
  return d.result
}
