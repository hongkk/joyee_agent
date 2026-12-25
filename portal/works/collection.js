import { action, active, dateTime, fileSize, handleDownloads, link, reportError, setHTML } from './common.js';
import { catalog, filterAndSort, sorts, types } from './catalog.js';
import { mountPreview } from './preview.js';

function summary(v) {
  return [
    v.width && v.height ? v.width + ' × ' + v.height : '',
    v.duration ? Math.floor(v.duration / 60) + ':' + String(Math.floor(v.duration % 60)).padStart(2, '0') : '',
    Number.isFinite(v.size) ? fileSize(v.size) : '',
  ].filter(Boolean).join(' · ');
}

function filters(ctx) {
  const { icon } = ctx;
  return '<div class="wk-art-filters"><div class="wk-art-search">' + icon('search', 14) +
    '<input type="search" aria-label="搜索产物名称或路径" placeholder="搜索产物名称或路径"></div>' +
    '<div class="wk-art-filterControls"><select class="wk-art-filterSelect" aria-label="产物类型" data-type>' +
    '<option value="all">全部类型</option>' +
    Object.entries(types).map(([id, [name]]) => '<option value="' + id + '">' + name + '</option>').join('') +
    '</select><label class="wk-art-filterSelect wk-art-directorySelect">' + icon('folder', 14) +
    '<select data-directory aria-label="产物目录"><option value="all">全部目录</option></select></label>' +
    '<label class="wk-art-filterSelect wk-art-sortSelect">' + icon('arrow-up-down', 14) +
    '<select data-sort aria-label="产物排序">' + Object.entries(sorts).map(([value, name]) =>
      '<option value="' + value + '">' + name + '</option>').join('') + '</select></label>' +
    action(ctx, 'clear-filters', '清除筛选', 'x', 'wk-square wk-ghost') + '</div></div>';
}

// Undo, restoring a checkpoint and rebuilding a historical snapshot can all
// make the active preview different from the newest entry in the job log.
function preferred(ctx, item) {
  return (item.id === 'preview' && item.versions.find(v => v.id === ctx.project.previewId)) || item.versions[0];
}
function renderCard(ctx, item, selected) {
  const { icon, esc } = ctx;
  const current = preferred(ctx, item);
  const thumbnail = current.thumbnail || (item.kind === 'image' ? current.url : null);
  const [label, symbol] = types[item.kind];
  return '<button type="button" class="wk-art-card' + (selected ? ' wk-art-selected' : '') +
    '" data-wk="select" data-value="' + esc(item.id) + '" title="' + esc(item.path) +
    '" aria-pressed="' + selected + '"><span class="wk-art-thumbnail">' +
    (thumbnail ? '<img loading="lazy" class="wk-art-thumbnailImage" src="' + esc(thumbnail) + '" alt="">' : '') +
    '<span class="wk-art-icon"' + (thumbnail ? ' hidden' : '') + '>' + icon(symbol, 28) + '</span>' +
    '<span class="wk-art-kindBadge">' + label + '</span>' +
    (item.delivery ? '<span class="wk-art-deliveryBadge">渠道包</span>' : '') +
    '</span><span class="wk-art-cardText"><span class="wk-art-name">' + esc(item.name) + '</span>' +
    '<span class="wk-art-metadata">' + esc(summary(current) || label) + '</span></span></button>';
}

function provenance(ctx, item, version) {
  const { esc } = ctx;
  const lines = [
    ['类型', types[version.kind][0]], ['规格', summary(version) || '—'],
    ['版本记录时间', dateTime(version.createdAt)],
    ['生成时间', version.generatedAt && version.generatedAt !== version.createdAt ? dateTime(version.generatedAt) : ''],
    ['位置', version.path], ['来源', version.source], ['生成工具', version.tool],
    ['实际文件', version.filename], ['构建编号', version.jobId], ['会话编号', version.sessionId],
    ['对话回合', version.turnId], [version.gitCommit?'源码提交':'同轮提交', version.gitCommit||version.gitTurnCommit],
    ['源码摘要', version.sourceHash], ['SHA-256', version.sha256],
  ];
  const fromSession = version.sessionId && ctx.data.sessions?.some(s =>
    (s.id || s.sessionId) === version.sessionId && (!s.projectId || s.projectId === ctx.project.id));
  return '<dl>' + lines.filter(([, value]) => value).map(([term, value]) =>
    '<dt>' + term + '</dt><dd' + (term === '位置' ? ' class="wk-art-path"' : '') + '>' + esc(value) +
    '</dd>').join('') + '</dl><div class="wk-actions">' +
    (version.sessionId ? fromSession ? action(ctx, 'source', '查看来源对话', 'message-square') :
      '<span class="wk-hint">来源对话已不可用</span>' : '') +
    (version.gitCommit||version.gitTurnCommit ? action(ctx, 'git', '查看提交', 'git-commit-horizontal') : '') +
    (version.jobId ? action(ctx, 'history', '构建记录', 'history') : '') +
    (version.jobId && item.kind === 'playable' ? action(ctx, 'tracking', '埋点验证', 'activity') : '') + '</div>';
}

function mountContents(host, ctx, item, v, automatic) {
  const { esc } = ctx;
  if (v.kind === 'playable') return mountPreview(host, ctx, {
    name: item.name, jobId: v.jobId, channel: v.channel, artifactId: v.artifactId, pinned: !automatic,
  });
  if (v.kind === 'model') {
    let child, alive = true;
    host.textContent = '正在加载模型…';
    import('../params.js').then(module => {
      if (alive) child = module.mountModel(host, ctx, { path: v.path, src: v.url, embedded: true });
    }).catch(error => { if (alive) host.textContent = error.message; });
    return { destroy() { alive = false; child?.destroy?.(); } };
  }
  if (['image', 'video', 'audio'].includes(v.kind)) {
    if (v.kind === 'image') host.innerHTML = '<img class="wk-art-media" alt="' + esc(item.name) + '">';
    if (v.kind === 'audio') host.innerHTML = '<div class="wk-art-audio"><audio controls preload="metadata"></audio></div>';
    if (v.kind === 'video') host.innerHTML = '<video class="wk-art-media" controls playsinline preload="metadata"></video>';
    const media = host.querySelector('img,video,audio');
    media.addEventListener('error', () => {
      if (host.isConnected && media.isConnected) host.textContent = '此格式暂不支持预览，可以下载文件查看。';
    }, { once: true });
    media.src = v.url;
    return { destroy() { media.pause?.(); } };
  }
  if (v.kind === 'document' && v.size <= 1024 * 1024) {
    const pre = document.createElement('pre');
    pre.className = 'wk-art-text';
    pre.textContent = '正在加载产物…';
    host.append(pre);
    // Render text as text; Markdown or arbitrary JS from dist/ must never
    // become active elements of the trusted application document.
    fetch(v.url, { cache: 'no-store' }).then(response => {
      if (!response.ok) throw new Error('此产物版本暂不可用');
      return response.text();
    }).then(text => { pre.textContent = text; }).catch(error => { pre.textContent = error.message; });
  } else {
    host.innerHTML = '<div class="wk-empty">' + ctx.icon('file', 26) + '<p>' +
      (v.kind === 'document' ? '文件较大，请下载查看。' : '此格式暂不支持预览，可以下载文件查看。') + '</p></div>';
  }
}

export function mount(el, ctx) {
  const { esc, icon } = ctx;
  const projectId = ctx.project.id;
  const requested = ctx.detail || {};
  const query = selector => el.querySelector(selector);
  let alive = true, initial = true, busy = false, submitting = false, loadError = '', warning = '';
  let inventory = [], runs = [], items = [], selected, child, childKey = '', lastState = '', created = [];
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const valid = () => alive && projectId === ctx.project?.id;

  el.innerHTML = '<section class="wk-art-panel wk-collection">' +
    '<div class="wk-art-collectionHeading"><span aria-live="polite"></span>' +
    '<span title="本地集合同时包含构建产物及试玩录像">项目 dist 目录</span>' +
    action(ctx, 'runtime', '预览', 'play') +
    action(ctx, 'refresh', '刷新产物', 'refresh-cw', 'wk-square wk-ghost') + '</div>' + filters(ctx) +
    '<div class="wk-art-newNotice" hidden></div><div class="wk-art-createAction"></div>' +
    '<div class="wk-art-message"></div><div class="wk-art-body">' +
    '<nav class="wk-art-collection" aria-label="产物列表"></nav>' +
    '<section class="wk-art-detail" aria-label="产物预览" hidden>' +
    '<div class="wk-art-detailHeading"></div><div class="wk-art-version"></div>' +
    '<div class="wk-art-display"></div><div class="wk-art-links"></div>' +
    '<details class="wk-art-details wk-source"><summary>产物详情与来源</summary><div></div></details>' +
    '</section></div></section>';
  const panel = query('.wk-art-panel');
  const collection = query('nav');
  const detail = query('.wk-art-detail');
  const stage = query('.wk-art-display');
  const text = query('input[type=search]');
  const type = query('[data-type]'), directory = query('[data-directory]'), sort = query('[data-sort]');
  const header = query('.wk-art-collectionHeading');
  const create = query('.wk-art-createAction');
  const links = query('.wk-art-links');
  const versionBar = query('.wk-art-version');
  const source = query('.wk-source');
  const newNotice = query('.wk-art-newNotice');
  const find = () => {
    const item = items.find(i => i.id === selected?.id);
    const version = item?.versions.find(v => v.id === selected?.versionId);
    return { item, version };
  };
  function choose(item, version = preferred(ctx, item), automatic = false) {
    selected = { id: item.id, versionId: version.id, automatic };
    created = [];
  }
  function initialSelection() {
    if (requested.runtime) {
      selected = { runtime: true, automatic: !requested.jobId && !requested.playtest };
      return;
    }
    if (requested.collection) return;
    const { recordingId, jobId, channel, path, sha256 } = requested;
    if (recordingId || jobId || path) {
      for (const item of items) {
        const v = item.versions.find(v => {
          if (recordingId) return v.recordingId === recordingId && (!sha256 || sha256 === v.sha256);
          if (path) return v.path === path && (!sha256 || sha256 === v.sha256);
          return v.jobId === jobId && item.kind === 'playable' && (!channel || channel === v.channel);
        });
        if (v) { choose(item, v); return; }
      }
      // Preview-only channels (e.g. Mintegral) need not appear as separate
      // delivery cards, but a history link can still request them directly.
      if (jobId && channel && ctx.jobs.some(j => j.id === jobId && j.previews?.some(p => p.id === channel)))
        selected = { runtime: true, jobId, channel };
      else warning = '此产物版本暂不可用';
      return;
    }
    const first = items.find(item => item.id === 'preview');
    if (first) choose(first, preferred(ctx, first), true);
    else if (!items.length && ctx.jobs.some(j => j.mode === 'preview' && ['queued', 'running'].includes(j.status))) {
      // A cold build can complete after the inventory is fetched. Keep its
      // progress visible and load the playable when that first build succeeds.
      selected = { runtime: true, automatic: true };
    }
  }

  function refreshItems() {
    const previous = new Set(items.map(item => item.id));
    items = catalog(ctx, inventory, runs);
    if (initial) initialSelection();
    else if (selected) {
      created = [...new Set([...created, ...items.filter(i => !previous.has(i.id) &&
        !(selected.automatic && i.id === 'preview')).map(i => i.id)])];
    }
    if (selected?.automatic) {
      // Keep the version selector, provenance and download attached to the
      // game still on screen until the new iframe really finishes booting.
      const primary = items.find(item => item.id === 'preview');
      const shown = stage.querySelector('iframe[data-ready=true]')?.dataset.jobId;
      if (primary) {
        const version = primary.versions.find(v => v.id === shown) || preferred(ctx, primary);
        selected = { id: primary.id, versionId: version.id, automatic: true };
      }
    }
    const dirs = [...new Set(items.map(i => i.directory))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const current = directory.value;
    setHTML(directory, '<option value="all">全部目录</option>' + dirs.map(dir =>
      '<option value="' + esc(dir) + '">' + (dir === 'dist' ? 'dist/（根目录）' : esc(dir + '/')) +
      '</option>').join(''));
    directory.value = dirs.includes(current) ? current : 'all';
    initial = false;
    render();
  }

  async function refresh(external = false) {
    if (!valid() || busy) return;
    busy = true;
    loadError = '';
    render();
    try {
      if (external) await ctx.refresh();
      if (!valid()) return;
      const [artifacts, videos] = await Promise.allSettled([
        ctx.request(ctx.api('works/inventory'), {}), ctx.request(ctx.api('playtest/list')),
      ]);
      if (!valid()) return;
      const notes = [];
      if (artifacts.status === 'fulfilled') {
        inventory = artifacts.value.items;
        if (artifacts.value.skipped) notes.push('已跳过 ' + artifacts.value.skipped + ' 项隐藏、链接、受限或过大的文件。');
      } else loadError = '产物暂时无法加载。' + artifacts.reason.message;
      if (videos.status === 'fulfilled') runs = videos.value.runs;
      else notes.push('试玩录像暂时无法读取。' + videos.reason.message);
      warning = notes.join(' ');
    } catch (error) { loadError = error.message; }
    finally {
      busy = false;
      if (valid()) refreshItems();
    }
  }

  function reset() {
    text.value = '';
    type.value = directory.value = 'all';
    sort.value = 'updatedDesc';
  }

  function render() {
    if (!valid()) return;
    const { item, version } = find();
    const runtime = !!selected?.runtime;
    const open = !!item && !!version || runtime;
    const expanded = !!ctx.maximized;
    const query = text.value.trim();
    const kind = type.value;
    const visible = filterAndSort(items, { query, kind, directory: directory.value, sort: sort.value });
    const filtered = !!(query || kind !== 'all' || directory.value !== 'all' || sort.value !== 'updatedDesc');
    panel.dataset.expanded = String(expanded);
    panel.querySelector('.wk-art-body').dataset.detail = String(open);
    panel.querySelector('.wk-art-filters').hidden = open && !expanded;
    panel.querySelector('[data-wk=clear-filters]').hidden = !filtered;
    header.firstElementChild.textContent = (filtered ? visible.length + ' / ' : '') + items.length + ' 个产物';
    header.querySelector('[data-wk=runtime]').hidden = !items.some(i => i.id === 'preview') || runtime;
    const reload = header.querySelector('[data-wk=refresh]');
    reload.disabled = busy;
    setHTML(reload, busy ? '<i class="wk-spin"></i>' : icon('refresh-cw', 15));
    const running = ctx.jobs.some(active) || submitting;
    create.hidden = initial || open || items.some(i => i.kind === 'playable');
    setHTML(create, action(ctx, 'generate', running ? '正在更新…' : '生成可玩预览', running ? 'loader' : 'play'));
    create.querySelector('button').disabled = running || !!ctx.project.issue;
    newNotice.hidden = !created.length;
    if (created.length) setHTML(newNotice, '<span>新增 ' + created.length + ' 个产物</span>' +
      action(ctx, 'back', '查看列表', '', 'wk-ghost'));
    setHTML(panel.querySelector('.wk-art-message'),
      (loadError ? '<p role="alert" class="wk-art-error">' + esc(loadError) + action(ctx, 'refresh', '重试') + '</p>' : '') +
      (warning ? '<p role="status" class="wk-art-note">' + esc(warning) + '</p>' : '') +
      (ctx.project.issue && !open ? '<p role="alert" class="wk-art-error">' + esc(ctx.project.issue) + '</p>' : ''));
    collection.hidden = open && !expanded;
    collection.setAttribute('aria-busy', String(busy));
    if (!collection.hidden) {
      setHTML(collection, initial ? '<div class="wk-art-empty" role="status"><i class="wk-spin"></i>正在加载产物…</div>' :
        visible.length ? '<div class="wk-art-items">' + visible.map(i => renderCard(ctx, i, i.id === selected?.id)).join('') + '</div>' :
        '<div class="wk-art-empty">' + icon('package', 26) +
        (items.length ? '<p>没有符合条件的产物</p>' : '<p>还没有产物</p>' +
          '<span>将完成的图片、视频、模型等产物放到项目 dist/ 目录后，即可在这里查看。工程源文件请在资产面板查看。</span>') +
        '</div>');
    }

    detail.hidden = !open;
    const nextKey = selected?.automatic ? 'automatic' : runtime ? 'runtime' :
      open ? item.id + ':' + version.id : '';
    if (childKey !== nextKey) {
      child?.destroy?.();
      child = null;
      childKey = nextKey;
      stage.replaceChildren();
      source.open = false;
      detail.scrollTop = 0;
    }
    if (!open) return;
    const current = item && version === preferred(ctx, item);
    const name = runtime ? (ctx.project.previewId ? '预览' : '生成可玩预览') : item.name;
    setHTML(panel.querySelector('.wk-art-detailHeading'),
      (!expanded || runtime ? action(ctx, 'back', '全部产物', 'arrow-left', 'wk-ghost') : '') +
      '<h3 title="' + esc(name) + '">' + esc(name) + '</h3>');
    versionBar.hidden = links.hidden = source.hidden = runtime;
    if (runtime) {
      stage.className = 'wk-art-display wk-art-runtime';
      if (!child) child = mountPreview(stage, ctx, { ...requested, ...selected });
      return;
    }
    const choices = item.versions.map((v, i) =>
      '<option value="' + esc(v.id) + '"' + (v.id === version.id ? ' selected' : '') + '>' +
      (item.id === 'preview' && ctx.project.previewId !== item.versions[0].id ?
        (v.id === ctx.project.previewId ? '当前 · ' : '') : !i ? '最新 · ' : '') +
      '版本 ' + (item.versions.length - i) + '</option>').join('');
    setHTML(versionBar,
      (expanded && !visible.includes(item) ? '<p class="wk-art-note">当前查看的产物不在筛选结果中。</p>' : '') +
      (!current && item.kind === 'playable' && !selected.automatic ?
        '<p class="wk-art-note" role="status">新预览已就绪，当前试玩将继续运行。</p>' : '') +
      (version.missing ? '<p class="wk-art-note">工作区里没有这个文件。当前展示已保存的版本。</p>' : '') +
      '<div class="wk-art-versionBar"><label class="wk-art-versionSelectGroup">版本' +
      '<select data-version aria-label="版本" class="wk-art-versionSelect">' + choices + '</select></label>' +
      (current ? '' : selected.automatic ? '<span>当前试玩</span>' :
        '<span>历史版本</span>' + action(ctx, 'latest', '查看最新', '', 'wk-ghost')) +
      link(ctx, version.download, '下载', version.filename || item.name) + '</div>');
    stage.className = 'wk-art-display wk-art-preview';
    if (!child && stage.childElementCount === 0) child = mountContents(stage, ctx, item, version, selected.automatic);
    links.hidden = !version.primary;
    setHTML(links, version.primary ? '<div class="wk-art-previewActions">' +
      action(ctx, 'remix', '保存为 Remix', 'save', 'wk-primary') +
      action(ctx, 'export', '导出 Playable', 'rocket') + '</div>' : '');
    setHTML(source.querySelector('div'), provenance(ctx, item, version));
  }

  async function perform(e) {
    const node = e.target.closest('[data-wk]');
    if (!node || !panel.contains(node) || stage.contains(node)) return;
    const { item, version } = find();
    switch (node.dataset.wk) {
      case 'refresh': await refresh(true); return;
      case 'clear-filters': reset(); break;
      case 'back': selected = null; created = []; break;
      case 'runtime': selected = { runtime: true }; break;
      case 'generate':
        if (ctx.jobs.some(active) || submitting) return;
        selected = { runtime: true, automatic: true };
        submitting = true;
        render();
        try { await ctx.build('preview'); }
        catch (error) { loadError = error.message; }
        finally { submitting = false; render(); }
        return;
      case 'select': {
        const target = items.find(i => i.id === node.dataset.value);
        if (target) choose(target);
        break;
      }
      case 'latest': if (item) choose(item, preferred(ctx, item), item.id === 'preview'); break;
      case 'remix': ctx.open('remixes', { action: 'save', jobId: version.jobId }); return;
      case 'export':
        if (version.sourceHash && ctx.project.sourceHash && version.sourceHash !== ctx.project.sourceHash &&
            !await ctx.confirm('当前项目文件与此版本不同。继续将使用当前项目文件导出。', '确认导出版本')) return;
        if (valid()) ctx.open('export', { jobId: version.jobId, configure: true });
        return;
      case 'source':
        await ctx.open('agent', { sessionId: version.sessionId });
        if(version.turnId)ctx.emit('focusTurn',{projectId:ctx.project.id,sessionId:version.sessionId,turnId:version.turnId});
        return;
      case 'git':return ctx.open('git',{commit:version.gitCommit||version.gitTurnCommit});
      case 'tracking':
      case 'history': ctx.open(node.dataset.wk, { jobId: version.jobId, channel: version.channel }); return;
      default: return;
    }
    render();
  }

  handleDownloads(versionBar, ctx, signal);
  panel.addEventListener('click', e => perform(e).catch(err => reportError(ctx, err)), { signal });
  panel.addEventListener('input', e => {
    if (e.target === text || e.target === type || e.target === directory || e.target === sort) render();
  }, { signal });
  panel.addEventListener('change', e => {
    if (!e.target.matches('[data-version]')) return;
    const { item } = find();
    const v = item?.versions.find(v => v.id === e.target.value);
    if (v) { choose(item, v, item.id === 'preview' && preferred(ctx, item) === v); render(); }
  }, { signal });
  collection.addEventListener('error', e => {
    if (e.target.tagName === 'IMG') {
      e.target.hidden = true;
      e.target.nextElementSibling.hidden = false;
    }
  }, { capture: true, signal });
  const stateKey = () => JSON.stringify([ctx.project?.previewId, ctx.project?.issue,
      ctx.jobs.map(job => [job.id, job.status, job.sessionId,job.gitCommit,job.gitTurnCommit])]);
  lastState = stateKey();
  const off = [ctx.on('state', () => {
    if (!valid() || initial || lastState === stateKey()) return;
    lastState = stateKey();
    refreshItems();
  }), ctx.on('previewReady', event => {
    if (!valid() || !selected?.automatic || !event?.iframe || !stage.contains(event.iframe)) return;
    const primary = items.find(item => item.id === 'preview');
    const version = primary?.versions.find(v => v.id === event.jobId);
    if (!version || selected.versionId === version.id) return;
    selected = { id: primary.id, versionId: version.id, automatic: true };
    render();
  }), ctx.on('fileChanged', event => {
    if (event?.path?.startsWith('dist/') || event?.paths?.some(p => p.startsWith('dist/'))) refresh();
  }), ctx.on('layout', render)];
  refresh();
  return { destroy() {
    alive = false;
    lifecycle.abort();
    off.forEach(fn => fn?.());
    child?.destroy?.();
  } };
}
