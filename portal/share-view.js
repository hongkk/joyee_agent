import { $, esc, request } from './ui.js';

const match = /^\/share\/([a-f0-9]{12})\/([a-f0-9]{32})$/.exec(location.pathname);
const article = $('article'), save = $('#save'), retry = $('#retry');
const route = match && '/api/projects/' + match[1] + '/shares/view/' + match[2];
let current, revision = 0, channel;

function renderAnswer(markdown) {
  if (!window.marked || !window.DOMPurify) return '<pre>' + esc(markdown) + '</pre>';
  return window.DOMPurify.sanitize(window.marked.parse(markdown), {
    ALLOWED_TAGS:['strong','em','p','del','blockquote','ol','ul','li','h2','h3','h4','h5','h6',
      'pre','code','br','hr','table','tr','td','th','tfoot','thead','tbody'],
    ALLOWED_ATTR:[],
  });
}

function material(file) {
  const src = '/api/projects/' + match[1] + '/shares/content/' + match[2] + '/' + file.id;
  const name = esc(file.name);
  if (file.kind === 'image') {
    const figure = document.createElement('figure');
    figure.className = 'pc-shared-file';
    figure.innerHTML = '<img loading="lazy" alt="' + name + '"><figcaption>' + name + '</figcaption>';
    $('img',figure).onerror = () => { $('figcaption',figure).textContent = '图片暂不可用。'; };
    $('img',figure).src = src;
    return figure;
  }
  if (file.kind === 'text') {
    const details = document.createElement('details');
    details.className = 'pc-shared-file';
    details.innerHTML = '<summary>' + name + '</summary><pre></pre>';
    const pre = $('pre',details);
    details.ontoggle = async () => {
      if (!details.open || pre.dataset.loaded) return;
      pre.textContent = '正在加载附件…';
      try {
        const response = await fetch(src,{cache:'no-store',redirect:'error'});
        if (!response.ok) throw new Error('附件已不可用。');
        pre.textContent = await response.text();
        pre.dataset.loaded = 'true';
      } catch { pre.textContent = '附件暂不可用，重新展开可重试。'; }
    };
    return details;
  }
  if (file.kind !== 'preview') return '';
  const player = document.createElement('div');
  player.className = 'pc-shared-file';
  player.innerHTML = '<div><strong>' + name + '</strong><button class="pc-btn" type="button">开始试玩</button></div>' +
    '<small role="status">此处运行分享时的游戏副本，游戏进度不会写回项目。</small>';
  const button = $('button',player), status = $('small',player);
  button.onclick = () => {
    const frame = document.createElement('iframe');
    frame.title = file.name;
    frame.setAttribute('sandbox','allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.src = src;
    $('iframe',player)?.remove();
    status.textContent = '正在加载本轮试玩…';
    frame.dataset.ready = 'false';
    setTimeout(() => {
      if (frame.isConnected && frame.dataset.ready !== 'true')
        status.textContent = '没有收到游戏初始化消息，可重新开始或联系分享者。';
    },18000);
    frame.onerror = () => { status.textContent = '试玩暂时不可用。'; };
    player.append(frame);
    button.textContent = '重新开始';
  };
  return player;
}

// A frame load event alone can also be raised for an HTTP error page.
// Accept only the current sandbox's own SDK initialization message.
window.addEventListener('message',event => {
  if (event.origin !== 'null') return;
  let data = event.data;
  if (typeof data === 'string' && data.length < 4096) {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (data?.type !== 'playcraftInit') return;
  const frame = [...article.querySelectorAll('.pc-shared-file iframe')].find(el => el.contentWindow === event.source);
  if (!frame) return;
  frame.dataset.ready = 'true';
  $('small',frame.parentNode).textContent = '本机隔离试玩，商店跳转已拦截。';
});

function render(data) {
  document.title = data.title + ' · PlayCraft';
  article.innerHTML = '<h1>' + esc(data.title) + '</h1>' +
    '<p class="pc-share-info">' + data.turns.length + ' 轮 · ' +
    new Date(data.created).toLocaleString('zh-CN') + '</p>' +
    data.turns.map((t,i) => '<section aria-label="第 ' + (i+1) + ' 轮">' +
      '<div class="pc-share-question">' + esc(t.question) + '</div>' +
      '<div class="pc-share-answer">' + renderAnswer(t.answer) + '</div></section>').join('');
  for (const [i,section] of [...article.querySelectorAll('section')].entries()) {
    for (const file of data.turns[i].resources || []) section.append(material(file));
  }
  save.textContent = data.turns.some(t => t.resources?.length) ? '导出正文 Markdown' : '导出 Markdown';
}

async function refresh() {
  if (!route) { article.textContent = '分享链接无效。'; return false; }
  const seq = ++revision;
  retry.hidden = true;
  try {
    const data = await request(route);
    if (seq !== revision) return false;
    if (current?.created !== data.created) render(data);
    current = data;
    save.hidden = false;
    return true;
  } catch (error) {
    if (seq !== revision) return false;
    current = null;
    document.title = 'PlayCraft · 本机对话快照';
    save.hidden = true;
    retry.hidden = error.status === 404;
    article.textContent = error.message;
    return false;
  }
}
retry.onclick = refresh;
save.onclick = async () => {
  if (!current || save.disabled) return;
  save.disabled = true;
  try {
    if (!await refresh() || !current) return;
    const contents = '# ' + current.title + '\n\n' + current.turns.map(t =>
      '## 提问\n\n' + t.question + '\n\n## 回复\n\n' + t.answer).join('\n\n---\n\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contents], { type:'text/markdown;charset=utf-8' }));
    a.download = 'PlayCraft-' + current.id.slice(0,8) + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href),5000);
  } finally { save.disabled = false; }
};

if (match && typeof BroadcastChannel === 'function') {
  channel = new BroadcastChannel('playcraft:share:' + match[2]);
  channel.onmessage = refresh;
}
// A second browser does not receive same-profile broadcasts. Check just the
// file's presence while the document is visible, never poll the full text.
let checking = false;
setInterval(async () => {
  if (!current || checking || document.hidden || save.disabled) return;
  checking = true;
  try { await request('/api/projects/' + match[1] + '/shares/status/' + match[2]); }
  catch { if (current) await refresh(); }
  finally { checking = false; }
},8000);
window.addEventListener('pageshow',e => { if (e.persisted) refresh(); });
window.addEventListener('focus',() => { if (current && !save.disabled) refresh(); });
document.addEventListener('visibilitychange',() => { if (!document.hidden && current && !save.disabled) refresh(); });
refresh();
