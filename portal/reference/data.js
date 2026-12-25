import { bytes, esc } from '../chat/shared.js';

export { bytes, esc };
export const ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.htm,.html,.zip,.mp4,.webm,.mov';
export const kinds = { image:'图片', html:'HTML', video:'视频' };
export const symbols = { image:'image', html:'file-code-2', video:'film' };
export const title = ref => ref.name || kinds[ref.kind] || '参考素材';
export const frames = ref => Array.isArray(ref?.frames) ? ref.frames : [];
export const seconds = ms => String(Number(ms) / 1000);
export const time = ms => Number.isFinite(ms) ? seconds(ms) + ' 秒' : '—';
export const score = n => Number.isFinite(n) ? (Math.round(n * 100) / 100) + ' 分' : '无分数';
export const limit = ref => ref.kind === 'video' ? Math.max(1,Math.ceil(ref.durationMs)) : 30000;
export const disabled = x => x ? ' disabled' : '';
export const primary = (refs,options) => refs.find(r=>r.id === options?.primaryId) || refs[0];
export function highestVisual(entries) {
  const times=entries[0]?.pairs?.map(p=>p.atMs).join(',');
  let best=-1;
  for(const [i,r] of entries.entries()){
    if(r.referenceId!==entries[0].referenceId || r.pairs?.map(p=>p.atMs).join(',')!==times)return -1;
    if(r.usable!==false&&Number.isFinite(r.score)&&(best<0||r.score>=entries[best].score))best=i;
  }
  return best;
}
export function outcome(state) {
  return ({review:'需人工复核',iterating:'正在迭代',matched:'画面达标',insufficient:'证据不足',unavailable:'对比不可用'})[state] || '';
}
export const reuseMode = value => value===true?'始终复用':value===false?'不复用':'自动复用';
export const countText = n => Number.isSafeInteger(n) && n>=0 ? String(n) : '—';
export const usedText = n => countText(n)==='—' ? '尚未核验' : n+' 张';
export const stringList = list => Array.isArray(list) ? [...new Set(list.filter(s=>typeof s==='string' && s.trim()))] : [];
export function replicaState(replica) {
  const stages={prepared:'已解析',imported:'已导入，待核验',verified:'使用已核验',review:'需人工复核',blocked:'已阻止',failed:'处理失败'};
  if (replica.state==='prepared' && replica.importRequested===false) return '仅解析，未导入';
  if (replica.state==='verified' && !(Number.isSafeInteger(replica.usedCount) && replica.usedCount>0)) return '需人工复核';
  return Object.hasOwn(stages,replica.state) ? stages[replica.state] : '状态待确认';
}
export function belowTarget(entry,target=85) {
  return entry?.usable!==false && Number.isFinite(entry?.score) && entry.score < (target??85);
}
export const views = entry=>Array.isArray(entry?.views)?entry.views.filter(Boolean):[];
export const orientation = item=>item.orientation==='wide'?'横屏':item.orientation==='tall'?'竖屏':'补充画面';
export const dimensions = item=>countText(item.width)+' × '+countText(item.height);
export function visualIssue(entry,target) {
  if (belowTarget(entry,target)) return '画面未通过';
  const low=views(entry).find(v=>belowTarget(v,target));
  if (low) return orientation(low)+'未通过';
  if (entry?.reviewReasons?.length || entry?.pairs?.some(p=>p.local) ||
      views(entry).some(v=>v.usable===false || !Number.isFinite(v.score) || v.reviewReasons?.length)) return '需人工复核';
  return '';
}

// Only accept the generated frame PNG endpoint. No source, arbitrary same-origin path,
// data/blob URL, or remote preview should ever be assigned to an image.
export function frameURL(url,projectId) {
  if (typeof url !== 'string') return '';
  const path = /^\/api\/projects\/([a-f\d]{12})\/references\/file\?id=[a-f\d]{12}&file=(?:frame|actual|diff|sheet|survey)-\d{1,2}\.png$/.exec(url);
  return path && (!projectId || projectId === path[1]) ? url : '';
}
export function image(url,alt,projectId,lazy=false) {
  const src = frameURL(url,projectId);
  return src ? `<img src="${esc(src)}" alt="${esc(alt)}" draggable="false" decoding="async"${lazy?' loading="lazy"':''}>` :
    '<span class="rf-missing">暂无画面</span>';
}
export const meta = ref => [
  kinds[ref.kind],
  ref.width && ref.height && Number(ref.width) + ' × ' + Number(ref.height),
  ref.durationMs && time(ref.durationMs),
  Number.isFinite(ref.size) && bytes(ref.size),
].filter(Boolean).join(' · ');

export function warnings(list) {
  return list?.length ? `<ul class="rf-warnings">${list.map(w=>`<li>${esc(w)}</li>`).join('')}</ul>` : '';
}
export function plan(ref,options) {
  const times = options?.times?.length ? options.times : frames(ref).map(f=>f.atMs);
  const sameRef=!options?.primaryId || options.primaryId===ref.id;
  return {
    width:ref.width || 390, height:ref.height || 844,
    times:times.map(seconds).join(', '),
    inferActions:ref.kind==='video' && (options?.inferActions ?? !options?.actions),
    importTextures:ref.kind==='html' && typeof options?.importTextures==='boolean' ? options.importTextures : undefined,
    importSounds:ref.kind==='html' && typeof options?.importSounds==='boolean' ? options.importSounds : undefined,
    recordReplica:ref.kind==='html' && typeof options?.recordReplica==='boolean' ? options.recordReplica : undefined,
    useRoutes:!sameRef || options?.useRoutes!==false,
    routes:sameRef && ref.kind==='html' && frames(ref).length && Array.isArray(options?.routes)?options.routes:[],
    actionSource:options?.actionSource,
    actions:(options?.actions ?? ref.actions ?? []).map(a=>({...a})),
  };
}
export function parseTimes(ref,raw) {
  if (!raw.trim()) return frames(ref).map(f=>f.atMs);
  const parts = raw.trim().split(/[\s,，、;；]+/);
  if (parts.length > 12) throw new Error('一次最多采样 12 帧。');
  const times = [];
  for (const part of parts) {
    const ms = Math.round(Number(part) * 1000);
    if (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(part) || ms > limit(ref))
      throw new Error('采样时间须在 0 到 ' + time(limit(ref)) + '之间，最多 3 位小数。');
    if (ms <= times.at(-1)) throw new Error('请按从早到晚的顺序填写采样时间，时间点不能重复。');
    times.push(ms);
  }
  return times;
}
function checkAction(ref,a,i) {
  const prefix = '操作 ' + (i+1) + ' 的';
  if (!Number.isInteger(a.atMs) || a.atMs < 0 || a.atMs > limit(ref))
    throw new Error(prefix + '开始时间须在 0 到 ' + time(limit(ref)) + '之间。');
  const drag = a.type === 'drag';
  const xy = drag ? [a.x,a.y,a.toX,a.toY] : [a.x,a.y];
  if (xy.some(v=>!Number.isFinite(v) || v<0 || v>1))
    throw new Error(prefix + '坐标须在 0% 到 100% 之间。');
  if (!drag) return {type:'tap',atMs:a.atMs,x:a.x,y:a.y};
  if (!Number.isInteger(a.durationMs) || a.durationMs<80 || a.durationMs>2000)
    throw new Error(prefix + '拖动时长须在 80 到 2000 毫秒之间。');
  return {type:'drag',atMs:a.atMs,x:a.x,y:a.y,toX:a.toX,toY:a.toY,durationMs:a.durationMs};
}
export function settings(ref,edit,options) {
  const {compare,iterations} = options;
  const target = !compare && (!Number.isInteger(options.target) || options.target<0 || options.target>100) ? 85 : options.target;
  if (!Number.isInteger(target) || target<0 || target>100) throw new Error('目标分数须为 0 到 100 之间的整数。');
  const times = ref.kind === 'image' ? frames(ref).map(f=>f.atMs) : parseTimes(ref,edit.times);
  if (ref.kind==='html') {
    if ([edit.width,edit.height].some(n=>!Number.isInteger(n)||n<100||n>2160))
      throw new Error('HTML 采样宽高须为 100 到 2160 之间的整数。');
    const pixels = edit.width*edit.height;
    if (pixels>4200000 || pixels*times.length>32000000)
      throw new Error('采样每帧最多 420 万像素，总计最多 3200 万像素。请减少帧数或调低宽高。');
  }
  if (edit.actions.length > 12) throw new Error('一次最多设置 12 个操作。');
  const actions = edit.actions.map((a,i)=>checkAction(ref,a,i)).sort((a,b)=>a.atMs-b.atMs);
  if (ref.kind==='html' || ref.kind==='video') {
    let end = 0;
    for (const a of actions) {
      if (a.atMs<end) throw new Error('操作时间不能重叠。一次点击占 110 毫秒，请调整开始时间。');
      end = a.atMs + (a.durationMs || 110);
      if (end>limit(ref)) throw new Error('操作需在 '+time(limit(ref))+' 内结束。');
    }
  }
  return {primaryId:ref.id, compare, iterations:compare ? iterations : 0, target, actions, times,
    ...(ref.kind==='html' && typeof edit.importTextures==='boolean'?{importTextures:edit.importTextures}:{}),
    ...(ref.kind==='html' && typeof edit.importSounds==='boolean'?{importSounds:edit.importSounds}:{}),
    ...(ref.kind==='html' && typeof edit.recordReplica==='boolean'?{recordReplica:edit.recordReplica}:{}),
    ...(ref.kind==='html' && frames(ref).length && compare?{
      useRoutes:edit.useRoutes!==false,
      ...(edit.routes?.length?{routes:edit.routes}:{}),
    }:{}),
    ...(ref.kind==='video'?{inferActions:!!edit.inferActions}:{})};
}
export function needsSample(ref,opts,edit) {
  if (ref.kind === 'image') return false;
  const old = frames(ref).map(f=>f.atMs);
  if (old.length !== opts.times.length || old.some((n,i)=>n !== opts.times[i])) return true;
  if (ref.kind === 'html') {
    if ((ref.width||390)!==edit.width || (ref.height||844)!==edit.height) return true;
    const actions = (ref.actions || []).map((a,i)=>checkAction(ref,a,i)).sort((a,b)=>a.atMs-b.atMs);
    return JSON.stringify(actions) !== JSON.stringify(opts.actions);
  }
  return false;
}
