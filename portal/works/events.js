// Browser-side protocol of the sandboxed playable preview. Storage never
// crosses a project/build boundary, and only the current frame may report.
const diagnosticFields = { type: 64, message: 2000, source: 512, tag: 32, url: 1024 };
const numericFields = ['at', 'line', 'col', 'duration', 'domContentLoaded', 'load', 'fps'];
export const isErrorEvent = event =>
  ['error', 'unhandledrejection', 'securitypolicyviolation', 'resource', 'webgl-context-lost'].includes(event.type);

export function diagnostics(current, payload) {
  if (!payload || payload.__playcraft !== 'diagnostics' || payload.v !== 1 ||
      !Number.isFinite(payload.seq) || payload.seq < 0 || !Array.isArray(payload.events) ||
      !payload.events.length || payload.events.length > 20) return;
  const pageId = typeof payload.pageId === 'string' ? payload.pageId.slice(0, 64) : undefined;
  if (pageId && current?.pageId && pageId !== current.pageId) current = undefined;
  if (current && payload.seq <= current.seq) return;
  const events = [];
  for (const e of payload.events) {
    if (!e || (!isErrorEvent(e) && !['navigation', 'paint', 'fps'].includes(e.type))) continue;
    const entry = {};
    for (const [field, limit] of Object.entries(diagnosticFields))
      if (typeof e[field] === 'string' && e[field]) entry[field] = e[field].slice(0, limit);
    for (const field of numericFields) if (Number.isFinite(e[field])) entry[field] = e[field];
    events.push(entry);
  }
  if (!events.length) return;
  return { pageId: pageId || current?.pageId, seq: payload.seq,
    events: [...(current?.events || []), ...events].slice(-100), updatedAt: Date.now() };
}

const prefix = (scope, area) => 'playcraft.preview.' + area + ':' + scope + ':';
const storageArea = area => area === 'local' ? window.localStorage : window.sessionStorage;
function storageValues(scope, area) {
  const entries = Object.create(null);
  try {
    const storage = storageArea(area);
    const base = prefix(scope, area);
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(base)) entries[key.slice(base.length)] = storage.getItem(key);
    }
  } catch { /* Browser storage can be disabled by the user. */ }
  return entries;
}

export function frameName(scope) {
  return 'playcraft-preview-storage:' + JSON.stringify({
    local: storageValues(scope, 'local'), session: storageValues(scope, 'session'),
  });
}

export function applyStorage(scope, data) {
  if (data?.type !== 'playcraft:preview-storage' || !['local', 'session'].includes(data.area)) return false;
  const { area, key, value, op } = data;
  try {
    const base = prefix(scope, area);
    const storage = storageArea(area);
    if (op === 'clear') {
      for (const k of Object.keys(storageValues(scope, area))) storage.removeItem(base + k);
      return true;
    }
    if (!key || typeof key !== 'string' || key.length > 512) return false;
    if (op === 'remove') storage.removeItem(base + key);
    else if (op === 'set' && typeof value === 'string') {
      if (value.length > 1e6) return false;
      const values = storageValues(scope, area);
      values[key] = value;
      if (Object.entries(values).reduce((n, [k, v]) => n + k.length + v.length, 0) > 1e6) return false;
      storage.setItem(base + key, value);
    } else return false;
    return true;
  } catch { return false; }
}

export function incoming(event, frame) {
  if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== 'null') return;
  let data = event.data;
  if (typeof data === 'string' && data.length < 4096) {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) return data;
}

export function trackEvent(data, channel) {
  if (data.type !== 'trackingEvent' || data.channel !== channel || typeof data.event !== 'string' ||
    !/^[a-zA-Z0-9_]{1,64}$/.test(data.event)) return;
  return { code: data.event, time: Date.now(), channel };
}

export const eventLabels = {
  LOADING: '开始加载', LOADED: '资源就绪', DISPLAYED: '画面已展示',
  CHALLENGE_STARTED: '首次交互', CHALLENGE_PASS_25: '进度 25%',
  CHALLENGE_PASS_50: '进度 50%', CHALLENGE_PASS_75: '进度 75%',
  CHALLENGE_SOLVED: '挑战成功', CHALLENGE_FAILED: '挑战失败',
  CHALLENGE_RETRY: '再次挑战', ENDCARD_SHOWN: '展示结算页', CTA_CLICKED: '点击下载',
  action1: '初始化', action2: '首次交互', action3: '挑战成功', action4: '点击下载', action5: '挑战结束',
  Ad_Load_Start: '开始加载', Ad_Viewable: '广告可见', First_Engagement: '首次交互',
  Gameplay_Complete: '挑战结束', DSP_Click: '点击下载',
};

export function downloadJSON(filename, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
