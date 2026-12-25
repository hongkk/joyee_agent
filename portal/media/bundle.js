import {ask,b64,baseName,button,dialog,E,ext,fetchBlob,folderOptions,mediaKind,preview,request,stem,url} from './ui.js'
import {canvas,jsonFile,toBlob} from './art.js'

async function entries(result,selected,kind,progress){
  const files=[]
  let total=0
  async function add(path,blob){
    total+=blob.size
    if(blob.size>16*1048576||total>34*1048576)throw new Error('单个文件上限 16 MB，整组上限 34 MB。请降低输出尺寸或直接下载。')
    files.push({path,data:await b64(blob)})
  }
  if(kind==='image'||kind==='audio'){
    await add(kind+'.'+ext(selected.name),selected.blob)
    return files
  }
  const sheet=result.animation||result.sheet
  const layout={...result.report,texture:'sprite.png',frames:[]}
  const known=new Map(result.files.map(file=>[file.name,file.blob]))
  await add(layout.texture,result.files[0].blob)
  async function encodeFrame(box,i){
    const rel='frames/frame_'+String(i+1).padStart(3,'0')+'.png'
    let frame=known.get(box.file)
    if(!frame){
      const part=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(box.w,box.h):canvas(box.w,box.h)
      part.getContext('2d').drawImage(sheet,box.x,box.y,box.w,box.h,0,0,box.w,box.h)
      frame=part.convertToBlob?await part.convertToBlob({type:'image/png'}):await toBlob(part)
    }
    return {box,rel,frame}
  }
  const frames=result.report.frames
  for(let start=0;start<frames.length;){
    const group=[]
    let area=0
    while(start<frames.length&&group.length<4&&area<1048576){
      const box=frames[start]
      area+=box.w*box.h
      group.push(encodeFrame(box,start++))
    }
    progress('正在整理 '+start+' / '+frames.length+' 帧')
    for(const {box,rel,frame} of await Promise.all(group)){
      await add(rel,frame)
      layout.frames.push({...box,file:rel})
    }
  }
  await add('layout.json',jsonFile(layout).blob)
  return files
}

export async function savePackage(ctx,db,result,selected,path){
  const kind=result.animation?'animation':result.sheet?'sprite':mediaKind(selected)
  const extName=kind==='audio'?'.aiaudio':'.aiimage'
  const name=[...stem(result.animation||result.sheet?result.files[0].name:selected.name).replace(/\.{2,}/g,'-')].slice(0,18).join('').trim().replace(/\.+$/,'')
  const subtitle=kind==='audio'||kind==='image'?'包含当前文件及来源清单。':'包含图集、逐帧 PNG、坐标文件和清单。'
  return ask(ctx,{title:'保存素材包',subtitle:subtitle+' 只保存到本机素材库，不包含提示词或参考图。',confirm:'保存素材包',
    body:`<label>名称<div class="pm-name-input"><input name="name" required maxlength="18" value="${E(name)}"><span>${extName}</span></div></label>
    <label>目录<select name="path">${folderOptions(db,path)}</select></label>
    <label class="pm-inline"><input type="checkbox" name="download">同时下载包含目录的 ZIP</label>
    <p role="status">同名目录将编号另存。可用目录下的“预览素材包”和“整组导入”继续使用。</p>`,
    submit:async({name,path,download},form)=>{
      const progress=text=>{form.querySelector('[role=status]').textContent=text}
      const files=await entries(result,selected,kind,progress)
      progress('正在保存到素材库…')
      const out=await request(ctx,'bundle',{name,path,kind,files})
      if(download){
        const a=document.createElement('a')
        a.download=baseName(out.path)+'.zip'
        a.href=ctx.api('media/zip?'+out.items.map(x=>'id='+x.id).join('&'))
        a.click()
      }
      return out
    }})
}

export async function previewPackage(ctx,db,folder){
  const assets=new Map()
  for(const item of db.items){
    if(item.path!==folder&&!item.path.startsWith(folder+'/'))continue
    const rel=(item.path+'/'+item.name).slice(folder.length+1)
    assets.set(rel,item)
  }
  const get=pattern=>[...assets].find(([rel])=>pattern.test(rel))?.[1]
  const json=assets.get('manifest.json')
  let manifest
  if(json){
    if(json.size>262144)throw new Error('素材包清单超过 256 KB，请先检查文件')
    const text=await (await fetchBlob(ctx,json)).text()
    try{manifest=JSON.parse(text)}catch{throw new Error('无法解析 manifest.json，请检查文件')}
  }
  const audio=/\.aiaudio$/i.test(folder)
  const movie=manifest?.bundle||manifest?.localAnimation
  const descriptors=movie?.files||manifest?.files
  if(Array.isArray(descriptors)){
    const changed=descriptors.find(f=>f?.path&&f.contentHash&&assets.get(f.path)?.hash!==f.contentHash)
    if(changed)throw new Error('素材包中缺少文件或内容已变更，请检查 '+String(changed.path).slice(0,150))
  }
  // Only use entries from the selected folder. Manifest strings are never
  // interpreted as URLs or filesystem locations.
  const listed=assets.get(manifest?.generation?.outputFile)
  const frames=[...assets].filter(([rel,item])=>/^frames\/frame[_-]?\d+\.[^/]+$/i.test(rel)&&mediaKind(item)==='image')
    .sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true})).map(([,item])=>item)
  const audioTracks=[...assets.values()].filter(item=>mediaKind(item)==='audio')
  let main=listed||(audio?(get(/^audio\.[^/]+$/i)||(audioTracks.length===1&&audioTracks[0])):
    get(/^image\.[^/]+$/i)||get(/^sprite\.[^/]+$/i)||get(/^preview\.[^/]+$/i)||frames[0])
  if(!main||mediaKind(main)!==(audio?'audio':'image'))throw new Error('没有找到素材包的主文件，请检查目录结构和清单')
  if(audio||frames.length<2)return preview(ctx,main)
  if(frames.length>120)throw new Error('单个素材包最多预览 120 帧')
  const fps=Math.max(1,Math.min(60,Number(movie?.animation?.fps)||12))
  const mode=movie?.animation?.loopMode
  const btn=(...a)=>button(ctx,...a)
  let index=0,direction=1,timer
  const d=dialog(ctx,{title:'素材包预览',subtitle:baseName(folder)+' · '+frames.length+' 帧 · '+fps+' fps',width:740,
    body:`<div class="pm-package pm-checker"><img alt="动画帧"></div>
      <div class="pm-row pm-package-bar">${btn('prev','skip-back','','','上一帧')}${btn('play','play','播放')}${btn('next','skip-forward','','','下一帧')}
      <input type="range" min="0" max="${frames.length-1}" value="0" aria-label="选择帧"><span></span>${btn('sheet','grid-2x2','查看图集')}</div>`,
    destroy:()=>clearInterval(timer)})
  const q=s=>d.el.querySelector(s),play=q('[data-act=play]'),range=q('[type=range]')
  function show(){
    q('.pm-package img').src=url(ctx,frames[index]);range.value=index
    q('.pm-package-bar span').textContent=(index+1)+' / '+frames.length
  }
  function stop(){
    clearInterval(timer);timer=null
    play.innerHTML=ctx.icon('play',15)+'播放';play.setAttribute('aria-label','播放')
  }
  function start(){
    if(mode==='once'&&index===frames.length-1)index=0
    play.innerHTML=ctx.icon('pause',15)+'暂停';play.setAttribute('aria-label','暂停')
    timer=setInterval(()=>{
      if(index+direction>=frames.length||index+direction<0){
        if(mode==='once'){stop();return}
        if(mode==='pingpong')direction*=-1
      }
      index=(index+frames.length+direction)%frames.length;show()
    },1000/fps)
  }
  range.oninput=()=>{stop();index=Number(range.value);show()}
  d.el.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act
    if(action==='play'){if(timer)stop();else start()}
    if(action==='prev'||action==='next'){stop();index=(index+frames.length+(action==='next'?1:-1))%frames.length;show()}
    if(action==='sheet'){stop();preview(ctx,main)}
  }
  q('img').onerror=()=>{stop();d.error('图片帧读取失败，请重新打开素材库')}
  show()
  return d.result
}
