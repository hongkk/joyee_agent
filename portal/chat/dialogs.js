import { bytes, esc, formatDate, niceTitle, localURL, downloadBlob, setHTML, STATUS, PERMISSIONS, EFFORT } from './shared.js';
import { localFailure } from './assist.js';
import { imageName } from './drafts.js';
import { t,english } from './locale.js';

export function messageBox(ctx, title, text) {
  ctx.modal({title:t(title),html:`<div class="pc-chat-dialog"><p>${esc(t(text))}</p>
    <div class="chat-buttons"><button type="button" class="chat-primary" data-close>${t('知道了')}</button></div></div>`,
    onMount(el,close){el.querySelector('[data-close]').onclick=close;}});
}
export function sessionInfo(ctx, session, selected) {
  if (!session) return;
  const turn = selected || session.turns.at(-1);
  const usage = turn?.tokenUsage;
  const summary = [
    ['项目',ctx.project?.name],['对话',niceTitle(session)],['创建时间',formatDate(session.created,true)],
    ['上次更新',formatDate(session.updated,true)],['消息回合',session.turns.length],
    ['执行状态',t(STATUS[turn?.status] || '')],['模型',turn?.model],['思考强度',t(EFFORT[turn?.effort] || turn?.effort || '')],
    ['执行权限',t(PERMISSIONS[turn?.mode]?.[0] || '')],['输入 Token',usage?.inputTokens],['输出 Token',usage?.outputTokens],
    ['总 Token',usage?.totalTokens],['上下文用量',turn?.contextTokens],['上下文窗口',turn?.contextWindow],
    ['本轮构建',turn?.jobId],['恢复构建',turn?.restoreJobId],['Codex CLI',ctx.agent?.cli?.version],
  ];
  const identifiers=[
    ['工程 ID',ctx.project?.id],['会话 ID',session.id],['回合 ID',turn?.id],['请求 ID',turn?.requestId],
    ['Codex 线程',turn?.threadId || (!selected && session.threadId) || ''],
    ['Codex 回合',turn?.codexTurnIds?.join(' · ')],['构建记录',turn?.jobIds?.join(' · ')],
    ['检查点',turn?.checkpointId],
  ];
  const rows=data=>data.filter(([,val]) => val != null && val !== '').map(([label,value]) =>
    `<dt>${esc(t(label))}</dt><dd>${esc(value)}</dd>`).join('');
  ctx.modal({title:t(selected?'回合信息':'对话信息'),html:`<div class="pc-chat-dialog">
      <dl>${rows(summary)}</dl>
      <details class="chat-related"><summary>${t('关联标识')}</summary><dl>${rows(identifiers)}</dl></details>
      <p>${t('对话保存在本机。Codex CLI 仍可能通过网络使用已登录账号的模型和额度。')}</p></div>`});
}
export function renameSession(ctx,session,rename) {
  if (!session) return;
  ctx.modal({title:t('重命名会话'),width:425,
    html:`<form class="pc-chat-dialog"><input type="text" maxlength="100" required aria-label="${t('会话名称')}" value="${esc(niceTitle(session))}">
      <div class="chat-buttons"><button type="button" data-cancel>${t('取消')}</button><button type="submit" class="chat-primary">${t('保存')}</button></div></form>`,
    onMount(root,close){
      const input = root.querySelector('input');
      root.querySelector('[data-cancel]').onclick=close;
      root.querySelector('form').onsubmit=e => {
        e.preventDefault();
        const value = input.value.trim();
        if (!value) return ctx.toast(t('请输入会话名称。'),'error');
        close();rename(value);
      };
      input.focus();input.select();
    },
  });
}

// The server supplies a local excerpt. Display the full text verbatim, even
// when the chat being summarized contains HTML or Markdown.
export function summaryDialog(ctx,signal,state,uncompact) {
  let view;
  function refresh() {
    if (!view) return;
    const {session,offline,locked,running}=state();
    if (signal.aborted || !session?.compacted || session.id!==view.id || view.en!==english()) return view.close();
    const content=session.summary || t('此会话暂时没有可显示的摘要。');
    if (view.text.textContent!==content) view.text.textContent=content;
    const reason=offline?'连接断开，重新校验会话后可解除压缩。':locked==='uncompact'?'正在解除压缩…':
      running?'请等本轮结束后再解除压缩。':'';
    view.status.textContent=t(reason) || view.error || '';
    view.status.hidden=!view.status.textContent;
    view.action.disabled=!!(offline || locked || running);
  }
  function open() {
    const session=state().session;
    if (!session?.compacted || view || signal.aborted) return;
    ctx.modal({title:t('会话摘要'),width:620,html:`<div class="pc-chat-dialog chat-summary">
      <p>${t('这是本机生成的聊天节选，原始聊天记录已完整保留。')}</p>
      <pre tabindex="0" aria-label="${t('本机节选')}"></pre>
      <p>${t('解除压缩后，新回合将按最近的历史窗口传入消息，不再附加这份摘要。此操作不会删除聊天或改动项目文件。')}</p>
      <small role="status" hidden></small>
      <div class="chat-buttons"><button type="button" data-dismiss>${t('返回')}</button>
        <button type="button" data-uncompact class="chat-primary">${t('解除压缩')}</button>
      </div></div>`,
      onMount(el,close){
        const action=el.querySelector('[data-uncompact]');
        const local=view={id:session.id,en:english(),close,action,text:el.querySelector('pre'),status:el.querySelector('[role=status]')};
        el.querySelector('[data-dismiss]').onclick=close;
        action.onclick=async()=>{
          refresh();
          if (view!==local || action.disabled || !el.isConnected) return;
          local.error='';
          const {result,error}=await uncompact(local.id);
          if (view===local && !result && !state().offline) {
            local.error=error || t('解除压缩失败，请检查连接后重试。');
            refresh();
          }
        };
        refresh();
      },
      onClose(){view=null;},
    });
  }
  signal.addEventListener('abort',()=>view?.close(),{once:true});
  return {open,refresh};
}

export async function reviewDialog(ctx, session, submit, signal) {
  const previous = session?.turns?.findLast(t=>t.changes?.length && !t.undone);
  let status;
  try { status=await ctx.request(ctx.api('workfiles/git/status')); }
  catch (err) { status={error:err.message}; }
  if (signal.aborted) return;
  const ready = status.available !== false && status.initialized;
  const unavailable = status.error || t('当前工程没有 Git 基线。请先在版本面板初始化本地版本库，此后才能审查未提交的变更。');
  const branches = ready ? status.branches || [] : [];
  const hasBase = !!branches.length;
  ctx.modal({title:t('审查工程改动'),width:490,
    html:`<form class="pc-chat-dialog">
      <p>${t('选择改动范围后，Agent 将以只读权限审查差异。最多发送 44,000 字的补丁内容。')}</p>
      ${!ready?`<p>${esc(unavailable)}</p>`:''}
      <label><input type="radio" name="review" value="working" ${ready?'checked':'disabled'}>${t('未提交的变更')}</label>
      <label><input type="radio" name="review" value="branch" ${hasBase?'':'disabled'}>${t('对比分支')}</label>
      <select aria-label="${t('基准分支')}" disabled>
        ${branches.map(b=>`<option value="${esc(b)}">${esc(b)}</option>`).join('')}
      </select>
      ${previous?`<label><input type="radio" name="review" value="last" ${ready?'':'checked'}>${t('本会话最近一次改动')} · ${previous.changes.length} ${english()?'files':'个文件'}</label>`:''}
      <p role="alert" hidden></p>
      <div class="chat-buttons">
        ${ready?'':`<button type="button" data-git>${t('打开版本面板')}</button>`}
        <button type="button" data-cancel>${t('取消')}</button><button type="submit" class="chat-primary" ${ready||previous?'':'disabled'}>${t('开始审查')}</button>
      </div>
    </form>`,
    onMount(root,close) {
      const form = root.querySelector('form');
      const base = form.querySelector('select');
      const branch = form.querySelector('[value=branch]');
      const alert = form.querySelector('[role=alert]');
      const button = form.querySelector('[type=submit]');
      form.onchange=()=>{base.disabled=!branch.checked;alert.hidden=true;};
      form.querySelector('[data-cancel]').onclick=close;
      const git = form.querySelector('[data-git]');
      if (git) git.onclick=()=>{close();ctx.open('git');};
      form.onsubmit=async e=>{
        e.preventDefault();
        if (button.disabled) return;
        button.disabled=true;
        alert.hidden=true;
        try {
          const kind=form.querySelector('[name=review]:checked')?.value;
          const label=kind==='last'?'本会话最近一次改动':kind==='branch'?'相对于基准分支「'+base.value+'」的改动':'未提交的变更';
          const range=kind==='branch'?base.value:'HEAD';
          const data=kind==='last' ? {
            diff:previous.changes.map(f=>'文件 '+f.path+'\n'+(f.diff || '无法逐行展示')).join('\n\n'),
          } : await ctx.request(ctx.api('workfiles/git/diff?base='+encodeURIComponent(range)));
          if (signal.aborted || !form.isConnected) return;
          if (!data.diff?.trim()) throw new Error(t('这个范围内没有可审查的改动。'));
          const truncated=data.truncated || data.diff.length>44000;
          const hint=truncated?'附件中的差异已截断。请明确可覆盖的范围，必要时再读取工程文件。':'';
          const prompt=english() ? 'Review '+(kind==='last'?'the latest changes from this chat':kind==='branch'?'changes relative to the branch '+base.value:'uncommitted changes')+'. List findings by severity, with file names and line numbers.'+(truncated?' The attached patch is truncated. Explain your coverage and read project files when necessary.':'') : '请审查当前工程中'+label+'，按严重程度列出问题及文件行号。'+hint;
          const file=new File([data.diff.slice(0,44000)],'review-diff.txt',{type:'text/plain'});
          close();
          await submit(prompt,file);
        } catch (err) {alert.textContent=err.message;alert.hidden=false;}
        finally {button.disabled=false;}
      };
    },
  });
}
export function shortcuts(ctx,value,save) {
  ctx.modal({title:t('发送快捷键'),width:405,html:`<div class="pc-chat-dialog">
    <label><input type="radio" name="submit-chord" value="enter" ${value==='enter'?'checked':''}>${t('Enter 发送 · Shift + Enter 换行')}</label>
    <label><input type="radio" name="submit-chord" value="mod-enter" ${value==='mod-enter'?'checked':''}>${t('Ctrl / ⌘ + Enter 发送 · Enter 换行')}</label>
    <p>${t('@ 引用文件或对话，/ 选择指令或技能。')}</p><p>${t('Ctrl / ⌘ + K 搜索聊天。Tab 接受建议，Esc 关闭。')}</p></div>`,
    onMount(root,close){root.querySelectorAll('input').forEach(input => input.onchange=() => {save(input.value);close();});}});
}

export function attachmentDialog(ctx,file) {
  if (!file) return;
  const object = file instanceof File;
  const source = object ? URL.createObjectURL(file) : localURL(file.url);
  if (!source) return ctx.toast(t('此附件没有可用的本地地址。'),'error');
  const image = object ? imageName(file.name) : /^image\/(?:png|gif|jpeg|webp)$/.test(file.mime);
  ctx.modal({
    title:file.name,width:720,
    html:`<div class="pc-chat-dialog"><div class="chat-open-file">${image?`<img class="chat-preview-image" src="${esc(source)}" alt="${esc(file.name)}">`:t('正在读取…')}</div>
      <div class="chat-buttons"><small>${bytes(file.size || 0)}</small>
      <a href="${esc(source)}" download="${esc(file.name)}">${t('下载附件')}</a></div></div>`,
    onMount(root){
      if (object) {
        const observer = new MutationObserver(() => {
          if (!root.isConnected) {observer.disconnect();URL.revokeObjectURL(source);}
        });
        observer.observe(document.body,{childList:true,subtree:true});
      }
      if (!image) {
        const holder = root.querySelector('.chat-open-file');
        (object ? file.slice(0,256*1024).text() : fetch(source,{redirect:'error'}).then(res => {
          if (!res.ok) throw new Error(t('附件无法加载。'));
          return res.text();
        })).then(text => setHTML(holder,
          `<pre class="chat-preview-code" tabindex="0">${esc(text.slice(0,256*1024))}</pre>${file.size>256*1024?`<p>${t('仅显示前 256 KB。')}</p>`:''}`))
          .catch(err => holder.textContent=err.message);
      }
    },
  });
}

export function projectDownload(ctx,session,downloadSession) {
  const zip=localURL(ctx.api('source.zip'));
  const {id,name}=ctx.project;
  const label=english()?'Download files from the current directory ('+name+').':'下载当前目录「'+name+'」中的文件。';
  const icon=ctx.icon('download',15);
  ctx.modal({
    title:t('下载当前目录'),width:536,
    html:`<div class="pc-chat-dialog chat-download">
      <p>${esc(label)}</p>
      <section>
        <h3>${t('直接下载')}</h3>
        <p>${t('将当前已保存的工程文件与资源打包为 ZIP，包含尚未提交的修改，排除依赖、Git 元数据、缓存、会话和常见凭证文件。')}</p>
        <small>${t('请先保存当前编辑器中的修改，下载时才能包含这些内容。')}</small>
        <div role="alert" hidden></div>
        <div class="chat-buttons">
          ${session?.turns?.length?`<button type="button" data-session-download>${t('下载对话记录')}</button>`:''}
          <a href="${esc(zip)}" download aria-label="${t('下载源码包')}">${icon}${t('下载 ZIP')}</a>
        </div>
      </section>
      <details class="chat-related">
        <summary>${t('使用 PlayCraft 命令行')}</summary>
        <p>${t('本地版未连接 PlayCraft 云端目录，无法克隆或推回云端。你可以直接打开本机工程文件，或在版本面板查看和提交改动。')}</p>
        <div class="chat-buttons">
          <button type="button" data-page="files">${t('工程文件')}</button>
          <button type="button" data-page="git">${t('打开版本面板')}</button>
        </div>
      </details></div>`,
    onMount(root,close){
      const sessionButton=root.querySelector('[data-session-download]');
      if (sessionButton) sessionButton.onclick=()=>{close();downloadSession(session);};
      root.querySelectorAll('[data-page]').forEach(button=>button.onclick=()=>{close();ctx.open(button.dataset.page);});
      const link=root.querySelector('a[download]');
      const problem=root.querySelector('.chat-download [role=alert]');
      link.onclick=async e=>{
        e.preventDefault();
        if (link.getAttribute('aria-busy')==='true') return;
        problem.hidden=true;
        link.setAttribute('aria-busy','true');
        link.innerHTML=`<i class="chat-rotor"></i>${t('正在打包…')}`;
        try {
          if (!zip) throw new Error(t('无法下载工程压缩包，请重试。'));
          const res=await fetch(zip,{redirect:'error',cache:'no-store'});
          if (!res.ok) {
            const payload=await res.json().catch(()=>({}));
            throw new Error(payload.error || t('无法下载工程压缩包，请重试。'));
          }
          const body=await res.blob();
          const header=new Uint8Array(await body.slice(0,2).arrayBuffer());
          if (header[0]!==80 || header[1]!==75 || body.size<22) throw new Error(t('无法下载工程压缩包，请重试。'));
          downloadBlob('cocos-'+id+'.zip',body);
        } catch (err) {
          const message=localFailure(err);
          if (!root.isConnected) ctx.toast(message,'error');
          else {problem.textContent=message;problem.hidden=false;}
        } finally {
          link.setAttribute('aria-busy','false');
          link.innerHTML=icon+t(problem.hidden?'下载 ZIP':'重试');
        }
      };
    },
  });
}

