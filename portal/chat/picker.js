import {
  option, iconButton, LIMITS, PERMISSIONS, EFFORT, current, niceTitle, formatDate, range,
  bytes, esc, contextKey, composing, activeTurn,
} from './shared.js';
import { t,english } from './locale.js';
import { localFailure } from './assist.js';

const SEARCH = {
  skills:'搜索已启用的技能…', files:'搜索当前工程中的文件…', conversations:'搜索对话标题…', sessions:'搜索会话…',
};
const LABEL = {
  home:'添加上下文', skills:'Skills 技能', files:'工程文件', conversations:'对话', selected:'当前上下文',
  commands:'指令与技能', mentions:'文件与对话', work:'工作模式', model:'模型', permissions:'Agent 权限',
  sessions:'运行会话', uploads:'上传附件', tools:'更多', effort:'推理强度',models:'可选模型',
};
const HINT = {
  files:'引用当前工程中的文件，操作仍遵循所选执行权限。',
  skills:'选择当前项目已启用、版本已锁定的技能。',
  conversations:'最多引用当前项目的 3 段对话，提供本轮执行时可读取的历史摘要。',
  mentions:'↑↓ 选择 · Enter 确认 · Esc 关闭',
  commands:'↑↓ 选择 · Enter 确认 · Esc 关闭',
  models:'应用于此会话的下一条消息。',
  uploads:'可选图片、视频、HTML，或单入口的可玩 ZIP 与目录，单个最多 100 MB，视频最长 180 秒。文本和源码单个 6 MiB，总计 12 MiB。最多 8 件。HTML 在本机隔离试玩。',
};
const EMPTY = {skills:'没有匹配的已启用技能。',files:'当前工程中没有匹配的文件。',conversations:'没有匹配的对话。',mentions:'没有匹配的文件或对话。',commands:'没有匹配的指令或已启用技能。',sessions:'没有匹配的会话。'};
const contextIcons = {files:'file',skills:'sparkles',conversations:'messages-square'};
const section = label => `<div class="chat-menu-label">${esc(t(label))}</div>`;
const note = s => `<p class="chat-menu-note">${esc(t(s))}</p>`;
const validLine = n => Number.isInteger(n) && n >= 1;
const meta = file => file.type==='directory' ? t('文件夹') : bytes(file.size || 0);
const skillId = skill => typeof skill === 'string' ? skill : skill.id || skill.entryKey;

export function picker({ctx, el, popup, input, draft, change, action, attach, currentModel, readOnly, notify, signal}) {
  let mode, anchor, query = '', mention = null, cursor = 0, group, selectedEl;
  let skills, files, skillError, fileError, loadingSkills, loadingFiles, dirtyFiles = true, dirtySkills = true;
  let cliSnapshot='';
  const names = (kind,item) => kind === 'files' ? (item.path.split('/').pop() + range(item)) :
    kind === 'skills' ? item.name || item.id : item.title || t('未命名对话');
  const selected = (kind,item) => draft()[kind].some(x => contextKey(kind,x) === contextKey(kind,item));
  function add(kind,item,toggle = false) {
    const list = draft()[kind];
    const i = list.findIndex(x => contextKey(kind,x) === contextKey(kind,item));
    if (i >= 0) {
      if (toggle) list.splice(i,1); else list[i] = {...item, pinned:!!list[i].pinned};
    } else if (list.length >= LIMITS[kind]) {
      notify('每条消息最多' + ({files:'引用 12 个文件。',skills:'选择 8 个技能。',conversations:'引用 3 段对话。'})[kind],'error');
      return false;
    } else list.push(item);
    change();
    return true;
  }
  async function loadFiles(force = false) {
    if (!force && !dirtyFiles && files) return files;
    if (loadingFiles) return loadingFiles;
    dirtyFiles = false;
    fileError = '';
    loadingFiles = ctx.request(ctx.api('workfiles/tree')).then(data => {
      files = data.files || [];
      return files;
    }).catch(err => {fileError = localFailure(err); dirtyFiles = true; return [];})
      .finally(() => { loadingFiles = null; if (['files','mentions'].includes(mode)) refresh(); });
    return loadingFiles;
  }
  async function loadSkills(force = false) {
    if (!force && !dirtySkills && skills) return skills;
    if (loadingSkills) return loadingSkills;
    dirtySkills = false;
    skillError = '';
    loadingSkills = ctx.request(ctx.api('skills/list')).then(data => {
      skills = (data.skills || []).filter(s => s.enabled);
      return skills;
    }).catch(err => {skillError = localFailure(err); dirtySkills = true; return [];})
      .finally(() => {loadingSkills = null; if (['skills','commands'].includes(mode)) refresh();});
    return loadingSkills;
  }
  function normalizeSkill(s) {
    const found = skills?.find(x => x.id === skillId(s));
    return {id:skillId(s), name:found?.title || s.title || found?.name || s.name || skillId(s), revision:s.revision || s.lockHash || found?.revision};
  }
  function setSkills(data) {
    skills = (data?.skills || []).filter(s => s.enabled);
    dirtySkills = !data?.skills;
    if (mode === 'skills' || mode === 'commands') refresh();
  }
  async function verifySkills(list) {
    if (!list.length) return;
    const available = await loadSkills(true);
    if (skillError) throw new Error(t('无法核验项目技能。') + skillError);
    for (const skill of list) {
      const found = available.find(x => x.id === skill.id);
      if (!found) throw new Error(english()?'Skill “'+(skill.name || skill.id)+'” is disabled or unavailable. Remove the reference or enable the skill.':'技能「' + (skill.name || skill.id) + '」已停用或移除，请移除引用或重新启用。');
      if (skill.revision && skill.revision !== found.revision) throw new Error(english()?'Skill “'+(skill.name || skill.id)+'” changed. Remove and reselect it.':'技能「' + (skill.name || skill.id) + '」版本已改变，请移除后重新选择。');
      skill.revision = found.revision;
    }
  }
  function close(restore = false) {
    mode = null;
    popup.hidden = true;
    popup.replaceChildren();
    mention = selectedEl = null;
    if (anchor?.isConnected) anchor.setAttribute('aria-expanded','false');
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
    if (restore) (anchor?.isConnected ? anchor : input).focus({preventScroll:true});
  }
  function position() {
    if (!mode || !el.clientWidth || !el.clientHeight) return;
    const parent = el.getBoundingClientRect();
    const a = (anchor?.isConnected ? anchor : input).getBoundingClientRect();
    const above = a.top - parent.top;
    const below = parent.bottom - a.bottom;
    const down = below > above;
    const width = Math.min(Math.max(136,parent.width - 16), ({permissions:288,effort:246,tools:250,model:278,models:346,work:310,sessions:390})[mode] || 400);
    popup.style.width = width + 'px';
    const alignEnd=['model','models','effort','tools'].includes(mode);
    const left=(alignEnd?a.right-width:a.left)-parent.left;
    popup.style.left = Math.round(Math.max(8, Math.min(parent.width-width-8, left))) + 'px';
    popup.style.top = down ? Math.round(a.bottom-parent.top + 5) + 'px' : 'auto';
    popup.style.bottom = down ? 'auto' : Math.round(parent.bottom-a.top + 5) + 'px';
    popup.style.maxHeight = Math.min(mode==='home'?330:480,Math.max(103,(down ? below : above) - 14)) + 'px';
  }
  function show(next, button = input, initial = '', token = null) {
    if (signal.aborted) return;
    if (mode === next && anchor === button && !token) {close(true);return;}
    if (anchor?.isConnected) anchor.setAttribute('aria-expanded','false');
    mode = next;
    anchor = button;
    query = initial;
    mention = token;
    cursor = 0;
    anchor?.setAttribute('aria-expanded','true');
    popup.hidden = false;
    popup.dataset.menu = mode;
    popup.innerHTML = `<div class="chat-menu-head" ${['home','model','permissions'].includes(mode)?'hidden':''}>
      ${['files','conversations','skills','work','selected','uploads'].includes(mode) ? iconButton(ctx,'menu','arrow-left','返回','data-value="home"',15) : ''}
      ${['models','effort'].includes(mode)?iconButton(ctx,'menu','arrow-left','返回','data-value="model"',15):''}
      <strong>${esc(t(LABEL[mode]))}</strong></div>
      ${SEARCH[mode] ? `<div class="chat-menu-search">${ctx.icon('search',15)}
        <input type="search" autocomplete="off" maxlength="160" value="${esc(query)}" aria-label="${t(SEARCH[mode])}" placeholder="${t(SEARCH[mode])}"></div>`:''}
      <div class="chat-menu-body" role="${token?'listbox':'group'}" aria-label="${esc(t(LABEL[mode]))}"></div>
      <div class="chat-menu-footer"></div>`;
    group = popup.querySelector('.chat-menu-body');
    const search = popup.querySelector('input');
    if (search) {
      search.addEventListener('input',() => {cursor=0; query=search.value; refresh();});
      search.focus({preventScroll:true});
    }
    if (mode === 'files' || mode === 'mentions') void loadFiles();
    if (mode === 'skills' || mode === 'commands') void loadSkills();
    if (token) input.setAttribute('aria-expanded','true');
    refresh();
    if (!token && ['model','models','effort','permissions'].includes(mode)) {
      const currentIndex=choices().findIndex(item=>item.hasAttribute('aria-current'));
      cursor=Math.max(0,currentIndex);highlight(false);
      popup.classList.add('chat-picker-idle');
      popup.tabIndex=-1;
      popup.focus({preventScroll:true});
      if (currentIndex>=0) selectedEl?.scrollIntoView({block:'nearest'});
    } else popup.classList.remove('chat-picker-idle');
    position();
  }
  function refresh() {
    if (!mode || signal.aborted) return;
    if (['model','models','effort','permissions'].includes(mode)) cliSnapshot=snapshot();
    const q = query.toLocaleLowerCase().trim();
    const match = (...values) => values.join(' ').toLocaleLowerCase().includes(q);
    const op = (...args) => option(ctx,...args);
    const d = draft();
    const session = current(ctx.agent);
    const isBusy = !!activeTurn(session) || readOnly();
    const used = d.files.length+d.skills.length+d.conversations.length;
    const blocked = ['', '', false,isBusy];
    const keyHint = (html,key) => html.replace('</button>',`<kbd>${esc(key)}</kbd></button>`);
    const references = () => keyHint(op('menu','folder-open','工程文件','', 'files',false,isBusy),'@') +
      keyHint(op('menu','sparkles','Skills 技能','', 'skills',false,isBusy),'/') +
      keyHint(op('menu','message-square','对话','', 'conversations',false,isBusy),'@');
    let html = '', foot = '', error = '', loading = false;
    if (mode === 'home') {
      const usage = session?.turns.findLast(t=>t.contextTokens!=null && t.contextWindow>0);
      const percentage = usage ? Math.min(100,Math.round(100*usage.contextTokens/usage.contextWindow)) : null;
      const hint=percentage==null?'压缩此聊天的上下文。':`压缩此聊天的上下文（已使用 ${percentage}%）。`;
      html = section('添加到本条消息') + op('menu','paperclip','上传附件', '', 'uploads',false,isBusy) +
        op('assets','library','素材库', ...blocked) + op('cloud','cloud','云盘', ...blocked) + op('gallery','git-branch','Remix 参考', ...blocked) +
        '<hr>' + section('工作模式') + op('work','arrow-right','执行模式','','execute',d.workMode==='execute',isBusy) +
        op('work','list-checks','计划模式','','plan',d.workMode==='plan',isBusy) + '<hr>' +
        keyHint(op('review','scan-search','审查当前改动', ...blocked),'/review') + '<hr>' +
        keyHint(op('compact','shrink','压缩',hint,'',false,isBusy || !session?.turns?.length),'/compact') + '<hr>' +
        op('menu','file-code-2',`查看已选上下文（${used}）`,'','selected');
    } else if (mode === 'uploads') {
      html = op('upload','file-up','选择文件') + op('upload-dir','folder-up','选择目录') +
        op('reference-edit','scan-eye','参考素材与自动对比');
    } else if (mode === 'permissions') {
      html = Object.entries(PERMISSIONS).map(([id,[label,hint]]) =>
        `<button class="chat-option" data-action="permission" data-value="${id}" type="button" role="radio"
          aria-checked="${id===d.mode}" ${id===d.mode?'aria-current="true"':''} ${isBusy?'disabled':''}>
          <i aria-hidden="true"></i><span><strong>${esc(t(label))}</strong><small>${esc(t(hint))}</small></span></button>`).join('');
      group.setAttribute('role','radiogroup');
    } else if (mode === 'work') {
      html = op('work','square-terminal','执行模式','按照所选执行权限，在当前工程中完成修改。','execute',d.workMode==='execute',isBusy) +
        op('work','list-checks','计划模式','先分析需求、探索工程并制定计划，再开始修改。','plan',d.workMode==='plan',isBusy);
    } else if (mode === 'model') {
      const model = currentModel();
      const cli = ctx.agent?.cli;
      const effort=d.effort || model?.defaultEffort;
      const name=model?.name || model?.id || cli?.defaultModel || t(cli?.checking?'正在读取模型…':'模型默认');
      const line=(target,label,value,disabled=false,title='')=>`<button type="button" class="chat-option"
         data-action="menu" data-value="${target}" ${disabled?'disabled':''} title="${esc(title || value)}">
         <strong>${esc(t(label))}</strong><span>${esc(value)}</span>${ctx.icon('chevron-right',14)}</button>`;
      html=line('models','模型',name,isBusy) + '<hr>' +
        line('effort','推理强度',t(EFFORT[effort] || effort || '模型默认'),isBusy || !model?.efforts?.length,
          !model?.efforts?.length?t('当前模型未提供可选的推理强度。'):'');
    } else if (mode === 'models') {
      const cli=ctx.agent?.cli;
      const model=currentModel();
      html=(cli?.models || []).map(m=>{
        const details=[m.name && m.name!==m.id && m.id, m.description,
          typeof m.image==='boolean'?t(m.image?'支持图片':'仅文字'):''].filter(Boolean).join(' · ');
        return op('model','bot',m.name || m.id,details,m.id,m.id===model?.id,isBusy);
      }).join('') || note(cli?.error || (cli?.checking?'正在读取模型…':'连接本机 Codex 后可选择模型。'));
      if (!cli?.models?.length && !cli?.checking) html+=op('reconnect','rotate-ccw','检查模型');
    } else if (mode === 'effort') {
      html = op('effort','settings-2','模型默认','','',!d.effort,isBusy) + (currentModel()?.efforts || []).map(level =>
        op('effort','',EFFORT[level] || level,level,level,d.effort === level,isBusy)).join('');
    } else if (mode === 'tools') {
      html = op('new','square-pen','新对话') + op('menu','history','运行会话','','sessions') +
        (session ? op('rename','pencil','重命名') + op('download','download','下载对话记录') + op('info','info','对话信息') : '') +
        op('shortcut','keyboard','发送快捷键') + op('connection','cloud','运行环境');
    } else if (mode === 'selected') {
      for (const pinned of [true,false]) {
        let rows = '';
        for (const kind of ['files','skills','conversations']) d[kind].forEach((item,i) => {
          if (!!item.pinned !== pinned) return;
          const name = names(kind,item);
          rows += `<div class="chat-selected-item">${ctx.icon(contextIcons[kind],15)}<span title="${esc(item.path || name)}">${esc(name)}</span>
            ${kind !== 'conversations' ? iconButton(ctx,'pin',pinned?'pin-off':'pin',pinned?'仅在本条消息使用 '+name:'将 '+name+' 固定到此会话',`data-kind="${kind}" data-value="${i}"`,14):''}
            ${iconButton(ctx,'remove-context','x','移除 '+name,`data-kind="${kind}" data-value="${i}"`,14)}</div>`;
        });
        if (rows) html += section(pinned?'此会话固定上下文':'本条消息') + rows +
          note(pinned?'每条消息都会携带。文件读取最新内容，技能版本变化后需重新选择。':'只用于本条消息，发送后清空。');
      }
      if (!html) html = note('本条消息还没有选择文件或技能。');
      html += '<hr>' + section('添加到本条消息') + references();
    } else {
      if (mode === 'commands') {
        const commands = [
          ['review','scan-search','/review','审查当前改动'],
          ['compact','shrink','/compact','压缩此聊天的上下文。'],
          ['plan','list-checks','/plan','计划模式'],
          ['execute','square-terminal','/execute','执行模式'],
        ];
        html += commands.filter(([, , label,hint]) => match(label,hint)).map(([act,icon,label,hint]) =>
          op('command',icon,label,hint,act,false,isBusy || act === 'compact' && !session?.turns?.length)).join('');
      }
      if (mode === 'skills' || mode === 'commands') {
        error = skillError;
        loading = !!loadingSkills;
        const rows = (skills || []).filter(s => match(s.name,s.id,s.title,s.description));
        const count = mode === 'commands' ? 7 : 100;
        if (rows.length && mode === 'commands') html += section('Skills 技能');
        html += rows.slice(0,count).map(s => op('add-skill','sparkles',s.title || s.name || s.id,s.description,s.id,selected('skills',s),isBusy)).join('');
        if (rows.length > count) html += note('还有 ' + (rows.length-count) + ' 项匹配，继续输入以缩小范围。');
        if (mode === 'skills') foot = op('manage-skills','sparkles','管理项目技能');
      }
      if (mode === 'files' || mode === 'mentions') {
        loading = !!loadingFiles;
        error = fileError;
        const rows = (files || []).filter(f => match(f.path));
        const count = mode === 'mentions' ? 6 : 250;
        if (mode === 'mentions' && rows.length) html += section('工程文件');
        html += rows.slice(0,count).map(f => `<div class="chat-file-item">${op('add-file',f.type==='directory'?'folder':'file-text',f.name || f.path,f.path,f.path,selected('files',f),isBusy)}
          ${f.type==='directory'?'':iconButton(ctx,'preview-file','eye','预览 '+f.path,`data-value="${esc(f.path)}"`,14)}</div>`).join('');
        if (rows.length > count) html += mode === 'mentions' ? op('all-files','arrow-right','查看全部匹配文件') : note('还有 ' + (rows.length-count) + ' 项匹配，继续输入以缩小范围。');
      }
      if (['conversations','sessions','mentions'].includes(mode)) {
        const rows = (ctx.agent?.sessions || []).filter(s => (mode === 'sessions' || s.id !== session?.id) && match(niceTitle(s)));
        const count = mode === 'mentions' ? 4 : 150;
        if (mode === 'mentions' && rows.length) html += section('对话');
        html += rows.slice(0,count).map(s => mode === 'sessions' ?
          op('select','message-square',niceTitle(s),formatDate(s.updated,true),s.id,s.id===session?.id) :
          op('add-conversation','messages-square',niceTitle(s),formatDate(s.updated,true),s.id,selected('conversations',s),isBusy)).join('');
        if (rows.length > count && mode === 'mentions') html += op('all-conversations','arrow-right','查看全部匹配对话');
        if (mode === 'sessions') foot = op('new','square-pen','新对话');
      }
      if (loading) html += note('正在读取…');
      if (error) html += note(error) + op('reload-items','rotate-ccw','重试');
      if (!html) html = note(EMPTY[mode]);
    }
    group.innerHTML = html;
    group.setAttribute('aria-busy',String(loading || mode==='models' && !!ctx.agent?.cli?.checking));
    if (mention) group.querySelectorAll('.chat-option').forEach(item=>{
      item.setAttribute('role','option');
      item.setAttribute('aria-selected','false');
    });
    popup.querySelector('.chat-menu-footer').innerHTML = foot + (HINT[mode] ? note(HINT[mode]) : '');
    highlight(false);
    position();
  }
  function snapshot() {
    const cli=ctx.agent?.cli;
    const d=draft();
    return JSON.stringify([cli?.models,cli?.defaultModel,cli?.checking,cli?.error,
      !!activeTurn(current(ctx.agent)),readOnly(),d.model,d.effort,d.mode]);
  }
  function refreshModel() {
    if (['model','models','effort','permissions'].includes(mode) && cliSnapshot!==snapshot()) refresh();
  }
  const choices = () => [...popup.querySelectorAll('.chat-option:not([disabled])')];
  function highlight(scroll) {
    if(scroll) popup.classList.remove('chat-picker-idle');
    const list = choices();
    cursor = Math.max(0,Math.min(cursor,list.length-1));
    selectedEl?.classList.remove('active');
    if (selectedEl) {
      selectedEl.removeAttribute('id');
      if (mention) selectedEl.setAttribute('aria-selected','false');
    }
    selectedEl = list[cursor];
    if (!selectedEl) {input.removeAttribute('aria-activedescendant'); return;}
    selectedEl.classList.add('active');
    selectedEl.id = 'chat-choice-' + cursor;
    if (mention) {
      selectedEl.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',selectedEl.id);
    }
    if (scroll) selectedEl.scrollIntoView({block:'nearest'});
  }
  function key(e) {
    if (!mode || composing(e)) return false;
    if (['models','effort'].includes(mode) && ['Escape','ArrowLeft'].includes(e.key)) {
      e.preventDefault();
      const previous=mode;
      show('model',anchor);
      cursor=previous==='effort'?1:0;highlight(true);
      return true;
    }
    if (e.key === 'Escape') {e.preventDefault();close(true);return true;}
    if (mode==='model' && e.key==='ArrowRight' && selectedEl) {
      e.preventDefault();selectedEl.click();return true;
    }
    if (['Home','End'].includes(e.key) && !mention && !e.target.matches('input,textarea')) {
      e.preventDefault();
      cursor=e.key==='Home'?0:choices().length-1;
      highlight(true);return true;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = choices();
      if (!list.length) return false;
      e.preventDefault();
      cursor = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      highlight(true);
      return true;
    }
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey && selectedEl && (e.key === 'Enter' || mention && e.key==='Tab')) {
      if (e.target.matches('button') && !mention && e.target !== anchor) return false;
      e.preventDefault();
      selectedEl.click();
      return true;
    }
    return false;
  }
  function detect() {
    if (readOnly() || activeTurn(current(ctx.agent)) || input.selectionStart !== input.selectionEnd) {
      if (mention) close();
      return;
    }
    const before = input.value.slice(0,input.selectionStart);
    const m = before.match(/(?:^|[\s，。；：、])(@)([^\s@]{0,160})$/) || before.match(/(?:^|\s)(\/)([^\s@/]{0,100})$/);
    if (!m) {if (mention) close(); return;}
    const token = {start:input.selectionStart - m[2].length - 1,end:input.selectionStart};
    show(m[1]==='/'?'commands':'mentions',input,m[2],token);
  }
  function removeToken() {
    if (!mention) return;
    input.setRangeText('',mention.start,mention.end,'end');
    draft().text = input.value;
    change();
  }
  function handle(act,data,button) {
    const {value,kind} = data;
    if (act === 'menu') {
      const a = popup.contains(button) ? anchor : button;
      show(value,a);
      return true;
    }
    if (act === 'reload-items') {
      if (['files','mentions'].includes(mode)) void loadFiles(true); else void loadSkills(true);
      refresh();return true;
    }
    if (act === 'command') {
      removeToken();close();input.focus();
      action(['plan','execute'].includes(value)?'work':value,{value},button);
      return true;
    }
    if (act === 'all-files' || act === 'all-conversations') {
      removeToken();
      show(act==='all-files'?'files':'conversations',input,query);return true;
    }
    if (act === 'pin' || act === 'remove-context') {
      const d = draft();
      const item = d[kind]?.[+value];
      if (!item || readOnly()) return true;
      if (act === 'pin') item.pinned = !item.pinned;
      else d[kind].splice(+value,1);
      change(); refresh(); return true;
    }
    if (act === 'preview-file') {
      const item = files?.find(f => f.path === value) || draft().files.find(f => f.path===value);
      removeToken(); close();
      if (item) void preview(item);
      return true;
    }
    const target = {
      'add-skill':'skills','add-file':'files','add-conversation':'conversations',
    }[act];
    if (!target) return false;
    if (readOnly()) return true;
    let item;
    if (target === 'skills') {
      const s = skills.find(x => x.id === value);
      if (s) item = normalizeSkill(s);
    } else if (target === 'files') {
      const f = files.find(f => f.path === value);
      if (f) item = {path:f.path,type:f.type};
    } else {
      const s = ctx.agent?.sessions.find(x => x.id===value);
      if (s) item = {id:s.id,title:niceTitle(s)};
    }
    if (!item || !add(target,item,!mention)) return true;
    if (mention) {
      removeToken();close();input.focus();
    } else refresh();
    return true;
  }

  async function preview(item) {
    const scope = draft();
    if (item.type === 'directory') return ctx.emit('openFile',{path:item.path});
    const read = ctx.api('workfiles/file?path=' + encodeURIComponent(item.path));
    const image = ctx.api('workfiles/raw?path=' + encodeURIComponent(item.path));
    let result;
    try {result = await ctx.request(read);}
    catch (err) {notify(localFailure(err),'error'); return;}
    if (signal.aborted || scope !== draft()) return;
    const text = typeof result.content === 'string';
    const lines = text ? result.content.split('\n').length : 0;
    const label = result.path || item.path;
    const picture = /^image\/(png|gif|webp|jpeg)$/i.test(result.mime);
    const src = text ? `<textarea class="chat-preview-code" aria-label="${t('文件内容')}" spellcheck="false" readonly>${esc(result.content)}</textarea>` :
      picture ? `<img class="chat-preview-image" src="${esc(image)}" alt="${esc(label)}">` :
      `<p>${t(result.tooLarge?'文件过大，可引用整个文件。':'此类型无法逐行预览，可引用整个文件。')}</p>`;
    ctx.modal({
      title:t('预览文件'),width:790,
      html:`<div class="pc-chat-dialog"><p>${esc(label)} · ${esc(meta(result))}${text?' · '+lines+(english()?' lines':' 行'):''}</p>${src}
        ${text ? `<div class="chat-line-picker"><label>${t('起始行')}<input type="number" min="1" max="${lines}" value="${item.startLine || 1}"></label>
          <label>${t('结束行')}<input type="number" min="1" max="${lines}" value="${item.endLine || lines}"></label></div>
          <small>${t('在预览中选择代码，或输入需要引用的行范围。')}</small>`:''}
        ${picture?`<small>${t('工程文件引用只传递图片路径。选择「作为图片附件」可在发送时让模型看到图片内容。')}</small>`:''}
        <div class="chat-buttons"><button type="button" data-whole>${t(picture?'引用图片路径':'添加文件到聊天')}</button>
        ${picture?`<button type="button" class="chat-primary" data-picture>${t('作为图片附件')}</button>`:''}
        ${text?`<button type="button" class="chat-primary" data-part>${t('添加选区到聊天')}</button>`:''}</div></div>`,
      onMount(root,closeDialog) {
        const code = root.querySelector('.chat-preview-code');
        const [start,end] = root.querySelectorAll('.chat-line-picker input');
        if (code) code.onselect = () => {
          if (code.selectionStart === code.selectionEnd) return;
          start.value = code.value.slice(0,code.selectionStart).split('\n').length;
          end.value = code.value.slice(0,code.selectionEnd).replace(/\n$/,'').split('\n').length;
        };
        function submit(part) {
          if (signal.aborted || draft() !== scope || readOnly()) return closeDialog();
          const value = {path:item.path};
          if (part) {
            value.startLine = start.valueAsNumber;
            value.endLine = end.valueAsNumber;
            if (!validLine(value.startLine) || !validLine(value.endLine) || value.startLine > value.endLine || value.endLine > lines) {
              notify('请输入当前文件内的有效行范围。','error');return;
            }
          }
          if (add('files',value)) {closeDialog(); input.focus();}
        }
        root.querySelector('[data-whole]').onclick = () => submit(false);
        const part = root.querySelector('[data-part]');
        if (part) part.onclick = () => submit(true);
        const pictureButton = root.querySelector('[data-picture]');
        if (pictureButton) pictureButton.onclick = async () => {
          if (result.size>LIMITS.fileBytes) return notify('单个图片附件不能超过 6 MB。','error');
          pictureButton.disabled = true;
          try {
            const raw = await fetch(image,{signal,redirect:'error'});
            if (!raw.ok) throw new Error('读取工程图片失败。');
            const blob = await raw.blob();
            if (scope!==draft() || signal.aborted || !root.isConnected) return;
            attach([new File([blob],label.split('/').pop(),{type:result.mime})]);
            closeDialog();
          } catch (e) {if (!signal.aborted) notify(e.message,'error');}
          finally {pictureButton.disabled = false;}
        };
      },
    });
  }
  popup.addEventListener('pointermove',e => {
    const button = e.target.closest('.chat-option');
    if (button) popup.classList.remove('chat-picker-idle');
    if (!button || button===selectedEl) return;
    const i = choices().indexOf(button);
    if (i>=0) {cursor=i;highlight(false);}
  },{signal});
  popup.addEventListener('mousedown',e => {if (mention && e.target.closest('button')) e.preventDefault();},{signal});
  document.addEventListener('pointerdown',e => {
    if (mode && !popup.contains(e.target) && !anchor?.contains(e.target)) close();
  },{signal,capture:true});
  return {
    close, show, key, position, detect, handle, add, refresh, refreshModel, names, normalizeSkill, setSkills, verifySkills, loadSkills,
    markChanged(){dirtyFiles=true;dirtySkills=true;}, get open(){return !!mode;},
  };
}
