'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const assert=require('node:assert/strict');
const {unzipSync}=require('fflate');
const temp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(temp,{recursive:true});
process.env.PLAYCRAFT_HOME=fs.mkdtempSync(path.join(temp,'api-'));
delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
delete process.env.PLAYCRAFT_MEDIA_TOKEN;
const {initialize,makeProject,dirOf,sha,snapshot,AppError}=require('../server/project.cjs');
const history=require('../server/workfiles-history.cjs');
const {handle}=require('../server/media.cjs');
const store=require('../server/media-store.cjs');
initialize();
const project=makeProject('素材测试','starter'),dir=dirOf(project.id);
const other=makeProject('隔离校验','starter');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pic=Buffer.from(png,'base64');
function api(route,input,extra={}){
  const url=new URL('http://localhost/'+route);
  return handle({url,op:url.pathname.slice(1),req:{method:input===undefined?'GET':'POST',headers:{}},project,dir,busy:()=>false,
    body:async()=>input,json:value=>value,send:(mime,data,status,headers)=>({mime,data,status,headers}),download:(name,data)=>({name,data}),...extra});
}
async function blocked(route,input,status,extra){
  await assert.rejects(api(route,input,extra),err=>err instanceof AppError&&(!status||err.status===status),route);
}
const report=[];
async function check(name,fn){await fn();process.stdout.write('✓ '+name+'\n');report.push(name)}
async function main(){
  let first,second,logo,cp;
  const initial=snapshot(dir),initialOther=snapshot(dirOf(other.id));
  await check('初始目录、路径限制、原站五类素材与默认目录',async()=>{
    const list=await api('list');
    assert.equal(list.total,0);assert.equal(Object.keys(list.categories).length,5);
    for(const bad of ['../outside','a\\b','a/../b','.env','NUL','disk:',' dir','dir.','x'.repeat(31)]){
      await blocked('folders',{paths:[bad]},400);
    }
    await api('folders',{defaults:true});assert.ok((await api('list')).folders.includes('图片/图标'));
    assert.deepEqual((await api('folders',{defaults:true})).added,[]);
    await api('folders',{paths:['角色/主角','角色/切图']});
    const m=await api('folders',{paths:['角色/主角','角色/空'],numbered:true});
    assert.equal(m.mapping['角色/主角'],'角色 (2)/主角');
  });
  await check('二进制上传、同内容去重、存副本与跨工程共享',async()=>{
    const input={name:'爱心.png',path:'图片/图标',data:png,tags:['图标','按钮'],subcategory:'icon'};
    first=(await api('upload',input)).item;
    assert.equal(first.hash,sha(pic));assert.equal(first.mime,'image/png');
    assert.equal((await api('upload',{...input,name:'别名.png'})).item.id,first.id);
    fs.unlinkSync(store.sourceFile(first));
    await blocked('file?id='+first.id,undefined,410);
    assert.equal((await api('upload',input)).item.id,first.id);
    assert.ok((await api('file?id='+first.id)).data.equals(pic));
    second=(await api('upload',{...input,duplicate:'copy'})).item;
    assert.equal(second.name,'爱心 (2).png');
    const list=await api('list',undefined,{project:other,dir:dirOf(other.id)});
    assert.equal(list.total,2);assert.equal(list.usage,pic.length);
    await blocked('upload',{...input,name:'x.exe'},415);
    await blocked('upload',{...input,name:'credentials.json'},400);
    await blocked('upload',{...input,name:'secret.json'},400);
    await blocked('upload',{...input,path:'../'},400);
    await blocked('upload',{...input,hash:'bad'},409);
    await blocked('upload',{...input,data:['broken']},413);
  });
  await check('分片续传顺序、摘要和长度校验',async()=>{
    const a=await api('chunk',{data:pic.subarray(0,13).toString('base64')});
    await blocked('chunk',{id:a.id,data:png,offset:0},409);
    const b=await api('chunk',{...a,data:pic.subarray(13).toString('base64')});
    assert.equal(b.offset,pic.length);
    const input={uploadId:a.id,name:'logo.png',size:pic.length,hash:sha(pic),duplicate:'copy'};
    await blocked('upload',{...input,size:5},409);
    logo=(await api('upload',input)).item;
    assert.equal(logo.size,pic.length);
    await blocked('upload',input,404);
  });
  await check('目录改名、移动、查找、标签、排序及分页',async()=>{
    await api('move-folder',{from:'图片',to:'插画'});
    await blocked('move-folder',{from:'插画',to:'插画/递归'},400);
    await blocked('move-folder',{from:'插画',to:'音频'},409);
    let list=await api('list?category=image&search=心&tags=按钮&tags=图标&sortBy=name&sortOrder=asc&limit=1&page=2');
    assert.equal(list.total,2);assert.equal(list.items.length,1);assert.equal(list.items[0].path,'插画/图标');
    await api('edit',{ids:[second.id],path:'角色/主角',name:'红色.png',tags:['角色']});
    await blocked('edit',{ids:[first.id],path:'角色/主角',name:'红色.png'},409);
    await blocked('edit',{ids:[second.id],name:'red.js'},400);
    assert.equal((await api('list?directPath=角色/主角')).items[0].id,second.id);
  });
  await check('二进制预览、字节范围、批量 ZIP 与内容安全响应头',async()=>{
    const u='file?id='+first.id;
    const file=await api(u);
    assert.ok(file.data.equals(pic));assert.match(file.headers['Content-Security-Policy'],/sandbox/);
    const part=await api(u,undefined,{req:{method:'GET',headers:{range:'bytes=2-7'}}});
    assert.equal(part.status,206);assert.ok(part.data.equals(pic.subarray(2,8)));
    assert.equal((await api(u,undefined,{req:{method:'GET',headers:{range:'bytes=700-'}}})).status,416);
    const z=await api('zip?id='+first.id+'&id='+second.id);
    assert.deepEqual(Object.keys(unzipSync(z.data)).sort(),['插画/图标/爱心.png','角色/主角/红色.png'].sort());
  });
  await check('工程权限、事务检查点、重复导入与工程隔离',async()=>{
    const input={ids:[first.id,logo.id]};
    await blocked('import',input,409,{busy:()=>true});
    for(const p of ['../bad','C:/bad','assets/.codex','assets/../x','settings','scripts'])await blocked('import',{...input,dir:p},400);
    await blocked('project-file?path=package.json',undefined,400);
    const result=await api('import',input);
    cp=result.checkpoint;
    assert.equal(cp.sourceHash,initial);
    const rows=history.recordList(project.id,'asset-history')[0].items;
    assert.equal(rows[0].batchId,cp.id);assert.equal(rows[0].tool,'素材库导入');assert.equal(rows.length,2);
    assert.equal(result.files[0].path,'assets/resources/playcraft/爱心.png');
    assert.ok(fs.readFileSync(path.join(dir,result.files[0].path)).equals(pic));
    assert.ok((await api('import',input)).files.every(f=>f.reused));
    assert.equal((await api('import',input)).checkpoint,null);
    assert.notEqual(snapshot(dir),initial);assert.equal(snapshot(dirOf(other.id)),initialOther);
    assert.equal((await api('list?sortBy=referenceCount')).items[0].referenceCount,3);
    assert.ok((await api('project-list')).files.find(f=>f.path===result.files[0].path));
    await blocked('import',input,409,{project:other});
  });
  await check('替换防止误覆盖、保存回团队库、恢复检查点',async()=>{
    const rel='assets/resources/playcraft/爱心.png';
    const old=await api('project-file?info&path='+encodeURIComponent(rel));
    assert.equal(old.etag,sha(pic));
    const changed=Buffer.concat([pic,Buffer.from([0])]);
    const copy=(await api('upload',{name:'新图.png',data:changed.toString('base64')})).item;
    const args={ids:[copy.id],target:rel,etag:old.etag,confirmed:true};
    await blocked('replace',{...args,confirmed:false},428);
    await blocked('replace',{...args,etag:'stale'},409);
    await api('replace',args);
    assert.equal(history.recordList(project.id,'asset-history')[0].items[0].tool,'素材库替换');
    assert.equal(sha(fs.readFileSync(path.join(dir,rel))),sha(changed));
    const result=await api('contribute',{path:'插画/图标',paths:[rel],duplicate:'copy'});
    assert.equal(result.results[0].item.hash,sha(changed));
    history.restore(project.id,cp.id);
    assert.equal(snapshot(dir),initial);
  });
  await check('删除确认、同内容素材保留、脚本仅允许预览和下载',async()=>{
    await blocked('remove',{ids:[first.id]},428);
    await api('remove',{folder:'插画',confirmed:true});
    assert.ok((await api('file?id='+second.id)).data.equals(pic));
    await blocked('file?id='+first.id,undefined,404);
    const script=(await api('upload',{name:'example.ts',data:Buffer.from('export {}').toString('base64')})).item;
    await blocked('import',{ids:[script.id]},415);
    assert.equal((await api('file?id='+script.id)).mime,'text/plain; charset=utf-8');
  });
  await check('本地任务真实输出、无效输出拦截及任务隔离',async()=>{
    const args={kind:'image',prompt:'蓝色图标',files:[{name:'result.png',data:png}]};
    const r=await api('local',args);
    assert.equal(r.task.status,'completed');assert.equal(r.task.outputs[0].id,r.items[0].id);
    await blocked('local',{...args,kind:'audio'},415);
    await blocked('local',{...args,files:[{name:'test.png',data:'eA=='}]},415);
    assert.equal((await api('tasks',undefined,{project:other,dir:dirOf(other.id)})).tasks.length,0);
    assert.equal((await api('tasks')).tasks[0].prompt,args.prompt);
  });
  await check('可选生成器默认关闭、限制用户确认、参考图和重定向',async()=>{
    const args={kind:'image',prompt:'图标',name:'图标',approved:true};
    await blocked('generate',args,503);
    process.env.PLAYCRAFT_MEDIA_ENDPOINT='http://example.invalid/generate';
    await blocked('generate',args,503);
    const requests=[];
    const server=http.createServer(async(req,res)=>{
      const chunks=[];for await(const b of req)chunks.push(b);
      requests.push(JSON.parse(Buffer.concat(chunks).toString()));
      if(req.url==='/redirect'){res.writeHead(302,{Location:'/unexpected'});res.end();return}
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ext:'png',data:png}));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
      const origin='http://127.0.0.1:'+server.address().port;
      process.env.PLAYCRAFT_MEDIA_ENDPOINT=origin+'/generate';
      await blocked('generate',args,428);
      await blocked('generate',{...args,origin,approved:false},428);
      await blocked('generate',{...args,origin,referenceId:logo.id},428);
      assert.equal(requests.length,0);
      const result=await api('generate',{...args,origin,referenceId:logo.id,includeReference:true});
      assert.equal(result.items[0].hash,sha(pic));
      assert.equal(requests[0].reference.data,png);
      process.env.PLAYCRAFT_MEDIA_ENDPOINT=origin+'/redirect';
      await blocked('generate',{...args,origin},502);
      assert.equal(requests.length,2);assert.equal((await api('tasks')).tasks[0].status,'failed');
    }finally{delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;server.close()}
  });
  await check('Agent 离线预审不落盘、提交幂等、PNG 及 WAV 可读',async()=>{
    const {prepareLocalMedia,createLocalMedia}=require('../server/media-local.cjs');
    const before=JSON.stringify(store.load());
    const image=prepareLocalMedia(project.id,{name:'gem',kind:'image',prompt:'金色水晶',width:192,height:160});
    const effect=prepareLocalMedia(project.id,{name:'pick',kind:'audio',prompt:'清脆金币',duration:.4});
    assert.equal(snapshot(dir),initial);
    assert.equal(JSON.stringify(store.load()),before);
    assert.ok(!fs.existsSync(path.join(dir,image.path)));
    const out=image.commit();
    assert.deepEqual(out,image.commit());assert.equal(out.resource,'aigc/images/'+out.name.slice(0,-4));
    const pic=fs.readFileSync(path.join(dir,out.path));
    assert.equal(pic.readUInt32BE(16),192);assert.equal(pic.readUInt32BE(20),160);
    assert.equal(sha(pic),out.hash);
    const sound=effect.commit();
    assert.ok(history.recordList(project.id,'asset-history').some(batch=>batch.items[0]?.taskId===sound.taskId));
    const wav=fs.readFileSync(path.join(dir,sound.path));
    assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),22050);
    assert.equal(wav.length,44+22050*.4*2);
    assert.equal((await api('tasks')).tasks[0].source,'agent');
    const same=createLocalMedia(project.id,{name:'pick',kind:'audio',prompt:'清脆金币',duration:.4});
    assert.ok(same.reused);assert.equal(same.path,sound.path);
    assert.equal(snapshot(dirOf(other.id)),initialOther);
  });
  await check('Agent 素材路径、格式约束以及审批期间目标发生变化',async()=>{
    const {prepareLocalMedia}=require('../server/media-local.cjs');
    for(const options of [{name:'../escape'},{kind:'js'},{preset:'file'},{width:8192},{kind:'audio',duration:90},{color:'expression'}]){
      assert.throws(()=>prepareLocalMedia(project.id,{name:'test',kind:'image',prompt:'蓝色水晶',...options}),AppError);
    }
    const stale=prepareLocalMedia(project.id,{name:'stale',kind:'image',prompt:'蓝色宝石'});
    fs.writeFileSync(path.join(dir,stale.path),'changed');
    assert.throws(stale.commit,AppError);
    assert.equal(fs.readFileSync(path.join(dir,stale.path),'utf8'),'changed');
  });
  await check('目录整体导入、冲突编号、引用完整性及过期清单阻断',async()=>{
    await api('folders',{paths:['角色/序列帧/贴图']});
    const manifest=Buffer.from('{"file":"贴图/图.png"}');
    const sourceFolder='角色/序列帧',base='assets/resources/playcraft';
    const create=async(name,path,data)=>(await api('upload',{name,path,data:data.toString('base64'),duplicate:'copy'})).item.id;
    const ids=[await create('图.png',sourceFolder+'/贴图',pic),await create('清单.json',sourceFolder,manifest)];
    const requested={ids,sourceFolder};
    const io=require('../server/workfiles-io.cjs'),realWrite=io.saveBytes;
    let writes=0;
    const start=snapshot(dir);
    try{
      io.saveBytes=(...params)=>{
        if(++writes===2)throw new AppError('受控的第二文件写入测试错误',409);
        return realWrite(...params);
      };
      await blocked('import',requested,409);
      assert.equal(writes,2);
    }finally{io.saveBytes=realWrite}
    assert.equal(snapshot(dir),start);
    assert.ok(!fs.existsSync(path.join(dir,base,'序列帧','贴图','图.png')));
    const a=await api('import',requested);
    assert.equal(a.bundleRoot,base+'/序列帧');
    const original=path.join(dir,a.files[0].path);
    fs.writeFileSync(original,'用户已有文件');
    const b=await api('import',requested);
    assert.equal(b.bundleRoot,base+'/序列帧 (2)');
    assert.equal(fs.readFileSync(original,'utf8'),'用户已有文件');
    const config=JSON.parse(fs.readFileSync(path.join(dir,b.files[1].path),'utf8'));
    assert.ok(fs.readFileSync(path.join(dir,b.bundleRoot,config.file)).equals(pic));
    const replay=await api('import',requested);
    assert.ok(replay.files.every(x=>x.reused));assert.equal(replay.checkpoint,null);
    await blocked('import',{ids:ids.slice(0,1),sourceFolder},409);
    await blocked('import',{ids,sourceFolder:'角色'},409);
    await blocked('import',{ids,asContext:true,dir:'assets/'+('longpath/'.repeat(26))+'target'},400);
    await blocked('import',{ids,asContext:true,contextIds:[logo.id]},400);
    await blocked('import',{ids,asContext:true,contextIds:[]},400);
    await api('folders',{paths:['Cocos 包/背景']});
    const metadata=async(name,path,importer,uuid)=>{
      const subMetas=importer==='image'?{texture:{uuid:uuid+'@6c48a'}}:{};
      const data=Buffer.from(JSON.stringify({ver:'1.0.0',importer,uuid,subMetas})).toString('base64');
      return (await api('upload',{name,path,data,preserveName:true,duplicate:'copy'})).item.id;
    };
    const texture=await create('地图.png','Cocos 包/背景',pic);
    const graph=[texture,await metadata('背景.meta','Cocos 包','directory','1e636fec-e0d4-4325-b9bd-310edcd56bfe'),
      await metadata('地图.png.meta','Cocos 包/背景','image','414dca3f-23e8-4b0a-b074-a00c68ec2eaa')];
    await blocked('upload',{name:'单个.png.meta',data:png},415);
    await blocked('upload',{name:'错误.meta',path:'Cocos 包',data:png,preserveName:true,duplicate:'copy'},415);
    await blocked('edit',{ids:[texture],name:'地图2.png'},409);
    await blocked('remove',{ids:[texture],confirmed:true},409);
    await api('move-folder',{from:'Cocos 包/背景',to:'Cocos 包/地图'});
    assert.ok((await api('list?directPath=Cocos 包')).items.some(x=>x.name==='地图.meta'));
    await blocked('import',{ids:graph},415);
    const cocos={ids:graph,sourceFolder:'Cocos 包'};
    const out=await api('import',cocos);
    assert.equal(out.files.length,3);assert.equal(out.files[2].path,out.files[0].path+'.meta');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,out.files[2].path),'utf8')).uuid,'414dca3f-23e8-4b0a-b074-a00c68ec2eaa');
    assert.ok((await api('import',cocos)).files.every(x=>x.reused));
    const saved=snapshot(dir);
    await blocked('import',{...cocos,dir:'assets/resources/副本'},409);
    assert.equal(snapshot(dir),saved);
    await api('folders',{paths:['缺失配对']});
    const lonely=await metadata('图标.png.meta','缺失配对','image','f33db584-bb03-45b5-9ddd-7af0ad577022');
    await blocked('import',{ids:[lonely],sourceFolder:'缺失配对'},409);
    assert.equal(snapshot(dir),saved);
  });
  await check('图集与 JSON 在素材库和工程中成组另存，不改写引用',async()=>{
    const args={kind:'sprite',prompt:'模拟图集切片',files:[
      {name:'小图.png',data:png},{name:'组合.json',data:Buffer.from('{"frames":[{"file":"小图.png"}]}').toString('base64')}]};
    const a=await api('local',args),b=await api('local',args);
    assert.equal(b.items[0].path,b.items[1].path);assert.notEqual(b.items[0].path,a.items[0].path);
    assert.equal(b.items[0].name,'小图.png');assert.equal(b.items[1].name,'组合.json');
    await blocked('local',{...args,files:[args.files[0],args.files[0]]},409);
    const imported=await api('import',{ids:a.items.map(x=>x.id)});
    const first=path.join(dir,imported.files[0].path);
    fs.writeFileSync(first,'已有内容');
    const second=await api('import',{ids:b.items.map(x=>x.id)});
    assert.equal(second.files[0].path,second.bundleRoot+'/小图.png');
    const manifest=JSON.parse(fs.readFileSync(path.join(dir,second.files[1].path),'utf8'));
    assert.ok(fs.readFileSync(path.join(dir,second.bundleRoot,manifest.frames[0].file)).equals(pic));
    assert.equal(fs.readFileSync(first,'utf8'),'已有内容');
    const asset={name:'图标',kind:'image',files:[{path:'image.png',data:png}]};
    const pack=await api('bundle',asset);
    assert.equal(pack.entry,'图标.aiimage/image.png');
    const primary=pack.items.find(i=>i.name==='image.png');
    const metadata=JSON.parse(store.bytes(pack.items.find(i=>i.name==='manifest.json')).toString());
    assert.equal(metadata.schemaVersion,1);assert.equal(metadata.bundleType,'aiimage');
    assert.equal(metadata.generation.kind,'image-studio');
    assert.equal(metadata.generation.outputFile,primary.name);
    assert.equal(metadata.generation.mimeType,'image/png');
    assert.equal(metadata.files[0].contentHash,primary.hash);
    assert.equal(primary.sourceKind,'ai_image');
    assert.equal((await api('bundle',asset)).path,'图标 (2).aiimage');
    const before=JSON.stringify(store.load());
    await blocked('bundle',{...asset,name:'../outside'},400);
    await blocked('bundle',{...asset,files:[{path:'../image.png',data:png}]},400);
    await blocked('bundle',{...asset,files:[{path:'image.png',data:'b2s='}]},415);
    await blocked('bundle',{...asset,kind:'animation',files:[{path:'sprite.png',data:png}]},400);
    assert.equal(JSON.stringify(store.load()),before);
  });
  await check('生成服务的单任务限制、取消、中断恢复和项目隔离',async()=>{
    const received=Promise.withResolvers();
    const server=http.createServer(async(req,res)=>{
      for await(const _ of req){}
      received.resolve();
    });
    await new Promise(ready=>server.listen(0,'127.0.0.1',ready));
    const origin='http://127.0.0.1:'+server.address().port;
    process.env.PLAYCRAFT_MEDIA_ENDPOINT=origin+'/slow';
    const args={kind:'image',prompt:'等待取消',origin,approved:true};
    const pending=api('generate',args);
    const failure=assert.rejects(pending,err=>err instanceof AppError&&err.message.includes('停止等待'));
    const timeout=setTimeout(()=>received.reject(new Error('未收到本地测试请求')),9000);
    try{
      await received.promise;
      const running=(await api('tasks')).tasks[0];
      assert.equal(running.status,'running');
      await blocked('generate',args,409);
      await blocked('cancel',{id:running.id},404,{project:other,dir:dirOf(other.id)});
      // An independent module instance with an empty active registry must
      // not report an old on-disk receipt as live work after a restart.
      const moduleName=require.resolve('../server/media-generate.cjs');
      delete require.cache[moduleName];
      assert.equal(require(moduleName).list(project.id).tasks[0].status,'interrupted');
      assert.equal((await api('cancel',{id:running.id})).cancelled,true);
      await failure;
      const stopped=(await api('tasks')).tasks[0];
      assert.equal(stopped.status,'cancelled');assert.equal(stopped.outputs.length,0);
    }finally{
      clearTimeout(timeout);
      delete process.env.PLAYCRAFT_MEDIA_ENDPOINT;
      server.closeAllConnections();server.close();
    }
  });
  assert.ok(store.load().items.length);
  fs.writeFileSync(path.join(temp,'api-report.json'),JSON.stringify({passed:report.length,cases:report},null,2));
  console.log('通过 '+report.length+' 组，实际工作区未写入');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  const home=fs.realpathSync(process.env.PLAYCRAFT_HOME);
  if(path.dirname(home)===fs.realpathSync(temp)&&/^api-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
});
