import { active, action, available, cancel, channelTitle, copy, handleDownloads, hostName, jobType, link, reportError,
  setHTML, showLog, workUrl } from './common.js';
import { deviceGroups, dimension, fitFrame, initialDevice, rotate, selectDevice, shellHTML, updateClock } from './viewport.js';
import { isErrorEvent, downloadJSON } from './events.js';
import { channelsHTML, trackingPanel } from './tracking.js';
import { player } from './player.js';

const controls = new Map();
const languages = {
  en: 'English', zh: '简体中文', 'zh-TW': '繁體中文', ja: '日本語', ko: '한국어',
  de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português', it: 'Italiano',
  hi: 'हिन्दी', bn: 'বাংলা', ur: 'اردو', ar: 'العربية', tr: 'Türkçe', ru: 'Русский',
  ms: 'Bahasa Melayu', id: 'Bahasa Indonesia', th: 'ไทย', vi: 'Tiếng Việt',
};

function options(device) {
  let html = '<option value="device">默认设备</option>';
  for (const group of deviceGroups) {
    html += '<optgroup label="' + group.label + '">' +
      group.sizes.map(size => {
        const id = size.join('x');
        return '<option value="' + id + '">' +
          (device.id === id ? [device.width, device.height] : size).join(' × ') + '</option>';
      }).join('') + '</optgroup>';
  }
  return html + '<option value="custom">自定义尺寸' +
    (device.id === 'custom' ? ' · ' + device.width + ' × ' + device.height : '') + '</option>';
}

function content(ctx) {
  const btn = (id, title, icon, type = 'wk-ghost') => action(ctx, id, title, icon, 'wk-square ' + type);
  return '<div class="wk-player"><div class="wk-notices"></div>' +
    '<section class="wk-surface" aria-label="预览" tabindex="-1">' +
    '<div class="wk-dialog-title"><strong>预览</strong>' + btn('restore', '关闭', 'x') + '</div>' +
    '<div class="wk-placeholder"></div><div class="wk-live" hidden>' +
    '<div class="wk-toolbar"><div class="wk-resolutions">' +
    '<span class="wk-device-icon" tabindex="0"></span>' +
    '<select class="wk-input wk-devices" aria-label="参考尺寸" data-size></select>' +
    '<form class="wk-custom" novalidate hidden>' +
    '<input class="wk-input" aria-label="视口宽度" type="number" inputmode="numeric" min="100" max="4096" step="1" name="width">' +
    '<span>×</span><input class="wk-input" aria-label="视口高度" type="number" inputmode="numeric" min="100" max="4096" step="1" name="height">' +
    '<button class="wk-btn" type="submit">应用</button><small role="alert" hidden>宽高请输入 100–4096 之间的整数。</small>' +
    '</form><label class="wk-language" hidden>' + ctx.icon('languages', 14) +
    '<select aria-label="预览语言"></select></label></div>' +
    '<div class="wk-tools">' + btn('expand', '放大预览', 'maximize-2') + btn('build', '更新预览', 'play', 'wk-primary') +
    '<span class="wk-share">' + btn('open', '在新标签页打开', 'share') + btn('copy', '复制预览链接', 'copy') + '</span>' +
    btn('rotate', '切换为横屏', 'rotate-ccw') + btn('reload', '刷新预览', 'refresh-cw') +
    '</div></div><div class="wk-stage">' + shellHTML() + '</div></div></section>' +
    '<details class="wk-diagnostics"><summary><b>诊断</b><span class="wk-errors" hidden></span>' +
    '<span>仅预览构建包含诊断；交付包不包含。</span></summary>' +
    '<div class="wk-context"></div><div class="wk-report"></div>' +
    '<div class="wk-actions">' + action(ctx, 'copy-report', '复制 JSON') +
    action(ctx, 'download-report', '下载 JSON') + action(ctx, 'clear-report', '清空', '', 'wk-ghost') +
    '</div></details></div><aside class="wk-drawer" hidden></aside>';
}

export function mountPreview(el, ctx, detail = ctx.detail || {}) {
  const { esc, icon } = ctx;
  const query = selector => el.querySelector(selector);
  const projectId = ctx.project.id;
  const manual = detail.artifactId;
  const tracking = ctx.view === 'tracking';
  let selected = detail.jobId || null;
  if (selected === ctx.project.previewId && !detail.pinned) selected = null;
  let host = detail.channel || 'applovin';
  let catalog = ctx.data.channels || [];
  let device = controls.get(projectId) || initialDevice();
  let locale = '', disposed = false, submitting = false, expanded = false;
  const languageKey = 'pc:language:' + projectId;
  if (!manual) {
    try {
      const saved = localStorage.getItem(languageKey);
      if (Object.hasOwn(languages, saved)) locale = saved;
    } catch { /* Private browsing may disable persistent preferences. */ }
  }
  let problem = '', rejected = '', trackingUI, recorder, recorderFrame, recorderSeq = 0;
  let side = detail.playtest ? 'record' : tracking ? 'tracking' : '';
  let closeModal;
  const stop = new AbortController();
  const { signal } = stop;
  const jobs = () => ctx.jobs.filter(job => job.projectId === projectId);
  const resolve = id => jobs().find(job => job.id === id);
  const successful = id => jobs().find(job => job.id === id && job.status === 'success');
  const valid = () => !disposed && ctx.project?.id === projectId;

  el.innerHTML = '<div class="wk-holder"><div class="wk-layout">' + content(ctx) + '</div></div>';
  const surface = query('.wk-surface');
  const stage = query('.wk-stage');
  const bar = query('.wk-toolbar');
  const drawer = query('.wk-drawer');
  const sizes = query('[data-size]');
  const custom = query('.wk-custom');
  const report = query('.wk-diagnostics');
  const button = id => bar.querySelector('[data-wk="' + id + '"]');

  const game = player(query('[data-preview-viewport]'), ctx, {
    changed(slot) {
      rejected = '';
      problem = slot.runtimeError || '';
      showDrawer();
      status();
      showTelemetry();
      ctx.emit('previewReady', { projectId, jobId: slot.job?.id, channel: slot.item?.id, iframe: slot.frame });
    },
    failed(reason, slot) {
      problem = reason;
      rejected = slot.src;
      status();
    },
    telemetry: showTelemetry,
  });

  function frameTarget() {
    if (manual) return {
      title: detail.name || '预览', src: workUrl(ctx, 'view', { artifactId: manual }),
      scope: projectId + '/' + manual, manual: true,
    };
    const job = successful(selected || ctx.project.previewId);
    if (!job) return;
    const choices = available(job);
    const item = choices.find(item => item.id === host) ||
      choices.find(item => item.id === 'applovin') || choices[0];
    if (!item) return;
    const params = { job: job.id, channel: item.id };
    if (locale) params.lng = locale;
    return {
      job, item, host: hostName(item, catalog), scope: projectId + '/' + job.id + '/' + item.id,
      title: ctx.project.name + ' · ' + channelTitle(item, catalog) + ' 试玩',
      src: workUrl(ctx, 'view', params),
    };
  }

  function sync(force = false) {
    if (!valid()) return;
    const target = frameTarget();
    if (force || target && ![game.current?.src, game.pending?.src, rejected].includes(target.src))
      problem = rejected = '';
    if (target) {
      query('.wk-live').hidden = false;
      fitFrame(stage, device);
      game.load(target, force);
    }
    status();
    showTelemetry();
  }

  function status() {
    if (!valid()) return;
    const latest = jobs()[0];
    const job = game.current?.job || game.pending?.job;
    const building = jobs().find(active);
    const busy = !!building || submitting;
    const stale = job?.sourceHash && ctx.project.sourceHash && job.sourceHash !== ctx.project.sourceHash;
    const historical = job && job.id !== ctx.project.previewId;
    const blocked = !!selected && selected !== ctx.project.previewId;
    const failure = !busy && latest?.status === 'failed' && !manual;
    const canPlay = !!(game.current || game.pending);
    const issue = ctx.project.issue;
    const notices = [];
    const build = button('build');
    const buildLabel = busy ? '正在更新…' : '更新预览';
    build.hidden = !!manual || !!detail.pinned;
    build.disabled = busy || blocked || !!issue;
    build.setAttribute('aria-label', buildLabel);
    build.title = buildLabel;
    setHTML(build, busy ? '<i class="wk-spin"></i>' : icon('play', 14));
    for (const id of ['open', 'copy', 'reload']) button(id).disabled = !game.current && !game.pending;
    if (building && !manual) {
      notices.push('<div class="wk-notice" role="status"><i class="wk-spin"></i><span>' +
        esc(building.stage) + ' · ' + Number(building.progress) + '%' +
        (game.current ? '，正显示上次试玩。' : '') + '</span>' +
        action(ctx, 'log', '日志', '', 'wk-ghost', building.id) +
        action(ctx, 'cancel', '取消任务', '', 'wk-ghost', building.id) + '</div>');
    } else if (failure) {
      notices.push('<div class="wk-notice wk-error" role="alert"><span>' + jobType(latest) + '失败。' +
        (canPlay ? '最新修改未生效，保留上次试玩。' : '') + esc(latest.error || latest.stage) + '</span>' +
        action(ctx, 'log', '查看完整日志', '', 'wk-ghost', latest.id) + '</div>');
    } else if (!manual && latest?.status === 'cancelled') {
      notices.push('<div class="wk-notice" role="status">已取消' + jobType(latest) + '。' +
        (canPlay ? '当前显示上一次成功构建。' : '') + '</div>');
    }
    if (issue && !manual)
      notices.push('<div class="wk-notice wk-error" role="alert">' + esc(issue) + '</div>');
    if (problem) {
      notices.push('<div class="wk-notice wk-error" role="alert"><span>' +
        (game.current && rejected && rejected !== game.current.src ? '新版载入失败，保留上次试玩。' : '') +
        esc(problem) + '</span>' + action(ctx, 'reload', '重试', 'refresh-cw', 'wk-ghost') + '</div>');
    }
    if (blocked && !detail.pinned) {
      notices.push('<div class="wk-notice" role="status"><span>' +
        (successful(selected) ? '历史版本 · ' + esc(selected) : '此产物版本暂不可用。') + '</span>' +
        action(ctx, 'latest', '查看最新', '', 'wk-ghost') + '</div>');
    } else if (stale && !failure && !busy && !historical && !manual) {
      notices.push('<div class="wk-notice" role="status"><span>项目文件已修改，当前试玩仍是构建 ' +
        esc(job.id) + '。</span>' + action(ctx, 'build', '更新预览', 'play') + '</div>');
    }
    if (game.pending && game.current)
      notices.push('<div class="wk-notice" role="status"><i class="wk-spin"></i>正在载入预览，当前试玩将继续运行。</div>');
    setHTML(query('.wk-notices'), notices.join(''));
    const placeholder = query('.wk-placeholder');
    placeholder.hidden = canPlay;
    query('.wk-live').hidden = !canPlay;
    if (canPlay) return;
    const unavailable = problem || issue || failure || blocked;
    const generate = action(ctx, 'build', '生成预览', 'play', 'wk-primary');
    setHTML(placeholder, busy && !manual ?
      '<i class="wk-spin"></i><h3 role="status">正在生成预览</h3>' :
      '<span>' + icon('play', 28) + '</span><h3>' +
      (unavailable ? '预览暂不可用' : '预览你的作品') + '</h3>' +
      (unavailable ? '' : '<p>此项目尚无预览。根据项目文件生成后，即可在这里试玩。</p>') +
      (!manual && !blocked && !issue ? generate : ''));
  }

  function showTelemetry() {
    const slot = game.current;
    const data = slot?.diagnostics;
    const count = data?.events.filter(isErrorEvent).length || 0;
    const badge = query('.wk-errors');
    badge.hidden = !count;
    badge.textContent = count;
    trackingUI?.draw(slot, catalog);
    if (!report.open) return;
    const context = query('.wk-context');
    if (slot?.job) {
      const { job, item } = slot;
      const href = workUrl(ctx, 'download', { job: job.id, channel: item.id });
      setHTML(context, '<div class="wk-actions"><code title="构建编号">' + esc(job.id) + '</code>' +
        (!trackingUI ? channelsHTML(ctx, slot, catalog) : '') +
        link(ctx, href, '下载', item.filename) + action(ctx, 'log', '日志', '', '', job.id) +
        action(ctx, 'tracking', '埋点验证', 'activity') + action(ctx, 'record', '试玩录像', 'video') + '</div>');
    } else setHTML(context, '');
    setHTML(query('.wk-report'), data ? '<ul>' + data.events.slice(-20).map(e =>
      '<li' + (isErrorEvent(e) ? ' class="wk-error"' : '') + '><code>' +
      esc(e.type) + '</code> ' + esc(e.message || e.url || (e.fps != null ? e.fps + ' FPS' : '')) + '</li>').join('') +
      '</ul>' : '<p>还没有运行时诊断事件</p>');
    report.querySelectorAll('.wk-actions:last-child > [data-wk$="-report"]').forEach(b => { b.disabled = !data; });
  }

  function closeDrawer() {
    recorderSeq++;
    recorder?.destroy?.();
    recorder = recorderFrame = null;
    trackingUI?.destroy();
    trackingUI = null;
    drawer.replaceChildren();
    drawer.hidden = true;
  }

  async function showDrawer() {
    if (!valid()) return;
    if (side === 'tracking' && trackingUI || side === 'record' && recorderFrame &&
        recorderFrame === game.current?.frame) return;
    closeDrawer();
    if (!side || side === 'record' && !game.current?.job) return;
    drawer.hidden = false;
    const head = action(ctx, 'drawer-close', '收起面板', 'x', 'wk-ghost wk-square');
    if (side === 'tracking') {
      drawer.innerHTML = head + '<section class="wk-tracker"></section>';
      trackingUI = trackingPanel(query('.wk-tracker'), ctx, chooseHost);
      trackingUI.draw(game.current, catalog);
    } else {
      const epoch = ++recorderSeq;
      const slot = game.current;
      recorderFrame = slot.frame;
      drawer.innerHTML = head + '<section class="pc-playtest"></section>';
      const body = query('.pc-playtest');
      try {
        const mod = await import('../playtest.js');
        if (epoch !== recorderSeq || !valid()) return;
        recorder = mod.mount(body, ctx, { iframe: slot.frame, jobId: slot.job.id,
          channel: slot.item.id, plan: detail.plan, exportVideo: detail.exportVideo });
      } catch (error) {
        body.textContent = '试玩录像暂不可用。' + error.message;
      }
    }
  }

  function chooseHost(id) {
    if (id) { host = id; sync(); }
    else showTelemetry();
  }

  function renderControls() {
    controls.set(projectId, device);
    sizes.innerHTML = options(device);
    sizes.value = device.id;
    const customMode = device.id === 'custom';
    custom.hidden = !customMode;
    custom.querySelector('small').hidden = true;
    for (const input of custom.querySelectorAll('input')) {
      input.value = device[input.name] || '';
      input.removeAttribute('aria-invalid');
    }
    const selectedType = deviceGroups.find(g => g.sizes.some(s => s.join('x') === device.id))?.device ||
      (customMode ? 'custom' : 'mobile');
    const [symbol, title] = {
      mobile: ['smartphone', '手机预览'], tablet: ['tablet', '平板预览'],
      desktop: ['monitor', '桌面预览'], custom: ['monitor', '预览'],
    }[selectedType];
    const type = query('.wk-device-icon');
    type.title = title;
    type.setAttribute('aria-label', title);
    type.innerHTML = icon(symbol, 14);
    const rotateButton = button('rotate');
    rotateButton.title = device.orientation === 'portrait' ? '切换为横屏' : '切换为竖屏';
    rotateButton.setAttribute('aria-label', rotateButton.title);
    fitFrame(stage, device);
  }

  function enlarge(on) {
    if (expanded === on) return;
    expanded = on;
    button('expand').hidden = on;
    if (on) {
      surface.setAttribute('popover', 'manual');
      surface.setAttribute('role', 'dialog');
      surface.classList.add('wk-expanded');
      surface.showPopover?.();
      surface.focus();
    } else {
      surface.hidePopover?.();
      surface.removeAttribute('popover');
      surface.removeAttribute('role');
      surface.classList.remove('wk-expanded');
      if (!disposed) button('expand').focus();
    }
    fitFrame(stage, device);
  }

  async function handle(click) {
    const node = click.target.closest('[data-wk]');
    if (!node || !el.contains(node)) return;
    const id = node.dataset.wk;
    const slot = game.current || game.pending;
    const url = slot && new URL(slot.src, location.origin).href;
    switch (id) {
      case 'build':
        if (submitting || jobs().some(active)) return;
        submitting = true;
        problem = '';
        status();
        try { await ctx.build('preview'); }
        catch (error) { problem = error.message; }
        finally { submitting = false; sync(); }
        break;
      case 'rotate': device = rotate(device); renderControls(); break;
      case 'reload': sync(true); break;
      case 'expand': enlarge(true); break;
      case 'restore': enlarge(false); break;
      case 'open': if (url) window.open(url, '_blank', 'noopener,noreferrer'); break;
      case 'copy': if (url) await copy(ctx, url, '预览链接已复制，仅本机可用。', '本机预览链接'); break;
      case 'latest': selected = null; sync(); break;
      case 'log': closeModal = showLog(ctx, resolve(node.dataset.value)); break;
      case 'cancel': await cancel(ctx, resolve(node.dataset.value)); break;
      case 'tracking':
      case 'record':
        side = side === id ? '' : id;
        if (side) report.open = false;
        showDrawer();
        showTelemetry();
        break;
      case 'drawer-close':
        side = '';
        closeDrawer();
        showTelemetry();
        break;
      case 'copy-report':
        if (slot?.diagnostics) await copy(ctx, JSON.stringify(slot.diagnostics), '已复制诊断 JSON');
        break;
      case 'download-report':
        if (slot?.diagnostics) downloadJSON((slot.job?.id || manual || 'preview') + '-diagnostics.json', slot.diagnostics);
        break;
      case 'clear-report':
        if (slot) slot.diagnostics = undefined;
        showTelemetry();
        break;
    }
  }

  handleDownloads(el, ctx, signal);
  el.addEventListener('click', e => { handle(e).catch(err => reportError(ctx, err)); }, { signal });
  sizes.addEventListener('change', () => {
    const fallback = device.orientation === 'portrait' ? [454, 889] : [964, 404];
    const size = device.width ? [device.width, device.height] : fallback;
    device = selectDevice(sizes.value, device, size);
    renderControls();
  }, { signal });
  custom.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = [...custom.querySelectorAll('input')];
    const values = inputs.map(input => dimension(input.value));
    inputs.forEach((input, i) => input.setAttribute('aria-invalid', String(!values[i])));
    if (!values.every(Boolean)) {
      custom.querySelector('small').hidden = false;
      inputs[values.findIndex(n => !n)].focus();
      return;
    }
    device = selectDevice('custom', device, values);
    renderControls();
  }, { signal });
  report.addEventListener('toggle', showTelemetry, { signal });
  report.addEventListener('change', e => {
    if (e.target.matches('[data-host]')) chooseHost(e.target.value);
  }, { signal });
  document.addEventListener('keydown', e => {
    if (expanded && e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      enlarge(false);
    }
  }, { signal });
  surface.addEventListener('click', e => {
    if (!expanded || e.target !== surface) return;
    const r = surface.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) enlarge(false);
  }, { signal });
  const resize = new ResizeObserver(() => fitFrame(stage, device));
  resize.observe(stage);
  const interval = setInterval(() => updateClock(stage), 10000);
  updateClock(stage);
  renderControls();
  const off = [ctx.on('state', () => sync()), ctx.on('fileChanged', () => {
    trackingUI?.rescan();
  })];
  if (!manual) {
    ctx.request(ctx.api('delivery/catalog')).then(result => {
      if (!valid()) return;
      catalog = result.channels;
      for (const slot of [game.current, game.pending]) if (slot) slot.host = hostName(slot.item, catalog);
      showTelemetry();
    }).catch(() => { /* Catalog names are optional, use the build identifiers. */ });
    ctx.request(ctx.api('params/list')).then(info => {
      if (!valid()) return;
      const locales = info.locales?.filter(code => Object.hasOwn(languages, code));
      if (!locales?.length) return;
      const language = query('.wk-language');
      language.hidden = false;
      const select = language.querySelector('select');
      select.title = '预览语言，仅应用于 SDK 多语言文案';
      select.innerHTML = '<option value="">预览语言</option>' +
        locales.map(code => '<option value="' + esc(code) + '">' + languages[code] + '</option>').join('');
      select.value = locale;
      select.addEventListener('change', () => {
        locale = select.value;
        try { localStorage.setItem(languageKey, locale); } catch { /* Session only. */ }
        ctx.emit('previewLocale', { projectId, locale });
        sync();
      }, { signal });
      off.push(ctx.on('previewLocale', change => {
        if (!valid() || change.projectId !== projectId || change.locale === locale ||
            change.locale && !locales.includes(change.locale)) return;
        select.value = locale = change.locale || '';
        sync();
      }));
    }).catch(() => { /* Projects with no language profile retain their own default. */ });
  }
  showDrawer();
  sync();
  return {
    destroy() {
      disposed = true;
      stop.abort();
      enlarge(false);
      off.forEach(unsubscribe => unsubscribe?.());
      closeModal?.();
      closeDrawer();
      clearInterval(interval);
      resize.disconnect();
      game.destroy();
    },
  };
}
