// Adapted from the supplied 99116627f5deab2c client. Only path, tree,
// ordering, type and collision rules live here. No browser or network dependency.
export const types = { all:'全部类型', image:'图片', audio:'音频', video:'视频', model:'三维模型', code:'代码与文本', other:'其他' };
export const icons = { image:'image', audio:'music-2', video:'film', model:'box', code:'file-code-2', other:'file' };
export const nameOf = path => path.slice(path.lastIndexOf('/') + 1);
export const dirname = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const join = (dir,name) => dir ? dir+'/'+name : name;
export const parents = path => path.split('/').slice(0,-1).map((_,i,a)=>a.slice(0,i+1).join('/'));
export const inside = (path,dir) => path === dir || path.startsWith(dir+'/');
export const extension = path => nameOf(path).toLowerCase().split('.').at(-1);
export const MAX_UPLOAD = 16 * 1048576;
export const MAX_SELECTION = 24;
export const MAX_COUNT = 512;
export const MAX_TOTAL = 128 * 1048576;

export function size(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return bytes + ' B';
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)),3);
  return Number((bytes / 1024**i).toFixed(1))+' '+['B','KB','MB','GB'][i];
}
export const prettyTime = value => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN',{hour12:false}) : '—';
};

const reserved = new Set(['.git','node_modules','.playcraft-temp']);
export function validPath(path,allowRoot=false) {
  return (allowRoot && path==='') || (typeof path==='string' && path.length>0 && path.length<=512
    && !/[\\:\x00-\x1f\x7f]/.test(path)
    && path.split('/').every(x=>x && x!=='.' && x!=='..' && !reserved.has(x.toLowerCase())));
}

const languages = {
  js:'javascript',jsx:'javascript',mjs:'javascript',cjs:'javascript',ts:'typescript',tsx:'typescript',mts:'typescript',cts:'typescript',
  html:'html',htm:'html',vue:'html',svelte:'html',json:'json',jsonc:'json',meta:'json',scene:'json',prefab:'json',anim:'json',mtl:'json',
  yaml:'yaml',yml:'yaml',css:'css',scss:'scss',sass:'scss',less:'less',xml:'xml',plist:'xml',svg:'xml',md:'markdown',markdown:'markdown',mdx:'markdown',
  glsl:'glsl',frag:'glsl',vert:'glsl',
  h:'cpp',c:'cpp',cpp:'cpp',hpp:'cpp',cs:'csharp',java:'java',kt:'kotlin',go:'go',rs:'rust',py:'python',rb:'ruby',php:'php',
  lua:'lua',sql:'sql',swift:'swift',sh:'shell',bash:'shell',bat:'bat',ps1:'powershell',dockerfile:'dockerfile',ini:'ini'
};
export function language(path) {
  if (/^\.(?:gitignore|dockerignore|npmignore|prettierignore|eslintignore|ignore)$/i.test(nameOf(path))) return 'ignore';
  const ext = extension(path);
  return Object.hasOwn(languages,ext) ? languages[ext] : 'plaintext';
}
const plain = new Set('txt text csv tsv log toml ini conf config env makefile shader effect vert frag glsl fnt gitignore'.split(' '));
export function kind(path) {
  const ext = extension(path);
  if (/\.pc(audio|score)\.json$/i.test(path) || /^(?:mp3|wav|ogg|m4a|flac|aac|opus|aiff|weba)$/.test(ext)) return 'audio';
  if (/^(?:jpg|jpeg|png|webp|gif|bmp|avif|svg|ico|apng)$/.test(ext)) return 'image';
  if (/^(?:mp4|mov|webm|m4v|ogv)$/.test(ext)) return 'video';
  if (/^(?:gltf|glb|obj|fbx)$/.test(ext)) return 'model';
  if (language(path)!=='plaintext' || plain.has(ext) || /^(?:dockerfile|makefile|license|readme)(?:\.|$)/i.test(nameOf(path))) return 'code';
  return 'other';
}

function compareName(a,b) {
  return nameOf(a.path).localeCompare(nameOf(b.path),'en',{numeric:true,sensitivity:'base'})
    || a.path.localeCompare(b.path,'en',{numeric:true})
    || (a.path<b.path?-1:Number(a.path>b.path));
}
export function rowsFor(files,{expanded,query='',filter='all',sort='name',descending=false,grid=false,multi=false}) {
  const sign = descending ? -1 : 1;
  const q = query.trim().toLowerCase();
  const flat = !!(q || filter!=='all' || sort!=='name' || grid || multi);
  if (flat) {
    const list = [], dirs = [];
    for (const item of files) {
      if (q && !item.path.toLowerCase().includes(q)) continue;
      if (item.type==='directory') {
        if (!multi && filter==='all') dirs.push(item);
      } else if (filter==='all' || kind(item.path)===filter) list.push(item);
    }
    dirs.sort((a,b)=>sign*a.path.localeCompare(b.path,undefined,{numeric:true}));
    list.sort((a,b)=>{
      if (sort==='name') return sign*compareName(a,b);
      const av=Number.isFinite(a[sort]), bv=Number.isFinite(b[sort]);
      return (av && bv ? sign*(a[sort]-b[sort]) : Number(bv)-Number(av)) || compareName(a,b);
    });
    return {flat,rows:dirs.concat(list).map(item=>({...item,depth:0}))};
  }
  const children = new Map();
  for (const item of files) {
    const parent = dirname(item.path);
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(item);
  }
  const rows = [];
  function walk(dir,depth) {
    const items = children.get(dir);
    if (!items) return;
    items.sort((a,b)=> Number(b.type==='directory') - Number(a.type==='directory') || sign*compareName(a,b));
    items.forEach((file,index)=>{
      rows.push({...file,depth,position:index+1,siblings:items.length});
      if (file.type==='directory' && expanded.has(file.path)) walk(file.path,depth+1);
    });
  }
  walk('',0);
  return {flat,rows};
}

export function panelBounds(width) {
  const min = Math.min(220,.4*(width||640));
  return {min,max:Math.max(min,Math.min(420,.45*(width||640)))};
}

export function collectFiles(input) {
  const files = Array.from(input);
  const model = files.length>1 && files.find(f=>!f.webkitRelativePath && kind(f.name)==='model');
  const prefix = model ? model.name.replace(/\.[^/.]+$/,'') : '';
  return files.map(blob=>({name:blob.webkitRelativePath || join(prefix,blob.name),blob,group:!!(blob.webkitRelativePath || prefix)}));
}

// Keep model bundles and imported folders under the same renamed top-level
// directory. Only replacement may carry the preflight etag of an existing file.
export function planImport(batch,dir,mode,files) {
  const invalid = '请输入有效相对路径，不能包含保留目录或上级目录片段。';
  const collision = '目标位置与已有文件或目录冲突，请刷新列表或修改名称。';
  if (!validPath(dir,true) || !['skip','replace','rename'].includes(mode)) throw Error(invalid);
  if (batch.length > MAX_COUNT || batch.reduce((n,item)=>n+(item.blob?.size||0),0)>MAX_TOTAL) throw Error('一次最多选择 '+MAX_COUNT+' 项，合计不超过 '+size(MAX_TOTAL)+'。');
  const key = path=>path.toLowerCase();
  const existing = new Map(files.map(f=>[key(f.path),f]));
  const occupied = new Set(existing.keys());
  const written = new Set(), groups = new Map(), paths = new Set(batch.filter(f=>!f.directory).map(f=>key(f.name)));
  const blocked = p => existing.get(key(p))?.type==='file' || written.has(key(p));
  function unique(path,isFolder) {
    const dot = path.lastIndexOf('.');
    const cut = isFolder || dot<=path.lastIndexOf('/') ? path.length : dot;
    let candidate = path;
    for (let i=2;occupied.has(key(candidate));i++) candidate = path.slice(0,cut)+'-'+i+path.slice(cut);
    return candidate;
  }
  return batch.map(item=>{
    if (!validPath(item.name)) throw Error(invalid);
    if (item.blob?.size > MAX_UPLOAD) throw Error(item.name+' 超过单个文件上限 '+size(MAX_UPLOAD)+'。');
    if (parents(item.name).some(p=>paths.has(key(p)))) throw Error(collision);
    let path = join(dir,item.name), skipped=false;
    if (item.group) {
      const root = item.name.split('/')[0];
      if (!groups.has(root)) {
        const dest = join(dir,root);
        groups.set(root,{dest:mode==='rename'?unique(dest,true):dest,skip:mode==='skip' && occupied.has(key(dest))});
        occupied.add(key(groups.get(root).dest));
      }
      const bundle = groups.get(root);
      path = bundle.dest+item.name.slice(root.length);
      skipped = bundle.skip;
    } else if (mode==='rename') path=unique(path,!!item.directory);
    if (!validPath(path)) throw Error(invalid);
    const old = existing.get(key(path));
    if (mode==='skip' && (old||written.has(key(path)))) skipped=true;
    if (!skipped && (parents(path).some(blocked) || written.has(key(path)) || (old && (old.type==='directory')!==!!item.directory))) throw Error(collision);
    if (old && item.directory) skipped=true;
    if (!item.directory) written.add(key(path));
    occupied.add(key(path));
    return {...item,path,skipped,etag:mode==='replace' ? old?.etag??null : null};
  });
}
