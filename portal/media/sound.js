import {canvas,jsonFile} from './art.js'
import {number,synthesize,processSamples,encodePCM} from './core.mjs'

async function decode(blob,rate){
  if(blob.size>32*1048576)throw new Error('音频处理单文件最多 32 MB，请先截短音频')
  const ctx=new OfflineAudioContext(1,1,rate)
  let decoded
  try{decoded=await ctx.decodeAudioData(await blob.arrayBuffer())}
  catch{throw new Error('浏览器无法解码此音频，请尝试 WAV、MP3 或 OGG')}
  if(decoded.duration>180)throw new Error('本地音频处理一次最多 180 秒')
  const data=new Float32Array(decoded.length)
  for(let n=0;n<decoded.numberOfChannels;n++){
    const channel=decoded.getChannelData(n)
    for(let i=0;i<channel.length;i++)data[i]+=channel[i]/decoded.numberOfChannels
  }
  return data
}
async function equalize(samples,s){
  if(!s.low&&!s.mid&&!s.high)return samples
  const context=new OfflineAudioContext(1,samples.length,s.rate)
  const source=context.createBufferSource()
  source.buffer=context.createBuffer(1,samples.length,s.rate)
  source.buffer.copyToChannel(samples,0)
  let prev=source
  for(const [type,frequency,gain] of [['lowshelf',210,s.low],['peaking',1200,s.mid],['highshelf',Math.min(5400,s.rate*.38),s.high]]){
    const filter=context.createBiquadFilter()
    filter.type=type;filter.frequency.value=frequency;filter.gain.value=gain||0
    prev.connect(filter);prev=filter
  }
  prev.connect(context.destination);source.start()
  return (await context.startRendering()).getChannelData(0)
}
function merge(tracks,s){
  const len=s.combine==='concat'?tracks.reduce((n,a)=>n+a.length,0):Math.max(...tracks.map(t=>t.length))
  if(len>s.rate*180)throw new Error('合成时长超过 180 秒')
  const out=new Float32Array(len)
  let offset=0
  for(const track of tracks){
    for(let i=0;i<track.length;i++)out[offset+i]+=track[i]
    if(s.combine==='concat')offset+=track.length
  }
  return out
}
export function waveformCanvas(samples){
  const c=canvas(900,190),g=c.getContext('2d')
  const grad=g.createLinearGradient(0,0,c.width,0)
  grad.addColorStop(0,'#7edcf1');grad.addColorStop(.5,'#9e90ff');grad.addColorStop(1,'#d994f2')
  g.fillStyle=grad
  for(let i=0;i<300;i++){
    const from=Math.floor(i*samples.length/300),end=Math.floor((i+1)*samples.length/300)
    let peak=0
    for(let j=from;j<end;j++)peak=Math.max(peak,Math.abs(samples[j]))
    const h=Math.max(1,peak*90)
    g.fillRect(i*3,c.height/2-h,2,h*2)
  }
  return c
}
export async function audio({settings:s,prompt,blobs,name}){
  s.rate=number(s.rate,8000,48000,44100);s.bits=s.bits===8?8:16
  if(blobs.length>12)throw new Error('最多可混合或批处理 12 段音频')
  let tracks=[]
  for(let i=0;i<blobs.length;i++){
    const decoded=await decode(blobs[i],s.rate)
    const offset=Math.round(number(s['offset'+i],0,90,0)*s.rate)
    const body=new Float32Array(offset+decoded.length)
    const gain=number(s['volume'+i],0,200,100)/100
    for(let k=0;k<decoded.length;k++)body[k+offset]=decoded[k]*gain
    tracks.push({body,kind:'processed'})
    if(tracks.reduce((n,t)=>n+t.body.length,0)>s.rate*360)throw new Error('总时长请控制在 6 分钟内')
  }
  if(tracks.length>1&&s.combine!=='batch')tracks=[{body:merge(tracks.map(x=>x.body),s),kind:'mixed'}]
  if(!tracks.length)tracks=Array.from({length:s.variants||1},(_,i)=>synthesize(s,prompt,i))
  const files=[]
  for(let i=0;i<tracks.length;i++){
    const samples=processSamples(await equalize(tracks[i].body,s),s),kind=tracks[i].kind
    const stem=tracks.length>1?name+'-'+(i+1):name
    files.push({name:stem+'.wav',blob:new Blob([encodePCM(samples,s.rate,s.bits)],{type:'audio/wav'}),category:'audio',subcategory:kind==='music'?'bgm':blobs.length?'':'sfx',
      duration:samples.length/s.rate,wave:s.spectrum?(await import('./tools.js')).analyzePlot(samples,s.rate):waveformCanvas(samples)})
  }
  if(s.recipe)files.push(jsonFile({kind:'audio',version:1,settings:s,prompt,files:files.map(x=>x.name)},name+'-audio.json'))
  return {files,caption:s.rate+' Hz · '+s.bits+' 位 · 单声道 WAV'}
}
