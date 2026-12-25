import {random,seed,tau,shapeFromText,colorFromText,mix} from './core.mjs'
export {random,seed,tau,clamp,number,rgb,colorFromText,mix} from './core.mjs'
export function canvas(w,h){
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<1||h<1||w*h>16777216||w>8192||h>8192)throw new Error('画布大小无效。单边最长 8192 像素，面积最多 1677 万像素。')
  const c=document.createElement('canvas')
  c.width=Math.round(w);c.height=Math.round(h)
  return c
}
const light=(c,t)=>mix(c,'#ffffff',t)
const dark=(c,t)=>mix(c,'#14092d',t)
function gradient(g,x1,y1,x2,y2,colors){
  const v=g.createLinearGradient(x1,y1,x2,y2)
  colors.forEach((c,i)=>v.addColorStop(i/(colors.length-1),c))
  return v
}
function round(g,x,y,w,h,r,color){
  g.fillStyle=color;g.beginPath();g.roundRect(x,y,w,h,r);g.fill()
}
function ellipse(g,x,y,rx,ry,color){
  g.fillStyle=color;g.beginPath();g.ellipse(x,y,rx,ry,0,0,tau);g.fill()
}
function poly(g,points,color){
  g.fillStyle=color;g.beginPath()
  for(const [x,y] of points)g.lineTo(x,y)
  g.closePath();g.fill()
}
function shine(g,x,y,r){
  const grad=g.createRadialGradient(x,y,.1,x,y,r*1.75)
  grad.addColorStop(0,'#ffffffac');grad.addColorStop(1,'#ffffff00')
  ellipse(g,x,y,r*1.75,r*1.75,grad)
  poly(g,[[x,y-r],[x+r*.17,y-r*.17],[x+r*.72,y],[x+r*.17,y+r*.17],[x,y+r],[x-r*.17,y+r*.17],[x-r*.72,y],[x-r*.17,y-r*.17]],'#fff')
}
function sky(g,w,h,c,rand,prompt){
  const night=/夜|星空|宇宙|night|dark/i.test(prompt),sunset=/日落|黄昏|夕阳|晚霞|sunset/i.test(prompt)
  const base=sunset?'#fd8c77':night?'#45349a':c
  g.fillStyle=gradient(g,0,0,0,h*.85,[dark(base,night?.72:.12),light(base,.16),night?'#9f92ff':sunset?'#ffde96':'#deffff'])
  g.fillRect(0,0,w,h)
  if(night)for(let i=0;i<130;i++){
    const size=(.001+rand()*.002)*Math.min(w,h)
    ellipse(g,rand()*w,rand()*h*.62,size,size,'#ffffffb8')
  }
  const x=w*(.23+rand()*.53),y=h*.34,r=Math.min(w,h)*.103
  const halo=g.createRadialGradient(x,y,r*.7,x,y,r*3.5)
  halo.addColorStop(0,'#ffedab99');halo.addColorStop(1,'#fff8df00')
  ellipse(g,x,y,r*3.5,r*3.5,halo);ellipse(g,x,y,r,r,night?'#e3e6ff':'#fff8ce')
  for(let i=0;i<7;i++){
    const x=rand()*w,y=(rand()*.32+.15)*h,s=(.04+rand()*.07)*w
    for(let k=0;k<4;k++)ellipse(g,x+(k-1.5)*s*.4,y-s*Math.sin(k)*.1,s*.48,s*.135,'#ffffff23')
  }
  for(let layer=0;layer<4;layer++){
    const fill=dark(base,.06+layer*.19)
    const points=[[0,h],[0,h*(.55+layer*.11)]]
    for(let i=0;i<=18;i++)points.push([i*w/18,(.55+layer*.105+Math.sin(i*.62+layer*2)*.048-rand()*.09)*h])
    points.push([w,h])
    poly(g,points,gradient(g,0,h*.48,0,h,[light(fill,.2),dark(fill,.16)]))
    if(layer>1)for(let k=0;k<65;k++){
      const t=rand()*17.98,i=t|0,p=points[i+2],q=points[i+3]
      const foot=p[1]+(q[1]-p[1])*(t-i)+1,center=w*t/18,ht=(rand()*.11+.03)*h*(layer===2?.55:1)
      for(let j=0;j<3;j++){
        const b=foot-j*.21*ht,d=(.21-j*.035)*ht
        poly(g,[[center-d,b],[center,b-.56*ht],[center+d,b]],fill)
      }
    }
  }
}
function tile(g,c,rand){
  const n=8
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const centerX=(x+.5*(y%2))*512/n,centerY=y*512/n
    const shade=light(dark(c,rand()*.18),rand()*.12)
    for(const ox of [0,-512]) {
      round(g,centerX+ox,centerY,63,63,9,dark(shade,.44))
      round(g,centerX+ox+2,centerY+2,59,54,8,gradient(g,0,centerY,0,centerY+60,[light(shade,.28),shade]))
      round(g,centerX+ox+9,centerY+6,24,3,2,'#ffffff66')
    }
  }
}
function gem(g,c,rand){
  const n=7,v=rand()*.45
  const points=Array.from({length:n},(_,i)=>[256+Math.sin(i*tau/n+v)*198,244-Math.cos(i*tau/n+v)*196])
  const inset=points.map(([x,y])=>[242+.53*(x-256),219+.55*(y-244)])
  poly(g,points.map(([x,y])=>[x,y+24]),dark(c,.7))
  poly(g,points,c)
  for(let i=0;i<n;i++){
    const next=(i+1)%n
    const base=(i===0||i===n-1)?light(c,.4+rand()*.48):dark(c,.1+rand()*.44)
    poly(g,[points[i],points[next],inset[i]],base)
    poly(g,[points[next],inset[i],inset[next]],light(c,rand()*.45))
  }
  poly(g,inset,gradient(g,175,124,350,364,[light(c,.72),light(c,.04),dark(c,.19)]))
  g.lineWidth=3;g.strokeStyle='#ffffff73';g.stroke()
  shine(g,inset[n-1][0],inset[n-1][1],46)
}
function badge(g,c,shape){
  const draw=(dy,color)=>{
    g.save();g.translate(0,dy)
    if(shape==='heart'){
      g.fillStyle=color;g.beginPath();g.moveTo(256,440)
      g.bezierCurveTo(226,414,54,291,54,173)
      g.bezierCurveTo(54,42,204,25,256,131)
      g.bezierCurveTo(308,25,458,42,458,173)
      g.bezierCurveTo(458,291,286,414,256,440);g.closePath();g.fill()
    }else{
      const points=Array.from({length:10},(_,i)=>{const a=tau*i/10,r=i%2?108:208;return [256+Math.sin(a)*r,252-Math.cos(a)*r]})
      poly(g,points,color);g.lineJoin='round';g.lineWidth=20;g.strokeStyle=color;g.stroke()
    }
    g.restore()
  }
  draw(26,dark(c,.64));draw(12,dark(c,.23))
  draw(0,gradient(g,103,64,280,435,[light(c,.49),c,dark(c,.18)]))
  g.save();g.translate(shape==='heart'?145:208,shape==='heart'?120:172);g.rotate(-.48)
  ellipse(g,0,0,40,13,'#ffffffaa');g.restore()
  shine(g,shape==='heart'?362:330,shape==='heart'?100:166,30)
}
function coin(g,c){
  ellipse(g,256,269,201,204,dark(c,.62))
  ellipse(g,256,258,201,201,dark(c,.35))
  ellipse(g,256,244,202,202,gradient(g,94,46,345,440,[light(c,.78),c,light(c,.54),c]))
  ellipse(g,256,244,163,163,dark(c,.34))
  ellipse(g,256,251,155,151,gradient(g,167,121,307,394,[c,light(c,.42),c]))
  const points=Array.from({length:10},(_,i)=>{const a=tau*i/10,r=i%2?58:115;return [256+Math.sin(a)*r,241-Math.cos(a)*r]})
  poly(g,points.map(([x,y])=>[x,y+10]),dark(c,.35))
  poly(g,points,gradient(g,196,147,321,346,[light(c,.8),light(c,.18)]))
  shine(g,121,98,48)
}
function buttonArt(g,c,text){
  round(g,16,164,480,206,75,dark(c,.68))
  round(g,16,146,480,206,75,dark(c,.34))
  round(g,16,139,480,196,74,gradient(g,0,139,0,335,[light(c,.54),c,dark(c,.04)]))
  round(g,32,148,448,85,54,gradient(g,0,148,0,239,['#ffffff87','#ffffff10']))
  g.textBaseline='middle';g.textAlign='center';g.font='900 80px "Microsoft YaHei", system-ui'
  g.lineWidth=10;g.lineJoin='round';g.strokeStyle=dark(c,.43);g.strokeText(text,256,244,405)
  g.fillStyle='#fff';g.fillText(text,256,241,405)
  shine(g,427,156,23)
}
export function artwork(settings,prompt,index=0){
  const {width=512,height=512}=settings
  const shape=!settings.shape||settings.shape==='auto'?shapeFromText(prompt):settings.shape
  const defaultColor={button:'#31c975',heart:'#ff425e',coin:'#ffb122',star:'#ffb524',gem:'#29c8ec',landscape:'#53adff',tile:'#55ae96'}[shape]
  const c=settings.customColor?settings.color:colorFromText(prompt,defaultColor)
  const asset=canvas(width,height),g=asset.getContext('2d'),rand=random(seed(prompt+'|'+(settings.seed||'1')+'|'+index))
  if(settings.background&&settings.background!=='transparent'){
    g.fillStyle=settings.background==='color'?settings.bgColor:settings.background
    g.fillRect(0,0,asset.width,asset.height)
  }else if(settings.format==='jpg'&&settings.alpha!=='split'){
    g.fillStyle=settings.bgColor||'#ffffff'
    g.fillRect(0,0,asset.width,asset.height)
  }
  if(shape==='landscape')sky(g,asset.width,asset.height,c,rand,prompt)
  else if(shape==='tile'){g.scale(width/512,height/512);tile(g,c,rand)}
  else{
    const s=shape==='button'?Math.min(width/512,height/255):Math.min(width,height)/512
    g.translate(width*.5,height*.5);g.scale(s,s);g.translate(-256,-256)
    if(shape==='gem')gem(g,c,rand)
    if(shape==='heart'||shape==='star')badge(g,c,shape)
    if(shape==='coin')coin(g,c)
    if(shape==='button')buttonArt(g,c,settings.label||prompt.match(/[“「"](.{1,18}?)[”」"]/)?.[1]||(/下载/.test(prompt)?'立即下载':'开始游戏'))
    if(settings.sparkles!==false){
      for(let i=0;i<5;i++){
        const a=rand()*tau
        shine(g,256+Math.cos(a)*(190+rand()*45),242+Math.sin(a)*(shape==='button'?98:202),9+rand()*10)
      }
    }
  }
  return asset
}
export function toBlob(source,format='png',quality=.92){
  return new Promise((resolve,reject)=>source.toBlob(blob=>blob?resolve(blob):reject(new Error('导出图片失败，请降低输出尺寸')),'image/'+(format==='jpg'?'jpeg':format),quality))
}
export async function imageFile(source,name,format='png',quality=.92,category='image',subcategory=''){
  const blob=await toBlob(source,format,quality)
  const extension=blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]
  return {name:name+'.'+extension,blob,category,subcategory,width:source.width,height:source.height}
}
export function jsonFile(data,name='manifest.json'){
  return {name,blob:new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),category:'',subcategory:''}
}
export async function loadImage(blob){
  let bitmap
  try{bitmap=await createImageBitmap(blob)}
  catch{
    const img=new Image(),uri=URL.createObjectURL(blob)
    try{img.src=uri;await img.decode();bitmap=img}catch{throw new Error('图片解码失败，请改用 PNG、JPEG 或 WebP')}
    finally{URL.revokeObjectURL(uri)}
  }
  try{
    const c=canvas(bitmap.width,bitmap.height)
    c.getContext('2d',{willReadFrequently:true}).drawImage(bitmap,0,0)
    return c
  }finally{bitmap.close?.()}
}
