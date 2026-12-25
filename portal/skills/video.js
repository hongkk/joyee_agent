// Local decoding and frame comparisons. No cloud video endpoint is contacted.
// All input files stay in memory unless the user explicitly attaches a sheet.
import {popup,notice,onAction,compose,downloadText,dateLabel} from './ui.js';

function loaded(video,event,signal) {
  return new Promise((resolve,reject)=>{
    const finish=error=>{
      clearTimeout(timer);
      video.removeEventListener(event,ok);
      video.removeEventListener('error',failure);
      signal.removeEventListener('abort',cancel);
      if(error)reject(error);else resolve();
    };
    const ok=()=>finish(),failure=()=>finish(Error('浏览器无法解码此文件，请选择可播放的 MP4 或 WebM。'));
    const cancel=()=>finish(Error('已停止取帧。'));
    const timer=setTimeout(()=>finish(Error('等待视频画面超时，请更换格式或缩短片段。')),15000);
    if(signal.aborted)return cancel();
    signal.addEventListener('abort',cancel,{once:true});
    video.addEventListener(event,ok,{once:true});
    video.addEventListener('error',failure,{once:true});
  });
}
async function source(file,signal,video) {
  if(!file)throw Error('请选择视频文件。');
  if(file instanceof File&&(file.size===0||file.size>512*1024*1024))throw Error('请选择非空且不超过 512 MiB 的视频。');
  const url=typeof file==='string'?file:URL.createObjectURL(file);
  const clean=()=>{
    video.pause();video.removeAttribute('src');video.load();
    if(typeof file!=='string')URL.revokeObjectURL(url);
    signal.removeEventListener('abort',clean);
  };
  signal.addEventListener('abort',clean,{once:true});
  video.preload='auto';video.muted=true;video.playsInline=true;
  try{
    const ready=loaded(video,'loadeddata',signal);
    video.src=url;
    await ready;
    if(!Number.isFinite(video.duration)||video.duration<=0||!video.videoWidth)throw Error('此视频时长或尺寸无效。');
    return {video,clean,url,info:{name:typeof file==='string'?file.split('/').at(-2)+'.mp4':file.name,
      width:video.videoWidth,height:video.videoHeight,duration:video.duration}};
  }catch(e){clean();throw e}
}
function canvas(width,height) {
  const node=document.createElement('canvas');
  node.width=width;node.height=height;
  return node.getContext('2d',{willReadFrequently:true});
}
async function frame(s,t,w,h,signal){
  const {video:v}=s;
  if(signal.aborted)throw Error('已停止取帧。');
  if(Math.abs(v.currentTime-t)>0.0001||v.readyState<2){
    const ready=loaded(v,'seeked',signal);
    v.currentTime=t;
    await ready;
  }
  const ctx=canvas(w,h);
  ctx.fillStyle='#000';ctx.fillRect(0,0,w,h);
  const k=Math.min(w/v.videoWidth,h/v.videoHeight);
  const fw=Math.round(v.videoWidth*k),fh=Math.round(v.videoHeight*k);
  ctx.drawImage(v,Math.round((w-fw)/2),Math.round((h-fh)/2),fw,fh);
  return ctx;
}
function diff(a,b,heat=false){
  const w=a.canvas.width,h=a.canvas.height;
  const aa=a.getImageData(0,0,w,h),bb=b.getImageData(0,0,w,h),out=heat?canvas(w,h):null;
  const pixels=out?.createImageData(w,h);
  let total=0,changed=0;
  for(let i=0;i<aa.data.length;i+=4){
    const value=(Math.abs(aa.data[i]-bb.data[i])+Math.abs(aa.data[i+1]-bb.data[i+1])+Math.abs(aa.data[i+2]-bb.data[i+2]))/3;
    total+=value;
    if(value>=24)changed++;
    if(heat){
      pixels.data[i]=Math.min(255,value*3);
      pixels.data[i+1]=Math.min(200,Math.max(0,value-82)*1.4);
      pixels.data[i+2]=Math.min(150,value);
      pixels.data[i+3]=255;
    }
  }
  if(out)out.putImageData(pixels,0,0);
  const round=n=>Math.round(n*10000)/10000;
  return {out,mae:round(total/(w*h*255)),changed:round(changed/(w*h))};
}
const getBlob=canvas=>new Promise((resolve,reject)=>canvas.toBlob(
  b=>b?resolve(b):reject(Error('接触表编码失败，请减少采样帧数。')),'image/jpeg',.91));
const fmt=n=>Math.round(n*1000)/1000;
async function inspectFrame(ui,skill,inputs,report,index){
  const sample=report.samples[index];
  if(!sample)throw Error('时间点不存在，请重新提取。');
  const {modal,signal}=popup(ui,'关键帧 · '+sample.at+' s',`
    <p class="sk-hint" role="status">正在解码关键帧…</p>
    <div data-previews class="${inputs.length>1?'sk-grid':'sk-options'}"></div>
    <label>直接观察<input class="sk-field" maxlength="280" placeholder="例如画面中出现一个红色按钮" data-observation></label>
    <label>推断或待确认<input class="sk-field" maxlength="280" placeholder="例如可能是点击触发的反馈" data-hypothesis></label>
    <p class="sk-hint">注释写入本次时间线，可在下载报告时保存。重新提取前请保存需要的结果。</p>
    <div class="sk-row"><button class="sk-btn sk-primary" data-action="attach" disabled>附加本组关键帧</button></div>`,true);
  const output=modal.querySelector('[data-previews]'),note=modal.querySelector('[role="status"]');
  const images=[],urls=[];
  const times=[sample.at,sample.replayAt],names=['参考','回放'];
  signal.addEventListener('abort',()=>urls.forEach(url=>URL.revokeObjectURL(url)),{once:true});
  for(const name of ['observation','hypothesis']){
    const input=modal.querySelector('[data-'+name+']');
    input.value=sample[name]||'';
    input.oninput=()=>{sample[name]=input.value};
  }
  try{
    for(const [i,file] of inputs.entries()){
      const s=await source(file,signal,document.createElement('video'));
      try{
        const factor=Math.min(1,2560/Math.max(s.info.width,s.info.height));
        const w=Math.max(1,Math.round(s.info.width*factor)),h=Math.max(1,Math.round(s.info.height*factor));
        const sampled=await frame(s,times[i],w,h,signal);
        const blob=await getBlob(sampled.canvas);
        if(signal.aborted)return;
        const url=URL.createObjectURL(blob),filename=(i?'replay-':'reference-')+times[i]+'s.jpg';
        images.push(new File([blob],filename,{type:'image/jpeg'}));urls.push(url);
        output.insertAdjacentHTML('beforeend',`<figure><img class="sk-strip" src="${url}" alt="${names[i]}关键帧">
          <figcaption class="sk-row sk-between">${names[i]} · ${times[i]} s · ${w} × ${h}
          <a class="sk-link" download="${filename}" href="${url}">下载关键帧</a></figcaption></figure>`);
      }finally{s.clean()}
    }
    note.textContent='已提取 '+images.length+' 张关键帧。长边超过 2560 像素时按比例缩小。';
    modal.querySelector('[data-action="attach"]').disabled=false;
    onAction(modal,()=>compose(ui,skill,skill.example+'\n选定时间点与注释 '+JSON.stringify(sample),images));
  }catch(err){note.textContent='';if(!signal.aborted)notice(modal,err)}
}
async function analyze(inputs,frames,start,end,offset,signal,status){
  const [a,b]=inputs;
  const begin=Math.max(0,start,b?-offset:0);
  const stop=Math.min(end||Infinity,a.info.duration,b?b.info.duration-offset:Infinity);
  if(!Number.isFinite(begin)||!Number.isFinite(stop)||stop-begin<.05)throw Error('采样时间范围无效，或两段视频没有重合部分。');
  const ratio=a.info.width/a.info.height;
  const width=ratio<1?192:288,height=ratio<1?288:192;
  const columns=b?3:Math.min(frames,4);
  const sheet=canvas((width+10)*columns+10,(height+34)*(b?frames:Math.ceil(frames/columns))+10);
  sheet.fillStyle='#111827';sheet.fillRect(0,0,sheet.canvas.width,sheet.canvas.height);
  sheet.font='14px system-ui';sheet.fillStyle='#e2e8f0';
  function put(ctx,col,row,label){
    const x=(width+10)*col+10,y=(height+34)*row+10;
    sheet.drawImage(ctx.canvas,x,y);sheet.fillText(label,x,y+height+19,width);
  }
  const samples=[];
  let prev=null;
  for(let i=0;i<frames;i++){
    status.textContent='正在提取第 '+(i+1)+' / '+frames+' 个时间点…';
    const t=begin+((stop-begin)-Math.min(.04,(stop-begin)/frames))*i/(frames-1);
    const current=await frame(a,t,width,height,signal);
    const sample={at:fmt(t),sceneChange:prev?diff(prev,current).mae:null};
    prev=current;
    put(current,b?0:i%columns,b?i:Math.floor(i/columns),(b?'参考 · ':'')+t.toFixed(2)+' s');
    if(b) {
      const other=await frame(b,t+offset,width,height,signal);
      const d=diff(current,other,true);
      put(other,1,i,'回放 · '+(t+offset).toFixed(2)+' s');
      put(d.out,2,i,'差异 · '+(d.mae*100).toFixed(1)+'%');
      Object.assign(sample,{replayAt:fmt(t+offset),meanError:d.mae,changedArea:d.changed});
    }
    samples.push(sample);
  }
  const blob=await getBlob(sheet.canvas);
  const report={inputs:inputs.map(s=>s.info),range:[fmt(begin),fmt(stop)],offset,frames,width,height,
    method:'RGB 通道平均绝对误差除以 255。变化面积按通道平均差值至少 24 的像素统计。图像按比例缩放，空白补黑。',samples};
  return {report,blob};
}
export function openVideo(ui,skill){
  const {ctx}=ui;
  const comparison=skill.action==='compare';
  const {modal,signal}=popup(ui,comparison?'视频对比':'视频时间线',`
    <p class="sk-hint">本机浏览器只计算帧差和接触表。需要理解画面时，可将接触表附加到对话中交由 Codex 分析。请仅使用已有权处理的视频。</p>
    <div class="sk-grid">
      <label>参考视频<input class="sk-field" type="file" accept="video/mp4,video/webm,video/quicktime" data-a></label>
      ${comparison?`<label>回放视频<input class="sk-field" type="file" accept="video/mp4,video/webm,video/quicktime" data-b></label>
      <label>或选择当前项目的录屏<select class="sk-field" data-run><option value="">使用上面的回放视频</option></select></label>
      <label>回放时间偏移（秒）<input class="sk-field" type="number" step=".1" value="0" data-offset></label>`:''}
      <label>采样帧数<select class="sk-field" data-count>${[4,6,8,12,16,24].map(n=>`<option value="${n}" ${n===8?'selected':''}>${n}</option>`).join('')}</select></label>
      <label>开始时间（秒）<input class="sk-field" type="number" min="0" step=".1" value="0" data-start></label>
      <label>结束时间（秒）<input class="sk-field" type="number" min="0" step=".1" placeholder="视频末尾" data-end></label>
    </div>
    <div class="sk-row"><button class="sk-btn sk-primary" data-action="analyze">${comparison?'开始对比':'提取关键帧'}</button>
      <span role="status" class="sk-hint"></span>
    </div>
    <div class="sk-options" data-result hidden>
      <img class="sk-strip" alt="采样关键帧接触表">
      <div class="sk-row">
        <a class="sk-btn" download="contact-sheet.jpg">下载接触表</a>
        <button class="sk-btn" data-action="report">下载时间线</button>
        <button class="sk-btn" data-action="attach">附加到对话</button>
      </div>
      <div class="sk-table"></div>
      <p class="sk-hint">帧差取 RGB 平均绝对误差除以 255。变化面积统计平均通道差至少 24 的像素。采样按比例缩放并补黑，分数不可代替语义或玩法判断。</p>
    </div>`,true);
  const el=q=>modal.querySelector(q);
  const status=el('[role="status"]'),out=el('[data-result]');
  let result,href;
  const allowedRuns=new Set();
  const release=()=>{
    if(href)URL.revokeObjectURL(href);
    href=null;result=null;out.hidden=true;status.textContent='';
  };
  signal.addEventListener('abort',release,{once:true});
  if(comparison)ctx.request(ctx.api('playtest/list')).then(({runs})=>{
    const items=runs.filter(r=>r.ok&&r.url===ctx.api('playtest/runs/'+r.id+'/playtest.mp4')&&/^[a-f0-9]{12}$/.test(r.id));
    for(const item of items){
      allowedRuns.add(item.url);
      el('[data-run]').add(new Option(dateLabel(item.created)+' · '+item.jobId,item.url));
    }
    if(!items.length)el('[data-run]').disabled=true;
  }).catch(error=>notice(modal,error));
  // Clear old measurements on input. Waiting until blur would reflow the
  // centered dialog between pointerdown and click on the analyze button.
  modal.addEventListener('input',release);
  modal.addEventListener('change',e=>{if(e.target.type==='file')release()});
  onAction(modal,async (action,button)=>{
    if(action==='frame'&&result)return inspectFrame(ui,skill,result.files,result.report,Number(button.dataset.index));
    if(action==='attach'&&result){
      const file=new File([result.blob],'contact-sheet.jpg',{type:'image/jpeg'});
      return compose(ui,skill,skill.example+'\n'+result.report.method+'\n'+JSON.stringify(result.report.samples),[file]);
    }
    if(action==='report'&&result)return downloadText('frame-timeline.json',JSON.stringify(result.report,null,2),'application/json');
    if(action!=='analyze')return;
    release();
    const inputs=[];
    const recording=el('[data-run]')?.value;
    if(recording&&!allowedRuns.has(recording))throw Error('请从本项目选择有效录屏。');
    const files=[el('[data-a]').files[0],...(comparison?[recording||el('[data-b]').files[0]]:[])];
    const controls=Array.from(modal.querySelectorAll('input,select')).filter(control=>!control.disabled);
    controls.forEach(control=>control.disabled=true);
    try{
      status.textContent='正在读取视频…';
      for(const file of files)inputs.push(await source(file,signal,document.createElement('video')));
      const start=Number(el('[data-start]').value),end=Number(el('[data-end]').value),offset=Number(el('[data-offset]')?.value||0);
      const count=Number(el('[data-count]').value);
      if(![4,6,8,12,16,24].includes(count)||start<0||end<0||![start,end,offset].every(Number.isFinite))throw Error('请输入有效的时间和帧数。');
      const analysis=await analyze(inputs,count,start,end,offset,signal,status);
      if(signal.aborted)return;
      result={...analysis,files};
      href=URL.createObjectURL(result.blob);
      el('img').src=href;el('[download]').href=href;
      const pct=n=>typeof n==='number'?(n*100).toFixed(2)+'%':'—';
      el('.sk-table').innerHTML=`<table><thead><tr><th>参考时间</th><th>相邻帧差</th>${comparison?'<th>回放时间</th><th>两片帧差</th><th>变化面积</th>':''}<th>关键帧</th></tr></thead><tbody>${analysis.report.samples.map((row,i)=>`<tr><td>${row.at} s</td><td>${pct(row.sceneChange)}</td>${comparison?`<td>${row.replayAt} s</td><td>${pct(row.meanError)}</td><td>${pct(row.changedArea)}</td>`:''}<td><button class="sk-link" data-action="frame" data-index="${i}">查看与注释</button></td></tr>`).join('')}</tbody></table>`;
      out.hidden=false;
      status.textContent='已取得 '+count+' 个时间点 · '+inputs.map(s=>s.info.width+' × '+s.info.height).join(' / ');
    }catch(error){status.textContent='';if(!signal.aborted)throw error}
    finally{inputs.forEach(s=>s.clean());controls.forEach(control=>control.disabled=false)}
  });
}
