'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {once}=require('node:events');
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {zipSync,unzipSync}=require('fflate');

const scratch=path.resolve(__dirname,'../.local/editor');
fs.mkdirSync(scratch,{recursive:true});
const home=fs.mkdtempSync(path.join(scratch,'import-'));
process.env.PLAYCRAFT_HOME=home;
const P=require('../server/project.cjs');
const {createStudio}=require('../server/index.cjs');
const {handle}=require('../server/importer.cjs');
let app,site,source,sourceBase,archive,route;
const entry='assets/scripts/game/GameRoot.ts';
const theme='src/theme/default/theme.data.json5';
const config='builds.config.js';
const dataFile='assets/resources/公告/欢迎.txt';
const tracker=path.join(home,'must-not-run');
const tamper='require("node:fs").writeFileSync('+JSON.stringify(tracker)+',"unexpected");';
const pack=entries=>Buffer.from(zipSync(entries,{level:3}));
const base64=entries=>pack(entries).toString('base64');
const read=(project,leaf)=>fs.readFileSync(path.join(P.dirOf(project.id),leaf),'utf8');
const bytes=x=>Buffer.from(x);
async function post(pathname,body,status=201) {
  const response=await fetch(site+pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.equal(response.status,status,pathname+' '+(data.error||''));
  return data;
}
function current(){
  return JSON.parse(fs.readFileSync(P.stateFile,'utf8'));
}
before(async()=>{
  assert.equal(P.home,home);
  app=createStudio({demo:false}).listen(0,'127.0.0.1');
  await once(app,'listening');site='http://127.0.0.1:'+app.address().port;
  source=(await post('/api/projects',{name:'可信工程',kind:'jelly',build:false})).project;
  sourceBase=P.dirOf(source.id);
  route='/api/projects/'+source.id+'/importer/';
  fs.appendFileSync(path.join(sourceBase,entry),'\n// 独立工程测试\n');
  fs.writeFileSync(path.join(sourceBase,theme),'{ name:"测试主题", gameplay:{difficulty: 4} }');
  fs.writeFileSync(path.join(sourceBase,config),tamper);
  fs.writeFileSync(path.join(sourceBase,'scripts/dev-preview.js'),tamper);
  fs.mkdirSync(path.dirname(path.join(sourceBase,dataFile)),{recursive:true});
  fs.writeFileSync(path.join(sourceBase,dataFile),'hello');
  const pkg=P.readJSON(path.join(sourceBase,'package.json'));
  pkg.scripts.build='custom-build-that-must-never-run';
  P.jsonWrite(path.join(sourceBase,'package.json'),pkg);
  const response=await fetch(site+'/api/projects/'+source.id+'/source.zip');
  assert.equal(response.status,200);
  archive=Buffer.from(await response.arrayBuffer());
});
after(async()=>{
  if(app){const done=once(app,'close');app.stop();await done;}
  assert.equal(path.dirname(home),scratch);
  assert.match(path.basename(home),/^import-[a-zA-Z0-9_-]{6}$/);
  assert.equal(fs.lstatSync(home).isSymbolicLink(),false);
  fs.rmSync(home,{recursive:true,maxRetries:3});
});

test('P01 本机工程复制到标准模板，源码不共享，构建脚本与包配置保留标准版本',async()=>{
  const before=P.snapshot(sourceBase);
  const {project,imported,skipped}=await post(route+'clone',{name:'工程副本',fromProjectId:source.id});
  assert.notEqual(project.id,source.id);
  assert.equal(project.kind,'jelly');
  assert.equal(project.projectType,'internal');
  assert.equal(project.previewId,null);
  assert.equal(project.sourceHash,P.snapshot(project.directory));
  assert.equal(read(project,entry),read(source,entry));
  assert.equal(read(project,theme),read(source,theme));
  assert.equal(read(project,dataFile),'hello');
  for(const name of [entry,theme,dataFile])assert(imported.includes(name));
  for(const name of [config,'scripts/dev-preview.js','package.json'])assert(skipped.includes(name));
  assert.equal(read(project,config),fs.readFileSync(path.join(P.root,'templates/cocos',config),'utf8'));
  assert.equal(JSON.parse(read(project,'package.json')).scripts.build,'playable-scripts build');
  assert.notEqual(JSON.parse(read(project,'package.json')).uuid,JSON.parse(read(source,'package.json')).uuid);
  assert(!fs.existsSync(tracker));
  fs.appendFileSync(path.join(project.directory,entry),'// independent');
  assert.equal(P.snapshot(sourceBase),before);
  assert.equal(current().jobs.length,0);
});

test('P02 下载源码 ZIP 原样导入、持久化、无自动构建',async()=>{
  const {project}=await post(route+'zip',{name:'ZIP 还原',base64:archive.toString('base64')});
  assert.equal(project.projectType,'external');
  const clone=await post(route+'clone',{name:'外部项目副本',fromProjectId:project.id});
  assert.equal(clone.project.projectType,'external');
  assert.equal(current().projects.find(p=>p.id===clone.project.id).projectType,'external');
  assert.equal(read(project,entry),read(source,entry));
  assert.equal(read(project,theme),read(source,theme));
  assert.equal(read(project,dataFile),read(source,dataFile));
  assert(current().projects.some(p=>p.id===project.id));
  assert.equal(current().jobs.length,0);
  assert(!fs.existsSync(tracker));
});

test('保留经验证的资源溯源 JSON，过滤相邻模块并拒绝脚本与越界路径',async()=>{
  const src=unzipSync(archive);
  const name='src/art/inputs.json',script='src/art/inputs.js';
  src[name]=bytes(JSON.stringify({entries:[{name:'resource.png',sha256:'a'.repeat(64)}]}));
  src[script]=bytes(tamper);
  const {project,imported,skipped}=await post(route+'zip',{name:'保留资源来源',base64:base64(src)});
  assert(imported.includes(name));assert(skipped.includes(script));
  assert.equal(read(project,name),src[name].toString());
  assert(!fs.existsSync(path.join(project.directory,script)));
  for(const [i,text] of [tamper,'{"path":"../config.js"}','{"__proto__":{"bad":true}}'].entries()){
    src[name]=bytes(text);
    const response=await fetch(site+route+'zip',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({name:'非法溯源'+i,base64:base64(src)})});
    assert([400,415].includes(response.status),'无效配置应被拒绝');
  }
  assert(!fs.existsSync(tracker));
});

test('P03 单层包装目录与自定义主题入口生成，不执行附带的主题代码',async()=>{
  const src=unzipSync(archive);
  src['src/theme/index.ts']=bytes("export { default } from './winter';\n");
  src['src/theme/winter/index.ts']=bytes(tamper);
  src['src/theme/winter/theme.data.json5']=bytes('{name:"winter"}');
  src['src/theme/winter/assets/ice.png']=Buffer.from([1,2,3]);
  const wrapped=Object.fromEntries(Object.entries(src).map(([file,data])=>['my-project/'+file,data]));
  const {project}=await post(route+'zip',{name:'冬季主题',base64:base64(wrapped)});
  assert.match(read(project,'src/theme/index.ts'),/\.\/winter/);
  assert.match(read(project,'src/theme/winter/index.ts'),/themeData/);
  assert(!read(project,'src/theme/winter/index.ts').includes('unexpected'));
  assert.equal(read(project,'src/theme/winter/theme.data.json5'),'{name:"winter"}');
  assert(!fs.existsSync(tracker));
});

test('P04 不接受系统路径、URL、越权工程号、重名和错误请求方法',async()=>{
  const prior=current().projects.length;
  await post(route+'clone',{name:'系统路径',fromProjectId:sourceBase},404);
  await post(route+'clone',{name:'未知项目',fromProjectId:'ffffffffffff'},404);
  await post(route+'clone',{name:'工程副本',fromProjectId:source.id},409);
  await post(route+'zip',{name:'链接',url:'https://example.invalid/template.zip'},400);
  await post(route+'zip',{name:'路径',path:'file.zip'},400);
  await post(route+'zip',{name:'ZIP 错误',base64:'!' },400);
  assert.equal((await fetch(site+route+'clone')).status,405);
  assert.equal(current().projects.length,prior);
});

test('P05 拒绝缺少游戏入口、不兼容 Creator、无关项目、自动安装钩子和危险配置',async()=>{
  const src=unzipSync(archive),pkg=JSON.parse(Buffer.from(src['package.json']).toString('utf8'));
  const check=(name,files,status=400)=>post(route+'zip',{name,base64:base64(files)},status);
  await check('无入口',{'package.json':src['package.json']});
  await check('不兼容版本',{...src,'package.json':bytes(JSON.stringify({...pkg,creator:{version:'2.4.0'}}))});
  await check('无 SDK',{...src,'package.json':bytes(JSON.stringify({creator:{version:'3.8.6'}}))});
  await check('自动钩子',{...src,'package.json':bytes(JSON.stringify({...pkg,scripts:{postinstall:'refuse'}}))},415);
  await check('嵌套配置',{...src,'assets/scripts/game/package.json':bytes('{}')},415);
  await check('未知执行文件',{...src,'assets/resources/test.cmd':bytes('blocked')},415);
  await check('错误的主题入口',{...src,'src/theme/index.ts':bytes("export {default} from './../escape';")});
  await check('数据引用外部路径',{...src,[theme]:bytes('{asset:"../other.json"}')});
  await check('编辑器插件',{...src,'assets/scripts/game/plug.ts.meta':bytes('{"userData":{"isPlugin":true}}')},415);
  assert(!fs.existsSync(tracker));
});

test('P06 ZIP 文件路径、同名冲突、符号链接属性、加密与 CRC 校验',async()=>{
  const src=unzipSync(archive);
  const basic={'package.json':src['package.json'],[entry]:src[entry]};
  for(const file of ['../outside.txt','assets/../test','C:/file','/root','assets/.git/config','assets/.env','.npmrc','NUL','assets/out.']){
    await post(route+'zip',{name:'错误路径',base64:base64({...basic,[file]:bytes('x')})},400);
  }
  await post(route+'zip',{name:'同名',base64:base64({...basic,'assets/resources/A.txt':bytes('A'),'assets/resources/a.txt':bytes('B')})},409);
  const local=pack(basic),central=local.indexOf(Buffer.from([0x50,0x4b,1,2]));
  assert(central>0);
  const link=Buffer.from(local);link.writeUInt32LE(0xa1ff0000,central+38);
  await post(route+'zip',{name:'符号链接',base64:link.toString('base64')},415);
  const encrypted=Buffer.from(local);encrypted[central+8]|=1;
  await post(route+'zip',{name:'加密',base64:encrypted.toString('base64')},415);
  const crc=Buffer.from(local);crc[14]^=1;crc[central+16]^=1;
  await post(route+'zip',{name:'校验失败',base64:crc.toString('base64')},400);
  await post(route+'zip',{name:'截断',base64:local.subarray(0,-8).toString('base64')},400);
  assert(!fs.existsSync(path.join(home,'outside.txt')));
});

test('P07 ZIP 数量与单项大小上限在解压前校验',async()=>{
  const many=Object.fromEntries(Array.from({length:4097},(_,i)=>['assets/resources/f'+i,Buffer.alloc(0)]));
  await post(route+'zip',{name:'条目过多',base64:base64(many)},413);
  const size=pack({'package.json':Buffer.alloc(1200,120)});
  const central=size.indexOf(Buffer.from([0x50,0x4b,1,2]));
  size.writeUInt32LE(16*1024*1024+1,central+24);size.writeUInt32LE(16*1024*1024+1,22);
  await post(route+'zip',{name:'超限',base64:size.toString('base64')},413);
});

test('P08 用户工程忙时拒绝复制，持久化失败时仅清理本次新目录',async()=>{
  const data={projects:[source]};
  const mock={op:'clone',req:{method:'POST'},body:async()=>({name:'故障回滚',fromProjectId:source.id}),json:x=>x,data,queue:{save(){throw Error('test');}}};
  const dirs=fs.readdirSync(P.base);
  await assert.rejects(handle({...mock,busy:()=>true}),err=>err.status===409);
  await assert.rejects(handle({...mock,busy:()=>false}),err=>err.status===500);
  assert.deepEqual(data.projects,[source]);assert.deepEqual(fs.readdirSync(P.base),dirs);
  assert(!fs.existsSync(tracker));
});
