export const active = job => ['queued', 'running'].includes(job?.status);
export const jobType = job => job.mode === 'preview' ? '生成预览' : '渠道导出';
export const jobStatus = {
  queued: '排队中', running: '构建中', cancelled: '已取消', failed: '构建失败', success: '已完成',
  partial: '部分导出成功',
};
export const jobUrl = (job, op) => '/api/jobs/' + encodeURIComponent(job.id) + '/' + op;
export const dateTime = value => new Date(value).toLocaleString('zh-CN', { hour12: false });
export const clock = value => new Date(value).toLocaleTimeString('zh-CN', { hour12: false });
export const available = job => [...(job?.artifacts || []), ...(job?.previews || [])];
export const fileSize = n => !Number.isFinite(n) ? '—' : n < 1024 ? n + ' B' :
  n < 1024 * 1024 ? (n / 1024).toFixed(1) + ' KB' : (n / (1024 * 1024)).toFixed(2) + ' MB';

export function workUrl(ctx, op, params) {
  return ctx.api('works/' + op) + '?' + new URLSearchParams(params);
}

export function hostName(channel, catalog) {
  const id = channel?.channel || channel?.id;
  return catalog?.find(c => c.id === id)?.name || id || '';
}

export function channelTitle(channel, catalog) {
  const version = channel?.redirectVersion;
  return hostName(channel, catalog) + (version && version.toUpperCase() !== 'FULL' ? ' · ' + version : '');
}

export function action(ctx, id, name, icon, kind = '', value = '') {
  return '<button type="button" class="wk-btn ' + kind + '" data-wk="' + id + '" data-value="' +
    ctx.esc(value) + '" title="' + ctx.esc(name) + '" aria-label="' + ctx.esc(name) + '">' +
    (icon ? ctx.icon(icon, kind.includes('wk-square') ? 16 : 14) : '') +
    (kind.includes('wk-square') ? '' : '<span>' + ctx.esc(name) + '</span>') + '</button>';
}

export function link(ctx, url, label = '下载', filename = '') {
  const checked = filename && url.startsWith(ctx.api('works/')) ? ' data-wk-download' : '';
  return '<a class="wk-btn" href="' + ctx.esc(url) + '" download="' + ctx.esc(filename) + '"' + checked + '>' +
    ctx.icon('download', 14) + ctx.esc(label) + '</a>';
}

// A missing or modified version returns a JSON error. Never let a regular
// click turn that response into a file named like the requested playable.
// Keep the native streaming path for large archives and MP4 recordings.
export function handleDownloads(el, ctx, signal) {
  el.addEventListener('click', async event => {
    const a = event.target.closest('a[data-wk-download]');
    if (!a || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (!a.getAttribute('href')?.startsWith(ctx.api('works/'))) return;
    event.preventDefault();
    if (a.hasAttribute('aria-busy')) return;
    a.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(a.href, { signal, cache: 'no-store' });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || '此产物暂不可下载，请刷新后重试。');
      }
      const bytes = await response.blob();
      if (signal.aborted) return;
      const download = document.createElement('a');
      download.href = URL.createObjectURL(bytes);
      download.download = a.download;
      download.click();
      setTimeout(() => URL.revokeObjectURL(download.href), 30000);
    } catch (error) {
      if (!signal.aborted) reportError(ctx, error);
    } finally {
      a.removeAttribute('aria-busy');
    }
  }, { signal });
}

export function empty(ctx, text, hint = '', icon = 'package') {
  return '<div class="wk-empty">' + ctx.icon(icon, 26) + '<strong>' + ctx.esc(text) +
    '</strong>' + (hint ? '<p>' + ctx.esc(hint) + '</p>' : '') + '</div>';
}

export function setHTML(node, html) {
  if (node._wkSource === html) return false;
  node._wkSource = html;
  node.innerHTML = html;
  return true;
}

export function reportError(ctx, err) {
  ctx.toast(err?.message || String(err), 'error');
}

export async function copy(ctx, text, success, title = '手动复制') {
  try {
    await navigator.clipboard.writeText(text);
    ctx.toast(success, 'success');
  } catch {
    ctx.modal({ title,
      html: '<div class="pc-works"><p class="wk-hint">复制失败，请检查浏览器权限或手动复制。</p>' +
        '<textarea class="wk-manual" readonly>' + ctx.esc(text) + '</textarea></div>',
      onMount(el) { el.querySelector('textarea')?.select(); },
    });
  }
}

export async function cancel(ctx, job) {
  if (!job || !active(job)) return;
  if (!await ctx.confirm('终止当前构建？已成功的旧版本会保留。', '取消任务')) return;
  if (ctx.project?.id !== job.projectId) return;
  await ctx.request(jobUrl(job, 'cancel'), {});
  await ctx.refresh();
}

export function showLog(ctx, job) {
  if (!job) return;
  return ctx.modal({
    title: '构建日志 · ' + job.id,
    width: 820,
    html: '<section class="pc-works wk-log"><div class="wk-actions"><span>' + jobType(job) + ' · ' +
      ctx.esc(dateTime(job.created)) + '</span>' +
      link(ctx, jobUrl(job, 'log'), '下载日志', 'build-' + job.id + '.log') +
      action(ctx, 'log-refresh', '刷新', 'refresh-cw') + '</div><pre>加载日志…</pre></section>',
    onMount(el) {
      const log = el.querySelector('pre');
      const button = el.querySelector('[data-wk=log-refresh]');
      let task;
      async function read() {
        clearTimeout(task);
        if (button.disabled) return;
        button.disabled = true;
        const live = ctx.jobs.find(item => item.id === job.id);
        try {
          const text = await ctx.request(jobUrl(job, 'log'));
          if (!log.isConnected) return;
          const bottom = log.scrollHeight - log.scrollTop - log.clientHeight < 32;
          if (log.textContent !== text) log.textContent = text || '日志还是空的。';
          if (bottom) log.scrollTop = log.scrollHeight;
        } catch (error) {
          log.textContent = '完整日志暂时不可用。' + error.message;
        } finally {
          button.disabled = false;
          if (log.isConnected && active(live)) task = setTimeout(read, 1000);
        }
      }
      button.addEventListener('click', read);
      read();
    },
  });
}
