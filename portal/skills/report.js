import {popup,compose,onAction,notice,downloadText,size,dateLabel} from './ui.js';

const labels={audio:'打开音频工作室',image:'打开图像工作室',sprite:'打开精灵图工具',library:'从素材库导入',
  references:'选择 Remix 参考',convert:'选择源工程',pipeline:'编译预览',guard:'查看埋点',adaptation:'试玩与回放',
  export:'打开交付',environment:'运行与资源',i18n:'打开语言表',density:'试玩与回放',
  playtest:'打开试玩计划',video:'提取时间线',compare:'比对视频',model:'打开模型工作室',recommend:'推荐技能'};
export const commandLabel=s=>labels[s.action];
const closeAll=ui=>{for(const d of ui.dialogs)d.close()};
export async function command(ui,s){
  const {ctx}=ui;
  if(s.action==='recommend')return inspect(ui,s);
  if(s.action==='video'||s.action==='compare')return (await import('./video.js')).openVideo(ui,s);
  if(['audio','image','sprite','model','library'].includes(s.action)){
    const module=await import('../media.js');
    closeAll(ui);
    return s.action==='library'?module.pickAssets(ctx,{mode:'import',multiple:true})
      :module.openStudio(ctx,{kind:s.action});
  }
  if(['references','convert'].includes(s.action)){
    closeAll(ui);
    return ctx.open('gallery',{action:'pick',onPick:item=>compose(ui,s,
      (item.summary||'已选择参考项目 '+item.name)+'\n'+s.example,item.attachments)});
  }
  if(s.action==='pipeline'){
    const job=await ctx.build('preview');
    closeAll(ui);
    if(job?.id)ctx.toast('已提交构建 '+job.id+'，请等待编译结果。');
    return ctx.open('preview');
  }
  closeAll(ui);
  if(s.action==='guard')return ctx.open('tracking');
  if(s.action==='i18n')return ctx.emit('openFile',{path:'src/theme/i18n.runtime.json5'});
  if(s.action==='environment')return ctx.open('environment');
  if(s.action==='export')return ctx.open('export');
  if(['density','adaptation','playtest'].includes(s.action))return ctx.open('preview',{playtest:true});
}
const stateTitle={complete:'检查完成',review:'存在待核验项',blocked:'存在阻塞项'};
const checkTitle={block:'阻塞',warn:'待核验',pass:'符合',info:'记录'};
function checklist(checks,esc){
  return checks.map(c=>`<div class="sk-check">
    <span class="sk-badge" data-status="${esc(c.level)}">${esc(checkTitle[c.level])}</span>
    <div class="sk-grow"><h4>${esc(c.label)}</h4><p class="sk-hint sk-break">${esc(c.message)}</p></div></div>`).join('');
}
function table(headers,rows,esc){
  return `<div class="sk-table"><table><thead><tr>${headers.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead>
    <tbody>${rows.map(cols=>'<tr>'+cols.map(value=>'<td>'+esc(String(value))+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`;
}
function safeReportUrl(url,ctx){
  return typeof url==='string'&&/^\/api\/projects\/[a-f0-9]{12}\/playtest\/runs\/[a-f0-9]{12}\/(cover\.jpg|report\.json|playtest\.mp4)$/.test(url)
    &&url.startsWith(ctx.api('playtest/runs/')) ? ctx.esc(url) : '';
}
function runCard(run,ctx){
  const cover=safeReportUrl(run.coverUrl,ctx),report=safeReportUrl(run.reportUrl,ctx),v=run.viewport||{};
  const movie=run.ok&&safeReportUrl(run.url,ctx);
  return `<div class="sk-measure-card">${cover?`<a href="${cover}" download="${ctx.esc(run.id)}.jpg"><img loading="lazy" alt="运行截图" src="${cover}"></a>`:''}
    <div class="sk-grow"><h4>${ctx.esc([v.width,v.height].join(' × ')+' · DPR '+v.dpr)}</h4>
    <p class="sk-hint">${ctx.esc(run.error||'画布 '+v.canvasWidth+' × '+v.canvasHeight)}</p>
    ${report?`<a class="sk-link" href="${report}" download="${ctx.esc(run.id)}.json">下载试玩报告</a>`:''}
    ${movie?`<a class="sk-link" href="${movie}" download="${ctx.esc(run.id)}.mp4">下载录像 ${size(run.bytes)}</a>`:''}</div></div>`;
}
function details(data,ctx){
  const esc=ctx.esc;
  const {tables,top,files,lifecycle,runs,generated,suggestions}=data;
  let content='';
  if(data.previews||data.channels){
    const packages=[...(data.previews||[]),...(data.channels||[])];
    if(packages.length)content+=table(['用途','渠道 / 版本','大小','限制核对','源码'],packages.map(f=>[
      f.kind,f.id+' · '+f.format,size(f.bytes),!f.limitBytes||f.over===null?'待核对':
        (f.expanded?'解压后 '+size(f.measuredBytes)+' · ':'')+(f.over?'超出':'满足')+
        (f.advisory?'建议值 ':'限制 ')+size(f.limitBytes),f.sameSource?'当前':'旧版本'
    ]),esc);
  }
  if(tables)content+=tables.map(t=>`<h4>${esc(t.theme)}</h4>`+
    table(['语言','覆盖','缺失键','占位符差异'],t.metrics.map(m=>[m.code,m.covered+'/'+m.total,m.missing.join('、')||'—',m.placeholderMismatch.join('、')||'—']),esc)).join('');
  const fileList=top||files;
  if(fileList?.length)content+=table(['文件','大小','信息'],fileList.map(f=>[f.path,size(f.bytes),
    f.info?.width?f.info.width+' × '+f.info.height:f.info?.sampleRate?f.info.sampleRate+' Hz · '+f.info.seconds+' s':f.info?.format||f.group]),esc);
  if(lifecycle)content+=table(['SDK 调用','位置'],lifecycle.map(l=>[l.method,l.locations.join('、')||'未发现直接调用']),esc);
  if(runs?.length)content+='<div class="sk-grid">'+runs.slice(0,4).map(r=>runCard(r,ctx)).join('')+'</div>';
  if(generated?.length)content+=table(['任务','类型','来源','状态'],generated.map(t=>[t.id,t.kind,t.source,t.status]),esc);
  if(suggestions)content+=suggestions.map(item=>`<div class="sk-entry sk-noclick">
    <div class="sk-grow"><h4>${esc(item.title)} · ${esc(item.id)}</h4>
      <p class="sk-hint">匹配 ${esc(item.matchedTerms.join('、'))}</p></div>
    ${item.enabled?`<button class="sk-btn" data-action="choose" data-id="${esc(item.id)}">添加到对话</button>`:
      `<span class="sk-badge">${item.installed?'已停用':'待导入'}</span>`}</div>`).join('');
  return content;
}
export async function inspect(ui,skill){
  const {ctx,api}=ui;
  const esc=ctx.esc,query=skill.action==='recommend';
  const {modal,close}=popup(ui,skill.title+' · 工程检查',`
    ${query?`<div class="sk-row"><input class="sk-field sk-grow" placeholder="输入待完成的任务…" aria-label="任务描述" maxlength="2000"><button class="sk-btn" data-action="search">查找技能</button></div>`:''}
    <section class="sk-options"></section>
    <div class="sk-row">
      <button class="sk-btn sk-primary" data-action="compose">带检查结果继续对话</button>
      <button class="sk-btn" data-action="download">下载报告</button>
      <button class="sk-btn" data-action="refresh">重新检查</button>
    </div>`,true);
  const panel=modal.querySelector('section'),edit=modal.querySelector('input');
  let report,sequence=0,lastQuery='';
  async function load(){
    const stamp=++sequence;
    panel.innerHTML='<div class="sk-empty">正在检查工程…</div>';
    report=null;
    try{
      const prompt=edit?.value||'';
      const result=await api('inspect',{id:skill.id,revision:skill.revision,prompt});
      if(stamp!==sequence||!modal.open)return;
      report=result;
      lastQuery=prompt;
      panel.innerHTML=`
        <div class="sk-hint sk-break">${esc(stateTitle[report.status])} · ${esc(dateLabel(report.created))}<br>
        源码 ${esc(report.sourceHash.slice(0,12))} · ${report.buildId?'构建 '+esc(report.buildId)+(report.current?'':'（旧版）'):'尚无预览'}</div>
        <div class="sk-options">${checklist(report.checks,esc)}</div>
        ${details(report.details,ctx)}
        <details class="sk-lock"><summary>完整检查结果</summary><pre class="sk-text">${esc(JSON.stringify(report,null,2))}</pre></details>`;
    }catch(error){panel.replaceChildren();notice(modal,error)}
  }
  if(edit)edit.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)load()};
  onAction(modal,async(action,button)=>{
    if(['search','refresh'].includes(action))return load();
    if(!report)throw Error('请等待工程检查完成。');
    if(action==='choose'){
      const row=ui.state.skills.find(s=>s.id===button.dataset.id&&s.enabled);
      if(!row)throw Error('该技能暂时不可用，请重新加载。');
      compose(ui,row,lastQuery);
    }
    if(action==='download')downloadText(report.id+'-report.json',JSON.stringify(report,null,2),'application/json');
    if(action==='compose'){
      const text=[lastQuery||skill.example,'本机检查摘要（供核对，仍需读取当前工程）',
        '源码 '+report.sourceHash.slice(0,12),...report.checks.map(c=>'• '+c.label+' '+c.message)].join('\n');
      compose(ui,skill,text.slice(0,3600));
    }
  });
  if(!query)await load();
}
export async function measure(ui,skill){
  const {ctx}=ui;
  const jobId=ctx.project.previewId;
  if(!jobId)throw Error('请先编译当前工程，再运行多设备检查。');
  const {modal,signal}=popup(ui,'多设备检查',`
    <p class="sk-hint">在当前构建 ${ctx.esc(jobId)} 上依次运行四组浏览器测量。此操作不会改动已保存的试玩计划。关闭窗口可取消。</p>
    <p class="sk-hint" role="status"></p><div class="sk-options"></div>`,true);
  const status=modal.querySelector('[role="status"]'),output=modal.querySelector('.sk-options');
  let complete=0;
  try{
    for(let index=0;index<4;index++){
      if(signal.aborted||!ui.current())return;
      status.textContent='正在测量第 '+(index+1)+' 组，已完成 '+complete+' 组。';
      const result=await fetch(ctx.api('skills/measure'),{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({id:skill.id,revision:skill.revision,jobId,index}),signal});
      const body=await result.json();
      if(!result.ok)throw Error(body.error||'测量失败。');
      output.insertAdjacentHTML('beforeend',`<div class="sk-box">${runCard(body.run,ctx)}${checklist(body.checks,ctx.esc)}</div>`);
      if(body.run.ok&&body.measurements.length)complete++;
      if(!body.run.ok)break;
    }
    status.textContent='已取得 '+complete+' / 4 组测量，画面细节和实际点击仍需核验。';
  }catch(error){if(!signal.aborted){status.textContent='测量中断。';notice(modal,error)}}
}
