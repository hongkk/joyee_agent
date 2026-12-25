'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
const {kit}=require('../server/replica-physics-kit.cjs');

// Compile the local, shipped TypeScript in memory. No Creator, browser or project needed.
const helper=kit();
const file=path.resolve(__dirname,'../templates/helpers/DiscWorld.ts');
const program=ts.createProgram([file],{strict:true,skipLibCheck:true,noEmitOnError:true,
  target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,types:[],lib:['lib.es2017.d.ts']});
let code='';
const result=program.emit(undefined,(_,text)=>{code=text;});
assert.equal(program.getSourceFile(file).text,helper.source);
assert.equal(result.emitSkipped,false,result.diagnostics.map(d=>ts.flattenDiagnosticMessageText(d.messageText,'\n')).join('\n'));
const api={};
vm.runInNewContext(code,{exports:api},{filename:'DiscWorld.js'});
const {DiscWorld}=api;
const close=(actual,expected,tol=1e-7)=>assert.ok(Math.abs(actual-expected)<=tol,actual+' vs '+expected);

test('kit returns only the standalone, typed template and a callable API description',()=>{
  assert.deepEqual(kit(),helper);
  assert.equal(helper.file,'DiscWorld');
  assert.equal(helper.module,'./DiscWorld');
  assert.equal(helper.path,'assets/scripts/game/DiscWorld.ts');
  assert.equal(helper.source,fs.readFileSync(file,'utf8'));
  assert.doesNotMatch(code,/\brequire\s*\(|\beval\s*\(/);
  for(const name of ['disc','segment','contour','top','count','update']) {
    assert.equal(typeof DiscWorld.prototype[name],'function');
    assert.ok(helper.description.includes('w.'+name+'('));
  }
});

test('fixed ticks preserve remainder, ignore invalid time and drop excess backlog',()=>{
  const w=new DiscWorld({step:0.01,maxSubSteps:3,gravityY:-10});
  const d=w.disc(0,0,1,{vx:2});
  const callbacks=[];
  for(const dt of [0,-1,Infinity,NaN,0.004]) assert.equal(w.update(dt),0);
  assert.equal(w.update(0.006,h=>callbacks.push([h,d.x])),1);
  assert.equal(w.update(0.105,h=>callbacks.push([h,d.x])),3);
  assert.equal(w.update(0.005),1);
  assert.deepEqual(callbacks,[[0.01,0.02],[0.01,0.04],[0.01,0.06],[0.01,0.08]]);
  close(d.x,0.1); close(d.vy,-0.5); assert.ok(d.y<0);
  assert.throws(()=>new DiscWorld({step:0}),/positive/);
  assert.throws(()=>w.disc(0,0,0),/positive/);
  assert.throws(()=>w.disc(0,0,1,{mass:0}),/positive/);
});

test('elastic impact preserves momentum, with default area weighting and optional mass',()=>{
  for(const mass of [undefined,8]){
    const w=new DiscWorld({gravityY:0,step:0.01});
    const a=w.disc(0,0,1,{vx:5,restitution:1});
    const b=w.disc(3,0,2,{mass,restitution:1});
    w.update(w.step);
    close(a.mass,1); close(b.mass,mass??4); close(b.x-a.x,3);
    close(a.vx+b.vx*b.mass,5);
    close(a.vx*a.vx+b.vx*b.vx*b.mass,25);
    assert.ok(a.vx<0&&b.vx>0);
  }
});

test('thin walls, moving edges, round endpoints and coincident discs stay separated',()=>{
  const w=new DiscWorld({gravityY:0,step:0.01});
  w.segment(0,-8,0,8);
  const d=w.disc(-3,0,1,{vx:1e6});
  const e=w.disc(0,8.5,1);
  const a=w.disc(6,0,1), b=w.disc(6,0,1);
  w.update(w.step);
  close(d.x,-1); close(d.vx,0); close(e.y,9);
  close(Math.hypot(a.x-b.x,a.y-b.y),2);
  const mover=w.segment(-6,-2,-6,2).move(4,0);
  d.x=-4;
  w.update(w.step);
  assert.ok(d.x>=mover.ax+d.r-1e-7);
  assert.ok(d.vx>0);
});

test('open and closed contours handle slopes, rounded segments and inactive barriers',()=>{
  const w=new DiscWorld({gravityY:-10,step:0.01});
  assert.equal(w.contour([]).length,0);
  assert.equal(w.contour([[0,0],[2,1],[4,1]],true).length,3);
  const [slope]=w.contour([[-30,0],[-10,10]],false,0.5);
  const d=w.disc(-20,6.5,1,{friction:0});
  for(let i=0;i<50;i++) w.update(w.step);
  assert.ok(d.x<-20&&d.vx<0);
  close((d.y-0.5*(d.x+30))/Math.hypot(1,0.5),1.5);
  slope.enabled=false;
  for(let i=0;i<100;i++) w.update(w.step);
  assert.ok(d.y<1);
});

test('a translating top supports a resting stack and a rotating edge imparts motion',()=>{
  const w=new DiscWorld({step:0.01,gravityY:-20,iterations:8});
  const ground=w.top(0,1,8);
  const a=w.disc(0,2,1), b=w.disc(0,4,1);
  for(let i=0;i<100;i++) w.update(w.step, h=>ground.move(0,-h));
  w.update(w.step);
  close(ground.ay,0); close(a.y,1,0.01); close(b.y,3,0.01);
  const t=new DiscWorld({gravityY:0,step:0.01});
  const edge=t.segment(0,0,4,0), d=t.disc(2,0.5,0.5);
  edge.rotate(0,0,Math.PI/12);
  t.update(t.step);
  close(Math.hypot(edge.bx,edge.by),4);
  assert.ok(d.y>0.9&&d.vy>0&&d.x<2);
  edge.set(0,0,4,0); close(edge.by,0);
});

test('rectangles count centers inclusively and predicates see enabled discs only',()=>{
  const w=new DiscWorld({gravityY:0});
  const d=w.disc(1,1,0.2);
  w.disc(-1,-1,0.2); w.disc(1.01,0,0.2);
  assert.equal(w.count(0,0,2,2),2);
  d.enabled=false;
  assert.equal(w.count(0,0,2,2),1);
  assert.equal(w.count(a=>a.x>0),1);
  assert.equal(w.count(()=>true),2);
});

test('fixed-step movers follow the same trajectory across different render frame rates',()=>{
  function trajectory(group){
    const w=new DiscWorld({step:0.01,gravityY:-20}), surface=w.top(0,0,10);
    const d=w.disc(0,1,1), history=[];
    for(let i=0;i<24/group;i++) w.update(w.step*group,h=>{
      surface.move(0,h);
      history.push([d.y,d.vy]);
    });
    return history;
  }
  const one=trajectory(1);
  for(const group of [2,3,4,6]) assert.deepEqual(trajectory(group),one);
  const w=new DiscWorld({step:0.01,gravityY:0});
  const surface=w.top(0,0,10), d=w.disc(0,1,1);
  surface.move(0,0.06);
  w.update(0.06);
  close(d.y,1.06); close(d.vy,1);
});
