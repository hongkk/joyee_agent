import {onAction,popup,notice,readMarkdown,switchButton,markBusy,compose,dateLabel} from './skills/ui.js';
import {management,editSkill,history} from './skills/management.js';
import {toolsPanel} from './skills/tools.js';
import {inspect,command,commandLabel,measure} from './skills/report.js';

// Captions visible in the original manager. These are short display summaries.
// The source reader and the CLI always use the project's pinned, local body.
const captions={
  'playcraft-audio-generation':'Use when generating or replacing playable audio, reusing library audio, managing durable audio tasks, or locally compressing, trimming and mixing sound.',
  'playcraft-build-optimizer':'可玩广告构建优化与平台合规验证完整指南。涵盖 playcraft build 全部优化参数（图片压缩/WebP转换/模型压缩/JS混淆）、正确的优化执行顺序与输出检查。',
  'playcraft-image-generation':'Use when planning art for a new playable, sourcing missing or replaceable sprites and backgrounds, matching a visual reference, or creating original images.',
  'playcraft-image-processing':'Use when preparing supplied, reused or generated art for a playable, including atlas slicing, sizing, transparency checks, compression, canvas preparation and image processing.',
  'playcraft-remix-references':'Use when finding existing playable examples or importing Remix source snapshots to guide work in the current PlayCraft cloud workflow. This local edition works with selected files only.',
  'playcraft-skill-recommender':'开发前从远端技能库发现候选，按意图、引擎、触发词和能力匹配，选定精准版本后下载技能及依赖。普通技能与 Atom 均可发现，不依赖本地名称猜测。'
};
const localNotes={
  'playcraft-build-optimizer':'查看本机文件大小、预览和交付记录。可用压缩项目以本机交付页为准。',
  'playcraft-remix-references':'只能引用本机项目和明确选入的附件。',
  'playcraft-skill-recommender':'仅匹配本机目录，暂未连接远端技能库或 Atom。'
};
const localNote=s=>Object.hasOwn(localNotes,s.id)?localNotes[s.id]:s.description;
let activeManager;
export function showManager(ctx){
  const id=ctx.project?.id;
  if(!id){ctx.toast?.('请先选择一个工程。','error');return ()=>{}}
  activeManager?.();
  const modal=document.createElement('dialog');
  modal.className='pc-skills-manager';
  modal.setAttribute('aria-label','Skills 管理');
  modal.innerHTML=`<header><h2 tabindex="-1" autofocus>Skills 管理</h2>
    <button type="button" data-close aria-label="关闭">${ctx.icon('x',16)}</button></header>
    <div class="sk-manager-body"></div>`;
  const controller=new AbortController();
  const local=Object.create(ctx);
  const close=()=>{if(modal.open)modal.close()};
  Object.assign(local,{view:'skills',detail:{},manager:true,
    open(...args){close();return ctx.open(...args)},
    emit(name,...args){
      if(name==='compose'||name==='openFile')close();
      return ctx.emit(name,...args);
    }
  });
  document.body.append(modal);
  activeManager=close;
  const destroy=mount(modal.querySelector('.sk-manager-body'),local);
  const onProject=()=>{if(id!==ctx.project?.id)close()};
  const release=['state','agent'].map(event=>ctx.on?.(event,onProject));
  window.addEventListener('popstate',close,{signal:controller.signal});
  modal.querySelector('[data-close]').onclick=close;
  modal.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation()});
  modal.addEventListener('click',e=>{
    if(e.target!==modal)return;
    const b=modal.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close();
  });
  modal.addEventListener('close',()=>{
    if(activeManager===close)activeManager=undefined;
    controller.abort();
    for(const unsubscribe of release)unsubscribe?.();
    destroy?.();
    modal.remove();
  },{once:true});
  modal.showModal();
  return close;
}

export function mount(el,ctx) {
  const projectId=ctx.project?.id;
  if(!projectId){el.textContent='进入工程会话后，可以引用其中的文件和技能。';return}
  const dialogs=new Set(), stop=new AbortController();
  const esc=ctx.esc;
  let state,query='',pending=false,requestNo=0,opened=false;
  const current=()=>!stop.signal.aborted&&projectId===ctx.project?.id;
  const api=(op,body)=>ctx.request('/api/projects/'+projectId+'/skills/'+op,body);
  const ui={el,ctx,dialogs,current,api,get state(){return state},update,refresh,detail};
  el.classList.add('pc-skills');
  const holder=document.createElement('div');
  holder.className='sk-page';
  el.replaceChildren(holder);

  function caption(s){return ctx.manager&&Object.hasOwn(captions,s.id)?captions[s.id]:s.description}
  function sourceLabel(s){
    if(s.source.kind!=='repository')return s.source.skillRef+'@'+s.version;
    return ctx.manager&&s.kind==='repository'?'.agents/'+s.source.root:s.source.root;
  }
  function list(){
    const all=state.skills.filter(s=>[s.name,s.title,s.description,s.source.root,s.source.skillRef,
      sourceLabel(s),caption(s),s.version,s.category,...s.keywords].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    holder.querySelector('[data-list]').innerHTML=all.map(s=>`
      <article class="sk-entry" data-id="${esc(s.id)}" data-action="detail">
        <div class="sk-grow">
          <div class="sk-row"><button type="button" class="sk-skill-name" data-action="detail" data-id="${esc(s.id)}">${esc(s.name)}</button>
            <span class="sk-badge">Codex</span>${s.kind==='custom'?'<span class="sk-badge">自定义</span>':''}
          </div>
          <p class="sk-subtitle" title="${esc(s.source.kind==='repository'?'本机路径 '+s.source.root:'本机重建 · '+sourceLabel(s))}">${esc(sourceLabel(s))}</p>
          <p class="sk-description" title="${esc(ctx.manager?'本机能力 · '+localNote(s):s.description)}">${esc(caption(s))}</p>
        </div>
        <div class="sk-toggle" data-action="noop">
          ${switchButton(s.enabled,'切换 '+esc(s.id),'toggle',esc(s.id))}
          <span>${s.enabled?'已启用':'已停用'}</span>
        </div>
      </article>`).join('')||'<p class="sk-empty">没有匹配的项目技能。</p>';
  }
  function render(){
    if(!current())return;
    if(ctx.view==='tools'){toolsPanel(ui,holder);return}
    const enabled=state.skills.filter(s=>s.enabled).length;
    holder.innerHTML=`
      <div class="sk-intro">
        <p>已启用 ${enabled} / 共 ${state.skills.length} 个技能</p>
        <p class="sk-hint">管理当前项目的技能，变更在下一轮任务生效。任务执行中请先等待完成。</p>
      </div>
      <section class="sk-box">
        <div class="sk-row sk-tight">
          <button class="sk-btn sk-ghost" data-action="manage">发布与更新</button>
          <button class="sk-btn" data-action="sync">同步技能修改</button>
          <button class="sk-icon" aria-label="刷新" ${ctx.manager?'':'title="刷新"'} data-action="refresh">${ctx.icon('refresh-cw',15)}</button>
        </div>
        ${state.available.length?`<div class="sk-imports">${state.available.map(s=>`
          <button class="sk-btn" data-action="import" data-id="${esc(s.id)}" title="${esc(s.description)}">导入 ${esc(s.name)}</button>`).join('')}</div>`:''}
      </section>
      <div class="sk-alert" role="alert" data-alert hidden></div>
      <label class="sk-search">${ctx.icon('search',16)}<input type="search" class="sk-field" data-search placeholder="搜索项目技能" aria-label="搜索项目技能" value="${esc(query)}"></label>
      <div class="sk-list" data-list></div>
      <p class="sk-hint">在资产面板编辑自定义技能源文件后，点击「同步技能修改」更新锁定内容。${ctx.manager?'列表按原站展示来源名称和功能摘要，本机将 .agents/skills/ 映射为 skills/。':''}内置技能按原站摘要在本机重建，声明与版本锁保存在当前项目的本机配置中。</p>
    `;
    list();
    holder.querySelector('[data-search]').oninput=event=>{query=event.target.value;list()};
    if(ctx.detail?.id&&!opened){opened=true;detail(ctx.detail.id).catch(error=>notice(holder,error))}
  }
  async function refresh(){
    const id=++requestNo;
    if(!state)holder.innerHTML=`<div class="sk-empty" role="status">${ctx.icon('loader-circle',16)} 正在读取…</div>`;
    try{
      const result=await api('list');
      if(!current()||requestNo!==id)return;
      state=result;
      render();
      if(opened)ctx.emit('skillsChanged',state);
      opened=true;
    }catch(error){
      if(current()&&id===requestNo)holder.innerHTML=`<div role="alert" data-alert class="sk-alert">${esc(error.message||'加载项目技能失败')}</div>
        <button class="sk-btn" data-action="refresh">重试</button>`;
    }
  }
  async function update(action,fields={},message){
    if(!current())throw Error('当前工程已经切换。');
    if(pending)throw Error('正在更新，请稍候。');
    pending=true;
    requestNo++;
    markBusy(holder,true);
    try{
      const next=await api('update',{...fields,action,expectedDeclarationHash:state.declarationHash,
        expectedLockHash:state.lockHash,expectedSettingsHash:state.settingsHash});
      if(!current())return;
      state=next;
      render();
      ctx.emit('skillsChanged',state);
      if(state.written){ctx.emit('fileChanged',{path:state.written});await ctx.refresh()}
      if(message)ctx.toast(message,'success');
      return next;
    }finally{
      pending=false;
      markBusy(holder,false);
    }
  }
  async function detail(id){
    const s=await api('detail?id='+encodeURIComponent(id));
    if(!current())return;
    const r=s.lockRevision, exact=r.version||r.sourceRevision;
    const lockText=`${r.skillRef}@${exact}\n${r.artifactHash}`;
    const extra=commandLabel(s);
    const {modal,close}=popup(ui,s.name,`
      <p class="sk-hint">${esc(s.description)}</p>
      ${Object.hasOwn(localNotes,s.id)?`<p class="sk-hint">本机能力 · ${esc(localNote(s))}</p>`:''}
      <div class="sk-hint sk-break">
        <p>${esc(s.source.root||r.skillRef)}</p>
        <p>当前锁定的技能内容 · <code>${esc(r.artifactHash.slice(0,12))}</code></p>
      </div>
      <details class="sk-lock">
        <summary>版本锁定详情</summary>
        <dl>
          <dt>技能引用</dt><dd>${esc(r.skillRef)}</dd>
          <dt>${r.kind==='release'?'精确版本':'源码修订'}</dt><dd>${esc(exact)}</dd>
          <dt>完整制品摘要</dt><dd>${esc(r.artifactHash)}</dd>
          ${s.dependencies.length?`<dt>依赖</dt><dd>${esc(s.dependencies.join('、'))}</dd>`:''}
        </dl>
        <button class="sk-btn" data-action="copy">${ctx.icon('copy',14)} 复制版本与摘要</button>
        <p class="sk-hint">${s.kind==='custom'?'本项目自定义技能。':'本机重建的正文与制品摘要。'+(s.referenceHash?'原站页面曾展示摘要前缀 '+esc(s.referenceHash)+'。':'原站可选项仅确认名称。')}</p>
      </details>
      <section>
        <div class="sk-row sk-between"><h3>正文</h3>
          <div role="group" aria-label="正文显示方式" class="sk-row sk-tight">
            <button class="sk-btn sk-ghost" data-action="read" aria-pressed="true">阅读</button>
            <button class="sk-btn sk-ghost" data-action="source" aria-pressed="false">源码</button>
            ${s.kind==='custom'?'<button class="sk-btn sk-ghost" data-action="edit">编辑</button>':''}
            <a class="sk-icon" download href="${ctx.api('skills/download')}?id=${encodeURIComponent(id)}" title="下载 SKILL.md" aria-label="下载 SKILL.md">${ctx.icon('download',15)}</a>
            <a class="sk-icon" download href="${ctx.api('skills/bundle')}?id=${encodeURIComponent(id)}" title="下载本机技能包" aria-label="下载本机技能包">${ctx.icon('package',15)}</a>
          </div>
        </div>
        <div class="sk-md" data-view>${readMarkdown(s.content,ctx)}</div>
      </section>
      ${(s.references||[]).map(f=>`<details class="sk-lock"><summary>${esc(f.path)}</summary>
        <p class="sk-hint sk-break">${esc(f.sha256)}</p><pre class="sk-text">${esc(f.content)}</pre></details>`).join('')}
      <footer class="sk-row">
        ${s.enabled?`
          <button class="sk-btn sk-primary" data-action="compose">${ctx.icon('message-square-plus',14)} 添加到对话</button>
          <button class="sk-btn" data-action="inspect">检查当前工程</button>
          ${extra?`<button class="sk-btn" data-action="command">${esc(extra)}</button>`:''}
          ${['density','adaptation'].includes(s.action)?'<button class="sk-btn" data-action="measure">多设备检查</button>':''}`:
          '<button class="sk-btn sk-primary" data-action="enable">启用技能</button>'}
        ${s.path?'<button class="sk-btn" data-action="open">编辑源文件</button><button class="sk-btn" data-action="history">历史修订</button>':''}
      </footer>`,true);
    onAction(modal,async(action,button)=>{
      if(action==='copy'){
        try{
          await navigator.clipboard.writeText(lockText);
          button.innerHTML=ctx.icon('check',14)+' 已复制版本与摘要';
        }catch{throw Error('复制失败，请选中上方版本与摘要手动复制。')}
      }else if(['read','source'].includes(action)){
        for(const tab of modal.querySelectorAll('[aria-pressed]'))tab.setAttribute('aria-pressed',String(tab===button));
        modal.querySelector('[data-view]').innerHTML=action==='read'?readMarkdown(s.content,ctx):`<pre class="sk-text">${esc(s.content)}</pre>`;
      }else if(action==='compose')compose(ui,s,'');
      else if(action==='edit')editSkill(ui,s,close);
      else if(action==='history')await history(ui,s,close);
      else if(action==='open'){close();ctx.emit('openFile',{path:s.path})}
      else if(action==='inspect')await inspect(ui,s);
      else if(action==='command')await command(ui,s);
      else if(action==='measure')await measure(ui,s);
      else if(action==='enable'){
        await update('set-enabled',{entryKey:s.id,enabled:true},'已启用 '+s.id);
        close();await detail(s.id);
      }
    });
  }
  if(ctx.view!=='tools'){
    onAction(holder,async(action,button)=>{
      const id=button.dataset.id;
      if(action==='refresh')return refresh();
      if(action==='manage')return management(ui);
      if(action==='detail')return detail(id);
      if(action==='sync'){
        button.textContent='正在更新…';
        try{return await update('sync',{},'已核验源文件并同步版本锁。')}
        finally{button.textContent='同步技能修改'}
      }
      if(action==='import')return update('import-builtins',{names:[id]},'已导入 '+id+'，启用后可用于对话。');
      if(action==='toggle'){
        const enabled=!state.skills.find(s=>s.id===id).enabled;
        return update('set-enabled',{entryKey:id,enabled},enabled?'已在当前项目启用技能':'已在当前项目停用技能');
      }
    });
  }else{
    holder.addEventListener('click',e=>{if(e.target.closest('[data-action="refresh"]'))refresh()});
  }
  const unsubscribe=ctx.on?.('skillsChanged',next=>{
    if(!current()||pending||!state||next===state||!next?.skills||ctx.view==='tools')return;
    state=next;
    render();
  });
  refresh();
  return ()=>{
    unsubscribe?.();
    stop.abort();
    for(const dialog of dialogs)dialog.close();
    holder.remove();
  };
}
