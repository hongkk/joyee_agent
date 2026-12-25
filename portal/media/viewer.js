import {button,E,formatSize,mediaKind} from './ui.js'
import {canvas,clamp} from './art.js'
import {spriteResult} from './image.js'

function playAnimation(el,ctx,result){
  const {report,animation:sheet}=result,frames=report.frames
  let index=0,direction=1,playing=true
  const b=(...a)=>button(ctx,...a)
  const c=canvas(frames[0].w,frames[0].h),g=c.getContext('2d')
  el.innerHTML=`<div class="pm-anim-screen"></div><div class="pm-row">${b('step-back','skip-back','','','上一帧')}${b('play','pause','','','暂停播放')}<span></span>${b('step','skip-forward','','','下一帧')}</div>`
  el.querySelector('.pm-anim-screen').append(c)
  function frame(){
    const f=frames[index]
    g.clearRect(0,0,c.width,c.height)
    g.drawImage(sheet,f.x,f.y,f.w,f.h,0,0,c.width,c.height)
    el.querySelector('.pm-row span').textContent=index+1+' / '+frames.length
  }
  function stopOrStart(state){
    playing=state
    const play=el.querySelector('[data-act=play]')
    play.innerHTML=ctx.icon(playing?'pause':'play',15)
    play.title=playing?'暂停播放':'播放动画'
    play.setAttribute('aria-label',play.title)
  }
  el.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act
    if(!action)return
    e.stopPropagation()
    if(action==='play'){
      if(!playing&&index===frames.length-1&&report.loop==='once')index=0
      stopOrStart(!playing)
    }else{
      stopOrStart(false)
      index=(index+frames.length+(action==='step'?1:-1))%frames.length
    }
    frame()
  }
  frame()
  const timer=setInterval(()=>{
    if(!playing)return
    if(index+direction>=frames.length||index+direction<0){
      if(report.loop==='once'){stopOrStart(false);return}
      if(report.loop==='pingpong')direction*=-1
    }
    index=(index+frames.length+direction)%frames.length;frame()
  },1000/report.fps)
  return ()=>{clearInterval(timer);el.onclick=null}
}
function spriteTools(el,ctx,result,events){
  const boxes=result.boxes.map(b=>({...b}))
  const b=(...a)=>button(ctx,...a)
  const {sheet}=result,c=canvas(sheet.width,sheet.height),g=c.getContext('2d')
  let selected=-1,adding=false,begin=null,show=true
  el.innerHTML=`<div class="pm-sprite-screen"></div><div class="pm-row">${b('boxes','eye','显示检测框','pm-on')}${b('add','plus','新增选区')}${b('remove','trash-2','删除')}${b('recut','scissors','重新切片','pm-primary')}</div>`
  el.querySelector('.pm-sprite-screen').append(c)
  function point(e){const r=c.getBoundingClientRect();return {x:clamp(Math.round((e.clientX-r.left)*c.width/r.width),0,c.width),y:clamp(Math.round((e.clientY-r.top)*c.height/r.height),0,c.height)}}
  function rect(end){return {x:Math.min(begin.x,end.x),y:Math.min(begin.y,end.y),w:Math.abs(begin.x-end.x),h:Math.abs(begin.y-end.y)}}
  function draw(moving){
    g.clearRect(0,0,c.width,c.height);g.drawImage(sheet,0,0)
    if(show){
      const k=Math.max(.5,c.width/680)
      g.lineWidth=2*k;g.font='bold '+(12*k)+'px system-ui';g.textBaseline='top'
      for(const [i,box] of (moving?[...boxes,moving]:boxes).entries()){
        const chosen=i===selected||box===moving
        g.strokeStyle=chosen?'#ffbc39':'#25cdc6'
        g.strokeRect(box.x+k,box.y+k,box.w-2*k,box.h-2*k)
        g.fillStyle=chosen?'#ffbc39':'#25cdc6'
        g.fillRect(box.x,box.y,24*k,17*k)
        g.fillStyle='#041628';g.fillText(String(i+1),box.x+3*k,box.y+2*k)
      }
    }
    el.querySelector('[data-act=remove]').disabled=selected<0
  }
  c.onpointerdown=e=>{
    const p=point(e)
    if(adding){begin=p;c.setPointerCapture(e.pointerId)}
    else selected=boxes.findIndex(b=>p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h)
    draw()
  }
  c.onpointermove=e=>{if(begin)draw(rect(point(e)))}
  c.onpointerup=e=>{
    if(begin){
      const next=rect(point(e));begin=null
      if(next.w>1&&next.h>1){boxes.push(next);selected=boxes.length-1}
      draw()
    }
  }
  c.onpointercancel=()=>{begin=null;draw()}
  el.onclick=async e=>{
    const btn=e.target.closest('[data-act]'),action=btn?.dataset.act
    if(!action)return
    e.stopPropagation()
    if(action==='boxes'){show=!show;btn.classList.toggle('pm-on',show)}
    if(action==='add'){adding=!adding;btn.classList.toggle('pm-on',adding);c.style.cursor=adding?'crosshair':'pointer'}
    if(action==='remove'&&selected>=0){boxes.splice(selected,1);selected=-1}
    if(action==='recut'){
      try{
        btn.disabled=true
        const updated=await spriteResult(sheet,boxes,result.name+'-edit','manual',result.settings.split!==false)
        events.recut({...updated,name:result.name+'-edit',settings:{...result.settings,method:'manual'},kind:'sprite',prompt:result.prompt,started:Date.now()})
      }catch(err){events.error(err)}
      finally{btn.disabled=false}
    }
    draw()
  }
  draw()
  return ()=>{el.onclick=null}
}
function quality(report){
  const data=report?.qualityReport
  if(!data)return ''
  const m=data.metrics
  return `<details class="pm-quality"><summary>本机帧检查 · ${m.frameCount} 帧 · ${data.status==='ok'?'尺寸及坐标完整':'请检查注意事项'}</summary>
    <p>透明像素 ${(m.transparentPixelRatio*100).toFixed(1)}%　平均质心抖动 ${m.averageContentJitterPx} px　首尾差异 ${(m.loopDelta*100).toFixed(2)}%</p>
    <p>抖动取相邻三帧不透明度重心的二阶差分，主动加速也会提高数值。首尾差异按 RGBA 通道平均绝对差计算。</p>
    ${data.issues.map(i=>`<p>${E(i.message)}</p>`).join('')}</details>`
}
export function viewer(root,ctx,result,events){
  const files=result.files,btn=(...args)=>button(ctx,...args)
  let index=0,cleanup,revision=0
  for(const file of files){
    file.url=URL.createObjectURL(file.blob)
    file.mime=file.blob.type;file.size=file.blob.size
    if(file.mime==='application/json')file.type='json'
  }
  const totals=files.reduce((sum,f)=>sum+f.size,0)
  root.innerHTML=`<div class="pm-result-top pm-row"><strong>生成结果</strong><span>${files.length} 个文件 · ${formatSize(totals)}</span><span class="pm-spacer"></span><span class="pm-saved" role="status"></span></div>
    <div class="pm-result-body">
      <div class="pm-stage pm-checker"></div>
      <div class="pm-selected-result"></div>
      <div class="pm-result-tabs" ${files.length<2?'hidden':''}>${files.map((f,i)=>btn('result',f.type==='json'?'file-json-2':'',f.name,'pm-quiet',f.name,'data-index="'+i+'"')).join('')}</div>
      <div class="pm-result-actions"></div>
      ${quality(result.report)}
      ${result.report?`<details><summary>查看分析 JSON</summary><pre>${E(JSON.stringify(result.report,null,2))}</pre></details>`:''}
      <div class="pm-result-error" role="alert"></div></div>`
  const q=s=>root.querySelector(s),stage=q('.pm-stage')
  function status(){
    const file=files[index],kind=mediaKind(file),multi=files.length>1
    q('.pm-saved').textContent=result.saved?.length?'已保存到素材库':'尚未保存'
    q('.pm-selected-result').innerHTML=`<strong>${E(file.name)}</strong><span>${E([file.width?file.width+' × '+file.height+' px':'',file.duration?file.duration.toFixed(2)+' 秒':'',result.caption].filter(Boolean).join(' · '))}</span>`
    q('.pm-result-actions').innerHTML=`<a class="pm-button" href="${E(file.url)}" download="${E(file.name)}">${ctx.icon('download',15)}下载</a>
      ${multi?btn('bundle','archive','下载全部'):''}
      ${result.animation||result.sheet||['image','audio'].includes(kind)?btn('package','package-plus','保存素材包'):''}
      ${['image','audio','video'].includes(kind)?btn('process-output','sliders-horizontal','继续处理'):''}
      ${!result.saved?.length?btn('save','save','保存到素材库'):''}
      ${btn('context','message-square-plus','添加到上下文')}
      ${btn('adopt','folder-down',multi?'导入全部':'导入工程','pm-primary')}`
    for(const b of root.querySelectorAll('[data-act=result]'))b.classList.toggle('pm-on',Number(b.dataset.index)===index)
  }
  async function show(i){
    cleanup?.();cleanup=null
    const n=++revision;index=i
    status()
    stage.replaceChildren()
    const file=files[i],kind=mediaKind(file)
    if(i===0&&result.animation)cleanup=playAnimation(stage,ctx,result)
    else if(i===0&&result.sheet)cleanup=spriteTools(stage,ctx,result,events)
    else if(kind==='image')stage.innerHTML=`<img src="${E(file.url)}" alt="${E(file.name)}">`
    else if(kind==='audio'){
      if(file.wave)stage.append(file.wave)
      const player=document.createElement('audio')
      player.src=file.url;player.controls=true;player.loop=!!result.settings.repeat;stage.append(player)
      cleanup=()=>player.pause()
    }else if(kind==='video'){
      const player=document.createElement('video')
      player.src=file.url;player.controls=true;player.playsInline=true;player.loop=result.settings.loop!=='once'
      stage.append(player);cleanup=()=>player.pause()
    }else if(kind==='model'){
      const {mountModel}=await import('../params.js')
      if(n!==revision)return
      const box=document.createElement('div');box.className='pm-3d';stage.append(box)
      const view=mountModel(box,ctx,{path:file.name,blob:file.blob,embedded:true})
      cleanup=()=>view.destroy()
    }else if(kind==='text'){
      const pre=document.createElement('pre')
      pre.textContent=await file.blob.text()
      if(n===revision)stage.append(pre)
    }
  }
  show(0).catch(events.error)
  return {
    selected:()=>files[index],
    status,
    show:i=>show(i).catch(events.error),
    destroy(){revision++;cleanup?.();for(const file of files)URL.revokeObjectURL(file.url);root.replaceChildren()}
  }
}
