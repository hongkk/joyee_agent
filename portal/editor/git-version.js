import {prettyTime} from './rules.js';
import {patchView} from './code.js';

const types={init:'工程初始化',turn:'AI 自动提交',undo:'对话撤销',rollback:'历史回滚'};
const stages={queued:'等待构建',running:'正在构建',success:'构建成功',failed:'构建失败',cancelled:'构建已取消'};
const heading=item=>item.message.split('\n')[0]||'未填写提交说明';
const short=item=>item.id.slice(0,Math.max(8,item.shortId.length));
// Trust only project-scoped links returned by the local repository. A bundle
// or a manual commit can contain arbitrary text, including matching titles.
function metadata(ui,item){
  return item.playcraft?.projectId===ui.id?item.playcraft:null;
}
function findTurn(ui,meta){
  if(!meta?.sessionId||!meta.turnId)return {};
  const session=ui.ctx.agent?.sessions?.find(s=>s.id===meta.sessionId);
  const index=session?.turns.findIndex(t=>t.id===meta.turnId)??-1;
  return {session,index,turn:session?.turns[index]};
}
function jobsFor(ui,item,receipt){
  const ids=new Set(metadata(ui,item)?.jobIds||[]);
  if(receipt?.job)ids.add(receipt.job.id);
  const jobs=(ui.ctx.jobs||[]).filter(j=>j.projectId===ui.id&&(j.gitCommit===item.id||j.gitTurnCommit===item.id||ids.has(j.id)));
  if(receipt?.job&&!jobs.some(j=>j.id===receipt.job.id))jobs.unshift(receipt.job);
  return jobs;
}
function jobLabel(job){
  if(job.partial)return '部分导出成功';
  return stages[job.status]||job.stage||'查看构建';
}

export function logRow(ui,item,head){
  const {esc}=ui;
  const meta=metadata(ui,item),kind=meta?.kind;
  const {turn}=findTurn(ui,meta);
  const title=turn?.message?.replace(/\s+/g,' ').trim().slice(0,120)||heading(item);
  const job=jobsFor(ui,item)[0];
  const tags=[item.id===head?'当前':'',types[kind],job&&jobLabel(job)].filter(Boolean).join(' · ');
  return `<button type="button" data-ed="show-commit" class="ed-log-row" data-path="${esc(item.id)}"
    title="${esc(title)} · ${esc(item.author)} · ${prettyTime(item.created)}">
    <code>${esc(short(item))}</code><span>${esc(title)}</span>
    ${tags?`<small>${esc(tags)}</small>`:''}</button>`;
}

function conversation(ui,meta){
  if(!meta?.sessionId||!meta.turnId)return '';
  const {ctx,button:b,esc}=ui;
  const {session,index,turn}=findTurn(ui,meta);
  if(index<0){
    const archived=ctx.agent?.archivedSessions?.find(s=>s.id===meta.sessionId);
    return `<span>${archived?'会话已归档 · '+esc(archived.title)+'，请先恢复会话':'本机未找到对应回合'}</span>`;
  }
  const label='第 '+(index+1)+' 轮 · '+(turn.message||session.title||'附件消息');
  return b('view-turn','查看对应对话','message-square',{style:'ed-version-link',text:label,
    title:[session.title,label,meta.turnId].filter(Boolean).join('\n')});
}

export async function openConversation(ui,item){
  const {ctx}=ui,meta=metadata(ui,item);
  if(!findTurn(ui,meta).turn)throw Error('未找到对应的对话，请刷新或检查会话归档。');
  await ctx.open('agent',{sessionId:meta.sessionId});
  if(ui.active()&&ctx.agent.currentId===meta.sessionId)
    ctx.emit('focusTurn',{projectId:ui.id,sessionId:meta.sessionId,turnId:meta.turnId});
}

function buildLink(ui,item,job,receipt){
  const {button:b,esc,ctx}=ui;
  const exact=job.gitCommit===item.id;
  const kind=metadata(ui,item)?.kind;
  const reused=receipt?.reused&&receipt?.job?.id===job.id||['undo','rollback'].includes(kind)&&job.gitCommit&&job.gitCommit!==item.id;
  const relation=exact?'':reused?'复用 · ':kind==='turn'?'同轮 · ':'关联 · ';
  const label=relation+jobLabel(job);
  const stage=job.status==='running'&&job.stage?' · '+job.stage:'';
  const playable=job.status==='success'&&(job.artifacts?.length||job.previews?.length);
  const current=ctx.project.previewId===job.id;
  return `<div class="ed-version-job" data-state="${esc(job.status)}">
    ${b('view-build','查看构建 '+job.id,'package',{path:job.id,text:label+' · '+job.id+stage,style:'ed-version-link',title:label+' · '+job.id+stage})}
    ${playable?b('view-preview',current?'试玩':'试玩历史构建','play',{path:job.id,text:true}):''}
    ${!exact&&kind==='turn'?'<p>这是同轮构建，源码可能包含其他改动或后续修复前的内容。</p>':''}
    ${job.status==='failed'?`<p>${esc(job.error||'请查看构建日志。')}<br>${ctx.project.previewId?'当前预览未切换到这次构建。':'当前尚无可用预览。'}</p>`:''}
  </div>`;
}

export function versionInfo(ui,item,data,receipt){
  const {esc,button:b,ctx}=ui;
  const meta=metadata(ui,item),annotation=types[meta?.kind]||(item.parents.length>1?'合并提交':'Git 提交');
  const jobs=jobsFor(ui,item,receipt);
  const blocked=data.merging?'合并尚未完成，请先解决冲突或中止合并。':
    data.staged.length||data.changes.length||data.conflicts.length?'有未提交的更改。请先提交，避免覆盖手动修改。':
    ctx.busy?'正在执行任务，请等待完成后再恢复版本。':'';
  const current=data.head===item.id;
  const cause=blocked||(current?'已是当前版本。':'');
  return `<div class="ed-diff-head">${b('back','返回变更列表','arrow-left')}
    <code title="${esc(item.id)}">${esc(short(item))}</code>${b('copy-id','复制提交编号','copy')}
    <span class="ed-grow"></span>
    ${b('restore','还原此版本','history',{text:'仅还原文件',style:'ed-outline',disabled:!!cause,title:cause||'写入工作区，保留为未暂存的更改'})}
    ${b('rollback','回滚并构建','rotate-ccw',{text:true,style:'ed-primary',disabled:!!cause,title:cause||'先预览回滚差异，再生成新提交和预览'})}
    </div>
    <div class="ed-version-body">
      <div class="ed-version-heading"><strong>${esc(annotation)}</strong>${current?'<span>当前版本</span>':''}
        <span>${prettyTime(item.created)} · ${esc(item.author)}</span></div>
      <div class="ed-version-title">${esc(heading(item))}</div>
      ${!meta&&item.message.includes('\n')?`<details><summary>完整说明</summary><pre>${esc(item.message)}</pre></details>`:''}
      ${item.refs?`<span class="ed-version-refs">${esc(item.refs)}</span>`:''}
      ${conversation(ui,meta)}
      ${meta?.target?b('view-target','查看原提交','git-commit-horizontal',{path:meta.target,text:(meta.kind==='undo'?'撤销的提交':'回滚来源')+' · '+meta.target.slice(0,8),style:'ed-version-link'}):''}
      ${receipt?`<p class="ed-version-result" role="status">${receipt.git.status==='unchanged'?'文件内容已一致，未新增提交。':'已回滚并保留原提交历史。'}${receipt.reused?'已复用匹配的构建。':''}</p>`:''}
      ${receipt?.warning?`<p role="alert">${esc(receipt.warning)}</p>`:''}
      ${jobs.length?jobs.map(job=>buildLink(ui,item,job,receipt)).join(''):'<span>暂无关联构建</span>'}
      ${blocked&&!current?`<p class="ed-version-warning">${esc(blocked)}</p>`:''}
    </div>`;
}

export function rollbackDialog(ui,item,data,apply){
  const {button:b,esc}=ui;
  const request={commit:item.id,expectedHead:data.head,expectedBranch:data.branch};
  return ui.dialog({
    title:'回滚并构建',className:'ed-rollback',width:760,
    html:`<p>将「${esc(data.branch)}」恢复到目标版本的工程文件，保留所有历史提交。文件有变化时先保存检查点，再新增回滚提交。仅在构建成功或有匹配的可用构建时更新试玩。</p>
      <dl class="ed-sync-review"><dt>当前版本</dt><dd>${esc(data.head.slice(0,8))}</dd>
        <dt>目标版本</dt><dd>${esc(short(item))} · ${esc(heading(item))}</dd></dl>
      <h4>本次回滚将写入的差异</h4>
      <div class="ed-rollback-diff">${ui.state('正在比较两个版本…','loading')}</div>`,
    footer:b('close','取消','',{text:true,style:'ed-outline'})+
      b('accept','确认回滚并构建','',{text:true,style:'ed-red',disabled:true}),
    mount(el,{submit,problem}){
      const confirm=el.querySelector('[data-ed="accept"]'),host=el.querySelector('.ed-rollback-diff');
      confirm.onclick=()=>submit(async()=>{
        try{return await apply(request);}
        catch(error){
          // A stale comparison cannot be reused for a second confirmation.
          if([409,428].includes(error.status))confirm.disabled=true;
          throw error;
        }
      });
      ui.get('git/diff',{from:request.expectedHead,to:request.commit}).then(result=>{
        if(!el.isConnected)return;
        if(result.from!==request.expectedHead||result.to!==request.commit)throw Error('无法核对版本，请刷新后重试。');
        patchView(host,result.diff||'两个版本的工程文件一致。');
        if(result.truncated)problem('仅展示部分差异。确认后会恢复目标版本的全部文件。');
        confirm.disabled=false;
      }).catch(error=>{
        if(el.isConnected)host.innerHTML=ui.state(error.message,'error');
      });
    }
  });
}
