import { LIMITS, PERMISSIONS, NO_CHAT, unique } from './shared.js';
import { rememberPath } from './reference-package.js';
import { compactRefs } from './references.js';

const draftPrefix = 'playcraft:chat:v1:';
const cache = new Map();
const cacheFiles = new Map();
let db;
function attachmentStore(key, files) {
  if (!globalThis.indexedDB) throw new Error('IndexedDB 不可用');
  if (!db) db = new Promise((resolve, reject) => {
    const req = indexedDB.open('playcraft.chat.drafts', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db.then(conn => new Promise((resolve, reject) => {
    const tx = conn.transaction('files', files ? 'readwrite' : 'readonly');
    const table = tx.objectStore('files');
    const req = files ? files.length ? table.put(files, key) : table.delete(key) : table.get(key);
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
    req.onerror = () => reject(req.error);
  }));
}

function read(key, fallback) {
  if (cache.has(key)) return cache.get(key) ?? fallback;
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return cache.get(key) ?? fallback; }
}
function write(key, data) {
  try {
    if (data === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(data));
    cache.delete(key);
    return true;
  } catch {
    cache.set(key, data);
    return false;
  }
}

export function chatStore(projectId, notify) {
  const prefix = draftPrefix + encodeURIComponent(projectId) + ':';
  let warn = false;
  function warnStorage() {
    if (warn) return;
    warn = true;
    notify('浏览器无法保存完整草稿。内容仍可发送，刷新或关闭后可能无法恢复。','error');
  }
  function save(draft, attachmentsChanged = false) {
    const {key, uploads, ...data} = draft;
    if (!write(key, data)) warnStorage();
    if (attachmentsChanged) {
      const files = [...uploads];
      cacheFiles.set(key, files);
      Promise.resolve().then(() => attachmentStore(key,files)).then(() => {
        if (cacheFiles.get(key) === files) cacheFiles.delete(key);
      }).catch(warnStorage);
    }
  }
  function load(session) {
    const key = prefix + 'session:' + (session?.id || NO_CHAT);
    const stored = read(key,{});
    const last = session?.turns?.at(-1);
    const list = name => Array.isArray(stored[name]) ? stored[name] : [];
    const draft = {
      key, text: typeof stored.text === 'string' ? stored.text : '',
      mode: Object.hasOwn(PERMISSIONS,stored.mode) ? stored.mode : Object.hasOwn(PERMISSIONS,last?.mode) ? last.mode : 'auto',
      workMode: stored.workMode === 'plan' ? 'plan' : 'execute',
      model: stored.model ?? last?.model ?? '', effort: stored.effort ?? last?.effort ?? '',
      files: list('files').filter(f => f?.path), skills:list('skills').filter(s => s?.id),
      conversations: list('conversations').filter(c => c?.id), uploads:[],
      references:compactRefs(list('references').filter(r=>r?.id&&Array.isArray(r.frames)).slice(0,8)),
      referenceOptions:stored.referenceOptions||null,
      pending:stored.pending || '', pendingKind:stored.pendingKind || '',pendingTurnId:stored.pendingTurnId || '',
      uploadCount:Number(stored.uploadCount || 0),
    };
    return draft;
  }
  async function restoreFiles(draft) {
    try {
      if (!draft.uploadCount) return;
      const files = cacheFiles.get(draft.key) || await attachmentStore(draft.key);
      if (draft.uploadCount && !draft.uploads.length && files?.length) draft.uploads = files;
      if (draft.uploadCount !== draft.uploads.length) {
        notify('附件草稿无法恢复，请重新选择文件。','error');
        draft.uploadCount = draft.uploads.length;
        draft.pending = '';
      }
    } catch { warnStorage(); }
  }
  function updateFiles(draft) {
    draft.uploadCount = draft.uploads.length;
    save(draft, true);
  }
  function clear(draft, remove = false) {
    const hadFiles = draft.uploadCount || draft.uploads.length;
    draft.uploads = [];
    draft.references=[];
    draft.referenceOptions=null;
    draft.uploadCount = 0;
    draft.pending = '';
    draft.pendingKind = '';
    draft.pendingTurnId = '';
    draft.text = '';
    for (const key of ['skills','files','conversations']) draft[key] = remove ? [] : draft[key].filter(f => f.pinned);
    save(draft, !!hadFiles);
    if (remove) write(draft.key, null);
  }
  return {
    save, load, restoreFiles, updateFiles, clear,
    read: (key,fallback) => read(prefix + key, fallback),
    write: (key,data) => write(prefix + key, data),
  };
}

export const imageName = name => /\.(png|jpe?g|webp|gif)$/i.test(name || '');
export const accepted = '.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.json,.json5,.yaml,.yml,.xml,.js,.mjs,.cjs,.ts,.tsx,.jsx,.css,.html,.htm,.zip,.mp4,.webm,.mov,.csv,.svg,.glsl,.frag,.vert,.shader,.prefab,.scene,.meta,.lua,.py,.ejs';
const privatePath = /(?:^|[\\/])(?:\.git|\.ssh|\.aws|\.codex|\.agents|\.env(?:\..*)?|(?:auth|credentials?|secrets?|(?:access|auth|refresh)[_-]?tokens?)\.(?:json5?|env|ya?ml|toml|txt))(?:$|[\\/])/i;
export const privateFile = file=>privatePath.test(file.webkitRelativePath || file.name);
// DataTransferItem access is only valid synchronously inside the drop event.
// Convert the entries immediately, then traverse bounded local folders off the input path.
export async function droppedFiles(transfer) {
  const fallback = Array.from(transfer.files || []);
  const roots = Array.from(transfer.items || []).map(item=>item.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.some(r=>r.isDirectory)) return fallback;
  const out=[];
  let count=0;
  async function visit(entry,depth,parent='') {
    if (depth>13 || ++count>4096) throw new Error('目录过大或过深，请只选择需要的文件夹。');
    if (privatePath.test(entry.fullPath || entry.name) || entry.name.startsWith('.') || entry.name==='node_modules') return;
    if (entry.isFile) {
      const f=await new Promise((ok,no)=>entry.file(ok,no));
      if (parent) rememberPath(f,parent+entry.name);
      out.push(f);
    } else if (entry.isDirectory) {
      const reader=entry.createReader();
      for (;;) {
        const rows=await new Promise((ok,no)=>reader.readEntries(ok,no));
        if (!rows.length) break;
        for (const child of rows) await visit(child,depth+1,parent+entry.name+'/');
      }
    }
  }
  for (const entry of roots) await visit(entry,0);
  if (!out.length) throw new Error('目录没有可引用的文件。');
  return out;
}
async function sameContents(file,others) {
  // Remix can generate a new File handle with a different modification date each
  // time. Compare the bounded file bytes only when names and lengths already match.
  const bytes=new Uint8Array(await file.arrayBuffer());
  for (const other of others) {
    if (file===other) return true;
    const existing=new Uint8Array(await other.arrayBuffer());
    let i=0;
    while (i<bytes.length && bytes[i]===existing[i]) ++i;
    if (i===bytes.length) return true;
  }
  return false;
}
export async function includeFiles(draft, files) {
  let total = draft.uploads.reduce((sum,file) => sum + file.size,0);
  const errors = [];
  let added = 0;
  for (const f of files) {
    let error;
    const ext = f.name?.toLowerCase().match(/\.[\w]+$/)?.[0];
    if (!(f instanceof File)) error = '无法读取文件';
    else if (privatePath.test(f.webkitRelativePath || f.name)) error = '不附加本机私有配置文件';
    else if (f.name.length>160) error = '文件名超过 160 个字符';
    else if (draft.uploads.length+(draft.references?.length||0) >= LIMITS.uploads) error = '最多添加 8 个附件';
    else if (!f.size) error = '文件为空';
    else if (!accepted.split(',').includes(ext)) error = '请使用 PNG、JPEG、WEBP、GIF、文本或源码文件';
    else if (f.size > LIMITS.fileBytes) error = '单个文件不能超过 6 MB';
    else if (total + f.size > LIMITS.totalBytes) error = '附件总大小不能超过 12 MB';
    else {
      const others=draft.uploads.filter(x=>x.name===f.name && x.size===f.size);
      if (others.length) {
        try { if (await sameContents(f,others)) error='已添加'; }
        catch { error='无法读取文件内容，请重新选择'; }
      }
    }
    if (error) errors.push((f.name || '附件') + ' · ' + error);
    else {
      draft.uploads.push(f);
      total += f.size;
      added++;
    }
  }
  return { errors, added };
}

function readUpload(file) {
  const mime = imageName(file.name) ? 'image/' + file.name.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg') : 'text/plain';
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取 ' + file.name + '，请重新添加。'));
    reader.onabort = () => reject(new Error('读取已取消。'));
    reader.onload = () => resolve({name:file.name, mime, dataUrl:reader.result.replace(/^data:.*?;/,'data:' + mime + ';')});
    reader.readAsDataURL(file);
  });
}

export async function makePayload(draft, session, settings = {}) {
  const workMode = settings.workMode || draft.workMode;
  const readOnly = workMode === 'plan' || workMode === 'review';
  const message = (settings.message ?? draft.text).trim();
  const contexts = settings.ignoreContexts ? {files:[],skills:[],conversations:[],uploads:[]} : draft;
  if (!message && !contexts.references?.length && !contexts.uploads.length && !contexts.skills.length && !contexts.files.length && !contexts.conversations.length) {
    throw new Error('请输入任务或添加上下文。');
  }
  return {
    sessionId:session?.id, requestId:draft.pending || unique(), message,
    mode:readOnly ? 'read' : draft.mode, workMode, model: draft.model || undefined, effort: draft.effort || undefined,
    files:contexts.files.map(({path,startLine,endLine}) => ({path,startLine,endLine})),
    skills:contexts.skills.map(({id,revision}) => ({id,revision})),
    conversationIds:contexts.conversations.map(c => c.id),
    ...(contexts.references?.length?{referenceIds:contexts.references.map(r=>r.id),referenceOptions:contexts.referenceOptions}:{}),
    attachments: await Promise.all(contexts.uploads.map(readUpload)),
  };
}
