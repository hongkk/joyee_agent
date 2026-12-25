import {dirname,nameOf} from './rules.js';
import {copyText} from './ui.js';
import {diffSurface,patchView} from './code.js';
import {checkpoints,changesCount} from './history.js';
import {mergeDialog} from './merge.js';
import {historyGraph} from './graph.js';
import {syncDialog,exportBundle} from './git-sync.js';
import {importBundle} from './git-bundle.js';
import {logRow,versionInfo,openConversation,rollbackDialog} from './git-version.js';

const saved=new Map();
const kind={M:'已修改',A:'新增',D:'已删除','?':'未跟踪',U:'冲突',R:'已重命名',T:'类型更改'};
const letter=status=>status==='?'?'U':status==='U'?'!':status;
const changed=['merge','merge-abort','switch','restore','rollback','discard','resolve','pull'];
const groups={staged:'暂存的更改',changes:'更改',conflicts:'合并更改'};
function countPatch(text){
  let added=0,removed=0;
  for(const line of text.split('\n')){
    if(line.startsWith('+')&&!line.startsWith('+++ '))added++;
    else if(line.startsWith('-')&&!line.startsWith('--- '))removed++;
  }
  return changesCount(added,removed);
}

export function mountGit(ui) {
  const {root,ctx,button:b,icon,esc}=ui;
  const key=ui.id;
  const detail=ctx.detail||{};
  const s={message:'',split:true,log:false,chosen:null,...saved.get(key)};
  if(detail.commit||detail.log)s.log=true;
  if(detail.path)s.chosen={path:detail.path,group:detail.staged?'staged':'changes'};
  let data,active,diffPane,commits=[],commit=null,logOffset=null,statusToken=0,diffToken=0,logToken=0,lookupToken=0;
  let source=ctx.project.sourceHash,timer,processing=false,busyRead=false,refreshNext=false;
  root.innerHTML='<div class="ed-git"></div>';
  const frame=root.firstElementChild, q=selector=>frame.querySelector(selector);
  const btn=key=>q('[data-ed="'+key+'"]');
  const get=(op,params)=>ui.get('git/'+op,params);
  // The source hash can arrive before a long build finishes and before the
  // automatic Git transaction publishes its commit. Watch both independently.
  const revision=()=>ctx.agent?.sessions?.map(session=>{
    const t=session.turns.at(-1);
    return t?.undoGit?.id||t?.git?.id;
  }).filter(Boolean).sort().join('/');
  let lastRevision=revision();
  const isDirty=()=>data?.staged.length||data?.changes.length||data?.conflicts.length||data?.merging;
  const allChanges=()=>['staged','conflicts','changes'].flatMap(group=>(data?.[group]||[]).map(item=>({...item,group})));
  const changeFor=()=>allChanges().find(item=>item.path===s.chosen?.path&&item.group===s.chosen.group)||allChanges()[0];
  const message=()=>s.message.trim()||(data?.merging?'提交合并':'');
  const canCommit=()=>data?.initialized&&!!message()&&!data.conflicts.length&&!!isDirty()&&!processing&&!busyRead;
  function clearDiff(){diffToken++;diffPane?.destroy();diffPane=null;}
  function setBusy(value) {
    processing=value;
    frame.setAttribute('aria-busy',String(value));
    frame.classList.toggle('ed-wait',value);
    frame.inert=value;
    if(btn('commit'))btn('commit').disabled=!canCommit();
  }
  function activate(change){
    lookupToken++;
    active=change;
    s.chosen=change?{path:change.path,group:change.group}:null;
    commit=null;
    paintLog();
    updateActive();
    showDiff();
  }
  function updateActive(){
    for(const row of frame.querySelectorAll('.ed-git-row')){
      const item=row.querySelector('[data-path]');
      const current=!commit&&active?.path===item?.dataset.path&&active.group===row.dataset.group;
      row.classList.toggle('ed-active',current);
      if(current)item.setAttribute('aria-current','true');else item.removeAttribute('aria-current');
    }
    for(const el of frame.querySelectorAll('[data-ed="show-commit"]')){
      const selected=el.dataset.path===commit?.id;
      el.classList.toggle('ed-active',selected);
      if(selected)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current');
    }
    frame.classList.toggle('ed-detail',!!(active||commit));
  }
  function header() {
    const initialized=data?.initialized;
    return `<div class="ed-git-head">
      ${initialized?b('branches','切换分支','git-branch',{size:14,text:data.branch,title:'当前分支 '+data.branch,style:'ed-branch'}):
        '<span class="ed-branch">'+icon('git-branch',14)+' 本地版本库</span>'}
      ${initialized?'<button type="button" data-ed="sync" aria-label="同步与备份" class="ed-ahead" title="同步与备份 · 领先本地备份 '+data.ahead+' 个提交，落后 '+data.behind+' 个提交">↑'+data.ahead+' ↓'+data.behind+'</button>':''}
      <span class="ed-grow"></span>
      ${b('checkpoints','检查点','history')}
      ${b('refresh','刷新','refresh-cw')}
      ${b('pull','拉取','download',{text:true,style:'ed-outline',disabled:!initialized||!data.backup||!!isDirty(),title:!data?.backup?'当前分支还没有本地备份':isDirty()?'请先提交或还原当前变更':'从本地备份拉取'})}
      ${b('push','推送','upload',{text:true,style:'ed-outline',disabled:!initialized||data.merging,title:'推送到本地备份'})}
    </div>`;
  }
  function groupHTML(group){
    const items=data[group];
    if(!items.length)return '';
    const staged=group==='staged', conflict=group==='conflicts';
    return `<section class="ed-group" aria-label="${groups[group]}"><div class="ed-group-head">
      <strong>${groups[group]}</strong>
      ${staged?b('unstage-all','取消暂存所有更改','minus'):conflict?'':b('discard-all','放弃所有更改','undo-2')+b('stage-all','暂存所有更改','plus')}
      <span>${items.length}</span></div>
      <ul aria-label="${groups[group]}">${items.map(({path,status})=>{
        const p=esc(path), cls=status==='?'?'new':status;
        return `<li class="ed-git-row" data-group="${group}">
          <button type="button" class="ed-select" data-ed="select" data-path="${p}" title="${p}" aria-label="${p}">
            <span class="${status==='D'?'ed-deleted':''}">${esc(nameOf(path))}</span><small>${esc(dirname(path))}</small>
          </button>
          <span class="ed-git-actions">
            ${staged?b('unstage','取消暂存 '+path,'minus',{path}):conflict?b('resolved','将 '+path+' 标记为已解决','plus',{path}):
            b('discard','放弃 '+path+' 的更改','undo-2',{path})+b('stage','暂存 '+path,'plus',{path})}
          </span>
          <span class="ed-letter ed-${cls}" title="${kind[status]||'变更'}">${esc(letter(status))}</span>
        </li>`;
      }).join('')}</ul></section>`;
  }
  function render(){
    const previous=q('.ed-commit textarea');
    const cursor=previous&&previous===document.activeElement?[previous.selectionStart,previous.selectionEnd]:null;
    const scroll=q('.ed-group-area')?.scrollTop||0;
    clearDiff();
    frame.innerHTML=header();
    if(!data?.initialized){
      frame.insertAdjacentHTML('beforeend',data?.available?
        `<div class="ed-hint">${icon('git-branch',32)}<strong>初始化本地版本库</strong>
        <p>将当前工程保存为初始提交。版本记录独立保存在本机。</p>
        <div class="ed-actions">${b('init','初始化版本库','plus',{text:true,style:'ed-primary'})}
          ${b('bundle-import','导入 .bundle','archive-restore',{text:true,style:'ed-outline'})}</div></div>`:
        ui.state(data?.error||'本机 Git 不可用','error','refresh'));
      return;
    }
    active=changeFor();
    const commitLabel=data.merging?'提交合并':data.staged.length?'提交暂存的更改':'提交全部更改';
    const pending=data.conflicts.length;
    frame.insertAdjacentHTML('beforeend',`${data.merging?'<div class="ed-merge-banner">'+icon('git-merge',16)
      +'<span>'+(pending?'正在合并分支，还有 '+pending+' 个文件存在冲突。逐个解决并标记为已解决后提交，即可完成合并。':'冲突已全部解决，提交即可完成合并。')+'</span>'
      +b('abort','中止合并','',{text:true,style:'ed-outline'})+'</div>':''}
      <div class="ed-git-main">
        <aside class="ed-git-side">
          <div class="ed-commit">
            <textarea class="ed-input" aria-label="提交说明" maxlength="1024" rows="2" placeholder="${data.merging?'提交合并':'提交说明（⌘/Ctrl+Enter 提交）'}"></textarea>
            ${b('commit',commitLabel,'',{text:true,style:'ed-primary',disabled:!canCommit()})}
          </div>
          <div class="ed-group-area">${groupHTML('conflicts')+groupHTML('staged')+groupHTML('changes')||
            '<p>没有未提交的更改</p>'+b('open-history','查看版本历史','history',{text:true,style:'ed-history-entry'})}</div>
          <div class="ed-log">${b('log','最近提交',s.log?'chevron-down':'chevron-right',{text:true,size:14})}
            <div class="ed-log-list" ${s.log?'':'hidden'}></div></div>
        </aside>
        <div class="ed-diff"></div>
      </div>`);
    const input=q('.ed-commit textarea');
    input.value=s.message;
    if(cursor){input.focus({preventScroll:true});input.setSelectionRange(...cursor);}
    q('.ed-group-area').scrollTop=scroll;
    input.oninput=()=>{s.message=input.value;btn('commit').disabled=!canCommit();};
    input.onkeydown=e=>{
      if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.isComposing){
        e.preventDefault();ui.run(submitCommit);
      }
    };
    btn('log').setAttribute('aria-expanded',String(!!s.log));
    if (s.log)ui.run(()=>loadLog());
    updateActive();showDiff();
  }
  function paintLog(){
    const host=q('.ed-log-list');
    if(!host||!s.log||!commits.length)return;
    // A conversation link may point to another branch or a much older page.
    const pinned=commit&&!commits.some(c=>c.id===commit.id);
    const html=b('graph','Git 历史图','git-graph',{text:true})+
      (pinned?'<div class="ed-pinned">已定位的提交</div>'+logRow(ui,commit,data.head)+'<div class="ed-pinned">当前分支</div>':'')+
      commits.map(c=>logRow(ui,c,data.head)).join('')+
      (logOffset?b('log-more','加载更多','chevron-down',{text:true}):'');
    if(host._html===html)return;
    host.innerHTML=host._html=html;
    updateActive();
  }
  function selectCommit(item){
    lookupToken++;
    commit=item;
    paintLog();updateActive();showDiff();
    frame.classList.add('ed-show-diff');
    q('.ed-log-row.ed-active')?.scrollIntoView({block:'nearest'});
  }
  async function openCommit(id){
    if(!data?.initialized)return;
    const token=++lookupToken;
    const result=await get('log',{commit:id});
    if(token!==lookupToken)return;
    const item=result.commits.find(c=>c.id===id);
    if(!item)throw Error('未找到对应的历史提交。');
    selectCommit(item);
  }
  async function loadLog(offset=0) {
    const token=++logToken,host=q('.ed-log-list');
    if(!host)return;
    if(!offset){host._html=null;commits=[];host.innerHTML=ui.state('正在读取…','loading');}
    try{
      const result=await get('log',{limit:50,offset});
      if(!host.isConnected||token!==logToken)return;
      commits=offset?commits.concat(result.commits):result.commits;
      logOffset=result.nextOffset;
      if(commit){
        // The same object can lose its HEAD decoration when another client
        // commits. Keep the selected diff and update only its metadata.
        const current=commits.find(c=>c.id===commit.id);
        if(current){commit=current;refreshVersion();}
      }
      paintLog();
      if(commit&&!offset)q('.ed-log-row.ed-active')?.scrollIntoView({block:'nearest'});
    }catch(e){if(host.isConnected&&token===logToken)host.innerHTML=ui.state(e.message,'error','log-retry');}
  }
  function showDiff() {
    clearDiff();
    const token=diffToken,host=q('.ed-diff');
    if(!host)return;
    if(commit){ui.run(()=>showCommit(host,commit,token));return;}
    if(!active){
      host.innerHTML=`<div class="ed-state">${icon('git-branch',24)}<span>当前版本 · ${esc(data.head.slice(0,8))}</span>
        <span>从最近提交查看对应对话、构建或恢复历史版本。</span>
        ${b('open-head','查看当前提交','git-commit-horizontal',{text:true,style:'ed-outline'})}</div>`;
      return;
    }
    const {path,staged,status}=active;
    const conflict=status==='U';
    const splitTitle=staged?'HEAD ↔ 暂存区':'暂存区 ↔ 工作区';
    host.innerHTML=`<div class="ed-diff-head">${b('back','返回变更列表','arrow-left',{style:'ed-back'})}
      <div class="ed-diff-path">${esc(path)} <span>${conflict?'合并更改':splitTitle}</span></div><span class="ed-count"></span>
      ${status==='D'?'':b('open','打开文件','file-code',{path})}
      ${conflict?'':'<div class="ed-modes" role="group" aria-label="差异显示方式">'+b('split','左右对比','columns-2',{pressed:s.split})
      +b('unified','统一视图','list',{pressed:!s.split})+'</div>'}</div>
      <div class="ed-diff-content">${ui.state('正在读取…','loading')}</div>`;
    const view=q('.ed-diff-content');
    ui.run(async()=>{
      try{
        if(conflict){
          view.innerHTML=`<div class="ed-hint">${icon('git-merge',26)}<strong>文件存在合并冲突</strong>
            <p>检查两个版本，选择要保留的更改。</p>
            <div class="ed-actions ed-center">${b('resolve','解决冲突','git-merge',{path,text:true,style:'ed-primary'})}
              ${b('ours','采用当前','',{path,text:true,style:'ed-outline'})}${b('theirs','采用传入','',{path,text:true,style:'ed-outline'})}</div></div>`;
          return;
        }
        const delta=await get('diff',{path,staged:staged?'1':'0',contents:1});
        if(token!==diffToken)return;
        q('.ed-count').innerHTML=countPatch(delta.diff);
        if(delta.binary){
          view.innerHTML=ui.state('二进制文件，无法显示文本对比。');return;
        }
        const [left,right]=delta.original&&delta.modified?[delta.original,delta.modified]:await Promise.all([
          get('file',{path,ref:staged?'head':'index'}),
          status==='D'?{content:''}:staged?get('file',{path,ref:'index'}):ui.get('file',{path})
        ]);
        if(token!==diffToken)return;
        if(left.binary||right.binary){view.innerHTML=ui.state('二进制文件，无法显示文本对比。');return;}
        if(left.tooLarge||right.tooLarge){
          patchView(view,delta.diff+(delta.truncated?'\n… 仅显示部分差异':''));return;
        }
        diffPane=diffSurface(view,{path,original:left.content??'',modified:right.content??'',split:s.split,diff:delta.diff});
      }catch(e){if(token===diffToken)view.innerHTML=ui.state(e.message,'error','diff-retry');}
    });
  }
  function refreshVersion(){
    const panel=q('.ed-version');
    if(!panel||!commit||!data?.initialized)return;
    const receipt=s.receipt?.git?.id===commit.id&&commit.id===data.head?s.receipt:null;
    const html=versionInfo(ui,commit,data,receipt);
    if(panel._html===html)return;
    const open=panel.querySelector('details')?.open,scroll=panel.querySelector('.ed-version-body')?.scrollTop||0;
    panel.innerHTML=panel._html=html;
    if(open&&panel.querySelector('details'))panel.querySelector('details').open=true;
    panel.querySelector('.ed-version-body').scrollTop=scroll;
  }
  async function showCommit(host,item,token) {
    if(token!==diffToken||!item)return;
    host.innerHTML=`<div class="ed-version" data-commit="${esc(item.id)}"></div>
      <div class="ed-diff-content">${ui.state('正在读取…','loading')}</div>`;
    refreshVersion();
    const view=q('.ed-diff-content');
    try {
      const info=await get('diff',{commit:item.id});
      if(token===diffToken)patchView(view,(info.diff||'没有文件变更')+(info.truncated?'\n… 仅显示部分差异':''));
    }catch(e){if(token===diffToken)view.innerHTML=ui.state(e.message,'error','diff-retry');}
  }

  async function refresh() {
    if(processing || busyRead){refreshNext=true;return;}
    busyRead=true;
    const token=++statusToken;
    if(!data)frame.innerHTML=ui.state('正在读取…','loading');
    if(btn('commit'))btn('commit').disabled=true;
    try{
      const status=await get('status');
      if(token!==statusToken)return;
      data=status;
      busyRead=false;
      render();
    }catch(e){if(token===statusToken&&ui.active()){
      clearDiff();data=null;
      frame.innerHTML=header()+ui.state(e.message,'error','refresh');
    }}finally{busyRead=false;if(refreshNext)queueRefresh();}
  }
  function queueRefresh(){
    clearTimeout(timer);refreshNext=false;
    timer=setTimeout(()=>ui.run(refresh),180);
  }
  async function mutate(operation,body={},success='') {
    if(processing)return;
    statusToken++;lookupToken++;busyRead=false;setBusy(true);
    try{
      const result=await ui.post('git/'+operation,body);
      data=result;
      if(operation==='rollback'){
        const {git,job,reused,warning}=result;
        s.log=true;
        s.receipt={git,job,reused,warning};
      }
      if(operation==='commit')s.message='';
      if(changed.includes(operation))ui.notify(body.paths?.[0]||body.path||'');
      commit=null;
      if(body.paths?.length===1&&['stage','unstage'].includes(operation))s.chosen={path:body.paths[0],group:operation==='stage'?'staged':'changes'};
      setBusy(false);render();
      if(success)ui.toast(success);
      return result;
    }catch(e){
      if(ui.active()){setBusy(false);queueRefresh();}
      throw e;
    }finally{if(refreshNext)queueRefresh();}
  }
  async function rollback(request){
    const result=await mutate('rollback',request);
    if(!result)return;
    // The source transaction has completed. Failure to read a follow-up log
    // must never present the confirmation dialog as safe to submit again.
    ui.toast(result.warning||result.git.message,result.warning?'info':'success');
    ui.run(()=>openCommit(result.head));
  }
  function submitCommit(){
    if(canCommit())return mutate('commit',{message:message(),stagedOnly:!!data.staged.length},'已提交到本地版本库。');
  }
  async function discard(paths){
    const items=paths.slice(0,20).map(esc).join('\n')+(paths.length>20?'\n另有 '+(paths.length-20)+' 个':'');
    const ok=await ui.ask({title:'放弃 '+paths.length+' 个文件的更改？',
      description:'项目的修改会恢复成暂存区里的内容，未跟踪的文件会被删除，已暂存的内容保留。操作前会自动创建检查点。',
      details:'<pre class="ed-summary">'+items+'</pre>',confirm:'放弃更改',danger:true});
    if(ok)await mutate('discard',{paths},'已放弃更改，可从检查点恢复。');
  }
  function branches(anchor) {
    const choices=data.branches.filter(name=>name!==data.branch);
    const disabled=!!isDirty();
    const sections=[
      ['create','新建分支','git-branch-plus',{disabled:data.merging}],
      ['sync','同步与备份','git-fork'],['bundle','导出 .bundle','archive'],
      ['bundle-import','导入 .bundle','archive-restore'],
      ...(choices.length?[null,disabled?'请先提交或还原当前变更':'切换分支',
        ...choices.map((name,i)=>['switch-'+i,name,'git-branch',{disabled}]),
        null,'合并到 '+data.branch,...choices.map((name,i)=>['merge-'+i,'合并 '+name,'git-merge',{disabled}])]:[])
    ];
    ui.popup(anchor,sections,async key=>{
      if(key==='sync')return act('sync');
      if(key==='bundle')return exportBundle(ui);
      if(key==='bundle-import')return importBundle(ui);
      if(key==='create'){
        await ui.ask({title:'新建分支',label:'分支名称',description:'从 '+data.branch+' 创建并切换到新分支。',limit:128,confirm:'创建并切换',
          action:name=>mutate('branch',{name},'已切换到 '+name)});
        return;
      }
      const [op,index]=key.split('-'),name=choices[index];
      if(op==='merge'&&!await ui.ask({title:'合并分支',description:'将 '+name+' 合并到 '+data.branch+'。如果发生冲突，可在此页面解决或中止。',confirm:'合并'}))return;
      const result=await mutate(op,{name});
      if(result)ui.toast(op==='switch'?'已切换到 '+name:result.conflicts.length?'合并存在冲突，请处理后提交。':'合并完成。',result.conflicts.length?'info':'success');
    });
  }
  async function resolve(path) {
    const ref=name=>get('file',{path,ref:name});
    const [base,theirs,ours,work]=await Promise.all([ref('base'),ref('theirs'),ref('ours'),ui.get('file',{path}).catch(()=>null)]);
    if(theirs.missing||ours.missing)throw Error('一方删除了文件。请选择「采用当前」或「采用传入」。');
    if([base,theirs,ours,work].some(item=>!item||item.binary||item.tooLarge))throw Error('此文件无法按行合并。请选择「采用当前」或「采用传入」。');
    await mergeDialog(ui,{path,base:base.content||'',theirs:theirs.content,ours:ours.content,git:true,
      save:async content=>{
        await ui.post('write',{path,content,etag:work.etag});
        ui.notify(path);
        await mutate('stage',{paths:[path]},'冲突已解决，修改已暂存。');
      }});
  }
  async function act(action,el,path){
    const pending=data?.changes.map(c=>c.path);
    switch(action){
      case 'sync':{
        const next=await syncDialog(ui,refresh);
        if(next==='branches'&&ui.active()&&btn('branches'))branches(btn('branches'));
        return;
      }
      case 'refresh':return refresh();
      case 'init':return mutate('init',{},'已创建本地版本库。');
      case 'bundle-import':return importBundle(ui);
      case 'branches':return branches(el);
      case 'checkpoints':{
        const result=await checkpoints(ui,{});
        if(result)await refresh();
        return;
      }
      case 'select':{
        const item=allChanges().find(c=>c.path===path&&c.group===el.closest('[data-group]').dataset.group);
        if(item){activate(item);frame.classList.add('ed-show-diff');}
        return;
      }
      case 'back':frame.classList.remove('ed-show-diff');activate(changeFor());return;
      case 'open':return ctx.open('files',{path});
      case 'diff-retry':return showDiff();
      case 'split':case 'unified':
        s.split=action==='split';
        btn('split').setAttribute('aria-pressed',String(s.split));btn('unified').setAttribute('aria-pressed',String(!s.split));
        diffPane?.setSplit(s.split);return;
      case 'stage':case 'unstage':return mutate(action,{paths:[path]});
      case 'stage-all':return mutate('stage',{paths:pending});
      case 'unstage-all':return mutate('unstage',{paths:data.staged.map(c=>c.path)});
      case 'discard':case 'discard-all':return discard(path?[path]:pending);
      case 'commit':return submitCommit();
      case 'log':
        s.log=!s.log;el.setAttribute('aria-expanded',String(s.log));
        el.innerHTML=icon(s.log?'chevron-down':'chevron-right',14)+'<span>最近提交</span>';
        q('.ed-log-list').hidden=!s.log;
        if(s.log)return loadLog();
        return;
      case 'log-more':return loadLog(logOffset);
      case 'log-retry':return loadLog();
      case 'open-head':case 'open-history':
        if(!s.log)btn('log').click();
        return openCommit(data.head);
      case 'graph':{
        const selected=await historyGraph(ui,data.branches,data.branch);
        if(selected)selectCommit(selected);
        return;
      }
      case 'show-commit':{
        const selected=commits.find(c=>c.id===path);
        return selected?selectCommit(selected):openCommit(path);
      }
      case 'view-target':return openCommit(path);
      case 'view-turn':return openConversation(ui,commit);
      case 'view-build':return ctx.open('history',{jobId:path});
      case 'view-preview':return ctx.open('preview',{jobId:path,pinned:true});
      case 'copy-id':return copyText(commit.id,ui);
      case 'rollback':return rollbackDialog(ui,commit,data,rollback);
      case 'restore':{
        const request={commit:commit.id,expectedHead:data.head,expectedBranch:data.branch};
        return ui.ask({title:'仅还原工程文件？',
          description:'将 '+request.commit.slice(0,8)+' 写入「'+request.expectedBranch+'」工作区，保留为未暂存的更改。还原前会创建检查点，完成后需自行提交并生成预览。',
          confirm:'确认还原',danger:true,action:()=>mutate('restore',request,'已写入工作区，请核对变更。')});
      }
      case 'push':
        if(await ui.ask({title:'推送',description:'将分支 '+data.branch+' 推送到本机的 Git 备份引用。此操作仅在本机执行。',confirm:'确认执行'})){
          return mutate('push',{},'本地备份已更新。');
        }
        return;
      case 'pull':return mutate('pull',{},data.behind?'已从本地备份拉取。':'当前分支已是最新版本。');
      case 'abort':
        if(await ui.ask({title:'中止合并？',description:'项目会回到合并之前的状态。合并过程中的改动会先保存到检查点。',confirm:'中止合并',danger:true}))return mutate('merge-abort');
        return;
      case 'resolve':return resolve(path);
      case 'theirs':case 'ours':
        if(await ui.ask({title:action==='ours'?'采用当前':'采用传入',description:'将 '+path+' 整个文件替换为所选版本并标记为已解决。如果该版本已删除文件，则同步删除。',confirm:'确认执行'})){
          return mutate('resolve',{path,side:action},'已标记为已解决。');
        }
        return;
      case 'resolved':{
        const info=await ui.get('file',{path}).catch(()=>null);
        if(info?.content&&/^<<<<<<< |^=======$|^>>>>>>> /m.test(info.content))throw Error('文件仍包含冲突标记，请先解决冲突。');
        if(await ui.ask({title:'标记为已解决',description:'确认已处理 '+path+' 的冲突？将采用当前工作区版本。',confirm:'标记为已解决'}))return mutate('stage',{paths:[path]});
        return;
      }
    }
  }
  ui.on(frame,'click',e=>{
    const el=e.target.closest('button[data-ed]');
    if(!el||el.disabled||processing)return;
    ui.run(()=>act(el.dataset.ed,el,el.dataset.path));
  });
  const off=ctx.on('fileChanged',ev=>{if(ev?.origin!==root&&(!ev?.projectId||ev.projectId===key))queueRefresh();});
  const stateOff=ctx.on('state',()=>{
    if(source!==ctx.project?.sourceHash){source=ctx.project?.sourceHash;queueRefresh();}
    if(data?.initialized){paintLog();refreshVersion();}
  });
  const agentOff=ctx.on('agent',()=>{
    const current=revision();
    if(current!==lastRevision){lastRevision=current;queueRefresh();}
    refreshVersion();
  });
  ui.run(async()=>{
    await refresh();
    if(detail.commit)await openCommit(detail.commit);
    if(detail.checkpoint||detail.checkpoints){
      const restored=await checkpoints(ui,{id:detail.checkpoint,path:detail.path});
      if(restored)await refresh();
    }
  });
  return {
    update(event){if(event?.checkpoint)ui.run(()=>checkpoints(ui,{id:event.checkpoint,path:event.path}));},
    destroy(){clearTimeout(timer);clearDiff();statusToken++;logToken++;lookupToken++;off?.();stateOff?.();agentOff?.();saved.set(key,s);}
  };
}
