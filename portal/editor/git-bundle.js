import {size,prettyTime} from './rules.js';

const limit=128*1024**2;
const validId=value=>typeof value==='string'&&/^[0-9a-f]{40}$/.test(value);
function suggestedName(ctx,filename){
  const stem=filename.replace(/\.bundle$/i,'').replace(/[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'').trim();
  const ref=/^playcraft-([0-9a-f]{12})-[0-9a-f]{12}$/i.exec(stem);
  const projects=ctx.data?.projects||[];
  const origin=ref?projects.find(project=>project.id===ref[1])?.name:stem;
  const base=[...(origin||'Git 备份')].slice(0,30).join('')+' - 恢复';
  let name=base;
  for(let n=2;projects.some(project=>project.name===name);n++)name=base+' '+n;
  return name;
}

async function inspect(endpoint,file,signal){
  if(!/\.bundle$/i.test(file.name))throw Error('请选择后缀为 .bundle 的本机备份。');
  if(!file.size||file.size>limit)throw Error('备份不能为空，文件大小不能超过 128 MiB。');
  if(await file.slice(0,16).text()!=='# v2 git bundle\n')throw Error('请使用工作台导出的完整 Git 备份文件。');
  const response=await fetch(endpoint,{
    method:'POST',mode:'same-origin',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/octet-stream'},body:file,signal
  });
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Error(result?.error||'检查备份失败，请重新选择文件。');
  if(!result?.token||result.bytes!==file.size||!/^[0-9a-f]{64}$/.test(result.hash)||
    !validId(result.head)||!Number.isInteger(result.commits)||!Number.isFinite(result.expiresAt)||
    !Array.isArray(result.branches)||!result.branches.length||
    !result.branches.every(branch=>typeof branch.name==='string'&&validId(branch.head))||
    !result.branches.some(branch=>branch.name===result.defaultBranch&&branch.head===result.head))
    throw Error('备份摘要不完整，请重新选择文件。');
  return result;
}
function evidence(ui,items){
  return '<dl class="ed-sync-review">'+items.map(([title,detail])=>
    '<dt>'+ui.esc(title)+'</dt><dd><bdi>'+ui.esc(detail)+'</bdi></dd>').join('')+'</dl>';
}

export async function importBundle(ui){
  const {button:b,icon,esc,ctx}=ui;
  const api=ctx.api('importer/bundle/');
  const created=await ui.dialog({
    title:'从 .bundle 恢复项目',width:600,className:'ed-git-import',
    html:`<p>请选择可信的 PlayCraft 完整备份。工作台会检查全部分支和提交，确认后再新建工程。当前项目不会被覆盖。</p>
      <div class="ed-bundle-drop">
        <input type="file" aria-label="Git 备份文件" accept=".bundle" hidden>
        ${icon('archive-restore',23)}
        <div><strong>拖入 .bundle 文件</strong><small>最多 128 MiB、<span>64 个分支</span>和 <span>1024 次提交</span></small></div>
        ${b('bundle-choose','选择文件','folder-open',{text:true,style:'ed-outline'})}
      </div>
      <div class="ed-bundle-result" aria-live="polite" hidden></div>`,
    footer:b('close','取消','',{text:true,style:'ed-outline'})+
      b('bundle-review','查看并确认','',{text:true,style:'ed-primary',disabled:true}),
    mount(el,{problem,submit}){
      const q=selector=>el.querySelector(selector);
      const input=q('input[type=file]'),drop=q('.ed-bundle-drop'),review=q('[data-ed=bundle-review]');
      const host=q('.ed-bundle-result'),body=q('.ed-body');
      let record,reading=false,closed=false,expires=null;
      const controller=new AbortController();
      const abandon=token=>{
        if(token)ctx.request(api+'discard',{token}).catch(()=>{ /* Scheduled expiry is the fallback. */ });
      };
      function clear(){
        clearTimeout(expires);abandon(record?.token);
        record=null;review.disabled=true;host.replaceChildren();host.hidden=true;
      }
      function expired(){
        clear();
        problem('本次检查已过期，请重新选择备份。');
      }
      function display(file,metadata){
        const entries=[['本机文件',file.name+'　'+size(file.size)],['SHA-256',metadata.hash],
          ['提交历史',metadata.branches.length+' 个分支，共 '+metadata.commits+' 次提交']];
        host.innerHTML=`${evidence(ui,entries)}
          <label class="ed-field">打开的分支
            <select class="ed-input" aria-label="打开的分支">${metadata.branches.map(item=>
              '<option value="'+esc(item.name)+'" '+(item.name===metadata.defaultBranch?'selected':'')+'>'+
              esc(item.name)+(item.name===metadata.defaultBranch?'（默认）':'')+'</option>').join('')}
            </select>
          </label>
          <div class="ed-bundle-tip"></div>
          <label class="ed-field">新项目名称
            <input class="ed-input" aria-label="新项目名称" value="${esc(suggestedName(ctx,file.name))}" maxlength="40" autocomplete="off">
          </label>
          <p>保留全部分支，工作区使用所选提交。恢复时不会运行备份脚本、Git 钩子或自动构建。聊天和检查点不在备份内。<br>本机检查有效至 ${prettyTime(metadata.expiresAt)}。</p>`;
        const select=q('select'),name=q('input.ed-input');
        const update=()=>{
          const branch=metadata.branches.find(item=>item.name===select.value);
          if(!branch)return;
          q('.ed-bundle-tip').innerHTML=`<code>${esc(branch.head)}</code><span>
            ${esc(branch.subject||'')}${branch.created?'　'+prettyTime(branch.created):''}</span>`;
          review.disabled=!name.value.trim();
        };
        select.onchange=update;name.oninput=()=>{problem();review.disabled=!name.value.trim();};
        update();
        record={...metadata,file:file.name};
        expires=setTimeout(()=>{if(!body.inert)expired();},Math.max(0,metadata.expiresAt-Date.now()));
      }
      async function choose(files){
        if(reading||body.inert||!files.length)return;
        clear();problem();
        if(files.length!==1){problem('一次请选择一个 .bundle 文件。');return;}
        reading=true;drop.inert=true;
        host.hidden=false;host.innerHTML=ui.state('正在本机检查备份和提交历史…','loading');
        try{
          const result=await inspect(api+'inspect',files[0],controller.signal);
          if(closed){abandon(result.token);return;}
          display(files[0],result);
        }catch(error){
          if(!closed){clear();problem(error.message||'检查备份失败。');}
        }finally{reading=false;drop.inert=false;}
      }
      q('[data-ed=bundle-choose]').onclick=()=>input.click();
      input.onchange=()=>{const files=Array.from(input.files);input.value='';choose(files);};
      drop.ondragover=event=>{event.preventDefault();event.stopPropagation();if(!reading)drop.classList.add('ed-over');};
      drop.ondragleave=()=>drop.classList.remove('ed-over');
      drop.ondrop=event=>{
        event.preventDefault();event.stopPropagation();drop.classList.remove('ed-over');
        choose(Array.from(event.dataTransfer.files));
      };
      review.onclick=()=>submit(async()=>{
        if(!record||closed||reading)return false;
        if(record.expiresAt<=Date.now()){expired();return false;}
        const selected=record.branches.find(entry=>entry.name===q('select').value);
        const name=q('input.ed-input').value.trim();
        if(!name||[...name].length>40||/[<>:"/\\|?*\u0000-\u001f]/.test(name))throw Error('请输入 1 至 40 个字符的有效工程名。');
        if(ctx.data?.projects?.some(project=>project.name===name))throw Error('工程名已存在，请换一个名称。');
        body.inert=true;
        try{
          const ok=await ui.ask({
            title:'确认恢复到新项目',description:'将从以下本机备份新建并打开工程。请确认文件来源可信，原工程和现有版本记录将保留。',
            details:evidence(ui,[['本机文件',record.file],['SHA-256',record.hash],['新项目',name],
              ['打开分支',selected.name],['所选提交',selected.head],['保留历史',record.branches.length+' 个分支，'+record.commits+' 次提交']]),
            confirm:'恢复并打开',cancel:'返回检查'
          });
          if(!ok||closed)return false;
          ui.check();
          if(Date.now()>=record.expiresAt){expired();return false;}
          const payload={name,token:record.token,branch:selected.name,head:selected.head,confirmed:true};
          review.querySelector('span').textContent='正在恢复…';
          const data=await ctx.request(api+'restore',payload);
          record=null;clearTimeout(expires);review.disabled=true;
          if(!data?.project?.id||data.project.id===ui.id)throw Error('未能确认新项目编号，请刷新工作区查看。');
          return data;
        }catch(error){
          if(error.status===410)clear();
          throw error;
        }finally{
          if(!closed){body.inert=false;review.querySelector('span').textContent='查看并确认';}
        }
      });
      return ()=>{closed=true;controller.abort();clearTimeout(expires);abandon(record?.token);};
    }
  });
  if(!created||!ui.active())return;
  const {project}=created;
  try{
    await ctx.selectProject(project.id,{target:'agent',initialView:'git'});
    await ctx.open('git');
    ctx.toast('已恢复「'+project.name+'」，共 '+created.branches+' 个分支，已打开 '+created.restoredFrom.branch+'。','success');
  }catch{
    ctx.toast('已恢复「'+project.name+'」。自动打开失败，请从项目列表选择新项目。','info');
  }
}
