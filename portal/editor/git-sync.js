import {patchView} from './code.js';
import {importBundle} from './git-bundle.js';

const portableLimit=128*1048576;
const revision=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const abbreviate=id=>id?id.slice(0,12):'—';
const target='本机独立裸仓库';
const actionLabels={
  init:['创建独立裸仓库','创建仓库','创建完成，尚未推送任何提交。'],
  fetch:['获取提交','获取','已更新本机跟踪记录。分支和工程文件未变更。'],
  push:['推送到独立裸仓库','推送','已推送当前分支的提交。'],
  pull:['从独立裸仓库拉取','拉取','已快进当前分支。请重新生成预览以查看新版本。'],
  branch:['保留为本机分支','创建分支','已保留获取的提交。确认合并前，当前分支和工程文件不变。']
};
const effects={
  init:'在工作台预设的本机位置创建空 Git 裸仓库。此步骤不会复制提交或改动工程。',
  fetch:'将目标分支的提交取回本机并更新跟踪记录，不切换分支或写入工程文件。',
  push:'将当前分支和它的已提交历史写入目标仓库。不会包含未提交的修改，也不会强制覆盖另一条提交历史。',
  pull:'将当前分支快进到已获取的提交并更新工程文件。拉取前会保留当前工程检查点。',
  branch:'从已获取的提交创建单独的本机分支。不会切换分支或自动合并，完成后可到分支菜单手动合并。'
};

function localState(state){
  // A status response is also the exact snapshot used for confirmation.
  // Never infer a remote address from a label, project setting or text field.
  if(state?.external!==false || !revision(state.head)||!state.branch||
    (state.remoteHead!==null&&!revision(state.remoteHead)) ||
    (state.trackingHead!==null&&!revision(state.trackingHead))||
    !/^[0-9a-f]{64}$/.test(state.sourceHash)){
    throw Error('未取得可复核的本机仓库状态，已暂停同步。');
  }
  return state;
}
function snapshot({branch,head,remoteHead,trackingHead,sourceHash}){
  return {branch,head,remoteHead,trackingHead,sourceHash};
}
function explain(state){
  if(state.reason)return state.reason;
  if(!state.initialized)return '此工程还没有独立裸仓库。创建后可按分支推送和获取提交。';
  if(state.merging)return '正在合并分支，请先解决冲突、提交或中止合并。';
  if(state.needsFetch)return '独立仓库的分支有更新。请先获取，查看差异后再决定是否拉取。';
  if(state.diverged)return '两边的提交已分叉，无法直接推送或拉取。可把已获取的版本保留为本机分支，再手动合并。';
  if(!state.remoteHead)return '独立仓库还没有这个分支。首次推送会创建同名分支。';
  if(state.head===state.remoteHead)return '当前分支与独立仓库的提交一致。';
  if(state.behind>0)return '已获取较新的提交。拉取只允许快进。';
  if(state.ahead>0)return '当前分支有尚未推送的提交。';
  return '可刷新查看此分支的同步状态。';
}

async function downloadBundle(ui){
  const response=await fetch(ui.url('git/bundle'),{mode:'same-origin',redirect:'error',cache:'no-store',signal:ui.signal});
  if(!response.ok){
    const body=await response.json().catch(()=>null);
    throw Error(body?.error||'创建 Git 备份失败，请稍后重试。');
  }
  const limit=Number(response.headers.get('content-length'));
  if(limit>portableLimit){
    await response.body?.cancel();
    throw Error('Git 备份超过本机导出上限 128 MiB。');
  }
  const file=await response.blob();
  const prefix=await file.slice(0,30).text();
  if(!/^# v[23] git bundle\r?\n/.test(prefix)||file.size>portableLimit||limit&&file.size!==limit){
    throw Error('返回的 Git 备份格式或大小不正确，未开始下载。');
  }
  const filename=response.headers.get('content-disposition')?.match(/playcraft-[a-f0-9]{12}-[a-f0-9]{12}\.bundle/i)?.[0];
  ui.check();
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download=filename||'playcraft-backup.bundle';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  ui.toast('已将 Git 备份交给浏览器下载。');
  return true;
}
export async function exportBundle(ui){
  return ui.ask({
    title:'导出 Git 备份文件',confirm:'下载 .bundle',
    description:'文件包含本机所有已提交分支和历史，不包含未提交的修改、聊天记录或检查点。历史可能包含已删除的内容，请妥善保管备份。',
    details:'<p>文件最大 128 MiB。导出只在本机进行，不会向其他仓库推送。</p>',
    action:()=>downloadBundle(ui)
  });
}

async function review(ui,action,state){
  const {esc}=ui;
  const [title,verb]=actionLabels[action];
  const fields=[
    ['工程',ui.ctx.project.name],['目标仓库',target],['当前分支',state.branch],['本机提交',state.head],
    ['目标提交',state.remoteHead||'尚无此分支'],['已获取',state.trackingHead||'尚未获取']
  ];
  if(action==='branch')fields.push(['新建本机分支','incoming/'+abbreviate(state.trackingHead)]);
  return ui.ask({
    title,description:effects[action],confirm:'确认'+verb,cancel:'取消',
    details:'<dl class="ed-sync-review">'+fields.map(([key,value])=>'<dt>'+key+'</dt><dd>'+esc(value)+'</dd>').join('')+
      '</dl><p>只访问本机固定位置。分支、提交或工程内容若已变化，需重新核对后再执行。</p>'
  });
}
function reviewDiff(ui,state){
  const {button:b,esc}=ui;
  return ui.dialog({
    title:'对比已获取的版本',width:980,className:'ed-sync-diff',
    html:`<p>${esc(state.branch)}　当前提交 ${abbreviate(state.head)} → 已获取 ${abbreviate(state.trackingHead)}</p>
      <div class="ed-sync-patch">${ui.state('正在读取提交差异…','loading')}</div>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'}),
    mount(el){
      const host=el.querySelector('.ed-sync-patch');
      ui.get('git/bare/diff',{head:state.head,trackingHead:state.trackingHead}).then(result=>{
        if(!el.isConnected)return;
        if(result.head!==state.head||result.trackingHead!==state.trackingHead)throw Error('提交已变化，请关闭后刷新仓库状态。');
        if(!result.diff)host.innerHTML=ui.state(result.binary?'二进制文件没有可显示的文本差异。':'两个提交的文件内容相同。');
        else patchView(host,result.diff+(result.truncated?'\n… 仅显示部分差异':''));
      }).catch(error=>{if(el.isConnected)host.innerHTML=ui.state(error.message,'error');});
    }
  });
}

export function syncDialog(ui,refreshGit){
  const {button:b,esc,icon}=ui;
  return ui.dialog({
    title:'同步与备份',width:670,className:'ed-git-sync',
    html:`<p>版本面板顶部的拉取和推送用于项目内的本地备份。以下独立仓库仅在本机保存，不连接网络。</p>
      <section class="ed-sync-card">
        <div class="ed-sync-title">${icon('git-fork',16)}<strong>本机独立裸仓库</strong>${b('bare-refresh','刷新仓库状态','refresh-cw',{style:'ed-end'})}</div>
        <div class="ed-sync-status" aria-live="polite"></div>
        <div class="ed-sync-receipt" role="status" hidden></div>
      </section>
      <section class="ed-sync-card">
        <div class="ed-sync-title">${icon('archive',16)}<strong>可携带的 Git 备份</strong></div>
        <p>导出所有本机分支和提交历史，可带到另一台电脑恢复。未提交的改动需先提交，或另行下载工程源码 ZIP。</p>
        <div class="ed-actions">${b('bundle','导出 .bundle','download',{text:true,style:'ed-outline'})}
          ${b('bundle-import','导入 .bundle','archive-restore',{text:true,style:'ed-outline'})}</div>
      </section>`,
    footer:b('close','关闭','',{text:true,style:'ed-outline'}),
    mount(el,{setBusy,close,problem}){
      const q=s=>el.querySelector(s),box=q('.ed-sync-status'),receipt=q('.ed-sync-receipt');
      let state=null,working=false;
      const record=text=>{receipt.hidden=!text;receipt.textContent=text||'';};
      function busy(value){
        working=value;setBusy(value);
        q('.ed-body').inert=value;
      }
      function render(){
        const s=state;
        const metric=(name,value,empty)=>`<div><span>${name}</span><code title="${esc(value||empty)}">${value?abbreviate(value):empty}</code></div>`;
        const call=(name,label,glyph,enabled=true,primary=false)=>b('bare-'+name,label,glyph,{text:true,style:primary?'ed-primary':'ed-outline',disabled:!enabled});
        const prompt=explain(s);
        const incoming=s.mergeBranch?`<div class="ed-incoming"><span>本机分支　<code>${esc(s.mergeBranch)}</code></span>${call('branches','打开分支菜单','git-branch')}</div>`:'';
        const counts=!s.needsFetch&&Number.isInteger(s.ahead)&&Number.isInteger(s.behind)&&s.remoteHead?
          '领先 '+s.ahead+'　落后 '+s.behind:'';
        box.innerHTML=`<div class="ed-sync-head">
            <strong>${icon('git-branch',14)}${esc(s.branch)}</strong>
            <span>${counts}</span></div>
          <div class="ed-sync-metrics">${metric('当前提交',s.head,'—')}${metric('独立仓库',s.remoteHead,s.initialized?'尚无此分支':'尚未创建')}${metric('已获取',s.trackingHead,'尚未获取')}</div>
          <p>${esc(prompt)}</p>
          ${s.dirty&&!prompt.includes('提交或还原')?'<p class="ed-sync-warn">有未提交的修改，请先提交或还原，再推送或拉取。</p>':''}
          ${incoming}
          <div class="ed-actions">${s.initialized?
            call('fetch','获取','refresh-cw',s.canFetch,s.needsFetch)+
            call('pull','拉取','download',s.canPull,!!s.canPull)+
            call('push','推送','upload',s.canPush,!!s.canPush && !s.needsFetch)+
            (s.trackingHead&&s.trackingHead!==s.head?call('diff','查看差异','file-diff'):'')+
            (s.canBranch&&!s.mergeBranch?call('branch','保留为分支','git-branch-plus'):''):
            call('init','创建独立裸仓库','plus',!s.merging,true)}</div>`;
      }
      async function load(){
        if(working)return;
        busy(true);problem();record();state=null;
        box.innerHTML=ui.state('正在读取本机仓库状态…','loading');
        try{state=localState(await ui.get('git/bare'));render();}
        catch(error){
          if(el.isConnected)box.innerHTML=ui.state(error.message,'error','bare-refresh');
        }finally{if(el.isConnected)busy(false);}
      }
      async function sync(action){
        const current=state;
        if(!current||!Object.hasOwn(actionLabels,action))return;
        if(!await review(ui,action,current)||!el.isConnected)return;
        ui.check();busy(true);problem();record();
        box.innerHTML=ui.state('正在'+actionLabels[action][1]+'…','loading');
        try{
          const result=await ui.post('git/bare/'+action,snapshot(current));
          state=localState(result);
          render();
          record(actionLabels[action][2]);
          if(action==='pull')ui.notify('');
          if(action==='pull'||action==='branch')await refreshGit();
        }catch(error){
          // A failed compare-and-set cannot be retried with a stale snapshot.
          // Refresh first, then require explicit confirmation again.
          state=null;
          if(el.isConnected)box.innerHTML=ui.state(error.message+' 请刷新仓库状态并重新核对。','error','bare-refresh');
        }finally{if(el.isConnected)busy(false);}
      }
      el.addEventListener('click',event=>{
        const button=event.target.closest('button[data-ed]');
        if(!button||button.disabled||working)return;
        const op=button.dataset.ed;
        if(op==='bare-refresh')return ui.run(load);
        if(op==='bundle')return ui.run(()=>exportBundle(ui));
        if(op==='bundle-import')return ui.run(()=>importBundle(ui));
        if(!state)return;
        if(op==='bare-diff')return ui.run(()=>reviewDiff(ui,state));
        if(op==='bare-branches')return close('branches');
        if(op.startsWith('bare-'))ui.run(()=>sync(op.slice(5)));
      });
      load();
    }
  });
}
