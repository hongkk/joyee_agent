'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {once}=require('node:events');
const {openBrowser}=require('./browser.cjs');
const scratch=path.resolve(__dirname,'../.local/params');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'levels-'));
process.env.PLAYCRAFT_HOME=home;
const p=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const app=createStudio({demo:false});
const report={checks:[],errors:[],external:[],rejections:[]};
const step=name=>{console.log('✓',name);report.checks.push(name);};
let browser,page;
function fixture() {
  const db=p.initialize(),project=p.makeProject('原生关卡数据','starter');
  db.projects.push(project);p.jsonWrite(p.stateFile,db);
  const root=p.dirOf(project.id),read=file=>fs.readFileSync(path.join(root,file),'utf8');
  const put=(file,data)=>{
    const dest=path.join(root,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,typeof data==='string'?data:JSON.stringify(data,null,2));
  };
  const schema=(id,properties)=>{const file='src/data/'+id+'.schema.json';put(file,{type:'object',properties});return file;};
  const yaml='src/data/route.yml',csv='src/data/goods.csv',ts='assets/scripts/data/Balance.ts';
  put(yaml,'# 世界地图\r\ntitle: 湖畔 # 地区名称\r\nlimit: 12\r\n');
  put(csv,'id,label,price\r\na,苹果,7\r\nb,"蜂蜜,罐装",15\r\n');
  put(ts,'// 这一段应当保留\nthrow new Error("must never run");\n'+
    'export const BALANCE = { palette: 0xff, settings: { bonus: 2, enabled: true } } as const;\n');
  const local=(type,fields)=>{
    const module='src/data/'+type+'.provider.json';
    put(module,{protocolVersion:1,kind:'level-data',format:type,...fields});return {module};
  };
  const data={
    area:{path:yaml,format:'yaml',schema:schema('area',{title:{type:'string'},limit:{type:'integer',minimum:1}})},
    shop:{path:csv,provider:local('csv',{rows:'goods',columns:{id:'string',label:'string',price:'integer'}}),
      schema:schema('shop',{goods:{type:'array',items:{type:'object',properties:{id:{type:'string'},
        label:{type:'string'},price:{type:'integer',minimum:0}}}}})},
    rules:{path:ts,provider:local('typescript',{root:['settings'],constant:'BALANCE'}),
      schema:schema('rules',{bonus:{type:'integer',minimum:0},enabled:{type:'boolean'}})},
  };
  const definition={protocolVersion:1,editorId:'demo-levels',dataContractVersion:1,
    documents:data,collections:{goods:{documentId:'shop',segments:[{field:'goods'}],idField:'id'}},
    selections:{item:{collection:'goods',mode:'single'}},bindings:{},commands:{},
    labels:{zh:{title:'地区名称',limit:'挑战时长',label:'商品名',price:'价格',bonus:'积分奖励',enabled:'启用奖励',
      area:'场景配置 · YAML',shop:'商店 · CSV',rules:'游戏平衡 · TypeScript'}},
    view:{id:'main',component:'stack@1',children:[]}};
  for (const [doc,fields] of Object.entries({area:['title','limit'],shop:['label','price'],rules:['bonus','enabled']})) {
    if (doc==='shop') definition.view.children.push({id:'goods',component:'collection@1',props:{collection:'goods',selection:'item',labelField:'label'}});
    definition.view.children.push({id:'view_'+doc,component:'inspector@1',props:{titleKey:doc,fields:fields.map(field=>{
      const segments=doc==='shop'?[{field:'goods'},{item:{key:'id',selection:'item'}},{field}]:[{field}];
      definition.bindings[field]={documentId:doc,segments};definition.commands['set_'+field]={operation:'field.set',target:field};
      return {binding:field,command:'set_'+field,titleKey:field};
    })}});
  }
  put('src/level-editor.json',definition);
  put('src/custom/provider.js','throw new Error("arbitrary project code is not allowed");');
  const custom=structuredClone(definition);
  custom.documents.area.provider={module:'src/custom/provider.js'};delete custom.documents.area.format;
  put('src/unsupported/level-editor.json',custom);
  const objectFile='src/stage/objects.json5';
  put('src/assets/pyramid.obj','o Pyramid\nv 0 1 0\nv -1 -1 1\nv 1 -1 1\nv 0 -1 -1\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n');
  const axes=['x','y','z','rotationX','rotationY','rotationZ','scaleX','scaleY','scaleZ'];
  const actor=(id,label,x,y,z,asset='')=>({id,label,x,y,z,asset,rotationX:0,rotationY:0,rotationZ:0,scaleX:1,scaleY:1,scaleZ:1});
  put(objectFile,{objects:[actor('a','金字塔',5,3,5,'src/assets/pyramid.obj'),actor('b','方块',2,3,5)]});
  const props=Object.fromEntries(axes.map(k=>[k,{type:'number'}]));
  const rule=schema('objects',{objects:{type:'array',items:{type:'object',properties:{
    id:{type:'string'},label:{type:'string'},asset:{type:'string'},...props}}}});
  const bind=Object.fromEntries(axes.map(k=>[k,k]));
  const bindings=Object.fromEntries([...axes,'asset'].map(key=>[key,{documentId:'scene',
    segments:[{field:'objects'},{item:{key:'id',selection:'actor'}},{field:key}]}]));
  put('src/stage/level-editor.json',{protocolVersion:1,editorId:'scene-editor',dataContractVersion:1,
    documents:{scene:{path:objectFile,schema:rule}},
    collections:{objects:{documentId:'scene',segments:[{field:'objects'}],idField:'id'}},
    selections:{actor:{collection:'objects',mode:'single'}},bindings,commands:{move:{operation:'object.transform',bindings:bind}},
    view:{id:'world',component:'objects3d@1',props:{collection:'objects',selection:'actor',labelField:'label',
      width:10,height:6,depth:10,plane:'xy',step:.5},bind:{...bind,asset:'asset'},actions:{transform:'move'}}});
  const mapFile='src/routes/map.json';
  put(mapFile,{nodes:[{id:'a',name:'港口',shape:'box',x:64,y:48},{id:'b',name:'营地',shape:'gem',x:188,y:120},
    {id:'c',name:'山峰',shape:'peak',x:290,y:52}],links:[]});
  const mapRule=schema('nodes',{nodes:{type:'array',items:{type:'object',properties:{
    id:{type:'string'},name:{type:'string'},shape:{type:'string'},x:{type:'integer'},y:{type:'integer'}}}},
    links:{type:'array',items:{type:'object'}}});
  const point=key=>({documentId:'map',segments:[{field:'nodes'},{item:{key:'id',selection:'current'}},{field:key}]});
  const common={collection:'nodes',selection:'current',labelField:'name',width:380,height:172};
  put('src/routes/level-editor.json',{protocolVersion:1,editorId:'map-editor',dataContractVersion:1,
    documents:{map:{path:mapFile,schema:mapRule}},collections:{nodes:{documentId:'map',segments:[{field:'nodes'}],idField:'id'}},
    selections:{current:{collection:'nodes',mode:'single'}},
    bindings:{x:point('x'),y:point('y'),links:{documentId:'map',segments:[{field:'links'}]}},
    commands:{position:{operation:'object.transform',bindings:{x:'x',y:'y'}},
      route:{operation:'path.edit',collection:'nodes',selection:'current',xField:'x',yField:'y',edges:'links',
        edgeIdField:'edge',fromField:'from',toField:'to',directed:true,acyclic:true,deletePolicy:'cascade'}},
    view:{id:'tools',component:'stack@1',children:[
      {id:'route',component:'paths2d@1',props:{...common,defaultEdge:{duration:5}},actions:{edit:'route'}},
      {id:'image',component:'objects2d@1',props:{...common,shapeVariants:{field:'shape',values:{
        box:{kind:'rect',width:38,height:22,color:'#60a5fa'},gem:{kind:'diamond',width:30,height:36,color:'#fbbf24'},
        peak:{kind:'polygon',points:[[-16,12],[0,-16],[16,12]],color:'#2dd4bf'}}}},bind:{x:'x',y:'y'},actions:{transform:'position'}},
    ]}});
  return {root,project,put,read,yaml,csv,ts};
}
async function run() {
  const f=fixture();
  console.log('Evidence',home);
  await once(app.listen(0,'127.0.0.1'),'listening');
  const base='http://127.0.0.1:'+app.address().port;
  browser=await openBrowser();
  page=await browser.newPage({viewport:{width:1750,height:1050},locale:'zh-CN',acceptDownloads:true});
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>{report.errors.push(e.message);console.error(e.message);});
  page.on('response',r=>{
    const url=new URL(r.url());
    if(r.status()>=400)report.rejections.push([r.status(),url.pathname.split('/').slice(-2).join('/')]);
  });
  await page.route('**/*',r=>{
    const url=r.request().url();
    if (url.startsWith(base+'/')||url.startsWith('blob:')||url.startsWith('data:'))return r.continue();
    report.external.push('blocked-external');return r.abort();
  });
  const panel=page.locator('#tool-content .pc-params.pp-panel');
  const act=key=>panel.locator('[data-act="'+key+'"]').first().click();
  const shot=name=>page.locator('#inspector').screenshot({path:path.join(home,name+'.png')});
  const field=name=>panel.locator('[data-binding="'+name+'"]');
  const ready=()=>panel.locator('xpath=self::*[@aria-busy="true"]').waitFor({state:'detached'});
  const input=async(name,value)=>{
    const control=field(name);
    await control.fill(String(value));await control.press('Tab');await ready();
    assert.equal(await field(name).inputValue(),String(value));
  };
  await page.goto(base+'/agent?workspace='+f.project.id+'&view=levels');
  await field('title').waitFor();
  assert.equal(await field('title').inputValue(),'湖畔');
  await panel.locator('.pp-data summary').click();
  assert.equal(await panel.locator('.pp-data-file').count(),3);
  await shot('sources');
  await panel.locator('[data-selection=item]').selectOption('1');await ready();
  assert.equal(await field('label').inputValue(),'蜂蜜,罐装');
  step('同一原生声明绑定 YAML、CSV 与 TypeScript，核对来源、规则与行选择');
  const original=p.snapshot(f.root);
  await input('title','池塘');await input('bonus',7);await input('price',16);
  await act('undo');await ready();assert.equal(await field('price').inputValue(),'15');
  await act('redo');await ready();assert.equal(await field('price').inputValue(),'16');
  await act('verify');await ready();
  assert.match(await panel.locator('.pp-notice').innerText(),/通过/);
  assert.equal(p.snapshot(f.root),original);
  await shot('pending');
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/params/levels/transaction')),act('save')]);
  const saved=await response.json();assert.ok(response.ok(),saved.error);
  assert.equal(saved.changed.length,3);assert.ok(saved.checkpoint.id);await ready();
  assert.match(f.read(f.yaml),/^# 世界地图\r\ntitle: 池塘 # 地区名称/);
  assert.match(f.read(f.csv),/b,"蜂蜜,罐装",16\r\n/);
  assert.match(f.read(f.ts),/0xff, settings: \{ bonus: 7/);
  assert.match(f.read(f.ts),/throw new Error\("must never run"\)/);
  await page.reload();await field('bonus').waitFor();assert.equal(await field('bonus').inputValue(),'7');
  await shot('saved');
  step('多文档草稿、校验、撤销重做、单检查点提交、刷新与保留无关代码');
  const upload=async(name,content)=>{
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),act('import')]);
    await picker.setFiles({name,mimeType:'application/yaml',buffer:Buffer.from(content)});
  };
  await upload('world.yaml','cells: [[0,1],[1,0]]\ngoal: 12\nturns: 2');
  const form=page.locator('.pp-dialog form');
  await form.locator('input[maxlength]').fill('yml_level');await form.locator('button[type=submit]').click();await ready();
  await panel.locator('[data-row]').first().waitFor();
  assert.equal(await panel.locator('[data-level]').inputValue(),'theme:yml_level');
  assert.deepEqual(JSON.parse(f.read('src/theme/default/levels/yml_level.json')).cells,[[0,1],[1,0]]);
  await shot('imported');
  step('浏览器导入 YAML 并另存为 Devkit 主题 JSON 棋盘');
  const goScene=key=>panel.locator('[data-level]').selectOption('editor:src/'+key+'/level-editor.json');
  await goScene('stage');await ready();
  const scene=panel.locator('.pp-scene-stage'),surface=scene.locator('canvas');
  const value=axis=>panel.locator('[data-coordinate="'+axis+'"]');
  await scene.locator('.pp-scene-status').filter({hasText:'已读取 1 个模型'}).waitFor();
  await scene.getByRole('button',{name:'XY',exact:true}).click();
  await page.waitForTimeout(200);
  await shot('scene');
  const box=await surface.boundingBox();
  const arrow=await page.evaluate(async png=>{
    const bitmap=await createImageBitmap(new Blob([new Uint8Array(png)],{type:'image/png'}));
    const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
    const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    let x=0,y=0,hits=0;
    for(let row=Math.floor(c.height/2)-6;row<c.height/2+6;row++) for(let col=Math.ceil(c.width/2)+6;col<c.width;col++){
      const i=(row*c.width+col)*4;
      if(pixels[i]>180 && pixels[i]>pixels[i+1]+80 && pixels[i]>pixels[i+2]+65) {x+=col;y+=row;hits++;}
    }
    return hits?{x:x/hits,y:y/hits,hits}:null;
  },Array.from(await surface.screenshot()));
  assert.ok(arrow,'未识别 X 轴箭头');
  const px=box.x+arrow.x,py=box.y+arrow.y;
  await page.mouse.move(px,py,{steps:6});await page.mouse.down();
  await page.mouse.move(px+46,py,{steps:12});await page.mouse.up();await ready();
  const moved=Number(await value('x').inputValue());
  report.scene={initialX:5,movedX:moved,matchedAxisPixels:arrow.hits};
  assert.ok(moved>5 && moved*2===Math.round(moved*2),JSON.stringify(report.scene));
  await shot('moved');
  await act('undo');await ready();assert.equal(await value('x').inputValue(),'5');
  await act('redo');await ready();assert.equal(await value('x').inputValue(),String(moved));
  await panel.locator('[data-selection=actor]').selectOption('1');await ready();
  assert.equal(await value('x').inputValue(),'2');
  await scene.locator('[data-mode=rotate]').click();
  await value('rotationY').fill('30');await value('rotationY').press('Tab');await ready();
  await value('scaleX').fill('1.5');await value('scaleX').press('Tab');await ready();
  await act('save');await ready();
  const objects=JSON.parse(f.read('src/stage/objects.json5')).objects;
  assert.equal(objects[0].x,moved);assert.equal(objects[1].x,2);
  assert.equal(objects[1].rotationY,30);assert.equal(objects[1].scaleX,1.5);
  step('三维视图读取 OBJ，拖动 X 轴、步长吸附、撤销、切换对象与变换落盘');
  await goScene('routes');await ready();
  const routes=panel.locator('[data-objects=route]'),image=panel.locator('[data-objects=image]');
  await routes.locator('[data-edge-target]').selectOption('1');
  await act('edge-connect');await ready();
  assert.equal(await routes.locator('[data-edge]').count(),1);
  await routes.locator('[data-selection=current]').selectOption('1');await ready();
  await routes.locator('[data-edge-target]').selectOption('0');
  await act('edge-connect');await ready();
  assert.match(await panel.locator('.pp-notice').innerText(),/闭环|cycle/);
  assert.equal(await routes.locator('[data-edge]').count(),1);
  await routes.locator('[data-edge-target]').selectOption('2');
  await act('edge-connect');await ready();
  assert.equal(await image.locator('rect').count(),1);
  assert.equal(await image.locator('polygon').count(),2);
  await shot('routes');
  await routes.locator('[data-edge-pick]').selectOption('0');
  await act('edge-disconnect');await ready();
  await act('node-delete');await ready();
  assert.equal(await routes.locator('[data-edge]').count(),0);
  await act('undo');await ready();
  assert.equal(await routes.locator('[data-edge]').count(),1);
  await act('save');await ready();
  const links=JSON.parse(f.read('src/routes/map.json')).links;
  assert.equal(links.length,1);assert.equal(links[0].from,'b');assert.equal(links[0].to,'c');assert.equal(links[0].duration,5);
  step('二维对象形状、连接终点、防成环、断开、级联删除和撤销后保存');
  await panel.locator('[data-level]').selectOption('editor:src/unsupported/level-editor.json');await ready();
  assert.match(await panel.innerText(),/可执行的数据提供器/);
  await shot('unsupported');
  await panel.locator('[data-level]').selectOption('editor:src/level-editor.json');await ready();
  await input('title','草稿区');
  f.put(f.yaml,'title: 外部修改\nlimit: 42\n');
  await act('save');await ready();
  assert.match(await panel.locator('.pp-notice').innerText(),/源文件已更新/);
  assert.equal(f.read(f.yaml),'title: 外部修改\nlimit: 42\n');
  await shot('conflict');
  step('拒绝运行工程脚本，外部文件更新时返回 409 并保留新值');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
  assert.deepEqual(report.rejections,[[400,'levels/verify'],[409,'levels/transaction']]);
}
run().catch(async err=>{
  report.failure=err.message;process.exitCode=1;console.error(err);
  if (page) {
    console.log((await page.locator('#inspector').innerText().catch(()=>'' )).slice(0,420));
    await page.screenshot({path:path.join(home,'failed.png')}).catch(()=>{});
  }
}).finally(async()=>{
  fs.writeFileSync(path.join(home,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();app.stop();
});
