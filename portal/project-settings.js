import {$,esc,icon,modal,popup,item,confirm,request,toast} from './ui.js';
import {gauge} from './environment.js';
const size=bytes=>bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(2)+' MiB';
const base=p=>'/api/projects/'+p.id+'/';
const entry=(action,label,mark)=>`<button type="button" data-link="${action}">${icon(mark,16)}${esc(label)}</button>`;
const context=p=>p.kind==='jelly'?'果冻消消乐':p.kind==='moon'?'月港点灯':'Cocos · 基础工程';
async function archive(ctx,p){
  const active=Boolean(p.archivedAt);
  if(!await confirm((active?'将此项目放回项目列表。':'归档后将从项目列表移出，可在「已归档」中恢复。源码、构建和会话都会保留。')+' \n'+p.name,active?'恢复项目':'归档项目'))return;
  await request(base(p)+'manage/archive',{expected:p.archivedAt||0,archived:!active});
  await ctx.refresh();
  ctx.emit('agent',ctx.agent);
  const next=ctx.data.projects.find(o=>!o.archivedAt);
  if(!active&&p.id===ctx.project?.id&&next)await ctx.selectProject(next.id);
  toast(active?'项目已恢复':'项目已归档，可从项目切换器恢复','success');
}
function cleanCache(ctx,p){
  modal({title:'清理磁盘空间',html:`<div class="pc-settings-inner"><b>${esc(p.name)}</b>
    <p>只清理本项目可重新生成的 Cocos 编译缓存。源码、素材、版本、已下载文件和可玩产物会保留。下次编译需要更长时间。</p>
    <div data-review>正在核对缓存…</div></div>`,onMount(el,close){
    const target=$('[data-review]',el);
    async function load(){
      try{
        const review=await request(base(p)+'manage/cache');
        if(!el.isConnected)return;
        target.innerHTML=`<p>${review.items.length?'可清理 '+review.items.length+' 组，共 '+size(review.size):'暂无可清理的独立缓存。'}${review.ignored?' 保留 '+review.ignored+' 个无法确认的缓存。':''}</p>
          ${review.items.map(v=>'<div class="pc-archive-line">构建 '+esc(v.jobId)+'<small>'+size(v.size)+'</small></div>').join('')}
          <div class="pc-foot"><button class="pc-btn" type="button" data-pc="close">取消</button>
          <button class="pc-btn strong" data-clean ${review.items.length?'':'disabled'}>清理缓存</button></div>`;
        const btn=$('[data-clean]',target);
        btn.onclick=async()=>{
          if(!await confirm('确定释放 '+size(review.size)+' 编译缓存？不会删除工程源文件、构建包或历史版本。','清理磁盘空间'))return;
          btn.disabled=true;
          try{
            const answer=await request(base(p)+'manage/clear',{confirm:true,stamp:review.stamp});
            toast('已清理 '+answer.cleared+' 组缓存，释放 '+size(answer.bytes),'success');close();
          }catch(e){toast(e.message,'error');await load()}
        };
      }catch(e){target.innerHTML='<p class="pc-warn">'+esc(e.message)+'</p><button type="button" class="pc-btn">刷新</button>';$('button',target).onclick=load}
    }
    load();
  }});
}
export function projectMenu(ctx,{anchor,projectId}){
  const p=ctx.data.projects.find(i=>i.id===projectId);
  if(!p)return;
  const archived=!!p.archivedAt;
  return popup(anchor,item('base','git-branch','基础工程','›')+'<hr>'+item('clean','brush','清理磁盘空间')+'<hr>'+
    item('settings','sliders-horizontal','项目设置')+'<hr>'+item('archive',archived?'archive-restore':'archive',archived?'恢复项目':'归档'),
    async value=>{
      if(value==='clean')return cleanCache(ctx,p);
      if(value==='archive')return archive(ctx,p);
      if(value==='base'){
        return popup(anchor,'<p>'+esc(context(p))+'</p>'+item('files','folder-open','查看项目文件')+item('git','git-branch','版本与检查点')+
          item('backup','download','下载当前目录')+item('clone','copy','从此项目创建副本'),
          async key=>{
            if(key==='backup')return location.assign(base(p)+'source.zip');
            if(key==='clone')return ctx.open('project-new',{name:(p.name.slice(0,32)+' 副本'),repo:true,fromProjectId:p.id});
            if(p.id!==ctx.project?.id)await ctx.selectProject(p.id);
            await ctx.open(key);
          },{width:202,align:'right'});
      }
      return showSettings(ctx,p);
    },{width:176,align:'right',onMount:el=>{
      el.classList.add('project-shortcuts');
      el.querySelector('[data-value=base] small').innerHTML=icon('chevron-right',16);
    }});
}
export function showSettings(ctx,p=ctx.project){
  if(!p)return;
  const names=[['info','基本信息'],['tools','工具配置'],['runtime','运行与资源'],['more','管理']];
  let section='info',alive=true,details=null,timer,loading=false;
  const local=(label,caption,button)=>`<div class="pc-settings-action"><div><b>${label}</b><p>${caption}</p></div>${button}</div>`;
  return modal({title:'项目设置',width:688,html:`<div class="pc-project-caption">${esc(p.name)}</div>
    <div role="tablist" class="pc-settings-tabs" aria-label="项目设置">${names.map(([key,label])=>`<button role="tab" data-kind="${key}" id="settings-${key}" aria-controls="pc-setting-body">${label}</button>`).join('')}</div>
    <div id="pc-setting-body" class="pc-settings-inner" role="tabpanel"></div>`,
    onMount(el,close){
      const root=el.closest('.pc-dialog');root.classList.add('pc-settings-box');
      const target=$('#pc-setting-body',el);
      const tabs=[...el.querySelectorAll('[role=tab]')];
      const view=()=>{
        if(!alive)return;
        for(const b of tabs){
          const selected=b.dataset.kind===section;
          b.setAttribute('aria-selected',String(selected));b.tabIndex=selected?0:-1;
        }
        target.setAttribute('aria-labelledby','settings-'+section);
        const ref=typeof p.reference?.name==='string'?p.reference.name:p.remix?.description||p.originalName||'未设置参考链接';
        if(section==='info'){
          target.innerHTML=`<form><label>项目名称<input name="title" maxlength="40" required autocomplete="off" value="${esc(p.name)}"></label>
            <div class="pc-name-footer"><button type="submit" disabled>保存名称</button></div></form>
            <dl><dt>所属环境</dt><dd>local</dd><dt>参考链接</dt><dd>${esc(ref)}</dd></dl>
            <p>${esc(context(p))} · 项目保存在本机，修改名称不会移动工程目录。</p>
            <div class="pc-settings-links">${entry('environment','运行环境','cloud')}${entry('backup','下载当前目录','download')}${entry('export','打包与商店链接','package')}</div>`;
          const form=$('form',target),save=$('button[type=submit]',form),input=form.elements.title;
          input.oninput=()=>{save.disabled=!input.value.trim()||input.value.trim()===p.name};
          form.onsubmit=async e=>{
            e.preventDefault();save.disabled=true;
            try{
              await request(base(p)+'rename',{name:input.value.trim()});
              await ctx.refresh();ctx.emit('agent',ctx.agent);toast('项目名称已保存','success');close();
            }catch(err){toast(err.message,'error');input.oninput()}
          };
        }
        if(section==='tools')target.innerHTML=
          local('MCP 配置','配置模型可调用的项目工具及其读取范围。',entry('mcp','配置','plug'))+
          '<p>工具配置作用于此项目的所有会话。</p>'+
          local('Skills 管理','查看、启用或同步当前项目的技能。管理其他项目时，会先切换到该项目。',entry('skills','管理技能','sparkles'));
        if(section==='runtime'){
          target.innerHTML=`<p>资源占用为本机整体数据，包含使用此环境的其他项目。</p>
            <div data-stats>正在检查本机运行环境…</div>
            <div class="pc-settings-links">${entry('environment','运行环境','cloud')}${entry('desktop','桌面','monitor')}${entry('terminal','终端','square-terminal')}${entry('clean','清理磁盘空间','brush')}</div>`;
          refreshStats();
        }
        if(section==='more')target.innerHTML=
          (p.archivedAt?local('已归档','恢复后将回到项目列表。',entry('archive','恢复项目','archive-restore')):
            local('归档项目','归档后将从项目列表移出，可在「已归档」中恢复。',entry('archive','归档项目','archive')))+
          '<div class="pc-settings-links">'+entry('git','版本与检查点','git-branch')+entry('params','调整参数','sliders-horizontal')+entry('clean','清理磁盘空间','brush')+'</div>'+
          '<p>从示例新建独立工程，保留当前项目。</p><div class="pc-settings-links">'+entry('jelly','新建果冻示例','candy')+entry('moon','新建月港点灯示例','moon-star')+'</div>';
        target.scrollTop=0;
      };
      async function refreshStats(){
        if(!alive||loading)return;
        loading=true;
        const scroll=target.scrollTop;
        try{
          details=await request('/api/resources');
          if(!alive||section!=='runtime')return;
          $('[data-stats]',target).innerHTML=`<div class="env-resources"><p>本机运行实例 ID</p>
            <div class="env-line"><b>${esc(details.instance)}</b><div>${entry('copy-id','','copy')}${entry('terminal','','square-terminal')}</div></div>
            <div class="env-line"><b>资源使用情况</b>${entry('refresh','','refresh-cw')}</div>
            ${gauge('cpu','处理器',details.cpu)}${gauge('memory-stick','内存',details.memory)}${gauge('hard-drive','磁盘',details.disk)}</div>`;
          for(const b of target.querySelectorAll('.env-line [data-link]'))b.setAttribute('aria-label',({'refresh':'刷新状态','copy-id':'复制运行实例 ID','terminal':'打开终端'})[b.dataset.link]);
          target.scrollTop=scroll;
        }catch(e){
          if(alive&&section==='runtime')$('[data-stats]',target).innerHTML='<p class="pc-warn">'+esc(e.message)+'</p>'+entry('refresh','刷新','refresh-cw');
        }finally{loading=false}
      }
      async function choose(e){
        const b=e.target.closest('button');if(!b)return;
        if(b.dataset.kind){
          if(section!==b.dataset.kind){section=b.dataset.kind;view()}
          return;
        }
        const key=b.dataset.link;
        if(!key)return;
        if(key==='backup'){location.assign(base(p)+'source.zip');return}
        if(key==='copy-id'){await navigator.clipboard.writeText(details.instance);return toast('已复制运行实例 ID','success')}
        if(key==='refresh')return refreshStats();
        if(key==='clean')return cleanCache(ctx,p);
        if(key==='archive'){close();return archive(ctx,p)}
        close();
        if(['moon','jelly'].includes(key))return ctx.open('project-new',{kind:key,name:(key==='moon'?'月港点灯 ':'果冻示例 ')+(ctx.data.projects.length+1)});
        if(p.id!==ctx.project?.id)await ctx.selectProject(p.id);
        if(key==='skills')return (await import('./skills.js')).showManager(ctx);
        if(key==='mcp')return (await import('./mcp.js')).showMcp(ctx);
        return ctx.open(key,key==='export'?{configure:true}:{});
      }
      el.onclick=e=>choose(e).catch(err=>toast(err.message,'error'));
      el.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
        const index=tabs.indexOf(e.target);if(index<0)return;
        e.preventDefault();const b=tabs[(index+(e.key==='ArrowLeft'?3:1))%4];b.click();b.focus();
      };
      view();timer=setInterval(()=>{if(section==='runtime'&&!document.hidden)refreshStats()},10000);
    },onClose(){alive=false;clearInterval(timer)}});
}
