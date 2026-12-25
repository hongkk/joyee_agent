'use strict';
// Failure injection runs in a fresh process. Only temporary projects under
// this isolated data root are ever targeted.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const temp=path.resolve(__dirname,'../.local/media');
fs.mkdirSync(temp,{recursive:true});
const home=fs.mkdtempSync(path.join(temp,'rollback-'));
process.env.PLAYCRAFT_HOME=home;
const {initialize,makeProject,dirOf,sha}=require('../server/project.cjs');
const io=require('../server/workfiles-io.cjs');
const history=require('../server/workfiles-history.cjs');
const store=require('../server/media-store.cjs');
const {prepareLocalMedia}=require('../server/media-local.cjs');
const {sailboat}=require('./test-media-fixture.cjs');
initialize();
const project=makeProject('素材回退隔离测试','starter'),id=project.id,dir=dirOf(id);
const original={ingest:store.ingest,save:store.save,recordAssets:history.recordAssets};
const plan=(name,design=false)=>prepareLocalMedia(id,{kind:'image',prompt:'隔离测试',name,width:48,height:48,...(design?{design:sailboat()}:{})});
const groups=[];
const file=p=>path.join(dir,p.path);
const changed=Buffer.from('editor replaced this file');
function check(name,run){
  try{run();groups.push(name);console.log('✓ '+name)}
  finally{store.ingest=original.ingest;store.save=original.save;history.recordAssets=original.recordAssets}
}
try{
  check('素材登记失败后只移除本次的新文件，同一个计划可安全重试',()=>{
    const p=plan('ingest',true),before=store.load();
    let written=false;
    store.ingest=()=>{written=fs.existsSync(file(p));throw new Error('模拟登记失败')};
    assert.throws(()=>p.commit(),/已回退本次新建的工程素材/);
    assert.ok(written);assert.ok(!fs.existsSync(file(p)));assert.deepEqual(store.load(),before);
    store.ingest=original.ingest;
    const saved=p.commit();assert.equal(sha(fs.readFileSync(file(p))),saved.hash);
    assert.deepEqual(p.commit(),saved);
  });
  check('原有相同内容在索引写入失败时保留，已有记录不变',()=>{
    const p=plan('ingest',true),before=store.load();
    store.save=()=>{throw new Error('模拟索引写入失败')};
    assert.throws(()=>p.commit(),/原工程文件保持不变/);
    assert.equal(sha(fs.readFileSync(file(p))),p.hash);assert.deepEqual(store.load(),before);
  });
  check('索引提交前与提交后故障均恢复素材库和工程',()=>{
    const before=store.load();
    for(const after of [false,true]){
      const p=plan(after?'after':'before');
      let count=0;
      store.save=db=>{
        if(count++===0){
          if(after)original.save(db);
          throw new Error('模拟索引写入失败');
        }
        original.save(db);
      };
      assert.throws(()=>p.commit(),/已回退本次新建的工程素材/);
      assert.ok(!fs.existsSync(file(p)));assert.deepEqual(store.load(),before);
    }
  });
  check('处理历史写入抛错或返回失败时，一并恢复素材库索引',()=>{
    const before=store.load();
    for(const throws of [false,true]){
      const p=plan(throws?'history-throws':'history-warning',true);
      history.recordAssets=()=>{if(throws)throw new Error('模拟历史故障');return {ok:false,warning:'模拟警告'}};
      assert.throws(()=>p.commit(),/素材处理记录保存失败.*已回退本次新建的工程素材/);
      assert.ok(!fs.existsSync(file(p)));assert.deepEqual(store.load(),before);
    }
  });
  check('编辑器替换的新版本和新增配套文件在回退中原样保留',()=>{
    const p=plan('changed'),before=store.load();
    history.recordAssets=()=>{
      io.saveBytes(id,p.path,changed,p.hash);
      fs.writeFileSync(file(p)+'.meta','keep-sidecar');
      return {ok:false};
    };
    assert.throws(()=>p.commit(),/目标文件已变更，已保留当前文件/);
    assert.deepEqual(fs.readFileSync(file(p)),changed);
    assert.equal(fs.readFileSync(file(p)+'.meta','utf8'),'keep-sidecar');
    assert.deepEqual(store.load(),before);
    assert.throws(()=>p.commit(),/发生修改/);
  });
  check('并发修改的索引不覆盖，返回明确说明且工程文件已回退',()=>{
    const p=plan('index-changed');
    history.recordAssets=()=>{
      const latest=store.load();latest.folders.push('新目录');original.save(latest);return {ok:false};
    };
    assert.throws(()=>p.commit(),/素材库记录未能安全回退/);
    assert.ok(!fs.existsSync(file(p)));assert.ok(store.load().folders.includes('新目录'));
  });
  fs.writeFileSync(path.join(temp,'rollback-report.json'),JSON.stringify({groups},null,2));
}finally{
  if(fs.realpathSync(path.dirname(home))===fs.realpathSync(temp)&&/^rollback-\w+$/.test(path.basename(home)))fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
}
