import {dateLabel,notice,onAction,popup,switchButton} from './ui.js';
const events={prepared:'已准备上下文',read:'工具已读取',inspect:'已检查工程',measure:'已测量画布'};
const results={complete:'检查完成',review:'待核验',blocked:'受阻'};
const reasons={suggested:'自动匹配',explicit:'手动选择',dependency:'依赖'};
export function management(ui) {
  const {ctx,api}=ui;
  const esc=ctx.esc;
  const {modal,close}=popup(ui,'发布与更新',`
    <p class="sk-hint">管理本项目的个人技能和本地版本。尚未连接平台发布、团队审核或远程技能目录。导入后请先阅读正文，再手动启用。</p>
    <div class="sk-row sk-between">
      <button class="sk-btn sk-primary" data-action="create">${ctx.icon('plus',15)} 添加技能</button>
      <div class="sk-row sk-tight">
        <button class="sk-btn" data-action="register">登记源文件</button>
        <a download class="sk-btn" href="${ctx.api('skills/lock')}">${ctx.icon('download',14)} 下载版本锁</a>
      </div>
    </div>
    <div class="sk-row sk-tight" role="group" aria-label="技能管理">
      <button class="sk-btn sk-ghost" data-action="installed" aria-pressed="true">技能列表</button>
      <button class="sk-btn sk-ghost" data-action="verify" aria-pressed="false">版本校验</button>
      <button class="sk-btn sk-ghost" data-action="history" aria-pressed="false">使用记录</button>
    </div>
    <div data-panel class="sk-options"></div>`,true);
  const panel=modal.querySelector('[data-panel]');
  let tab='installed',seq=0;
  async function draw(mode){
    const stamp=++seq;
    tab=mode;
    const state=ui.state;
    for(const b of modal.querySelectorAll('[aria-pressed]'))b.setAttribute('aria-pressed',String(b.dataset.action===mode));
    if(mode==='installed'){
      panel.innerHTML=`
        <div class="sk-entry sk-noclick">
          <div class="sk-grow"><h3>自动推荐技能</h3>
          <p class="sk-hint">未手动指定时，按描述匹配至多两项已启用的内置技能。自定义技能仅在手动选择时加载。</p></div>
          ${switchButton(state.settings.autoRecommend,'自动推荐技能','auto')}
        </div>
        ${state.skills.map(s=>`<div class="sk-entry sk-noclick">
          <div class="sk-grow"><button class="sk-skill-name" data-action="detail" data-id="${esc(s.id)}">${esc(s.id)}</button>
          <p class="sk-subtitle">${esc(s.title)} · ${esc(s.revision.slice(0,12))} · ${s.enabled?'已启用':'已停用'}</p></div>
          <div class="sk-row sk-tight">
            ${s.kind==='custom'?`<button class="sk-btn" data-action="edit" data-id="${esc(s.id)}">编辑</button>`:''}
            ${(s.kind==='custom'||s.optional)&&!s.enabled?`<button class="sk-btn" data-action="remove" data-id="${esc(s.id)}">移除</button>`:''}
          </div>
        </div>`).join('')}`;
    }else if(mode==='history'){
      panel.innerHTML='<p class="sk-hint">正在读取…</p>';
      const {events:items}=await api('history');
      if(seq!==stamp)return;
      panel.innerHTML=`<p class="sk-hint">最近 200 条本项目记录。已准备上下文只表示服务端已组装技能正文，无法证明模型实际使用。检查完成也不代表通过验收。</p>
        ${items.map(e=>`<div class="sk-entry sk-noclick">
          <div class="sk-grow"><h3>${esc(e.id)}</h3>
          <p class="sk-subtitle">${esc(dateLabel(e.at))} · ${esc(e.revision.slice(0,12))}</p></div>
          <div class="sk-toggle"><h3>${esc(events[e.event]||e.event)}</h3>
          <span>${esc(reasons[e.reason]||results[e.result]||'')}</span></div>
        </div>`).join('')||'<p class="sk-empty">尚无技能读取或执行记录。</p>'}`;
    }else if(mode==='verify'){
      panel.innerHTML='<p class="sk-hint">正在核验…</p>';
      const result=await api('verify');
      if(seq!==stamp)return;
      panel.innerHTML=`<div class="sk-hint sk-break">${result.valid?'所有源文件均与本地锁一致。':'部分技能源文件已变化或缺失。检查修改后再同步。'}<br>${esc(result.lockHash)}</div>
        ${result.items.map(s=>`<div class="sk-entry sk-noclick">
          <div class="sk-grow"><h3>${esc(s.id)}</h3>
          <p class="sk-subtitle">${esc(s.error||s.contentHash)}</p></div>
          ${s.canRecover?`<button class="sk-btn" data-action="recover" data-id="${esc(s.id)}">恢复缺失文件</button>`:''}
          <span class="sk-badge" data-status="${s.changed||s.error?'warn':'pass'}">${s.error?'不可读':s.changed?'待同步':'一致'}</span>
        </div>`).join('')}`;
    }
  }
  draw(tab);
  onAction(modal,async(action,button)=>{
    const id=button.dataset.id;
    if(['installed','verify','history'].includes(action))return draw(action);
    if(action==='detail')return ui.detail(id);
    if(action==='auto') {
      await ui.update('settings',{settings:{autoRecommend:!ui.state.settings.autoRecommend}},'已保存自动推荐设置。');
      return draw(tab);
    }
    if(action==='edit'||action==='create'){
      const data=action==='edit'?await api('detail?id='+encodeURIComponent(id)):null;
      return editSkill(ui,data,()=>draw('installed'));
    }
    if(action==='register')return register(ui,()=>draw('installed'));
    if(action==='recover'){
      await ui.update('recover',{entryKey:id},'已按本机版本锁恢复缺失的源文件。');
      return draw('verify');
    }
    if(action==='remove'){
      const confirm=popup(ui,'从项目移除 '+id+'？',`<p>这将解除本地版本锁，保留已存在的自定义技能源文件。之后可用「登记源文件」恢复。</p>
        <div class="sk-row"><button class="sk-btn" data-action="cancel">取消</button><button class="sk-btn sk-primary" data-action="accept">确认移除</button></div>`);
      onAction(confirm.modal,async reply=>{
        if(reply==='accept'){await ui.update('remove',{entryKey:id},'已移除当前项目的技能锁。');await draw(tab)}
        confirm.close();
      });
    }
  });
}
export async function history(ui,skill,onChange){
  const endpoint='versions?id='+encodeURIComponent(skill.id);
  const rows=await ui.api(endpoint);
  if(!ui.current())return;
  const esc=ui.ctx.esc;
  const {modal,close}=popup(ui,'历史修订 · '+skill.id,`
    <p class="sk-hint">本机为当前项目保留最近 64 次不同的自定义技能修订。恢复时会保留现有启停状态，源文件在外部发生修改时不会覆盖。</p>
    ${rows.map(r=>`<div class="sk-entry sk-noclick"><div class="sk-grow">
      <h4>${esc(r.title)} · ${esc(dateLabel(r.at))}</h4>
      <p class="sk-subtitle">${esc(r.revision.slice(0,12))} · ${r.fileCount} 个文件 · 正文 ${r.bytes} 字节</p>
    </div>
    <button data-action="select" data-id="${esc(r.revision)}" class="sk-btn">查看修订</button></div>`).join('')||'<p class="sk-empty">暂时没有其他修订。</p>'}`);
  onAction(modal,async(action,button)=>{
    const revision=button.dataset.id;
    const {row}=await ui.api(endpoint+'&revision='+encodeURIComponent(revision));
    if(!modal.open)return;
    const box=popup(ui,'恢复此修订？',`
      <p class="sk-hint sk-break">${esc(revision)}</p>
      <p class="sk-hint">${esc(row.description)}</p>
      <pre class="sk-text">${esc(row.content)}</pre>
      ${(row.references||[]).map(f=>`<details class="sk-lock"><summary>${esc(f.path)}</summary><pre class="sk-text">${esc(f.content)}</pre></details>`).join('')}
      <div class="sk-row">
        <button class="sk-btn" data-action="cancel">取消</button>
        <button class="sk-btn sk-primary" data-action="restore">确认恢复</button>
      </div>`);
    onAction(box.modal,async choice=>{
      if(choice!=='restore')return box.close();
      await ui.update('restore',{entryKey:skill.id,revision},'已恢复选定修订，请在对话中重新选择。');
      box.close();close();onChange?.();
    });
  });
}

export function editSkill(ui,source,onSaved){
  const {ctx,api}=ui;
  const esc=ctx.esc;
  let references=source?.references||[],example=source?.example;
  const {modal,close}=popup(ui,source?'编辑技能':'添加技能',`
    <p class="sk-hint">粘贴正文，或上传 UTF-8 编码的 SKILL.md、ZIP、.tar.gz 或 .tgz。压缩包上限 1 MiB，正文和参考文本合计 32 KiB。源文件保存在项目的 SKILL/skills 目录，参考文本保存在本机版本锁。仅接受文本，不执行脚本。</p>
    <form class="sk-options">
      <label>技能名称<input class="sk-field" name="id" required maxlength="128" ${source?'readonly':''} placeholder="my-skill" value="${esc(source?.id||'')}"></label>
      <label>标题<input class="sk-field" name="title" maxlength="160" value="${esc(source?.title||'')}" placeholder="可选，便于检索"></label>
      <label>描述<input class="sk-field" name="description" maxlength="4096" value="${esc(source?.description||'')}" placeholder="说明适合使用该技能的场景"></label>
      <div class="sk-row">
        <label class="sk-grow">关键词<input class="sk-field" name="keywords" value="${esc(source?.keywords.join('、')||'')}" placeholder="用逗号分隔"></label>
        <label class="sk-grow">依赖<input class="sk-field" name="dependencies" value="${esc(source?.dependencies.join('、')||'')}" placeholder="已登记的技能名称，用逗号分隔"></label>
      </div>
      <label>导入文件<input class="sk-field" type="file" accept=".md,.markdown,.txt,.zip,.tar.gz,.tgz,.gz,text/markdown,text/plain" data-upload></label>
      <div data-references></div>
      <label>SKILL.md 内容<textarea class="sk-field sk-editor" required name="content" spellcheck="false" rows="10" placeholder="# 目标&#10;&#10;## 输入&#10;&#10;## 步骤&#10;&#10;## 验收">${esc(source?.content||'')}</textarea></label>
      <p class="sk-hint" data-note role="status"></p>
      <div class="sk-row">
        <button type="button" class="sk-btn" data-action="validate">校验正文</button>
        <button type="submit" class="sk-btn sk-primary">${source?'保存新修订':'保存技能'}</button>
      </div>
    </form>`,true);
  const form=modal.querySelector('form'),note=form.querySelector('[data-note]');
  const fields=()=>({...Object.fromEntries(new FormData(form)),references,example});
  const displayFiles=()=>{
    const list=form.querySelector('[data-references]');
    list.hidden=!references.length;
    list.innerHTML=references.map(f=>`<details class="sk-lock"><summary>${esc(f.path)}</summary><pre class="sk-text">${esc(f.content)}</pre></details>`).join('');
  };
  displayFiles();
  const upload=form.querySelector('[data-upload]');
  upload.onchange=async()=>{
    const file=upload.files?.[0];
    if(!file)return;
    const submit=form.querySelector('[type="submit"]');
    submit.disabled=true;
    upload.disabled=true;
    try{
      notice(modal);
      if(/\.(?:zip|tgz|tar\.gz)$/i.test(file.name)){
        if(file.size>1024*1024)throw Error('技能包压缩文件不能超过 1 MiB。');
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onerror=()=>reject(Error('技能包不可读。'));
          reader.onload=()=>resolve(String(reader.result).split(',')[1]);
          reader.readAsDataURL(file);
        });
        const row=await api('package',{data});
        if(source&&source.id!==row.id)throw Error('技能包与当前编辑的技能名称不同，请新建技能后再导入。');
        for(const key of ['id','title','description','keywords','dependencies','content']){
          form.elements[key].value=Array.isArray(row[key])?row[key].join('、'):row[key]||'';
        }
        references=row.references||[];example=row.example;
        displayFiles();
        note.textContent='已解析 '+row.id+'，含 '+references.length+' 份文本参考。请检查正文后保存。';
        return;
      }
      if(file.size>32768)throw Error('SKILL.md 不能超过 32 KiB。');
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      form.elements.content.value=text;
      const header=/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]||'';
      for(const input of ['name','title','description','keywords','dependencies']){
        const value=new RegExp('^'+input+':[ \\t]*(.+)$','m').exec(header)?.[1]?.trim().replace(/^(['"])(.*)\1$/,'$2');
        const el=form.elements[input==='name'?'id':input];
        if(!el.value&&value)el.value=value;
      }
      note.textContent='已载入 '+file.name+'，保存前请核对正文和依赖。';
    }catch(error){notice(modal,error)}
    finally{submit.disabled=false;upload.disabled=false;upload.value=''}
  };
  form.oninput=()=>{note.textContent=''};
  onAction(modal,async action=>{
    if(action!=='validate')return;
    const data=await api('validate',fields());
    note.textContent='正文格式有效 · '+data.contentHash.slice(0,12)+'。保存时将同时校验依赖。';
  });
  form.onsubmit=async e=>{
    e.preventDefault();
    const button=form.querySelector('[type="submit"]');
    if(button.disabled)return;
    button.disabled=true;
    try{
      notice(modal);
      const result=await ui.update(source?'edit':'create',fields(),source?'已保存新修订。':'已登记，阅读并启用后可用于对话。');
      if(result){close();onSaved?.()}
    }catch(error){notice(modal,error)}
    finally{button.disabled=false}
  };
}
function register(ui,onSave){
  const {ctx}=ui;
  const {modal,close}=popup(ui,'登记源文件',`
    <p class="sk-hint">仅登记当前项目内已有的 SKILL/skills/名称/SKILL.md。源文件会保留，登记后默认停用。</p>
    <label>技能名称<input class="sk-field" placeholder="my-skill" maxlength="128"></label>
    <pre class="sk-text" data-preview hidden></pre>
    <div class="sk-row"><button class="sk-btn" data-action="preview">预览正文</button>
      <button class="sk-btn sk-primary" data-action="register" disabled>登记修订</button></div>`);
  const el=modal.querySelector('input'),button=modal.querySelector('[data-action="register"]'),pre=modal.querySelector('pre');
  let source;
  el.oninput=()=>{button.disabled=true;pre.hidden=true;source=null};
  onAction(modal,async action=>{
    if(action==='preview'){
      const id=el.value;
      const result=await ui.api('source?id='+encodeURIComponent(id));
      if(id!==el.value)return;
      source=result;
      pre.textContent=source.content;
      pre.hidden=false;
      button.disabled=false;
    }else if(action==='register'&&source){
      await ui.update('register',{id:source.id,expectedSourceHash:source.hash},'已登记修订，当前为停用状态。');
      close();onSave();
    }
  });
}
