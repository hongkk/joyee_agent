import {ask,b64,button,dialog,E,fetchBlob,formatSize,options,request,stem} from './ui.js'
import {canvas,toBlob} from './art.js'
import {audio} from './sound.js'

export function sketch(ctx){
  const btn=(...args)=>button(ctx,...args)
  const c=canvas(768,768),g=c.getContext('2d',{willReadFrequently:true})
  const snapshots=[]
  let drawing=false,erase=false
  const d=dialog(ctx,{title:'手绘草图',subtitle:'用笔刷绘制透明参考图。导入后可继续裁剪、调色或拆成精灵图。',width:680,
    body:`<div class="pm-sketch"><div class="pm-row"><input type="color" value="#7b61ff" aria-label="画笔颜色"><input type="range" min="1" max="80" value="16" aria-label="笔刷大小">${btn('eraser','eraser','橡皮擦')}${btn('undo','undo-2','撤销')}${btn('clear','trash-2','清空')}</div></div>`,
    footer:btn('close','','取消')+btn('use','check','使用草图','pm-primary')})
  const box=d.el.querySelector('.pm-sketch')
  box.append(c)
  c.className='pm-checker'
  function point(e){const r=c.getBoundingClientRect();return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]}
  function push(){snapshots.push(g.getImageData(0,0,c.width,c.height));if(snapshots.length>12)snapshots.shift()}
  c.onpointerdown=e=>{
    c.setPointerCapture(e.pointerId);drawing=true;push()
    g.globalCompositeOperation=erase?'destination-out':'source-over'
    g.lineWidth=Number(box.querySelector('[type=range]').value)
    g.lineCap='round';g.lineJoin='round';g.strokeStyle=box.querySelector('[type=color]').value
    g.beginPath();g.moveTo(...point(e));g.lineTo(...point(e));g.stroke()
  }
  c.onpointermove=e=>{if(drawing){g.lineTo(...point(e));g.stroke()}}
  c.onlostpointercapture=()=>{drawing=false;g.closePath()}
  d.el.onclick=async e=>{
    const b=e.target.closest('[data-act]'),action=b?.dataset.act
    if(action==='eraser'){erase=!erase;b.classList.toggle('pm-on',erase)}
    if(action==='clear'){push();g.clearRect(0,0,c.width,c.height)}
    if(action==='undo'&&snapshots.length)g.putImageData(snapshots.pop(),0,0)
    if(action==='use'){
      try{
        if(!g.getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v))throw new Error('请先在画板上绘制参考图')
        const blob=await toBlob(c)
        d.close({blob,mime:blob.type,name:'手绘草图.png',size:blob.size})
      }catch(err){d.error(err)}
    }
  }
  return d.result
}
const defaultPads=[['coin','金币'],['click','按钮'],['jump','跳跃'],['hit','碰撞'],['win','胜利'],['fail','失败'],['swoosh','滑动'],['laser','激光']]
export async function soundboard(ctx,db,path){
  const pads=defaultPads.map(([preset,name])=>({preset,name,id:''})),players=new Set()
  const library=db.items.filter(x=>x.type==='audio')
  const btn=(...args)=>button(ctx,...args)
  const d=dialog(ctx,{title:'音效板',subtitle:'点击或按 1–8 试听。每个按键可换成素材库音频，配置可保存到本机并再次载入。',width:810,
    body:`<div class="pm-pads"></div><div class="pm-row"><label>已保存的音效板 <select data-board>${options({'':'默认音效板',...Object.fromEntries(db.items.filter(i=>i.name.endsWith('.soundboard.json')).map(x=>[x.id,x.name]))})}</select></label>${btn('load','folder-open','载入')}</div>`,
    footer:btn('stop','square','停止全部')+btn('save','save','保存音效板','pm-primary'),
    destroy:()=>{for(const player of players){player.pause();URL.revokeObjectURL(player.src)}}})
  const el=d.el,grid=el.querySelector('.pm-pads')
  function render(){
    grid.innerHTML=pads.map((p,i)=>`<article><button type="button" data-act="pad" data-index="${i}"><kbd>${i+1}</kbd>${ctx.icon('audio-lines',25)}${E(library.find(x=>x.id===p.id)?.name||p.name)}</button>
      <select data-index="${i}" aria-label="音效 ${i+1}">${options({'':'本机 · '+p.name,...Object.fromEntries(library.map(x=>[x.id,x.name]))},p.id)}</select></article>`).join('')
  }
  function stop(player){player.pause();URL.revokeObjectURL(player.src);players.delete(player)}
  async function play(i){
    const p=pads[i],item=library.find(x=>x.id===p.id)
    const blob=item?await fetchBlob(ctx,item):(await audio({settings:{preset:p.preset,duration:.7},blobs:[],prompt:p.name,name:p.name})).files[0].blob
    if(!el.isConnected)return
    const player=new Audio(URL.createObjectURL(blob))
    players.add(player)
    player.onended=()=>stop(player)
    try{await player.play()}catch{stop(player);throw new Error('无法播放此音效')}
  }
  grid.oninput=e=>{if(e.target.matches('select')){pads[e.target.dataset.index].id=e.target.value;render()}}
  el.onkeydown=e=>{if(!e.repeat&&e.target.tagName!=='SELECT'&&/^[1-8]$/.test(e.key))play(Number(e.key)-1).catch(d.error)}
  el.onclick=async e=>{
    const b=e.target.closest('[data-act]'),action=b?.dataset.act
    try{
      if(action==='pad')await play(+b.dataset.index)
      if(action==='stop')for(const p of players)stop(p)
      if(action==='load'){
        const item=db.items.find(x=>x.id===el.querySelector('[data-board]').value)
        const ids=item?JSON.parse(await (await fetchBlob(ctx,item)).text()).ids:Array(8).fill('')
        if(!Array.isArray(ids)||ids.length!==8||ids.some(id=>id!==''&&!library.some(x=>x.id===id)))throw new Error('音效板配置无效，或依赖的素材已删除')
        pads.forEach((p,i)=>{p.id=ids[i]});render()
      }
      if(action==='save'){
        const blob=new Blob([JSON.stringify({version:1,ids:pads.map(p=>p.id)},null,2)],{type:'application/json'})
        const data=await b64(blob)
        const result=await ask(ctx,{title:'保存音效板',body:'<label>名称<input name="name" value="我的音效板" required></label>',
          submit:v=>request(ctx,'upload',{name:v.name+'.soundboard.json',path,data,tags:['音效板']})})
        if(result){ctx.toast('音效板已保存','success');d.close(result.item)}
      }
    }catch(err){d.error(err)}
  }
  render();return d.result
}
export function analyzePlot(samples,rate){
  // Windowed DFT of the loudest 1024-sample block, logarithmic horizontal axis.
  const n=1024,c=canvas(900,190),g=c.getContext('2d')
  let start=0,best=-1
  for(let p=0;p<samples.length;p+=n){
    let energy=0
    for(let i=p;i<Math.min(p+n,samples.length);i++)energy+=samples[i]*samples[i]
    if(energy>best){best=energy;start=p}
  }
  const grad=g.createLinearGradient(0,0,0,190)
  grad.addColorStop(0,'#fa86ca');grad.addColorStop(.54,'#936fff');grad.addColorStop(1,'#6cdeeb')
  for(let k=0;k<150;k++){
    const f=40*(rate/80)**(k/150)
    let real=0,imag=0
    for(let i=0;i<n;i++){
      const sample=(samples[start+i]||0)*(.5-.5*Math.cos(2*Math.PI*i/n)),a=2*Math.PI*f*i/rate
      real+=sample*Math.cos(a);imag-=sample*Math.sin(a)
    }
    const amp=Math.max(1,Math.min(163,165+36*Math.log10(Math.hypot(real,imag)/n+.00001)))
    g.fillStyle=grad;g.fillRect(k*6,163-amp,4,amp)
    if(k%25===0){g.fillStyle='#94a3b8';g.font='14px sans-serif';g.fillText((f<1000?Math.round(f)+' Hz':(f/1000).toFixed(1)+' kHz'),k*6,185)}
  }
  return c
}
