'use strict';
const {assert,AppError}=require('./project.cjs');
const store=require('./reference-store.cjs');
const survey=require('./replica-survey.cjs');
const art=require('./replica-art.cjs');

const autoSkills=['playable-ad-pipeline','playable-template-guard','playable-ui-adaptation','playable-multi-language',
  'playable-render-density','playcraft-workspace-assets','playcraft-image-processing','playcraft-playtest-recording',
  'game-replica-orchestration','playcraft-replica-validation'];

function excludeOriginals(s){
  return /(?:不(?:再|要|必|用|需|得|想|需要|允许)?|切勿|别|禁止|无须|无需)(?:再|直接|自动|继续|给我|去)?(?:用|使用|采用|复制|复用|沿用|导入|拷贝|提取)?(?:[这那]些|这个|附件中|原来|现有|里面|参考|原始|html中|html里|文件中|的|附件){0,4}(?:图|资源|素材|纹理|美术|原图)|\b(?:no original (?:images|assets)|(?:don't|do not|never) (?:use|reuse|import|copy)(?! (?:canvas|graphics|audio|sound|music))|without (?:using|import\w*|reus\w*)(?! (?:canvas|graphics|audio|sound|music)))/iu.test(s);
}
function intent(turn){
  if(turn.mode==='read'||turn.workMode!=='execute')return false;
  const s=String(turn.message||'').normalize('NFKC').trim();
  if(excludeOriginals(s))return false;
  if(/(?:先|仅|只)(?:请|需|要)?(?:看看|讲解|检查|分析|解释|识别|评估|对比|规划|看看|告诉|说明|列出|研究)|不(?:要|用|需|准|必|允许|得)(?:再)?(?:动|改|写|导入|复刻|复用|拷贝|复制|用原图)(?!原?(?:声|音|背景音乐|bgm))|禁止(?:写入|复用)|只读|仅分析|怎么(?:才能)?复刻|如何(?:去)?复刻|能否复刻|(?:only (?:analyse|analyze|inspect|explain)|do not (?:edit|modify|import|reuse)(?! (?:audio|sounds?|music))|without (?:import\w*|reus\w*)(?! (?:audio|sounds?|music)))/iu.test(s))return false;
  const policy=turn.referenceOptions?.importTextures;
  if(policy!==undefined)return policy===true;
  return /复[刻克现]|还原|移植|重做|重建|模仿|仿(?:制|照|做)|照(?:着|此)|一比一|[1一] *[:比] *[1一]|(?:照|按|参考|根据|基于).{0,65}(?:实现|重写|制作|做|生成|创建|开发)|(?:用|复用|导入|取用|提取).{0,25}(?:原图|贴图|素材|纹理|资源)|\b(?:recreat\w*|replicat\w*|rebuild|clone|port|reproduce|reuse|reconstruct)\b/iu.test(s);
}
function importOnly(message){
  return /(?:只|仅|先)(?:需要|要|把|将|做|执行|帮我)?[^，。！？\n]{0,18}(?:提取|导入|复制|拷贝|整理|拆分|解包)[^，。！？\n]{0,16}(?:图|素材|资源|纹理)|\b(?:extract|import|copy) (?:the )?(?:images|textures|assets) only\b/iu.test(message);
}
function chooseSounds(ref,turn,copy){
  const message=String(turn.message||'').normalize('NFKC');
  if(!copy||turn.referenceOptions?.importSounds===false||importOnly(message)||
    /(?:静音|无声|不带声|不出声|只(?:保留|要|做|用|导入|复制|复用|提取)(?:画面|图|贴图|纹理)|(?:不|无须|无需|禁止|别|取消|删除|去掉|关掉|去除|关闭|跳过|忽略|移除)[^。，！？\n]{0,15}(?:声音|音乐|声效|配乐|音频|音效|背景音|原声|bgm)|\b(?:silent|mute[sd]?|(?:no|skip|without|remove|disable|do not|don't)[^.,!?\n]{0,30}(?:audio|sfx|music|sounds?|bgm)|(?:images|textures|art) only)\b)/iu.test(message))return [];
  if(turn.referenceOptions?.importSounds!==true&&!/复[刻克现]|还原|移植|重做|重建|模仿|仿(?:制|照|做)|一比一|1 *: *1|原声|音效|声音|音频|游戏|可玩|广告|\b(?:recreat\w*|replicat\w*|rebuild|clone|port|reproduce|reconstruct|game|audio|sounds?)\b/iu.test(message))return [];
  return ref.sounds||[];
}
async function upgrade(project,ref,turn,record,signal){
  if(ref.replicaVersion===1||ref.replica)return ref;
  // Never rewrite an old attachment, its thumbnails, or its original action
  // history. Reindex the stored bytes into a new immutable reference receipt.
  record('tool','更新旧版 HTML 解析','使用已存原件建立新索引，保留旧对话的素材。');
  const bytes=store.source(project,ref);
  const zipped=ref.mime==='application/zip';
  const parsed=await require('./reference-parser.cjs').parse(bytes,ref.name,signal,zipped);
  const output=zipped?parsed.analysis:parsed;
  if(!output.replica)return ref;
  if(zipped)Object.assign(output,{entryHtml:parsed.bundle.html,entry:parsed.bundle.entry,fileCount:parsed.bundle.files.size+1});
  const oldDefault=ref.width===390&&ref.height===844&&ref.frames?.length===4&&
    ref.frames.every((f,i)=>f.atMs===[0,780,1580,2670][i])&&ref.actions?.length===3&&
    ref.actions.every((a,i)=>a.atMs===[350,1150,2000][i]&&a.x===[.5,.5,.28][i]);
  Object.assign(output,{frames:ref.frames.map((f,i)=>({...f,bytes:store.binary(project,ref,'frame-'+i+'.png')})),
    actions:ref.actions,events:ref.events,width:ref.width,height:ref.height,durationMs:ref.durationMs,
    sampling:!ref.frames?.length?'static':oldDefault?'automatic':'manual'});
  signal?.throwIfAborted();
  const updated=store.saveReference(project,ref,bytes,output);
  turn.originalReferenceId=ref.id;
  turn.references=turn.references.map(r=>r.id===ref.id?store.publicRecord(updated,true):r);
  turn.referenceOptions.primaryId=updated.id;
  return updated;
}
function selectedSkills(project,turn){
  if(!turn.replica)return [];
  const skills=require('./skills.cjs').listSkills(project);
  if(!skills.settings.autoRecommend)return [];
  const enabled=new Set(skills.skills.filter(x=>x.enabled&&x.kind!=='custom').map(x=>x.id));
  return autoSkills.filter(id=>enabled.has(id));
}
async function begin(project,turn,record,signal){
  const opts=turn.referenceOptions;
  const item=turn.references?.find(r=>r.id===opts?.primaryId);
  if(item?.kind!=='html')return;
  const importWanted=intent(turn);
  let ref=store.readMetadata(project.id,item.id,'reference');
  if(ref.replicaVersion!==1&&importWanted)ref=await upgrade(project.id,ref,turn,record,signal);
  const r=ref.replica;
  if(!r){
    if(importWanted&&(ref.assetCount>1||ref.warnings?.some(w=>w.includes('纹理批量解析未完成')))){
      throw new AppError('原件的纹理索引没有建立，未提交替代图。请重新解析附件并核对格式。',422);
    }
    return;
  }
  const copy=!!(r.textureCount&&importWanted);
  const helper=copy?art.kit(ref):null;
  const sounds=chooseSounds(ref,turn,copy);
  const report=turn.replica={referenceId:ref.id,state:'prepared',folder:r.folder,textureCount:r.textureCount,
    soundCount:r.soundCount||0,requestedSounds:sounds.length,importedSounds:0,
    importedCount:0,usedCount:null,moduleCount:r.moduleCount,sceneCount:r.sceneCount,skills:[],readModules:[],
    summary:r.summary.slice(0,1500),warnings:[],importRequested:copy,readSections:[],surveys:[]};
  const pipeline={ref,copy,helper,report,selected:selectedSkills(project,turn),exclude:excludeOriginals(turn.message)||opts.importTextures===false,
    sounds,importOnly:copy&&importOnly(turn.message)};
  if(opts.compare&&!pipeline.importOnly){
    if(opts.routes?.length){
      report.routes=opts.routes;
      report.routeOrigin='user';
      record('check','沿用已选验收路线',opts.routes.length+' 条路线将用于本回合所有对照构建。');
    }else if(copy&&opts.useRoutes!==false){
      pipeline.allowRouteDesign=!require('./skills.cjs').listSkills(project).settings.disabledTools.includes('prepare_reference_routes');
    }
  }
  record('tool','核对参考包与游戏场景',report.summary,'completed',{tool:'reference_analysis'});
  if(copy){
    const disabled=require('./skills.cjs').listSkills(project).settings.disabledTools;
    assert(!disabled.includes('prepare_reference_textures'),'项目已关闭批量复用原图。请检查技能面板的工具设置。',403);
    survey.baseline(project.id,turn,ref);
    record('tool','准备原始纹理和 Cocos 索引',r.textureCount+' 张 · assets/resources/textures/'+r.folder+' · 审批前不写入工程','completed',{tool:'prepare_reference_textures'});
    if(sounds.length)record('check','核对附件中原有的音频',sounds.length+' 段 MP3 · assets/resources/audio/'+r.folder+' · 随脚本和纹理一起审阅');
  }
  if(pipeline.selected.length)record('tool','按复刻任务选择项目技能',pipeline.selected.join(' · '),'completed',{tool:'list_skills'});
  return pipeline;
}
function checkOutput(pipeline,out,tools,turn){
  if(!pipeline?.copy||turn.checkpointId||pipeline.importOnly)return;
  const {ref,report}=pipeline;
  const enabled=name=>tools.tools.some(t=>t.name===name);
  if(ref.replica.modules?.length&&enabled('read_reference_module')){
    const active=ref.replica.modules.filter(m=>m.priority>=25);
    const ok=!active.length?report.readModules.length:active.some(m=>report.readModules.includes(m.name));
    assert(ok,'先用 read_reference_module 读取主玩法模块 '+(active[0]||ref.replica.modules[0]).name+'，核对输入、关卡表、合成规则和结束条件，再提交可运行的改动。',409);
  }
  if(enabled('survey_reference')&&survey.rich(ref)&&
     !ref.replica.initialCue&&!report.surveys.some(s=>s.selected)&&!report.probeAttempts){
    throw new AppError('请先调用 survey_reference 在原件上试一次主操作并查看操作后的画面。根据真实布局使用相对坐标，优先按照引导和主逻辑，不能凭空猜玩法。',409);
  }
  assert(out.changes.length>0,'还没有可编译的游戏代码。请交付接入原图和玩法的脚本修改。',409);
}
function planInputs(id,pipeline,turn,out,tools){
  const pending=[...tools.pending.values()];
  let changes=out.changes;
  const first=!!(pipeline?.copy&&!turn.checkpointId);
  if(first){
    checkOutput(pipeline,out,tools,turn);
    const {ref,helper}=pipeline;
    changes=art.includeKit(id,ref,changes,helper);
    pending.push(...art.prepare(id,ref,pipeline.sounds));
  }
  return {changes,pending,first};
}
function checkPlan(plan,pipeline,first){
  if(!first||pipeline.importOnly)return;
  const {ref,report,helper}=pipeline;
  const proof=art.evidence(plan,ref,helper);
  report.staticCount=proof.staticCount;
  assert(proof.usesArt,'未识别到原始纹理的加载与绘制。请从 '+helper.module+
    ' 导入 loadArt、art 或 artFrame，将棋子、场景和角色接入真实 Sprite。只导入 Logo、用 Graphics 或 Canvas 重绘不能完成复刻。',409);
}
function imported(project,pipeline,first,record){
  if(!first)return;
  const {report,ref}=pipeline;
  const io=require('./workfiles-io.cjs');
  report.importedCount=ref.textures.reduce((count,t)=>{
    try{return count+Number(io.getBytes(project,t.path).entry.etag===t.sha256&&io.getBytes(project,t.path+'.meta').entry.size>0)}
    catch{return count}
  },0);
  assert(report.importedCount===ref.textures.length,'部分导入纹理或元数据校验失败，已保留检查点。',409);
  if(pipeline.sounds?.length){
    report.importedSounds=pipeline.sounds.filter(item=>io.getBytes(project,item.path).entry.etag===item.sha256&&
      io.getBytes(project,item.path+'.meta').entry.size>0).length;
    assert(report.importedSounds===pipeline.sounds.length,'部分音频与原件不符，已保留检查点。',409);
    record('check','核对原音频与 Cocos AudioClip',report.importedSounds+' 段原始 MP3 与对应元数据已写入。播放时机需另行核对。');
  }
  report.state='imported';
  record('check','核对工程内原图与元数据',report.importedCount+' / '+ref.textures.length+' 张纹理与原始文件或提取帧的摘要匹配。');
}
function checkUsage(report,results,record){
  if(!report?.importRequested)return [];
  const used=results.map(r=>r?.textureUsage).filter(u=>u?.observed&&Array.isArray(u.indices));
  const indices=new Set(used.flatMap(u=>u.indices).filter(n=>Number.isInteger(n)&&n>=0&&n<report.textureCount));
  report.usedCount=used.length?indices.size:null;
  report.usedIndices=[...indices].sort((a,b)=>a-b);
  const notes=[];
  if(!used.length)notes.push('未能独立观测到运行中的 Cocos 贴图，需核对资源使用情况');
  else if(!indices.size||report.textureCount>=8&&indices.size===1)notes.push('试玩仅观察到 '+indices.size+' 张参考纹理，请检查主体是否仍由替代图绘制');
  const msg=report.usedCount==null?'暂无贴图可见性证据':report.usedCount+' 张不同的参考纹理，已导入 '+report.importedCount+' 张';
  record('check','核对实际画面中的精灵纹理',msg,notes.length?'failed':'completed');
  return notes;
}
function finalize(turn){
  const r=turn.replica;
  if(!r)return;
  if(turn.status==='cancelled'||turn.status==='failed'){
    r.state=turn.status==='cancelled'||!r.importedCount?'blocked':'failed';
    if(turn.error)r.warnings.push(turn.error.slice(0,260));
    return;
  }
  if(!r.importRequested)return;
  const route=turn.comparisons?.at(-1)?.routeReport;
  if(turn.comparisonState==='matched'&&r.usedCount>0&&route?.ok&&route.results.some(row=>row.goal==='win'))r.state='verified';
  else if(turn.comparisonState==='matched'&&r.usedCount>0){
    r.state='review';
    const line='采样画面达标，尚无整局通关验证。';
    r.warnings.push(line);turn.warning=[turn.warning,line].filter(Boolean).join(' ');
  }
  else if(turn.comparisonState){
    r.state='review';
    const line='复刻验收未通过。'+(turn.comparisons?.at(-1)?.reviewReasons||[]).slice(0,3).join('，');
    r.warnings.push(line);turn.warning=[turn.warning,line].filter(Boolean).join(' ');
  }else if(!r.importedCount)r.state='blocked';
  else r.warnings.push('已核对导入文件，本次没有完成自动试玩验证。');
}
module.exports={intent,importOnly,chooseSounds,begin,selectedSkills,planInputs,checkPlan,imported,checkUsage,finalize};
