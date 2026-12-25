// Shared, deterministic math and PCM generators. No DOM, I/O or service access.
export const clamp=(value,low,high)=>Math.max(low,Math.min(high,value))
export const number=(value,low,high,fallback=low)=>Number.isFinite(+value)&&value!==''?clamp(+value,low,high):fallback
export const tau=Math.PI*2
export function seed(text){
  let v=2166136261
  for(let i=0;i<text.length;i++)v=Math.imul(v^text.charCodeAt(i),16777619)
  return v>>>0
}
export function random(initial){
  let n=initial>>>0
  return ()=>{n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296}
}
export function rgb(color){
  const n=parseInt(color.replace('#',''),16)
  return [n>>16,n>>8&255,n&255]
}
export function mix(c,other,t){
  const b=rgb(other)
  return '#'+rgb(c).map((v,i)=>Math.round(v*(1-t)+b[i]*t).toString(16).padStart(2,'0')).join('')
}
export function colorFromText(s,fallback){
  const code=s.match(/#[a-f0-9]{6}\b/i)
  if(code)return code[0]
  const colors=[
    [/金色|金黄|gold/i,'#ffb725'],[/粉红|粉色|pink/i,'#fa569e'],[/红|red/i,'#f04360'],[/紫|violet|purple/i,'#9655ff'],
    [/橘|橙|orange/i,'#ff771d'],[/黄|yellow/i,'#ffe230'],[/青|cyan|teal/i,'#12d9c8'],[/蓝|blue/i,'#388bff'],
    [/绿|green/i,'#39d679'],[/白|white/i,'#eae6e2'],[/黑|black/i,'#37405b']]
  return colors.find(([pattern])=>pattern.test(s))?.[1]||fallback
}
export function shapeFromText(text){
  return [[/按钮|button|立即|下载|开始|CTA/i,'button'],[/金币|coin|硬币/i,'coin'],[/爱心|心形|heart/i,'heart'],
    [/星形|星星|star/i,'star'],[/风景|山|日出|森林|天空|夜景|背景|sky|landscape/i,'landscape'],
    [/纹理|砖块|瓷砖|texture/i,'tile'],[/水晶|钻石|宝石|crystal|gem/i,'gem']].find(([re])=>re.test(text))?.[1]||'gem'
}
function waveform(phase,shape){
  const t=phase-Math.floor(phase)
  if(shape==='triangle')return 1-4*Math.abs(t-.5)
  if(shape==='square')return t<.45?.55:-.55
  if(shape==='saw')return (t-.5)*1.35
  return Math.sin(t*tau)
}
const note=n=>440*2**((n-69)/12)
function timbre(prompt,type){
  if(type&&type!=='auto')return type
  return [[/音乐|BGM|背景乐|旋律|loop|theme/i,'music'],[/金币|奖励|coin|pickup/i,'coin'],[/胜利|成功|通关|win|victory/i,'win'],
    [/失败|结算|lose|fail/i,'fail'],[/跳跃|弹跳|jump/i,'jump'],[/激光|射击|laser/i,'laser'],[/爆炸|打击|碰撞|hit|boom/i,'hit'],
    [/风|掠过|滑动|swoosh|whoosh/i,'swoosh'],[/点击|按钮|click|tap/i,'click']].find(([re])=>re.test(prompt))?.[1]||'coin'
}
export function synthesize(s,prompt,variant){
  const sampleRate=s.rate||44100,kind=timbre(prompt,s.preset)
  const rng=random(seed(prompt+'|'+s.seed+'|'+variant))
  const tempo=/快|轻快|欢快|fast|dance/i.test(prompt)?138:/慢|舒缓|忧伤|slow|relax/i.test(prompt)?78:118
  const bpm=number(s.bpm,40,240,tempo),beat=60/bpm
  const music=kind==='music',sad=s.style==='minor'||/悲伤|阴暗|暗黑|sad|minor/i.test(prompt)
  const length=music?beat*4*(s.bars||4):number(s.duration,.08,10,.8)
  if(length>90)throw new Error('音乐长度超过 90 秒，请减少小节数或提高节拍速度')
  const body=new Float32Array(Math.round(length*sampleRate))
  const shift=(s.pitch||0)+(/低沉|低音|厚重|bass/i.test(prompt)?-12:/高音|清脆|清亮|bright/i.test(prompt)?5:0)
  const base=2**((shift+(variant?Math.round((rng()-.5)*6):0))/12)
  const root=53+Math.floor(rng()*8)
  const wave=s.style==='arcade'?'square':s.style==='soft'?'triangle':s.wave||'sine'
  function tone(start,duration,hz,endHz,gain,shape=wave,decay=3,noise=0){
    let phase=0,filtered=0
    const first=Math.floor(sampleRate*start),last=Math.floor(duration*sampleRate)
    for(let i=0;i<last&&first+i<body.length;i++){
      const t=i/last, f=base*hz*(endHz/hz)**t
      phase+=Math.min(f,sampleRate*.42)/sampleRate
      filtered+=.22*((rng()*2-1)-filtered)
      const envelope=Math.min(1,i/(sampleRate*.004))*Math.min(1,(last-i)/(sampleRate*.025))*Math.exp(-decay*t)
      const value=(1-noise)*waveform(phase,shape)+noise*filtered*2.5
      body[first+i]+=gain*envelope*value
    }
  }
  if(music){
    const chords=sad?[[0,3,7],[8,12,15],[3,7,10],[10,14,17]]:[[0,4,7],[7,11,14],[9,12,16],[5,9,12]]
    const bars=s.bars||4
    for(let b=0;b<bars;b++){
      const chord=chords[b%4],time=b*4*beat
      for(let i=0;i<4;i++){
        const at=time+i*beat,bass=note(root-12+chord[i===3?2:0])
        tone(at,beat*.87,bass,bass,.22,'triangle',1.4)
        tone(at,.15,142,42,.33,'sine',4)
        if(i%2===1)tone(at,.15,165,130,.17,'sine',3,.8)
        tone(at+.5*beat,.065,5500,3200,.115,'sine',3,.95)
        for(let j=0;j<2;j++){
          const n=chord[Math.floor(rng()*chord.length)]
          const lead=note(root+n+(j===0?12:0))
          tone(at+j*beat*.5,.62*beat,lead,lead,.13,wave,2.3)
          tone(at+j*beat*.5,.39*beat,lead*2,lead*2,.035,'sine',3.2)
        }
      }
      for(const n of chord)tone(time,beat*3.95,note(root+n),note(root+n),.072,'sine',.7)
    }
  }else if(['coin','win','fail'].includes(kind)){
    const sequence=kind==='coin'?[12,19]:kind==='win'?[0,4,7,12,16,19]:[7,3,0,-7]
    for(let i=0;i<sequence.length;i++){
      const f=note(root+12+sequence[i]),at=(kind==='coin'?.19:.72)*i*length/(sequence.length-1)
      tone(at,Math.min(.5*length+(i===sequence.length-1?.25:0),length-at),f,kind==='fail'?f*.86:f,.45,wave,2.7)
      tone(at,length-at,f*2.01,f*2,.10,'sine',5)
    }
  }else if(kind==='jump')tone(0,length,235,1050,.48,wave,1.6)
  else if(kind==='laser')tone(0,length,1850,95,.5,wave,2.2,.05)
  else if(kind==='click'){tone(0,Math.min(.11,length),875,260,.6,wave,5);tone(0,.04,2020,740,.16,'sine',3,.75)}
  else if(kind==='hit'){tone(0,length,148,28,.74,'sine',5,.53);tone(0,length*.75,320,48,.3,'triangle',4,.15)}
  else tone(0,length,230,77,.62,'sine',1,.9)
  return {body,kind}
}
export function encodePCM(samples,rate,bits){
  const bytes=bits/8,buffer=new ArrayBuffer(44+samples.length*bytes),view=new DataView(buffer)
  const text=(p,s)=>{for(let i=0;i<s.length;i++)view.setUint8(p+i,s.charCodeAt(i))}
  const u16=(p,n)=>view.setUint16(p,n,true),u32=(p,n)=>view.setUint32(p,n,true)
  text(0,'RIFF');u32(4,buffer.byteLength-8);text(8,'WAVE');text(12,'fmt ');u32(16,16);u16(20,1);u16(22,1)
  u32(24,rate);u32(28,rate*bytes);u16(32,bytes);u16(34,bits);text(36,'data');u32(40,samples.length*bytes)
  for(let i=0;i<samples.length;i++){
    const value=clamp(samples[i],-1,1)
    if(bits===8)view.setUint8(44+i,Math.round((value+1)*127.5))
    else view.setInt16(44+i*2,Math.round(value<0?value*32768:value*32767),true)
  }
  return new Uint8Array(buffer)
}
export function processSamples(samples,s){
  const rate=s.rate,from=Math.round((s.from||0)*rate),to=s.to?Math.min(samples.length,Math.round(s.to*rate)):samples.length
  if(from>=to||from<0)throw new Error('裁剪开始时间需小于结束时间且在音频范围内')
  const speed=number(s.speed,.25,3,1),loops=number(s.repeats,1,8,1)
  const size=Math.round((to-from)/speed),length=size*loops
  if(length>rate*180||length*(s.bits/8)>16*1048576-44)throw new Error('处理结果过长，请降低采样率或减少循环次数')
  const out=new Float32Array(length)
  const fadeA=(s.fadeIn||0)*rate,fadeB=(s.fadeOut||0)*rate
  const delay=Math.floor(.135*rate),echo=(s.echo||0)/100
  let peak=0
  for(let i=0;i<length;i++){
    const offset=i%size
    const p=clamp((s.reverse?to-1-offset*speed:from+offset*speed),from,to-1)
    const j=Math.floor(p),mix=p-j
    const raw=(samples[j]*(1-mix)+samples[Math.min(to-1,j+1)]*mix)+(i>=delay?out[i-delay]*echo:0)
    const edge=loops>1?Math.min(1,offset/(rate*.003),(size-offset)/(rate*.003)):1
    out[i]=raw*edge*(fadeA?Math.min(1,i/fadeA):1)*(fadeB?Math.min(1,(length-i)/fadeB):1)
    peak=Math.max(peak,Math.abs(out[i]))
  }
  const gain=(s.gain??85)/100*(s.normalize&&peak>0?.96/peak:1)
  for(let i=0;i<length;i++)out[i]=clamp(out[i]*gain,-1,1)
  return out
}
