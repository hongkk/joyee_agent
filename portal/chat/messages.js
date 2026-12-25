import {
  ACTIVE, STARTERS, STATUS, PERMISSIONS, EFFORT, iconButton, setHTML, formatDate,
  publicActivities, markdown, range, localURL, esc, bytes, niceTitle, elapsed,
} from './shared.js';
import { t as tr,english } from './locale.js';
import { failureAdvice } from './assist.js';
import { referenceCard } from '../reference/cards.js';

const activityIcons = {
  command:'terminal', commandExecution:'terminal', fileChange:'file-pen-line', file:'file-pen-line',
  checkpoint:'history', git:'git-branch', plan:'list-checks', build:'package', skills:'sparkles',
  mcpToolCall:'wrench', tool:'wrench', webSearch:'globe', search:'search', warning:'triangle-alert',
  error:'circle-alert', agent:'bot', message:'message-square', compaction:'shrink', subagent:'users',
};
const isImage = (item) => /^image\/(?:png|jpe?g|gif|webp)$/i.test(item.mime || '');
function flag(ctx, status) {
  if (status==='approval') return ctx.icon('circle-help',14);
  if (['running','queued','inProgress','building'].includes(status)) return '<span class="chat-rotor" aria-hidden="true"></span>';
  return ctx.icon(status === 'failed' ? 'circle-x' : status === 'cancelled' ? 'circle-stop' : 'check',13);
}

function historyContext(ctx, turn) {
  const files = (turn.files || []).map(f =>
    `<button type="button" data-action="open-file" title="${esc(f.path + range(f))}" data-path="${esc(f.path)}" data-line="${esc(f.startLine)}">${ctx.icon('file',13)}<span>${esc(f.path.split('/').pop()+range(f))}</span></button>`);
  const skills = (turn.skills || []).map(s => `<span>${ctx.icon('sparkles',13)}${esc(s.name || s.id || s)}</span>`);
  const conversations = (turn.conversationIds || []).map(id => {
    const session = ctx.agent?.sessions?.find(s => s.id === id);
    return `<button type="button" data-action="select" data-value="${esc(id)}" ${session?'':'disabled'}>${ctx.icon('messages-square',13)}<span>${esc(session ? niceTitle(session) : tr('已引用对话'))}</span></button>`;
  });
  return !files.length && !skills.length && !conversations.length ? '' :
    `<div class="chat-context-history" aria-label="${tr('本轮上下文')}">${[...files,...skills,...conversations].join('')}</div>`;
}
function userMessage(ctx, turn) {
  const history = historyContext(ctx,turn);
  const meta = [formatDate(turn.created,true), turn.model, EFFORT[turn.effort] || turn.effort,
    turn.workMode === 'plan' ? tr('计划模式') : turn.workMode === 'review' ? tr('代码审查') : tr(PERMISSIONS[turn.mode]?.[0] || '')].filter(Boolean).join(' · ');
  const attachments = (turn.attachments || []).map((f,index) => {
    const url = localURL(f.url);
    return `<button type="button" data-action="history-file" data-value="${index}" title="${esc(f.name)}" ${url?'':'disabled'}>
      ${url && isImage(f) ? `<img src="${esc(url)}" loading="lazy" alt="${esc(f.name)}">` : ctx.icon('file-text',17)}
      <span>${esc(f.name)}</span>${f.size?`<small>${bytes(f.size)}</small>`:''}</button>`;
  }).join('');
  return `<div class="chat-user" title="${esc(meta)}"><div class="chat-bubble">
      ${attachments?`<div class="chat-history-uploads">${attachments}</div>`:''}
      ${turn.references?.length?referenceCard(turn):''}
      ${turn.message?`<div class="chat-plain">${esc(turn.message)}</div>`:''}${history}
    </div>
    <div class="chat-user-actions">
      ${iconButton(ctx,'reuse','pencil','编辑并重新发送','',14)}
      ${iconButton(ctx,'copy-prompt','copy','复制消息','',14)}
    </div></div>`;
}

function execution(ctx,turn) {
  const events = publicActivities(turn);
  const running = ACTIVE.has(turn.status);
  const duration = elapsed(turn);
  const outcome = turn.status==='failed'?' · '+tr('未完成'):turn.status==='cancelled'?' · '+tr('已中断'):'';
  if (!events.length) return duration ? `<div class="chat-run"><div class="chat-duration">${esc(duration + outcome)}</div></div>` : '';
  const latest = events.findLast(a => ['inProgress','running'].includes(a.status)) || events.at(-1);
  const label = running ? latest.title : (duration || tr('查看处理过程')) + outcome;
  return `<details class="chat-run" data-fold="run" ${running?'open':''}>
    <summary aria-label="${esc(label)} · ${tr('展开或收起处理过程')}"><span class="chat-step-label">${running?flag(ctx,'running'):''}<span>${esc(label)}</span></span>
      ${running?`<span class="chat-count">${events.length}</span>`:''}${ctx.icon('chevron-right',13)}</summary>
    <div class="chat-run-steps">${events.map((a,i) => {
      const detail = typeof a.detail === 'string' ? a.detail.trim() : '';
      const title = `<span>${ctx.icon(activityIcons[a.type] || 'square-terminal',14)}<span>${esc(a.title)}</span></span>${flag(ctx,a.status)}`;
      return detail ? `<details class="chat-step" data-fold="a${esc(a.id || i)}" data-state="${esc(a.status)}">
        <summary>${title}${ctx.icon('chevron-down',12)}</summary><pre tabindex="0"><button type="button" data-action="copy-code" class="chat-copy-code">${tr('复制')}</button><code>${esc(detail)}</code></pre>
        </details>` : `<div class="chat-step" data-state="${esc(a.status)}"><div>${title}</div></div>`;
    }).join('')}</div></details>`;
}

function approval(ctx, a, proposed) {
  if (!a) return '';
  const questions = (a.questions || []).map((q,i) => `<fieldset data-question="${esc(q.id)}">
    <legend>${esc(q.header || '问题 ' + (i+1))}</legend><p>${esc(q.question)}</p>
    ${(q.options || []).map(o => `<label><input type="radio" name="answer-${i}" value="${esc(o.label)}">
      <span>${esc(o.label)}${o.description?`<small>${esc(o.description)}</small>`:''}</span></label>`).join('')}
    <textarea rows="2" maxlength="2000" aria-label="${esc(q.header || q.question)}" placeholder="${tr(q.options?.length?'或填写其他回答…':'输入你的回答…')}"></textarea>
    </fieldset>`).join('');
  return `<section class="chat-approval" role="group" data-id="${esc(a.id)}" aria-label="${tr('需要你的确认')}">
    <header>${ctx.icon(questions?'message-circle-question':'shield-question',17)}${esc(a.title || tr(questions?'需要你的回答':'需要你的确认'))}</header>
    ${a.detail && !proposed?.length && a.detail !== a.questions?.[0]?.question?`<div class="chat-plain">${esc(a.detail)}</div>`:''}${questions}
    ${proposed?.length ? `<div class="chat-proposed"><p>${tr('以下改动尚未写入工程。点击文件查看拟修改的内容。')}</p>${changes(ctx,{changes:proposed},true)}</div>`:''}
    <div class="chat-buttons"><button type="button" data-action="reject">${tr(questions?'取消':'拒绝')}</button>
    <button type="button" class="chat-primary" data-action="approve">${tr(questions?'提交回答':proposed?.length?'允许修改':'允许本轮访问')}</button></div></section>`;
}

function canOpen(change,before) {
  return change.status!==(before?'added':'deleted');
}
function changes(ctx, turn, before = !!(turn.undone || turn.undoneAt)) {
  const list = turn.changes || [];
  if (!list.length) return '';
  const sum = name => list.reduce((n,x) => n + Number(x[name] || 0),0);
  function file(f,i) {
    const p = f.path.lastIndexOf('/') + 1;
    return `<div class="chat-change">
       <button type="button" data-action="diff" data-value="${i}" title="查看 ${esc(f.path)} 的改动">
         ${ctx.icon('file-code-2',14)}<span><span class="chat-dir">${esc(f.path.slice(0,p))}</span>${esc(f.path.slice(p))}</span>
         ${f.status==='added'?`<small>${tr('新增')}</small>`:f.status==='deleted'?`<small>${tr('删除')}</small>`:''}
         ${f.binary?`<small>${tr('二进制')}</small>`:`<small class="chat-add">+${Number(f.added || 0)}</small><small class="chat-remove">−${Number(f.removed || 0)}</small>`}
       </button>${canOpen(f,before)?iconButton(ctx,'open-file','square-arrow-out-up-right','打开 ' + f.path, `data-path="${esc(f.path)}"`,13):''}</div>`;
  }
  return `<section class="chat-changes">
    <header>${ctx.icon('files',15)}${list.length} ${english()?'files changed':'个文件改动'} <span class="chat-add">+${sum('added')}</span>
      <span class="chat-remove">−${sum('removed')}</span></header>
    ${list.slice(0,5).map(file).join('')}
    ${list.length>5?`<details data-fold="more"><summary>${english()?(list.length-5)+' more files':'还有 '+(list.length-5)+' 个文件'} ${ctx.icon('chevron-down',13)}</summary>${list.slice(5).map((f,i)=>file(f,i+5)).join('')}</details>`:''}
  </section>`;
}

function gitReceipts(ctx, turn) {
  const en=english();
  const labels=en
    ? {committed:'Auto-committed', initialized:'Repository initialized', unchanged:'No Git changes', skipped:'Auto-commit skipped',
      unavailable:'Git unavailable', conflict:'Auto-commit blocked', failed:'Auto-commit failed'}
    : {committed:'已自动提交', initialized:'版本库已初始化', unchanged:'没有新的 Git 变更', skipped:'已跳过自动提交',
      unavailable:'Git 不可用', conflict:'自动提交有冲突', failed:'自动提交失败'};
  function receipt(git,undo) {
    if (!git?.status) return '';
    const issue=!['committed','initialized','unchanged'].includes(git.status);
    const id=/^[0-9a-f]{40}$/.test(git.id) ? git.id : '';
    const label=(undo?(en?'Undo · ':'撤销 · '):'')+(labels[git.status] || (en?'Git status unknown':'Git 状态未知'));
    const open=id?(en?'View commit':'查看提交'):(en?'Git history':'版本记录');
    const title=[git.title,git.message,id].filter(Boolean).join('\n');
    return `<div class="chat-git" data-kind="${undo?'undo':'turn'}" data-state="${esc(git.status)}">
      <button type="button" data-action="git-commit" data-value="${esc(id)}" title="${esc(title || open)}"
        aria-label="${esc([label,git.branch,open,id].filter(Boolean).join(' · '))}">
        ${ctx.icon(issue?'triangle-alert':undo?'undo-2':'git-commit-horizontal',15)}<strong>${esc(label)}</strong>
        ${git.branch?`<span>${esc(git.branch)}</span>`:''}
        <code>${id?esc(id.slice(0,8)):open}</code>${ctx.icon('chevron-right',13)}
      </button>
      ${issue&&git.message?`<p role="status">${esc(git.message)}</p>`:''}
    </div>`;
  }
  return receipt(turn.git,false)+receipt(turn.undoGit,true);
}

function playtest(ctx, t) {
  const p = t.playtest;
  if (!p) return '';
  const url = localURL(p.url);
  const cover = localURL(p.coverUrl);
  const title = tr(p.mode === 'dry-run' ? '试玩空跑' : '试玩录像');
  return `<div class="chat-playtest">
    <header>${ctx.icon('clapperboard',16)}${title}${p.durationMs?` · ${Math.round(p.durationMs/1000)} ${english()?'s':'秒'}`:''}</header>
    ${url && p.ok ? `<video controls preload="none" playsinline src="${esc(url)}" ${cover?`poster="${esc(cover)}"`:''}></video>`:''}
    <div>${p.steps?`${Number(p.steps.passed)}/${Number(p.steps.total)} ${english()?'steps':'步'} · `:''}${tr(p.endingReached?'已到达结算':'未到达结算')}</div>
    ${p.error?`<p role="alert">${esc(p.error)}</p>`:''}
    <div class="chat-buttons"><button type="button" data-action="view-playtest">${tr('在产物中查看')}</button>
      <button type="button" data-action="record-again" ${ACTIVE.has(t.status)?'disabled':''}>${tr('重新录制')}</button></div>
  </div>`;
}
function jobId(t) {
  return t.undone || t.undoneAt ? t.restoreJobId : t.jobId;
}
function auditResult(ctx,t) {
  const a=t.audit;
  if(!a||!Array.isArray(a.checks))return '';
  const en=english(), past=t.undone||t.undoneAt;
  const kind=a.kind==='level'?(en?'Level':'关卡'):(en?'Parameter':'参数');
  const label=en?(a.status==='passed'?'checks passed':a.status==='failed'?'checks failed':'checks unavailable'):
    (a.status==='passed'?'校验通过':a.status==='failed'?'校验未通过':'暂无法校验');
  const status=past?'previous':a.status==='passed'?'passed':a.status==='failed'?'failed':'unavailable';
  const rows=a.checks.map(c=>`<li>${ctx.icon(c.ok?'circle-check':'circle-alert',14)}
    <span><b>${esc(c.name)}</b> ${esc(c.detail)}</span></li>`).join('');
  const version=a.sourceHash?`<code title="${esc(a.sourceHash)}">${esc(a.sourceHash.slice(0,12))}</code>`:'';
  const boundary=en?'Checks saved data only. Confirm gameplay in the preview.':'检查范围为该回合结束时已保存的数据。实际玩法请在预览中确认。';
  return `<details class="chat-audit" data-fold="audit" data-state="${status}" ${!past&&a.status!=='passed'?'open':''}>
    <summary>${ctx.icon('list-checks',15)}<strong>${past?(en?'Reverted · ':'已撤销 · '):''}${kind}${en?' ':''}${label}</strong>
      ${version}${ctx.icon('chevron-down',14)}</summary>
    <p>${esc(a.summary)}</p>${rows?`<ul>${rows}</ul>`:''}<small>${boundary}</small>
  </details>`;
}
function result(ctx,t) {
  const advice=t.status==='failed' && failureAdvice(t.error);
  const id=jobId(t);
  const job = (ctx.jobs || []).find(j => j.id === id);
  const preview = id && ctx.project?.previewId === id && job?.status!=='failed';
  const stale = preview && job?.sourceHash && ctx.project.sourceHash && job.sourceHash!==ctx.project.sourceHash;
  const restored = !!id && id===t.restoreJobId;
  const jobLine = !id ? '' : `<button type="button" class="chat-job" data-action="${preview?'preview':'job'}" data-value="${esc(id)}" title="${esc(id)}">
    ${ctx.icon(preview?'play':'package',15)}<span>${restored?tr('检查点恢复')+' · ':''}${esc(job?.stage || tr('查看构建'))} · ${esc(id)}</span>${stale?(english()?'Play earlier build':'试玩旧版'):preview?tr('试玩'):ctx.icon('chevron-right',14)}</button>`;
  const failure=job?.status==='failed'&&(ctx.jobs[0]?.id===id?
    '最新编译失败。'+(ctx.project?.previewId?'作品区仍显示此前的可用预览。':'当前尚无可用预览。'):'本轮编译失败，可在构建记录中查看日志。');
  return `${jobLine}${failure?`<p class="chat-warning">${failure}</p>`:''}
    ${auditResult(ctx,t)}
    ${t.warning ? `<div role="status" class="chat-warning">${ctx.icon('triangle-alert',16)}<span>${esc(t.warning)}</span></div>`:''}
    ${t.error ? `<div role="alert" class="chat-failure">${ctx.icon('circle-alert',16)}
      <div>${advice ? `<strong>${tr('这次任务遇到了问题。')}</strong><p>${esc(advice)}</p>
        <details data-fold="cause"><summary>${tr('查看问题详情')}</summary><p>${esc(t.error)}</p></details>` : esc(t.error)}</div></div>`:''}
    ${t.status === 'cancelled' ? `<p class="chat-muted">${tr('执行已中断')}</p>` : ''}
    ${ACTIVE.has(t.status)?`<div class="chat-live" role="status">${flag(ctx,t.status)}${esc(tr(STATUS[t.status]))}</div>`:''}`;
}
function actions(ctx,t,vote) {
  if (ACTIVE.has(t.status)) return '';
  const canRetry = ['cancelled','failed'].includes(t.status);
  return `<div class="chat-reply-actions" aria-label="${tr('回复操作')}">
    ${t.answer ? iconButton(ctx,'copy-answer','copy','复制','',14) +
      iconButton(ctx,'vote-up','thumbs-up','有帮助',`aria-pressed="${vote==='up'}"`,14) +
      iconButton(ctx,'vote-down','thumbs-down','没有帮助',`aria-pressed="${vote==='down'}"`,14) +
      iconButton(ctx,'fork','git-fork','从这里创建新会话','',14) : ''}
    ${iconButton(ctx,'turn-info','info','回合信息','',14)}
    ${canRetry?`<button type="button" data-action="retry">${ctx.icon('rotate-ccw',13)}${tr('重试')}</button>`:
      iconButton(ctx,'retry','rotate-ccw','重试','',14)}
    ${t.workMode === 'plan' && t.status==='completed' ? `<button type="button" data-action="execute-plan">${ctx.icon('play',13)}${tr('执行计划')}</button>` : ''}
    ${t.checkpointId && !t.undone && !t.undoneAt && (t.changes?.length || t.status!=='completed') ?
      `<button type="button" data-action="undo">${ctx.icon('undo-2',14)}${tr('撤销')}</button>` : ''}
    ${t.undone || t.undoneAt ? `<span class="chat-muted">${tr('已恢复检查点')}</span>` : ''}
    ${t.ended ? `<time title="${esc(formatDate(t.ended,true))}">${esc(formatDate(t.ended))}</time>`:''}
  </div>`;
}

export function timeline(el, ctx, store) {
  const records = new Map();
  let sessionId, previousWelcome;
  function reset() { records.clear(); el.replaceChildren(); previousWelcome = null; }
  function questionDraft(rec,t) {
    const a=t.status==='approval' && t.approval;
    const next=a?.questions?.length && !a.questions.some(q=>q.isSecret) ?
      ['playcraft:question',ctx.project.id,t.id,a.id].join(':') : '';
    if (rec.question && rec.question!==next) {
      try {sessionStorage.removeItem(rec.question);} catch {}
    }
    rec.question=next;
    const panel=rec.parts.approval;
    if (!next) {panel.oninput=null;return;}
    const fields=Array.from(panel.querySelectorAll('[data-question]'));
    try {
      const saved=JSON.parse(sessionStorage.getItem(next) || '[]');
      for (const field of fields) {
        const old=saved.find(x=>x.id===field.dataset.question);
        if (!old) continue;
        field.querySelector('textarea').value=old.text || '';
        for (const choice of field.querySelectorAll('input')) choice.checked=choice.value===old.choice;
      }
    } catch {}
    // Unsent text is private to this tab. Never restore an approval click.
    panel.oninput=()=>{
      const drafts=fields.map(field=>({id:field.dataset.question,text:field.querySelector('textarea').value,
        choice:field.querySelector('input:checked')?.value}));
      try {sessionStorage.setItem(next,JSON.stringify(drafts));} catch {}
    };
  }
  function makeArticle(t) {
    const node = document.createElement('article');
    node.className = 'chat-turn';
    node.dataset.turn = t.id;
    const parts = {};
    for (const name of ['user','process','supplements','reply','changes','git','playtest','result','approval','actions']) {
      const slot = document.createElement('div');
      slot.className = 'chat-slot-' + name;
      if (name === 'reply') slot.classList.add('chat-md');
      parts[name] = slot;
      node.append(slot);
    }
    el.append(node);
    const record = {node, parts, open:new Map()};
    records.set(t.id,record);
    return record;
  }
  function update(t) {
    const rec = records.get(t.id) || makeArticle(t);
    const p = rec.parts;
    const vote = store.read('vote:' + t.id,'');
    const job = (ctx.jobs || []).find(j => j.id === jobId(t));
    const titles = t.conversationIds?.map(id=>ctx.agent?.sessions.find(s=>s.id===id)?.title);
    const stamp = JSON.stringify([t,vote,job?.stage,job?.status,ctx.jobs?.[0]?.id,ctx.project?.previewId,ctx.project?.sourceHash,english(),titles]);
    if (rec.stamp === stamp) return;
    rec.stamp = stamp;
    rec.node.dataset.status = t.status;
    for (const detail of rec.node.querySelectorAll('details[data-fold]')) {
      if (detail.open !== detail.__initial || rec.open.has(detail.dataset.fold)) rec.open.set(detail.dataset.fold,detail.open);
    }
    const scroll = Array.from(p.process.querySelectorAll('details[data-fold] pre')).map(pre => ({
      top:pre.scrollTop, left:pre.scrollLeft, follow:pre.scrollHeight-pre.clientHeight-pre.scrollTop<30,
    }));
    setHTML(p.user,userMessage(ctx,t));
    const changed = setHTML(p.process,execution(ctx,t));
    setHTML(p.supplements,(t.supplements || []).map(v =>
      `<div class="chat-user"><div class="chat-bubble"><small>${tr('执行中补充')}</small><div class="chat-plain">${esc(typeof v === 'string'?v:v.message)}</div></div></div>`).join(''));
    if (rec.answer !== t.answer) {
      rec.answer = t.answer;
      setHTML(p.reply,t.answer ? markdown(t.answer) : '');
    }
    setHTML(p.changes,changes(ctx,t));
    setHTML(p.git,gitReceipts(ctx,t));
    setHTML(p.playtest,playtest(ctx,t));
    setHTML(p.result,result(ctx,t));
    if (setHTML(p.approval,approval(ctx,t.status === 'approval' ? t.approval : null,t.proposedChanges))) questionDraft(rec,t);
    setHTML(p.actions,actions(ctx,t,vote));
    for (const detail of rec.node.querySelectorAll('details[data-fold]')) {
      detail.__initial ??= detail.open;
      if (rec.open.has(detail.dataset.fold)) detail.open = rec.open.get(detail.dataset.fold);
    }
    if (changed) p.process.querySelectorAll('details[data-fold] pre').forEach((pre,index) => {
      const state = scroll[index];
      if (!state) return;
      pre.scrollTop = state.follow ? pre.scrollHeight : state.top;
      pre.scrollLeft = state.left;
    });
  }
  function render(session, loading) {
    if (sessionId !== session?.id) { reset(); sessionId = session?.id; }
    const turns = session?.turns || [];
    el.classList.toggle('is-empty', !turns.length);
    if (!turns.length) {
      const welcome = loading ? `<div class="chat-live" role="status"><span class="chat-rotor"></span>${tr('正在连接对话…')}</div>` :
        `<div class="chat-welcome"><div>${ctx.icon('sparkles',25)}</div><h1>${tr('今天想做点什么？')}</h1>
        <p>${tr('描述你想制作的内容，Playcraft Agent 会在这个项目中开始工作。')}</p>
        <div class="chat-starters">${STARTERS.map(([name],i) => `<button type="button" data-action="starter" data-value="${i}">${esc(tr(name))}</button>`).join('')}</div>
        <div class="chat-quick-context">
          <button type="button" data-action="menu" data-value="files"><kbd>@</kbd>${tr('工程文件')}</button>
          <button type="button" data-action="menu" data-value="skills"><kbd>/</kbd>${tr('Skills 技能')}</button>
        </div></div>`;
      if (previousWelcome !== welcome) { reset(); previousWelcome = welcome; el.innerHTML = welcome; }
      return;
    }
    if (previousWelcome) reset();
    const ids = new Set(turns.map(t => t.id));
    for (const [id,rec] of records) if (!ids.has(id)) { rec.node.remove(); records.delete(id); }
    turns.forEach((t,index) => {
      update(t);
      const node = records.get(t.id).node;
      if (el.children[index] !== node) el.insertBefore(node,el.children[index] || null);
    });
  }
  return {render, reset};
}

export function showDiff(ctx, item, pending = false, restored = false) {
  const data = typeof item.diff === 'string' ? item.diff : '';
  const body = data ? data.split('\n').map(line => {
    const style = line.startsWith('@@') ? 'range' : /^[+](?![+]{2})/.test(line) ? 'add' : /^-(?!-{2})/.test(line) ? 'del' : 'neutral';
    return `<span class="chat-line-${style}">${esc(line) || ' '}</span>`;
  }).join('') : esc(tr(item.binary ? '这是二进制文件，无法按行显示改动。' : '此文件没有可用的逐行差异。'));
  ctx.modal({title:english()?(pending?'Proposed changes to ':'Changes to ')+item.path:'查看 ' + item.path + (pending?' 的拟议改动':' 的改动'),width:850,
    html:`<div class="pc-chat-dialog"><p>${tr(pending?'尚未应用，批准后将写入文件。':'与这一轮开始前的版本相比，')}${tr('绿色为新增，红色为删除。')}</p>
    <pre class="chat-diff" tabindex="0">${body}</pre>
    <div class="chat-buttons">${canOpen(item,pending || restored)?`<button type="button" data-open>${tr('打开文件')}</button>`:''}
    <button type="button" class="chat-primary" data-git>${tr('查看当前更改')}</button></div></div>`,
    onMount(root,close) {
      root.querySelector('[data-open]')?.addEventListener('click',()=>{close();ctx.emit('openFile',{path:item.path});});
      root.querySelector('[data-git]').onclick = () => {close(); ctx.open('git');};
    },
  });
}
