// Three-way, line-preserving merge. Port of fE / fR / f$ / fB from the
// provided editor bundle. Overlapping or adjacent edits form one region.
// Bound the LCS search so a repetitive file cannot freeze the UI.
function lines(text) { return text.match(/[^\n]*\n|[^\n]+$/g) || []; }

function hunks(base,next) {
  let left=0, right=0;
  while(left<base.length && left<next.length && base[left]===next[left])left++;
  while(right<Math.min(base.length,next.length)-left && base.at(-1-right)===next.at(-1-right))right++;
  const end=base.length-right, target=next.length-right;
  if(left===end && left===target)return [];
  const whole=[{start:left,end,from:left,to:target}];
  if(left===end || left===target || end-left+target-left>80000)return whole;
  const positions=new Map();
  for (let i=left;i<target;i++){
    if (!positions.has(next[i]))positions.set(next[i],[]);
    positions.get(next[i]).push(i);
  }
  const tails=[{i:left-1,j:left-1,prev:null}];
  let budget=400000;
  for (let i=left;i<end;i++){
    const matches=positions.get(base[i]);
    if(!matches)continue;
    if((budget-=matches.length)<0)return whole;
    for(let k=matches.length-1;k>=0;k--) {
      const j=matches[k];
      let lo=1,hi=tails.length;
      while(lo<hi) {
        const mid=(lo+hi)>>1;
        if(tails[mid].j<j)lo=mid+1;
        else hi=mid;
      }
      if(tails[lo]?.j!==j)tails[lo]={i,j,prev:tails[lo-1]};
    }
  }
  const out=[];
  let i=end,j=target;
  for(let cursor=tails.at(-1);cursor;cursor=cursor.prev){
    if(cursor.i+1!==i || cursor.j+1!==j)out.push({start:cursor.i+1,end:i,from:cursor.j+1,to:j});
    i=cursor.i;j=cursor.j;
  }
  return out.reverse();
}

export function mergeText(baseText,theirsText,oursText) {
  const base=lines(baseText), theirs=lines(theirsText), ours=lines(oursText);
  const changes=[
    ...hunks(base,ours).map(h=>({...h,side:'ours'})),
    ...hunks(base,theirs).map(h=>({...h,side:'theirs'}))
  ].sort((a,b)=>a.start-b.start);
  const segments=[],conflicts=[];
  const stable=text=>{
    if(!text)return;
    if(segments.at(-1)?.kind==='merged')segments.at(-1).text+=text;
    else segments.push({kind:'merged',text});
  };
  let pos=0;
  for(let i=0;i<changes.length;) {
    const first=changes[i++];
    const {start}=first;
    let {end}=first;
    const region=[first];
    while (i<changes.length && changes[i].start<=end) {
      end=Math.max(end,changes[i].end);
      region.push(changes[i++]);
    }
    stable(base.slice(pos,start).join(''));
    if (region.length===1) {
      stable((first.side==='ours'?ours:theirs).slice(first.from,first.to).join(''));
    } else {
      function span(side,content) {
        const items=region.filter(h=>h.side===side);
        const from=items[0].from+start-items[0].start;
        const to=items.at(-1).to+end-items.at(-1).end;
        return {text:content.slice(from,to).join(''),lines:{start:from,count:to-from}};
      }
      const own=span('ours',ours),latest=span('theirs',theirs);
      if(own.text===latest.text)stable(own.text);
      else {
        segments.push({kind:'conflict',conflict:conflicts.length});
        conflicts.push({base:base.slice(start,end).join(''),theirs:latest.text,ours:own.text,
          theirsLines:latest.lines,oursLines:own.lines});
      }
    }
    pos=end;
  }
  stable(base.slice(pos).join(''));
  return {segments,conflicts};
}

export function chosenText(conflict,choice) {
  const {base,theirs,ours}=conflict;
  if (choice==='theirs')return theirs;
  if (choice==='ours')return ours;
  if (choice==='both')return theirs && ours && !theirs.endsWith('\n')?theirs+'\n'+ours:theirs+ours;
  return base;
}

export function mergeResult(merge,choices=[]) {
  let text='';
  const ranges=[];
  for(const piece of merge.segments) {
    if(piece.kind==='merged')text+=piece.text;
    else {
      const start=text.length, i=piece.conflict;
      text+=chosenText(merge.conflicts[i],choices[i]);
      ranges.push({start,end:text.length,resolved:!!choices[i]});
    }
  }
  return {text,ranges};
}

// Convert the single contiguous edit made by a textarea into updated conflict
// ranges. A manual edit within a conflict also resolves that specific region.
export function updateRanges(ranges,before,after) {
  if(before===after)return;
  let from=0,tail=0;
  const min=Math.min(before.length,after.length);
  while(from<min && before[from]===after[from])from++;
  while(tail<min-from && before.at(-1-tail)===after.at(-1-tail))tail++;
  const to=before.length-tail,shift=after.length-before.length;
  for(const r of ranges) {
    if(to<r.start){r.start+=shift;r.end+=shift;continue;}
    if(from>r.end)continue;
    r.resolved=true;
    r.start=Math.min(from,r.start);
    r.end=Math.max(to,r.end)+shift;
  }
}
