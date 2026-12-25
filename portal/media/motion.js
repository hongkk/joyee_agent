import {artwork,canvas,imageFile,jsonFile,loadImage,random,seed,tau} from './art.js'

function once(el,event){
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>end(new Error('视频解码超时，请改用较短的片段')),12000)
    function end(error){clearTimeout(timeout);el.removeEventListener(event,ready);el.removeEventListener('error',failed);error?reject(error):resolve()}
    function ready(){end()}
    function failed(){end(new Error('当前浏览器无法解码该视频'))}
    el.addEventListener(event,ready,{once:true});el.addEventListener('error',failed,{once:true})
  })
}
function fit(g,asset,w,h,max=1){
  const sw=asset.videoWidth||asset.width,sh=asset.videoHeight||asset.height
  const k=Math.min(w/sw,h/sh)*max
  g.drawImage(asset,-sw*k/2,-sh*k/2,sw*k,sh*k)
}
async function extract(blob,s,name,signal){
  const video=document.createElement('video'),uri=URL.createObjectURL(blob)
  video.muted=true;video.playsInline=true;video.preload='auto'
  try{
    const ready=once(video,'loadeddata')
    video.src=uri;await ready
    const start=s.from||0,end=s.to||video.duration,count=s.frames||8
    if(!Number.isFinite(end)||end<=start||start<0||end>video.duration+.01)throw new Error('请填写有效的起止时间，视频长 '+video.duration.toFixed(2)+' 秒')
    const width=Math.min(s.width||1280,video.videoWidth),height=Math.round(video.videoHeight*width/video.videoWidth)
    if(width*height*count>50000000)throw new Error('请减少抽帧数量或降低分辨率')
    const files=[],frames=[]
    for(let i=0;i<count;i++){
      signal.throwIfAborted()
      const at=start+(end-start)*i/count
      if(Math.abs(video.currentTime-at)>.0001){const ready=once(video,'seeked');video.currentTime=at;await ready}
      const frame=canvas(width,height);frame.getContext('2d').drawImage(video,0,0,width,height)
      const file=await imageFile(frame,name+'-'+String(i+1).padStart(3,'0'))
      files.push(file);frames.push({file:file.name,at:+at.toFixed(4)})
    }
    const report={duration:video.duration,width,height,start,end,frames}
    files.push(jsonFile(report,name+'-frames.json'))
    return {files,report,caption:'从 '+video.duration.toFixed(2)+' 秒视频提取 '+count+' 帧'}
  }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(uri)}
}
function animationFrames(assets,s,prompt,w,h){
  const rng=random(seed(prompt+'|'+s.seed)),particles=Array.from({length:18},()=>({a:rng()*tau,v:rng()*.23+.21,r:rng()*.017+.004}))
  const mode=s.motion==='auto'?(/旋转|转动|rotate|spin/i.test(prompt)?'spin':/爆炸|粒子|burst/i.test(prompt)?'burst':assets.length>1?'sequence':'bounce'):s.motion
  return function draw(g,t){
    g.clearRect(0,0,w,h)
    if(s.background!=='transparent'||s.kind==='video'){g.fillStyle=s.bgColor||'#171932';g.fillRect(0,0,w,h)}
    const index=Math.min(assets.length-1,Math.floor(t*assets.length))
    const asset=assets[index]
    g.save();g.translate(w/2,h/2)
    if(mode==='bounce'){
      const height=4*t*(1-t)
      g.save();g.translate(0,h*.425);g.fillStyle='rgba(15,20,48,'+(.25-.14*height)+')'
      g.beginPath();g.ellipse(0,0,w*(.22-.05*height),h*.035,0,0,tau);g.fill();g.restore()
      g.translate(0,h*(.19-.38*height))
      fit(g,asset,w,h,.58)
    }else if(mode==='spin'){g.rotate(t*tau);fit(g,asset,w,h,.71)}
    else if(mode==='burst'){
      const d=Math.min(w,h)
      for(const p of particles){
        const x=Math.cos(p.a)*p.v*t*d,y=Math.sin(p.a)*p.v*t*d+d*.24*t*t
        g.fillStyle=s.color||'#fdca50';g.globalAlpha=1-t
        g.beginPath();g.arc(x,y,d*p.r*(1-t*.6),0,tau);g.fill()
      }
      g.globalAlpha=1;fit(g,asset,w,h,.5)
    }else fit(g,asset,w,h)
    g.restore()
  }
}
async function record(draw,s,name,signal){
  const width=s.width||720,height=s.height||720,fps=s.fps||12,duration=s.seconds||2
  const source=canvas(width,height),g=source.getContext('2d')
  if(!window.MediaRecorder||!source.captureStream)throw new Error('当前浏览器不支持本机视频编码，请使用 Chrome 或 Edge')
  const mime=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t))
  if(!mime)throw new Error('此浏览器不支持 WebM 视频编码，可改用动画图集')
  const stream=source.captureStream(fps),chunks=[]
  try{
    const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:3000000})
    const count=Math.ceil(duration*fps),frameMs=1000/fps
    const result=new Promise((resolve,reject)=>{
      let timer,index=0,stopped=false
      const stop=()=>{
        clearTimeout(timer)
        if(!stopped&&recorder.state!=='inactive')recorder.stop()
        stopped=true
      }
      signal.addEventListener('abort',stop,{once:true})
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
      recorder.onerror=()=>{stop();reject(new Error('视频编码失败'))}
      recorder.onstop=()=>{
        signal.removeEventListener('abort',stop)
        if(signal.aborted)reject(new DOMException('已停止','AbortError'))
        else resolve(new Blob(chunks,{type:'video/webm'}))
      }
      function tick(){
        if(stopped)return
        if(index>=count){stop();return}
        try{
          const f=index/count
          draw(g,s.loop==='pingpong'?1-Math.abs(1-f*2):f)
          index++
          timer=setTimeout(tick,frameMs)
        }catch(err){stop();reject(err)}
      }
      recorder.start(250);tick()
    })
    const blob=await result
    if(blob.size<100)throw new Error('没有获得视频数据，请重新生成')
    return {files:[{name:name+'.webm',blob,category:'animation',subcategory:'video',width,height,duration}],caption:fps+' fps · WebM（无音轨）'}
  }finally{stream.getTracks().forEach(t=>t.stop())}
}
// Metrics are derived from the rendered frames. This uses the field names in
// the supplied animationQualityReportSchema. It is a local diagnostic, not a
// claim about the original model's thresholds or perceptual quality.
function measureFrames(width,height,count){
  let transparent=0,first,delta=0,blank=0,displacement=0
  const center=[]
  function observe(g,index){
    const data=g.getImageData(0,0,width,height).data
    if(index===0)first=data
    let sum=0,x=0,y=0
    for(let i=0;i<data.length;i+=4){
      const alpha=data[i+3]
      if(!alpha)transparent++
      else{
        sum+=alpha
        const pos=i/4
        x+=(pos%width)*alpha;y+=Math.floor(pos/width)*alpha
      }
      if(index===count-1)for(let k=0;k<4;k++)delta+=Math.abs(data[i+k]-first[i+k])
    }
    if(!sum)blank++
    center.push(sum?[x/sum,y/sum]:[width/2,height/2])
    if(index>=2){
      const [a,b,c]=center.slice(-3)
      displacement+=Math.hypot(c[0]-2*b[0]+a[0],c[1]-2*b[1]+a[1])
    }
  }
  function report(sheet,frames){
    const metrics={frameCount:count,frameSizeConsistent:frames.every(f=>f.w===width&&f.h===height),
      transparentPixelRatio:+(transparent/(width*height*count)).toFixed(6),
      averageContentJitterPx:+(displacement/Math.max(1,count-2)).toFixed(3),
      loopDelta:+(delta/(width*height*4*255)).toFixed(6),
      coordinatesComplete:frames.length===count&&frames.every(f=>f.x>=0&&f.y>=0&&f.x+f.w<=sheet.width&&f.y+f.h<=sheet.height)}
    const issues=[]
    if(blank)issues.push({code:'empty_frames',severity:'warning',message:blank+' 帧完全透明，请检查输入和动作。'})
    if(!metrics.frameSizeConsistent||!metrics.coordinatesComplete)issues.push({code:'frame_layout',severity:'error',message:'帧尺寸或坐标有误，请调整单帧尺寸。'})
    return {status:issues.some(x=>x.severity==='error')?'error':issues.length?'warning':'ok',issues,metrics}
  }
  return {observe,report}
}
export async function motion({settings:s,kind,prompt,blobs,name,signal}){
  s.kind=kind
  if(kind==='video'&&s.videoAction==='extract'){
    if(blobs.length!==1)throw new Error('请添加一个视频文件')
    return extract(blobs[0],s,name,signal)
  }
  const assets=[]
  for(const blob of blobs){
    signal.throwIfAborted()
    if(blob.type.startsWith('video/'))throw new Error('图片转视频需要静态图片，视频输入请选择「视频抽帧」')
    const img=await loadImage(blob)
    if(assets.reduce((n,a)=>n+a.width*a.height,img.width*img.height)>28000000)throw new Error('输入图片总分辨率过大，请先缩小图片')
    assets.push(img)
  }
  if(!assets.length)assets.push(artwork({...s,background:'transparent',width:512,height:512},prompt))
  const width=kind==='video'?s.width:s.cell,height=kind==='video'?s.height:s.cell
  const draw=animationFrames(assets,s,prompt,width,height)
  if(kind==='video')return record(draw,s,name,signal)
  const count=s.frames||12,columns=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/columns)
  const sheet=canvas(columns*width,rows*height),g=sheet.getContext('2d')
  const frame=canvas(width,height),fg=frame.getContext('2d',{willReadFrequently:true})
  const checks=measureFrames(width,height,count)
  const frames=[],files=[]
  for(let i=0;i<count;i++){
    signal.throwIfAborted()
    draw(fg,i/count)
    checks.observe(fg,i)
    const x=i%columns*width,y=Math.floor(i/columns)*height
    g.drawImage(frame,x,y)
    const info={index:i,x,y,w:width,h:height}
    if(s.split){
      const file=await imageFile(frame,name+'-'+String(i+1).padStart(3,'0'),'png',1,'animation','frame')
      files.push(file);info.file=file.name
    }
    frames.push(info)
  }
  const report={texture:name+'.png',fps:s.fps,loop:s.loop,frames,columns,rows,qualityReport:checks.report(sheet,frames)}
  files.unshift(await imageFile(sheet,name,'png',1,'animation','frame'))
  files.push(jsonFile(report,name+'.json'))
  return {files,report,animation:sheet,caption:count+' 帧 · '+s.fps+' fps · '+width+' × '+height+' px'}
}
