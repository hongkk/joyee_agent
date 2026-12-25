'use strict';
// Synchronous, project-bound checks shared by the UI and Codex. Parse source
// and metadata only. No project scripts are ever evaluated by this module.
const path=require('node:path');
const fs=require('node:fs');
const JSON5=require('json5');
const {root,stateFile,readJSON,sha,environment,assert}=require('./project.cjs');
const io=require('./workfiles-io.cjs');
const languages=['en','zh','zh-TW','ja','ko','de','fr','es','pt','it','ru','ar','tr','id','ms','th','vi'];
const gameScripts=/^assets\/scripts\/(game|core|ui)\/.*\.[jt]sx?$/i;
const assets=/^(?:assets|resources|src\/theme)\//;
const media={
  audio:/\.(mp3|wav|m4a|aac|ogg|opus|flac|mid|midi)$/i,
  image:/\.(png|jpe?g|gif|webp|avif|bmp|svg|ktx2?|atlas|psd|pvr|tga|tiff?)$/i,
  model:/\.(glb|gltf|fbx|obj|stl|dae)$/i,
  video:/\.(mp4|webm|mov|m4v|ogv)$/i,
  font:/\.(ttf|otf|fnt|woff2?)$/i
};
function groupOf(rel){
  return Object.entries(media).find(([,re])=>re.test(rel))?.[0]||
    (/\.(js|ts|tsx|jsx)$/i.test(rel)?'script':/\.(json5?|scene|prefab|anim)$/i.test(rel)?'config':'other');
}
const total=rows=>rows.reduce((sum,row)=>sum+row.bytes,0);
function imageInfo(b){
  if(b.length<24)return null;
  if(b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&b.toString('ascii',12,16)==='IHDR')
    return {format:'PNG',width:b.readUInt32BE(16),height:b.readUInt32BE(20),...(b.length>=26?{alphaChannel:[4,6].includes(b[25])}:{})};
  if(b.toString('ascii',0,3)==='GIF')return {format:'GIF',width:b.readUInt16LE(6),height:b.readUInt16LE(8)};
  if(b.toString('ascii',8,12)==='WEBP'&&b.length>=30){
    const type=b.toString('ascii',12,16);
    if(type==='VP8X')return {format:'WebP',width:b.readUIntLE(24,3)+1,height:b.readUIntLE(27,3)+1,alphaChannel:!!(b[20]&16)};
    if(type==='VP8 ')return {format:'WebP',width:b.readUInt16LE(26)&16383,height:b.readUInt16LE(28)&16383};
    if(type==='VP8L')return {format:'WebP',width:(b.readUInt16LE(21)&16383)+1,height:((b.readUInt32LE(21)>>>14)&16383)+1};
  }
  if(b[0]===255&&b[1]===216){
    for(let i=2;i+8<b.length&&b[i]===255;){
      const code=b[i+1];
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(code))
        return {format:'JPEG',width:b.readUInt16BE(i+7),height:b.readUInt16BE(i+5)};
      const size=b.readUInt16BE(i+2);
      if(size<2||code===218||code===217)break;
      i+=2+size;
    }
  }
  return null;
}
function wavInfo(b) {
  if(b.length<44||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE')return null;
  let rate,channels,sampleRate,bits,dataSize;
  for(let i=12;i+8<=b.length;){
    const tag=b.toString('ascii',i,i+4),len=b.readUInt32LE(i+4),start=i+8;
    if(start+len>b.length)return null;
    if(tag==='fmt '&&len>=16){
      channels=b.readUInt16LE(start+2);sampleRate=b.readUInt32LE(start+4);
      rate=b.readUInt32LE(start+8);bits=b.readUInt16LE(start+14);
    }
    if(tag==='data')dataSize=len;
    i=start+len+(len%2);
  }
  if(!rate||dataSize===undefined)return null;
  return {format:'WAV',sampleRate,channels,bits,seconds:Math.round(1000*dataSize/rate)/1000};
}
function modelInfo(b,file){
  const glb=/\.glb$/i.test(file);
  if(!glb&&!/\.gltf$/i.test(file))return null;
  try{
    if(glb&&(b.length<20||b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(8)!==b.length
       ||b.toString('ascii',16,20)!=='JSON'||b.readUInt32LE(12)>b.length-20))throw Error();
    const bytes=glb?b.subarray(20,20+b.readUInt32LE(12)):b;
    if(bytes.length>4*1024*1024)return {warning:'模型清单大于 4 MiB，未解码。'};
    const tree=JSON.parse(bytes.toString('utf8'));
    const count=k=>Array.isArray(tree[k])?tree[k].length:0;
    const links=[...(tree.images||[]),...(tree.buffers||[])].map(r=>r?.uri).filter(uri=>typeof uri==='string'&&!uri.startsWith('data:'));
    return {format:glb?'GLB':'glTF',version:String(tree.asset?.version||'').slice(0,20),
      nodes:count('nodes'),meshes:count('meshes'),textures:count('textures'),
      materials:count('materials'),animations:count('animations'),linkedFiles:links.length,
      external:links.filter(uri=>/^([a-z]+:|\/|\\|\.\.\/)/i.test(uri)).length};
  }catch{return {warning:'模型清单或文件头无效。'}}
}
function inventory(project){
  const data=new Map(),files=[];
  const {allowedPath}=require('./agent-tools.cjs');
  let budget=8*1024*1024;
  const {sourceHash}=io.scan(project.id,(entry,bytes)=>{
    const file=entry.path;
    if(!allowedPath(file))return;
    const group=groupOf(file);
    let info=null;
    if(assets.test(file)){
      if(group==='image')info=imageInfo(bytes);
      if(group==='audio')info=wavInfo(bytes);
      if(group==='model')info=modelInfo(bytes,file);
    }
    files.push({path:file,bytes:entry.size,hash:entry.etag,group,...(info?{info}:{})});
    if(!entry.binary&&entry.size<=Math.min(1024*1024,budget)&&
      (gameScripts.test(file)||/^(package\.json|src\/theme\/.*(?:runtime\.json5|index\.ts)|assets\/scripts\/platform\/themeI18n\.ts)$/.test(file))){
      data.set(file,bytes.toString('utf8'));budget-=entry.size;
    }
  });
  return {data,files,sourceHash,byPath:new Map(files.map(f=>[f.path,f]))};
}
function i18n(inv,check){
  function read(file) {
    const text=inv.data.get(file);
    if(!text){check('block',file,'无法读取该文件或文件过大。');return {}}
    try{
      const table=JSON5.parse(text);
      if(!table||typeof table!=='object'||Array.isArray(table))throw Error();
      return table;
    }catch{check('block',file,'语言表应为有效的 JSON5 对象。');return {}}
  }
  const base=read('src/theme/i18n.runtime.json5');
  const themes=inv.files.filter(row=>/^src\/theme\/[^/]+\/theme\.i18n\.runtime\.json5$/.test(row.path));
  const tables=(themes.length?themes:[{path:''}]).slice(0,20).map(({path:file})=>{
    const key=file?file.split('/')[2]:'默认',over=file?read(file):{};
    const keys=[...new Set([...Object.keys(base),...Object.keys(over)])];
    assert(keys.length<=5000,'语言表包含的键超过 5000 个。',413);
    const effective=k=>({...base[k],...over[k]});
    const metrics=languages.map(code=>{
      const missing=[],extraLong=[],different=[];
      for (const name of keys){
        const table=effective(name),value=table[code];
        if(typeof value!=='string'||!value.trim())missing.push(name);
        else{
          const slots=v=>String(v).match(/\{[\w.]+\}|%[\d$]*[sdif]/g)?.sort().join('/')||'';
          if(slots(table.en||table.zh||'')!==slots(value))different.push(name);
          if(value.length>Math.max(32,String(table.en||table.zh||'').length*1.6))extraLong.push(name);
        }
      }
      return {code,covered:keys.length-missing.length,total:keys.length,
        missing:missing.slice(0,20),placeholderMismatch:different.slice(0,20),longText:extraLong.slice(0,20)};
    });
    const gap=metrics.filter(m=>m.missing.length||m.placeholderMismatch.length);
    check(!keys.length?'block':gap.length?'warn':'pass',key+' · 17 种语言',keys.length+' 个键，'+gap.length+' 种语言存在空白或占位符差异。');
    return {theme:key,metrics};
  });
  const mirror=inv.data.get('assets/scripts/platform/themeI18n.ts')||'';
  const text=/\bTHEME_I18N_RUNTIME\b[^=]*=\s*({[\s\S]*?})\s*;/.exec(mirror)?.[1];
  let drift=[];
  try{
    const runtime=JSON5.parse(text||'');
    for(const k of Object.keys(base))for(const code of languages)
      if(base[k]?.[code]!==runtime[k]?.[code])drift.push(k+'.'+code);
    check(drift.length?'warn':'pass','运行表镜像对照',drift.length+' 个译文与 assets/scripts/platform/themeI18n.ts 不一致。');
  }catch{check('warn','运行表镜像对照','无法直接解析镜像，请检查运行时注册的语言数据。')}
  const literals=[];
  for(const [file,src] of inv.data)if(gameScripts.test(file)){
    for(const [n,line] of src.split('\n').entries())
      if(/['"`][^'"`\n]*[\u3400-\u9fff]/.test(line)&&literals.length<30)literals.push(file+':'+(n+1));
  }
  if(literals.length)check('warn','疑似硬编码文案',literals.slice(0,6).join('、')+' 等，需手工确认。');
  return {tables,mirrorDifferences:drift.slice(0,80),literalLocations:literals};
}
function scripts(inv){
  const ts=require('typescript');
  const calls=[],events=[],errors=[],strings=[],constructs=[];
  const capture=(list,value,loc)=>{if(list.length<5000)list.push({value,loc})};
  for(const [file,text] of inv.data){
    if(!gameScripts.test(file))continue;
    const src=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,false);
    for(const diag of src.parseDiagnostics.slice(0,10))errors.push(file+':'+(src.getLineAndCharacterOfPosition(diag.start).line+1));
    const visit=node=>{
      const loc=()=>file+':'+(src.getLineAndCharacterOfPosition(node.getStart(src)).line+1);
      if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)){
        const name=node.expression.name.text;
        capture(calls,name,loc());
        if(name==='on'&&node.arguments[0])capture(events,node.arguments[0].getText(src).slice(0,100),loc());
      }
      if(ts.isStringLiteralLike(node)&&node.text.length<160)capture(strings,node.text,loc());
      if(ts.isIdentifier(node))capture(constructs,node.text,loc());
      ts.forEachChild(node,visit);
    };
    visit(src);
  }
  return {calls,events,errors,strings,constructs};
}
function pipeline(inv,check){
  const critical=['assets/scenes/Game.scene','assets/scripts/game/GameRoot.ts','assets/scripts/game/GameRoot.ts.meta',
    'assets/scripts/platform/playcraft-adsdk.ts','build-configs/web-mobile.json','src/theme/index.ts','package.json'];
  const protectedFiles=['assets/scripts/platform/playcraft-adsdk.ts','assets/scripts/platform/playcraft-defines.ts',
    'build-configs/web-mobile.json','builds.config.js','build-templates/web-mobile/application.js',
    'assets/scripts/game/GameRoot.ts.meta','assets/scenes/Game.scene.meta','settings/v2/packages/builder.json'];
  const missing=critical.filter(f=>!inv.byPath.has(f));
  const changed=protectedFiles.filter(f=>inv.byPath.get(f)?.hash!==sha(fs.readFileSync(path.join(root,'templates/cocos',f))));
  check(missing.length?'block':'pass','Cocos 模板入口',missing.length?'缺少 '+missing.join('、'):'场景、脚本、元数据与构建入口齐全。');
  check(changed.length?'warn':'pass','关键模板文件',changed.length?'与内置模板不同，请核对 '+changed.join('、'):'所选 '+protectedFiles.length+' 个保护文件与内置模板一致。');
  let pkg={};
  try{pkg=JSON.parse(inv.data.get('package.json'))||{}}catch{check('block','依赖声明','package.json 无法解析。')}
  const env=environment();
  const versions=Object.entries({cocos:pkg.creator?.version,adsdk:pkg.dependencies?.['@playcraft/adsdk'],
    'ads-tracking':pkg.dependencies?.['@playcraft/ads-tracking'],devkit:pkg.devDependencies?.['@playcraft/devkit']})
    .map(([name,version])=>({name,version:typeof version==='string'?version.slice(0,80):null,installed:name==='cocos'?env.engine:env[name]}));
  check(versions.every(v=>v.version&&v.installed===v.version)?'pass':'warn','依赖版本',
    versions.map(v=>v.name+' '+(v.version||'未声明')+(v.installed!==v.version?' / 本机 '+(v.installed||'未知'):'')).join(' · '));
  const refs=scripts(inv);
  if(refs.errors.length)check('block','脚本语法',refs.errors.slice(0,10).join('、'));
  const expected=['setConfig','playcraftInit','playcraftStart','playcraftInteractive','playcraftChallengeStart',
    'recordPlaycraftChallengeProgress','playcraftRecordSuccess','playcraftRecordFailed','playcraftFinish','playcraftRetry','playcraftInstall'];
  const lifecycle=expected.map(method=>({method,locations:refs.calls.filter(r=>r.value===method).map(r=>r.loc).slice(0,8)}));
  const gaps=lifecycle.filter(o=>!o.locations.length).map(o=>o.method);
  check(gaps.length?'warn':'pass','游戏脚本中的 SDK 调用',
    gaps.length?'未发现以下直接调用 '+gaps.join('、'):'找到 '+expected.length+' 项直接调用，调用时序与触发次数需试玩验证。');
  const events=['playcraftPause','playcraftResume'].filter(s=>!refs.events.some(e=>e.value.includes(s)));
  check(events.length?'warn':'pass','暂停与恢复',events.length?'未找到 '+events.join('、'):'已找到两项事件监听。');
  return {missing,changed,versions,lifecycle,syntaxErrors:refs.errors};
}
function mediaReport(project,inv,group,check){
  const files=inv.files.filter(f=>assets.test(f.path)&&Object.hasOwn(media,f.group)&&(!group||f.group===group));
  const ordered=files.sort((a,b)=>b.bytes-a.bytes);
  const hashes=new Map();
  for(const file of files)hashes.set(file.hash,[...(hashes.get(file.hash)||[]),file.path]);
  const duplicateFiles=[...hashes.values()].filter(v=>v.length>1).slice(0,30);
  check(files.length?'pass':'info','工程可用素材',files.length+' 个匹配文件，共 '+total(files).toLocaleString('en')+' 字节。');
  if(duplicateFiles.length)check('warn','重复内容',duplicateFiles.length+' 组文件内容相同。删除前请核对现有绑定。');
  for(const file of ordered.filter(f=>f.info?.warning||f.info?.external).slice(0,5)){
    check('warn',file.path,file.info.warning||'模型引用了工程外或上级路径，请核对依赖。');
  }
  const {tasks}=require('./media-store.cjs').load();
  const generated=tasks.filter(t=>t.projectId===project.id&&(!group||t.kind===group)).slice(0,10)
    .map(({id,source,kind,status,createdAt,endedAt,outputs})=>({id,source,kind,status,createdAt,endedAt,outputs:(outputs||[]).map(({name,size,mime})=>({name,size,mime}))}));
  if(generated.length)check('info','最近任务',generated.length+' 条本项目生成记录，是否已绑定请核对工程引用。');
  return {fileCount:files.length,totalBytes:total(files),files:ordered.slice(0,40),duplicateFiles,generated};
}
function rendering(runs,check) {
  const measurements=runs.filter(r=>r.ok&&r.viewport?.canvasWidth&&r.viewport.canvasHeight).slice(0,12).map(r=>{
    const v=r.viewport;
    const round=x=>Math.round(x*100)/100;
    const cssWidth=v.canvasRect?.width||v.width,cssHeight=v.canvasRect?.height||v.height;
    return {runId:r.id,viewport:v,effectiveX:round(v.canvasWidth/cssWidth),effectiveY:round(v.canvasHeight/cssHeight),
      pixels:v.canvasWidth*v.canvasHeight,report:r.reportUrl,cover:r.coverUrl};
  });
  if(!measurements.length)check('info','画布实测','此构建尚无有效画布测量。请先运行多设备检查。');
  for(const m of measurements){
    const v=m.viewport;
    const low=Math.min(m.effectiveX,m.effectiveY)<v.dpr*0.9;
    if(v.frameWidth&&(Math.abs(v.width-v.frameWidth)>2||Math.abs(v.height-v.frameHeight)>2)){
      check('warn','内嵌视口','内框 '+v.frameWidth+' × '+v.frameHeight+' 与外框尺寸不同，请核对触点映射。');
    }
    check(low?'warn':'pass',v.width+' × '+v.height+' · DPR '+v.dpr,
      '实际 '+v.canvasWidth+' × '+v.canvasHeight+'，相对显示尺寸 '+m.effectiveX+' × '+m.effectiveY+'。'+(low?'渲染分辨率低于设备像素比。':''));
  }
  return measurements;
}
// The optional preview and delivery can share channel names and differ in
// content, settings, source or build. Keep both histories visibly separate.
function packaging(jobs,preview,sourceHash,check){
  const previewRows=preview?.previews?.length?preview.previews:preview?.artifacts||[];
  const delivery=jobs.find(j=>j.mode==='export'&&j.status==='success'&&j.artifacts?.length);
  const policies=require('./delivery-channels.cjs').deliveryChannels;
  function rows(job,items,kind){
    if(!job||!items?.length)return [];
    const sameSource=job.sourceHash===sourceHash;
    const result=items.map(f=>{
      const channel=f.channel||f.id;
      const limit=policies.find(c=>c.id===channel);
      const measured=channel==='snapchat'?f.expandedBytes:f.bytes;
      const cap=f.sizeLimitBytes||limit?.sizeLimitBytes;
      const over=Number.isFinite(measured)&&cap&&limit
        ?(limit.sizeInclusive?measured>cap:measured>=cap):null;
      return {id:f.id,channel,kind,jobId:job.id,sameSource,bytes:f.bytes,format:f.format,
        measuredBytes:measured,expanded:channel==='snapchat',limitBytes:cap,
        advisory:!!limit?.sizeAdvisory,over,summary:f.summary?.status,sha256:f.sha256};
    });
    const count=result.filter(f=>f.over===true).length;
    check(!sameSource||count?'warn':'info',kind+'包体记录',
      '构建 '+job.id+' · '+items.length+' 份'+(sameSource?'，源码一致':'，来自旧源码')+
      (count?'，其中 '+count+' 份达到或超出受限值或建议值。':'。')+'下载或交付前请复核实体文件。');
    return result;
  }
  const previews=rows(preview,previewRows,'预览');
  const channels=rows(delivery,delivery?.artifacts,'交付');
  if(!channels.length)check('info','交付包体','尚无成功交付记录。预览可能包含诊断信息，大小不能当成交付结果。');
  return {previews,channels};
}
function inspect(project,row,getMatches){
  const checks=[];
  const check=(level,label,message)=>checks.push({level,label,message});
  const inv=inventory(project), files=inv.files;
  let jobs=[];
  if(io.stat(stateFile)?.isFile())jobs=readJSON(stateFile).jobs.filter(job=>job.projectId===project.id);
  const job=jobs.find(j=>j.id===project.previewId&&j.status==='success');
  const current=!!job&&job.sourceHash===inv.sourceHash;
  const action=row.action;
  let details={};
  const gameFiles=files.filter(f=>assets.test(f.path)&&!f.path.endsWith('.meta')).sort((a,b)=>b.bytes-a.bytes);
  if(['density','playtest','compare','pipeline','guard','convert','export','adaptation'].includes(action)){
    check(current?'pass':'warn','当前预览',job?'构建 '+job.id+(current?' 与当前源码一致。':' 属于旧版本，请重新编译。'):'尚无成功构建，请先编译预览。');
  }
  if(['audio','image','library','model','sprite','video'].includes(action)){
    const group=action==='library'?null:action==='sprite'?'image':action;
    details=mediaReport(project,inv,group,check);
    if(action==='video')check('info','本地视频','可以直接选择本机视频进行抽帧。文件在浏览器中解码。');
  }else if(action==='export'){
    const bytesByType={};
    for(const f of gameFiles)bytesByType[f.group]=(bytesByType[f.group]||0)+f.bytes;
    const affected=[];
    for(const [file,text] of inv.data)if(gameScripts.test(file))for(const [n,line] of text.split('\n').entries())
      if(/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(|https?:\/\//i.test(line)&&affected.length<40)affected.push(file+':'+(n+1));
    check('info','资源与脚本合计',total(gameFiles).toLocaleString('en')+' 字节，源文件统计不等于交付包大小。');
    check(affected.length?'warn':'pass','外部请求线索',affected.length?'请复核 '+affected.slice(0,5).join('、'):'未在已解析的游戏脚本中识别常见请求标记，仍需离线验证。');
    details={bytesByType,top:gameFiles.slice(0,20),possibleRequests:affected,...packaging(jobs,job,inv.sourceHash,check)};
  }else if(['pipeline','guard','convert'].includes(action)){
    details=pipeline(inv,check);
    if(action==='convert')check('info','来源核对','仅检查了目标模板。转换还需选入已获授权的参考内容。');
  }else if(action==='i18n')details=i18n(inv,check);
  else if(action==='references'){
    const matches=files.filter(f=>/(^|\/)(references?|remix(?:es)?|参考素材|参考工程)\//i.test(f.path));
    details={count:matches.length,files:matches.slice(0,40)};
    check('info','已落盘参考目录',matches.length+' 个匹配文件，对话附件另计。只使用当前工程或用户主动选入的内容。');
  }else if(action==='recommend'){
    const {skills,lockHash}=getMatches();
    details={lockHash,suggestions:skills.map(s=>({id:s.id,title:s.title,enabled:s.enabled,installed:!s.uninstalled,revision:s.revision,matchedTerms:s.matchedTerms,dependencies:s.dependencies}))};
    check('info','技能推荐',skills.length?'本机目录匹配 '+skills.length+' 项，请核对锁定摘要和启用状态。':'尚未匹配，请输入更明确的任务描述。');
  }else if(['density','playtest','compare','adaptation'].includes(action)){
    const play=require('./playtest.cjs');
    const plan=play.getPlan(project.id);
    const runs=job?play.listRuns(project.id).filter(r=>r.jobId===job.id):[];
    details={plan,runs:runs.slice(0,10)};
    if(action==='playtest'||action==='compare'){
      check(plan?'pass':'info','试玩计划',plan?plan.steps.length+' 个动作，'+plan.width+' × '+plan.height+' @'+plan.dpr+'x。':'当前项目尚未保存试玩计划。');
      const videos=runs.filter(r=>r.ok&&r.url);
      check('info','实测记录',runs.length+' 次试跑或录制，'+videos.length+' 份视频，'+runs.filter(r=>r.endingReached).length+' 次到达结算。');
      if(action==='compare')check('info','抽帧前提','对比需要一份已授权参考和一份本机回放。');
    }else{
      details.measurements=rendering(runs,check);
      if(action==='adaptation'){
        const src=scripts(inv);
        const input=src.events.filter(t=>/touch|pointer|tap|mouse/i.test(t.value));
        const resize=src.events.filter(t=>/resize|orientation|size_changed/i.test(t.value));
        check(input.length?'pass':'warn','触摸监听',input.length+' 个直接绑定，需配合实际触点验证。');
        check(resize.length?'pass':'warn','方向与尺寸监听',resize.length+' 个直接绑定，主动计算的布局请用横竖屏实测。');
        details.bindings={input:input.slice(0,20),resize:resize.slice(0,20)};
      }
    }
  }else if(action==='environment'){
    const env=environment();
    check(env.installed?'pass':'block','本机引擎',env.installed?'可定位 Cocos CLI 和所需 PlayCraft 开发包。':'缺少 CLI 或开发包。');
    details={environment:env,files:files.length,recent:jobs.slice(0,4).map(({id,status,mode})=>({id,status,mode}))};
  }else if(action==='custom'){
    check('info','自定义技能','仅检查本地版本和正文。自定义内容不注册命令，不自动执行。');
    details={bytes:Buffer.byteLength(row.content),hash:sha(row.content),dependencies:row.dependencies,
      references:row.references?.map(f=>({path:f.path,bytes:Buffer.byteLength(f.content),hash:f.sha256}))||[]};
  }
  assert(checks.length,'未找到适用的工程检查。',404);
  const status=checks.some(c=>c.level==='block')?'blocked':checks.some(c=>c.level==='warn')?'review':'complete';
  return {id:row.id,title:row.title,status,created:Date.now(),sourceHash:inv.sourceHash,buildId:job?.id||null,current,checks,details};
}
module.exports={inspect,languages,imageInfo,wavInfo,modelInfo,rendering,packaging};
