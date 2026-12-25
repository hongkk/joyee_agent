// Optional on-device suggestions for the upload queue. Do not transmit a
// selected file, its name or a thumbnail to an external analysis service.
import {ext,mediaKind,tags} from './ui.js'

const keywords=[
  [/icon|图标/i,'图标'],[/^bg[_.-]|background|背景/i,'背景'],[/hero|character|角色|人物/i,'角色'],
  [/btn|button|按钮/i,'按钮'],[/lobby|panel|面板/i,'界面'],[/explosion|effect|特效/i,'特效'],
  [/bgm|music|loop|配乐|音乐/i,'背景音乐'],[/sfx|音效/i,'音效'],[/sprite|atlas|图集|精灵/i,'精灵图集']
]
const orientation=(w,h)=>w===h?'方形':w>h?'横版':'竖版'
function nameColor(r,g,b){
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo
  if(d<26)return hi<55?'黑色':hi>212?'白色':'灰色'
  const angle=(360+(hi===r?(g-b)/d:hi===g?(b-r)/d+2:(r-g)/d+4)*60)%360
  return angle<15||angle>345?'红色':angle<42?'橙色':angle<70?'黄色':angle<155?'绿色':
    angle<190?'青色':angle<248?'蓝色':angle<290?'紫色':'粉色'
}
async function imageTags(file){
  const bitmap=await createImageBitmap(file)
  try{
    const {width,height}=bitmap
    const c=document.createElement('canvas');c.width=c.height=48
    const g=c.getContext('2d')
    g.drawImage(bitmap,0,0,48,48)
    const {data}=g.getImageData(0,0,48,48)
    const votes=new Map()
    let transparent=false
    for(let i=0;i<data.length;i+=4){
      if(data[i+3]<200)transparent=true
      if(data[i+3]<45)continue
      const color=nameColor(data[i],data[i+1],data[i+2])
      votes.set(color,(votes.get(color)||0)+1)
    }
    const color=[...votes].sort((a,b)=>b[1]-a[1])[0]?.[0]
    return [orientation(width,height),width+'×'+height,color,transparent?'透明通道':'']
  }finally{bitmap.close()}
}
function clipTags(row,kind){
  return new Promise(resolve=>{
    const tag=document.createElement(kind)
    tag.preload='metadata'
    const finish=values=>{
      clearTimeout(timer);tag.onloadedmetadata=tag.onerror=null
      tag.removeAttribute('src');tag.load();resolve(values)
    }
    const timer=setTimeout(()=>finish([]),3200)
    tag.onerror=()=>finish([])
    tag.onloadedmetadata=()=>{
      const values=[]
      if(Number.isFinite(tag.duration)&&tag.duration>0)values.push(tag.duration<2?'短片段':tag.duration<=30?'2–30 秒':'30 秒以上')
      if(tag.videoWidth&&tag.videoHeight)values.push(orientation(tag.videoWidth,tag.videoHeight),tag.videoWidth+'×'+tag.videoHeight)
      finish(values)
    }
    tag.src=row.url
  })
}
export async function recommend(row){
  const kind=mediaKind(row)
  const candidates=[...tags(row.tags),ext(row.name).toUpperCase(),...keywords.filter(([pattern])=>pattern.test(row.name)).map(([,tag])=>tag)]
  try{
    if(kind==='image'&&row.size<16*1048576&&ext(row.name)!=='svg')candidates.push(...await imageTags(row.file))
    if(kind==='audio'||kind==='video')candidates.push(...await clipTags(row,kind))
  }catch{}
  return [...new Set(candidates.filter(Boolean))].slice(0,24).join('，')
}
