// Dialog structure and search order from workspace-chat-search-dialog and
// cloudWorkspace.chatSearch (99116627f5deab2c.js, ~1793649).
import { t } from './locale.js';
import { composing, esc, niceTitle, setHTML } from './shared.js';

export function chatSearch(ctx,action) {
  let dialog,query,results,focus,rows=[],index=0,loading=false,failed=false,source;
  const hotkey='Ctrl + K';
  function close(restore=true) {
    if (!dialog) return;
    const old=dialog;
    dialog=null;
    old.close();old.remove();
    if (restore) {
      const target=focus?.isConnected && !focus.closest('[hidden],[inert],[aria-hidden=true]') &&
        focus!==document.body ? focus : document.querySelector('#chat-input');
      target?.focus({preventScroll:true});
    }
  }
  function openRow(row) {
    if (!row) return;
    close(false);
    action(row.action,row.data||{},null);
  }
  function highlight(next,scroll) {
    if (!dialog) return;
    const old=results.querySelector('[aria-selected=true]');
    old?.setAttribute('aria-selected','false');
    if (!rows.length) {query.removeAttribute('aria-activedescendant');return;}
    index=(next+rows.length)%rows.length;
    const item=results.querySelector('[data-index="'+index+'"]');
    if (!item) return;
    item.setAttribute('aria-selected','true');
    query.setAttribute('aria-activedescendant',item.id);
    if (scroll) item.scrollIntoView({block:'nearest'});
  }
  function render(reset=false) {
    if (!dialog) return;
    dialog.setAttribute('aria-label',t('搜索聊天'));
    query.setAttribute('aria-label',query.placeholder=t('搜索聊天或项目'));
    const search=query.value.trim().toLocaleLowerCase();
    const active=rows[index]?.key;
    const workspaces=(ctx.data?.projects || [ctx.project]).filter(p=>p && !p.archivedAt && !p.archived);
    const projects=new Map(workspaces.map(p=>[p.id,p]));
    const sessions=[
      ...(source || ctx.allSessions || []).filter(s=>s.projectId!==ctx.project?.id),
      ...(ctx.agent?.sessions || []).map(s=>({...s,projectId:ctx.project.id})),
    ].filter(s=>s && !s.archived && projects.has(s.projectId)).sort((a,b)=>Number(b.updated || 0)-Number(a.updated || 0));
    const chats=sessions.filter(s=>(niceTitle(s)+' '+projects.get(s.projectId).name).toLocaleLowerCase().includes(search))
      .slice(0,search?100:30);
    const matched=workspaces.filter(p=>search ? p.name.toLocaleLowerCase().includes(search) : !chats.length).slice(0,20);
    rows=[];
    const row=(name,label,key,data={},secondary='',icon='')=>{
      const i=rows.length;
      rows.push({action:name,data,key});
      return `<button type="button" tabindex="-1" class="chat-find-row" role="option" aria-selected="false"
          data-index="${i}" data-action="${esc(name)}" id="chat-find-${i}">
        ${icon?ctx.icon(icon,18):''}<span title="${esc(label)}">${esc(label)}</span>
        ${secondary?`<small title="${esc(secondary)}">${esc(secondary)}</small>`:''}</button>`;
    };
    const group=(title,html)=>html?`<section role="group" aria-label="${t(title)}"><h3>${t(title)}</h3>${html}</section>`:'';
    const body=[
      loading?`<p role="status"><i class="chat-rotor"></i>${t('正在加载聊天…')}</p>`:'',
      failed?`<div class="chat-find-failed"><p role="alert">${t('部分聊天未能加载。')}</p>
        <button type="button" data-retry>${ctx.icon('rotate-ccw',14)}${t('重试')}</button></div>`:'',
      !loading && !failed && !chats.length && !matched.length?`<p role="status">${t('没有找到匹配的聊天或项目')}</p>`:'',
      group('聊天',chats.map(s=>row('select',niceTitle(s),'chat:'+s.projectId+':'+s.id,
        {project:s.projectId,value:s.id},projects.get(s.projectId).name)).join('')),
      group('项目',matched.map(p=>row('select-project',p.name,'project:'+p.id,{value:p.id},'','folder')).join('')),
      group('快捷操作',row('new',t('新聊天'),'new',{},'','square-pen')+
        row('project-new',t('新建项目'),'project-new',{},'','folder-plus')),
    ].join('');
    const top=results.scrollTop;
    if (setHTML(results,body)) results.scrollTop=reset?0:top;
    highlight(reset?0:Math.max(0,rows.findIndex(row=>row.key===active)),false);
  }
  async function refresh() {
    if (!dialog || loading) return;
    const owner=dialog;
    loading=true;failed=false;render();
    try {
      const data=await ctx.refresh({brief:true});
      if (dialog===owner && data?.sessions) source=data.sessions;
    } catch {if (dialog===owner) failed=true;}
    finally {if (dialog===owner) {loading=false;render();query.focus({preventScroll:true});}}
  }
  function open() {
    if (dialog) {query.focus();return;}
    focus=document.activeElement;
    source=null;rows=[];index=0;loading=failed=false;
    dialog=document.createElement('dialog');
    dialog.className='pc-chat-dialog chat-session-search';
    dialog.setAttribute('aria-describedby','chat-search-hint');
    dialog.innerHTML=`<label><input type="search" role="combobox" aria-autocomplete="list"
      aria-controls="chat-found" aria-expanded="true" aria-keyshortcuts="Control+K Meta+K" maxlength="120"
      autocapitalize="off" autocomplete="off" autofocus spellcheck="false"></label>
      <div id="chat-found" role="listbox" aria-label="${t('搜索聊天')}"></div>
      <span id="chat-search-hint" hidden>${t('按聊天标题或项目名称搜索，使用上下方向键选择并按回车打开。')}</span>`;
    query=dialog.querySelector('input');
    results=dialog.querySelector('#chat-found');
    query.oninput=()=>render(true);
    dialog.oncancel=e=>{e.preventDefault();close();};
    dialog.onkeydown=e=>{
      if (composing(e)) return;
      if (e.key==='Escape') {e.preventDefault();e.stopPropagation();close();return;}
      if (e.target!==query) return;
      if (e.key==='ArrowUp' || e.key==='ArrowDown') {
        e.preventDefault();highlight(index+(e.key==='ArrowUp'?-1:1),true);
      } else if (e.key==='Enter' && !e.repeat) {
        e.preventDefault();openRow(rows[index]);
      }
    };
    dialog.onpointerdown=e=>{
      if (e.target===dialog) {
        const b=dialog.getBoundingClientRect();
        if (e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom) close();
      }
    };
    results.onmousedown=e=>{if (e.target.closest('[data-index]')) e.preventDefault();};
    results.onpointermove=e=>{
      const row=e.target.closest('[data-index]');
      if (row && index!==Number(row.dataset.index)) highlight(Number(row.dataset.index),false);
    };
    results.onclick=e=>{
      if (e.target.closest('[data-retry]')) {void refresh();return;}
      const row=e.target.closest('[data-index]');
      if (row) openRow(rows[Number(row.dataset.index)]);
    };
    document.body.append(dialog);
    render(true);dialog.showModal();query.focus();
    void refresh();
  }
  function shortcut(e) {
    if (e.defaultPrevented || e.repeat || composing(e) || e.shiftKey || e.altKey ||
        !(e.ctrlKey || e.metaKey) || e.key.toLowerCase()!=='k') return;
    if (ctx.page && ctx.page!=='agent' || document.querySelector('.pc-glass,.pc-popup,dialog[open]:not(.chat-session-search)')) return;
    if (e.target.closest?.('[contenteditable=true],.monaco-editor,.cm-editor,input,textarea') && e.target.id!=='chat-input') return;
    e.preventDefault();open();
  }
  document.addEventListener('keydown',shortcut);
  return {open,render,hotkey,destroy(){document.removeEventListener('keydown',shortcut);close(false);}};
}
