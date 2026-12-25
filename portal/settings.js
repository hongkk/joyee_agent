import {$,esc,icon,request,toast,modal,confirm} from './ui.js';
import {showEnvironment} from './environment.js';
import {showSettings,projectMenu} from './project-settings.js';
const foot=(label='保存')=>`<div class="pc-foot"><button type="button" class="pc-btn" data-pc="close">取消</button><button class="pc-btn strong" type="submit">${esc(label)}</button></div>`;
const row=(action,label,value='')=>`<button type="button" class="pc-row-link" data-link="${esc(action)}"><b>${esc(label)}</b><span>${esc(value)} ${icon('chevron-right',14)}</span></button>`;
const date=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
export function dialogs(ctx){
  const handles=name=>['settings','environment','save','project-new','project-menu','notifications','share','shares','projectSettings'].includes(name);
  function newProject({name='',kind='starter',repo=false,fromProjectId}={}){
    const projects=ctx.data.projects;
    const select=projects.map(p=>`<option value="${esc(p.id)}" ${p.id===ctx.project?.id?'selected':''}>${esc(p.name)}</option>`).join('');
    const close=modal({title:'新建项目',width:528,html:`<form id="project-form" class="pc-shell-form">
      <p class="pc-hint">为新想法创建一个空间，或继续已有项目。</p>
      <div class="pc-environment-notice"><b>创建到 本机</b><small>项目保存在这台电脑，模型调用使用已登录的 Codex CLI 和账号额度。</small></div>
      <label>项目名称<input type="text" name="name" id="project-name" placeholder="例如：积木消除探索" required autocomplete="off" maxlength="40" value="${esc(name)}"></label>
      <span class="pc-form-label">开始方式</span>
      <div class="pc-tile-grid">
        <label><input type="radio" name="source" value="starter" checked>${icon('file-plus-2',20)}<span>${kind==='jelly'?'果冻消消乐':kind==='moon'?'月港点灯':'空白项目'}<small>${kind==='starter'?'从想法开始创建':'独立的 Cocos 示例副本'}</small></span></label>
        <label><input type="radio" name="source" value="repo">${icon('folder-git-2',20)}<span>已有代码仓库<small>选择本机项目或源码包</small></span></label>
      </div>
      <div hidden data-repository><label>导入来源<select name="original">${select}<option value="jelly">内置示例 · 果冻消消乐</option><option value="moon">内置示例 · 月港点灯</option><option value="zip">选择本机 Cocos 源码 ZIP…</option></select></label>
      <input type="file" hidden name="zip" accept=".zip" aria-label="选择源码 ZIP"><p class="pc-hint">只导入受信任项目，脚本将在试玩时运行。仅导入兼容模板的游戏脚本、素材与主题，构建脚本仍使用本机标准版本。ZIP 上限 64 MiB。</p></div>
      <div hidden data-fail class="pc-warn"></div>${foot('创建项目')}</form>`,
      onMount(el){
        const f=$('form',el),submit=$('button[type=submit]',f),z=f.elements.zip;
        el.closest('.pc-dialog').classList.add('pc-create-dialog');
        function update(){
          $('[data-repository]',f).hidden=f.elements.source.value!=='repo';
          z.hidden=f.elements.original.value!=='zip';
          submit.disabled=!f.elements.name.value.trim()||f.elements.source.value==='repo'&&!z.hidden&&!z.files.length;
        }
        if(repo)f.elements.source.value='repo';
        if(fromProjectId&&projects.some(p=>p.id===fromProjectId))f.elements.original.value=fromProjectId;
        f.onchange=update;f.oninput=update;update();f.elements.name.focus();
        f.onsubmit=async e=>{
          e.preventDefault();submit.disabled=true;
          const fail=$('[data-fail]',f);
          fail.hidden=true;
          try{
            const title=f.elements.name.value.trim();
            if(f.elements.source.value==='repo'){
              const parent=f.elements.original.value;
              if(parent==='jelly'||parent==='moon'){
                await ctx.newProject({name:title,kind:parent,build:true});
                close();requestAnimationFrame(()=>$('#chat-input')?.focus());
                return;
              }
              let body={name:title,fromProjectId:parent},op='clone';
              if(parent==='zip'){
                const file=z.files[0];
                if(!file||file.size>67108864)throw new Error('请选择 64 MiB 以内的 ZIP 文件。');
                const raw=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file)});
                body={name:title,base64:raw.split(',')[1]};op='zip';
              }
              const result=await request(ctx.api('importer/'+op),body);
              await ctx.refresh();await ctx.selectProject(result.project.id);
              toast('已导入 '+result.imported.length+' 个文件，跳过 '+result.skipped.length+' 个。请确认后再编译。');
            }else await ctx.newProject({name:title,kind,build:kind==='moon'||kind==='jelly'});
            close();
            requestAnimationFrame(()=>$('#chat-input')?.focus());
          }catch(e){fail.hidden=false;fail.textContent=e.message||'未能导入项目。';update()}
        };
      }});
    return close;
  }
  async function save(){
    const snapshot=await request(ctx.api('workfiles/save'),{});
    toast('已保存当前版本 · '+snapshot.id,'success');ctx.emit('saved',snapshot);return snapshot;
  }
  function settings(){return showSettings(ctx)}
  function environment(){return showEnvironment(ctx)}
  function notifications(){
    const rows=ctx.agent?.sessions?.map(s=>({sessionId:s.id,t:s.turns.at(-1),title:s.title})).filter(r=>r.t)||[];
    modal({title:'通知',html:`<div class="pc-shell-form"><p class="pc-hint">当前项目的会话和构建动态</p>
    ${rows.slice(0,7).map(r=>row('session-'+r.sessionId,r.title,({approval:'等待确认',running:'执行中',completed:'完成',failed:'失败',cancelled:'已停止',building:'编译中',queued:'排队中'})[r.t.status])).join('')}
    ${ctx.jobs.slice(0,6).map(j=>row(j.id,j.stage,date(j.created))).join('')}
    ${!ctx.jobs.length&&!rows.length?'<p>暂无通知</p>':''}${row('tasks','查看全部任务')}</div>`,onMount(el,close){
      el.onclick=e=>{
        const v=e.target.closest('[data-link]')?.dataset.link;
        if(!v)return;close();
        if(v.startsWith('session-'))ctx.open('agent',{sessionId:v.slice(8)});
        else if(v==='tasks')ctx.open('tasks');else ctx.open('history',{jobId:v});
      };
    }});
  }
  async function open(name,detail){
    switch(name){
      case 'project-new':return newProject(detail);
      case 'project-menu':return projectMenu(ctx,detail);
      case 'settings':case 'projectSettings':return settings();
      case 'environment':return environment();
      case 'save':return save();
      case 'notifications':return notifications();
      case 'share':case 'shares':return (await import('./shares.js')).show(ctx,name);
    }
  }
  return {handles,open,newProject};
}
