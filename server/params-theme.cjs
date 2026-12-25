'use strict';
const { isDeepStrictEqual } = require('node:util');
const { AppError, assert, shortId } = require('./project.cjs');
const io = require('./workfiles-io.cjs');
const ref = require('./params-reference.cjs');
const jelly = require('./params-jelly.cjs');
const { record, open, check, save, patchDocument, mediaType, uploadedMedia } = require('./params-storage.cjs');
const languages = [...ref.PARAMETER_RUNTIME_LOCALES,'th','vi'];
const schemaPath='src/theme/theme.schema.json5', entryPath='src/theme/index.ts';
const globalPath='src/theme/i18n.runtime.json5', platformPath='src/theme/i18n.platform.json5';
const reasons = {
  parameter_type_mismatch:'值类型不匹配',
  parameter_asset_path_invalid:'请使用当前主题或共享资源路径',
  parameter_asset_type_mismatch:'资源类型不匹配',
  parameter_schema_invalid:'参数定义无效',
  parameter_schema_unsupported:'当前参数定义包含需在源码中处理的规则',
  parameter_enum_invalid:'请从可用选项中选择',
  parameter_const_invalid:'此字段为固定值',
  parameter_value_out_of_range:'超出允许范围',
  parameter_value_step:'不符合步长',
  parameter_string_length:'文案长度不符合要求',
  parameter_string_pattern:'格式不符合要求',
  parameter_required_missing:'不能删除必填项',
  parameter_field_readonly:'只读字段',
  parameter_parent_invalid:'上级字段不是对象',
  parameter_asset_unsupported:'该资源格式需在源码中修改',
  parameter_field_unsupported:'此参数需在源码中修改',
  parameter_change_invalid:'提交内容不符合字段协议',
  parameter_default_unavailable:'没有可恢复的默认值',
  parameter_field_undeclared:'当前主题未声明此字段',
  parameter_i18n_theme_invalid:'主题文案表无效',
  parameter_i18n_global_invalid:'全局文案表无效',
  parameter_i18n_reference_invalid:'文案引用无效',
};
function explain(code) {return reasons[code]||code;}
const defaults = obj => record(obj) ? obj : {};
function table(row) {
  if (!record(row) || !Object.keys(row).length || Object.values(row).some(x=>typeof x!=='string'||x.length>4096)) return row;
  // The Creator template's runtime table is sparse. Use a complete *view* for
  // the public 18-locale validator, never write synthesized translations.
  return Object.fromEntries(ref.PARAMETER_RUNTIME_LOCALES.map(l=>[l,row[l]??'']));
}
function localizedRows(global,theme) {
  const rows = data=>Object.fromEntries(Object.entries(data).map(([key,row])=>[key,table(row)]));
  return {global:rows(global),theme:rows(theme)};
}
function validateSchema(schema,source) {
  let count=0;
  function visit(node) {
    if (!record(node)) return;
    if (++count>1500) throw new AppError('参数定义过大，请减少字段数量。',413);
    if (typeof node.pattern==='string' && (node.pattern.length>256 || /[()|]|\\[1-9]/.test(node.pattern))) {
      source.errors.push({path:schemaPath,message:'复杂正则表达式请在源码中处理。'});
      delete node.pattern;
      node.readOnly=true;
    }
    for (const child of Object.values(defaults(node.properties))) visit(child);
  }
  visit(schema);
}
function context(id) {
  const source=open(id), theme=source.activeTheme();
  const folder='src/theme/'+theme;
  const dataPath=folder+'/theme.data.json5', themePath=folder+'/theme.i18n.runtime.json5';
  const schema=source.parse(schemaPath,{}), data=source.parse(dataPath,{});
  validateSchema(schema,source);
  const platform=source.parse(platformPath,{}), global=source.parse(globalPath,{}), overrides=source.parse(themePath,{});
  const game=jelly.parse(source.read(jelly.gameFile));
  const themes=[...source.files].flatMap(f=>f.match(/^src\/theme\/([A-Za-z0-9_-]+)\/theme\.data\.json5$/)?.[1]??[]);
  const media=[...source.files].filter(f=> (f.startsWith(folder+'/assets/') || f.startsWith('src/assets/')) && mediaType(f))
    .map(path=>({path,value:path.startsWith(folder+'/')?'./'+path.slice(folder.length+1):path,mime:mediaType(path)}));
  return {source,theme,folder,dataPath,themePath,schema,data,platform,global,overrides,game,themes,media};
}
function viewDoc(c) {
  return {schema:c.schema,data:c.data,runtimeI18n:localizedRows(c.global,c.overrides)};
}
function localeCode(locale) {return ref.PARAMETER_RUNTIME_LOCALES.includes(locale) ? locale : 'en';}
function enrich(field,c,locale) {
  const f={...field};
  if (f.kind==='i18n' && f.runtimeI18nKey) {
    const key=f.runtimeI18nKey, src=c.global[key], local=c.overrides[key];
    f.defaultValue=src?.[locale]??'';
    f.value=local?.[locale]??f.defaultValue;
    f.hasOverride=local?.[locale]!==undefined && local[locale]!==src?.[locale];
    f.missingTranslation=local?.[locale]===undefined && src?.[locale]===undefined;
    f.sharedText=src?.en??src?.zh??'';
  }
  if (f.kind==='asset') {
    f.invalidValue=f.value!=null && typeof f.value!=='string';
    if (f.invalidValue) f.value='';
    f.file=ref.parameterAssetFilePath(c.dataPath,f.value??'');
    f.missing=!!f.value && !c.source.files.has(f.file);
  }
  if (c.game) {
    f.connected=c.game.bound && /^(visual\.(backgroundColor|primaryColor|secondaryColor|textColor)|gameplay\.enableHints)$/.test(f.key);
  }
  if (f.key==='gameplay.difficulty' && f.schema.description?.includes('1-10')) {
    f.schema={...f.schema,minimum:f.schema.minimum??1,maximum:f.schema.maximum??10};
  }
  if (f.key==='id') {
    f.editable=false; f.canReset=false; f.reason='请用复制主题创建新的主题标识。';
  }
  if (f.reason) f.reason=explain(f.reason);
  f.source=f.kind==='i18n'?c.themePath:c.dataPath;
  return f;
}
function fields(c,locale) {
  assert(languages.includes(locale),'请选择可用语言。');
  const original = ref.parameterI18nCatalog(viewDoc(c),localeCode(locale),{locale:'zh',platformI18n:c.platform})
    .map(f=>enrich(f,c,locale));
  return [...jelly.fields(c.game),...jelly.localized(c.game,locale,c.overrides).map(f=>({...f,source:c.themePath})),...original];
}
function list(c,locale='zh') {
  const {source,theme,dataPath,themePath,data,global,overrides,game,themes,media}=c;
  const rows=fields(c,locale);
  const status=source.errors.length?'invalid':!source.files.has(schemaPath)?'missing':!source.files.has(dataPath)?'schema_only':'ready';
  return {status,theme,themes,locale,locales:languages,data,translations:{...global,...overrides},
    dataPath,schemaPath,globalPath,themePath,fields:rows,assets:media,
    jelly:game?{bound:game.bound,live:game.live,path:jelly.gameFile}:null,errors:source.errors,sourceFingerprint:source.fingerprint()};
}
function extraRule(f,value) {
  const {key}=f;
  if (key==='gameplay.difficulty' && f.schema.minimum===1 && f.schema.maximum===10 && (value<1 || value>10)) return '难度范围为 1 至 10';
  if (/^visual\..*Color$/.test(key)) {
    if (typeof value==='number' && (value<0 || value>0xffffff)) return '色值应在 0 到 0xFFFFFF 之间';
    if (typeof value==='string' && !/^#[0-9a-f]{6}$/i.test(value)) return '请填写 #RRGGBB 格式色值';
  }
  if (/^fontSize\./.test(key) && typeof value==='string' && !/^[1-9]\d{0,2}(?:px)?$/.test(value)) return '字号请填写 1–999px';
  if (/^(loading.sceneDuration|settlement.autoInstallDelay)$/.test(key) && (value<0||value>120000)) return '延时范围为 0–120000 毫秒';
}
function patch(c,changes) {
  assert(Array.isArray(changes)&&changes.length<=256 && Buffer.byteLength(JSON.stringify(changes))<=65536,'一次最多更改 256 项，合计不超过 64 KiB。',413);
  assert(!c.source.errors.length,'主题配置有错误，请先修复源文件。');
  const pending = new Map(), seen = [], translated=new Set(), gameChanges={};
  const rows = new Map(fields(c,'zh').map(f=>[f.key,f]));
  const document=viewDoc(c);
  for (const change of changes) {
    assert(record(change) && ref.parameterFieldPathSchema.safeParse(change.fieldPath).success,'字段路径不合法。');
    const {fieldPath,locale,value,op}=change;
    const key=fieldPath.join('.'), f=rows.get(key);
    assert(f, key+' · 未声明的字段。');
    assert(f.editable, f.label+' · '+(f.reason||'只读字段'));
    assert(!seen.some(s=>s.locale===locale && s.fieldPath.slice(0,Math.min(s.fieldPath.length,fieldPath.length)).every((p,i)=>p===fieldPath[i])), '同一批次包含重复或重叠字段。');
    seen.push(change);
    const remove=op==='remove';
    if (f.kind==='i18n') {
      assert(languages.includes(locale) && ref.parameterI18nChangeSchema.safeParse({...change,locale:localeCode(locale)}).success, '文案或语言无效。');
      const runtime=f.runtimeI18nKey;
      assert(runtime && !translated.has(runtime+'/'+locale),'多处文案引用同一翻译，请合并后保存。');
      translated.add(runtime+'/'+locale);
      if (f.group==='jellyText') {
        assert(remove||value.trim().length>0 && [...value].length<=120,'果冻文案需要 1 至 120 个字符。');
        if (!remove && ['jelly_moves','jelly_score'].includes(runtime)) {
          const placeholder='{'+runtime.slice(6)+'}';
          assert(value.includes(placeholder),'请保留数字占位符 '+placeholder);
        }
      } else {
        const reason=ref.validateParameterI18nChange(document,{...change,locale:localeCode(locale)});
        assert(!reason, f.label+' · '+explain(reason));
      }
      const baseline=defaults(c.global[runtime]), row={...baseline,...defaults(c.overrides[runtime])};
      if (remove) {
        if (Object.hasOwn(baseline,locale)) row[locale]=baseline[locale];
        else delete row[locale];
      } else row[locale]=value;
      if (isDeepStrictEqual(row,baseline)) delete c.overrides[runtime];
      else c.overrides[runtime]=row;
    } else if (f.group==='jelly' && fieldPath[0]==='jelly') {
      assert(ref.parameterChangeSchema.safeParse(change).success && !remove && !ref.validatePrimitive(f.schema,value),f.label+'必须是范围内的整数。');
      gameChanges[fieldPath[1]]=value;
    } else {
      const reason=ref.validateParameterChange(c.schema,c.data,change) || (!remove && extraRule(f,value));
      assert(!reason,f.label+' · '+explain(reason));
      if (!remove && f.kind==='asset' && value) {
        const file=ref.parameterAssetFilePath(c.dataPath,value);
        assert(c.media.some(asset=>asset.path===file),'所选素材不存在，请刷新后重试。');
      }
      c.data=ref.applyParameterChange(c.data,change);
    }
  }
  if (Object.keys(gameChanges).length) pending.set(jelly.gameFile,c.game.write(gameChanges));
  if (translated.size) pending.set(c.themePath,patchDocument(c.source,c.themePath,c.overrides));
  if (!isDeepStrictEqual(document.data,c.data)) pending.set(c.dataPath,patchDocument(c.source,c.dataPath,c.data));
  return pending;
}

function verify(c,changes,locale) {
  const errors=[...c.source.errors], warnings=[];
  let pending;
  if (!errors.length) pending = patch(c,changes);
  if (!c.source.files.has(schemaPath)) errors.push({path:schemaPath,message:'当前工程没有主题定义。'});
  // Numeric game parameters are changed in a temporary TypeScript document.
  // Verify the pending values alongside the in-memory theme and translations.
  const updated=pending?.get(jelly.gameFile);
  const rows=fields(updated ? {...c,game:jelly.parse(updated)} : c,locale);
  for (const f of rows) {
    if (f.kind==='asset' && f.invalidValue) errors.push({path:f.key,message:'资源路径必须为文本，请重新选择素材。'});
    if (f.kind==='asset' && f.missing) warnings.push({path:f.key,message:'引用的资源不存在，渲染时可能使用回退值。'});
    if (!f.editable && f.key!=='id') warnings.push({path:f.key,message:f.reason||'该字段仅能在源码中修改。'});
    if (f.missingTranslation) warnings.push({path:f.key,message:'还没有 '+locale+' 翻译。'});
    if (f.kind==='primitive' && f.value!==undefined && f.editable) {
      const reason=ref.validatePrimitive(f.schema,f.value) || extraRule(f,f.value);
      if (reason) errors.push({path:f.key,message:explain(reason)});
    }
  }
  return {valid:!errors.length,errors,warnings,files:pending?[...pending.keys()]:[],fields:rows};
}

function switchTheme(c,body) {
  const name=body.theme;
  assert(typeof name==='string' && /^[a-zA-Z0-9_-]{1,48}$/.test(name),'主题标识可用英文字母、数字、下划线与短横线。');
  const entry=c.source.read(entryPath);
  assert(!entry || (entry.match(/from\s+['"]\.\/([^'"]+)['"]/g)||[]).length===1,'入口文件使用了自定义导入，请在源码中切换主题。');
  const next=entry ? entry.replace(/(from\s+['"]\.\/)[^'"]+(['"])/,(_,left,right)=>left+name+right)
    :"export { default } from './"+name+"';\n";
  const changes=new Map([[entryPath,next]]);
  if (body.copy===true) {
    const folder='src/theme/'+name;
    assert(![...c.source.files].some(f=>f.toLowerCase().startsWith(folder.toLowerCase()+'/')),'主题标识已存在。',409);
    assert(typeof body.name==='string' && body.name.trim() && body.name.length<=64,'请输入 1 至 64 字的主题名称。');
    const template=c.source.read(c.folder+'/index.ts');
    assert(template,'当前主题缺少 index.ts，请先补全入口。');
    const original = c.source.read(c.dataPath);
    const parsed = {...c.data, id:name, name:body.name.trim()};
    changes.set(folder+'/theme.data.json5', original ? patchDocument(c.source,c.dataPath,parsed) : JSON.stringify(parsed,null,2)+'\n');
    changes.set(folder+'/index.ts', template);
    changes.set(folder+'/theme.i18n.runtime.json5',c.source.read(c.themePath)||'{}\n');
    let total=0;
    for (const file of c.source.files) {
      if (!file.startsWith(c.folder+'/assets/') && !file.startsWith(c.folder+'/levels/')) continue;
      const location=io.location(c.source.projectId,file,{kind:'file'});
      total+=location.stat.size;
      assert(total<=60*1024*1024 && location.stat.size<=io.UPLOAD_LIMIT, '主题资源超出复制限制，请在文件编辑器中分批复制。',413);
      changes.set(folder+file.slice(c.folder.length),io.getBytes(c.source.projectId,file).data);
    }
  } else {
    assert(c.themes.includes(name) && c.source.files.has('src/theme/'+name+'/index.ts'),'目标主题或其入口不存在。',404);
    c.source.parse('src/theme/'+name+'/theme.data.json5',{});
    c.source.parse('src/theme/'+name+'/theme.i18n.runtime.json5',{});
  }
  return changes;
}

function handle(ctx,body) {
  const {op,project,url}=ctx;
  const c=context(project.id), locale=body.locale||url.searchParams.get('locale')||'zh';
  assert(languages.includes(locale),'当前语言暂不支持。');
  if (op==='list') return ctx.json(list(c,locale));
  if (op==='candidates') return ctx.json(require('./params-candidates.cjs').discover(c.source));
  if (op==='asset') {
    const file=url.searchParams.get('path');
    const found=c.media.find(a=>a.path===file);
    assert(found,'未找到当前主题的资源。',404);
    const loc=io.location(project.id,file,{kind:'file'});
    assert(loc.stat?.size<=io.UPLOAD_LIMIT,'媒体过大，请在源文件处查看。',413);
    return ctx.send(found.mime,io.getBytes(project.id,file).data,200,{'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
  }
  check(c.source,body.sourceFingerprint);
  if (op==='verify') return ctx.json(verify(c, body.changes??[],locale));
  let changes, label, asset;
  if (op==='patch') {
    assert(body.changes?.length,'没有要保存的修改。');
    changes=patch(c,body.changes);
    label='调整游戏参数前';
  } else if (op==='theme') {
    changes=switchTheme(c,body);
    label=body.copy?'复制主题前':'切换主题前';
  } else if (op==='bind') {
    changes=new Map([[jelly.gameFile,jelly.upgrade(c.source.read(jelly.gameFile))]]);
    label='接入果冻参数前';
  } else if (op==='upload') {
    const {mime,bytes}=uploadedMedia(body);
    const field=fields(c,locale).find(f=>f.key===body.field && f.kind==='asset' && f.editable);
    assert(field && field.asset.mimeTypes.includes(mime), '所选资源不匹配此字段。');
    const name=shortId()+'-'+body.name;
    asset={path:c.folder+'/assets/'+name, value:'./assets/'+name,mime};
    changes=new Map([[asset.path,bytes]]);
    label='导入主题资源前';
  } else throw new AppError('未找到参数操作。',404);
  const result=save(ctx,c.source,changes,label);
  return ctx.json({...result,asset,...list(context(project.id),locale)});
}
module.exports={context,fields,list,verify,patch,handle,languages};
