import { frameURL, frames, time } from './data.js';

export const goals={win:'通关',timeout:'超时',retry:'重试',progress:'进度'};
export const validId=value=>typeof value==='string' && /^[a-f0-9]{12}$/.test(value);
export const eligible=ref=>ref?.kind==='html' && frames(ref).length>0 && validId(ref.id);
const integer=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
const coordinate=n=>Number.isFinite(n) && n>=0 && n<=1;
export const duration=routes=>routes.reduce((sum,r)=>sum+r.untilMs+r.readyMs,0);
export const summary=routes=>routes.map(r=>goals[r.goal]).join('、');
export const origin=report=>report.origin==='model'?'AI 制定':report.origin==='solver'?'棋盘推演':'手动路线';
export const created=report=>Number.isFinite(report.createdAt)?new Date(report.createdAt).toLocaleString():'时间未知';

// Imported files are always normalized by the server. Only carry route fields
// into a draft or download, never the execution record or its associated IDs.
export function copyRoutes(routes) {
  return routes.map(({goal,width,height,readyMs,untilMs,actions,snapshots,timeoutMs})=>({
    goal,width,height,readyMs,untilMs,
    ...(timeoutMs==null?{}:{timeoutMs}),
    actions:actions.map(({type,atMs,x,y,toX,toY,durationMs})=>({
      type,atMs,x,y,...(type==='drag'?{toX,toY,durationMs}:{}),
    })),
    snapshots:[...snapshots],
  }));
}

export function validRoutes(routes) {
  return Array.isArray(routes) && integer(routes.length,1,3) && routes.every(r=>
    r && typeof r.goal==='string' && Object.hasOwn(goals,r.goal) && integer(r.width,100,2160) && integer(r.height,100,2160) &&
    r.width*r.height<=4200000 && integer(r.readyMs,0,8000) && integer(r.untilMs,300,95000) &&
    Array.isArray(r.actions) && integer(r.actions.length,1,60) && r.actions.every(a=>
      a && integer(a.atMs,0,r.untilMs) && coordinate(a.x) && coordinate(a.y) &&
      (a.type==='tap' || a.type==='drag' && coordinate(a.toX) && coordinate(a.toY) && integer(a.durationMs,80,2000))) &&
    (r.timeoutMs==null || r.goal==='timeout' && integer(r.timeoutMs,300,r.untilMs-r.actions[0].atMs)) &&
    Array.isArray(r.snapshots) && r.snapshots.length<=12 && r.snapshots.every(ms=>integer(ms,0,r.untilMs))) && duration(routes)<=210000;
}

export function matches(report,projectId,referenceId,jobId) {
  return !!report && validId(projectId) && validId(referenceId) && validId(report.id) && validId(report.jobId) &&
    report.projectId===projectId && report.referenceId===referenceId && (!jobId || jobId===report.jobId) &&
    (!report.channel || report.channel==='applovin') && ['model','solver','user'].includes(report.origin) && validRoutes(report.routes) && Array.isArray(report.results) &&
    report.results.length<=report.routes.length &&
    report.results.every((r,i)=>r && r.goal===report.routes[i].goal && (r.runId==null || validId(r.runId)));
}

export const succeeded=result=>result?.ok===true && !result.error && validId(result.runId);
export function verdict(report) {
  const passed=report.results.filter(succeeded).length;
  const all=report.routes.length;
  const ok=report.ok===true && passed===all;
  return {ok,text:ok?'所选 '+all+' 条路线通过':'验收未通过 · '+passed+' / '+all+' 条通过'};
}

export function evidence(ref,entry,projectId) {
  if (ref?.kind!=='html' || !entry || entry.subject==='original') return null;
  const report=entry.routeReport;
  if (!report) return {text:'暂无整局验收记录'};
  const project=projectId || frameURL(frames(ref)[0]?.url).split('/')[3];
  if (!validId(entry.jobId) || entry.referenceId!==ref.id || !matches(report,project,ref.id,entry.jobId))
    return {text:'整局验收记录与本版不匹配',ok:false};
  const result=verdict(report);
  return {ok:result.ok,text:(result.ok?'整局验收 · ':'整局')+result.text,report};
}

export function shotsFor(result,projectId) {
  if (!validId(result?.runId) || !validId(projectId) || !Array.isArray(result.snapshots)) return [];
  return result.snapshots.filter(s=>integer(s?.step,1,240) && Number.isFinite(s.atMs)).slice(0,12)
    .map(s=>{
      const paired=validId(result.baselineId) && integer(s.referenceIndex,0,11);
      return {
        label:time(s.atMs),url:`/api/projects/${projectId}/playtest/runs/${result.runId}/step-${s.step}.jpg`,
        sourceLabel:paired && Number.isFinite(s.sourceAtMs)?time(s.sourceAtMs):'',
        referenceUrl:paired?`/api/projects/${projectId}/references/file?id=${result.baselineId}&file=frame-${s.referenceIndex}.png`:'',
        score:paired && Number.isFinite(s.score) && s.score>=0 && s.score<=100?s.score:null,
      };
    });
}
