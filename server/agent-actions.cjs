'use strict';
const path=require('node:path');
const {createTwoFilesPatch,diffLines}=require('diff');
const {assert,AppError,dirOf,snapshot,sha}=require('./project.cjs');
const {canWriteProjectPath,readProjectFile,writeProjectFile,checkpoint,diff,restore,recordAssets}=require('./workfiles.cjs');
const {allowedPath}=require('./agent-tools.cjs');
const textures=require('./reference-batch.cjs');

const reject = (path,message) => new AppError(path+' · '+message,409);
const lf = text=>text.replace(/\r\n/g,'\n');
function regularMedia(item){
  return typeof item?.commit==='function'&&/^assets\/resources\/aigc\/(?:images|audio)\/[^/\\]+\.(png|wav)$/.test(item.path)&&
    allowedPath(item.path);
}
function readOriginal(projectId,rel) {
  try{
    const file=readProjectFile(projectId,rel);
    assert(typeof file.content==='string','只能改动文本文件。',415);
    return {rel,etag:file.etag,original:file.content,content:lf(file.content)};
  }catch(e){
    if(e instanceof AppError && e.status===404)return {rel,etag:null,original:'',content:''};
    throw e;
  }
}
function planEdits(id,changes,expectedHash,media=[]) {
  assert(Array.isArray(changes)&&Array.isArray(media)&&(changes.length>0||media.length>0)&&changes.length<=180,'没有可用补丁或一次修改过多，请分批处理。');
  const current=snapshot(dirOf(id));
  assert(!expectedHash||current===expectedHash,'模型执行期间源文件已变化，本次未写入，请基于当前版本重试。',409);
  textures.validatePending(id,media,current);
  const files=new Map();
  let total=0;
  for(const c of changes) {
    const rel=c?.path;
    assert(typeof rel==='string' && path.posix.normalize(rel)===rel && !rel.includes('\\') &&
      allowedPath(rel)&&canWriteProjectPath(rel),'只能编辑当前工程的游戏脚本、主题或资源配置。',403);
    assert([c.before,c.after].every(s=>typeof s==='string'&&s.isWellFormed()&&!s.includes('\0')),'补丁不是有效的文本。');
    total+=Buffer.byteLength(c.before)+Buffer.byteLength(c.after);
    assert(total<2200000,'本次修改过多，请分批处理。',413);
    const key=rel.toLowerCase();
    let row=files.get(key);
    if(!row){row=readOriginal(id,rel);files.set(key,row)}
    if(row.rel!==rel)throw reject(rel,'同一文件的路径大小写不一致');
    const before=lf(c.before), after=lf(c.after);
    if(before==='') {
      if(row.etag!==null || row.content!=='')throw reject(rel,'新增文件已存在，请提供原文件中的唯一内容');
      row.content=after;
    }else{
      const start=row.content.indexOf(before);
      if(start<0)throw reject(rel,'补丁与当前源码不一致，未找到原始片段。请先重新读取该文件。');
      if(row.content.indexOf(before,start+1)!==-1)throw reject(rel,'补丁可匹配多处，请提供更完整的上下文。');
      row.content=row.content.slice(0,start)+after+row.content.slice(start+before.length);
    }
  }
  const rows=[],view=[];
  for(const row of files.values()){
    if(row.original.includes('\r\n'))row.content=row.content.replaceAll('\n','\r\n');
    if(row.content===row.original)continue;
    const bytes=Buffer.byteLength(row.content);
    assert(bytes<=1800000, row.rel+' · 单文件过大，未写入。',413);
    if(/\.(ts|js|tsx|jsx)$/i.test(row.rel)){
      assert(row.content.trim(),'不能用空白内容覆盖脚本。',403);
      // The Cocos build worker receives only isolated source copies. Keep server-side
      // imports, absolute file references and executables out of generated game scripts.
      const ts=require('typescript');
      const ast=ts.createSourceFile(row.rel,row.content,ts.ScriptTarget.Latest,true);
      const issues=ast.parseDiagnostics;
      if(issues.length){
        const pos=ast.getLineAndCharacterOfPosition(issues[0].start||0);
        throw reject(row.rel,'第 '+(pos.line+1)+' 行语法错误 · '+ts.flattenDiagnosticMessageText(issues[0].messageText,' '));
      }
      const checkSource=spec=>{
        if(typeof spec!=='string')throw reject(row.rel,'请使用游戏工程或 Cocos 的静态引用。');
        if(['cc','cc/env','@playcraft/adsdk','@playcraft/ads-tracking','@playcraft/devkit'].includes(spec))return;
        const local=path.posix.normalize(path.posix.join(path.posix.dirname(row.rel),spec));
        assert(/^\.\.?\//.test(spec)&&!/[\\:\0]/.test(spec)&&/^(?:assets|src)\//.test(local)&&allowedPath(local),
          '游戏脚本只能引用当前工程的资源、Cocos 和 PlayCraft SDK。',403);
      };
      const visit=node=>{
        if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier)
          checkSource(node.moduleSpecifier.text);
        if(ts.isExternalModuleReference(node))checkSource(node.expression?.text);
        if(ts.isCallExpression(node)&&(node.expression.kind===ts.SyntaxKind.ImportKeyword
          ||(ts.isIdentifier(node.expression)&&node.expression.text==='require')))checkSource(node.arguments[0]?.text);
        ts.forEachChild(node,visit);
      };
      visit(ast);
    }else if(/\.json5?$/i.test(row.rel)){
      let parsed;
      try{parsed=(/\.json5$/i.test(row.rel)?require('json5'):JSON).parse(row.content.replace(/^\uFEFF/,''))}
      catch(e){throw reject(row.rel,'JSON 格式无效 · '+e.message.slice(0,120))}
      if(/^src\/level-editor\.json5?$/i.test(row.rel)){
        const result=require('./params-reference.cjs').validateLevelEditorDefinition(parsed);
        if(!result.ok)throw reject(row.rel,'无效的关卡编辑声明。'+result.diagnostics.slice(0,4).map(d=>d.message).join(' / ').slice(0,300));
        const ext=result.definition.extensions;
        if(ext?.validators?.length||Object.keys(ext?.views??{}).length)
          throw reject(row.rel,'本机不执行工程自定义验证器或视图模块。请改用内置声明。');
      }
    }
    let added=0,removed=0;
    for(const part of diffLines(row.original,row.content,{timeout:300})||[]){
      if(part.added)added+=part.count;
      if(part.removed)removed+=part.count;
    }
    const status=row.etag==null?'added':'modified';
    const patch=createTwoFilesPatch(row.rel,row.rel,row.original,row.content,'','',{context:3,timeout:450});
    row.afterHash=sha(row.content);
    rows.push(row);
    view.push({path:row.rel,status,added,removed,beforeHash:row.etag,afterHash:row.afterHash,
      diff:patch?.slice(0,200000)||'文件较大，请在版本中查看。'});
  }
  for(const m of media) {
    const file=m?.path;
    assert(allowedPath(file),'素材路径无效。',403);
    if(textures.isTexture(m)){
      const binary=m.kind!=='meta';
      view.push({path:file,status:'added',binary,added:binary?0:1,removed:0,beforeHash:null,afterHash:m.hash,
        diff:(m.kind==='audio'?'原音频 · '+m.key:binary?'参考纹理 · '+m.width+' × '+m.height+' · '+m.key:textures.sidecarLabel(m))+' · '+m.size+' 字节'});
      continue;
    }
    assert(regularMedia(m),'素材路径无效。',403);
    view.push({path:file,status:'added',binary:true,added:0,removed:0,afterHash:m.hash,
      diff:(m.referenceId?'参考素材导入':'本机生成')+' · '+m.mime+' · '+m.size+' 字节'});
  }
  return {rows,changes:view,sourceHash:current,media};
}

function applyEdits(id,plan,sessionId,turn) {
  assert(plan.rows.length>0||plan.media?.length,'没有需要写入的内容。');
  const now=snapshot(dirOf(id));
  assert(now===plan.sourceHash,'确认期间文件已变化，未写入。请重新检查差异。',409);
  const media=plan.media||[],textureWrites=textures.beginWrites(id,media,now,plan.changes);
  assert(media.every(item=>textures.isTexture(item)||regularMedia(item)),'素材路径无效。',403);
  const point=checkpoint(id,{sessionId,turnId:turn.id,kind:turn.checkpointId?'agent-repair':'agent',
    label:(turn.checkpointId?'自动修复前 · ':'对话修改前 · ')+turn.message.slice(0,60)});
  assert(point.sourceHash===now,'文件已被其他人修改，请重试。',409);
  const done=[],assets=[],receipts=[];
  try{
    const batch=media.some(item=>!textures.isTexture(item))?require('./media-local.cjs').beginAssetBatch(id):null;
    for(const r of plan.rows){
      writeProjectFile(id,r.rel,r.content,r.etag);
      done.push(r);
    }
    for(const m of media){
      const texture=textures.isTexture(m);
      const item=texture?textureWrites.commit(m):m.commit(batch);
      if(!item.reused)done.push({rel:item.path,afterHash:item.hash});
      if(texture){
        if(item.kind==='meta')continue;
        receipts.push({...item,etag:item.hash,tool:item.kind==='audio'?'参考音频导入':'参考纹理导入',source:item.name,
          batchId:item.referenceId,checkpointId:turn.checkpointId||point.id});
      }
      assets.push(item);
    }
    const changed=diff(id,turn.checkpointId||point.id);
    textures.compactChanges(id,changed.changes,[...(turn.aiPaths||[]),...plan.changes.map(c=>c.path)],media);
    textureWrites?.verify(changed.sourceHash);
    if(receipts.length){
      if(batch?.confirm.length)batch.records.push(...receipts);
      else assert(recordAssets(id,receipts).ok,'参考纹理处理记录保存失败。',409);
    }
    batch?.finish();
    if(assets.length)(turn.assets||=[]).push(...assets);
    return {checkpointId:turn.checkpointId||point.id,afterHash:changed.sourceHash,changes:changed.changes};
  }catch(e){
    // Roll back only our writes and only if they still match our just-written bytes.
    const paths=done.filter(r=>{
      try{return (!textureWrites||textureWrites.stillOurs(r.rel))&&readProjectFile(id,r.rel).etag===r.afterHash}
      catch{return false}
    }).map(r=>r.rel);
    try{
      if(paths.length)restore(id,point.id,{paths,expectedHash:snapshot(dirOf(id)),label:'中止不完整修改'});
    }finally{textureWrites?.cleanup()}
    if(done.length!==paths.length)throw new AppError('写入期间文件又有变化，已保留外部改动。请检查版本 '+point.id,409);
    if(textureWrites&&!(e instanceof AppError))
      throw new AppError('参考纹理写入失败。请核对同名文件、文件占用和写入权限。检查点 '+point.id,409);
    throw e;
  }
}
function parseOutput(raw) {
  let value;
  try{value=JSON.parse(raw)}catch{throw new AppError('Codex 返回的补丁不完整，未执行修改。请重试或拆分任务。',502)}
  assert(typeof value?.answer==='string'&&value.answer.length<=240000,'模型没有返回有效答复',502);
  const steps=Array.isArray(value.playtest)?value.playtest.map(s=>{
    const step={...s};
    // Strict schema requires a duration even where the native recorder supplies a default.
    if(step.ms===0&&step.action!=='wait')delete step.ms;
    return step;
  }):[];
  return {answer:value.answer,changes:value.changes||[],build:value.build===true,playtest:steps,
    ...(Object.hasOwn(value,'referenceActions')?{referenceActions:value.referenceActions}:{}),
    question:typeof value.question==='string'?value.question.trim().slice(0,1200):''};
}
function streamAnswer(raw){
  const prefix=/^\s*\{\s*"answer"\s*:\s*"/.exec(raw);
  if(!prefix)return '';
  const encoded=raw.slice(prefix[0].length);
  let i=0;
  for(;i<encoded.length;i++){
    if(encoded[i]==='"')break;
    if(encoded[i]==='\\')i+=encoded[i+1]==='u'?5:1;
  }
  try{return JSON.parse('"'+encoded.slice(0,i)+'"')}catch{return ''}
}
module.exports={planEdits,applyEdits,parseOutput,streamAnswer};
