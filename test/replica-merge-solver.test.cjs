'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {inspectMerge,solveMerge}=require('../server/replica-merge-solver.cjs');
const routes=require('../server/replica-routes.cjs');

// Deliberately synthetic, non-executed index sections. The labels, controller,
// geometry, merge caps, timer, number of boards and opening can all change.
function fixture({table=[[[0,1],[0,2],[0,1]],[[1,1],[2,2],[3,1]]],
    guide=[[0,0],[2,0]],count=1,wall=null,limits=[3,3,3,3]}={}){
  const rows=table.length,cols=table[0].length,cell=50,w=cols*cell,h=rows*cell;
  const scene=['#1 View  根  Canvas 原点  wh=400,800','#2 Stage  父#1  xy=0,0'];
  const bindings=[],tables=[],extras=[],controllers=[],transitions=[];
  let code='System.register("Grid.ts",["./Token.js"],function(){});'+
    'g.GRID_WIDTH='+cols+';g.GRID_HEIGHT='+rows+';g.CELL_SIZE='+cell+';'+
    'g.MERGE_ANIM_DURATION=.14;g.AUTO_MERGE_ABSORB_DURATION=.08;g.AUTO_MERGE_DELAY=.03;g.FALL_DURATION=.24;';
  for(let i=0;i<count;i++){
    const id=10+i*10,root=i?id+2:2,hidden=i?'隐藏  ':'',x=i*400;
    if(i){
      scene.push('#'+root+' Chamber  父#2  隐藏  xy=0,0');
      controllers.push('room'+i+'=#'+root);
      transitions.push('f.turn'+i+'=function(){anim(q.instance.node).by(1.2,{position:vec(-400,0,0)});'+
        'q.instance.gameLevel='+(i+1)+';q.instance.room'+i+'.active=!0;this.curHp=18;this.nextBar.active=!0}');
    }
    scene.push('#'+id+' Play  父#'+root+'  '+hidden+'xy='+x+',-100  wh='+w+','+h+'  Grid');
    bindings.push('#'+id+' Play  Grid(gridBg=#'+id+')');
    tables.push('场景绑定 Grid.DATA'+i+' '+rows+' 行 × '+cols+' 列',JSON.stringify(table));
    code+='g.DATA'+i+'='+JSON.stringify(table)+';g.populate'+i+'=function(r,c){let t=this.DATA'+i+'[r][c];this.gridToLocal(c,r)};';
    if(count===1)continue;
    const n=id+1,a=id+3,script='Sensor'+i;
    scene.push('#'+n+' Region  父#'+root+'  '+hidden+'xy='+x+',50  wh='+w+',200');
    scene.push('#'+a+' Drop  父#'+root+'  '+hidden+'xy='+x+',50  wh='+w+',200');
    if(i && wall!==null)scene.push('#'+(id+4)+' Shelf  父#'+root+'  '+hidden+'xy='+
      (x+wall)+',-42  wh=50,10  cc.BoxCollider2D(_size=[50,10]) cc.RigidBody2D(_type=0)');
    bindings.push('#'+n+' Region  '+script+'(stoneParent=[#'+a+'])','#'+a+' Drop  Rain(stoneCount=16)');
    extras.push({name:'[模块] '+script+'.js',text:i===count-1?
      'u.checkStoneNum=function(){let n=this.stoneArr.length;n<=4&&!this.isGameOver&&events.dispatch(e.GAME_OVER)}':
      'u.checkStoneNum=function(){this.updateMenTilt(this.stoneArr.length)};'+
      'u.updateMenTilt=function(n){let k=(this.totalStones-n)/this.totalStones*100,k=Math.floor(k/25);'+
      'var a=Math.pow(Math.abs(this.tiltLevels),1)*-15,a=Math.max(a,-30);-30===a&&ctrl.turn'+(i+1)+'()}'});
  }
  bindings.push('#2 Stage  Flow('+controllers.join(' ')+')','#2 Stage  Clock');
  code+='g.getGridOriginLocal=function(){let p=this.gridBg.worldPosition,w=this.GRID_WIDTH*this.CELL_SIZE/2,'+
    'h=this.GRID_HEIGHT*this.CELL_SIZE/2;return v(p.x-w+this.CELL_SIZE/2,p.y-h+this.CELL_SIZE/2)};'+
    'g.gridToLocal=function(x,y){return v(p.x+x*this.CELL_SIZE,p.y+y*this.CELL_SIZE)};'+
    'g.onTouchMove=function(t){this.move(t)};g.onTouchEnd=function(){this.mergeItems(a,b,b.gridX,b.gridY)};'+
    'g.onTouchStart=function(){t.isMaxLevel?(this.removeItem(t),this.tryAutoMergeAdjacent()):this.pick(t)};'+
    'g.mergeItems=function(a,b){b.getMergedData();this.removeItem(a);this.tryAutoMergeAdjacent(b)};'+
    'g.removeItem=function(x){this.collapseAllColumns()};g.collapseAllColumns=function(){this.collapseColumn(i)};'+
    'g.collapseColumn=function(x){for(var y=0;y<this.GRID_HEIGHT;y++){let a=this.getItemAtGrid(x,y);if(a)v.push(a)}'+
    'v.forEach(function(a,i){g.setItemAtGrid(x,i,a)})};'+
    'g.tryAutoMergeAdjacent=function(t){let p=this.findAnyAdjacentMergePair(t);if(p)this.mergeItems(p.a,p.b,p.b.gridX,p.b.gridY)};'+
    'g.findAnyAdjacentMergePair=function(t){let around=[{dx:1,dy:0},{dx:-1,dy:0},{dx:0,dy:1},{dx:0,dy:-1}],'+
    'scan=[{dx:1,dy:0},{dx:0,dy:1}];for(let x=0;x<this.GRID_WIDTH;x++)for(let y=0;y<this.GRID_HEIGHT;y++)if(t.canMergeWith(b))return{a:t,b:b}};';
  let header='';
  if(guide){
    const [from,to]=guide;
    const point=([c,r])=>[.5+(c-(cols-1)/2)*cell/400,.5-(-100+(r-(rows-1)/2)*cell)/800];
    const [x,y]=point(from),[toX,toY]=point(to);
    code+='g.showHint=function(){let a=this.getItemAtGrid('+from+'),b=this.getItemAtGrid('+to+');return a.canMergeWith(b)};';
    header='静态推测的首次试玩动作 '+JSON.stringify({type:'drag',confidence:'static',x,y,toX,toY});
  }
  tables.push('绑定模块的依赖 Token.maxRank 长度 '+limits.length,JSON.stringify(limits));
  return [
    {name:'[S] 场景坐标与精灵',text:scene.join('\n')},
    {name:'[S] 关卡表与初始化数组',text:tables.join('\n')},
    {name:'[S] 节点绑定和脚本配置',text:bindings.join('\n')},
    {name:'[S] 脚本参数与赋值',text:'场景绑定 Grid  CELL_SIZE='+cell},
    {name:'[S] Cocos 场景与逻辑索引',text:header},
    {name:'[模块] Flow.js',text:'f.gameLevel=1'},
    {name:'[模块] Clock.js',text:'f.curHp=18;f.totalHp=18;'+
      'f.update=function(t){this.nextBar.active&&this.tick(t);if(this.isGameStart){this.curHp-=t;this.curHp<=0&&this.gameOver()}};'+
      'f.tick=function(t){this.curHp-=t;this.curHp<=0&&this.gameOver()};'+transitions.join(';')},
    {name:'[模块] Token.js',text:'p.maxRank='+JSON.stringify(limits)+';'+
      'p.setData=function(t,r){if(r===this.maxRank[t])this.isMaxLevel=true};'+
      'p.canMergeWith=function(x){return this.type===x.type&&this.level===x.level&&!this.isMaxLevel};'+
      'p.getMergedData=function(){return{type:this.type,level:this.level+1}}'},
    {name:'[模块] Grid.ts',text:code},...extras
  ];
}
const fullTable=[[[0,3],[1,3]],[[2,3],[3,3]]];
const multi=options=>fixture({count:2,table:fullTable,guide:null,...options});

// Replay from the original row-major tables, without importing solver helpers.
// In particular, locate the independent preferred neighbour after a same-column
// move and check every intermediate automatic receiver before comparing rows.
function verifyBoards(result){
  let board,current;
  for(const [i,s] of result.steps.entries()){
    if(current!==s.level){
      current=s.level;
      board=structuredClone(result.levels[current].table);
    }
    const cell=([x,y])=>board[y]?.[x];
    const find=(from,dirs)=>{
      const t=cell(from);
      if(!t || t[1]===result.maxLevels[t[0]])return;
      for(const [dx,dy] of dirs){
        const to=[from[0]+dx,from[1]+dy],u=cell(to);
        if(t[0]===u?.[0] && t[1]===u[1])return {from,to};
      }
    };
    const next=receiver=>{
      const a=receiver && find(receiver,result.rule.preferred);
      if(a)return a;
      for(let x=0;x<board[0].length;x++)for(let y=0;y<board.length;y++){
        const b=find([x,y],result.rule.scan);
        if(b)return b;
      }
    };
    function apply({from,to,tile}){
      const [x,y]=from;
      assert.deepEqual(cell(from),tile);
      if(to){
        assert.notDeepEqual(from,to);
        assert.deepEqual(cell(to),tile);
        assert.ok(tile[1]<result.maxLevels[tile[0]]);
        cell(to)[1]++;
      }else assert.equal(tile[1],result.maxLevels[tile[0]]);
      for(let j=y;j<board.length;j++)board[j][x]=board[j+1]?.[x]??null;
      return to && [to[0],to[1]-(x===to[0] && y<to[1]?1:0)];
    }
    assert.equal(s.action,i);
    assert.equal(s.automatic,s.cascade.length);
    assert.equal(s.removed,s.automatic+1);
    let receiver=apply(s);
    for(const link of s.cascade){
      assert.deepEqual(next(receiver),{from:link.from,to:link.to});
      receiver=apply(link);
      assert.deepEqual(receiver,link.receiver);
    }
    assert.equal(next(receiver),undefined);
    assert.deepEqual(s.board,board);
    assert.deepEqual(s.heights,board[0].map((_,x)=>board.filter(r=>r[x]).length));
    assert.equal(s.remaining,board.flat().filter(Boolean).length);
    if(result.actions[i+1])assert.ok(result.actions[i+1].atMs>=s.predictedReadyMs);
  }
}
function verifyPlan(r){
  assert.equal(r.plannedOnly,true);
  assert.deepEqual(routes.normalize(r.candidates),r.candidates);
  for(const row of r.candidates){
    assert.ok(routes.plan(row).steps.length);
    assert.ok(row.snapshots.length<=12);
    for(const t of row.snapshots)for(const a of row.actions)
      assert.ok(t<=a.atMs-350 || t>=a.atMs+(a.durationMs||110));
  }
  verifyBoards(r);
}
test('引导拖动触发优先连锁，满级点击后下落，返回每手完整棋盘',()=>{
  const sections=fixture(),before=structuredClone(sections),r=solveMerge(sections);
  assert.equal(r.supported,true,r.reason);
  assert.equal(r.stopped,'no-match');
  assert.deepEqual(r.actions.map(a=>a.type),['drag','tap']);
  assert.deepEqual(r.steps[0].board,[[[1,1],[0,3],[3,1]],[null,[2,2],null]]);
  assert.deepEqual(r.steps[1].board,[[[1,1],[2,2],[3,1]],[null,null,null]]);
  assert.equal(r.steps[0].cascade.length,1);
  assert.deepEqual(r.steps[0].cascade[0].from,[2,0]);
  assert.deepEqual(r.steps[0].cascade[0].to,[1,0]);
  assert.equal(r.route.readyMs,5200);
  assert.equal(r.route.goal,'progress');
  assert.equal(r.candidates[1].timeoutMs,18000);
  assert.deepEqual(sections,before);
  assert.deepEqual(solveMerge(sections),r);
  verifyPlan(r);
});
test('同列向上拖动后接收者下移，第二次合并仍以新位置为准',()=>{
  const table=[[[0,1],[1,1]],[[0,1],[2,1]],[[0,2],[3,1]]];
  const r=solveMerge(fixture({table,guide:[[0,0],[0,1]]}),{maxSteps:1});
  assert.equal(r.stopped,'step-limit');
  assert.deepEqual(r.steps[0].cascade,[{from:[0,0],to:[0,1],tile:[0,2],receiver:[0,0]}]);
  verifyPlan(r);
});
test('三个不同激活根节点串联，累积位移和倒计时独立恢复',()=>{
  const r=solveMerge(multi({count:3}),{linkLevels:true});
  assert.equal(r.route?.goal,'win',r.reason);
  assert.deepEqual(r.levels.map(l=>l.shiftX),[0,-400,-800]);
  assert.deepEqual(r.stages.map(s=>s.level),[0,1,2]);
  assert.equal(r.signals.transitions[1].conservativeTimerMs,9000);
  for(let i=1;i<r.stages.length;i++){
    const a=r.stages[i-1].throughMs,b=r.stages[i].fromMs;
    assert.ok(b-a>=1200);
    assert.ok(r.route.snapshots.some(t=>t>a && t<b));
  }
  assert.ok(r.route.untilMs-r.stages.at(-1).throughMs>=4200);
  verifyPlan(r);
});
test('挡板换边后可直落列与求解顺序一起改变，入口不固定在右侧',()=>{
  for(const wall of [-25,25]){
    const r=solveMerge(multi({wall}),{linkLevels:true});
    const col=wall<0?1:0;
    assert.deepEqual(r.stages[1].columns,[col]);
    assert.ok(r.steps.filter(s=>s.level===1).every(s=>s.from[0]===col));
    assert.equal(r.stages.at(-1).remaining,2);
    verifyPlan(r);
  }
});
