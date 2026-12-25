import { iconButton, setHTML, niceTitle, activeTurn, formatDate, esc, STATUS } from './shared.js';
import { t,controlLabels } from './locale.js';
import { chatSearch } from './search.js';

export function groupedSessions(el, ctx, store, action) {
  if (!el) return {render(){},destroy(){}};
  el.classList.add('pc-chat-sessions');
  el.innerHTML = `<div class="chat-session-tools"><span></span>
    <div data-connection></div>
    ${iconButton(ctx,'search-sessions','search','搜索聊天','aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"')}
    ${iconButton(ctx,'toggle-sessions','panel-left-close','收起项目列表')}</div>
    <button type="button" data-action="project-new" class="chat-project-new">${ctx.icon('folder-plus',17)}新项目</button>
    <div class="chat-projects-label">项目</div>
    <nav class="chat-projects" aria-label="项目会话"></nav>`;
  const list = el.querySelector('.chat-projects');
  const connection = el.querySelector('[data-connection]');
  const folded = new Set(store.read('folded',[]));
  const expanded = new Set(store.read('expanded',[]));
  const pins = new Set(store.read('pinned-sessions',[]));
  const search=chatSearch(ctx,(name,data,node)=>{
    if (name==='select' || name==='new') {
      folded.delete(data.project || ctx.project?.id);
      store.write('folded',Array.from(folded));
    }
    return action(name,data,node);
  });
  let lastId;
  function row(project, s, current) {
    const name = niceTitle(s);
    const active = activeTurn(s) || (s.active?{status:'running'}:null);
    const selected = current && s.id === ctx.agent?.currentId;
    const pinned = pins.has(s.id);
    const hint = [name,formatDate(s.updated,true),active && STATUS[active.status]].filter(Boolean).join(' · ');
    return `<div class="chat-session-row" ${selected?'aria-current="page"':''} data-session="${esc(s.id)}">
       <button type="button" data-action="select" data-value="${esc(s.id)}" data-project="${esc(project.id)}" title="${esc(hint)}">
         ${pinned?ctx.icon('pin',12):''}<span>${esc(name)}</span>
         ${active?`<span class="chat-rotor" aria-label="${esc(STATUS[active.status])}"></span>`:''}</button>
       ${current?iconButton(ctx,'manage-session','ellipsis','管理会话 ' + name,`data-value="${esc(s.id)}"`,14):''}</div>`;
  }
  function render() {
    const lang = document.documentElement.lang;
    if (el.dataset.chatLang !== lang) {
      el.dataset.chatLang = lang;
      controlLabels(el);
      el.querySelector('[data-action=search-sessions]').title=t('搜索聊天')+' · '+search.hotkey;
      el.querySelector('.chat-project-new').innerHTML=ctx.icon('folder-plus',17)+t('新项目');
      el.querySelector('.chat-projects-label').textContent=t('项目');
    }
    const live = ctx.agent;
    const cli = live?.cli;
    const state = !live || cli?.checking || ctx.connected===false ? 'waiting' : cli?.authenticated && cli?.installed ? 'ready' : 'error';
    setHTML(connection,`<span data-state="${state}">${iconButton(ctx,'connection','cloud','运行环境')}</span>`);
    search.render();
    const items = ctx.data?.projects?.length ? ctx.data.projects : [ctx.project].filter(Boolean);
    const other = ctx.allSessions || [];
    const first = ctx.project?.id;
    const groups = items.map(project => {
      const current = project.id === first;
      if(project.archivedAt&&!current)return '';
      const source = current ? live?.sessions || [] : other.filter(s => s.projectId === project.id);
      const sessions = source.filter(s => !s.archived)
        .sort((a,b) => Number(pins.has(b.id)) - Number(pins.has(a.id)) ||
          new Date(b.updated || b.created || 0) - new Date(a.updated || a.created || 0));
      const open = !folded.has(project.id);
      const all = expanded.has(project.id);
      const visible = all ? sessions : sessions.slice(0,5);
      if (current && !all && !visible.some(s => s.id === live?.currentId)) {
        const selected = sessions.find(s => s.id === live?.currentId);
        if (selected) visible.splice(4,1,selected);
      }
      return `<section data-project-id="${esc(project.id)}" class="chat-project${current?' current':''}">
        <div class="chat-project-heading">
         <button type="button" class="chat-project-fold" aria-expanded="${!!open}" data-action="fold-project" data-value="${esc(project.id)}" aria-label="${t(open?'折叠':'展开')} ${esc(project.name)}">
           ${ctx.icon(open?'folder-open':'folder',16)}${ctx.icon(open?'chevron-down':'chevron-right',15)}</button>
         <button type="button" data-action="select-project" data-value="${esc(project.id)}" title="${esc(project.name)}">${project.archivedAt?'[已归档] ':''}${esc(project.name)}</button>
         ${iconButton(ctx,'manage-project','ellipsis','项目操作：'+project.name,`data-value="${esc(project.id)}"`,15)}
         ${iconButton(ctx,'new','square-pen','新对话',`data-project="${esc(project.id)}"`,15)}
        </div>
        ${open?visible.map(s => row(project,s,current)).join('') + (sessions.length > 5 ?
          `<button type="button" class="chat-show-more" data-action="show-more" data-value="${esc(project.id)}">${t(all?'收起':'显示更多')}</button>`:'') : ''}
        ${open && !sessions.length && current ? `<button type="button" data-action="new" class="chat-show-more">${t('新对话')}</button>`:''}
      </section>`;
    }).join('');
    const archived = live?.archivedSessions || [];
    const showArchive = expanded.has('archive');
    const history = !archived.length ? '' : `<div class="chat-archived">
      <button type="button" data-action="show-more" data-value="archive" aria-expanded="${showArchive}">
        ${ctx.icon(showArchive?'chevron-down':'chevron-right',14)}${t('已归档（'+archived.length+'）')}</button>
      ${showArchive ? archived.map(s => `<button type="button" data-action="restore-session" data-value="${esc(s.id)}" title="${esc(t('恢复会话：'+niceTitle(s)))}">
        ${ctx.icon('archive-restore',14)}<span>${esc(niceTitle(s))}</span></button>`).join(''):''}
      </div>`;
    const oldTop = list.scrollTop;
    if (setHTML(list,groups + history || `<p class="chat-muted">${t('没有匹配的项目或会话。')}</p>`)) list.scrollTop = oldTop;
    if (lastId !== live?.currentId) {
      lastId = live?.currentId;
      list.querySelector('[aria-current="page"]')?.scrollIntoView({block:'nearest'});
    }
  }
  function toggle(set,key,name) {
    if (set.has(key)) set.delete(key); else set.add(key);
    store.write(name,Array.from(set));
    render();
  }
  function click(e) {
    const button = e.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const {action:name,value} = button.dataset;
    if (name === 'search-sessions') search.open();
    else if (name === 'fold-project') toggle(folded,value,'folded');
    else if (name === 'show-more') toggle(expanded,value,'expanded');
    else if (name === 'manage-session') {
      const session = ctx.agent?.sessions?.find(s => s.id === value);
      if (!session) return;
      ctx.modal({
        title:niceTitle(session),width:365,
        html:`<div class="pc-chat-dialog chat-session-actions">
          <button type="button" data-op="pin">${ctx.icon(pins.has(value)?'pin-off':'pin',15)}${t(pins.has(value)?'取消置顶':'置顶会话')}</button>
          <button type="button" data-op="rename">${ctx.icon('pencil',15)}${t('重命名')}</button>
          <button type="button" data-op="download">${ctx.icon('download',15)}${t('下载对话记录')}</button>
          <button type="button" data-op="archive" ${activeTurn(session)?'disabled':''}>${ctx.icon('archive',15)}${t('移入归档')}</button>
          ${activeTurn(session)?`<small>${t('会话执行结束后可归档。')}</small>`:''}
        </div>`,
        onMount(root,close) {
          root.querySelectorAll('[data-op]').forEach(el => el.onclick = () => {
            close();
            if (el.dataset.op === 'pin') toggle(pins,value,'pinned-sessions');
            else action(el.dataset.op,{value},el);
          });
        },
      });
    } else {
      if (name === 'new' || name === 'select') {
        folded.delete(button.dataset.project || ctx.project?.id);
        store.write('folded',Array.from(folded));
      }
      action(name,button.dataset,button);
    }
  }
  el.addEventListener('click',click);
  return {
    render,
    destroy() {
      search.destroy();
      el.removeEventListener('click',click);
      if (el.contains(list)) {
        el.classList.remove('pc-chat-sessions');
        delete el.dataset.chatLang;
        el.replaceChildren();
      }
    },
  };
}
