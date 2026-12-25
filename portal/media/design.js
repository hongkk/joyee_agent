import {button,dialog,E,formatSize} from './ui.js'

const clamp=(v,min,max,fallback)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):fallback
const statuses={running:'制作中',ready:'待采用',saved:'已采用',cancelled:'已取消',failed:'未完成'}
const shapes={ellipse:'椭圆',rect:'矩形',polygon:'多边形',smooth:'圆滑轮廓',line:'折线',curve:'曲线'}
const timbres={sine:'正弦',triangle:'三角波',square:'方波',saw:'锯齿波',bell:'铃声',pluck:'拨弦',bass:'贝斯',pad:'铺底',kick:'底鼓',snare:'军鼓',hat:'踩镲',noise:'噪声'}
const palette=['#bfa3ff','#7de4da','#ffc36c','#89acef','#f685ac','#a9d572','#ebaaa6']
function fileName(s){
  return (s||'').replace(/\.(png|wav)$/i,'').trim().replace(/[^\p{L}\p{N} _-]+/gu,'-').slice(0,72)
}
function drawRoll(canvas,notes){
  if(!canvas||!notes?.length)return
  const g=canvas.getContext('2d'),w=canvas.width,h=canvas.height
  const min=Math.min(...notes.flatMap(n=>[n.pitch,n.to]))-3,max=Math.max(...notes.flatMap(n=>[n.pitch,n.to]))+3
  const Y=v=>h-(v-min)/(max-min)*h
  const groups=[...new Set(notes.map(n=>n.voice))]
  g.lineWidth=1
  for(let i=0;i<=16;i++){
    g.strokeStyle=i%4===0?'#394867':'#223049'
    g.beginPath();g.moveTo(i*w/16,0);g.lineTo(i*w/16,h);g.stroke()
  }
  for(let v=Math.ceil(min);v<=max;v++){
    if(v%12!==0)continue
    g.strokeStyle='#273c54';g.beginPath();g.moveTo(0,Y(v));g.lineTo(w,Y(v));g.stroke()
  }
  g.lineCap='round';g.lineWidth=clamp(h/(max-min)*.75,4,12,6)
  for(const n of notes){
    g.strokeStyle=palette[groups.indexOf(n.voice)%palette.length]
    g.globalAlpha=.36+n.volume*.0064
    g.beginPath();g.moveTo(n.start*w/1000,Y(n.pitch));g.lineTo(n.end*w/1000,Y(n.to));g.stroke()
  }
}
export function exportFile(task){
  const {kind,design}=task
  const data={kind,...(kind==='image'?{width:task.width,height:task.height}:{duration:task.duration}),design}
  const blob=new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'})
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob);a.download=(fileName(task.name)||'design')+'.design.json'
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
function diagram(task){
  const {design,kind}=task
  if(!design)return ''
  if(kind==='audio'){
    const voices=[...new Set(design.notes.map(n=>n.voice))]
    return `<div class="pm-design-roll"><canvas width="900" height="312" role="img" aria-label="从左至右为时间，高度为音高"></canvas><i></i></div>
      <div class="pm-design-colors">${voices.map((v,i)=>`<span><i style="background:${palette[i%palette.length]}"></i>${E(timbres[v])}</span>`).join('')}</div>`
  }
  const colors=[...new Set(design.layers.flatMap(layer=>[layer.fill,layer.shade,layer.stroke]))].filter(x=>/^#[0-9a-f]{6}$/i.test(x))
  const groups=[...new Set(design.layers.map(layer=>shapes[layer.shape]))]
  return `<div class="pm-design-colors">${colors.slice(0,18).map(x=>`<i title="${E(x)}" style="background:${E(x)}"></i>`).join('')}</div>
    <small>${E(groups.join(' · '))}</small>`
}
export async function designStudio(ctx,{kind,state={},prompt='',music=false,signal}){
  const image=kind==='image',projectId=ctx.project.id
  const btn=(...args)=>button(ctx,...args)
  let closed=false,timer,revision=0,busy=false,loaded=false,task=null,lastSaved=null
  let objectUrl,previewAbort,verified=false
  const dim=(key,label,n,min,max,step=1)=>`<label>${label}<input type="number" name="${key}" value="${n}" min="${min}" max="${max}" step="${step}" required></label>`
  const placeholder=image?'例：做一个透明背景的夜航小船图标。青蓝船身，帆上有月亮，船头挂暖黄灯。':'例：轻快的四小节游戏配乐。拨弦主旋律，低音和轻鼓点伴奏，结尾回到主音。'
  const d=dialog(ctx,{
    title:image?'Codex 设计图片':'Codex 设计音频',className:'pm-design',width:932,
    subtitle:image?'Codex 编排原创矢量图层，本机程序绘制 PNG。':'Codex 编排原创音符，本机程序合成双声道 WAV。',
    beforeClose:()=>!busy,
    destroy:()=>{closed=true;clearTimeout(timer);signal?.removeEventListener('abort',dismiss);pause()},
    body:`<div class="pm-design-layout">
      <form class="pm-form" autocomplete="off">
        <label>${image?'图片描述':'声音描述'}<textarea name="prompt" maxlength="1600" rows="5" required autofocus placeholder="${E(placeholder)}">${E(prompt)}</textarea></label>
        <label>素材名称<input name="name" type="text" value="${E(fileName(state.name)||(image?'illustration':music?'melody':'sound'))}" maxlength="72" required></label>
        ${image?`<div class="pm-pair">${dim('width','宽度（像素）',clamp(state.width,16,1024,512),16,1024)}${dim('height','高度（像素）',clamp(state.height,16,1024,512),16,1024)}</div>`:dim('duration','总时长（秒）',clamp(state.duration,.08,16,music?8:2),.08,16,.01)}
        <div class="pm-design-privacy">
          <p>使用已登录的本机 Codex 联网设计。仅发送描述和输出规格，不发送参考文件、素材名称或工程内容。未接入在线图片或音频生成模型。</p>
          <label class="pm-inline"><input type="checkbox" name="consent" required>同意本次联网并使用账号额度</label>
        </div>
        ${btn('design-start','sparkles','提交给 Codex','pm-primary','','disabled')}
      </form>
      <section class="pm-design-result" aria-live="polite" data-status="loading"><p>读取本项目设计记录…</p></section>
    </div>`,
    footer:`<div class="pm-design-footer"></div>`+btn('close','','关闭')
  })
  function dismiss(){d.close(undefined,true)}
  signal?.addEventListener('abort',dismiss,{once:true})
  const q=s=>d.el.querySelector(s),form=q('form'),fields=form.elements,area=q('.pm-design-result')
  const alive=()=>!closed&&ctx.project?.id===projectId
  const pending=()=>['running','ready'].includes(task?.status)
  function pause(){
    verified=false
    previewAbort?.abort()
    q('audio')?.pause()
    if(objectUrl)URL.revokeObjectURL(objectUrl)
    objectUrl=null
  }
  async function fetchPreview(t,el){
    const abort=previewAbort=new AbortController()
    try{
      const url=new URL(ctx.api('design/preview/'+encodeURIComponent(t.id)),location.href)
      if(url.origin!==location.origin)throw new Error('预览地址无效。')
      const res=await fetch(url,{cache:'no-store',redirect:'error',signal:abort.signal})
      if(!res.ok||res.headers.get('content-type')?.split(';')[0]!==t.mime)throw new Error('预览文件读取失败，请刷新设计状态。')
      const bytes=await res.arrayBuffer()
      if(bytes.byteLength!==t.size||bytes.byteLength>5*1048576)throw new Error('预览文件长度不一致，未采用。')
      const digest=await crypto.subtle.digest('SHA-256',bytes)
      if(Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==t.hash)throw new Error('预览文件与设计记录不一致，未采用。')
      if(!alive()||abort.signal.aborted||!el.isConnected)return
      el.onerror=()=>{if(alive()&&!abort.signal.aborted)d.error('预览无法解码，请刷新后重试。')}
      const ready=()=>{
        if(!alive()||abort.signal.aborted||!el.isConnected)return
        const matches=image?el.naturalWidth===t.width&&el.naturalHeight===t.height:Math.abs(el.duration-t.duration)<.01
        if(!matches){d.error('预览规格不一致，未采用。');return}
        verified=true;enable()
      }
      el.addEventListener(image?'load':'loadedmetadata',ready,{once:true})
      objectUrl=URL.createObjectURL(new Blob([bytes],{type:t.mime}))
      el.src=objectUrl
    }catch(err){
      if(alive()&&!abort.signal.aborted)d.error(err)
    }
  }
  function enable(){
    form.inert=busy||!loaded||pending()
    q('[data-act=design-start]').disabled=form.inert||!fields.consent.checked||!fields.prompt.value.trim()||!fields.name.value.trim()
    for(const el of d.el.querySelectorAll('.pm-design-footer button'))el.disabled=busy||el.dataset.act==='design-adopt'&&!verified
  }
  function restoreFields(t){
    if(!t)return
    if(t.prompt)fields.prompt.value=t.prompt
    fields.name.value=fileName(t.sourceName||t.name)||fields.name.value
    for(const key of image?['width','height']:['duration'])if(t[key])fields[key].value=t[key]
  }
  function display(t){
    task=t
    const status=t?.status||'new',saved=status==='saved',ready=status==='ready',running=status==='running'
    const output=ready||saved
    pause()
    area.dataset.status=status
    let actions=''
    if(output&&t.design)actions+=btn('design-export','download','导出设计稿','pm-quiet','保存图层或音符 JSON，不含提示词')
    if(ready||running)actions+=btn('design-cancel',running?'square':'trash-2',running?'停止设计':'放弃草稿')
    if(ready)actions+=btn('design-adopt','check','采用到工程和素材库','pm-primary')
    q('.pm-design-footer').innerHTML=actions
    let media='',detail=''
    if(output){
      const perImage=t.design?.layers?.length,perAudio=t.design?.notes?.length
      const info=image?[t.width+' × '+t.height,'PNG',perImage&&perImage+' 个图层']:
        [t.duration+' 秒','44.1 kHz · WAV',perAudio&&perAudio+' 个音符']
      media=`<div class="pm-design-asset">${image?`<div class="pm-design-art"><img alt="${E(t.name)}"></div>`:''}${diagram(t)}
        ${!image?`<audio controls preload="metadata" tabindex="0"></audio>`:''}</div>`
      detail=`<strong>${E(t.name)}</strong><p>${E([...info,t.size&&formatSize(t.size)].filter(Boolean).join(' · '))}</p>
        <p>${saved?E(t.asset?.path||'已写入工程'):'采用时先创建检查点，再写入 assets/resources/aigc/'+(image?'images/':'audio/')+' 和本机素材库。'}</p>`
    }else{
      media=`<div class="pm-design-empty">${ctx.icon(running?'loader-circle':image?'layers':'music-2',38)}
        <strong>${!t?'设计预览':running?'关闭窗口后仍将继续':E(t.error||t.detail)}</strong>
        <p>${running?'可在此处重新查看进度或停止本次设计。':!t?'生成后在这里预览，采用后才会写入工程。':'可以修改描述并重新确认提交。'}</p></div>`
    }
    area.innerHTML=`<div class="pm-design-state"><strong>${statuses[status]||'未提交'}</strong><span>${E(t?.model||'')}</span>
      ${btn('design-refresh','refresh-cw','','pm-quiet','刷新设计状态')}</div>${media}
      <div class="pm-design-caption">${detail}<p class="pm-design-detail">${E(t&&(output||running)?t.detail:'')}</p></div>`
    const playback=q('audio')
    if(playback){
      drawRoll(q('canvas'),t.design?.notes)
      const line=q('.pm-design-roll i')
      if(line)playback.ontimeupdate=()=>{line.style.left=clamp(100*playback.currentTime/playback.duration,0,100,0)+'%'}
    }
    const preview=q('img,audio')
    if(preview)fetchPreview(t,preview)
    enable()
  }
  async function read(auto=false){
    if(!alive()||busy)return
    clearTimeout(timer)
    const seq=++revision
    try{
      const current=await ctx.request(ctx.api('design/status?kind='+kind))
      if(!alive()||seq!==revision)return
      loaded=true
      if(current&&(!task||task.id!==current.id)){
        if(['running','ready'].includes(current.status)||!fields.prompt.value.trim())restoreFields(current)
        fields.consent.checked=false
      }
      if(!auto)d.error('')
      if(auto&&current?.status==='running'&&task?.id===current.id){
        task=current;q('.pm-design-detail').textContent=task.detail||''
      }else display(current)
      if(current?.status==='running')timer=setTimeout(()=>read(true),900)
    }catch(err){
      if(!alive()||seq!==revision)return
      d.error(err)
      if(!loaded)area.innerHTML=`<p>暂时无法获取设计状态。</p>${btn('design-refresh','refresh-cw','重试')}`
    }
  }
  async function submit(op){
    if(!alive()||!loaded||busy)return
    let body
    if(op==='start'){
      if(pending()||!fields.consent.checked||!form.reportValidity())return
      const name=fields.name.value.trim(),message=fields.prompt.value.trim()
      if(!message||!/^[\p{L}\p{N} _-]{1,72}$/u.test(name)){
        d.error('请填写描述，名称仅可包含文字、数字、空格、下划线和短横线。');return
      }
      body={kind,name,prompt:message,consent:true,requestId:crypto.randomUUID(),
        ...(image?{width:Number(fields.width.value),height:Number(fields.height.value)}:{duration:Number(fields.duration.value)})}
    }else{
      if(!pending()||(op==='adopt'&&(task.status!=='ready'||!verified)))return
      body={id:task.id}
    }
    clearTimeout(timer);revision++;busy=true;fields.consent.checked=false;enable();d.error('')
    try{
      const t=await ctx.request(ctx.api('design/'+op),body)
      if(!alive())return
      display(t)
      if(t.status==='running')timer=setTimeout(()=>read(true),600)
      if(op==='adopt'&&t.status==='saved'&&t.asset){
        lastSaved=t.asset
        const {path,reused}=t.asset,warning=t.warning||t.asset.warning
        ctx.toast(warning||'已采用到工程和素材库',warning?'info':'success')
        if(!reused){
          ctx.emit('fileChanged',{path,paths:[path],projectId})
          await ctx.refresh().catch(()=>ctx.toast('已保存，请刷新查看最新工程状态','info'))
        }
      }
      if(window.innerWidth<=740&&t.status!=='cancelled')area.scrollIntoView({block:'start'})
    }catch(err){
      if(alive()){
        d.error(err)
        timer=setTimeout(()=>read(true),500)
      }
    }finally{busy=false;if(alive())enable()}
  }
  form.oninput=e=>{
    if(e.target!==fields.consent)fields.consent.checked=false
    enable()
  }
  form.onsubmit=e=>{e.preventDefault();submit('start')}
  d.el.addEventListener('click',e=>{
    const act=e.target.closest('[data-act]')?.dataset.act
    if(act==='design-refresh')read()
    if(act==='design-export'&&task?.design)exportFile(task)
    if(['design-start','design-cancel','design-adopt'].includes(act))submit(act.slice(7))
  })
  enable();read()
  await d.result
  return lastSaved
}
