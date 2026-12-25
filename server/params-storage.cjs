'use strict';
const fs = require('node:fs');
const path = require('node:path');
const JSON5 = require('json5');
const ts = require('typescript');
const { isDeepStrictEqual } = require('node:util');
const { AppError, assert, sha, walk, dirOf } = require('./project.cjs');
const io = require('./workfiles-io.cjs');
const { checkpoint } = require('./workfiles-history.cjs');
const { isLevelEditorJson } = require('./params-reference.cjs');
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const encode = data => JSON.stringify(data, null, 2) + '\n';

// A read set gives us an optimistic version for the editor's actual inputs.
// Keep source edits from one tab from silently replacing work in another.
function open(projectId) {
  const files = new Set(walk(dirOf(projectId)).filter(io.canReadProjectPath));
  const docs = new Map(), errors = [];
  function read(file, fallback = '') {
    if (!files.has(file)) {
      docs.set(file, {etag:null});
      return fallback;
    }
    if (!docs.has(file)) {
      const loc = io.location(projectId,file,{kind:'file'});
      assert(loc.stat?.size <= io.TEXT_LIMIT, file + ' 过大，请用工程文件编辑器检查。',413);
      const entry = io.readProjectFile(projectId,file);
      assert(entry.content !== null, file + ' 不是可编辑文本。',415);
      docs.set(file,entry);
    }
    return docs.get(file).content;
  }
  function parse(file, fallback, objectOnly = true) {
    const text = read(file,null);
    if (text===null) return fallback;
    try {
      const value = (file.endsWith('.json') ? JSON : JSON5).parse(text.replace(/^\uFEFF/,''));
      if (!isLevelEditorJson(value) || (objectOnly && !record(value))) {
        throw Error(objectOnly ? '需要安全的对象结构，最大深度为 32 层。' : '内容结构不受支持。');
      }
      return value;
    } catch (err) {
      errors.push({path:file, message:err.message.slice(0,220)});
      return fallback;
    }
  }
  function fingerprint() {
    return sha(JSON.stringify([...docs].map(([name,entry])=>[name,entry.etag]).sort(([a],[b])=>a.localeCompare(b))));
  }
  function activeTheme() {
    const name = read('src/theme/index.ts').match(/from\s+['"]\.\/([^'"]+)['"]/)?.[1] || 'default';
    assert(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}$/.test(name) && !name.includes('..'), '当前主题目录不受支持。');
    return name;
  }
  return {projectId,files,docs,errors,read,parse,fingerprint,activeTheme};
}

function check(source,expected) {
  assert(typeof expected==='string' && expected.length===64,'需要编辑时的来源版本，请刷新后再试。',428);
  assert(source.fingerprint()===expected, '源文件已更新，请重新加载并核对本次更改。',409);
}

function save(ctx, source, changes, label, kind='params') {
  assert(ctx.project.id===source.projectId, '编辑工程不匹配。',409);
  assert(!ctx.busy(), '工程正在构建或由 Agent 修改，请稍后重试。',409);
  assert(!source.errors.length,'请先修复配置文件中的错误。');
  const entries = [];
  let size = 0;
  for (const [file, value] of changes) {
    const before = source.docs.get(file);
    assert(before || !source.files.has(file), '文件已存在，无法直接覆盖。',409);
    const bytes = Buffer.isBuffer(value) ? value : io.encodeText(value);
    if (before?.etag===sha(bytes)) continue;
    size += bytes.length;
    assert(size<=64*1024*1024 && bytes.length<=io.UPLOAD_LIMIT, '变更文件超出本机大小限制。',413);
    entries.push({file,bytes,before});
  }
  if (!entries.length) return {changed:[],checkpoint:null};
  // All mutations and revision checks are synchronous to avoid interleaving a
  // new build or another editor's checkpoint during a multi-document save.
  const point = checkpoint(source.projectId, {label,kind});
  const complete = [];
  try {
    for (const item of entries) {
      const result = io.saveBytes(source.projectId,item.file,item.bytes,item.before?.etag??null);
      complete.push({...item,etag:result.etag});
    }
  } catch (error) {
    let unclean = false;
    for (const item of complete.reverse()) {
      try {
        if (item.before?.etag) {
          io.saveBytes(source.projectId,item.file,Buffer.from(item.before.content),item.etag);
        } else {
          const location = io.location(source.projectId,item.file,{kind:'file'});
          if (sha(fs.readFileSync(location.file))===item.etag) fs.unlinkSync(location.file);
          else unclean = true;
        }
      } catch { unclean = true; }
    }
    if (unclean) throw new AppError('保存中断，部分文件恢复失败，请检查版本中的检查点 '+point.id,409);
    throw error;
  }
  return {changed:complete.map(e=>e.file),checkpoint:point};
}

// Edit JSON5 literals by source span. This retains comments, hex literals,
// trailing commas and unrelated hand formatting, including in nested objects.
function patchJson5(input, updates) {
  let output = input || '{}\n';
  const eol = output.includes('\r\n')?'\r\n':'\n';
  const prefix = 'const data = ';
  for (const {fields,value} of updates) {
    const tree = ts.createSourceFile('data.ts',prefix+output,ts.ScriptTarget.Latest,true);
    const root = tree.statements[0]?.declarationList?.declarations[0]?.initializer;
    assert(root && ts.isObjectLiteralExpression(root) && !tree.parseDiagnostics.length, 'JSON5 含不支持的写法，已保留源文件。');
    const span = (a,b,part)=>{output=output.slice(0,a-prefix.length)+part+output.slice(b-prefix.length);};
    const move = (obj,depth) => {
      assert(ts.isObjectLiteralExpression(obj),'字段的上一级必须是对象。');
      const key = fields[depth], props=obj.properties, matches=props.filter(p=>p.name?.text===key);
      assert(matches.length<=1,'JSON5 出现重复键，请先在源码中修复。');
      const prop=matches[0];
      if (!prop) {
        if (value===undefined) return;
        const content = fields.slice(depth+1).reduceRight((out,k)=>({[k]:out}),value);
        const pad = '  '.repeat(depth+1);
        const line = JSON.stringify(key)+': '+JSON.stringify(content,null,2).replaceAll('\n',eol+pad);
        const at=obj.end-1;
        const trailing = props.length && !props.hasTrailingComma;
        if (trailing) {
          const end = props.at(-1).end;
          span(end,end,',');
        }
        const position=at+Number(!!trailing);
        span(position,position,eol+pad+line+','+eol+'  '.repeat(depth));
        return;
      }
      assert(ts.isPropertyAssignment(prop),'该字段不是可写的 JSON5 数据。');
      if (depth+1<fields.length) return move(prop.initializer,depth+1);
      if (value!==undefined) {
        const pad='  '.repeat(depth+1);
        span(prop.initializer.getStart(tree),prop.initializer.end,JSON.stringify(value,null,2).replaceAll('\n',eol+pad));
      } else {
        let end=prop.end;
        if (props.at(-1)!==prop || props.hasTrailingComma) {
          const tail=tree.text.slice(end,obj.end-1);
          const match=tail.match(/^(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*,/);
          assert(match,'请先在源码中整理 JSON5 分隔符。');
          end+=match[0].length;
        }
        span(prop.getStart(tree),end,'');
      }
    };
    move(root,0);
  }
  return output;
}

function patchDocument(source,file,next) {
  const prev = source.parse(file,{},false);
  if (isDeepStrictEqual(prev,next) && source.files.has(file)) return source.read(file);
  if (!file.endsWith('.json5') || !record(prev) || !record(next)) return encode(next);
  const edits = [];
  function diff(a,b,fields) {
    if (isDeepStrictEqual(a,b)) return;
    if (record(a) && record(b)) {
      for (const k of new Set([...Object.keys(a),...Object.keys(b)])) diff(a[k],b[k],[...fields,k]);
    } else edits.push({fields,value:b});
  }
  diff(prev,next,[]);
  const text=patchJson5(source.read(file),edits);
  assert(isDeepStrictEqual(JSON5.parse(text),next),'更新后的配置与提交内容不一致，已取消写入。',409);
  return text;
}

const mediaTypes = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',mp4:'video/mp4'};
function mediaType(file) {
  return mediaTypes[path.extname(file).slice(1).toLowerCase()];
}
function uploadedMedia(body) {
  assert(typeof body.name==='string' && /^[\p{L}\p{N}_-][\p{L}\p{N}._ ()-]{0,110}\.(?:png|jpe?g|webp|gif|mp4)$/iu.test(body.name),
    '请选择名称合法的 PNG、JPG、WebP、GIF 或 MP4 文件。');
  const mime=mediaType(body.name);
  assert(typeof body.base64==='string' && body.base64.length<=Math.ceil(io.UPLOAD_LIMIT/3)*4,
    '上传文件过大。',413);
  const bytes=Buffer.from(body.base64,'base64');
  assert(bytes.length>=10 && bytes.length<=io.UPLOAD_LIMIT && bytes.toString('base64')===body.base64,'上传文件无效。');
  const header=bytes.subarray(0,12);
  const ok={
    'image/png':header.subarray(0,8).toString('hex')==='89504e470d0a1a0a',
    'image/jpeg':header.subarray(0,3).toString('hex')==='ffd8ff',
    'image/gif':/^GIF8[79]a/.test(header.toString('ascii')),
    'image/webp':header.subarray(0,4).toString()==='RIFF' && header.subarray(8).toString()==='WEBP',
    'video/mp4':header.subarray(4,8).toString()==='ftyp',
  }[mime];
  assert(ok,'文件内容与扩展名不符。');
  return {mime,bytes};
}

module.exports={record,encode,open,check,save,patchJson5,patchDocument,mediaType,uploadedMedia};
