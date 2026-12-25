import {artwork,canvas,clamp,imageFile,jsonFile,loadImage,number,rgb} from './art.js'

function pixels(c){return c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height)}
function cut(source,x,y,w,h){
  const part=canvas(w,h)
  part.getContext('2d',{willReadFrequently:true}).drawImage(source,x,y,w,h,0,0,w,h)
  return part
}
function removeBackdrop(source,mode,tolerance,key){
  if(!mode||mode==='none')return
  const {width:w,height:h}=source,img=pixels(source),a=img.data
  const colors={green:'#00ff00',blue:'#0000ff',magenta:'#ff00ff',custom:key||'#ffffff'}
  const color=colors[mode]?rgb(colors[mode]):Array.from(a.subarray(0,3))
  const delta=i=>Math.sqrt((a[i]-color[0])**2+(a[i+1]-color[1])**2+(a[i+2]-color[2])**2)
  const cutoff=number(tolerance,0,255,38)*Math.sqrt(3)
  if(mode==='edge'){
    const q=new Uint32Array(w*h),visited=new Uint8Array(w*h)
    let read=0,end=0
    const add=i=>{
      if(visited[i])return
      visited[i]=1
      if(a[i*4+3]===0||delta(i*4)<=cutoff)q[end++]=i
    }
    for(let x=0;x<w;x++){add(x);add((h-1)*w+x)}
    for(let y=1;y<h-1;y++){add(y*w);add(y*w+w-1)}
    while(read<end){
      const i=q[read++]
      a[4*i+3]=0
      if(i%w>0)add(i-1);if(i%w<w-1)add(i+1)
      if(i>=w)add(i-w);if(i<(h-1)*w)add(i+w)
    }
  }else{
    for(let i=0;i<a.length;i+=4)a[i+3]*=clamp((delta(i)-cutoff)/12,0,1)
  }
  source.getContext('2d').putImageData(img,0,0)
}
function trim(source){
  const {width:w,height:h}=source,a=pixels(source).data
  let x0=w,x1=-1,y0=h,y1=-1
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(a[(y*w+x)*4+3]>8){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)
  }
  if(x1<0)throw new Error('处理结果完全透明，请降低容差')
  return cut(source,x0,y0,x1-x0+1,y1-y0+1)
}
function transform(input,s){
  const x=Math.round(number(s.left,0,input.width-1)),y=Math.round(number(s.top,0,input.height-1))
  const w=number(s.cropWidth,1,input.width-x,input.width-x),h=number(s.cropHeight,1,input.height-y,input.height-y)
  let source=cut(input,x,y,w,h)
  removeBackdrop(source,s.remove,s.tolerance,s.keyColor)
  if(s.trim)source=trim(source)
  const swapped=s.rotate===90||s.rotate===270
  const naturalW=swapped?source.height:source.width,naturalH=swapped?source.width:source.height
  const out=canvas(s.width||naturalW,s.height||naturalH),g=out.getContext('2d',{willReadFrequently:true})
  const ratio=out.width/naturalW,vertical=out.height/naturalH
  const k=s.fit==='cover'?Math.max(ratio,vertical):Math.min(ratio,vertical)
  if(s.format==='jpg'||s.opaque){g.fillStyle=s.bgColor||'#fff';g.fillRect(0,0,out.width,out.height)}
  g.save()
  g.imageSmoothingEnabled=!s.pixel
  g.imageSmoothingQuality='high'
  g.filter='brightness('+(s.brightness??100)+'%) contrast('+(s.contrast??100)+'%) saturate('+(s.saturation??100)+'%) hue-rotate('+(s.hue||0)+'deg)'
  g.translate(out.width/2,out.height/2)
  g.scale((s.flipX?-1:1)*(s.fit==='stretch'?ratio:k),(s.flipY?-1:1)*(s.fit==='stretch'?vertical:k))
  g.rotate((s.rotate||0)*Math.PI/180)
  g.drawImage(source,-source.width/2,-source.height/2)
  g.restore()
  return out
}
function splitAlpha(source){
  const data=pixels(source),mask=new ImageData(source.width,source.height)
  const result=canvas(2*source.width,source.height),g=result.getContext('2d')
  for(let p=0;p<data.data.length;p+=4){
    const alpha=data.data[p+3]
    mask.data[p]=mask.data[p+1]=mask.data[p+2]=alpha
    mask.data[p+3]=data.data[p+3]=255
  }
  g.putImageData(data,0,0);g.putImageData(mask,source.width,0)
  return result
}
function mergeAlpha(source){
  if(source.width%2)throw new Error('RGB+Alpha 分屏图宽度应为偶数')
  const half=source.width/2,g=source.getContext('2d')
  const left=g.getImageData(0,0,half,source.height),right=g.getImageData(half,0,half,source.height)
  for(let p=0;p<left.data.length;p+=4)left.data[p+3]=Math.round((right.data[p]+right.data[p+1]+right.data[p+2])/3)
  const out=canvas(half,source.height);out.getContext('2d').putImageData(left,0,0)
  return out
}
async function layers(source,s,name){
  const files=[],original=pixels(source),n=number(s.layers,2,6,3)
  if(source.width*source.height*n>25000000)throw new Error('分层后像素过多，请先缩小图片')
  for(let layer=0;layer<n;layer++){
    const out=canvas(source.width,source.height),g=out.getContext('2d')
    const data=new ImageData(new Uint8ClampedArray(original.data),source.width,source.height)
    for(let i=0;i<data.data.length;i+=4){
      const v=data.data[i]*.2126+data.data[i+1]*.7152+data.data[i+2]*.0722
      if(Math.floor(n*v/256)!==layer)data.data[i+3]=0
    }
    g.putImageData(data,0,0)
    files.push(await imageFile(out,name+'-layer-'+(layer+1)))
  }
  return files
}
async function diff(a,b,s,name){
  if(!b)throw new Error('请选择两张图片进行比较')
  const out=canvas(a.width,a.height),g=out.getContext('2d')
  g.drawImage(b,0,0,a.width,a.height)
  const before=pixels(a).data,after=pixels(out).data,delta=g.createImageData(a.width,a.height)
  const limit=number(s.tolerance,0,255,12)
  let changed=0,total=0,max=0
  for(let i=0;i<before.length;i+=4){
    const d=Math.max(...[0,1,2,3].map(j=>Math.abs(before[i+j]-after[i+j])))
    if(d>limit)changed++
    total+=d;max=Math.max(max,d)
    if(d>limit){delta.data[i]=255;delta.data[i+1]=20;delta.data[i+2]=110;delta.data[i+3]=255}
    else{delta.data[i]=before[i];delta.data[i+1]=before[i+1];delta.data[i+2]=before[i+2];delta.data[i+3]=before[i+3]*.33}
  }
  g.putImageData(delta,0,0)
  const report={width:a.width,height:a.height,threshold:limit,changed,total:a.width*a.height,percent:+(100*changed/(a.width*a.height)).toFixed(3),meanDelta:+(total/(a.width*a.height)).toFixed(3),maxDelta:max}
  return {files:[await imageFile(out,name+'-diff'),jsonFile(report,name+'-diff.json')],report,caption:'差异像素 '+report.percent+'% · 最大通道差 '+max}
}
export async function processImages({settings:s,prompt,blobs,name}){
  const files=[]
  if(s.operation==='diff'){
    if(blobs.length!==2)throw new Error('请添加两张待比较的图片')
    return diff(await loadImage(blobs[0]),await loadImage(blobs[1]),s,name)
  }
  const count=blobs.length||(s.variants||1)
  if(count>32)throw new Error('单次处理最多 32 张图片')
  for(let i=0;i<count;i++){
    let source=blobs.length?await loadImage(blobs[i]):artwork(s,prompt,i)
    if(s.alpha==='merge')source=mergeAlpha(source)
    if(blobs.length)source=transform(source,s)
    if(s.alpha==='split')source=splitAlpha(source)
    const label=count>1?name+'-'+(i+1):name
    if(s.operation==='layers')files.push(...await layers(source,s,label))
    else files.push(await imageFile(source,label,s.format||'png',(s.quality||92)/100))
  }
  return {files}
}
// Foreground components use four-neighbour connectivity. Use alpha if the
// image contains transparent borders, otherwise compare with the corner color.
export function detectBoxes(source,tolerance=32,minArea=16){
  const {width:w,height:h}=source
  if(w*h>9000000)throw new Error('自动分析请使用 900 万像素以内的图集')
  const a=pixels(source).data,mask=new Uint8Array(w*h),q=new Uint32Array(w*h),boxes=[]
  const alpha=a[3]<20
  for(let i=0;i<w*h;i++){
    const p=4*i
    if(a[p+3]>20&&(alpha||Math.max(Math.abs(a[p]-a[0]),Math.abs(a[p+1]-a[1]),Math.abs(a[p+2]-a[2]))>tolerance))mask[i]=1
  }
  let end=0
  const push=i=>{if(mask[i]){mask[i]=0;q[end++]=i}}
  for(let k=0;k<mask.length;k++){
    if(!mask[k])continue
    end=0;push(k)
    let read=0,x0=w,y0=h,x1=0,y1=0
    while(read<end){
      const p=q[read++],x=p%w,y=(p/w)|0
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1)
      if(x)push(p-1);if(x+1<w)push(p+1)
      if(y)push(p-w);if(y+1<h)push(p+w)
    }
    if(end>=minArea&&x1>x0&&y1>y0)boxes.push({x:x0,y:y0,w:x1-x0+1,h:y1-y0+1})
    if(boxes.length>120)throw new Error('检测到超过 120 个元素，请增大最小面积或改用网格切片')
  }
  return boxes.sort((x,y)=>x.y-y.y||x.x-y.x)
}
function grid(w,h,cols,rows,padding=0){
  if(cols*rows>120)throw new Error('单次最多 120 个切片')
  const boxes=[]
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const x=Math.round(w*col/cols),y=Math.round(h*row/rows)
    const width=Math.round(w*(col+1)/cols)-x-2*padding,height=Math.round(h*(row+1)/rows)-y-2*padding
    if(width<1||height<1)throw new Error('图集过小或内边距过大')
    boxes.push({x:x+padding,y:y+padding,w:width,h:height})
  }
  return boxes
}
export async function sprite({settings:s,prompt,blobs,name}){
  const method=s.method||'grid',cols=s.cols||3,rows=s.rows||3
  let sheet,boxes
  if(method==='pack'){
    if(!blobs.length)throw new Error('请选择多张图片以合成图集')
    if(blobs.length>120)throw new Error('单张图集最多可合并 120 张图片')
    const size=s.cell||128
    sheet=canvas(cols*size,Math.ceil(blobs.length/cols)*size)
    boxes=grid(sheet.width,sheet.height,cols,Math.ceil(blobs.length/cols),s.padding).slice(0,blobs.length)
    const g=sheet.getContext('2d')
    for(let i=0;i<blobs.length;i++){
      const img=await loadImage(blobs[i]),b=boxes[i]
      const k=Math.min(b.w/img.width,b.h/img.height)
      g.drawImage(img,b.x+(b.w-img.width*k)/2,b.y+(b.h-img.height*k)/2,img.width*k,img.height*k)
    }
  }else{
    if(blobs.length>1)throw new Error('拆分只需要一张图。多张图片请选「合成图集」')
    if(blobs.length)sheet=await loadImage(blobs[0])
    else{
      const size=s.cell||128,shapes=['gem','heart','coin','star','button']
      sheet=canvas(cols*size,rows*size)
      const g=sheet.getContext('2d')
      if(cols*rows>120)throw new Error('单次生成最多 120 格')
      for(let i=0;i<cols*rows;i++){
        const shape=s.shape==='varied'?shapes[i%shapes.length]:s.shape
        const frame=artwork({...s,shape,width:size,height:size,sparkles:false},prompt,i)
        g.drawImage(frame,(i%cols)*size,Math.floor(i/cols)*size)
      }
    }
    if(method==='auto')boxes=detectBoxes(sheet,s.tolerance,s.minArea)
    else if(method==='nine'){
      const x=Math.floor(number(s.borderX,1,(sheet.width-1)/2,sheet.width/3))
      const y=Math.floor(number(s.borderY,1,(sheet.height-1)/2,sheet.height/3))
      if(!x||!y)throw new Error('图片太小，无法切分九宫格')
      const X=[0,x,sheet.width-x,sheet.width],Y=[0,y,sheet.height-y,sheet.height]
      boxes=Array.from({length:9},(_,i)=>{const row=Math.floor(i/3),col=i%3;return {x:X[col],y:Y[row],w:X[col+1]-X[col],h:Y[row+1]-Y[row]}})
    }else boxes=grid(sheet.width,sheet.height,cols,rows,s.padding)
  }
  if(!boxes.length)throw new Error('没有检测到元素。可降低最小面积或改用固定网格。')
  return spriteResult(sheet,boxes,name,method,s.split!==false)
}
export async function spriteResult(sheet,boxes,name,method,split){
  if(!boxes.length||boxes.length>120)throw new Error('请选择 1–120 个区域')
  const files=[await imageFile(sheet,name,'png',1,'sprite2d','sprite-set')]
  const report={method,width:sheet.width,height:sheet.height,texture:name+'.png',frames:[]}
  for(let i=0;i<boxes.length;i++){
    const b=boxes[i],stem=name+'-'+String(i+1).padStart(3,'0')
    if(split)files.push(await imageFile(cut(sheet,b.x,b.y,b.w,b.h),stem,'png',1,'sprite2d','sprite-set'))
    report.frames.push({...b,name:stem,...(split?{file:stem+'.png'}:{})})
  }
  files.push(jsonFile(report,name+'.json'))
  return {files,sheet,boxes,report,caption:'共 '+boxes.length+' 个区域'}
}
