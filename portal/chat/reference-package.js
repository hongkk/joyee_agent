// A File from a dragged directory can have an empty webkitRelativePath.
// Keep names in memory only until the selected web folder has been packed.
const dropped = new WeakMap();
export function rememberPath(file, path) { dropped.set(file,path); }
const pathOf = f => dropped.get(f) || f.webkitRelativePath || f.name;
export const hasRelative = f => pathOf(f)?.includes('/');
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;
const privateName = /^(?:__proto__|prototype|constructor|node_modules|__MACOSX|credentials?|auth|(?:access[-_]?|refresh[-_]?|auth[-_]?)?tokens?|secrets?|private[-_]key|service[-_]account|google-services|client[-_]secret|id_(?:rsa|ed25519)|package(?:-lock)?|(?:ts|js)config|(?:vite|webpack|rollup|babel|playcraft|build)\.config)(?:[._-].*)?$/i;
const allowed = /\.(?:html?|m?js|css|json|wasm|bin|png|jpe?g|gif|webp|avif|svg|ico|ttf|otf|woff2?|mp4|webm|atlas|txt|xml|plist|ktx2?|cconb|fnt)$/i;
const audio = /\.(?:mp3|wav|ogg|m4a|aac|opus|flac|midi?|wma|aiff)$/i;
// Only collect native Creator MP3 candidates inside the selected playable.
// The server separately checks the AudioClip binding and actual MP3 frames.
const nativeMp3 = /^assets\/(?!internal\/)[^/]+\/native\/([a-f\d]{2})\/\1[a-f\d]{6}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(?:\.[a-f\d]{4,40})?\.mp3$/i;
const unsafe = s => !s || s!==s.trim() || s.length>255 || s.startsWith('.') || s.endsWith('.') ||
  /[\\:#%?*|"<>\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(s) || reserved.test(s) || privateName.test(s);
const entry = f => /\.html?$/i.test(f.name);
export async function groupReferences(files, report=()=>{}, signal) {
  if (!files.some(hasRelative)) return files;
  const groups=new Map(), result=[];
  let skipped=0, total=0;
  if (files.length>4096) throw Error('目录过大，请只选包含可玩页面和依赖资源的子目录。');
  for (const file of files) {
    const path=pathOf(file);
    if (!hasRelative(file)) { result.push(file); continue; }
    const parts=path.split('/');
    if (parts.some(unsafe)) { ++skipped;continue; }
    const root=parts.shift();
    if (!groups.has(root)) groups.set(root,[]);
    groups.get(root).push({file,path:parts.join('/')});
  }
  for (const [root,list] of groups) {
    const pages=list.filter(r=>entry(r.file));
    if (!pages.length) {
      const ordinary=list.filter(r=>!audio.test(r.path));
      skipped+=list.length-ordinary.length;
      if (ordinary.length+result.length>8) throw Error('普通目录最多选择 8 个附件。若要导入可玩包，请选择含入口 HTML 的目录。');
      result.push(...ordinary.map(r=>r.file));continue;
    }
    if (pages.length!==1) throw Error('目录含多个 HTML。请单独选择一个可玩页面所在的文件夹。');
    const prefix=pages[0].path.slice(0,pages[0].path.lastIndexOf('/')+1);
    let count=0, soundBytes=0;
    const chosen=list.filter(({file,path})=>{
      if (allowed.test(path)) return true;
      if (!path.startsWith(prefix) || !nativeMp3.test(path.slice(prefix.length)) ||
          !file.size || file.size>4*1024*1024 || count>=64 || soundBytes+file.size>16*1024*1024) return false;
      count++;
      soundBytes+=file.size;
      return true;
    });
    skipped+=list.length-chosen.length;
    if (chosen.length===1) { result.push(chosen[0].file); continue; }
    const keys=new Set();
    let size=0;
    for (const {file,path} of chosen) {
      if (!path.startsWith(prefix)) throw Error('请选择以入口 HTML 为根目录的可玩包。');
      const key=path.normalize('NFC').toUpperCase();
      if (keys.has(key)) throw Error('可玩目录包含同名文件或大小写冲突。');
      keys.add(key);
      if (path.length>1024 || path.split('/').length>13) throw Error('目录路径过长或超过 12 层。');
      size+=file.size;
      if (chosen.length>512 || file.size>32*1024*1024 || size>96*1024*1024)
        throw Error('可玩包最多 512 个文件，单个最多 32 MiB，合计最多 96 MiB。');
    }
    if ((total+=size)>100000000) throw Error('本批可玩目录超过 100 MB，请分次导入。');
    const {zipSync}=await import('/vendor/fflate.js');
    const data=Object.create(null);
    for (const {file,path} of chosen) {
      signal?.throwIfAborted();
      data[path.slice(prefix.length)]=new Uint8Array(await file.arrayBuffer());
    }
    signal?.throwIfAborted();
    const zip=zipSync(data,{level:0,mtime:new Date(2000,0,1)});
    if (zip.length>100000000) throw Error('打包后的目录超过 100 MB，请减少文件。');
    result.push(new File([zip],root.slice(0,80)+'.zip',{type:'application/zip'}));
  }
  if (!result.length) throw Error('没有可导入的文件。请检查目录和文件名。');
  if (skipped) report('已跳过 '+skipped+' 个隐藏、私有、超限或不支持的文件。');
  return result;
}
