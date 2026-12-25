export const esc = value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const opt=(value,label,current)=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(label)+'</option>';
export function size(bytes) {
  return bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KB':(bytes/1048576).toFixed(2)+' MB';
}
export function download(file,data,type='application/octet-stream') {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data],{type}));
  link.download=file;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export function dialog(ctx,{title,html,width=400,onMount}) {
  return ctx.modal({title,width,html:'<div class="pc-params pp-dialog">'+html+'</div>',
    onMount:(el,close)=>onMount?.(el.querySelector('.pp-dialog')||el,close)});
}
export async function toBase64(file) {
  if (file.size>16*1024*1024) throw Error('单个资源不能超过 16 MB。');
  const reader=new FileReader();
  const encoded=new Promise((resolve,reject)=>{
    reader.onerror=()=>reject(Error('读取文件失败。'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
  });
  reader.readAsDataURL(file);
  return encoded;
}
export async function chooseMedia(ctx,kind,generate=false,prompt='') {
  const {pickAssets,openStudio}=await import('../media.js');
  const project=ctx.project.id;
  const result=generate?await openStudio(ctx,{kind,prompt}):await pickAssets(ctx,{mode:'source',filter:kind,multiple:false});
  const item=result?.[0];
  if (!item || ctx.project?.id!==project) return;
  const {fetchBlob}=await import('../media/ui.js');
  const blob=await fetchBlob(ctx,item);
  if (ctx.project?.id!==project) return;
  if (result.length>1) ctx.toast('当前字段只可使用一个文件，已选择 '+item.name+'。','info');
  return new File([blob],item.name||'asset',{type:item.mime||blob.type});
}
export async function encodeImage(ctx,file,types) {
  if (types.includes(file.type) || !file.type.startsWith('image/')) return file;
  const target=types.find(t=>['image/png','image/webp','image/jpeg'].includes(t));
  if (!target) throw Error('文件格式与字段定义不匹配。');
  if (!await ctx.confirm('该参数需要 '+target+'，是否额外转换并保存副本？原素材会保留。')) return;
  if (file.size>16*1024*1024) throw Error('单个资源不能超过 16 MB。');
  const bitmap=await createImageBitmap(file);
  try {
    if (bitmap.width*bitmap.height>16777216) throw Error('图片尺寸过大，请选择不超过 1600 万像素的文件。');
    const canvas=document.createElement('canvas');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    canvas.getContext('2d').drawImage(bitmap,0,0);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,target,.95));
    if (!blob || blob.type!==target) throw Error('浏览器不支持此图片格式转换。');
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.'+target.split('/')[1],{type:target});
  } finally {bitmap.close();}
}
export function editor(el,ctx) {
  const projectId=ctx.project.id;
  const cleanup=[];
  let alive=true,busy=false;
  const live=()=>alive && ctx.project?.id===projectId;
  const icon=(name,n=15)=>ctx.icon(name,n);
  const button=(action,image,title,options={})=>'<button type="button" class="pp-btn'+(options.label?'':' pp-icon')+
    (options.primary?' pp-primary':'')+'" title="'+esc(title)+'" aria-label="'+esc(title)+'" data-act="'+esc(action)+'"'+
    (options.disabled?' disabled':'')+'>'+ (image?icon(image,options.size||15):'')+(options.label?esc(options.label):'')+'</button>';
  const request=(op,body)=> {
    if (!live()) throw Error('工程已切换。');
    return ctx.request(ctx.api('params/'+op),body);
  };
  function notice(msg,type='warning') {
    if (!live()) return;
    const target=el.querySelector('.pp-notice');
    if (!target) return ctx.toast(msg,type==='error'?'error':'info');
    target.hidden=!msg;
    target.className='pp-notice pp-'+type;
    target.textContent=msg;
  }
  async function perform(task) {
    if (!live() || busy) return;
    busy=true; el.setAttribute('aria-busy','true');el.inert=true;
    try {return await task();}
    catch(e) {
      if (live()) notice(e.message,'error');
    } finally {
      busy=false;el.removeAttribute('aria-busy');el.inert=false;
    }
  }
  const observe=(name,fn)=>cleanup.push(ctx.on(name,fn));
  async function changed(result) {
    if (!live()) return;
    for (const path of result.changed??[]) ctx.emit('fileChanged',{path,projectId,from:'params'});
    if (result.changed?.length) await ctx.refresh();
  }
  async function build() {
    if (!live()) return;
    await ctx.build('preview');
    if (live()) ctx.open('preview');
  }
  async function trial(requestBody) {
    let language='zh';
    try {language=localStorage.getItem('pc:language:'+projectId)||language;} catch {}
    const result=await request('draft',{locale:language,...requestBody});
    if (!live()) return;
    const params=new URLSearchParams({draft:result.draft,lng:result.locale});
    const url=ctx.api('params/trial?'+params);
    const hint=result.skipped.length?'当前游戏不会读取 '+result.skipped.join('、')+'。':'';
    const close=dialog(ctx,{title:'草稿试玩',width:462,
      html:`<div class="pp-trial"><small>仅临时试玩，未改动源码与正式构建。${esc(hint)}</small>
        <iframe title="草稿试玩" sandbox="allow-scripts" src="${esc(url)}"></iframe>
        <div class="pp-line"><span>${esc(result.locale)} · ${esc(result.job)}</span>${button('restart','rotate-ccw','重试',{label:'重试'})}
          ${button('dismiss','arrow-left','返回编辑',{label:'返回编辑',primary:true})}</div></div>`,
      onMount:(root,dismiss)=>{
        root.querySelector('[data-act="dismiss"]').onclick=dismiss;
        root.querySelector('[data-act="restart"]').onclick=()=>{root.querySelector('iframe').src=url;};
      }});
    if (typeof close==='function') cleanup.push(close);
  }
  function openFile(path) {if (live()) ctx.emit('openFile',{path});}
  function compose(text,files=[]) {
    if (!live()) return;
    ctx.emit('compose',{text,files});
    ctx.toast('需求已填入当前对话，请核对权限并发送。','info');
  }
  function failure(error,retry) {
    if (!live()) return;
    el.innerHTML='<div class="pp-empty">'+icon('circle-alert',24)+'<p role="alert">'+esc(error.message)+'</p>'+
      button('retry','refresh-cw','重试',{label:'重试'})+'</div>';
    el.querySelector('button').onclick=retry;
  }
  function destroy() {
    alive=false;
    for (const fn of cleanup) fn?.();
  }
  return {projectId,live,icon,button,request,perform,notice,changed,openFile,compose,build,trial,observe,failure,destroy};
}
