'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {indexReferenceScenes} = require('../server/reference-scenes.cjs');

const packed = (path, data) => ({path, text:JSON.stringify(data)});
const moduleScript = (name, code) =>
  'System.register("chunks:///_virtual/' + name + '.ts", ["cc"], function(){' +
  'return {execute:function(){cc._RF.push({},"id' + name + '","' + name + '",void 0);' +
  code + ';cc._RF.pop()}}})';
const sceneScript = moduleScript('Board',
  'b.GRID_WIDTH=2,b.HP=42,b.INIT_TABLE=[[[2,1],[3,2]],[[3,2],[1,1]]],' +
  'b.onTouchStart=function(e){this.power-=e.amount;if(this.power<=0)this.showFail()},' +
  'b.mergeItems=function(a,b){return a.type===b.type&&a.level===b.level}');
const text = r => r.sections.map(s=>s.name + '\n' + s.text).join('\n');

function compiled() {
  // A tiny independent packed fixture. Negative "~0" child is resolved by
  // triple #0. A trailing patch supplies a missing _parent on object 2.
  const cl = [
    ['cc.Scene',['_name'],0],
    ['cc.Node',['_name','_children','_components','_lpos','_lscale','_parent'],2,2,9,5,5,1],
    ['cc.Canvas',[],3],
    ['cc.UITransform',['_contentSize','_anchorPoint'],3,5,5],
    ['cc.Sprite',['_spriteFrame'],3,6],
    ['idBoard',['count','focus'],2,1],
    ['sp.SkeletonData',['_name','_skeletonJson','textures'],1,3],
    ['cc.Prefab',['_name'],0],
    ['sp.Skeleton',['defaultAnimation','_skeletonData'],2,6],
  ];
  const masks = [[0,0,2],[1,0,1,2,3,2],[1,0,2,3,4,2],[2,1],[3,0,1],[3,0,1,1],
    [4,0,1],[5,0,1,2],[6,0,1,2,3],[7,0,2],[8,0,1,2]];
  const scene = [[
    [0,'Main'],
    [1,'Canvas',[-1],[[3],[4,[5,360,640]],[7,5,-2]],[1,180,320,0]],
    [2,'Crate',[[5,[5,64,80],[0,.25,.75]],[6,0],[10,'idle',1]],[1,12,-56,0],[1,2,.5,1]],
  ],0,[0,-1,2,0,0,2,2,0,1,2],0,0,[0,1]];
  const prefab = [[[9,'Boat'],[2,'Hull',[[6,0]],[1,4,5,0],[1,1,1,1]]],0,[],0,0,[0]];
  const skeleton = [[[8,'Puppet',{skeleton:{images:'C:\\old\\private'},bones:[{},{}],
    animations:{idle:{},walk:{}}},[0]]],0,[],0,0,[2]];
  const common = [1,['texture@f9941','spine','texture@6c48a'],['_parent'],cl,masks];
  return {common, scene, pack:[...common,[scene,prefab,skeleton]]};
}
function input() {
  return {
    scripts:[{path:'assets/main/index.js',text:sceneScript}],
    data:[
      packed('assets/main/import/ab/abc.json',compiled().pack),
      packed('assets/main/config.json',{uuids:['main','prefab1','spine'],packs:{abc:[0,1,2]}}),
    ],
    frames:[{uuid:'texture@f9941',name:'beacon'}],
  };
}

test('解码共享掩码、向前引用、补写父级和独立资源编号，关联脚本与画布',()=>{
  const result=indexReferenceScenes(input()), body=text(result);
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.stats.sceneCount,1);
  assert.equal(result.stats.nodeCount,2);
  assert.equal(result.stats.prefabCount,1);
  assert.equal(result.stats.prefabNodeCount,1);
  assert.equal(result.stats.spriteCount,2);
  assert.equal(result.stats.linkedSpriteCount,2);
  assert.equal(result.stats.skeletonCount,1);
  assert.equal(result.stats.attachedModuleCount,1);
  assert.match(result.summary,/360×640/);
  assert.match(body,/#1 Canvas\s+Board\(count=5 focus=#2\)/);
  assert.match(body,/#2 Crate\s+父#1\s+xy=12,-56\s+wh=64,80.*anchor=0.25,0.75.*缩放后=128,40.*Sprite beacon @texture@f9941/);
  assert.match(body,/Spine\s+idle\s+@spine/);
  assert.match(body,/Puppet\s+@spine\s+2 骨骼\s+纹理 texture@6c48a\s+动作 idle、walk/);
  assert.match(body,/预制体 Boat.*@prefab1/);
  assert.doesNotMatch(body,/private/);
});

test('解码未再分包的 Creator 场景，找不到帧名时保留原始帧编号',()=>{
  const fixture=compiled(), result=indexReferenceScenes({
    data:[packed('assets/main/import/ab/single.json',[...fixture.common,...fixture.scene])],
  });
  assert.equal(result.stats.nodeCount,2);
  assert.equal(result.stats.linkedSpriteCount,0);
  assert.match(text(result),/Sprite @texture@f9941/);
});

test('未编译 JSON 场景按父级二维变换求锚点坐标，并保留隐藏状态',()=>{
  const ref=__id__=>({__id__});
  const sample=[
    {__type__:'cc.SceneAsset',_name:'Open'},
    {__type__:'cc.Scene',_name:'Open',_children:[ref(2)]},
    {__type__:'cc.Node',_name:'Root',_children:[ref(3)],_components:[ref(5),ref(6)],_lpos:{x:100,y:200}},
    {__type__:'cc.Node',_name:'Rotator',_active:false,_children:[ref(4)],_lpos:{x:5,y:7},
      _lscale:{x:2,y:3},_euler:{x:0,y:0,z:90}},
    {__type__:'cc.Node',_name:'Target',_lpos:{x:1,y:2},_components:[ref(7),ref(8)]},
    {__type__:'cc.Canvas'},
    {__type__:'cc.UITransform',_contentSize:{width:200,height:400}},
    {__type__:'cc.Sprite',_spriteFrame:{__uuid__:'gold'}},
    {__type__:'cc.UITransform',_contentSize:{width:10,height:20}},
  ];
  const result=indexReferenceScenes({data:[packed('game.scene',sample)]});
  assert.match(result.summary,/200×400/);
  assert.match(text(result),/#4 Target\s+父#3\s+隐藏\s+xy=-1,9.*local=1,2.*缩放后=20,60/);
});

test('脚本取二维表、绑定参数与交互片段，动态表达式不能冒充静态数据',()=>{
  const data=input();
  data.scripts.push({path:'scripts/Other.js',text:moduleScript('Legacy',
    'k.spawnTable=[1,badCall()],k.onTouchMove=function(t){this.pos=t.x - -1}')});
  const result=indexReferenceScenes(data), body=text(result);
  assert.equal(result.stats.tableCount,1);
  assert.equal(result.stats.methodCount,3);
  assert.match(body,/Board.INIT_TABLE\s+2 行 × 2 列\n\[\[\[2,1\],\[3,2\]\]/);
  assert.match(body,/GRID_WIDTH=2\s+HP=42/);
  assert.match(body,/场景绑定 Board.onTouchStart\s+scripts\[0\]@\d+/);
  assert.match(body,/仅静态存在 Legacy.onTouchMove\s+scripts\[1\]@\d+/);
  assert.match(body,/t\.x - -1/);
  assert.doesNotMatch(body,/spawnTable|badCall/);
});

test('不执行脚本、外部 SDK、音频模块，也不展开个人路径和无关长文本',()=>{
  const data=input();
  const poison='globalThis.__sceneShouldNotExecute=1;';
  data.scripts.push({path:'assets/main/demo.js',text:poison+
    moduleScript('AudioTools','b.initLevel=function(){return "sound-only"}')+';'+
    moduleScript('GameAdsSDK','b.initLevel=function(){return "ad-only"}')+';'+
    moduleScript('Player','b.finish=function(){fetch("https://private.invalid")};'+
      'b.onTouchMove=function(){this.pos=3;/* secret_comment */};'+
      'b.onClick=function(){return "C:/Users/Alice/person.png"};'+
      'b.update=function(){return "auth@private.invalid"}')});
  data.scripts.push({path:'cocos-js/cc.js',text:'test.checkGrid=function(){return 123456789}'});
  data.data.push(packed('player.scene',[
    {__type__:'cc.Node',_name:'C:\\Users\\Alice\\secret',_components:[{__id__:1}]},
    {__type__:'Player',url:'https://private.invalid',api_key:'old-key',id:'X'.repeat(300)},
  ]));
  assert.equal(globalThis.__sceneShouldNotExecute,undefined);
  const body=text(indexReferenceScenes(data));
  assert.equal(globalThis.__sceneShouldNotExecute,undefined);
  assert.doesNotMatch(body,/__sceneShouldNotExecute|AudioTools|GameAdsSDK|123456789|private|sound-only|ad-only|secret_comment|Alice|old-key|X{100}/i);
});

test('超出字节或段数上限时不拆坏 UTF-8，告知缺失，未修改传入数据',()=>{
  const data=input(), base=JSON.stringify(data);
  for(const n of [0,1,2,3,50,450,1200,70000]){
    const result=indexReferenceScenes(data,{maxBytes:n,maxSections:3});
    assert.ok(result.stats.textBytes<=n);
    assert.ok(result.sections.length<=3);
    assert.equal(result.stats.textBytes,result.sections.reduce((t,s)=>t+Buffer.byteLength(s.text),0));
    assert.ok(result.sections.every(s=>s.text.isWellFormed()&&Buffer.byteLength(s.text)<=15000));
    assert.ok(result.warnings.length>0);
  }
  assert.equal(JSON.stringify(data),base);
});

test('不因坏场景或循环层级阻塞，错误提示不夹带原件',()=>{
  const raw=[{__type__:'cc.Scene'},...Array.from({length:600},(_,i)=>({
    __type__:'cc.Node',_name:'n'+i,_children:[{__id__:i===599?1:i+2}],
  }))];
  const result=indexReferenceScenes({data:[
    {path:'one.json',text:'["cc.Node", "private"'},
    {path:'two.json',text:'['.repeat(110)+'"cc.Node"'+']'.repeat(110)},
    packed('odd.scene',raw),
  ]});
  assert.equal(result.stats.nodeCount,600);
  assert.match(result.warnings.join(' '),/循环/);
  assert.match(result.warnings.join(' '),/过深/);
  assert.doesNotMatch(JSON.stringify(result),/private/);
  assert.ok(result.sections.every(s=>Buffer.byteLength(s.text)<=15000));
});

test('长密集脚本在 AST 分配前降级，仍能读场景',()=>{
  const data=input();
  data.scripts.unshift({path:'bundle.js',text:'a,'.repeat(94000)+'a'});
  const result=indexReferenceScenes(data);
  assert.equal(result.stats.sceneCount,1);
  assert.match(result.warnings.join(' '),/脚本索引已达预算/);
});

test('无关文件和空输入不会强行生成 Cocos 结论',()=>{
  for(const data of [undefined, null, {}, {scripts:[{path:'https://example.invalid/remote.js',text:sceneScript}]},
    {data:[packed('other.json',{detail:'cc.Node'})]}, {scripts:[{path:'any.js',text:'console.log(1)'}]}]){
    const result=indexReferenceScenes(data);
    assert.equal(result.stats.sceneCount,0);
    assert.equal(result.summary,'');
    assert.deepEqual(result.sections,[]);
  }
});

function gestureInput({reverse=false, width=360, height=640, row='[[2,1],[2,1]]', transform='',
    duplicate=false, active=true, swapped=false, action=true}={}) {
  const grid = 'b.GRID_WIDTH=2,b.GRID_HEIGHT=2,b.CELL_SIZE=50,b.INIT_TABLE=[[[2,1],[1,2]],'+row+'],' +
    'b.gridToLocal=function(x,y){let p=this.getGridOriginLocal();return v(p.x+x*this.CELL_SIZE,p.y+y*this.CELL_SIZE)},'+
    'b.getGridOriginLocal=function(){let p=n.convertToNodeSpaceAR(this.gridBg.worldPosition);'+
    'let w=this.GRID_WIDTH*this.CELL_SIZE/2,h=this.GRID_HEIGHT*this.CELL_SIZE/2;'+
    'return v(p.x-w+this.CELL_SIZE/2,p.y-'+(swapped?'w':'h')+'+this.CELL_SIZE/2)},'+
    (action?'b.onTouchMove=function(e){this.pos=e.x},':'')+
    'b.showHint=function(){const f=this.getItemAtGrid(0,1),s=this.getItemAtGrid(1,1);'+
    'if(f.canMergeWith(s)){let p=this.gridToLocal(f.gridX,f.gridY),q=this.gridToLocal(s.gridX,s.gridY);'+
    'this.showGuideHand('+(reverse?'q,p':'p,q')+')}}';
  const ref=__id__=>({__id__});
  const nodes=[
    {__type__:'cc.Scene'},
    {__type__:'cc.Node',_name:'Canvas',_children:[ref(2)],_components:[ref(3),ref(4)]},
    {__type__:'cc.Node',_name:'Board',_lpos:{x:15,y:25},_active:active,_components:[ref(5)],
      ...(transform==='flip'?{_lscale:{x:-1,y:1}}:{}),...(transform==='tilted'?{_euler:{x:29,y:0,z:0}}:{})},
    {__type__:'cc.Canvas'},
    {__type__:'cc.UITransform',_contentSize:{width,height}},
    {__type__:'idBoard',gridBg:ref(2)},
  ];
  if(duplicate){
    nodes[1]._children.push(ref(6));
    nodes.push({...nodes[2],_name:'Second board'});
  }
  return {data:[packed('sample.scene',nodes)],scripts:[{path:'game.js',text:moduleScript('Board',grid)}]};
}

test('显式的引导调用、格宽公式、初始表与活动场景一致时才给出拖动，并尊重移动顺序',()=>{
  const result=indexReferenceScenes(gestureInput());
  assert.equal(result.stats.suggestionCount,1);
  const [m]=result.suggestions;
  assert.equal(m.type,'drag');
  assert.equal(m.confidence,'static');
  assert.equal(m.x,0.472222);
  assert.equal(m.y,0.421875);
  assert.equal(m.toX,0.611111);
  assert.equal(m.toY,m.y);
  assert.deepEqual(m.viewport,{width:450,height:800});
  assert.match(m.evidence,/Board.showHint.*\(0,1\).*→.*\(1,1\)/);
  const reverse=indexReferenceScenes(gestureInput({reverse:true})).suggestions[0];
  assert.equal(reverse.x,m.toX);
  assert.equal(reverse.toX,m.x);
  const flip=indexReferenceScenes(gestureInput({transform:'flip'})).suggestions[0];
  assert.equal(flip.x,m.toX);
  assert.equal(flip.toX,m.x);
  const landscape=indexReferenceScenes(gestureInput({width:640,height:360})).suggestions[0];
  assert.equal(landscape.orientation,'landscape');
  assert.deepEqual(landscape.viewport,{width:800,height:450});
});

test('棋子不匹配、节点不可用、条件或交互线索不足时不给探测手势',()=>{
  for (const options of [{row:'[[2,1],[1,1]]'}, {width:430}, {duplicate:true},
    {active:false}, {swapped:true}, {transform:'tilted'}, {action:false}]){
    const result=indexReferenceScenes(gestureInput(options));
    assert.deepEqual(result.suggestions,[],JSON.stringify(options));
  }
});

test('只对引导明确指向的可用开始按钮建议单次点击，排除广告下载按钮',()=>{
  const ref=__id__=>({__id__});
  const rows=[
    {__type__:'cc.Scene'},
    {__type__:'cc.Node',_name:'Canvas',_children:[ref(2)],_components:[ref(3),ref(4),ref(5)]},
    {__type__:'cc.Node',_name:'Start button',_lpos:{x:25,y:-120},_components:[ref(6)]},
    {__type__:'cc.Canvas'}, {__type__:'cc.UITransform',_contentSize:{width:360,height:640}},
    {__type__:'idPlay',startButton:ref(2)}, {__type__:'cc.Button'},
  ];
  const scripts=[{path:'game.js',text:moduleScript('Play',
    's.showGuide=function(){this.guideHand.setPosition(this.startButton.position)}')}];
  const analyze=()=>indexReferenceScenes({scripts,data:[packed('main.scene',rows)]}).suggestions;
  const [m]=analyze();
  assert.equal(m.type,'tap');
  assert.equal(m.x,0.569444);
  assert.equal(m.y,0.6875);
  rows[6]._interactable=false;
  assert.deepEqual(analyze(),[]);
  rows[6]._interactable=true;
  rows[2]._name='PLAY NOW';
  assert.deepEqual(analyze(),[]);
});

test('HTML 内联资源表与 ZIP 模块能联合建立场景索引，脚本不会被执行',()=>{
  const {zipSync}=require('fflate');
  const {extractCocosPackage}=require('../server/reference-cocos-extract.cjs');
  const payload=gestureInput();
  const document=payload.data[0].text;
  const encoded=zipSync({'assets/main/index.js':Buffer.from(
    'globalThis.__neverExecuteScene=1;'+payload.scripts[0].text
  )});
  const files={
    'assets/main/config.json':JSON.stringify({uuids:['main'],scenes:{'db://assets/Board.scene':0}}),
    'assets/main/import/ab/example.json':document,
  };
  const html='<script>window.__zip="'+Buffer.from(encoded).toString('base64')+
    '";window.__res='+JSON.stringify(files)+';</script>';
  assert.equal(globalThis.__neverExecuteScene,undefined);
  const pkg=extractCocosPackage(html);
  assert.ok(pkg.detected);
  const r=indexReferenceScenes(pkg);
  assert.equal(r.stats.sceneCount,1);
  assert.equal(r.stats.tableCount,1);
  assert.equal(r.suggestions[0].type,'drag');
  assert.equal(globalThis.__neverExecuteScene,undefined);
});

test('已被上游解析为可读 JSON 的 CCON 场景也能建立绑定',()=>{
  const pkg=input();
  pkg.data[0].path='assets/main/import/ab/abc.cconb';
  const r=indexReferenceScenes(pkg);
  assert.equal(r.stats.sceneCount,1);
  assert.match(text(r),/预制体 Boat.*@prefab1/);
});
