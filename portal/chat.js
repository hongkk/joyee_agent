import {
  ACTIVE, STATUS, PERMISSIONS, EFFORT, STARTERS, LIMITS, NO_CHAT, unique, esc, bytes, range,
  current, niceTitle, activeTurn, iconButton, setHTML, submitKey, composing, localURL, fileLink,
  copyText, downloadText, sessionMarkdown, externalURL,
} from './chat/shared.js';
import { chatStore, includeFiles, makePayload, accepted, imageName, droppedFiles, privateFile } from './chat/drafts.js';
import { hasRelative, groupReferences } from './chat/reference-package.js';
import { referenceFile, referenceSettings, compactRefs, uploadReferences } from './chat/references.js';
import { referenceChips } from './reference/cards.js';
import { groupedSessions } from './chat/sessions.js';
import { timeline, showDiff } from './chat/messages.js';
import { turnNavigator } from './chat/navigator.js';
import { t as tr,controlLabels,english } from './chat/locale.js';
import { picker } from './chat/picker.js';
import { promptHint,toolbarHints,localFailure } from './chat/assist.js';
import { voiceInput } from './chat/voice.js';
import {
  attachmentDialog, projectDownload, messageBox, renameSession, reviewDialog, sessionInfo, shortcuts, summaryDialog,
} from './chat/dialogs.js';

export function mount(el,ctx) {
  const projectId = ctx.project?.id;
  const lifetime = new AbortController();
  const {signal} = lifetime;
  const off = [];
  const on = (name,fn) => off.push(ctx.on(name,fn));
  const notify = (text,type) => {if (!signal.aborted) ctx.toast(tr(text),type);};
  const store = chatStore(projectId,notify);
  const $ = selector => el.querySelector(selector);
  const button = (...args) => iconButton(ctx,...args);
  const icon = (...args) => ctx.icon(...args);
  const session = () => current(ctx.agent);
  const turn = () => activeTurn(session());
  const isLive = () => !signal.aborted && projectId === ctx.project?.id;
  let scope, draft, locked = '', restoring = false, dragging = 0, ime = false, follow = true;
  let error = '', short = store.read('shortcut','enter'), scheduled = 0, initial = true;
  let awaitingInitialState=ctx.connected===false;
  let disconnected = awaitingInitialState, restoreDismissed = '', offlineTurn = '';
  let locale = null;
  const objectURLs = new Map();
  let adding=false;
  let importing=null,importStatus='';
  const readOnly = () => !!locked || restoring || recorder.active || adding;
  const currentModel = () => {
    const cli = ctx.agent?.cli;
    const models = cli?.models || [];
    return models.find(m => m.id === draft?.model) || models.find(m => m.id === cli?.defaultModel) || models[0];
  };

  el.classList.add('pc-chat');
  el.innerHTML = `<header class="chat-header">
      <span class="chat-header-left"></span>
      <button type="button" data-action="menu" data-value="sessions" class="chat-heading" aria-label="选择会话">
        ${icon('message-square',16)}<span></span></button>
      ${button('rename','pencil','重命名会话','data-rename',14)}
      <span class="chat-spacer"></span>
      ${button('menu','ellipsis','更多','data-value="tools"')}
      ${button('project-download','download','下载当前目录','data-download')}
      ${button('save','save','保存项目')}
      ${button('new-tab','plus','打开新标签页')}
    </header>
    <section class="chat-body" aria-label="创作对话">
      <div class="chat-viewport-shell">
        <nav hidden class="chat-navigator" aria-label="会话导航" title="滚轮或拖拽切换轮次，点击跳转">
          <div class="chat-ticks"></div>
          <div class="chat-nav-preview" role="tooltip" id="chat-nav-tooltip" hidden></div>
        </nav>
        <div class="chat-viewport" tabindex="0" role="region" aria-label="会话记录">
          <div class="chat-history-note"></div>
          <div class="chat-content"></div>
        </div>
      </div>
      <div class="chat-bottom">
        <button type="button" class="chat-latest" data-action="latest" aria-label="回到最新进展" title="回到最新进展" hidden>${icon('arrow-down',16)}</button>
        <div class="chat-notices"></div>
        <form class="chat-composer" autocomplete="off">
          <div class="chat-materials">
            <div class="chat-context"></div>
            <div class="chat-uploads"></div>
          </div>
          <div class="chat-editor">
            <textarea id="chat-input" name="prompt" rows="3" maxlength="${LIMITS.text}" aria-label="向当前运行会话发送任务…" aria-autocomplete="list"
              aria-expanded="false" aria-controls="chat-menu" spellcheck="false" placeholder="描述你想制作的玩法、画面或创意…"></textarea>
            <div class="chat-prediction" id="chat-prediction" role="status" aria-live="polite" hidden></div>
          </div>
          <div class="chat-footer">
            ${button('menu','plus','添加上下文','data-value="home" data-attach')}
            <button type="button" data-action="menu" data-value="permissions" class="chat-permission" aria-label="Agent 权限"></button>
            <button type="button" data-action="work" data-value="execute" class="chat-work-mode" aria-label="退出计划模式" title="退出计划模式" hidden>
              ${icon('list-checks',15)}<span>计划模式</span></button>
            <span class="chat-spacer"></span>
            <span class="chat-counter" hidden></span>
            <button type="button" data-action="usage" class="chat-usage" aria-label="上下文使用量"></button>
            <button type="button" data-action="menu" data-value="model" class="chat-model" aria-label="模型"></button>
            ${button('dictate','mic','开始听写','data-voice')}
            ${button('interrupt','square','停止执行','data-stop hidden')}
            <button type="submit" id="chat-send" data-action="send" aria-label="发送">${icon('arrow-up',17)}</button>
          </div>
          <div class="chat-voice-panel" hidden>
            ${button('voice-cancel','x','取消听写')}
            <span class="chat-listen" aria-hidden="true"></span>
            <span role="status"></span><time></time><small></small><span class="chat-spacer"></span>
            ${button('voice-stop','square','停止听写')}
            ${button('voice-send','arrow-up','结束听写并发送')}
          </div>
        </form>
      </div>
    </section>
    <div id="chat-menu" class="chat-popup" hidden></div>
    <div class="chat-drop" hidden>${icon('upload',24)}松开文件或目录即可添加附件</div>
    <input type="file" data-upload multiple accept="${accepted}" hidden>
    <input type="file" data-upload-dir multiple webkitdirectory hidden>`;

  const input = $('#chat-input'), send = $('#chat-send'), viewport = $('.chat-viewport');
  const latest = $('.chat-latest'), composer = $('.chat-composer'), popup = $('#chat-menu');
  const content = timeline($('.chat-content'),ctx,store);
  const navigator = turnNavigator($('.chat-navigator'),viewport,signal);
  const sessions = groupedSessions(ctx.sessionEl,ctx,store,dispatch);
  const menu = picker({ctx,el,popup,input,draft:()=>draft,change,action:dispatch,attach,currentModel,readOnly,notify,signal});
  const suggestion=promptHint($('#chat-prediction'),input,ctx,signal,(text,workMode)=>{
    if (workMode) draft.workMode=workMode;
    placeInput(text,true);change();
  });
  const checkToolbarHint=toolbarHints(el,ctx,signal);
  const summary=summaryDialog(ctx,signal,()=>({session:session(),offline:disconnected,locked,running:!!turn()}),
    async id=>{
      const result=await invoke('uncompact',{sessionId:id},()=>notify('已解除压缩，聊天记录已保留。'));
      return {result,error};
    });
  const recorder=voiceInput({ctx,el,signal,draft:()=>draft,refresh:renderComposer,submit,
    write(text){placeInput(text);change();},
    canSubmit:()=>!disconnected && !locked && !turn() && !busyContext() && !connectivityIssue() &&
      !imageIssue(draft) && draft.text.length<=LIMITS.text,
  });
  const listen = (node,event,fn,options={}) => node.addEventListener(event,fn,{...options,signal});

  function placeInput(text,focus=false) {
    input.value = text;
    draft.text = text;
    resizeInput();
    if (focus) { input.focus();input.setSelectionRange(input.value.length,input.value.length); }
  }
  function resizeInput() {
    input.style.height = '0px';
    const max = Math.max(65,Math.min(el.clientHeight * .34,196));
    input.style.height = Math.min(max,input.scrollHeight) + 'px';
    input.style.overflowY = 'auto';
    if (menu.open) menu.position();
  }
  function scrollLatest() {
    follow = true;
    latest.hidden = true;
    viewport.scrollTop = viewport.scrollHeight;
  }
  function scheduleScroll() {
    if (!follow || scheduled) return;
    scheduled = requestAnimationFrame(() => {
      scheduled = 0;
      if (follow && isLive()) scrollLatest();
    });
  }
  function releaseUploads() {
    for (const [file,url] of objectURLs) if (!draft?.uploads?.includes(file)) {
      URL.revokeObjectURL(url); objectURLs.delete(file);
    }
  }
  function change(uploads=false) {
    if (!draft || !isLive()) return;
    draft.pending = '';
    draft.pendingKind = '';
    draft.pendingTurnId = '';
    if (uploads === true) store.updateFiles(draft); else store.save(draft);
    error = '';
    renderComposer();
  }
  function acknowledge(target) {
    if (!draft.pending || !target) return false;
    if (draft.pendingKind==='steer') {
      const t=target.turns.find(t=>t.id===draft.pendingTurnId);
      if (!t?.supplementRequestIds?.includes(draft.pending)) return false;
      // An accepted supplement contains text only. Leave other contexts queued.
      draft.text='';draft.pending='';draft.pendingKind='';draft.pendingTurnId='';
      store.save(draft);
    } else if (target.turns.some(t=>t.requestId===draft.pending)) {
      store.clear(draft);
    } else return false;
    return true;
  }
  function bindDraft() {
    const target = session();
    const id = target?.id || NO_CHAT;
    if (scope === id) return;
    importing?.abort();
    recorder.abort();
    scope = id;
    offlineTurn = '';
    ime = false;
    error = '';
    menu.close();
    follow = true;
    draft = store.load(target);
    // An accepted first message can outlive the page that submitted it. A reload
    // must clear just its old scratch draft and carry over its fixed context.
    if (target && !locked) {
      const previous = store.load(null);
      if (previous.pending && target.turns.some(t=>t.requestId===previous.pending)) {
        for (const name of ['files','skills']) {
          if (!draft[name].length) draft[name] = previous[name].filter(x=>x.pinned);
        }
        if (!draft.text) for (const name of ['mode','workMode','model','effort']) draft[name]=previous[name];
        store.save(draft);
        store.clear(previous,true);
      }
    }
    releaseUploads();
    acknowledge(target);
    const d = draft;
    placeInput(d.text);
    restoring = !!d.uploadCount;
    if (restoring) void store.restoreFiles(d).then(() => {
      if (isLive() && draft===d) {restoring=false;renderComposer();}
    });
  }
  function render() {
    if (!isLive()) return;
    bindDraft();
    const target = session();
    if (!locked && acknowledge(target)) {error='';placeInput('');}
    const name = niceTitle(target);
    const heading = $('.chat-heading');
    if (locale!==document.documentElement.lang) {
      locale=document.documentElement.lang;
      controlLabels(el);
      input.setAttribute('aria-label',tr('向当前运行会话发送任务…'));
      heading.setAttribute('aria-label',tr('选择会话'));
      $('.chat-permission').setAttribute('aria-label',tr('Agent 权限'));
      $('.chat-model').setAttribute('aria-label',tr('模型'));
      $('.chat-usage').setAttribute('aria-label',tr('上下文使用量'));
      const working=$('.chat-work-mode');
      working.setAttribute('aria-label',tr('退出计划模式'));
      working.title=tr('退出计划模式');
      working.querySelector('span').textContent=tr('计划模式');
    }
    const headingLabel=target ? name : tr('新对话');
    heading.querySelector('span').textContent = headingLabel;
    heading.title = headingLabel;
    $('[data-rename]').hidden = !target;
    $('[data-download]').disabled = !ctx.project;
    setHTML($('.chat-header-left'),ctx.sessionEl && !ctx.sessionCollapsed ? '' :
      button('toggle-sessions','panel-left-open','展开项目列表'));
    sessions.render();
    const source=target?.originId && ctx.agent?.sessions.find(s=>s.id===target.originId);
    setHTML($('.chat-history-note'),[
      target?.originId ? `<p>${tr('此会话继承了来源会话的对话。')}${source ? `<button type="button" data-action="select" data-value="${esc(source.id)}">${tr('查看原会话')}</button>` : ''}</p>` : '',
      target?.compacted ? `<p>${tr('上下文已压缩，较早的消息将以摘要形式传入新一轮对话。')}
        <button type="button" data-action="summary" aria-haspopup="dialog">${tr('查看摘要')}</button></p>` : '',
    ].join(''));
    content.render(target,!ctx.agent);
    navigator.render(target);
    renderComposer();
    if (initial) {
      initial = false;
      if (ctx.detail?.compose) void compose(ctx.detail.compose);
    }
    scheduleScroll();
  }
  function contextChips() {
    const list = [];
    for (const kind of ['files','skills','conversations']) draft[kind].forEach((item,index) => {
      const name = menu.names(kind,item);
      const label = kind === 'files' ? item.path + range(item) : name;
      const action = kind === 'files' ? 'preview-file' : 'menu';
      const value = kind === 'files' ? item.path : 'selected';
      const mark = item.pinned ? 'pin' : ({files:item.type==='directory'?'folder':'file',skills:'sparkles',conversations:'messages-square'})[kind];
      const attr = `data-kind="${kind}" data-value="${index}" ${readOnly()?'disabled':''}`;
      list.push(`<div class="chat-chip" ${item.pinned?'data-fixed':''}>
        <button type="button" data-action="${action}" data-value="${esc(value)}" title="${esc(label)}">${icon(mark,13)}<span>${esc(name)}</span></button>
        ${kind==='conversations'?'':button('pin',item.pinned?'pin-off':'pin',item.pinned?'仅在本条消息使用 '+name:'将 '+name+' 固定到此会话',attr,13)}
        ${button('remove-context','x','移除 '+name,attr,13)}</div>`);
    });
    return list.join('');
  }
  function uploadChips() {
    releaseUploads();
    return draft.uploads.map((f,i) => {
      if (imageName(f.name) && !objectURLs.has(f)) objectURLs.set(f,URL.createObjectURL(f));
      const image = objectURLs.get(f);
      return `<div class="chat-upload">
        <button type="button" data-action="preview-upload" data-value="${i}" title="${esc(f.name)}">
          ${image?`<img src="${esc(image)}" alt="">`:icon('file-text',20)}<span>${esc(f.name)}<small>${bytes(f.size)}</small></span></button>
        ${image?button('reference-convert','scan-eye','设为参考图并启用试玩对比',`data-value="${i}" ${readOnly()?'disabled':''}`,14):''}
        ${button('remove-upload','x','移除 '+f.name,`data-value="${i}" ${readOnly()?'disabled':''}`,13)}</div>`;
    }).join('');
  }
  function connectivityIssue() {
    const cli = ctx.agent?.cli;
    if (!cli) return '';
    if (cli.installed === false) return cli.error || tr('本机没有可用的 Codex CLI，请检查运行环境。');
    if (cli.authenticated === false) return cli.error || tr('本机 Codex 尚未登录，请先在本机完成登录。');
    if (cli.error && !cli.models?.length) return cli.error;
    return '';
  }
  function imageIssue(d) {
    if (currentModel()?.image===false && (d.uploads.some(f=>imageName(f.name))||d.references?.some(r=>r.frames?.length))) {
      return tr('当前模型不支持图片。请切换到可接收图片的模型，或移除图片后再发送。');
    }
    return '';
  }
  function autoReferenceImages(d) {
    if(d.mode==='read'||d.workMode!=='execute'||d.pending||
      !/参考|复刻|还原|仿照|生成|照着|做成|做一|按图|根据图|模仿|replicat|recreat|playable|match (?:the )?image/i.test(d.text))return [];
    return d.uploads.filter(f=>imageName(f.name));
  }
  function busyContext() {
    const running = ctx.agent?.sessions?.find(s=>s.id!==session()?.id && activeTurn(s));
    if (running) return {sessionId:running.id,message:tr('等待会话执行结束')+' · '+niceTitle(running)};
    if (!turn() && ctx.jobs?.some(job => ['running','queued'].includes(job.status))) {
      return {message:tr('当前工程正在构建，请等待完成。')};
    }
    return null;
  }
  function renderNotices() {
    const cliError = connectivityIssue();
    const long = draft.text.length > LIMITS.text;
    const blocked = turn() && ['review','plan'].includes(turn().workMode);
    const busy = busyContext();
    const parts = [];
    const pending=({
      turn:'正在发送…',steer:'正在发送补充…',new:'正在新建会话…',select:'正在打开会话…',
      retry:'正在重新提交…',respond:'正在提交确认…',interrupt:'正在停止执行…',compact:'正在压缩上下文…',
      fork:'正在创建会话分支…',retryCli:'正在检查本机 Codex…',undo:'正在恢复检查点…',
    })[locked];
    if (pending) parts.push(`<div role="status"><i class="chat-rotor"></i>${tr(pending)}</div>`);
    if (awaitingInitialState) parts.push(`<div role="status"><i class="chat-rotor"></i>${tr('正在连接对话…')}</div>`);
    else if (disconnected) parts.push(`<div role="status"><span>${tr('连接断开，正在重新校验。草稿已保留。')}</span><button type="button" data-action="reload">${tr('刷新')}</button></div>`);
    if (long) parts.push(`<div role="alert">${english()?'Your draft exceeds '+LIMITS.text+' characters. The full text is saved. Shorten it before sending.':'输入内容超过 '+LIMITS.text+' 字，完整内容已保留，请精简后再发送。'}</div>`);
    if (error) parts.push(`<div role="alert"><span>${esc(error)}</span>${button('clear-error','x','关闭错误','',13)}</div>`);
    if (cliError && locked!=='retryCli') parts.push(`<div role="alert"><span>${esc(cliError)}</span><button type="button" data-action="connection">${tr('运行环境')}</button><button type="button" data-action="reconnect">${tr('重试')}</button></div>`);
    if (!cliError && !pending && ctx.agent?.cli?.checking && !ctx.agent.cli.models?.length)
      parts.push(`<div role="status"><i class="chat-rotor"></i>${tr('正在读取模型…')}</div>`);
    if (!turn() && imageIssue(draft)) parts.push(`<div role="alert">${esc(imageIssue(draft))}</div>`);
    if (blocked && draft.text.trim()) parts.push(`<div role="status">${tr(turn().workMode==='plan'?
      '请等待本次计划完成后再发送下一条消息，输入的草稿会保留。':'请等待本次审查完成后再发送下一条消息，输入的草稿会保留。')}</div>`);
    if (busy) parts.push(`<div role="status"><span>${esc(busy.message)}</span>${busy.sessionId ?
      `<button type="button" data-action="select" data-value="${esc(busy.sessionId)}">${tr('前往会话')}</button>` :
      `<button type="button" data-action="job">${tr('查看构建')}</button>`}</div>`);
    if (turn() && (draft.uploads.length || draft.references.length || [...draft.skills,...draft.files,...draft.conversations].some(item=>!item.pinned))) {
      parts.push(`<div role="status">${tr('执行中补充只发送文字。新增的上下文保留到下一条消息。')}</div>`);
    }
    if(importing)parts.push(`<div role="status"><i class="chat-rotor"></i><span>${esc(importStatus)}</span><button type="button" data-action="reference-cancel">取消</button></div>`);
    else if (restoring || adding) parts.push(`<div role="status"><i class="chat-rotor"></i>${tr(restoring?'正在恢复附件…':'正在读取附件…')}</div>`);
    if(!turn()&&!adding&&draft.references.length&&draft.referenceOptions){
      const runs=draft.referenceOptions.iterations||0;
      const main=draft.references.find(r=>r.id===draft.referenceOptions.primaryId)||draft.references[0];
      const write=draft.mode!=='read'&&draft.workMode==='execute';
      const auto=draft.referenceOptions.compare&&write;
      const reuse=draft.referenceOptions.importTextures;
      const hint=main.kind!=='html'?'':!write?'只读或计划模式不会导入原图。':reuse===false?'不导入原图。':
        reuse===true?'执行复刻时将批量导入原图。':'复刻时自动导入原图，可审阅更改。';
      const info=hint+(auto?'改动编译后自动对比'+(runs?'，最多额外调用 '+runs+' 轮 Codex':''):hint?'本次不自动对比':'本次只用素材作参考');
      const prefill=!draft.text.trim()||draft.text.trim()===tr(STARTERS[1][1]);
      parts.push(`<div role="status"><span>${esc(info)}。</span>${prefill?'<button type="button" data-action="reference-prompt">'+(draft.mode==='read'||draft.workMode==='plan'?'填入分析要求':'填入生成要求')+'</button>':''}<button type="button" data-action="reference-edit">参考设置</button></div>`);
    }
    if(!turn()&&!readOnly()&&autoReferenceImages(draft).length&&!draft.references.length){
      parts.push(`<div role="status">发送时将图片设为参考，默认自动对比并最多追加 1 轮 Codex 修改。<button type="button" data-action="reference-paste">提前设置</button></div>`);
    }
    if (!locked && draft.pending) {
      const staleSteer = draft.pendingKind==='steer' && (!turn() || turn().id!==draft.pendingTurnId);
      parts.push(staleSteer ? `<div role="status">${tr('原回合已结束，请先核对上次补充是否已送达。再次发送会创建新任务。')}</div>` :
        `<div role="status">${tr('上次发送的结果待确认。再次发送将使用原请求编号。')}</div>`);
    }
    const history=session()?.turns || [];
    const last=history.at(-1);
    if (!disconnected && offlineTurn && !turn()) {
      if (last?.id!==offlineTurn || !draft.text.trim()) offlineTurn='';
      else if (!locked && !draft.pending) parts.push(`<div role="status">${tr('原回合已结束。未发送的补充已保留在草稿中，发送将开始新任务。')}</div>`);
    }
    const repeated=history.length>=2 && history.slice(-2).every(t=>t.status==='failed');
    if (repeated && restoreDismissed!==last.id) {
      parts.push(`<div role="status"><span>${tr('当前会话已连续多次出现异常，建议换个新会话再试。原会话记录会保留。')}</span>
        <button type="button" data-action="new-retry">${tr('新建会话重试')}</button>${button('dismiss-retry','x','关闭新会话建议','',13)}</div>`);
    } else if (last && ['failed','cancelled'].includes(last.status) && !last.rejected && !draft.text.trim() && !locked && !busy && !cliError) {
      parts.push(`<div role="status"><span>${tr('上次任务未完成。')}</span><button type="button" data-action="continue">${tr('继续执行')}</button></div>`);
    }
    setHTML($('.chat-notices'),parts.join(''));
  }
  function renderComposer() {
    if (!draft || !isLive()) return;
    const sessionNow = session();
    const running = turn();
    const model = currentModel();
    const effective = draft.workMode === 'plan' ? 'read' : draft.mode;
    const permission = PERMISSIONS[effective] || PERMISSIONS.auto;
    const hasText = !!draft.text.trim();
    const hasContext = !!(draft.files.length || draft.skills.length || draft.conversations.length || draft.uploads.length || draft.references.length);
    const steering = running && running.status === 'running' && !['plan','review'].includes(running.workMode);
    const stop = running && (!steering || !hasText);
    const canSend = !disconnected && !readOnly() && !!ctx.agent && !busyContext() && !connectivityIssue() && draft.text.length <= LIMITS.text &&
      (running ? steering && hasText : !imageIssue(draft) && (hasText || hasContext));
    const shortcut = english() ?
      (short==='enter'?'Enter to send · Shift + Enter for a new line':'Ctrl / ⌘ + Enter to send · Enter for a new line') :
      (short==='enter' ? 'Enter 发送 · Shift + Enter 换行' : 'Ctrl / ⌘ + Enter 发送 · Enter 换行');
    const starter = $('.chat-starters');
    if (starter) starter.hidden = hasText;
    if (model && !readOnly() && model.id !== draft.model) {
      draft.model = model.id;
      if (!model.efforts?.includes(draft.effort)) draft.effort = '';
    }
    input.disabled = !!locked && ['turn','steer','select','new','fork','retry'].includes(locked);
    input.dataset.prompt = tr(recorder.active ? '正在听写…' : running?.status==='approval' ? '请在上方处理确认请求…' :
      running && !steering ? '可以先写下下一步想法…' : steering ? '向正在执行的任务补充要求…' :
      sessionNow?.turns?.length ? '我们下一步想调整什么' : '描述你想制作的玩法、画面或创意…');
    suggestion.render(sessionNow,draft,ime || disconnected || readOnly() || !!connectivityIssue() || !!busyContext());
    composer.setAttribute('aria-busy',String(!!locked || restoring || adding));
    input.title = shortcut + ' · @ ' + tr('文件与对话') + ' · / ' + tr('指令与技能');
    setHTML($('.chat-context'),contextChips());
    setHTML($('.chat-uploads'),uploadChips()+referenceChips(draft.references,draft.referenceOptions,readOnly()||!!running));
    const permissionButton = $('.chat-permission');
    permissionButton.title = tr(permission[0]) + ' · ' + tr(permission[1]);
    permissionButton.disabled = !!running || readOnly() || draft.workMode === 'plan';
    setHTML(permissionButton,icon(permission[2],15) + `<span>${esc(tr(permission[0]))}</span>` + icon('chevron-down',12));
    const work = $('.chat-work-mode');
    work.hidden = draft.workMode !== 'plan';
    work.disabled = !!running || readOnly();
    $('[data-attach]').disabled = !!running || readOnly();
    const lastUsage = sessionNow?.turns?.findLast(t => t.tokenUsage);
    const used = lastUsage?.contextTokens;
    const max = lastUsage?.contextWindow;
    const percent = Number.isFinite(used) && max > 0 ? Math.min(100,Math.round(100*used/max)) : null;
    const usage = $('.chat-usage');
    usage.title = percent == null ? tr('对话信息') : `${english()?'Context used':'上下文已使用'} ${percent}% · ${used} / ${max}`;
    usage.disabled = !sessionNow;
    setHTML(usage,percent == null ? icon('circle-dashed',15) : `<span style="--percent:${percent}%"></span>`);
    const selector = $('.chat-model');
    selector.disabled = !!running || readOnly();
    const label = model?.name || model?.id || ctx.agent?.cli?.defaultModel ||
      tr(ctx.agent?.cli?.checking ? '正在读取模型…' : ctx.agent?.cli ? '模型默认' : '连接中…');
    const reasoning=draft.effort || model?.defaultEffort;
    const strength = tr(EFFORT[reasoning] || reasoning || '');
    selector.title = label + ' · ' + (strength || tr('模型默认')) +
      (english() ? ' · Codex may use online services and your account quota.' : ' · Codex 可能联网并消耗已登录账号的额度。');
    setHTML(selector,`<span>${esc(label)}</span>${strength?`<small>· ${esc(strength)}</small>`:''}${icon('chevron-down',12)}`);
    const voice = $('[data-voice]');
    voice.disabled = !!running || readOnly();
    voice.title = tr('开始听写');
    voice.setAttribute('aria-label',voice.title);
    if (running && recorder.active) recorder.abort();
    recorder.render();
    const counter = $('.chat-counter');
    counter.hidden = draft.text.length<5400;
    counter.textContent = draft.text.length + '/' + LIMITS.text;
    const stopButton = $('[data-stop]');
    stopButton.hidden = !steering || !hasText;
    stopButton.disabled = disconnected || !!locked;
    send.disabled = stop ? disconnected || !!locked : !canSend;
    for (const button of el.querySelectorAll('.chat-approval [data-action=approve],.chat-approval [data-action=reject]')) {
      button.disabled=disconnected || !!locked;
    }
    send.dataset.action = stop ? 'interrupt' : 'send';
    send.type = stop ? 'button' : 'submit';
    send.setAttribute('aria-label',tr(stop ? '停止执行' : steering ? '发送补充' : '发送'));
    send.title = stop ? tr('停止执行') : steering ? tr('发送补充') : shortcut;
    setHTML(send,stop ? '<span class="chat-stop-square"></span>' : icon('arrow-up',17));
    checkToolbarHint();
    summary.refresh();
    if (menu.open) menu.refreshModel();
    renderNotices();
    scheduleScroll();
  }

  function showFailure(err) {
    if (!isLive()) return;
    error = localFailure(err);
    renderNotices();
  }
  async function transact(name,work) {
    if (locked || !isLive()) return;
    if (disconnected && name!=='reuse') {
      notify('连接断开，正在重新校验。草稿已保留。','error');return;
    }
    error = '';
    locked = name;
    renderComposer();
    try { return await work(); }
    catch (err) {showFailure(err);}
    finally {
      locked = '';
      if (isLive()) {
        render();
        if (['turn','steer','retry','new','select','fork'].includes(name)) input.focus({preventScroll:true});
      }
    }
  }
  async function invoke(op,body,after) {
    return transact(op,async () => {
      const data = await ctx.agentAction(op,body);
      if (isLive()) after?.(data);
      return data;
    });
  }
  async function submit() {
    if (disconnected || readOnly() || !isLive() || ime || !ctx.agent || connectivityIssue() || busyContext()) return;
    const running = turn();
    const target = session();
    const d = draft;
    const message = d.text.trim();
    if (d.text.length > LIMITS.text || !running && imageIssue(d)) return;
    if (!running && /^\/(review|compact|plan|execute)$/i.test(message)) {
      const cmd = message.slice(1).toLowerCase();
      placeInput('');change();menu.close();
      return dispatch(['plan','execute'].includes(cmd)?'work':cmd,{value:cmd});
    }
    if (running && (!message || running.status !== 'running' || ['plan','review'].includes(running.workMode))) return;
    if (!running && !message && !(d.files.length || d.uploads.length || d.references.length || d.skills.length || d.conversations.length)) return;
    const op = running ? 'steer' : 'turn';
    menu.close();
    follow = true;
    await transact(op,async () => {
      if (!running) await menu.verifySkills(d.skills);
      if (!isLive() || d !== draft) return;
      const pasted=running?[]:autoReferenceImages(d);
      if(pasted.length){
        try{await addReferences(d,pasted)}
        catch(e){if(e.name==='AbortError')return;throw e}
        if(!isLive()||d!==draft||pasted.some(file=>d.uploads.includes(file)))return;
      }
      const canReuse = d.pending && d.pendingKind===op && (!running || d.pendingTurnId===running.id);
      const requestId = canReuse ? d.pending : unique();
      const payload = running ? {sessionId:target.id,turnId:running.id,requestId,message} : await makePayload({...d,pending:requestId},target);
      if (!isLive() || d!==draft) return;
      d.pending=requestId;d.pendingKind=op;d.pendingTurnId=running?.id;
      store.save(d);
      let result;
      try { result = await ctx.agentAction(op,payload); }
      catch (err) {
        // A validation error confirms the request never started. Network loss may
        // still mean success, so retry it with the same id until SSE confirms it.
        if (err?.status>=400 && err.status<500 && err.status!==408) {
          d.pending='';d.pendingKind='';d.pendingTurnId='';
          if (isLive() && draft===d) store.save(d);
        }
        throw err;
      }
      if (!isLive()) return;
      if (running) {
        d.text='';d.pending='';d.pendingKind='';d.pendingTurnId='';
        store.save(d);
      } else {
        const created = !target && current(result || ctx.agent);
        if (created) {
          const next = draft===d ? store.load(created) : draft;
          for (const name of ['files','skills']) next[name] = d[name].filter(x => x.pinned);
          for (const name of ['mode','model','effort','workMode']) next[name] = d[name];
          store.save(next);
        }
        store.clear(d,!!created);
      }
      if (draft === d) placeInput('');
    });
  }
  async function reuse(t,retry) {
    if (!t || turn() || readOnly()) return;
    const d = draft;
    if ((d.text || d.uploads.length || d.references.length) && !retry && !await ctx.confirm(tr('输入框里的草稿将被这条历史消息替换。'),tr('编辑历史消息'))) return;
    if (retry && (t.status==='completed' || t.changes?.length) &&
        !await ctx.confirm(tr('将在当前工程状态上再次执行，同一会话和现有修改会保留。'),tr('重新发送这条任务？'))) return;
    await transact(retry?'retry':'reuse',async () => {
      const attachments = await Promise.all((t.attachments || []).map(async f => {
        const url = localURL(f.url);
        if (!url) throw new Error('附件「'+f.name+'」不可用，请手动重新添加。');
        const res = await fetch(url,{signal,redirect:'error'});
        if (!res.ok) throw new Error('附件「'+f.name+'」读取失败，请重新添加。');
        return new File([await res.blob()],f.name,{type:f.mime});
      }));
      if (!isLive() || draft!==d) return;
      const history = {
        text:t.message || '', files:(t.files || []).map(f => ({...f})), uploads:[],
        references:compactRefs(t.references||[]),referenceOptions:t.referenceOptions||null,
        conversations:(t.conversationIds || []).map(id => ({id,title:niceTitle(ctx.agent.sessions.find(x => x.id === id))})),
        skills:(t.skills || []).map(s => menu.normalizeSkill(s)), workMode:t.workMode || 'execute',
        mode:d.mode,model:d.model,effort:d.effort,
      };
      const {errors} = await includeFiles(history,attachments);
      if (!isLive() || draft!==d) return;
      if (errors.length) throw new Error(errors.join('。'));
      if (retry) {
        if (imageIssue(history)) throw new Error(imageIssue(history));
        await menu.verifySkills(history.skills);
        if (!isLive() || draft!==d) return;
        // A retry must never grant permissions beyond the original turn.
        if (t.mode === 'read' || t.mode === 'edit' && history.mode==='auto') history.mode = t.mode;
        const payload = await makePayload(history,session());
        if (draft!==d || !isLive()) return;
        follow=true;
        await ctx.agentAction('turn',payload);
      } else {
        Object.assign(d,history);
        if (d.workMode === 'review') d.workMode='execute';
        placeInput(d.text,true); change(true);
      }
    });
  }

  function setReferences(d,refs,options){
    d.references=compactRefs(refs);
    const main=refs.find(r=>r.id===options?.primaryId)||refs[0];
    d.referenceOptions=referenceSettings(main,options);
  }
  async function editReferences(history,selectedId,initialPane){
    if(!history&&(readOnly()||turn()))return;
    const d=draft;
    const {openReferences}=await import('./reference.js');
    if(!isLive()||d!==draft)return;
    const from=history||d;
    return openReferences(ctx,{refs:from.references||[],options:from.referenceOptions,selectedId,initialPane,
      signal,readOnly:!!history,turn:history,maxRefs:8-d.uploads.length,
      onUpload:(files,options)=>uploadReferences(ctx,files,options),
      onSave:(!readOnly()&&!turn())?async(refs,options,text)=>{
        if(!isLive()||d!==draft||readOnly()||turn())throw new Error('当前对话已切换或正在执行，请稍后重新打开。');
        if(refs.length+d.uploads.length>8)throw new Error('本轮最多添加 8 个附件。');
        if(history&&(d.references.length||text&&d.text)&&!await ctx.confirm('将替换草稿里的参考素材'+(text?'和提示词':'')+'，是否继续？','复用历史素材'))return false;
        if(!isLive()||d!==draft)return false;
        setReferences(d,refs,options);
        if(text)placeInput(text,true);
        change();
        requestAnimationFrame(()=>{if(isLive()&&d===draft)input.focus()});
      }:undefined});
  }
  async function addReferences(d,files){
    const keep=d.uploads.filter(f=>!files.includes(f));
    if(files.length+keep.length+d.references.length>8)throw new Error('一次最多选择 8 个附件。');
    const controller=importing=new AbortController();
    importStatus='正在读取参考素材…';renderNotices();
    try{
      const refs=await uploadReferences(ctx,files,{signal:AbortSignal.any([signal,controller.signal]),
        onProgress:({name,loaded,total,stage})=>{
          if(isLive()&&d===draft&&controller===importing){
            importStatus=stage+' · '+name+' · '+Math.round(loaded*100/total)+'%';
            renderNotices();
          }
        }});
      if(!isLive()||d!==draft||controller.signal.aborted)return;
      setReferences(d,[...d.references,...refs],d.referenceOptions);
      const converted=keep.length!==d.uploads.length;
      if(converted)d.uploads=keep;
      change(converted);
      const warn=refs.find(r=>!r.frames.length);
      if(warn)notify(warn.warnings.at(-1)||'素材没有可用于自动对比的画面。','error');
    }finally{
      if(importing===controller){importing=null;importStatus='';}
    }
  }
  async function attach(items,plainPaste=false) {
    if (readOnly() || turn()) {notify('请等待本次任务结束再添加附件。','error');return;}
    const d=draft, next={uploads:d.uploads.slice(),references:d.references};
    adding=true;renderComposer();
    try {
      let files=Array.from(items||[]);
      if (files.some(hasRelative)) {
        files=await groupReferences(files,text=>notify(text,'info'),signal);
        if (!isLive() || d!==draft) return;
      }
      const refs=files.filter(file=>referenceFile(file)&&!privateFile(file)&&
        !(plainPaste&&imageName(file.name)&&file.size<=LIMITS.fileBytes));
      const {errors,added} = await includeFiles(next,files.filter(f=>!refs.includes(f)));
      if (!isLive() || d!==draft) return;
      if (added) { d.uploads=next.uploads;change(true); }
      if (refs.length) await addReferences(d,refs);
      if (errors.length) showFailure(errors.slice(0,3).join('。') + (errors.length>3 ? '，另有 '+(errors.length-3)+' 个文件未添加。' : ''));
    } catch (err) {if (d===draft&&err.name!=='AbortError') showFailure(err);}
    finally {adding=false;renderComposer();}
  }
  async function compose(value = {}) {
    if (!isLive() || !value) return;
    recorder.abort();
    const d = draft;
    if (locked || restoring || adding) {
      notify('当前对话正在切换或发送，请稍后添加上下文。','error');return;
    }
    if(value.references?.length){
      if(turn())return notify('当前工程正在执行任务，参考素材已保留在本机，稍后可从参考设置中添加。','error');
      const combined=new Map([...d.references,...value.references].map(ref=>[ref.id,ref]));
      if(combined.size+d.uploads.length>8)return notify('本轮最多 8 个附件，素材已存入参考列表。请先移除多余附件。','error');
      setReferences(d,[...combined.values()],d.referenceOptions||value.referenceOptions);
      change();
    }
    const text = typeof value==='string' ? value : value.text || '';
    if(value?.mode==='read')d.mode='read';
    const showBeginning = !d.text && !!text;
    if (text) {placeInput([d.text,text].filter(Boolean).join('\n'),true);change();}
    for (const file of [...(value.files || []),...(value.attachments || []).filter(f => !(f instanceof File))]) {
      const data = typeof file === 'string' ? {path:file} : file;
      if (!data?.path) { notify('引用文件缺少工程内路径。','error');continue; }
      menu.add('files',{path:data.path,startLine:data.startLine,endLine:data.endLine,type:data.type});
    }
    for (const skill of value.skills || []) menu.add('skills',menu.normalizeSkill(skill));
    if (value.attachments?.some(f => f instanceof File)) await attach(value.attachments.filter(f => f instanceof File));
    if (!isLive() || d!==draft) return;
    input.focus();
    if (showBeginning) requestAnimationFrame(()=>{
      if (isLive() && draft===d && input.value===text) input.scrollTop=0;
    });
  }
  function approve(act,t,element) {
    if (t?.status !== 'approval' || !t.approval || !element || element.dataset.id !== String(t.approval.id)) return;
    const approved = act === 'approve';
    const answers = Object.create(null);
    if (approved) for (const field of element.querySelectorAll('[data-question]')) {
      const text = field.querySelector('textarea').value.trim() || field.querySelector('input:checked')?.value;
      if (!text) {field.querySelector('textarea').focus();showFailure(tr('请回答所有问题后提交。'));return;}
      answers[field.dataset.question] = [text];
    }
    return invoke('respond',{sessionId:session().id,turnId:t.id,approvalId:t.approval.id,approved,answers});
  }
  async function dispatch(act,data={},node) {
    if (!isLive()) return;
    try {
      if (menu.handle(act,data,node)) return;
      const {value,project,path,line} = data;
      const tId = node?.closest('[data-turn]')?.dataset.turn;
      const target = session();
      const t = target?.turns?.find(x => x.id===tId);
      const chosen = ctx.agent?.sessions?.find(s => s.id===value) || target;
      const active = turn();
      if (act !== 'send') menu.close();
      switch (act) {
        case 'send': return submit();
        case 'new':
          if (project && project !== projectId) return await ctx.selectProject(project,{newChat:true});
          return invoke('new',{});
        case 'project-new':return ctx.emit('projectNew');
          case 'manage-project':return ctx.open('project-menu',{projectId:value,anchor:node});
        case 'toggle-sessions':return ctx.emit('sessionToggle');
        case 'select-project':
          if (value !== projectId) return await ctx.selectProject(value);
          return input.focus();
        case 'select':
          if (project && project !== projectId) return await ctx.selectProject(project,{sessionId:value});
          if (value === target?.id) {input.focus();return scrollLatest();}
          return invoke('select',{sessionId:value});
        case 'rename':
          return renameSession(ctx,chosen,title=>invoke('rename',{sessionId:chosen.id,title}));
        case 'archive':
          if (chosen && await ctx.confirm(tr('会话将从列表移入归档，聊天记录仍保留。'),english()?'Archive “'+niceTitle(chosen)+'”?':'归档「'+niceTitle(chosen)+'」？')) {
            return invoke('archive',{sessionId:chosen.id},()=>store.clear(store.load(chosen),true));
          }
          return;
        case 'restore-session':return invoke('restoreSession',{sessionId:value},()=>notify('已恢复会话。','success'));
        case 'summary':return summary.open();
        case 'compact':
          if (!target?.turns?.length || active) return notify('此会话暂无可压缩的上下文。');
          return invoke('compact',{sessionId:target.id},()=>notify('压缩请求已提交。'));
        case 'review':
          if (active) return;
          return await reviewDialog(ctx,target, async (message,file) => {
            if (!isLive() || target?.id !== session()?.id || turn()) return;
            await transact('turn',async()=>{
            const review={...draft,pending:'',uploads:[file],files:[],skills:[],conversations:[],references:[],referenceOptions:null};
              const payload = await makePayload(review,target,{message,workMode:'review'});
              if (!isLive() || target?.id !== session()?.id) return;
              follow=true;
              await ctx.agentAction('turn',payload);
            });
          },signal);
        case 'interrupt':
          if (active) return invoke('interrupt',{sessionId:target.id,turnId:active.id});
          return;
        case 'approve':case 'reject':return approve(act,t,node.closest('.chat-approval'));
        case 'copy-answer':return copyText(ctx,t?.answer);
        case 'copy-prompt':return copyText(ctx,t?.message);
        case 'copy-code':return copyText(ctx,node.closest('pre').querySelector('code')?.textContent);
        case 'vote-up':case 'vote-down': {
          const key='vote:'+t.id, next = act==='vote-up'?'up':'down';
          const selected=store.read(key,'')!==next;
          store.write(key,selected?next:'');
          notify(selected?'反馈已保存在本机。':'已取消反馈。');
          return render();
        }
        case 'fork':
          if (t && await ctx.confirm(tr('新会话会继承截至这条回复的对话，并继续使用当前项目文件。'),tr('从这条回复创建新会话？'))) {
            return invoke('fork',{sessionId:target.id,turnId:t.id});
          }
          return;
        case 'undo':
          if (t?.checkpointId && !turn() && await ctx.confirm(tr('将工程恢复到本轮开始前的检查点。后续修改可能被覆盖，恢复后请核对编译与预览。'),tr('撤销本轮修改？'))) {
            return invoke('undo',{sessionId:target.id,turnId:t.id},()=>ctx.emit('fileChanged',{}));
          }
          return;
        case 'retry':case 'reuse':return await reuse(t,act==='retry');
        case 'continue':
          if (draft.text.trim() || active || locked) return;
          placeInput(tr('请继续上次未完成的任务。先检查当前进度和已有结果，从中断处继续。'));change();
          return await submit();
        case 'new-retry': {
          const previous=target?.turns.at(-1);
          if (!previous) return;
          await invoke('new',{},()=>{
            placeInput(previous.message || '',true);
            if (previous.mode==='read' || previous.mode==='edit') draft.mode=previous.mode;
            change();notify('已建立新会话，请核对原要求并按需重新添加上下文。');
          });
          return;
        }
        case 'dismiss-retry':restoreDismissed=target?.turns.at(-1)?.id;renderNotices();return;
        case 'reload':location.reload();return;
        case 'execute-plan':
          draft.workMode='execute';
          return compose({text:tr('请根据刚才的计划执行，并验证修改结果。')});
        case 'diff': {
          const pending = !!node.closest('.chat-proposed');
          const file = (pending ? t?.proposedChanges : t?.changes)?.[value];
          if (file) showDiff(ctx,file,pending,!!(t?.undone || t?.undoneAt));
          return;
        }
        case 'open-file':if (path) ctx.emit('openFile',{path,line:Number(line)||undefined});return;
        case 'git-commit':return ctx.open('git',value?{commit:value}:{log:true});
        case 'job':return ctx.open('history',{jobId:value || t?.jobId});
        case 'preview':return ctx.open('preview',{jobId:value || t?.jobId});
        case 'view-playtest':return ctx.open('dist',{recordingId:t?.playtest?.id,sha256:t?.playtest?.sha256});
        case 'record-again':return compose({text:tr('请重新录制试玩视频。优先复用上次的试玩计划。如果上次构建后有改动，先重新编译。请先空跑再录制，并报告是否到达结算。'),skills:[{id:'playcraft-playtest-recording',name:tr('试玩与录屏')}]});
        case 'clear-error':error='';renderNotices();return;
        case 'latest':return scrollLatest();
        case 'starter':placeInput(tr(STARTERS[+value][1]),true);change();return;
        case 'shortcut':return shortcuts(ctx,short,v=>{short=v;store.write('shortcut',v);renderComposer();});
        case 'permission':case 'work':case 'model':case 'effort':
          if (active || readOnly()) return;
          if (act === 'permission') draft.mode=value;
          if (act === 'work') draft.workMode=value;
          if (act === 'model') {draft.model=value;draft.effort='';}
          if (act === 'effort') draft.effort=value;
          change();input.focus();return;
        case 'download':
          if (chosen?.turns?.length) downloadText(niceTitle(chosen).slice(0,100)+'.md',sessionMarkdown(chosen));
          else notify('当前会话没有可下载的消息。');
          return;
        case 'project-download':return projectDownload(ctx,chosen,s=>dispatch('download',{value:s.id}));
        case 'save':return ctx.open('save');
        case 'new-tab':return ctx.emit('newTab');
        case 'usage':case 'info':return sessionInfo(ctx,target);
        case 'turn-info':return sessionInfo(ctx,target,t);
        case 'connection':return ctx.open('environment');
        case 'reconnect':return invoke('retryCli',{});
        case 'manage-skills':return ctx.open('skills');
        case 'cloud':
          return ctx.modal({
            title:tr('云盘'),width:435,
            html:`<div class="pc-chat-dialog"><p>${tr('本机没有连接 PlayCraft 团队云盘。可以从已同步到这台电脑的目录选择文件，确认发送消息后作为附件交给模型。')}</p>
              <div class="chat-buttons"><button type="button" class="chat-primary" data-local-cloud>${tr('选择本机文件')}</button></div></div>`,
            onMount(root,close) {
              root.querySelector('[data-local-cloud]').onclick=()=>{close();$('[data-upload]').click();};
            },
          });
        case 'assets': {
          const {pickAssets} = await import('./media.js');
          const files = await pickAssets(ctx,{mode:'context'});
          if (isLive() && target?.id===session()?.id && files?.length) await compose({files});
          return;
        }
        case 'gallery':
          return ctx.open('gallery',{action:'pick',onPick(item) {
            if (item) ctx.emit('compose',{text:item.summary || (english()?'Refer to the Remix “'+item.name+'”.':'请参考 Remix「'+item.name+'」。'),attachments:item.attachments || []});
          }});
        case 'upload':return $('[data-upload]').click();
        case 'reference-cancel':return importing?.abort();
        case 'reference-prompt':{
          if(readOnly()||turn()||!draft.references.length)return;
          if(draft.text.trim()&&draft.text.trim()!==tr(STARTERS[1][1]))return;
          const ref=draft.references.find(r=>r.id===draft.referenceOptions?.primaryId)||draft.references[0];
          const kind=ref.kind==='video'?'视频关键帧和画面变化':ref.kind==='html'?'HTML 中的游戏逻辑和试玩画面':'图片中的布局、配色和交互线索';
          const onlyRead=draft.mode==='read'||draft.workMode==='plan';
          const start=ref.kind==='html'?'帮我复刻这个可玩广告。':'';
          placeInput(onlyRead?'请分析'+kind+'，列出核心玩法、状态转换、操作区域和需要确认的细节。先不要修改工程。':
            start+'请根据我提供的'+kind+'，在当前 Cocos 工程中实现可以实际操作的小游戏。尽量还原画面比例和操作反馈，补全开始、胜负、重试和下载，保留 SDK 埋点。请直接实现并编译，说明哪些玩法是推测的。',true);
          change();return;
        }
        case 'reference-paste':case 'reference-convert':{
          if(readOnly()||turn())return;
          const target=draft;
          const group=act==='reference-paste'?autoReferenceImages(draft):[target.uploads[+value]].filter(Boolean);
          if(!group.length)return;
          adding=true;renderComposer();
          try{await addReferences(target,group);}
          catch(e){if(e.name!=='AbortError')throw e}
          finally{adding=false;renderComposer();}
          if(act==='reference-paste'&&target===draft&&target.references.length)await editReferences(null);
          return;
        }
        case 'reference-edit':return await editReferences(null,value);
        case 'reference-view':if(t)return await editReferences(t,value,data.referencePane);return;
        case 'reference-remove':
          if(!readOnly()&&!turn()){
            setReferences(draft,draft.references.filter(r=>r.id!==value),draft.referenceOptions);
            change();
          }
          return;
        case 'upload-dir':return $('[data-upload-dir]').click();
        case 'remove-upload':draft.uploads.splice(+value,1);change(true);return;
        case 'preview-upload':return attachmentDialog(ctx,draft.uploads[+value]);
        case 'history-file':return attachmentDialog(ctx,t?.attachments?.[+value]);
        case 'dictate': if (!turn() && !readOnly()) return await recorder.start();return;
        case 'voice-cancel':return recorder.abort(true);
        case 'voice-stop':return recorder.finish();
        case 'voice-send':return recorder.finish(true);
      }
    } catch (err) {showFailure(err);}
  }

  listen(el,'click',e => {
    const command = e.target.closest('button[data-action]');
    if (command && !command.disabled) {
      if (command.type==='submit') return;
      e.preventDefault();
      void dispatch(command.dataset.action,command.dataset,command);
      return;
    }
    const link = e.target.closest('.chat-md a');
    if (link) {
      e.preventDefault();
      const href=link.getAttribute('href') || '';
      const target=fileLink(href);
      if (target) return ctx.emit('openFile',target);
      const url=externalURL(href);
      if (url) {
        void ctx.confirm(url.href,tr('在新标签页打开外部链接？')).then(ok=>{
          if (ok) window.open(url.href,'_blank','noopener,noreferrer');
        });
      }
    }
  });
  listen(composer,'submit',e=>{e.preventDefault();void submit();});
  listen(input,'compositionstart',()=>{ime=true;menu.close();suggestion.hide();});
  listen(input,'compositionend',()=>{ime=false;draft.text=input.value;change();menu.detect();});
  listen(input,'input',()=>{if (input.value.trim()) suggestion.dismiss();draft.text=input.value;resizeInput();change();if (!ime) menu.detect();});
  listen(input,'click',()=>{if (!ime) menu.detect();});
  listen(el,'keydown',e=>{
    if (ime || composing(e)) return;
    if (recorder.active && e.key==='Escape') {e.preventDefault();recorder.abort(true);return;}
    if (menu.key(e)) return;
    if (suggestion.key(e)) return;
    if (e.target===input && submitKey(e,short)) {
      e.preventDefault();
      if (!send.disabled && send.type==='submit') void submit();
    }
  });
  listen(input,'paste',e=>{
    if (recorder.active) {e.preventDefault();return;}
    if (e.clipboardData?.files?.length) {e.preventDefault();attach(e.clipboardData.files,true);return;}
    // Preserve a long pasted draft instead of silently dropping its tail at
    // the native maxlength boundary. A warning prevents sending it unedited.
    const pasted=e.clipboardData?.getData('text/plain');
    if (pasted && input.value.length+pasted.length-(input.selectionEnd-input.selectionStart)>LIMITS.text) {
      e.preventDefault();
      input.setRangeText(pasted,input.selectionStart,input.selectionEnd,'end');
      draft.text=input.value;resizeInput();change();menu.close();
    }
  });
  for (const upload of el.querySelectorAll('input[type=file]')) listen(upload,'change',()=>{
    attach(upload.files);upload.value='';
  });
  function hasFiles(e) {return Array.from(e.dataTransfer?.types || []).includes('Files');}
  listen(el,'dragenter',e=>{
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragging++;
    $('.chat-drop').hidden=false;
  });
  listen(el,'dragover',e=>{if (hasFiles(e)) {e.preventDefault();e.dataTransfer.dropEffect='copy';}});
  listen(el,'dragleave',()=>{dragging=Math.max(0,dragging-1);if (!dragging) $('.chat-drop').hidden=true;});
  listen(el,'drop',async e=>{
    dragging=0;$('.chat-drop').hidden=true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    const here=draft;
    try {
      const files=await droppedFiles(e.dataTransfer);
      if (isLive() && here===draft) attach(files);
    } catch (err) {if (here===draft) showFailure(err);}
  });
  listen(viewport,'scroll',()=>{
    follow=viewport.scrollHeight-viewport.scrollTop-viewport.clientHeight<100;
    latest.hidden=follow;
  },{passive:true});
  const observer = new ResizeObserver(entries=>{
    if (entries.some(x=>x.target===el)) {resizeInput();menu.position();}
    scheduleScroll();
  });
  observer.observe(el);
  observer.observe($('.chat-content'));
  on('agent',()=>{
    // A transport handshake alone does not confirm that the old task is live.
    // Keep the warning until a snapshot proves the same turn is still running.
    if (offlineTurn && turn()?.id===offlineTurn) offlineTurn='';
    render();
  });
  on('language',()=>{menu.close();render();});
  on('connection',ready=>{
    const active=turn();
    if (!ready && active?.status==='running' && !['plan','review'].includes(active.workMode)) offlineTurn=active.id;
    awaitingInitialState=false;disconnected=!ready;render();
  });
  on('state',render);
  on('layout',render);
  on('compose',compose);
  on('focusTurn',({sessionId,turnId,projectId:origin})=>{
    if(!isLive()||origin&&origin!==projectId||session()?.id!==sessionId)return;
    if(ctx.maximized)ctx.panels?.fold();
    follow=false;
    requestAnimationFrame(()=>{
      if(!isLive()||session()?.id!==sessionId)return;
      const article=[...viewport.querySelectorAll('.chat-turn')].find(row=>row.dataset.turn===turnId);
      if(!article)return notify('没有找到对应的历史消息。','error');
      for(const old of viewport.querySelectorAll('.is-focused'))old.classList.remove('is-focused');
      article.scrollIntoView({block:'start',behavior:'instant'});
      article.classList.add('is-focused');
      setTimeout(()=>article.classList.remove('is-focused'),3200);
    });
  });
  on('skillsChanged',menu.setSkills);
  on('fileChanged',menu.markChanged);
  render();
  return {destroy(){
    lifetime.abort();
    observer.disconnect();
    cancelAnimationFrame(scheduled);
    off.forEach(fn=>fn?.());
    sessions.destroy();
    for (const url of objectURLs.values()) URL.revokeObjectURL(url);
    objectURLs.clear();
    if (el.contains(input)) el.replaceChildren();
  }};
}
