import { english,t } from './locale.js';
import { esc,activeTurn,composing,setHTML } from './shared.js';

// Browser-only suggestions are deliberate, visible shortcuts. They do not
// consume model quota, send a message or grant permission on acceptance.
export function promptHint(host,input,ctx,signal,accept) {
  let current=null,dismissed=null;
  const hide=()=>{
    current=null;host.hidden=true;input.removeAttribute('aria-describedby');
    if (input.dataset.prompt) input.placeholder=input.dataset.prompt;
  };
  function dismiss() {
    if (current) dismissed=current.turnId;
    hide();
  }
  function choose() {
    if (!current || input.disabled || input.value.trim()) return;
    const item=current;
    dismiss();
    accept(item.text,item.mode);
  }
  function render(session,draft,blocked) {
    const last=session?.turns?.at(-1);
    if (!last || last.status!=='completed' || last.undone || last.inherited ||
        blocked || activeTurn(session) || last.id===dismissed || draft.text.trim() ||
        draft.uploads.length || draft.files.length || draft.skills.length || draft.conversations.length) {
      hide();return false;
    }
    let text=last.suggestions?.find?.(s=>typeof s==='string' && s.trim() && s.length<=420)?.trim();
    let mode='';
    const supplied=!!text;
    if (!text && last.workMode==='plan' && last.answer) {
      text=t('请根据刚才的计划执行，并验证修改结果。');mode='execute';
    } else if (!text && last.changes?.length) {
      text=t('请复核刚才的改动，说明如何试玩验证，先不要继续修改。');
    } else if (!text && last.playtest?.url) {
      text=t('请总结本次试玩结果，并指出仍需验证的操作。');
    }
    if (!text) {hide();return false;}
    current={turnId:last.id,text,mode};
    const source=t(supplied?'猜你想问':'本机建议');
    const help=t('按 Tab 接受，Esc 关闭');
    setHTML(host,`<span>${ctx.icon('sparkles',16)}${esc(source)}</span>
      <button type="button" tabindex="-1" data-suggest title="${esc(text)}">${esc(text)}</button>
      <kbd title="${esc(help)}">⇥ Tab</kbd><button type="button" tabindex="-1" data-dismiss aria-label="${t('关闭预测')}">${ctx.icon('x',13)}</button>`);
    host.hidden=false;
    input.placeholder='';
    input.setAttribute('aria-describedby',host.id);
    return true;
  }
  host.addEventListener('mousedown',e=>e.preventDefault(),{signal});
  host.addEventListener('click',e=>{
    if (e.target.closest('[data-suggest]')) choose();
    if (e.target.closest('[data-dismiss]')) {dismiss();input.focus({preventScroll:true});}
  },{signal});
  function key(e) {
    if (!current || composing(e) || e.target!==input || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key==='Escape') {e.preventDefault();dismiss();return true;}
    if (e.key==='Tab' && !input.value.trim()) {e.preventDefault();choose();return true;}
    return false;
  }
  return {key,render,hide,dismiss};
}

export function usageHint(turn) {
  const used=turn?.contextTokens;
  const total=turn?.contextWindow;
  if (!Number.isFinite(used) || !(total>0)) return null;
  const percent=Math.min(100,Math.max(0,Math.round(100*used/total)));
  const format=value=>value.toLocaleString(english()?'en-US':'zh-CN');
  const remaining=Math.max(0,total-used);
  const rows=[[t('已用总量'),format(used)],[t('上下文上限'),format(total)],[t('剩余'),format(remaining)]];
  return {percent,html:`<strong>${t('上下文使用量')} · ${percent}%</strong>
    <progress max="100" value="${percent}"></progress>
    <dl>${rows.map(([label,count])=>`<dt>${label}</dt><dd>${count}</dd>`).join('')}</dl>
    ${percent>=85?`<p>${t('上下文即将用尽，建议总结或压缩历史会话。')}</p>`:''}`};
}

// Portals are positioned in viewport coordinates so the near-edge header
// controls can show their hint outside a clipped, resizable workspace.
export function toolbarHints(el,ctx,signal) {
  let target,timer,originalTitle='';
  const hint=document.createElement('div');
  hint.id='chat-control-hint';hint.className='chat-control-hint';
  hint.hidden=true;
  hint.setAttribute('role','tooltip');
  document.body.append(hint);
  function close() {
    clearTimeout(timer);
    if (target?.getAttribute('aria-describedby')===hint.id) target.removeAttribute('aria-describedby');
    if (originalTitle && target?.isConnected && !target.hasAttribute('title')) target.title=originalTitle;
    target=null;originalTitle='';hint.hidden=true;
  }
  function reveal(button) {
    if (signal.aborted || !button.isConnected || button.disabled || button.getAttribute('aria-expanded')==='true' || target!==button) return;
    const usage=button.matches('.chat-usage') && usageHint(ctx.agent?.sessions.find(s=>s.id===ctx.agent.currentId)?.turns.findLast(t=>t.tokenUsage));
    hint.classList.toggle('chat-control-usage',!!usage);
    hint.innerHTML=usage?usage.html:esc(button.title || button.getAttribute('aria-label'));
    if (!hint.innerHTML) return;
    originalTitle=button.title;
    button.removeAttribute('title');
    button.setAttribute('aria-describedby',hint.id);
    const b=button.getBoundingClientRect();
    hint.hidden=false;
    const {width,height}=hint.getBoundingClientRect();
    const left=Math.min(innerWidth-width-8,Math.max(8,b.left+(b.width-width)/2));
    const top=b.bottom+height+16<=innerHeight && !button.closest('.chat-footer') ?
      b.bottom+8 : Math.max(8,b.top-height-8);
    hint.style.left=Math.round(left)+'px';
    hint.style.top=Math.round(top)+'px';
  }
  function enter(e) {
    if (e.pointerType==='touch') return;
    const button=e.target.closest('button[title]');
    if (!button || target===button || !button.closest('.chat-header,.chat-footer,.chat-session-tools,.chat-user-actions,.chat-reply-actions')) return;
    close();target=button;
    timer=setTimeout(()=>reveal(button),e.type==='focusin'?180:340);
  }
  function leave(e) {if (target && !target.contains(e.relatedTarget)) close();}
  for(const node of [el,ctx.sessionEl].filter(Boolean)) {
    for (const name of ['pointerover','focusin']) node.addEventListener(name,enter,{signal});
    for (const name of ['pointerout','focusout']) node.addEventListener(name,leave,{signal});
    node.addEventListener('pointerdown',close,{signal});
    node.addEventListener('keydown',close,{signal});
  }
  window.addEventListener('resize',close,{signal});
  document.addEventListener('scroll',close,{signal,capture:true});
  signal.addEventListener('abort',()=>{close();hint.remove();},{once:true});
  // A turn may finish while the pointer remains over the original submit
  // button. Never display the old "Steer" or "Stop" action after a restart.
  return ()=>{
    if (target && (!target.isConnected || target.disabled || target.hidden ||
        originalTitle && target.title && target.title!==originalTitle)) close();
  };
}

// Only classify errors with a usable signal. Unknown service messages are
// shown as received. No guess about the user's account is needed.
export function failureAdvice(detail) {
  const message=String(detail || '');
  if (/\bcontext[_ ](?:window|length)|maximum context|输入超出上下文/i.test(message)) {
    return t('对话内容超出了模型能处理的长度，请压缩历史或新建会话继续。');
  }
  if (/usage[_ ]limit|quota exceeded|budget limit|额度已(?:达|用)/i.test(message)) {
    return t('模型可用额度已达上限，请检查本机账号的剩余额度或等待恢复。');
  }
  if (/\b429\b|rate[_ -]limit|too many requests|请求过于频繁/i.test(message)) {
    return t('模型服务当前请求过多，请稍等片刻后再试，也可以切换其他模型。');
  }
  if (/model[_ ](?:busy|unavailable)|service unavailable|overloaded/i.test(message)) {
    return t('模型服务暂时繁忙，请稍等片刻后再试，也可以切换其他模型。');
  }
  if (/connection[_ ](?:interrupted|reset)|stream disconnected|timed out|ECONNRESET/i.test(message)) {
    return t('模型连接暂时中断。请先核对本轮结果，再决定是否重试。');
  }
  return '';
}

export function localFailure(err) {
  const message=String(err?.message || err || '');
  if (/^(?:Failed to fetch|NetworkError|Load failed|fetch failed)/i.test(message)) {
    return t('无法连接本机服务。请检查服务是否运行，草稿已保留。');
  }
  if (err?.name==='TimeoutError') return t('操作超时，请核对当前会话后再重试。');
  if (err?.name==='AbortError') return t('操作已取消。');
  return message || t('请求失败，请重试。');
}
