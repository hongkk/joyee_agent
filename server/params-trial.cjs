'use strict';
const {assert,shortId,snapshot}=require('./project.cjs');
const {csp,render}=require('./preview.cjs');
const {check}=require('./params-storage.cjs');
const theme=require('./params-theme.cjs');
const jelly=require('./params-jelly.cjs');
const levels=require('./params-levels.cjs');
const trials=new Map();
const ttl=15*60*1000;
function active(ctx,id) {
  const {project,data}=ctx;
  const job=data.jobs.find(j=>j.id===project.previewId&&j.projectId===project.id&&j.status==='success');
  assert(job && (!id || job.id===id),'请先为当前已保存版本构建预览。草稿不会自动写入工程。',409);
  assert(job.sourceHash===snapshot(ctx.dir),'预览与当前源码不一致，请先重新构建已保存的版本。',409);
  return job;
}
function prepare(ctx,body) {
  const job=active(ctx), id=ctx.project.id, locale=body.locale??'zh';
  const channel=job.previews?.[0]?.id??job.artifacts?.[0]?.id;
  assert(channel,'此构建没有可用的试玩文件，请先生成预览。',409);
  assert(theme.languages.includes(locale),'语言无效。');
  const c=theme.context(id);
  assert(c.game?.live,'当前工程没有接入果冻临时预览。请保存并构建，或先接入参数。');
  let game=c.game, skipped=[];
  if (body.kind==='levels') {
    const state=levels.openLevel(id,body.level);
    check(state.source,body.sourceFingerprint);
    assert(state.item && ['jelly','theme'].includes(state.item.mode) && !state.source.errors.length,'当前关卡不支持草稿试玩。');
    levels.apply(state,body.commands??[]);
    const data=state.documents.level;
    assert(data.cells && data.goal && data.turns,'需要包含 cells、goal 与 turns 的果冻棋盘。');
    game=jelly.parse(c.game.write(data));
  } else {
    assert(body.kind==='params','未知的试玩类型。');
    check(c.source,body.sourceFingerprint);
    const changes=theme.patch(c,body.changes??[]);
    if (changes.has(jelly.gameFile)) game=jelly.parse(changes.get(jelly.gameFile));
    const rows=theme.fields(c,locale);
    skipped=(body.changes??[]).filter(ch=>!rows.find(f=>f.key===ch.fieldPath.join('.'))?.connected)
      .map(ch=>ch.fieldPath.join('.'));
  }
  const labels={},data={gameplay:{},visual:{}};
  for (const row of theme.fields(c,locale)) {
    if (!row.connected) continue;
    if (row.group==='jellyText') labels[row.fieldPath[1]]=row.value;
    else if (Object.hasOwn(data,row.fieldPath[0])) data[row.fieldPath[0]][row.fieldPath[1]]=row.value;
  }
  const values={goal:game.goal,turns:game.turns,cells:game.rows.flat(),labels,data};
  const now=Date.now();
  for (const [key,draft] of trials) if (draft.expires<=now) trials.delete(key);
  while (trials.size>=32) trials.delete(trials.keys().next().value);
  const draft=shortId();
  trials.set(draft,{job:job.id,project:id,channel,locale,values,expires:now+ttl});
  return ctx.json({draft,job:job.id,locale,skipped});
}
function serve(ctx) {
  const item=trials.get(ctx.url.searchParams.get('draft'));
  assert(item && item.project===ctx.project.id && item.expires>Date.now(),'此草稿已失效，请重新请求试玩。',404);
  const job=active(ctx,item.job);
  const markup=render(job,item.channel);
  assert(/<head(?:\s[^>]*)?>/i.test(markup),'当前构建不支持临时预览。',409);
  // Embed only server-validated values. No source files, model output or
  // serialized HTML are accepted as script from the browser.
  const json=JSON.stringify(item.values).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const trial=markup.replace(/<head(?:\s[^>]*)?>/i,m=>m+'<script>globalThis.__PLAYCRAFT_LOCAL_JELLY_DRAFT__='+json+';</script>');
  return ctx.send('text/html; charset=utf-8',trial,200,{
    'Content-Security-Policy':csp,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  });
}
function handle(ctx,body) {return ctx.op==='trial'?serve(ctx):prepare(ctx,body);}
module.exports={handle};
