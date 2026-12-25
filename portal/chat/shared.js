// Browser-side behavior adapted from the supplied PlayCraft composer and zh-CN strings.
// Keep all turn state in ctx.agent. Never manufacture an assistant answer or a tool result.
import { t,english } from './locale.js';
export const ACTIVE = new Set(['queued', 'running', 'approval', 'building']);
export const STATUS = {
  queued: '排队中', running: '制作中', approval: '需要你的确认', building: '正在编译',
  completed: '已完成', failed: '本轮执行失败', cancelled: '执行已中断',
};
export const PERMISSIONS = {
  auto: ['自动执行', '允许在本机工程内修改文件并编译，无需逐次确认。', 'shield-check'],
  edit: ['需要时确认', '写入本机工程前先展示文件差异，由你确认本次修改。', 'shield-question'],
  read: ['只读', '允许 Agent 查看和分析，不修改文件或启动编译，仍可发送消息。', 'shield'],
};
export const EFFORT = { minimal:'极低', low:'低', medium:'中', high:'高', xhigh:'极高', none:'关闭' };
export const STARTERS = [
  ['制作一个小游戏', '帮我制作一个可试玩的小游戏，先和我确认玩法与视觉方向。'],
  ['复刻参考玩法', '我想参考一款游戏制作可玩广告，先帮我梳理需要的参考素材和核心玩法。'],
  ['优化现有作品', '帮我检查当前作品，找出可以改进的玩法、画面和体验，并先说明建议。'],
];
export const LIMITS = { files:12, skills:8, conversations:3, uploads:8, fileBytes:6*1024*1024, totalBytes:12*1024*1024, text:6000 };
export const NO_CHAT = 'draft';
export const str = value => String(value ?? '');
export const esc = value => str(value).replace(/[&<>"']/g, k => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[k]);
export const unique = () => crypto.randomUUID();
export const current = agent => agent?.sessions?.find(s => s.id === agent.currentId);
export const activeTurn = session => session?.turns?.findLast(t => ACTIVE.has(t.status));
export const niceTitle = session => session?.title || session?.turns?.[0]?.message?.slice(0,40) || '新对话';
export const bytes = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.ceil(n / 1024) + ' KB' : n + ' B');
export const formatDate = (time, full = false) => {
  if (!time) return '';
  const d = new Date(time);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  const sameDay = now.toDateString() === d.toDateString();
  return d.toLocaleString(english()?'en-US':'zh-CN', {
    ...((full || d.getFullYear() !== now.getFullYear()) && {year:'numeric'}),
    ...((full || !sameDay) && {month:'numeric',day:'numeric'}), ...((full || sameDay) && {hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),
  });
};
export const range = f => f.startLine ? ' 第 ' + f.startLine + (f.endLine && f.endLine !== f.startLine ? '–' + f.endLine : '') + ' 行' : '';
// cloudWorkspace.live.turnStats, browser chunk 7d8d00236c1c32e7.js.
export function elapsed(t) {
  const started = t.started ?? t.created;
  if (started == null || t.ended == null || !(t.ended >= started)) return '';
  const n = Math.floor((t.ended - started)/1000);
  if (english()) return 'Worked for ' + [n>=3600?Math.floor(n/3600)+'h':'',n>=60?Math.floor(n/60)%60+'m':'',n%60+'s'].filter(Boolean).join(' ');
  const h = n >= 3600 ? Math.floor(n/3600) + ' 小时 ' : '';
  const m = n >= 60 ? Math.floor(n/60)%60 + ' 分钟 ' : '';
  return '用时 ' + h + m + (n%60) + ' 秒';
}
export const contextKey = (kind, value) => kind + ':' + (value.path || value.id || value);
export function iconButton(ctx, action, name, label, extra = '', size = 16) {
  label=t(label);
  return `<button type="button" class="chat-icon" data-action="${esc(action)}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ctx.icon(name,size)}</button>`;
}
export function option(ctx, action, icon, label, hint = '', value = '', selected = false, disabled = false) {
  if (!['add-file','add-skill','add-conversation','select','model'].includes(action)) {
    label=t(label);hint=t(hint);
  }
  return `<button type="button" data-action="${esc(action)}" data-value="${esc(value)}" class="chat-option" ${disabled?'disabled':''} ${selected?'aria-current="true"':''}>
    ${icon ? ctx.icon(icon,16) : ''}<span><strong>${esc(label)}</strong>${hint?`<small>${esc(hint)}</small>`:''}</span>${selected?ctx.icon('check',15):''}</button>`;
}
export function setHTML(el, html) {
  if (el && el.__chatHtml !== html) {
    el.innerHTML = html;
    el.__chatHtml = html;
    return true;
  }
  return false;
}

// Same guards as 94e6537855ebbcf9.js (736438) and the textarea composition latch.
export function composing(event) {
  return event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229 || event.key === 'Process';
}
export function submitKey(event, shortcut = 'enter') {
  return !event.defaultPrevented && !event.repeat && !event.altKey && !composing(event) &&
    event.key === 'Enter' && !event.shiftKey && (shortcut === 'enter' || event.ctrlKey || event.metaKey);
}

export function localURL(source) {
  if (!source || !/^\/(?![\/\\])/.test(source)) return '';
  try {
    const url = new URL(source, location.origin);
    return url.origin === location.origin ? url.pathname + url.search + url.hash : '';
  } catch { return ''; }
}

export function fileLink(href) {
  try {
    const parts = decodeURIComponent(href).replace(/^\.\//,'').match(/^([^:#?]+?)(?:(?::|#L)(\d+)(?::\d+|-L?\d+)?)?$/);
    if (!parts || /(?:^\/|\\|(^|\/)\.\.(?:$|\/)|[\x00-\x1f])/.test(parts[1])) return null;
    return { path:parts[1], line:Number(parts[2]) || undefined };
  } catch { return null; }
}

export function externalURL(href) {
  if (!/^https?:\/\//i.test(href)) return null;
  try {
    const url=new URL(href);
    return url.hostname && !url.username && !url.password ? url : null;
  } catch {return null;}
}

// Restrict model Markdown to passive formatting and explicit links. In particular,
// an image URL in a reply must never cause the browser to fetch remote content.
export function markdown(text) {
  if (!window.marked?.parse || !window.DOMPurify?.sanitize) return `<p class="chat-plain">${esc(text)}</p>`;
  try {
    const renderer = new window.marked.Renderer();
    renderer.html = token => esc(token.text);
    renderer.image = token => `[${esc(token.text || '图片')}]`;
    renderer.link = token => {
      const label = esc(token.text || token.href);
      const href = String(token.href || '').trim();
      if (externalURL(href) || fileLink(href)) {
        return `<a href="${esc(href)}">${label}</a>`;
      }
      return label;
    };
    const raw = window.marked.parse(str(text), {renderer, gfm:true, breaks:true, async:false});
    const safe = window.DOMPurify.sanitize(raw, {
      ALLOWED_TAGS: ['h1','h2','h3','h4','h5','h6','p','br','hr','strong','b','em','i','s','del','code','pre','blockquote','ul','ol','li','table','thead','th','tbody','tr','td','a'],
      ALLOWED_ATTR: ['href','start'], ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false,
    });
    return safe.replace(/<pre>/g, `<pre><button type="button" data-action="copy-code" class="chat-copy-code">${t('复制')}</button>`);
  } catch { return `<p class="chat-plain">${esc(text)}</p>`; }
}

export async function copyText(ctx, text) {
  try { await navigator.clipboard.writeText(str(text)); ctx.toast('已复制','success'); }
  catch { ctx.toast('复制失败，请检查浏览器剪贴板权限。','error'); }
}
export function downloadText(name, text) {
  downloadBlob(name,new Blob([text], {type:'text/plain;charset=utf-8'}));
}
export function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const el = document.createElement('a');
  el.href = url;
  el.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,140);
  el.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export function sessionMarkdown(session) {
  const statusLabel=status=>t(STATUS[status] || status);
  return `# ${niceTitle(session)}\n\n` + session.turns.map(t => [
    `## ${formatDate(t.created, true)} · ${statusLabel(t.status)}`,
    `### ${english()?'You':'你'}\n\n${t.message}`,
    ...(t.files || []).map(f => '- ' + f.path + range(f)),
    ...(t.attachments || []).map(f => '- ' + f.name),
    ...(t.supplements || []).map(s => (english()?'Additional instructions\n\n':'补充\n\n') + s),
    ...publicActivities(t).map(a => '• ' + a.title),
    t.answer && '### Agent\n\n' + t.answer,
    t.error, ...(t.changes || []).map(f => '- ' + f.path + ' +' + (f.added ?? 0) + ' −' + (f.removed ?? 0)),
  ].filter(Boolean).join('\n\n')).join('\n\n---\n\n');
}
const publicTypes=new Set([
  'model','build','playtest','retry','tool','check','files','restore','command','commandExecution',
  'fileChange','file','checkpoint','git','plan','skills','mcpToolCall','webSearch','search','warning',
  'error','agent','message','compaction','subagent','approval','status',
]);
export function publicActivities(turn) {
  return (turn.activity || []).filter(item =>
    item && publicTypes.has(item.type) && !item.hidden && !item.private &&
    (!item.visibility || item.visibility==='public') && typeof item.title === 'string');
}
