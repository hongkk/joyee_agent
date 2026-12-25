// Agent uses PlayablePreviewPanel's aspect-ratio picker (76f1e006…),
// with the dimensions of PhoneFrame (5588b84d…). A reference size can
// be larger than the CSS frame. Downscale the viewport only once.
export const deviceGroups = [
  { device: 'mobile', label: '手机', sizes: [[375, 667], [390, 844], [430, 932]] },
  { device: 'tablet', label: '平板', sizes: [[768, 1024]] },
  { device: 'desktop', label: '桌面', sizes: [[1280, 720], [1366, 768], [1920, 1080]] },
];

export const initialDevice = () => ({ id: 'device', orientation: 'portrait' });

export function dimension(value) {
  if (!/^\d+$/.test(value)) return;
  const n = Number(value);
  if (Number.isInteger(n) && n >= 100 && n <= 4096) return n;
}

export function selectDevice(id, current, custom) {
  if (id === 'device') return { id, orientation: current.orientation };
  const size = id === 'custom' ? custom :
    deviceGroups.flatMap(group => group.sizes).find(pair => pair.join('x') === id);
  if (!size || !dimension(size[0]) || !dimension(size[1])) return current;
  const [width, height] = size.map(Number);
  return { id, width, height, orientation: width > height ? 'landscape' : 'portrait' };
}

export function rotate(state) {
  const orientation = state.orientation === 'landscape' ? 'portrait' : 'landscape';
  return state.width ? { ...state, orientation, width: state.height, height: state.width } :
    { id: 'device', orientation };
}

export function frameLayout(state, availableW, availableH) {
  const { id, width, height, orientation } = state;
  const wide = orientation === 'landscape';
  const device = id === 'custom' ? 'custom' :
    deviceGroups.find(group => group.sizes.some(pair => pair.join('x') === id))?.device || 'mobile';
  const phone = device === 'mobile';
  const bar = phone ? (wide ? 50 : 75) : 0;
  const bezel = phone ? 18 : 0;
  const pin = wide ? 964 : 454;
  const multiplier = phone ? pin / width : 960 / Math.max(width, height);
  const w = width ? Math.round(width * multiplier) : pin;
  const h = width ? Math.round(height * multiplier) : wide ? 404 : 889;
  const fit = Math.min(1, Math.max(0, availableW) / (w + bezel * 2),
    Math.max(0, availableH) / (h + bar + bezel * 2));
  const scale = Math.round(fit * 1000) / 1000;
  const px = value => Math.max(1, Math.round(value));
  const contentWidth = px(w * scale);
  const contentHeight = px(h * scale);
  const min = width ? Math.min(1, width / w, height / h) : Math.min(1, 375 / Math.min(w, h));
  const minW = px(w * min);
  const minH = px(h * min);
  const zoom = Math.min(1, Math.max(contentWidth / minW, contentHeight / minH));
  const status = Math.round(bar * scale);
  return {
    device, wide, phone, scale, zoom, status,
    width: zoom < 1 ? minW : contentWidth,
    height: zoom < 1 ? minH : contentHeight,
    contentWidth, contentHeight,
    outerWidth: contentWidth + bezel * scale * 2,
    outerHeight: contentHeight + status + bezel * scale * 2,
  };
}

export function fitFrame(stage, state) {
  const shell = stage.querySelector('[data-preview-shell]');
  if (!shell || !stage.clientWidth || !stage.clientHeight) return;
  const layout = frameLayout(state, stage.clientWidth - 16, stage.clientHeight - 16);
  const { phone, wide, width, height, scale, zoom, outerWidth, outerHeight, status } = layout;
  shell.dataset.previewShell = phone ? 'phone' : 'none';
  shell.dataset.orientation = wide ? 'landscape' : 'portrait';
  shell.style.width = outerWidth + 'px';
  shell.style.height = outerHeight + 'px';
  shell.style.setProperty('--wk-ratio', scale);
  const bar = shell.querySelector('.wk-status');
  bar.style.height = status + 'px';
  const viewport = shell.querySelector('[data-preview-viewport]');
  viewport.style.width = width + 'px';
  viewport.style.height = height + 'px';
  viewport.style.transform = zoom < 1 ? 'scale(' + zoom + ')' : '';
  viewport.dataset.viewportWidth = width;
  viewport.dataset.viewportHeight = height;
  return layout;
}

export function updateClock(stage) {
  const clock = stage.querySelector('[data-clock]');
  if (clock) clock.textContent = new Date().toLocaleTimeString('zh-CN', {
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export function shellHTML() {
  return '<div class="wk-shell" data-preview-shell="phone" data-orientation="portrait">' +
    '<div class="wk-casing" aria-hidden="true"><i></i><b></b><em></em></div>' +
    '<div class="wk-display"><div class="wk-status" aria-hidden="true"><div>' +
    '<time data-clock></time><span class="wk-signal"><i></i><i></i><i></i><i></i></span>' +
    '<strong>5G</strong><span class="wk-battery"></span></div></div>' +
    '<div class="wk-content"><div data-preview-viewport></div></div>' +
    '<i class="wk-gesture" aria-hidden="true"></i></div>' +
    '<div class="wk-loading" role="status" hidden>正在载入预览</div></div>';
}
