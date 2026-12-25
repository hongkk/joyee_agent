import { types,icons,kind,size,dirname,nameOf,parents,rowsFor,MAX_SELECTION } from './rules.js';

export function fileTree(ui,host,s,actions) {
  const {icon,button:b,esc}=ui;
  const options=values=>Object.entries(values).map(([k,v])=>`<option value="${k}">${v}</option>`).join('');
  host.innerHTML=`<div class="ed-tree-buttons" data-file-toolbar="actions">
      ${b('download-all','下载当前目录','download')}
      ${b('add-context','添加文件到聊天','message-square-plus')}
      ${b('import','导入','upload')}
      ${b('tasks','AIGC 任务','list-todo')}
      ${b('refresh','刷新文件列表','refresh-cw')}
      ${b('hide-tree','收起文件列表','panel-left-close')}
    </div>
    <div class="ed-search">${icon('search',15)}<input type="search" aria-label="搜索文件…" placeholder="搜索文件…" autocomplete="off">
      ${b('clear','清除搜索','x',{size:14})}${b('full-text','搜索文件内容','text-search')}
      ${b('case','区分大小写','case-sensitive')}</div>
    <div class="ed-filters">
      <select class="ed-input" aria-label="素材类型">${options(types)}</select>
      <select class="ed-input" aria-label="排序方式">${options({name:'名称',size:'大小',mtime:'修改时间'})}</select>
      ${b('direction','升序','arrow-up-narrow-wide')}
    </div>
    <div class="ed-view-tools" data-file-toolbar="views">
      ${b('tree','目录视图','list-tree')}${b('grid','缩略图视图','layout-grid')}
      ${b('multi','多选','square-check-big')}${b('history','处理历史','history')}
      ${b('mkdir','新建文件夹','folder-plus')}${b('more','更多操作','ellipsis',{style:'ed-end'})}
    </div>
    <div class="ed-batch" hidden></div>
    <div class="ed-root-label" role="status"></div>
    <div class="ed-tree-scroll">
      <ul aria-label="资产"></ul><div class="ed-list-state"></div>
    </div>`;
  const select=selector=>host.querySelector(selector);
  const button=key=>select('[data-ed="'+key+'"]');
  const search=select('input'),[filter,sort]=host.querySelectorAll('select');
  const list=select('ul'), batch=select('.ed-batch'),label=select('.ed-root-label');
  const message=select('.ed-list-state'),scroll=select('.ed-tree-scroll');
  let rows=[],flat=false,version=0,timeout;
  const rowAt=path=>[...list.querySelectorAll('[data-file-row]')].find(item=>item.dataset.fileRow===path);
  const selectedParent=()=>{
    const current=s.files.find(item=>item.path===s.active);
    return current?.type==='directory'?current.path:dirname(s.active||'');
  };
  function center(path,focus=false) {
    const el=rowAt(path);
    if(!el)return;
    if(focus)el.focus({preventScroll:true});
    el.scrollIntoView({block:'nearest'});
  }
  function setToggles() {
    const opts={tree:!s.grid,grid:s.grid,multi:s.multi,'full-text':s.full,case:s.sensitive};
    for (const [key,enabled] of Object.entries(opts))button(key).setAttribute('aria-pressed',String(!!enabled));
    const placeholder=s.full?'搜索文件内容…':'搜索文件…';
    search.placeholder=placeholder;search.setAttribute('aria-label',placeholder);
    search.value=s.query;
    button('case').hidden=!s.full;
    button('clear').hidden=!s.query;
    button('add-context').disabled=!s.path || !!s.draft || s.loading;
    button('refresh').disabled=s.loading;
    button('import').disabled=s.loading;
    button('mkdir').disabled=s.loading;
    filter.value=s.filter;sort.value=s.sort;
    const dir=button('direction');
    dir.title=s.descending?'降序':'升序';
    dir.setAttribute('aria-label',dir.title);
    dir.innerHTML=icon(s.descending?'arrow-down-wide-narrow':'arrow-up-narrow-wide',16);
  }
  function syncBatch() {
    batch.hidden=!s.multi;
    if(!s.multi)return;
    const count=s.selection.size;
    batch.innerHTML=`<span role="status">已选 ${count} / ${MAX_SELECTION} 项</span>
      ${b('select-all','选择前 24 项','',{text:true})}${b('select-none','清空','',{text:true,disabled:!count})}
      ${b('batch','批量处理','sliders-horizontal',{text:true,style:'ed-outline',disabled:!count})}
      ${b('agent-task','Agent 素材任务','sparkles',{text:true,style:'ed-outline',disabled:!count})}`;
    for(const input of list.querySelectorAll('input[type=checkbox]')){
      input.checked=s.selection.has(input.value);
      input.disabled=!input.checked&&count>=MAX_SELECTION;
    }
  }
  function rowHTML(file,index) {
    const {path,depth=0}=file, p=esc(path),name=esc(nameOf(path)),parent=esc(dirname(path)||'根目录');
    const dir=file.type==='directory', open=dir&&s.expanded.has(path);
    const type=kind(path),checked=s.selection.has(path);
    const check=s.multi&&!dir?`<input type="checkbox" aria-label="选择 ${p}" value="${p}" ${checked?'checked':''}>`:'';
    const extra=flat?'':`role="treeitem" aria-level="${depth+1}" aria-posinset="${file.position}" aria-setsize="${file.siblings}" ${dir?'aria-expanded="'+open+'"':''}`;
    const markup=s.grid&&!file.line?
      `<span class="ed-thumb ed-type-${type}">${dir?icon('folder',30):type==='image'?
        '<img alt="" loading="lazy" src="'+esc(ui.url('raw',{path,v:file.etag}))+'">':icon(icons[type],28)}</span>
        <span class="ed-row-name">${name}</span><small>${dir?'文件夹':size(file.size)}</small><small>${parent}</small>`:
      `${flat?'':'<span class="ed-arrow">'+(dir?icon(open?'chevron-down':'chevron-right',14):'')+'</span>'}
        ${icon(dir?(open?'folder-open':'folder'):'file',15)}
        <span class="ed-row-copy"><span class="ed-row-name">${name}${file.line?' · '+file.line:''}</span>
        ${flat||depth>3?'<small>'+parent+'</small>':''}${file.line?'<code>'+esc(file.text)+'</code>':''}</span>
        ${dir||file.line?'':'<small class="ed-size">'+size(file.size)+'</small>'}`;
    return `<li ${flat?'':'role="none"'}>${check}<button type="button" data-ed="row" data-index="${index}" data-file-row="${p}" draggable="true"
        data-depth="${depth}" style="--ed-indent:${10*Math.min(depth,3)}px" class="ed-row" aria-label="${p}" title="${p}"
        ${extra}>${markup}</button>
        <span class="ed-row-actions">${dir&&!s.grid?b('subdir','新增子目录: '+path,'folder-plus',{path,size:14})
        +b('rename','重命名目录: '+path,'pencil',{path,size:14})+b('delete','删除目录: '+path,'trash-2',{path,size:14,style:'ed-danger'}):
        b('file-menu','更多操作: '+path,'ellipsis',{path,size:15})}</span></li>`;
  }
  function highlight() {
    const buttons=[...list.querySelectorAll('[data-file-row]')];
    const visible=new Set(buttons.map(el=>el.dataset.fileRow));
    const active=[s.active,...parents(s.active||'').reverse()].find(path=>visible.has(path));
    const target=visible.has(s.focused)?s.focused:active||buttons[0]?.dataset.fileRow;
    buttons.forEach(el=>{
      const path=el.dataset.fileRow;
      el.tabIndex=flat || path===target ? 0:-1;
      el.classList.toggle('ed-active',path===active);
      if(!flat)el.setAttribute('aria-selected',String(path===active));
      if(path===s.path)el.setAttribute('aria-current','true');else el.removeAttribute('aria-current');
    });
    button('add-context').disabled=!s.path || !!s.draft || s.loading;
  }
  function render() {
    setToggles();
    const showMatches=s.full && s.query.trim();
    const data=rowsFor(s.files,{...s,grid:s.grid&&!showMatches});
    rows=data.rows;flat=data.flat;
    if(showMatches){
      const lookup=new Map(rows.map(item=>[item.path,item]));
      rows=s.matches.filter(m=>s.filter==='all'||kind(m.path)===s.filter).map(m=>({...lookup.get(m.path),...m,type:'file',depth:0}));
    }
    list.className=s.grid&&!showMatches?'ed-grid':'';
    list.setAttribute('role',flat?'list':'tree');
    list.setAttribute('aria-busy',String(s.loading||s.searching));
    label.textContent=showMatches?'找到 '+rows.length+' 处匹配'+(s.truncated?'，仅显示部分结果':''):
      flat?'找到 '+rows.length+' 个文件':'根目录';
    list.innerHTML=rows.map(rowHTML).join('');
    message.innerHTML=s.error?ui.state(s.error,'error','refresh'):s.searchError?ui.state(s.searchError,'error','search-again'):
      s.searching?ui.state('正在搜索…','loading'):showMatches&&s.nextCursor?b('search-more','加载更多匹配','chevron-down',{text:true}):
      rows.length?'':s.loading?ui.state('正在加载文件…','loading'):
      ui.state(flat?'暂无匹配结果':'此项目暂无文件');
    highlight();syncBatch();
  }
  async function queryContent(ticket,cursor){
    try{
      const result=await ui.get('search',{q:s.query.trim(),case:s.sensitive?1:0,...(cursor?{cursor}:{})});
      if(version!==ticket)return;
      s.matches=cursor?s.matches.concat(result.matches):result.matches;
      s.truncated=result.truncated;s.nextCursor=result.nextCursor;
    }catch(e){if(version===ticket)s.searchError=e.message;}
    finally{if(version===ticket&&ui.active()){s.searching=false;render();}}
  }
  function refreshSearch(delay=0){
    clearTimeout(timeout);
    version++;
    s.searchError='';s.matches=[];s.truncated=false;s.nextCursor=null;
    s.searching=!!(s.full&&s.query.trim());
    if(s.searching)timeout=setTimeout(queryContent,delay,version);
    render();
  }
  function reset() {
    Object.assign(s,{filter:'all',query:'',full:false,sort:'name',descending:false,grid:false,multi:false});
    s.selection.clear();
  }
  function reveal(path,focus=true){
    reset();
    s.active=path;s.focused=path;
    for (const p of parents(path)) s.expanded.add(p);
    refreshSearch();center(path,focus);
  }
  function toggle(path){
    if(flat){reveal(path,false);s.expanded.add(path);}
    else if(s.expanded.has(path))s.expanded.delete(path);else s.expanded.add(path);
    s.active=path;s.focused=path;
    render();center(path,true);
  }
  ui.on(search,'input',()=>{s.query=search.value;scroll.scrollTop=0;refreshSearch(220);});
  ui.on(search,'keydown',e=>{
    if(e.key==='Escape'&&s.query){e.preventDefault();e.stopPropagation();s.query='';refreshSearch();}
    if(e.key==='Enter'&&!e.isComposing && s.full){e.preventDefault();refreshSearch();}
  });
  ui.on(filter,'change',()=>{s.filter=filter.value;scroll.scrollTop=0;render();});
  ui.on(sort,'change',()=>{s.sort=sort.value;s.descending=s.sort!=='name';scroll.scrollTop=0;render();});
  ui.on(list,'change',e=>{
    if(e.target.type!=='checkbox')return;
    if(e.target.checked && s.selection.size<MAX_SELECTION)s.selection.add(e.target.value);
    else s.selection.delete(e.target.value);
    syncBatch();
  });
  ui.on(list,'focusin',e=>{if(e.target.dataset.fileRow)s.focused=e.target.dataset.fileRow;});
  ui.on(list,'keydown',e=>{
    const index=Number(e.target.dataset.index), file=rows[index];
    if(!file)return;
    const {path}=file,open=s.expanded.has(path);
    if(!flat&&e.key==='ArrowRight'&&file.type==='directory'){
      e.preventDefault();
      if(open){if(dirname(rows[index+1]?.path||'')===path)center(rows[index+1].path,true);}
      else toggle(path);
    }else if(!flat&&(e.key==='ArrowLeft'||e.altKey&&e.key==='ArrowUp')){
      e.preventDefault();
      if(e.key==='ArrowLeft'&&open)toggle(path);else center(dirname(path),true);
    }else if(e.key==='F2'||e.key==='Delete'){
      e.preventDefault();ui.run(()=>actions(e.key==='Delete'?'delete':'rename',e.target,path));
    }else{
      const target={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:rows.length-1}[e.key];
      if(target!==undefined){e.preventDefault();list.querySelector('[data-index="'+target+'"]')?.focus();}
    }
  });
  ui.on(list,'contextmenu',e=>{
    const el=e.target.closest('[data-file-row]');
    if(!el)return;
    e.preventDefault();
    ui.run(()=>actions('file-menu',el,el.dataset.fileRow,{x:e.clientX,y:e.clientY}));
  });
  ui.on(host,'click',e=>{
    const el=e.target.closest('button[data-ed]');
    if(!el || el.disabled || !host.contains(el))return;
    const key=el.dataset.ed;
    if(key==='row'){
      const file=rows[Number(el.dataset.index)];
      if(file.type==='directory')toggle(file.path);
      else ui.run(()=>actions('open',el,file.path,{line:file.line,column:file.column}));
    } else if(key==='clear'){s.query='';refreshSearch();search.focus();}
    else if(key==='full-text'||key==='case'){
      if(key==='case')s.sensitive=!s.sensitive;else s.full=!s.full;
      refreshSearch();search.focus();
    }else if(key==='search-again')refreshSearch();
    else if(key==='search-more'){
      if(s.searching || !s.nextCursor)return;
      s.searching=true;
      render();queryContent(++version,s.nextCursor);
    }
    else if(key==='direction'){s.descending=!s.descending;render();}
    else if(key==='multi'){s.multi=!s.multi;if(!s.multi)s.selection.clear();render();}
    else if(key==='select-all'||key==='select-none'){
      s.selection.clear();
      if(key==='select-all')for(const file of rows){if(s.selection.size>=MAX_SELECTION)break;s.selection.add(file.path);}
      syncBatch();
    }else if(key==='tree'||key==='grid'){s.grid=key==='grid';render();}
    else ui.run(()=>actions(key,el,el.dataset.path));
  });
  ui.signal.addEventListener('abort',()=>clearTimeout(timeout),{once:true});
  return {render,highlight,reveal,center,refreshSearch,selectedParent};
}
