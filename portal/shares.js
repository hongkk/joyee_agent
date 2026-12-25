import { esc, toast, icon, modal, request, confirm, $ } from './ui.js';

const urlFor = item => location.origin + item.path;
const question = t => [t.message, ...(t.supplements || [])].filter(Boolean).join('\n') ||
  '此轮只有附件或引用。';
const stamp = ms => new Date(ms).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'});
const counts = item => item.count + ' 轮 · ' + (item.resourceCount || 0) + ' 个附件或试玩';
const manual = item => `<input aria-label="分享链接" readonly value="${esc(urlFor(item))}">`;

function entry(item) {
  const {id,title,created,revokedAt,unavailable,path} = item;
  const active = !revokedAt && !unavailable;
  const label = revokedAt ? '已撤销的分享' : unavailable ? '暂时无法读取的分享' : title || '对话分享';
  const titleAttr = esc(label);
  return `<article class="pc-share-entry" data-revoked="${!!revokedAt}">
    <div class="pc-share-info">
      <p class="pc-share-name">${titleAttr}</p>
      <p class="pc-share-meta">${unavailable ? '' : esc(stamp(revokedAt || created))}${active ? ' · ' + counts(item) : ''}</p>
      <span class="pc-share-status" data-revoked="${!active}">${revokedAt?'已撤销':unavailable?'快照不可用':'有效'}</span>
    </div>
    <div class="pc-share-actions">
      ${active ? `<a target="_blank" rel="noopener noreferrer" aria-label="打开 ${titleAttr}" title="打开分享" href="${esc(path)}">${icon('external-link',15)}</a>
      <button type="button" data-share-id="${esc(id)}" aria-label="复制 ${titleAttr} 的链接" title="复制链接" data-op="copy">${icon('copy',15)}</button>` : ''}
      <button type="button" data-share-id="${esc(id)}" data-op="${revokedAt?'forget':'revoke'}">${icon(revokedAt?'trash-2':'unlink',15)}${revokedAt?'移除记录':'撤销分享'}</button>
    </div>
  </article>`;
}

function resources(ctx,session,t) {
  const checkbox = (id,name,type) => `<label><input type="checkbox" name="resource" value="${esc(id)}">
    ${icon(type,14)}<span>${esc(name)}</span></label>`;
  const choices = (t.attachments || []).map((a,i) => {
    if (!/^(?:image\/(?:png|jpeg|gif|webp)|text\/plain|application\/json)$/.test(a.mime)) return '';
    return checkbox(t.id+':attachment:'+i,a.name,a.mime.startsWith('image/')?'image':'file-text');
  });
  if (t.changes?.length) {
    choices.push(checkbox(t.id+':changes','改动摘要（仅相对路径和行数）','file-text'));
    const lines = t.changes.map(c => c.path + (c.binary ? '  二进制文件' : c.truncated && !c.added && !c.removed ?
      '  差异过大，行数未知' : '  +'+c.added+' / −'+c.removed));
    choices.push('<details class="pc-share-changes"><summary>查看 '+lines.length+' 个文件</summary><pre>'+
      esc(lines.join('\n'))+'</pre></details>');
  }
  const job = t.jobId && ctx.jobs.find(j => j.id === t.jobId && j.projectId === ctx.project.id &&
    j.sessionId === session.id && j.turnId === t.id && j.status === 'success');
  if (job) choices.push(checkbox(t.id+':preview','分享本轮可玩预览','play'));
  return choices.some(Boolean) ? `<div class="pc-share-options">${choices.join('')}</div>` : '';
}

function selectTurns(root,ctx,session,completed) {
  const original = session.turns[0];
  // Derived titles should not leak a file name or an unselected message.
  const defaultTitle = first => {
    const custom = first && first === original && first.message &&
      session.title !== first.message.replace(/\s+/g,' ').slice(0,62);
    return (custom && session.title || first?.message?.replace(/\s+/g,' ') || '对话分享').slice(0,100);
  };
  const detail = (symbol,title,text) => `<div>${icon(symbol,18)}
      <span><strong>${title}</strong><span>${text}</span></span></div>`;
  root.innerHTML = `<div class="pc-share-preview">${icon('message-square',20)}
      <div><p class="pc-share-name"></p><p class="pc-share-excerpt"></p></div></div>
    <details class="pc-share-picker">
      <summary><b>选择对话和附件</b><span data-count aria-live="polite"></span></summary>
      <label class="pc-share-title">分享标题<input maxlength="100" name="title" required></label>
      <div class="pc-share-select"><span>仅包含已完成的对话</span><button type="button" data-toggle></button></div>
      ${completed.length > 200 ? '<p class="pc-hint">每个链接最多 200 轮，默认选中最近 200 轮。</p>' : ''}
      <div class="pc-compact-rows pc-share-turns">${completed.map((t,i) => `<div class="pc-share-turn">
        <label><input type="checkbox" name="turns" value="${esc(t.id)}"${i >= completed.length - 200 ? ' checked' : ''}>
        <span><b>${esc(question(t))}</b><small>${esc(t.answer)}</small></span></label>
        ${resources(ctx,session,t)}</div>`).join('')}</div>
    </details>
    <div class="pc-share-details">
      ${detail('globe','仅限本机打开','获得链接的人可在这台电脑上阅读快照。请先检查标题、正文和附件中的私人信息。')}
      ${detail('shield-check','只读快照','保留所选提问、补充要求和答复。后续更改不会同步，也不包含工具日志或工程权限。')}
      ${detail('package','附件、改动摘要和试玩需单独勾选','所选图片和文本会按原文件保存，试玩会复制本轮构建。总计最多 64 MiB，可随时撤销。')}
    </div>
    <button type="submit" class="pc-btn strong">${icon('link-2',17)}创建并复制本机链接</button>`;
  const title = $('[name=title]',root), submit = $('button[type=submit]',root);
  const boxes = [...root.querySelectorAll('[name=turns]')];
  const extras = [...root.querySelectorAll('[name=resource]')];
  const toggle = $('[data-toggle]',root);
  let dirty = false;
  function update() {
    const checked = boxes.filter(box => box.checked);
    const n = checked.length;
    toggle.textContent = n ? '取消全选' : completed.length > 200 ? '选择最近 200 轮' : '全选';
    boxes.forEach(box => {
      box.disabled = n >= 200 && !box.checked;
      for (const item of box.closest('.pc-share-turn').querySelectorAll('[name=resource]')) {
        if (!box.checked) item.checked = false;
        item.disabled = !box.checked;
      }
    });
    const count = extras.filter(box => box.checked).length;
    if (count >= 200) extras.forEach(box => { if (!box.checked) box.disabled = true; });
    $('[data-count]',root).textContent = '已选 ' + n + ' / ' + completed.length + ' 轮 · ' + count + ' 个资源';
    const first = completed.find(t => t.id === checked[0]?.value);
    if (!dirty) title.value = defaultTitle(first);
    $('.pc-share-name',root).textContent = title.value.trim() || '请填写分享标题';
    $('.pc-share-excerpt',root).textContent = first ? question(first) : '请先勾选需要分享的对话。';
    submit.disabled = !n || n > 200 || !title.value.trim();
  }
  title.oninput = () => { dirty = true; update(); };
  toggle.onclick = () => {
    const clear = boxes.some(box => box.checked);
    boxes.forEach((box,i) => { box.checked = !clear && i >= completed.length - 200; });
    update();
  };
  $('.pc-share-turns',root).onchange = update;
  update();
}

export function show(ctx, mode = 'shares') {
  const session = ctx.currentSession;
  const completed = session?.turns.filter(t => t.status === 'completed') || [];
  const create = mode === 'share';
  if (create && !completed.length) { toast('请先完成至少一轮对话。'); return; }
  const url = ctx.api('shares/');
  return modal({ title:create ? '分享当前对话' : '我的分享',width:608,
    html:`<form class="pc-share-dialog"><p class="pc-share-muted" data-hint>${create?
      '生成一份只读快照，通过链接在本机查看。':'管理这个项目的本机分享链接。撤销后，原链接将无法继续使用。'}</p>
      <div data-rows></div><div data-manual hidden></div><div role="alert" data-error hidden></div>
      ${create?'<div class="pc-share-footer"><button type="button" data-op="manage">管理我的分享</button></div>':''}</form>`,
    onMount(el,close) {
      const frame = el.closest('.pc-dialog');
      frame.classList.add('pc-share-frame');
      $('.pc-dialog-heading',frame).insertAdjacentHTML('afterbegin',
        '<span class="pc-share-eyebrow">'+icon('share-2',14)+'分享</span>');
      const rows = $('[data-rows]',el), form = $('form',el);
      const fallback = $('[data-manual]',el), errorBox = $('[data-error]',el);
      let shares = [], sending = false;
      const issue = (text = '',canRetry=false) => {
        errorBox.hidden = !text;
        errorBox.innerHTML = esc(text) + (canRetry?'<button data-op="retry" type="button">重试</button>':'');
      };
      const load = async () => {
        issue();
        fallback.hidden = true;
        fallback.replaceChildren();
        rows.textContent = '正在加载分享…';
        try {
          const result = await request(url+'list');
          shares = [...result.items, ...(result.unavailableIds || []).map(id => ({id,unavailable:true})),
            ...(result.revoked || [])];
          rows.innerHTML = shares.length ? '<div class="pc-share-list">'+shares.map(entry).join('')+'</div>' :
            '<div class="pc-share-empty">'+icon('link-2',26)+'<strong>当前项目还没有分享。</strong><p>从「分享当前对话」创建一个本机链接后，可以在这里管理。</p></div>';
        } catch (error) { rows.textContent = ''; issue(error.message,true); }
      };
      const copy = async (item,button) => {
        issue();
        try {
          await navigator.clipboard.writeText(urlFor(item));
          fallback.hidden = true;
          button.innerHTML = icon('check',15)+(create?'已复制':'');
          toast('已复制本机分享链接','success');
        } catch {
          if (!create) {
            fallback.innerHTML = manual(item);
            fallback.hidden = false;
          }
          const input = $('input[readonly]',create?rows:fallback);
          input.focus();
          input.select();
          issue('无法访问剪贴板，请手动复制链接。');
        }
      };
      if (create) selectTurns(rows,ctx,session,completed);
      else load();
      form.onfocusin = e => { if (e.target.matches('input[readonly]')) e.target.select(); };
      form.onsubmit = async event => {
        event.preventDefault();
        const submit = $('button[type=submit]',form);
        if (!submit || submit.disabled || sending) return;
        const data = new FormData(form);
        sending = true;
        issue();
        const controls = [...form.querySelectorAll('input,button')].filter(n => !n.disabled);
        controls.forEach(n => { n.disabled = true; });
        frame.setAttribute('aria-busy','true');
        const initial = submit.innerHTML;
        submit.textContent = '正在创建本机快照…';
        try {
          const result = await request(url+'create',{title:data.get('title'),sessionId:session.id,
            turnIds:data.getAll('turns'),resourceIds:data.getAll('resource')});
          if (!form.isConnected) return;
          shares = [result];
          $('.pc-dialog-heading h2',frame).textContent = '分享链接已创建';
          $('[data-hint]',el).textContent = '仅可在这台电脑上打开。撤销链接可在「我的分享」中操作。';
          rows.innerHTML = `<div class="pc-share-created pc-share-entry">
            <span class="pc-share-success">${icon('check',22)}</span>
            <p class="pc-share-name">${esc(result.title)}</p><p class="pc-share-muted">${counts(result)}</p>
            <div class="pc-share-link">${manual(result)}
              <button type="button" class="pc-btn" data-share-id="${esc(result.id)}" data-op="copy">${icon('copy',15)}复制</button></div>
            <a href="${esc(result.path)}" target="_blank" rel="noopener noreferrer">${icon('external-link',14)}打开分享</a></div>`;
          await copy(result,$('[data-op=copy]',rows));
        } catch (error) { issue(error.message); }
        finally {
          sending = false;
          frame.removeAttribute('aria-busy');
          submit.innerHTML = initial;
          controls.forEach(n => { n.disabled = false; });
        }
      };
      el.onclick = async event => {
        const button = event.target.closest('[data-op]');
        if (!button || button.disabled || sending) return;
        const op = button.dataset.op;
        if (op === 'manage') { close(); show(ctx,'shares'); return; }
        if (op === 'retry') { await load(); return; }
        const item = shares.find(s => s.id === button.dataset.shareId);
        if (!item) return;
        button.disabled = true;
        try {
          if (op === 'copy') await copy(item,button);
          else if (op === 'revoke' && await confirm(
            '撤销后无法再通过链接打开，分享中的附件和试玩副本也会移除。会话本身和已导出的副本会保留。','撤销分享？')) {
            await request(url+'revoke',{id:item.id});
            if (typeof BroadcastChannel === 'function') {
              const channel = new BroadcastChannel('playcraft:share:'+item.id);
              channel.postMessage('check');
              channel.close();
            }
            await load();
            toast('已撤销分享');
          } else if (op === 'forget' && await confirm('只移除这条撤销时间记录。原链接将继续失效。','移除记录？')) {
            await request(url+'forget',{id:item.id});
            await load();
          }
        } catch (error) {
          if (error.status === 404) await load();
          issue(error.message);
        } finally { button.disabled = false; }
      };
    },
  });
}
