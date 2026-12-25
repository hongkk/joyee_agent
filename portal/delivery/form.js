import { batch as b, build as g, delivery as d } from './zh.js';

export const text = (template, args) => template.replace(/\{(\w+)\}/g, (_, key) => args[key] ?? '');
export const bytes = (value) => {
  if (!Number.isFinite(value)) return '—';
  if (value < 1024) return value + ' B';
  if (value < 1048576) return (value / 1024).toFixed(1) + ' KB';
  return (value / 1048576).toFixed(2).replace(/\.?0+$/, '') + ' MB';
};

// BatchExportConfig and redirect range/ID rules, 76f1e006548bd11f.js
// module 197881 and c68e76f45019cbdd.js module 15258. FULL stays locked.
const kinds = ['clicks', 'shots', 'seconds'];
const kindNames = { clicks: b.kindClicks, shots: b.kindShots, seconds: b.kindSeconds };
const rangeErrors = { clicks: b.invalidClicks, shots: b.invalidShots, seconds: b.invalidSeconds };
const defaultSelection = () => ({ clicks: [1, 2, 3, 4, 5], shots: [], seconds: [30], redirect: true, unlimited: true });
const sortValues = (values) => [...new Set(values)].sort((a, b) => a - b);
export function versionIds(selection) {
  if (!selection) return ['FULL'];
  const count = (n, key) => n + key + (n > 1 ? 'S' : '');
  return ['FULL', ...(selection.redirect ? ['REDIRECT'] : []),
    ...sortValues(selection.clicks).map((n) => count(n, 'CLICK')),
    ...sortValues(selection.shots).map((n) => count(n, 'SHOT')),
    ...sortValues(selection.seconds).map((n) => n + 'S')];
}
export const active = (job) => ['running', 'queued'].includes(job.status);
const checked = (on) => on ? ' checked' : '';
const disabled = (on) => on ? ' disabled' : '';
const selected = (on) => on ? ' selected' : '';
const formHTML = (ctx, label, id, value, options = '') =>
  `<label class="dl-label">${label}<input name="${id}" value="${ctx.esc(value || '')}" ${options}></label>`;
const chip = (ctx, action, id, label, on, hint = '', locked = false) =>
  `<button type="button" class="dl-btn dl-chip" data-action="${action}" data-key="${id}" aria-pressed="${on}"${locked ? ' aria-disabled="true"' : ''} title="${ctx.esc(hint)}">${on ? ctx.icon('check', 14) : ''}${ctx.esc(label)}</button>`;
function formatCounts(selection, channels) {
  return { versions: versionIds(selection).length, channels: channels.length,
    total: versionIds(selection).length * channels.length };
}

export function showSpecs(el, ctx, channel) {
  const { spec, format } = channel;
  const rows = channel.id === 'adikteev' && spec.zipItems ? spec.zipItems : spec.items;
  const dialog = document.createElement('dialog');
  dialog.className = 'dl-modal dl-specs';
  dialog.setAttribute('aria-label', g.platformSpecs);
  dialog.innerHTML = `<header class="dl-modal-title"><div>
      <h2>${ctx.esc(spec.nameZh)} · ${g.platformSpecs}</h2>
      <p>原站历史规格 · Cocos</p>
    </div><button type="button" class="dl-btn dl-ghost dl-square" aria-label="关闭">${ctx.icon('x', 17)}</button></header>
    <div class="dl-body">
      <div class="dl-spec-line"><span>${g.specs.defaultFormatLabel} <b>${format.toUpperCase()}</b></span>
        <span>${g.specs.maxSizeLabel} <b>${ctx.esc(channel.maxSizeText)}</b></span></div>
      <div class="dl-tablewrap"><table><thead><tr><th>${g.specs.columnLabel}</th><th>${g.specs.columnRequirement}</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th>${ctx.esc(r.labelZh)}</th><td>${ctx.esc(r.valueZh)}</td></tr>`).join('')}</tbody></table></div>
      <p class="dl-muted">Devkit · ${ctx.esc(channel.devkitId)} · ${channel.protocol.toUpperCase()} · ${ctx.esc(channel.files.join(' / '))}</p>
      <p class="dl-muted">${channel.id === 'moloco' ? '此版本的 Devkit 使用 Facebook SDK 适配 Moloco。' : ''}
      以上为原站页面内的参考说明，最终以平台最新审核要求为准。</p>
    </div>`;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  el.appendChild(dialog);
  dialog.showModal();
}

export function configure(el, ctx, catalog, { batch = false, settings, onSubmitted, embedded = false, confirmOnly = false }) {
  const draft = structuredClone(settings || ctx.project.settings || catalog.defaults);
  const opt = catalog.optimization || {};
  for (const [key, allowed] of Object.entries({
    compressImages: opt.images, convertToWebP: opt.images, cssMinify: opt.css, jsMinify: opt.js,
  })) draft[key] = !!allowed && (draft[key] ?? true);
  draft.imageQuality ??= 75;
  const all = catalog.channels;
  const byId = new Map(all.map((channel) => [channel.id, channel]));
  let chosen = new Set(batch && !settings ? all.map((c) => c.id) : draft.channels);
  const selection = batch ? structuredClone(settings?.redirectSelection || defaultSelection()) : null;
  const channels = () => all.filter((c) => chosen.has(c.id));
  const counts = () => formatCounts(selection, channels());
  const { icon, esc } = ctx;
  let kind = 'clicks';
  let step = batch && !confirmOnly ? 0 : 1;
  let saving = false;
  let optionsOpen = false;
  let estimate = null;
  let pendingPlan = 0;
  let formError = '';
  let example = !draft.android && !draft.ios;
  const dialog = document.createElement(embedded ? 'div' : 'dialog');
  dialog.className = embedded ? 'dl-root dl-batch-view' : 'dl-modal dl-builder';
  dialog.setAttribute('aria-label', batch ? b.title : g.createTitle);
  const q = (key) => dialog.querySelector(key);
  const setError = (message) => {
    formError = message || '';
    const p = q('.dl-form-error');
    if (p) { p.textContent = formError; p.hidden = !formError; }
  };
  const optionHtml = (id, label, hint, on) =>
    `<label class="dl-check"><input type="checkbox" name="${id}"${checked(on)}><span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;

  function batchStep() {
    const conditionChips = kinds.map((key) => selection[key].map((n) => {
      const label = n + (key === 'seconds' ? 's' : kindNames[key]);
      return `<button type="button" class="dl-btn dl-chip" data-action="remove" data-key="${key}" data-value="${n}" aria-pressed="true" aria-label="${text(b.remove, { value: label })}">${label}${icon('x', 12)}</button>`;
    }).join('')).join('');
    const range = catalog.limits[kind];
    return `<div class="dl-config-row"><span>${b.conditions}</span><div class="dl-stack">
      <div class="dl-flex">${chip(ctx, '', '', b.fullOption, true, b.fullHint, true)}
      ${chip(ctx, 'redirect', '', b.redirectOption, selection.redirect, b.redirectHint)}${conditionChips}</div>
      <div class="dl-flex dl-conditions">
        <select name="kind" aria-label="${b.conditionKind}">${kinds.map((key) => `<option value="${key}"${selected(kind === key)}>${kindNames[key]}</option>`).join('')}</select>
        <input type="number" name="conditionValue" aria-label="${b.value}" placeholder="${b.value}" min="${range.min}" max="${range.max}" step="1" inputmode="numeric">
        <button type="button" class="dl-btn dl-square" data-action="add" aria-label="${b.add}" title="${b.add}">${icon('plus', 15)}</button>
      </div>
      <div class="dl-controls"><button type="button" data-action="clear-conditions"${disabled(!conditionChips)}>${b.clearAll}</button></div>
      <div class="dl-hints"><ul>${Object.entries(b.conditionHints)
        .filter(([key]) => key !== 'shot' || kind === 'shots' || selection.shots.length)
        .map(([, hint]) => `<li>${hint}</li>`).join('')}</ul>
        <p>${b.conditionsNote}</p></div>
    </div></div>
    <div class="dl-config-row"><span>${b.channels}</span><div class="dl-stack">
      <div class="dl-flex">${all.map((c) => chip(ctx, 'channel', c.id, c.name, chosen.has(c.id),
        c.format.toUpperCase() + ' · ' + c.maxSizeText)).join('')}</div>
      <div class="dl-controls"><button type="button" data-action="select-all"${disabled(chosen.size === all.length)}>${b.selectAll}</button>
        <button type="button" data-action="clear"${disabled(!chosen.size)}>${b.clearAll}</button>${b.formatHint}</div>
    </div></div>
    <div class="dl-batch-total"><p>${chosen.size ? text(b.summary, counts()) : b.noneSelected}</p>
      <p class="dl-muted">在确认弹窗里填写商店链接和压缩设置，提交时保存工程快照。</p></div>`;
  }
  function targetGrid() {
    const allSelected = chosen.size === all.length;
    return `<div class="dl-stack">
      <div class="dl-flex"><h3>${g.platform.label}</h3>
        <span class="dl-muted">${text(g.platform.selectedCount, { count: chosen.size, total: all.length })}</span>
        <button class="dl-btn dl-ghost dl-push" data-action="${allSelected ? 'clear' : 'select-all'}" type="button">${allSelected ? g.platform.deselectAll : g.platform.selectAll}</button>
      </div>
      <div class="dl-platforms">${all.map((c) => `<div class="dl-platform" data-on="${chosen.has(c.id)}">
        <label title="${esc(c.spec.nameZh)}"><input name="platform" type="checkbox" value="${c.id}"${checked(chosen.has(c.id))}>
        <span><b>${esc(c.name)}</b><small>${c.format.toUpperCase()} · ${c.sizeAdvisory ? '建议 ' : ''}5 MB</small></span></label>
        <button class="dl-btn dl-ghost dl-square" type="button" data-action="spec" data-key="${c.id}" title="${g.platformSpecs}" aria-label="${esc(c.name)} ${g.platformSpecs}">${icon('info', 14)}</button>
      </div>`).join('')}</div>
      <p class="dl-muted">${chosen.size > 1 ? g.platform.multiFormatHint : chosen.size ?
        text(g.format.hint, { format: channels()[0].format.toUpperCase(), maxSize: esc(channels()[0].maxSizeText) }) : g.platform.selectAtLeastOne}</p>
    </div>`;
  }
  function estimateHTML() {
    const t = g.sizeEstimate;
    const rows = estimate?.items?.filter((row) => row.redirectVersion === 'FULL');
    return `<div class="dl-box dl-stack"><div class="dl-flex">${icon('gauge', 16)}<b>${t.title}</b>
      <button type="button" class="dl-btn dl-push" data-action="plan"${disabled(!chosen.size)}>${icon('refresh-cw', 13)}检查包体与资产</button></div>
      <p class="dl-muted">最近一次完整版本的包体可作参考。若源码或优化参数不同，本次大小以导出结果为准。</p>
      ${opt.images ? `<div class="dl-compression">
        <label>${t.compressionMode}<select name="compressionMode">
          <option value="none"${selected(!draft.compressImages)}>${t.compressionNone}</option>
          <option value="custom"${selected(draft.compressImages)}>${t.compressionCustom}</option>
        </select></label>
        <label>${t.imageQuality} <span data-quality>${draft.imageQuality}%</span>
          <input type="range" aria-label="图片质量滑块" name="quality" min="40" max="95" step="1" value="${draft.imageQuality}"${disabled(!draft.compressImages)}>
        </label>
        <input type="number" aria-label="${t.imageQuality}" name="imageQuality" min="40" max="95" step="1" value="${draft.imageQuality}"${disabled(!draft.compressImages)}>
      </div>` : '<p class="dl-muted">未检测到本地 Sharp，导出时保留原图。</p>'}
      ${rows ? `<div class="dl-tablewrap"><table><thead><tr><th>${t.platform}</th><th>${t.format}</th><th>${t.status}</th><th>历史包体</th><th>${t.limitAndMargin}</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th>${esc(byId.get(r.channel)?.name)}</th><td>${r.format.toUpperCase()}</td>
        <td>${!r.lastBytes ? '待导出' : r.sameSource && r.sameOptions ? '同源同配置' : '历史记录'}</td>
        <td>${bytes(r.lastBytes)}</td>
        <td>${bytes(r.sizeLimitBytes)}${r.lastBytes ? ' / ' + text(r.lastBytes > r.sizeLimitBytes ? t.overBy : t.margin, { size: bytes(Math.abs(r.sizeLimitBytes - r.lastBytes)) }) : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${estimate?.assets ? `<details class="dl-rules"><summary>${icon('chevron-right',14)}${t.inspectAssets} · ${estimate.assets.count} 个 · ${bytes(estimate.assets.bytes)}</summary>
        <p class="dl-muted">按工程源文件大小列出最大的十项媒体资源，打包时可能裁剪、转换或移除。</p>
        <ul>${estimate.assets.largest.map((row) => `<li><code>${esc(row.path)}</code> · ${bytes(row.bytes)}</li>`).join('')}</ul>
      </details>` : ''}
    </div>`;
  }
  function configStep() {
    const auto = selection?.redirect ? channels().filter((c) => c.autoBlocked).map((c) => c.name) : [];
    const first = selection && kinds.some((key) => selection[key].length)
      ? channels().filter((c) => c.firstTapProtected).map((c) => c.name) : [];
    return `<div class="dl-two">
      ${formHTML(ctx, g.name.label, 'buildName', draft.buildName, 'maxlength="40" placeholder="' + g.name.placeholder + '"')}
      ${formHTML(ctx, '版本号', 'version', draft.version, 'maxlength="11" placeholder="1.0.0"')}
    </div>
    ${targetGrid()}
    <div class="dl-estimate">${estimateHTML()}</div>
    <div class="dl-box dl-stack"><div class="dl-flex">${icon('cpu', 16)}<b>检测到引擎</b></div>
      <span>Cocos Creator · ${esc(ctx.data.environment?.template || '3.8.6')} 模板</span>
      <p class="dl-muted">本机引擎 ${esc(ctx.data.environment?.engine || '待检测')} · Devkit · web-mobile。源文件未改动时可复用编译结果。</p>
    </div>
    <div class="dl-stack"><h3>${g.storeUrls.label}</h3>
      ${formHTML(ctx, g.storeUrls.ios, 'ios', draft.ios, 'type="url" placeholder="https://apps.apple.com/app/id…"')}
      ${formHTML(ctx, g.storeUrls.android, 'android', draft.android, 'type="url" placeholder="https://play.google.com/store/apps/details?id=…"')}
      ${optionHtml('example', '允许空白地址使用示例链接', '仅供本机测试，正式交付请填写两项应用地址。', example)}
      ${optionHtml('rememberStoreLinks', g.storeUrls.rememberLabel, '', draft.rememberStoreLinks !== false)}
    </div>
    ${selection ? `<div class="dl-stack"><h3>${g.redirectVersions.label}</h3>
      <code>${versionIds(selection).join(' · ')}</code><p>${text(g.redirectVersions.summary, counts())}</p>
      ${auto.length ? `<p class="dl-warn">${esc(auto.join('、'))} 禁用自动跳转，redirect 版本保留手动 CTA。</p>` : ''}
      ${first.length ? `<p class="dl-warn">${esc(first.join('、'))} 保留 SDK 的首次点击保护。</p>` : ''}
    </div>` : ''}
    <details class="dl-options"${optionsOpen ? ' open' : ''}><summary>${g.options.title}
      <span class="dl-muted">${draft.compress ? 'fflate' : '无压缩'}${draft.obfuscate ? ' · 混淆' : ''}</span>${icon('chevron-down', 16)}</summary>
      <div class="dl-stack">
      ${opt.images ? `<b>${g.options.imageGroup}</b>${optionHtml('convertToWebP', g.options.convertToWebP,
        '仅替换体积变小的静态图片，保留工程原图。', draft.convertToWebP)}` : ''}
      <b>${g.options.codeGroup}</b>
      ${opt.css ? optionHtml('cssMinify', g.options.cssMinify, '', draft.cssMinify) : ''}
      ${opt.js ? optionHtml('jsMinify', g.options.jsMinify, '仅精简业务脚本，保留 SDK 与引擎。', draft.jsMinify) : ''}
      ${optionHtml('compress', 'fflate 压缩', '压缩整个内嵌页面，加载时解压。', draft.compress)}
      ${optionHtml('obfuscate', 'JavaScript 混淆', '由 Cocos Devkit 执行二级代码混淆。', draft.obfuscate)}</div>
    </details>`;
  }
  function render({ preserve = true, focus } = {}) {
    const row = q('.dl-body');
    const pos = preserve ? row?.scrollTop || 0 : 0;
    if (row && q('.dl-options')) optionsOpen = q('.dl-options').open;
    if (embedded) {
      dialog.innerHTML = `<form novalidate><header class="dl-head">
        <div class="dl-title"><h2>${b.title}</h2><p>${b.subtitle}</p></div>
        <div class="dl-flex">
          <button class="dl-btn dl-primary" type="submit"${disabled(!chosen.size || ctx.jobs.some(active))}>${icon('package-open', 15)}${b.export}</button>
          <button class="dl-btn" type="button" data-action="records">${icon('history', 15)}${b.viewRecords}</button>
        </div>
      </header>
      <div class="dl-body"><section class="dl-config"><h3>${b.configTitle}</h3>${batchStep()}
        <p class="dl-form-error" role="alert"${formError ? '' : ' hidden'}>${esc(formError)}</p>
      </section></div></form>`;
      q('.dl-body').scrollTop = pos;
      if (focus) q(focus)?.focus({ preventScroll: true });
      return;
    }
    dialog.innerHTML = `<form novalidate><header class="dl-modal-title">
      <div><h2>${step ? g.createTitle : b.configTitle}</h2>
      <p>${step ? text(g.createDescription, { projectName: esc(ctx.project.name) }) : b.subtitle}</p></div>
      <button type="button" class="dl-btn dl-ghost dl-square" data-action="close" aria-label="关闭">${icon('x', 18)}</button>
    </header>
    ${batch && !confirmOnly ? `<div class="dl-steps"><span data-current="${!step}"><i>1</i>${b.configTitle}</span>
      ${icon('chevron-right', 13)}<span data-current="${!!step}"><i>2</i>${g.createTitle}</span></div>` : ''}
    <div class="dl-body">${step ? configStep() : batchStep()}</div>
    <p class="dl-form-error" role="alert"${formError ? '' : ' hidden'}>${esc(formError)}</p>
    <footer class="dl-modal-foot"><span class="dl-muted">${chosen.size ? text(b.summary, counts()) : b.noneSelected}</span>
      <button type="button" class="dl-btn dl-push" data-action="${batch && step && !confirmOnly ? 'back' : 'close'}">${batch && step && !confirmOnly ? '上一步' : d.cancel}</button>
      <button type="submit" class="dl-btn dl-primary"${disabled(!chosen.size || saving || ctx.jobs.some(active))}>${step ? icon('download', 14) + (saving ? '提交中…' : g.export) : '下一步'}</button>
    </footer></form>`;
    q('.dl-body').scrollTop = pos;
    if (focus) q(focus)?.focus({ preventScroll: true });
  }
  function saveInput(input) {
    const name = input.name;
    if (['buildName', 'version', 'android', 'ios'].includes(name)) draft[name] = input.value;
    if (['compress', 'obfuscate', 'rememberStoreLinks', 'cssMinify', 'jsMinify', 'convertToWebP'].includes(name))
      draft[name] = input.checked;
    if (name === 'compressionMode') draft.compressImages = input.value === 'custom';
    if (name === 'imageQuality' || name === 'quality') {
      const n = Math.min(95, Math.max(40, Math.round(Number(input.value))));
      draft.imageQuality = n;
      q('[data-quality]').textContent = n + '%';
      q(name === 'imageQuality' ? '[name=quality]' : '[name=imageQuality]').value = n;
    }
    if (name === 'example') example = input.checked;
  }
  function config() {
    const values = { ...draft, channels: channels().map((channel) => channel.id) };
    delete values.redirectSelection;
    if (selection) values.redirectSelection = structuredClone(selection);
    return values;
  }
  function toggle(id) {
    if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
    estimate = null;
    pendingPlan++;
    render({ focus: step ? 'input[value="' + id + '"]' : 'button[data-key="' + id + '"]' });
  }
  function add() {
    const input = q('[name=conditionValue]');
    const value = Number(input.value);
    const range = catalog.limits[kind];
    if (!input.value.trim() || !Number.isInteger(value) || value < range.min || value > range.max) {
      setError(text(rangeErrors[kind], range));
      input.focus();
      return;
    }
    selection[kind] = sortValues([...selection[kind], value]);
    render({ focus: '[name=conditionValue]' });
  }
  dialog.oninput = (event) => { setError(''); saveInput(event.target); };
  dialog.onchange = (event) => {
    const { target } = event;
    saveInput(target);
    if (target.name === 'platform') return toggle(target.value);
    if (target.name === 'kind') { kind = target.value; render({ focus: '[name=conditionValue]' }); }
    if (target.name === 'imageQuality') target.value = draft.imageQuality;
    if (estimate && ['quality', 'imageQuality', 'version', 'android', 'ios'].includes(target.name)) {
      pendingPlan++; estimate = null;
      q('.dl-estimate').innerHTML = estimateHTML();
    }
    if (['compress', 'obfuscate', 'compressionMode', 'cssMinify', 'jsMinify', 'convertToWebP'].includes(target.name)) {
      pendingPlan++; estimate = null; render({ focus: '[name=' + target.name + ']' });
    }
  };
  dialog.onkeydown = (event) => {
    if (event.key === 'Enter' && event.target.name === 'conditionValue' && !event.isComposing) {
      event.preventDefault(); setError(''); add();
    }
  };
  dialog.onclick = async (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn || saving) return;
    const { action, key } = btn.dataset;
    setError('');
    switch (action) {
      case 'records': return ctx.open('export');
      case 'close': dialog.close(); return;
      case 'spec': showSpecs(el, ctx, byId.get(key)); return;
      case 'select-all': chosen = new Set(all.map((c) => c.id)); estimate = null; pendingPlan++; break;
      case 'clear': chosen.clear(); estimate = null; pendingPlan++; break;
      case 'channel': return toggle(key);
      case 'redirect': selection.redirect = !selection.redirect; break;
      case 'add': return add();
      case 'remove': selection[key] = selection[key].filter((n) => n !== Number(btn.dataset.value)); break;
      case 'clear-conditions': for (const key of kinds) selection[key] = []; break;
      case 'back': step = 0; return render({ preserve: false });
      case 'plan': {
        const seq = ++pendingPlan;
        btn.disabled = true;
        try {
          const result = await ctx.request(ctx.api('delivery/plan'), config());
          if (seq === pendingPlan && dialog.isConnected) {
            estimate = result;
            q('.dl-estimate').innerHTML = estimateHTML();
          }
        } catch (e) {
          btn.disabled = false; setError(e.message);
        }
        return;
      }
      default: return;
    }
    render();
  };
  dialog.onsubmit = async (event) => {
    event.preventDefault();
    if (saving || ctx.jobs.some(active)) return;
    if (!chosen.size) return setError(b.noneSelected);
    setError('');
    if (embedded) {
      if (!el.querySelector('.dl-builder[open]'))
        configure(el, ctx, catalog, { batch: true, settings: config(), onSubmitted, confirmOnly: true });
      return;
    }
    if (!step) { step = 1; return render({ preserve: false }); }
    const options = config();
    if (!example && (!options.android.trim() || !options.ios.trim())) return setError('请填写 iOS 和 Android 商店跳转地址。');
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(options.version)) return setError('版本号应类似 1.0.0');
    saving = true;
    const submit = q('[type=submit]');
    submit.disabled = true;
    submit.textContent = '提交中…';
    try {
      const job = await ctx.build('export', options);
      if (!dialog.isConnected) return;
      dialog.close();
      onSubmitted(job);
    } catch (error) {
      saving = false;
      if (dialog.isConnected) { setError(error.message); render(); }
    }
  };
  dialog.onclose = () => dialog.remove();
  dialog.syncBuildState = () => {
    const button = q('button[type=submit]');
    if (button) button.disabled = saving || !chosen.size || ctx.jobs.some(active);
  };
  el.appendChild(dialog);
  render();
  if (!embedded) dialog.showModal();
  return dialog;
}
