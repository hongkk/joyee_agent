'use strict';

// Gesture candidates require independent script, scene and data evidence.
// They are observations for a sandboxed test and never trigger a visit or
// action in the uploader. Prefer no result over a speculative click.
const {list} = require('./reference-scenes-util.cjs');
const hint = /(?:guide|tutorial|hint|teach)/i;
const start = /(?:play|start|begin|开始|启动)/i;
const cta = /(?:download|install|now|claim|shop|store|buy|cta|link|share|广告|下载|安装|购买|商店)/i;
const code = m => (m?.body || '').replace(/"[^"]*"/g, '""').replace(/\s+/g,'');
const unit = v => Math.round(v * 1e6) / 1e6;

function camera(canvas) {
  if (!canvas || !(canvas.width > 0 && canvas.height > 0)) return;
  const {width,height} = canvas;
  if (Math.abs(width/height - 9/16) < .003) return {orientation:'portrait', viewport:{width:450,height:800}};
  if (Math.abs(width/height - 16/9) < .003) return {orientation:'landscape', viewport:{width:800,height:450}};
}

function project(layout, x=0, y=0) {
  if (!layout?.canvas || !layout.transform.active || !layout.reliable) return;
  const t = layout.transform, c = layout.canvas;
  const u = unit(.5 + (t.x + t.a*x + t.c*y)/c.width);
  const v = unit(.5 - (t.y + t.b*x + t.d*y)/c.height);
  if (u > .01 && u < .99 && v > .01 && v < .99) return {x:u,y:v};
}

function boardPair(body) {
  // Keep source and target order from the actual guide call. A swapped pair
  // can produce a different cascade even when both cells have the same tile.
  const cells = new Map(), points = new Map();
  for (const m of body.matchAll(/([\w$]{1,48})=this\.get(?:Item|Tile|Cell|Piece|Block)At(?:Grid|Cell)?\((\d{1,3}),(\d{1,3})\)/g)) {
    const name = m[1].replace(/^(?:var|let|const)/,'');
    if (cells.has(name)) return;
    cells.set(name, [+m[2],+m[3]]);
  }
  if (cells.size !== 2 || !/\.canMerge(?:With)?\(/.test(body)) return;
  for (const m of body.matchAll(/([\w$]{1,48})=this\.gridToLocal\(([\w$]{1,48})\.gridX,([\w$]{1,48})\.gridY\)/g)) {
    if (m[2]===m[3] && cells.has(m[2]))
      points.set(m[1].replace(/^(?:return|var|let|const)/,''),cells.get(m[2]));
  }
  const call = /this\.(?:show|play|move)(?:Guide|Tutorial|Hint)(?:Hand|Drag|Swipe)?\(([\w$]{1,48}),([\w$]{1,48})\)/i.exec(body);
  if (!call || !points.has(call[1]) || !points.has(call[2]) || call[1]===call[2]) return;
  const a = points.get(call[1]), b = points.get(call[2]);
  if (a[0]!==b[0] || a[1]!==b[1]) return [a,b];
}

function boardSuggestion(module, target, binding, layouts) {
  const methods = module.methods;
  if (!module.tables.size || !methods.some(m=>/^(?:on)?(?:touchmove|drag|pointermove)/i.test(m.name))) return;
  const grid = code(methods.find(m=>/^gridToLocal$/i.test(m.name)));
  const origin = code(methods.find(m=>/gridOrigin/i.test(m.name)));
  const args = /\(([\w$]+),([\w$]+)\)/.exec(grid);
  const halfW = /([\w$]{1,48})=this\.GRID_WIDTH\*this\.CELL_SIZE\/2(?:[,;)])/.exec(origin);
  const halfH = /([\w$]{1,48})=this\.GRID_HEIGHT\*this\.CELL_SIZE\/2(?:[,;)])/.exec(origin);
  if (!args || !halfW || !halfH || !grid.includes('.x+'+args[1]+'*this.CELL_SIZE') ||
      !grid.includes('.y+'+args[2]+'*this.CELL_SIZE') ||
      !origin.includes('.x-'+halfW[1].replace(/^(?:var|const|let)/,'')+'+this.CELL_SIZE/2') ||
      !origin.includes('.y-'+halfH[1].replace(/^(?:var|const|let)/,'')+'+this.CELL_SIZE/2')) return;
  const centerRef = /convertToNodeSpaceAR\(this\.([\w$]+)\.worldPosition\)/.exec(origin);
  const center = centerRef && layouts.get(binding[centerRef[1]]?.ref);
  if (!center || center.canvas !== target.canvas || !center.transform.active || !center.reliable) return;
  const get = key => binding[key] ?? Number([...module.values].find(v=>v.startsWith(key+'='))?.split('=')[1]);
  const w = get('GRID_WIDTH'), h = get('GRID_HEIGHT'), size = get('CELL_SIZE');
  if (![w,h].every(n=>Number.isInteger(n) && n>=1 && n<=96) ||
      !Number.isFinite(size) || !(size>0 && size<2000)) return;
  const matches = [...module.tables].filter(([,rows])=>
    rows.length===h && rows.every(row=>Array.isArray(row) && row.length===w));
  if (matches.length!==1) return;
  const [table, rows] = matches[0];
  for (const m of methods) {
    if (!hint.test(m.name)) continue;
    const pair = boardPair(code(m));
    if (!pair) continue;
    const [[ax,ay],[bx,by]] = pair;
    const first = rows[ay]?.[ax], last = rows[by]?.[bx];
    if (!Array.isArray(first) || first.length<2 || first.length>8 ||
        !first.every(Number.isFinite) || JSON.stringify(first)!==JSON.stringify(last)) continue;
    const pivot = {...target,transform:{...target.transform,x:center.transform.x,y:center.transform.y}};
    const at = (x,y) => project(pivot,(x+.5-w/2)*size,(y+.5-h/2)*size);
    const from = at(ax,ay), to = at(bx,by);
    if (from && to) return {
      type:'drag', ...from, toX:to.x, toY:to.y, confidence:'static',
      evidence:module.name+'.'+m.name+' 指向格 ('+ax+','+ay+') → ('+bx+','+by+')。'+
        table+' 中两格均为 '+JSON.stringify(first)+'。按已绑定的 '+w+'×'+h+' 网格、格宽 '+size+
        ' 和节点 #'+center.node.i+' 换算，仍需试玩核对拖动结果。',
    };
  }
}

function tapSuggestion(module, target, binding, layouts) {
  for (const m of module.methods) {
    if (!hint.test(m.name)) continue;
    const call = /this\.[\w$]*(?:hand|finger|pointer)[\w$]*\.setPosition\(this\.([\w$]+)\.position\)/i.exec(code(m));
    if (!call || !start.test(call[1]) || cta.test(call[1])) continue;
    const at = layouts.get(binding[call[1]]?.ref);
    if (!at || !at.node.name || !start.test(at.node.name) || cta.test(at.node.name) ||
        at.canvas!==target.canvas || !at.node.components.some(c=>c.type==='cc.Button' &&
          c.fields._enabled!==false && c.fields._interactable!==false)) continue;
    const p = project(at);
    if (!p) continue;
    return {type:'tap',...p,confidence:'static',
      evidence:module.name+'.'+m.name+' 将引导手放到已绑定的开始按钮 #'+at.node.i+
        '。按序列化坐标换算，仍需试玩确认。'};
  }
}

function suggestGestures(modules, layouts, stats) {
  if (stats.sceneCount!==1 || stats.canvasCount!==1) return [];
  const active = new Map();
  for (const target of layouts.values()) {
    if (!target.reliable || !target.transform.active || !target.canvas) continue;
    for (const {type,fields} of target.node.components) {
      if (fields._enabled===false || /^(?:cc|sp)\./.test(type)) continue;
      active.set(type, active.has(type) ? null : {target,fields});
    }
  }
  const proposals = [];
  for (const module of modules) {
    const entry = active.get(module.name);
    if (!entry || !module.methods.some(m=>hint.test(m.name))) continue;
    const {target,fields} = entry, view = camera(target.canvas);
    if (!view) continue;
    const match = boardSuggestion(module,target,fields,layouts) || tapSuggestion(module,target,fields,layouts);
    if (match) proposals.push({...match,...view});
  }
  return proposals.length===1 ? proposals : [];
}
module.exports = {suggestGestures};
