'use strict';
// Static, deliberately narrow reader and deterministic planner for equal-tile
// merges. The only inputs are the server's stored reference sections and plain
// options. No source supplied by the attachment is loaded, evaluated or run.
const MAX_CELLS = 96, MAX_LEVELS = 5, MAX_STEPS = 60, MAX_MS = 95000;
const clean = n => Math.round(n * 1e6) / 1e6;
const num = (n,lo,hi) => Number.isFinite(n) && n >= lo && n <= hi;
const int = (n,lo,hi) => Number.isInteger(n) && num(n,lo,hi);
const stop = reason => ({supported:false,reason,levels:[],evidence:[],warnings:[]});
function value(text, key) {
  const v = new RegExp('(?:^|[^\\w$])'+key+'=(-?(?:\\d+(?:\\.\\d*)?|\\.\\d+))(?![\\w.+*/-])').exec(text);
  return v ? Number(v[1]) : undefined;
}

function collect(sections) {
  const groups = new Map(), modules = new Map();
  let remaining = 5 * 1024 * 1024;
  for (const p of Array.isArray(sections) ? sections.slice(0,600) : []) {
    if (typeof p?.name !== 'string' || p.name.length>180 || typeof p.text!=='string') continue;
    if (!/^\[(?:S|模块)\] /.test(p.name) || p.text.length > 805000) continue;
    if ((remaining -= p.text.length) < 0) break;
    const m = /^\[模块\] ([\w$-]{1,90})(?:\.[cm]?[jt]s)?$/i.exec(p.name);
    if (m) {
      modules.set(m[1], modules.has(m[1]) || p.gameModule?.truncated ? '' : p.text);
    } else if (p.name.startsWith('[S] ')) {
      const k = p.name.slice(4).split(' · 续 ')[0];
      groups.set(k, (groups.get(k) || '') + '\n' + p.text);
    }
  }
  return {modules, lines:k=>(groups.get(k)||'').split(/\r?\n/).filter(s=>s.length<16000)};
}

// Strip comments and literal text. In particular, a suggestive string literal
// can never by itself satisfy any of the rule tests below.
function readModule(raw,budget) {
  const empty={code:'',methods:new Map(),deps:new Set()};
  if (!raw || raw.length>300000 || budget.left<=0) return empty;
  const ts=require('typescript'), t=ts.SyntaxKind;
  let invalid=false;
  const scanner=ts.createScanner(ts.ScriptTarget.Latest,true,ts.LanguageVariant.Standard,raw,()=>{invalid=true});
  const tokens=[], deps=new Set(), stack=[], methods=new Map();
  for (;;) {
    const kind=scanner.scan();
    if (invalid) return empty;
    if (kind===t.EndOfFileToken) break;
    if (--budget.left<0) return empty;
    const word=scanner.getTokenText();
    if (kind===t.SlashToken && (!tokens.length || /^(?:[=({\[,;:?!]|return|case|=>)$/.test(tokens.at(-1)))) {
      if (scanner.reScanSlashToken()!==t.RegularExpressionLiteral || invalid) return empty;
      tokens.push('~');
    } else if (kind===t.StringLiteral || kind===t.NoSubstitutionTemplateLiteral) {
      const m=/^['"]\.\/([\w$-]{1,90})\.[jt]s['"]$/.exec(word);
      if (m && tokens.length<260) deps.add(m[1]);
      tokens.push('~');
    } else if (kind===t.TemplateHead || kind===t.Unknown || word.length>240) return empty;
    else if (kind===t.NumericLiteral) tokens.push(String(Number(word)));
    else {
      if (word==='{') {
        let k=tokens.length-1;
        if (tokens[k]===')') while(k>0 && tokens[k]!=='(' && k>tokens.length-60) k--;
        const method=tokens[k]==='(' && tokens[k-1]==='function' &&
          tokens[k-2]==='=' && tokens[k-4]==='.' ? tokens[k-3] : '';
        if (stack.length>=128) return empty;
        stack.push({name:method,start:tokens.length});
      } else if (word==='}') {
        const e=stack.pop();
        if (!e) return empty;
        if (e.name && tokens.length-e.start<5000)
          methods.set(e.name, methods.has(e.name)?'':tokens.slice(e.start+1).join(''));
      }
      tokens.push(word);
    }
  }
  return stack.length ? empty : {code:tokens.join(''),methods,deps};
}

function matrices(lines) {
  const items=[];
  for (let i=0;i<lines.length-1 && items.length<32;i++) {
    const m=/^(场景绑定|绑定模块的依赖)\s+([\w$-]{1,90})\.([\w$]{1,90})\s+(?:(\d+) 行 × (\d+) 列|长度 (\d+))$/.exec(lines[i]);
    const source=lines[i+1];
    if (!m || !/^[\d,\s\[\]]{3,4000}$/.test(source)) continue;
    let data;
    try { data=JSON.parse(source); } catch { continue; }
    if (!Array.isArray(data)) continue;
    const rows=Number(m[4]), cols=Number(m[5]);
    if (m[6] && int(data.length,1,64) && data.length===Number(m[6]) && data.every(n=>int(n,2,30))) {
      items.push({owner:m[2],name:m[3],max:data});
    } else if (m[1]==='场景绑定' && int(rows,2,16) && int(cols,2,16) && rows*cols<=MAX_CELLS &&
        data.length===rows && data.every(row=>Array.isArray(row) && row.length===cols &&
          row.every(p=>Array.isArray(p) && p.length===2 && int(p[0],0,63) && int(p[1],1,30)))) {
      items.push({owner:m[2],name:m[3],rows,cols,table:data});
    }
  }
  return items;
}

function geometry(lines, bindings,owner) {
  const nodes=new Map(), canvases=[];
  for (const line of lines) {
    const m=/^#(\d+) /.exec(line), dim=/\bwh=([\d.]+),([\d.]+)/.exec(line);
    if (!m) continue;
    const xy=/\bxy=(-?[\d.]+),(-?[\d.]+)/.exec(line);
    const n={id:+m[1],x:Number(xy?.[1]),y:Number(xy?.[2]),w:Number(dim?.[1]),h:Number(dim?.[2]),
      parent:Number(/ 父#(\d+)/.exec(line)?.[1]), hidden:line.includes(' 隐藏 '),
      altered:/ (?:angle|scale|缩放后)=/.test(line),
      anchor:/ anchor=/.test(line)};
    // A plain, centred static box can occlude columns directly above a board.
    // Ignore rotated, offset and disabled colliders instead of guessing a hull.
    const box=/cc\.BoxCollider2D\(([^)]*)\)/.exec(line)?.[1];
    const size=/_size=\[([\d.]+),([\d.]+)\]/.exec(box);
    if(!n.altered && !n.anchor && size && !/_offset|_enabled=false|_sensor=true/.test(box) &&
        /cc\.RigidBody2D\([^)]*_type=0\b/.test(line) && num(+size[1],1,6000) && num(+size[2],1,6000))
      n.box={w:+size[1],h:+size[2]};
    if (nodes.has(n.id)) return {};
    nodes.set(n.id,n);
    if (line.includes('Canvas 原点') && num(n.w,100,6000) && num(n.h,100,6000)) canvases.push(n);
  }
  if(canvases.length!==1 || canvases[0].anchor || canvases[0].hidden || canvases[0].altered) return {};
  const boardNodes=[];
  for (const line of bindings) {
    const m=/^#(\d+) .*?  ([\w$-]+)\(([^)]*)\)$/.exec(line);
    if (!m || m[2]!==owner || m[3].includes('_enabled=false')) continue;
    const grid=Number(/\bgridBg=#(\d+)/.exec(m[3])?.[1]), n=nodes.get(grid);
    if (!n || +m[1]!==grid || !Number.isFinite(n.x) || !Number.isFinite(n.y) ||
        !num(n.w,1,6000) || !num(n.h,1,6000)) continue;
    let cur=n;
    for(let i=0;cur && cur!==canvases[0] && !cur.altered && i<48;i++) cur=nodes.get(cur.parent);
    if (cur===canvases[0]) boardNodes.push(n);
  }
  return {canvas:{width:canvases[0].w,height:canvases[0].h},boardNodes,nodes};
}

function rules(game,item) {
  const source=n=>game.methods.get(n)||'';
  const equal=item.methods.get('canMergeWith')||'', next=item.methods.get('getMergedData')||'';
  const pickup=source('onTouchStart'), drop=source('onTouchEnd');
  const gravity=source('collapseColumn'), auto=source('findAnyAdjacentMergePair');
  const chain=source('tryAutoMergeAdjacent'), merge=source('mergeItems');
  if (!/returnthis\._?type===?([\w$]+)\.type&&this\._?level===?\1\.level&&/.test(equal) ||
      !/(?:0==|false===?|!)this\.isMaxLevel/.test(equal) || equal.includes('||') ||
      !/type:this\._?type,level:(?:Math\.min\(this\._?level\+1,\d+\)|this\._?level\+1)\}/.test(next) ||
      !/\.isMaxLevel\?[^?]{0,500}\.removeItem\(/.test(pickup) ||
      !pickup.includes('.tryAutoMergeAdjacent()') || !/\.mergeItems\(/.test(drop) || !source('onTouchMove') ||
      !/\.getMergedData\(\)/.test(merge) || !merge.includes('.removeItem(') ||
      !/\.collapseAllColumns\(\)/.test(source('removeItem')) ||
      !/\.collapseColumn\(/.test(source('collapseAllColumns')) ||
      !/=0;([\w$]+)<this\.GRID_HEIGHT;\1\+\+/.test(gravity) || !/\.push\(/.test(gravity) ||
      !/\.setItemAtGrid\(/.test(gravity) || /\.(?:reverse|sort|unshift)\(/.test(gravity) ||
      !/\.tryAutoMergeAdjacent\([\w$]+\)/.test(merge) ||
      !/\.findAnyAdjacentMergePair\(/.test(chain) ||
      !/\.mergeItems\(([\w$]+)\.a,\1\.b,\1\.b\.gridX,\1\.b\.gridY/.test(chain) ||
      !auto.includes('canMergeWith')) return;
  const all=[...auto.matchAll(/\{dx:(-?1|0),dy:(-?1|0)\}/g)].map(m=>[+m[1],+m[2]]);
  const preferred=all.slice(0,4), scan=all.slice(4);
  if (all.length!==6 || new Set(preferred.map(String)).size!==4 ||
      preferred.some(([x,y])=>Math.abs(x)+Math.abs(y)!==1) ||
      new Set(scan.map(String)).size!==2 || scan.some(([x,y])=>x<0 || y<0 || x+y!==1) ||
      !/GRID_WIDTH[^{}]{1,160}GRID_HEIGHT/.test(auto)) return;
  const origin=source('getGridOriginLocal'), pos=source('gridToLocal');
  if (!origin.includes('this.gridBg.worldPosition') || !origin.includes('GRID_WIDTH*this.CELL_SIZE/2') ||
      !origin.includes('GRID_HEIGHT*this.CELL_SIZE/2') ||
      !/\.x-[\w$]+\+this\.CELL_SIZE\/2/.test(origin) || !/\.y-[\w$]+\+this\.CELL_SIZE\/2/.test(origin) ||
      !/\.x\+[\w$]+\*this\.CELL_SIZE/.test(pos) || !/\.y\+[\w$]+\*this\.CELL_SIZE/.test(pos)) return;
  const cap=/Math\.min\(this\._?level\+1,(\d+)\)/.exec(next);
  const install=/(\d+)==+[\w$.]+\.gameLevel\?\([^?]{0,140}\.download\(\)/.exec(pickup);
  return {preferred,scan,cap:cap?Number(cap[1]):null,downloadOnEntry:install?+install[1]:null};
}

function conditions(bindings,read,nodes) {
  const out={transitions:[],sensors:[]}, scripts=[];
  for(const line of bindings){
    const m=/^#(\d+) .*?  ([\w$-]{1,90})(?:\(([^)]*)\))?$/.exec(line);
    if(m && nodes.has(+m[1]) && !m[3]?.includes('_enabled=false'))
      scripts.push({id:+m[1],owner:m[2],fields:m[3]||''});
  }
  const owners=new Set(scripts.map(s=>s.owner));
  const clocks=[];
  for (const owner of [...owners].slice(0,40)) {
    const m=read(owner), unit=m.methods;
    const time=unit.get('update')||'';
    if (/\.curHp-=[\w$]+[,;)]/.test(time) && /curHp<=0/.test(time) && time.includes('.gameOver(')) {
      const sec=value(m.code,'curHp');
      if(num(sec,1,180) && value(m.code,'totalHp')===sec && time.includes('isGameStart')){
        const aux=/this\.([\w$]+)\.active&&this\.([\w$]+)\(([\w$]+)\)/.exec(time);
        const extra=aux && unit.get(aux[2]);
        const double=extra?.includes('.curHp-=') && extra.includes('.gameOver(') && time.includes('.curHp-='+aux[3]);
        clocks.push({owner,timeoutMs:Math.round(sec*1000),extra:double?aux[1]:undefined});
      }
    }
    for(const [method,travel] of unit){
      const move=/([\w$]+)\.instance\.node\)\.by\(([\d.]+),\{position:[\w$]+\((-?[\d.]+),(-?[\d.]+),0\)\}/.exec(travel);
      const target=value(travel,'gameLevel');
      if(!move || !int(target,0,1000) || !travel.includes(move[1]+'.instance.gameLevel='+target) ||
          !num(+move[2],.05,12) || !num(+move[3],-15000,15000) || !num(+move[4],-15000,15000))continue;
      const active=[...travel.matchAll(/([\w$]+)\.instance\.([\w$]+)\.active=(?:!0|true)\b/g)]
        .filter(k=>k[1]===move[1]).map(k=>k[2]);
      // Tie every activation to a serialized property on the moving controller.
      // A camera-like tween in some other script cannot supply a missing link.
      for(const c of scripts){
        const start=value(read(c.owner).code,'gameLevel');
        if(!int(start,0,999) || target<=start || target-start>=MAX_LEVELS)continue;
        const targets=[...c.fields.matchAll(/(?:^| )([\w$]+)=#(\d+)\b/g)]
          .filter(k=>active.includes(k[1]) && nodes.get(+k[2])?.hidden).map(k=>+k[2]);
        if(targets.length!==1)continue;
        const transition={owner,method,controller:c.id,root:targets[0],index:target-start,
          x:+move[3],y:+move[4],durationMs:Math.round(+move[2]*1000)};
        const reset=value(travel,'curHp'),clock=clocks.find(k=>k.owner===owner);
        if(num(reset,1,180) && clock){
          transition.resetMs=Math.round(reset*1000);
          if(clock.extra && travel.includes('.'+clock.extra+'.active=!0'))
            transition.conservativeTimerMs=Math.floor(transition.resetMs/2);
        }
        out.transitions.push(transition);
        if(out.transitions.length>MAX_LEVELS)return {};
      }
    }
    const tilt=unit.get('updateMenTilt')||'', count=unit.get('checkStoneNum')||'';
    const gate=/Math\.pow\(Math\.abs\(this\.tiltLevels\),([\d.]+)\)\*(-?[\d.]+),[\w$]+=Math\.max\([\w$]+,(-?[\d.]+)\)/.exec(tilt);
    const step=/\/this\.totalStones\*100,.*?Math\.floor\([\w$]+\/([\d.]+)\)/.exec(tilt);
    const finish=/[\w$]+<=(\d+)&&!this\.isGameOver&&/.exec(count);
    if(!count.includes('.stoneArr'))continue;
    for(const {id,fields} of scripts.filter(s=>s.owner===owner)){
      const parents=/\bstoneParent=\[([#\d,]+)\]/.exec(fields)?.[1].split(',')||[];
      const stoneCounts=parents.map(p=>value(scripts.find(s=>s.id===+p.slice(1) && s.fields.includes('stoneCount='))?.fields||'','stoneCount'));
      const info={owner,node:id};
      if(stoneCounts.length && stoneCounts.every(v=>int(v,1,9999)))info.initialCounts=stoneCounts;
      if (gate && step && count.includes('updateMenTilt(') &&
          num(+gate[1],.1,10) && num(+gate[2],-1000,-.01) && num(+gate[3],-1000,-.01) && num(+step[1],1,100)) {
        const percent=Math.ceil(Math.pow(+gate[3]/+gate[2],1/+gate[1]))*+step[1];
        const door=nodes.get(+/\bmen=#(\d+)/.exec(fields)?.[1]);
        if(num(percent,1,100) && !door?.altered)
          out.sensors.push({...info,kind:'tilt',stepPercent:+step[1],power:+gate[1],coefficient:+gate[2],
            angleFloor:+gate[3],estimatedLossPercent:percent});
      }
      if(finish && count.includes('.GAME_OVER') && int(+finish[1],0,9999))
        out.sensors.push({...info,kind:'finish',atMost:+finish[1]});
      if(out.sensors.length>MAX_LEVELS)return {};
    }
  }
  if(clocks.length===1)out.timeoutMs=clocks[0].timeoutMs;
  out.transitions.sort((a,b)=>a.index-b.index);
  return out;
}
function descends(nodes,id,ancestor){
  let n=nodes.get(id);
  for(let k=0;n && k<48;k++,n=nodes.get(n.parent))if(n.id===ancestor)return true;
  return false;
}
function entryColumns(level,sensor,nodes) {
  const {cell,center,cols,rows,node}=level,top=center.y+rows*cell/2;
  const region=nodes.get(sensor.node),board=nodes.get(node);
  if(region.altered || region.anchor || !num(region.w,1,6000) || !num(region.h,1,6000) ||
      !(region.y>top) || Math.abs(region.y-region.h/2-top)>cell*2)return;
  const walls=[...nodes.values()].filter(n=>n.box && n.parent===board.parent && n.hidden===board.hidden &&
    n.y+n.box.h/2>=top && n.y-n.box.h/2<=top+cell && n.box.w>n.box.h);
  const columns=[];
  for(let x=0;x<cols;x++){
    const cx=center.x+(x-(cols-1)/2)*cell;
    if(Math.abs(cx-region.x)<=region.w/2 && !walls.some(w=>Math.abs(cx-w.x)<=w.box.w/2))columns.push(x);
  }
  return columns.length?columns:undefined;
}
function connectLevels(signals,levels,nodes,read) {
  if(!signals.sensors || !signals.transitions)return;
  const paths=[];
  for(const l of levels){
    const board=nodes.get(l.node);
    const sensors=signals.sensors.filter(s=>nodes.get(s.node).parent===board.parent && nodes.get(s.node).hidden===board.hidden);
    if(sensors.length!==1)continue;
    const s=sensors[0],columns=entryColumns(l,s,nodes);
    if(!columns)continue;
    const path={level:l.index,sensor:s.node,columns};
    if(s.kind==='tilt'){
      const body=read(s.owner).methods.get('updateMenTilt');
      const next=levels[l.index+1];
      const moves=signals.transitions.filter(t=>next?.hidden && t.index===next.index && body?.includes('.'+t.method+'()') &&
        descends(nodes,l.node,t.controller) && descends(nodes,next.node,t.root) && descends(nodes,t.root,t.controller));
      if(moves.length!==1)continue;
      const move=moves[0];
      next.shiftX=l.shiftX+move.x;next.shiftY=l.shiftY+move.y;
      path.ratio=s.estimatedLossPercent/100;
      path.transitionMs=move.durationMs;
      path.resetMs=move.conservativeTimerMs??move.resetMs;
      if(l.index===0){signals.camera=move;signals.tilt=s}
    }else{
      const count=s.initialCounts?.reduce((a,b)=>a+b,0);
      if(l.index!==levels.length-1 || !(count>s.atMost))continue;
      path.ratio=(count-s.atMost)/count;
      signals.finish=s;
    }
    path.maxBlockers=Math.floor(columns.length*l.rows*(1-path.ratio)+1e-8);
    paths.push(path);
  }
  if(paths.length===levels.length && levels.length>1 && signals.finish)signals.path=paths;
}
function normalizedPoint(level,canvas,c,r) {
  return {x:clean(.5+(level.center.x+level.shiftX+(c-(level.cols-1)/2)*level.cell)/canvas.width),
    y:clean(.5-(level.center.y+level.shiftY+(r-(level.rows-1)/2)*level.cell)/canvas.height)};
}
function firstGuide(index,level,canvas,module) {
  const row=index.find(s=>s.startsWith('静态推测的首次试玩动作'));
  if(!row || row.length>1500 || !row.includes('{')) return;
  let a;
  try{a=JSON.parse(row.slice(row.indexOf('{')))}catch{return}
  if(a?.type!=='drag'||a.confidence!=='static'||![a.x,a.y,a.toX,a.toY].every(n=>num(n,0,1)))return;
  function at(x,y){
    for(let i=0;i<level.cols;i++)for(let j=0;j<level.rows;j++){
      const p=normalizedPoint(level,canvas,i,j);
      if(Math.hypot(p.x-x,p.y-y)<.0003)return [i,j];
    }
  }
  const from=at(a.x,a.y),to=at(a.toX,a.toY);
  if(!from||!to||String(from)===String(to))return;
  const p=level.table[from[1]][from[0]], q=level.table[to[1]][to[0]];
  if(String(p)!==String(q))return;
  for(const [name,body] of module.methods){
    if(!/(?:guide|hint|tutorial|teach)/i.test(name) || !body.includes('.canMergeWith('))continue;
    if([from,to].every(pt=>body.includes('AtGrid('+pt.join(',')+')')))
      return {from,to,method:name,x:a.x,y:a.y,toX:a.toX,toY:a.toY};
  }
}

function inspectMerge(sections) {
  const {lines,modules}=collect(sections);
  const tables=matrices(lines('关卡表与初始化数组'));
  const levels=tables.filter(t=>t.table), owner=levels[0]?.owner;
  if (!owner || levels.length>MAX_LEVELS || levels.some(l=>l.owner!==owner))
    return stop('未定位到唯一场景脚本绑定的受支持关卡矩阵。');
  const bindings=lines('节点绑定和脚本配置');
  const {canvas,boardNodes,nodes}=geometry(lines('场景坐标与精灵'),bindings,owner);
  if (!canvas || !boardNodes || boardNodes.length!==levels.length)
    return stop('缺少唯一画布、棋盘绑定或可还原的二维坐标。');
  const cache=new Map(), budget={left:160000};
  function read(name) {
    if(!cache.has(name))cache.set(name,readModule(modules.get(name),budget));
    return cache.get(name);
  }
  const game=read(owner);
  const limits=tables.filter(t=>t.max && /max(?:level|rank)/i.test(t.name) &&
    (owner===t.owner || game.deps.has(t.owner)));
  if(limits.length!==1)return stop('没有从绑定脚本依赖中定位到各类棋子的最高级表。');
  const limit=limits[0], maxLevels=limit.max, piece=read(limit.owner);
  if(!piece.code.includes('.'+limit.name+'='+JSON.stringify(maxLevels)) ||
      !piece.methods.get('setData')?.includes('.'+limit.name+'['))return stop('最高级数组与设置棋子数据的代码不一致。');
  const rule=rules(game,piece);
  if(!rule)return stop('不能确认同类型同级拖动升级、满级点击、下落和相邻连锁的全部条件。');
  const cell=value(game.code,'CELL_SIZE'), params=lines('脚本参数与赋值').find(l=>l.startsWith('场景绑定 '+owner+'  '))||'';
  if(!num(cell,1,2000) || cell!==value(params,'CELL_SIZE'))
    return stop('单格宽度缺少可靠来源。');
  if(levels[0].rows!==value(game.code,'GRID_HEIGHT') || levels[0].cols!==value(game.code,'GRID_WIDTH'))
    return stop('首关行列数与脚本不一致。');
  const signals=conditions(bindings,read,nodes);
  const seen=new Set();
  for(const [index,l] of levels.entries()){
    if(!game.code.includes('.'+l.name+'='+JSON.stringify(l.table)) ||
        !game.code.includes('.GRID_WIDTH='+l.cols) || !game.code.includes('.GRID_HEIGHT='+l.rows) ||
        l.table.some(row=>row.some(([type,rank])=>!maxLevels[type] || rank>maxLevels[type] ||
          (rule.cap!=null && rule.cap<maxLevels[type]))))return stop('关卡矩阵的脚本原值、类型、等级或行列数不一致。');
    const place=[...game.methods.values()].some(body=>{
      const i=body.indexOf('.'+l.name+'[');
      if(i<0)return false;
      const range=body.slice(i+l.name.length+1,i+l.name.length+500);
      const rc=/^\[([\w$]{1,50})\]\[([\w$]{1,50})\]/.exec(range);
      return rc && rc[1]!==rc[2] && range.includes('.gridToLocal('+rc[2]+','+rc[1]+')');
    });
    if(!place)return stop('无法核实格子坐标和表格行列的方向。');
    const links=signals.transitions?.filter(t=>t.index===index);
    const candidates=boardNodes.filter(n=>!seen.has(n.id) && (index!==0 || !n.hidden) &&
      (links?.length!==1 || descends(nodes,n.id,links[0].root)) &&
      num(n.w/(cell*l.cols),.85,1.5) && num(n.h/(cell*l.rows),.85,1.5));
    if(candidates.length!==1)return stop('关卡与场景节点不能唯一对应。');
    const b=candidates[0];
    seen.add(b.id);
    Object.assign(l,{index,node:b.id,cell,center:{x:b.x,y:b.y},shiftX:0,shiftY:0,hidden:b.hidden});
  }
  connectLevels(signals,levels,nodes,read);
  const base=levels[0];
  const guide=firstGuide(lines('Cocos 场景与逻辑索引'),base,canvas,game);
  if(guide && levels[0].table[guide.from[1]][guide.from[0]][1]>=maxLevels[base.table[guide.from[1]][guide.from[0]][0]])
    return stop('引导指向的棋子已满级，需核对规则。');
  const ms=(name, fallback)=>{
    const seconds=value(game.code,name);
    return num(seconds,0,5)?Math.round(seconds*1000):fallback;
  };
  const timing={mergeMs:ms('MERGE_ANIM_DURATION',200),absorbMs:ms('AUTO_MERGE_ABSORB_DURATION',200),
    delayMs:ms('AUTO_MERGE_DELAY',0),fallMs:ms('FALL_DURATION',500)};
  const evidence=[
    owner+' 初始化表与原脚本一致。下标 [行][列]，左下格为 (0,0)。每格为 [类型,等级]。',
    owner+'.onTouchEnd 允许拖到匹配棋子。'+limit.owner+'.canMergeWith 要求类型、等级相同且未满级。等级加一。满级按下后取走。',
    '移除后按列下落，先查刚升级棋子的四邻，再由左至右、由下至上扫描相邻对。',
    ...levels.map(l=>l.name+' 绑定 #'+l.node+'，中心 ('+l.center.x+','+l.center.y+')，格宽 '+cell+'。'),
  ];
  if(guide)evidence.push(guide.method+' 提示从 ('+guide.from+') 拖向 ('+guide.to+')。');
  for(const t of signals.transitions||[])evidence.push(t.owner+'.'+t.method+' 激活 #'+t.root+'，转场位移 ('+t.x+','+t.y+')，'+t.durationMs+' ms。');
  for(const p of signals.path||[])evidence.push('关卡索引 '+p.level+' 的检测区 #'+p.sensor+' 与棋盘间可直落的候选列为 '+p.columns.join('、')+'。');
  if(signals.tilt)evidence.push('根据静态门角公式，初始角为零时检测区物体相对峰值约减少 '+signals.tilt.estimatedLossPercent+'% 才触发开门。');
  if(signals.finish)evidence.push('结束分支检查区域内物体剩余不超过 '+signals.finish.atMost+'。请独立核对棋盘与检测区物体数量。');
  if(signals.timeoutMs)evidence.push('计时分支从开始输入后扣减，预期 '+signals.timeoutMs+' ms 超时。');
  const warnings=['这是静态棋盘推演，落物、触发阈值、时机和实际事件均须在隔离试玩中验证。'];
  for(const t of signals.transitions||[])if(t.conservativeTimerMs)
    warnings.push(t.owner+' 转场后可能同时执行两处倒计时扣减，按 '+t.conservativeTimerMs+' ms 保守规划，实际时限需复核。');
  if(rule.downloadOnEntry!=null)warnings.push('原件有切关后首个输入被下载分支消耗的可能。平台隔离回放会拦截外链，不发起外部导航。请核对该次操作是否生效。');
  return {supported:true,reason:'',levels,canvas,maxLevels,guide,signals,timing,rule,evidence,warnings};
}


// A token is type * 32 + level. Columns are dense, bottom row first. The
// position of the receiver changes when its own column loses a lower tile.
const tokenOf = ([kind,rank])=>kind*32+rank;
const pieceOf = n=>[n>>5,n&31];
const full = (n,meta)=>!!n && (n&31)===meta.maxLevels[n>>5];
function initial(level){
  return level.table[0].map((_,x)=>level.table.map(row=>tokenOf(row[x])));
}
function adjacent(board,preferred,meta){
  const next=(x,y,dirs)=>{
    const token=board[x]?.[y];
    if(!token || full(token,meta))return;
    for(const [dx,dy] of dirs)if(board[x+dx]?.[y+dy]===token)
      return {from:[x,y],to:[x+dx,y+dy]};
  };
  if(preferred){
    const a=next(preferred[0],preferred[1],meta.rule.preferred);
    if(a)return a;
  }
  for(let x=0;x<board.length;x++)for(let y=0;y<board[x].length;y++){
    const a=next(x,y,meta.rule.scan);
    if(a)return a;
  }
}
function advance(board,move,meta,budget,trace){
  const b=board.map(col=>col.slice());
  let chain=0;
  const token=b[move.from[0]]?.[move.from[1]];
  for(let action=move;action;){
    if (budget && budget.merges>=budget.maxMerges)return;
    if (budget)budget.merges++;
    const {from:[x,y],to}=action, item=b[x]?.[y];
    if(!item || (to ? full(item,meta) || b[to[0]]?.[to[1]]!==item || (x===to[0]&&y===to[1]) : !full(item,meta)))return;
    if(to)b[to[0]][to[1]]++;
    b[x].splice(y,1);
    chain++;
    const receiver=to&&[to[0],to[1]-Number(x===to[0] && y<to[1])];
    if(trace && chain>1)trace.push({from:action.from,to,tile:pieceOf(item),receiver});
    action=adjacent(b,receiver,meta);
  }
  const heights=b.map(col=>col.length);
  return {b,step:{from:move.from,to:move.to||null,tile:pieceOf(token),removed:chain,
    automatic:chain-1,heights,remaining:heights.reduce((sum,n)=>sum+n,0)}};
}
// Materialize only the chosen states. Avoid retaining a full matrix and every
// cascade for tens of thousands of rejected alternatives.
function replay(board,step,level,meta){
  const cascade=[], state=advance(board,step,meta,null,cascade);
  const rows=level.table.map((r,y)=>r.map((_,x)=>state.b[x][y]?pieceOf(state.b[x][y]):null));
  return {b:state.b,cascade,board:rows};
}
function *moves(board,meta) {
  const tiles=[];
  for(let x=0;x<board.length;x++)for(let y=0;y<board[x].length;y++)tiles.push([x,y,board[x][y]]);
  for(const [x,y,t] of tiles){
    if(full(t,meta))yield {from:[x,y],to:null};
    else for(const [u,v,a] of tiles)if(t===a&&(x!==u||y!==v))yield {from:[x,y],to:[u,v]};
  }
}
const stateKey=b=>b.map(c=>String.fromCharCode(...c)).join('\0');
const blockers=(heights,path)=>path.columns.reduce((n,x)=>n+heights[x],0);
function reached(heights,path){
  return path && blockers(heights,path)<=path.maxBlockers && path.columns.some(x=>!heights[x]);
}

function search(level,meta,limit,follow,budget,path) {
  let best={b:initial(level),steps:[],effort:0};
  function run(s,m){
    const v=advance(s.b,m,meta,budget);
    if(!v)return;
    const {heights,remaining}=v.step;
    const effort=s.effort+(m.to?Math.hypot(m.from[0]-m.to[0],m.from[1]-m.to[1]):0);
    // Remove support below an observed opening first, then clear other cells.
    // Without a confirmed inlet there is no left/right preference.
    const priority=path?blockers(heights,path):0;
    const score=priority*(MAX_CELLS+1)+remaining;
    return {b:v.b,steps:[...s.steps,v.step],score,effort};
  }
  if(follow && level.index===0 && meta.guide){
    const lead=run(best,meta.guide);
    if(!lead)return {steps:[],stopped:'guide-mismatch'};
    best=lead;
    // A single exposed maximum after the guide is a legal and unambiguous tap.
    if(best.steps.length<limit && !reached(best.steps.at(-1).heights,path)){
      const taps=[...moves(best.b,meta)].filter(p=>!p.to);
      if(taps.length===1)best=run(best,taps[0])||best;
    }
  }
  let beam=[best];
  const width=28;
  const sorted=map=>[...map.values()].sort((a,b)=>a.score-b.score||a.effort-b.effort).slice(0,width);
  while(best.steps.length<limit){
    if(best.steps.at(-1)?.remaining===0)return {...best,stopped:'cleared'};
    const done=beam.find(s=>s.steps.length && reached(s.steps.at(-1).heights,path));
    if(done)return {...done,stopped:'sensor-proxy'};
    let choices=new Map();
    outer:for(const current of beam){
      for(const move of moves(current.b,meta)){
        if(budget.attempts>=budget.maxAttempts || budget.merges>=budget.maxMerges)break outer;
        budget.attempts++;
        const state=run(current,move);
        if(!state)continue;
        const key=stateKey(state.b);
        if(!choices.has(key) || choices.get(key).effort>state.effort)choices.set(key,state);
        // Keep a bounded number of states even in a board full of identical tiles.
        if(choices.size>=width*8)choices=new Map(sorted(choices).map(s=>[stateKey(s.b),s]));
      }
    }
    if(choices.size){beam=sorted(choices);best=beam[0]}
    if(budget.attempts>=budget.maxAttempts || budget.merges>=budget.maxMerges)return {...best,stopped:'work-limit'};
    if(!choices.size)return {...best,stopped:'no-match'};
  }
  return {...best,stopped:best.steps.at(-1)?.remaining===0?'cleared':'step-limit'};
}


function optionsOf(meta,options) {
  if(!options || typeof options!=='object' || Array.isArray(options))return;
  const c=meta.canvas, o=options;
  const d=Math.max(c.width,c.height)/800;
  const width=o.width??Math.round(c.width/d), height=o.height??Math.round(c.height/d);
  const level=o.level??0, maxSteps=o.maxSteps??MAX_STEPS, followGuide=o.followGuide??true;
  const readyMs=o.readyMs??5200,startMs=o.startMs??650,dragMs=o.dragMs??420,settleMs=o.settleMs??Math.max(350,meta.timing.fallMs);
  const linkLevels=o.linkLevels??false;
  if(!int(width,100,2160) || !int(height,100,2160) || width*height>4200000 ||
      !int(level,0,meta.levels.length-1) || !int(maxSteps,1,MAX_STEPS) || typeof followGuide!=='boolean' ||
      typeof linkLevels!=='boolean' || !int(readyMs,0,8000) || !int(startMs,0,8000) || !int(dragMs,80,2000) ||
      !int(settleMs,0,8000) || !num(o.shiftX??0,-15000,15000) || !num(o.shiftY??0,-15000,15000)) return;
  const scale=Math.min(width/c.width,height/c.height);
  return {width,height,level,maxSteps,readyMs,startMs,dragMs,settleMs,followGuide,linkLevels,
    viewport:{width:width/scale,height:height/scale}};
}
function inView(p){return num(p.x,.002,.998)&&num(p.y,.002,.998)}
// Sampling a frame consumes real wall time. Keep headroom before the next
// pointer-down, preserve transitions, then distribute spare frames by time.
function sampleTimes(actions,steps,stages,untilMs){
  const frames=new Set([untilMs]);
  const add=at=>{
    if(frames.size>=12 || at<0 || at>untilMs ||
        actions.some(a=>at>a.atMs-350 && at<a.atMs+(a.durationMs||110)))return;
    if([...frames].every(n=>Math.abs(at-n)>=350))frames.add(at);
  };
  for(let i=1;i<stages.length;i++){
    const start=stages[i-1].throughMs,end=stages[i].fromMs;
    add(Math.round((start+end)/2));
    add(end-350);
  }
  add(steps[0].predictedReadyMs-350);
  add(steps.at(-1).predictedReadyMs+650);
  for(let i=1;i<stages.length;i++)add(stages[i-1].throughMs);
  const pending=steps.map((s,i)=>s.predictedReadyMs-350)
    .filter((at,i)=>at>=actions[i].atMs+(actions[i].durationMs||110)+80);
  const distance=t=>Math.min(...[...frames].map(n=>Math.abs(t-n)));
  while(pending.length && frames.size<12){
    pending.sort((a,b)=>distance(a)-distance(b));
    add(pending.pop());
  }
  return [...frames].sort((a,b)=>a-b);
}
function draft(meta,o,groups){
  const {timing,signals}=meta, actions=[],steps=[],stages=[];
  const delay=timing.mergeMs+timing.absorbMs+timing.delayMs;
  let atMs=o.startMs, stopped='',linked=false;
  let deadline=signals.timeoutMs?o.startMs+signals.timeoutMs:Infinity;
  for(const [index,{level,solution,path}] of groups.entries()){
    if(index){
      const previous=groups[index-1].path;
      atMs+=previous.transitionMs;
      if(previous.resetMs)deadline=atMs+previous.resetMs;
      atMs+=Math.max(800,o.settleMs*2);
      if(atMs>=MAX_MS){stopped='time-limit';break}
    }
    const first=atMs, cells=level.rows*level.cols;
    let end=solution.stopped, moved=0,board=initial(level);
    const point=p=>normalizedPoint(level,o.viewport,p[0],p[1]);
    for(const step of solution.steps){
      if(actions.length>=o.maxSteps){end='step-limit';break}
      const a=point(step.from),b=step.to&&point(step.to);
      if(!inView(a) || (b&&!inView(b))){end='outside-viewport';break}
      const action=b?{type:'drag',atMs,...a,toX:b.x,toY:b.y,durationMs:o.dragMs}:{type:'tap',atMs,...a};
      const finish=atMs+(action.durationMs||110);
      // Time between operations is derived from the module's merge clock,
      // plus a frame margin per link and a configurable settling interval.
      const animation=(step.to?timing.mergeMs:0)+step.automatic*(delay+40);
      const after=finish+animation+o.settleMs;
      if(after+200>MAX_MS){end='time-limit';break}
      if(after>=deadline){end='timer-limit';break}
      const next=replay(board,step,level,meta);
      board=next.b;
      actions.push(action);
      steps.push({action:actions.length-1,level:level.index,atMs,...step,predictedReadyMs:after,
        board:next.board,cascade:next.cascade,...(path?{blockers:blockers(step.heights,path)}:{})});
      atMs=after;moved++;
      if(!step.remaining){end='cleared';break}
      if(reached(step.heights,path)){end='sensor-proxy';break}
    }
    if(index && moved)linked=true;
    stopped=end;
    stages.push({level:level.index,fromMs:first,throughMs:atMs,moves:moved,stopped,
      remaining:moved?steps.at(-1).remaining:cells,...(path?{estimatedRemoval:clean(path.ratio),
        columns:path.columns,maxBlockers:path.maxBlockers}:{}),...(Number.isFinite(deadline)?{deadlineMs:deadline}:{})});
    if(!['sensor-proxy','cleared'].includes(end))break;
  }
  if(!actions.length)return {actions,steps,stages,stopped,route:null,candidates:[]};
  const untilMs=Math.min(MAX_MS,atMs+Math.max(4200,2*o.settleMs));
  const samples=sampleTimes(actions,steps,stages,untilMs);
  const win=linked && stages.length===meta.levels.length && ['sensor-proxy','cleared'].includes(stopped);
  const route={goal:win?'win':'progress',width:o.width,height:o.height,readyMs:o.readyMs,untilMs,actions,snapshots:samples};
  const candidates=[route];
  if(o.level===0 && signals.timeoutMs && signals.timeoutMs+o.startMs+4200<=MAX_MS &&
      signals.timeoutMs>(actions[0].durationMs||110) && steps[0].remaining>0) {
    const untilMs=o.startMs+signals.timeoutMs+4200;
    candidates.push({goal:'timeout',width:o.width,height:o.height,readyMs:route.readyMs,
      untilMs,timeoutMs:signals.timeoutMs,actions:[actions[0]],snapshots:[untilMs-3500,untilMs]});
  }
  return {actions,steps,stages,stopped,route,candidates};
}

function solveMerge(sections,options={}) {
  const meta=inspectMerge(sections),empty={actions:[],steps:[],stages:[],route:null,candidates:[],plannedOnly:true};
  if(!meta.supported)return {...meta,...empty,stopped:'unsupported'};
  const o=optionsOf(meta,options);
  if(!o)return {...meta,...empty,reason:'请核对关卡、动作上限、视口、平移和时间参数。',stopped:'invalid-options'};
  const {levels,warnings,signals}=meta;
  const link=o.linkLevels && o.level===0 && signals.path;
  if(o.linkLevels && !link)warnings.push('缺少可交叉核对的转场与物理检测数据，仅返回单关草稿。');
  if(link)warnings.push('联动以检测区流失目标估算可直落列的清除比例，至少留出一列空位。两者没有固定换算关系，转场与终点需复看实测画面。');
  const groups=[], budget={attempts:0,merges:0,maxAttempts:60000,maxMerges:125000};
  if(Math.abs(o.width/o.height-meta.canvas.width/meta.canvas.height)>.005)
    warnings.push('视口比例与画布不同，按等比居中换算，运行时布局需要复核。');
  let left=o.maxSteps;
  for(const level of (link?levels:[levels[o.level]])){
    if (level.index===o.level && (options.shiftX!=null || options.shiftY!=null)){
      level.shiftX=options.shiftX??level.shiftX;level.shiftY=options.shiftY??level.shiftY;
      warnings.push('本关采用调用方提供的设计坐标平移，请对照实际画面确认。');
    }
    if(!inView(normalizedPoint(level,o.viewport,0,0)) ||
        !inView(normalizedPoint(level,o.viewport,level.cols-1,level.rows-1))){
      if(groups.length){warnings.push('下一关棋盘超出视口，已停止联动。');break}
      return {...meta,...empty,reason:'棋盘超出视口，需核对转场平移或视口。',stopped:'outside-viewport'};
    }
    const path=link?signals.path[level.index]:undefined;
    const solution=search(level,meta,left,o.followGuide,budget,path);
    groups.push({level,solution,path});
    left-=solution.steps.length;
    if(solution.stopped==='work-limit'){warnings.push('求解达到工作量上限，已保留当前有效步骤。');break}
    if(!left || !['sensor-proxy','cleared'].includes(solution.stopped))break;
  }
  const result=draft(meta,o,groups);
  if(o.level!==0)warnings.push('后续关卡的操作时间以该关可操作时为零点，不能直接从启动画面回放。');
  return {...meta,...result,reason:result.actions.length?'':'未找到满足当前约束的合法操作。',
    plannedOnly:true,search:{trials:budget.attempts,merges:budget.merges}};
}
module.exports={inspectMerge,solveMerge};
