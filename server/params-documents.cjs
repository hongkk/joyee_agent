'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {performance}=require('node:perf_hooks');
const JSON5=require('json5');
const YAML=require('yaml');
const {z}=require('zod');
const ts=require('typescript');
const {assert,AppError}=require('./project.cjs');
const {isLevelEditorJson}=require('./params-reference.cjs');
const {record}=require('./params-storage.cjs');
const {TEXT_LIMIT}=require('./workfiles-io.cjs');

// Provider.module exists in the original document contract. The server-side
// module ABI is not public. Our local implementation accepts only explicit
// data descriptors. It never imports, transpiles or runs project code.
const key=z.string().min(1).max(128).refine(s=>!['constructor','prototype','__proto__'].includes(s));
const providerSchema=z.object({
  protocolVersion:z.literal(1),kind:z.literal('level-data'),
  format:z.enum(['json','json5','yaml','typescript','csv']),
  root:z.array(key).max(12).optional(),
  constant:z.string().regex(/^[a-zA-Z_$][a-zA-Z0-9_$]{0,127}$/).optional(),
  rows:key.optional(), columns:z.record(key,z.enum(['string','number','boolean','integer'])).optional(),
  delimiter:z.enum([',',';','\t']).optional(),
}).strict().superRefine((v,ctx)=>{
  if ((v.format==='typescript')!==!!v.constant) ctx.addIssue({code:'custom',message:'仅 TypeScript 需要 constant。'});
  if (v.format==='csv') {
    if (!v.rows || !v.columns || !Object.keys(v.columns).length || v.root) ctx.addIssue({code:'custom',message:'CSV 请指定 rows 与 columns，请勿设置 root。'});
  } else if(v.rows||v.columns||v.delimiter) ctx.addIssue({code:'custom',message:'表格声明只用于 CSV。'});
});
const roots=/^(?:src|assets\/(?:resources|scripts)|resources)\/.+/;
const extensions={yaml:/\.ya?ml$/,json:/\.json5?$/,json5:/\.json5?$/,typescript:/\.ts$/,csv:/\.(?:csv|tsv)$/};
function valid(value) {
  assert(isLevelEditorJson(value),'数据需要为 JSON 兼容值，最多 32 层和 10 万个值。');
  return value;
}
function documentFile(file,format,source) {
  assert(typeof file==='string'&&roots.test(file)&&extensions[format]?.test(file)&&source.files.has(file),
    '请检查工程中的 '+format.toUpperCase()+' 文件路径。');
}
function plainMessage(error) {
  if (error instanceof AppError) return error.message;
  return String(error.message||'无法解析数据文件。').slice(0,200);
}
const splitText=input=>({bom:input.startsWith('\uFEFF')?'\uFEFF':'',eol:input.includes('\r\n')?'\r\n':'\n',
  text:input.replace(/^\uFEFF/,'')});
const infoFor=idFields=>[...new Set([...idFields,'id'])];
function scalarSource(node,after) {
  // Preserve inline comments, indentation and neighbouring bytes when just
  // scalar values change. Let the YAML emitter quote ambiguous string types.
  if (!YAML.isScalar(node) || !node.range || node.value===null || record(after)||Array.isArray(after) ||
    typeof after==='string' && /[\r\n]/.test(after) || node.type?.startsWith('BLOCK_')) return;
  const [start,end]=node.range;
  let value=JSON.stringify(after);
  if (typeof after==='string') {
    if (node.type==='QUOTE_SINGLE') value="'"+after.replaceAll("'","''")+"'";
    else if (node.type==='PLAIN' && /^[\p{L}\p{N}_.-]+$/u.test(after) && !/^[-?.]$/.test(after) &&
      YAML.stringify(after,{lineWidth:0}).trim()===after) value=after;
  }
  return {start,end,value};
}
function yamlFile(input,idFields=[]) {
  const {text,bom,eol}=splitText(input);
  const doc=YAML.parseDocument(text,{prettyErrors:false,version:'1.2',schema:'core',strict:true,uniqueKeys:true,
    resolveKnownTags:false,merge:false,customTags:[]});
  const issue=doc.errors[0]||doc.warnings[0];
  if (issue) throw new AppError('YAML 解析失败 · '+issue.message.slice(0,160));
  let count=0;
  YAML.visit(doc,(_key,node,path)=>{
    assert(path.length<=67&&++count<=300000,'YAML 层级过深或项目过多。');
    assert(!YAML.isAlias(node)&&!node?.anchor&&!node?.tag,'请先展开 YAML 锚点、别名和标签。');
    if (YAML.isPair(node)) assert(YAML.isScalar(node.key)&&typeof node.key.value==='string','YAML 对象键需要为字符串。');
  });
  const value=valid(doc.toJS({maxAliasCount:0}));
  function encode(next) {
    if (equal(value,next)) return input;
    const edits=[];let structural=false;
    const update=(node,before,after)=>{
      if (equal(before,after)) return node;
      if (YAML.isMap(node)&&record(before)&&record(after)) {
        const keys=node.items.map(pair=>pair.key.value);
        if (keys.some(k=>!Object.hasOwn(after,k))) structural=true;
        node.items=node.items.filter(pair=>Object.hasOwn(after,pair.key.value));
        for(const pair of node.items) pair.value=update(pair.value,before[pair.key.value],after[pair.key.value]);
        for(const [key,val] of Object.entries(after)) if (!Object.hasOwn(before,key)) {structural=true;node.set(key,doc.createNode(val));}
        return node;
      }
      if (YAML.isSeq(node)&&Array.isArray(before)&&Array.isArray(after)) {
        const primary=infoFor(idFields).find(key=>before.length && before.every(v=>record(v)&&Object.hasOwn(v,key))
          && after.every(v=>record(v)&&Object.hasOwn(v,key)) && new Set(before.map(v=>v[key])).size===before.length);
        const idx=primary?new Map(before.map((v,i)=>[v[primary],i])):null;
        if (before.length!==after.length) structural=true;
        const items=node.items;
        node.items=after.map((item,i)=>{
          const j=primary?idx.get(item[primary]):i;
          if (i!==j) structural=true;
          return j===undefined||j>=items.length?doc.createNode(item):update(items[j],before[j],item);
        });
        return node;
      }
      const edit=scalarSource(node,after);
      if (edit) edits.push(edit);
      else structural=true;
      if (YAML.isScalar(node)&&!record(after)&&!Array.isArray(after)) {node.value=after;return node;}
      const created=doc.createNode(after);
      if (node?.comment) created.comment=node.comment;
      if (node?.commentBefore) created.commentBefore=node.commentBefore;
      return created;
    };
    doc.contents=update(doc.contents,value,next);
    if (structural) return bom+doc.toString({lineWidth:0}).replaceAll('\n',eol);
    return bom+patchText(text,edits);
  }
  return {value,encode};
}

function patchText(text,edits) {
  const out=[];let cursor=0;
  for (const {start,end,value} of edits.sort((a,b)=>a.start-b.start)) {
    assert(start>=cursor&&end>=start&&end<=text.length,'数据字段存在重叠，请刷新后重试。');
    out.push(text.slice(cursor,start),value);
    cursor=end;
  }
  out.push(text.slice(cursor));return out.join('');
}
function literalFile(input,config) {
  const {bom,eol,text}=splitText(input);
  const script=config.format==='typescript',prefix=script?'':'const VALUE = ';
  const tree=ts.createSourceFile('level.ts',prefix+text,ts.ScriptTarget.Latest,true);
  assert(!tree.parseDiagnostics.length,'数据文件有语法错误，请检查常量或 JSON 数据。');
  const variables=tree.statements.filter(stmt=>ts.isVariableStatement(stmt)&&(stmt.declarationList.flags&ts.NodeFlags.Const))
    .flatMap(stmt=>Array.from(stmt.declarationList.declarations));
  const matches=variables.filter(v=>ts.isIdentifier(v.name)&&v.name.text===(script?config.constant:'VALUE'));
  assert(matches.length===1&&matches[0].initializer,'需要唯一的顶层 const '+(config.constant||'VALUE')+' 数据声明。');
  let root=matches[0].initializer;
  while (ts.isParenthesizedExpression(root)||ts.isAsExpression(root)||ts.isSatisfiesExpression(root)) root=root.expression;
  if (script) assert(ts.isObjectLiteralExpression(root)||ts.isArrayLiteralExpression(root),'当前常量不是可独立解析的数据字面量。');
  const parser=config.format==='json'?JSON:JSON5;
  const value=valid(parser.parse(script?root.getText(tree):text));
  function encode(next) {
    const edits=[];
    const update=(node,previous,current)=>{
      if (equal(previous,current)) return;
      if (Array.isArray(previous)&&Array.isArray(current)&&previous.length===current.length&&ts.isArrayLiteralExpression(node)
        &&node.elements.length===previous.length) {
        node.elements.forEach((child,i)=>update(child,previous[i],current[i]));
        return;
      }
      if (record(previous)&&record(current)&&ts.isObjectLiteralExpression(node)&&
          Object.keys(previous).length===Object.keys(current).length&&Object.keys(previous).every(k=>Object.hasOwn(current,k))) {
        const seen=new Set();
        for (const pair of node.properties) {
          const key=pair.name?.text;
          assert(ts.isPropertyAssignment(pair)&&Object.hasOwn(previous,key)&&!seen.has(key),'出现重复键或非常量字段，请在源码中修复。');
          seen.add(key);update(pair.initializer,previous[key],current[key]);
        }
        return;
      }
      const start=node.getStart(tree)-prefix.length,end=node.end-prefix.length;
      const indent=text.slice(text.lastIndexOf('\n',start-1)+1,start).match(/^\s*/)?.[0]||'';
      const source=JSON.stringify(current,null,2).replaceAll('\n',eol+indent);
      edits.push({start,end,value:source});
    };
    update(root,value,next);
    return bom+patchText(text,edits);
  }
  return {value,encode};
}
function csvFile(input,config) {
  const {text,bom,eol}=splitText(input),sep=config.delimiter||',';
  const table=[];
  let row=[],cell='',quoted=false,closed=false,total=0;
  function flush() {
    assert(++total<=100000 && row.length<256,'表格最多含 256 列、10 万个单元格。');
    row.push(cell);cell='';closed=false;
  }
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if (quoted) {
      if (c!=='"') cell+=c;
      else if (text[i+1]==='"') {cell+='"';i++;}
      else {quoted=false;closed=true;}
    } else if(c===sep) flush();
    else if(c==='\n'||c==='\r') {
      if (c==='\r'&&text[i+1]==='\n') i++;
      flush();table.push(row);row=[];
    } else {
      assert(!closed,'表格引号后应使用分隔符或换行。');
      if(c==='"') {assert(!cell,'引号只能出现在单元格开头。');quoted=true;}
      else cell+=c;
    }
  }
  assert(!quoted,'表格中存在未关闭的引号。');
  if (row.length||cell||closed) {flush();table.push(row);}
  const head=table.shift(),{columns,rows}=config;
  assert(head?.length && head.length===Object.keys(columns).length&&new Set(head).size===head.length&&
    head.every(h=>Object.hasOwn(columns,h)),'表头需要与数据声明中的列名逐一对应。');
  function decode(raw,k,n) {
    if(columns[k]==='string') return raw;
    const problem='表格第 '+n+' 行 '+k+' 列不符合 '+columns[k]+' 类型。';
    if(columns[k]==='boolean') {assert(raw==='true'||raw==='false',problem);return raw==='true';}
    const number=Number(raw);
    assert(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$/.test(raw)&&Number.isFinite(number)&&
      (columns[k]!=='integer'||Number.isSafeInteger(number)),problem);
    return number;
  }
  const value=valid({[rows]:table.map((fields,i)=>{
    assert(fields.length===head.length,'表格第 '+(i+2)+' 行列数与表头不符。');
    return Object.fromEntries(head.map((k,j)=>[k,decode(fields[j],k,i+2)]));
  })});
  const quote=x=>{
    const text=String(x);
    return text.includes(sep)||/["\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
  };
  function encode(next) {
    assert(Array.isArray(next[rows])&&Object.keys(next).length===1,'表格只可写入声明的行集合。');
    const lines=[head.map(quote).join(sep)];
    next[rows].forEach((fields,i)=>{
      assert(record(fields)&&Object.keys(fields).length===head.length&&head.every(h=>Object.hasOwn(fields,h)),'写入数据缺少声明中的表格列。');
      lines.push(head.map(k=>{
        assert(equal(fields[k],decode(String(fields[k]),k,i+2)),'表格列需要匹配声明类型。');
        return quote(fields[k]);
      }).join(sep));
    });
    return bom+lines.join(eol)+(/[\r\n]$/.test(text)?eol:'');
  }
  return {value,encode};
}

function readLevelDocument(source,spec,idFields=[]) {
  const start=performance.now(),timeout=spec.provider?.timeoutMs??10000;
  const budget=since=>assert(performance.now()-since<=timeout,'数据读取或写入超出提供器声明的 '+timeout+' 毫秒预算。');
  let config={format:spec.format??(spec.path.endsWith('.json5')?'json5':'json')};
  if (spec.provider) {
    const modulePath=spec.provider.module;
    assert(/\.json5?$/.test(modulePath),'本机会忽略可执行的数据提供器。请改用 JSON / JSON5 数据声明，或将关卡导出为原生格式。');
    documentFile(modulePath,'json',source);
    const declaration=providerSchema.safeParse(source.parse(modulePath,null));
    assert(declaration.success,'需要 protocolVersion 为 1 的 level-data 声明和受支持的 format。');
    config=declaration.data;
    if (config.format==='csv'&&spec.path.endsWith('.tsv')&&!config.delimiter) config.delimiter='\t';
  }
  documentFile(spec.path,config.format,source);
  if (config.format==='typescript') assert(/^(?:src\/(?:data|levels|theme\/[\w-]+\/levels)|assets\/scripts\/data)\/.+\.ts$/.test(spec.path),
    '静态常量仅支持 src/data、src/levels、主题 levels 或 assets/scripts/data 中的 TypeScript 文件。');
  const parse=input=>config.format==='yaml'?yamlFile(input,idFields):
    config.format==='csv'?csvFile(input,config):literalFile(input,config);
  const initial=source.read(spec.path);
  const file=parse(initial);
  const root=config.root??[];
  const pick=(obj,path)=>path.reduce((parent,k)=>{
    assert(record(parent)&&Object.hasOwn(parent,k),'找不到数据声明所指定的字段 '+k+'。');
    return parent[k];
  },obj);
  const value=structuredClone(pick(file.value,root));
  budget(start);
  function write(next) {
    const now=performance.now();
    let expected=next;
    if (root.length) {
      expected=structuredClone(file.value);
      pick(expected,root.slice(0,-1))[root.at(-1)]=next;
    }
    valid(expected);
    if (equal(expected,file.value)) return initial;
    try {
      const encoded=file.encode(expected);
      assert(Buffer.byteLength(encoded)<=TEXT_LIMIT,'写入后的文档超过 2 MiB，请拆分后保存。',413);
      assert(equal(parse(encoded).value,expected),'写入后回读不符，已保留原文件。');
      budget(now);
      return encoded;
    } catch(error) {
      if (error instanceof AppError) throw error;
      throw new AppError(plainMessage(error));
    }
  }
  return {value,write,meta:{path:spec.path,schema:spec.schema,format:config.format,
    module:spec.provider?.module,constant:config.constant,root,rows:config.rows}};
}
function parseImport(content,format) {
  assert(typeof content==='string'&&content.length>0&&Buffer.byteLength(content)<=TEXT_LIMIT,'关卡文本为空或超过 2 MiB。');
  try {
    assert(['json','json5','yaml'].includes(format),'仅支持 JSON、JSON5 和 YAML 文件。');
    const data=format==='yaml'?yamlFile(content).value:literalFile(content,{format}).value;
    assert(record(data),'需要包含关卡字段的对象。');
    return data;
  } catch(error) {
    if (error instanceof AppError) throw error;
    throw new AppError(plainMessage(error));
  }
}
module.exports={readLevelDocument,plainMessage,parseImport};
