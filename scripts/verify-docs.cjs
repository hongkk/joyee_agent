'use strict';
// This test only reads the distributed files. It can run without the author's
// workspace, Codex credentials, PlayCraft account or previous build cache.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ts = require('typescript');
const {unzipSync} = require('fflate');
const root = path.resolve(__dirname, '..');
const full = name => path.resolve(root, name);
const read = name => fs.readFileSync(full(name));
const source = name => read(name).toString('utf8').replace(/^\uFEFF/, '');
const load = name => JSON.parse(source('docs/evidence/' + name + '.json'));
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const errors = [];
const counts = {markdown:0, links:0, json:0, parsedCode:0, records:0, pairedScreens:0, channels:0, testGroups:0};
const posix = name => name.replaceAll('\\','/');
const tree = base => fs.readdirSync(full(base), {recursive:true,withFileTypes:true})
  .filter(item => item.isFile()).map(item=>posix(path.relative(root,path.join(item.parentPath,item.name)))).sort();
const check = (name, fn) => {
  try {fn();} catch (e) {
    errors.push(name+' · '+String(e.message).split('\n').slice(0,2).join(' ').slice(0,190));
  }
};
function localLink(file, raw) {
  if (!raw || /^(?:https?:|mailto:|data:|#)/i.test(raw)) return;
  const rel = decodeURIComponent(raw.split(/[?#]/)[0]);
  if (!rel) return;
  const dest = path.resolve(path.dirname(full(file)),rel);
  counts.links++;
  if (!dest.startsWith(root+path.sep) || !fs.existsSync(dest)) errors.push(file+' → '+rel);
}
function checkDocs(){
  const files = ['README.md','NOTICE.md',...tree('docs')];
  for (const file of files) {
    if (!/\.(?:html|md|json|tap|txt|log|js|csv)$/i.test(file)) continue;
    const content = source(file);
    if (file.endsWith('.md')) {
      counts.markdown++;
      const markdown=content.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm,'');
      for(const m of markdown.matchAll(/!?\[[^\]\n]*\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"\n]*")?\s*\)/g)) localLink(file,m[1]);
    }
    if (file.endsWith('.html')) {
      const html = content.replace(/<script\b[\s\S]*?<\/script>/gi,'');
      for (const m of html.matchAll(/\b(?:href|src|poster)=["']([^'"]+)["']/gi)) localLink(file,m[1]);
    }
    if (file.endsWith('.json')) {
      check(file,()=>{JSON.parse(content); counts.json++;});
    }
    if (file.startsWith('docs/evidence/')) {
      if (/(?:[A-Z]:[\\/]+Users[\\/]+[^ \t\r\n\\/]+[\\/]+|[A-Z]:[\\/]+codex_proj[\\/]+|(?:[Bb]earer\s+)[A-Za-z0-9._-]{24,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:sk-proj-|sk-live-)[A-Za-z0-9_-]{16,})/i.test(content))
        errors.push(file+' 存在绝对个人路径或敏感值，请人工检查');
    }
  }
}
function checkCode(){
  for (const dir of ['scripts','server','test','web','portal']) {
    for(const file of tree(dir).filter(n=>/\.[cm]?js$/.test(n))) {
      check(file,()=>{
        const s=source(file);
        if (file.endsWith('.cjs')) {
          new vm.Script(s,{filename:file});
        } else {
          const parsed=ts.createSourceFile(file,s,ts.ScriptTarget.ESNext,true,ts.ScriptKind.JS);
          assert.equal(parsed.parseDiagnostics.length,0,parsed.parseDiagnostics[0]?.messageText);
        }
        counts.parsedCode++;
      });
    }
  }
}
function matrix(){
  const manifest=load('reference/inventory');
  for(const [label,field,count] of [['operations','kind',41],['skills','id',16],['channels','id',14]]){
    assert.equal(manifest[label].length,count,label);
    assert.equal(new Set(manifest[label].map(obj=>obj[field])).size,count,label);
  }
  const lines=source('docs/功能对照表.md').split(/\r?\n/);
  for(const [prefix,N] of [['OP',41],['S',10]]) {
    const rows=lines.filter(l=>l.startsWith('| '+prefix)&&/\d/.test(l[2+prefix.length]));
    assert.equal(rows.length,N,prefix);
    rows.forEach((line,i)=>{
      const cells=line.split('|').slice(1,-1).map(x=>x.trim());
      assert.equal(cells[0],prefix+String(i+1).padStart(2,'0'));
      assert.equal(cells.length,12,cells[0]);
      assert.ok(cells.every(Boolean),cells[0]+' 缺少字段');
      if(prefix==='OP'){
        const op=manifest.operations[i];
        assert(cells[1].includes('`'+op.kind+'`'),cells[0]+' 原名不符');
        assert(op.modules.some(m=>cells[2].includes(m.file+'@'+m.offset)),cells[0]+' 客户端位置不符');
      }
      counts.records++;
    });
    if(prefix==='OP'){
      assert.equal(rows.filter(l=>l.includes('| 本机通过，')).length,28);
      assert.equal(rows.filter(l=>l.includes('| 部分，')).length,13);
    }
  }
}
function screens(){
  const gallery=source('docs/界面对照.html');
  const rows=load('reference/metrics').rows;
  const pairs=load('reference/pairs');
  assert.equal(pairs.length,34);
  assert.equal(rows.length,pairs.length);
  assert.equal(new Set(rows.map(item=>item.ref)).size,34);
  for(const {ref,path:img,detail} of pairs) {
    const row=rows.find(r=>r.ref===ref);
    assert(row&&gallery.includes(img)&&gallery.includes(detail),ref+' 和对照页不一致');
    const png=read('docs/evidence/'+img);
    const jpeg=read('docs/evidence/reference/'+ref+'.jpg');
    assert.equal(sha(jpeg),row.originalHash,ref+' 原图变动');
    assert.equal(sha(png),row.localHash,ref+' 本机图变动');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[row.width,row.height],ref);
    assert.equal(row.width*row.height,row.used+row.excluded);
    counts.pairedScreens++;
  }
}
function conversations(){
  const run=load('agent/three-turns'), v=load('agent/variant');
  const [first,change,next]=run.questions,other=v.questions[0];
  assert(run.passed&&v.passed&&run.reload);
  assert.equal(run.questions.length,3);
  assert.equal(v.questions.length,1);
  assert.ok(first.threadFingerprint);
  assert.equal(new Set(run.questions.map(q=>q.threadFingerprint)).size,1);
  assert.equal(new Set(run.questions.map(q=>q.turnFingerprint)).size,3);
  assert.equal(first.question,other.question);
  assert.notEqual(first.beforeHash,other.beforeHash);
  for(const [q,goal,turns] of [[first,'28','12'],[other,'43','21']]){
    assert.equal(q.beforeHash,q.afterHash);
    assert.ok(q.answer.includes(goal)&&q.answer.includes(turns)&&q.answer.includes('JellyBoard.ts'));
    assert.ok(q.toolCalls.some(s=>s.tool==='read_file'&&s.detail.includes('JellyBoard.ts')));
  }
  assert.equal(first.afterHash,change.beforeHash);
  assert.equal(change.afterHash,next.beforeHash);
  for(const q of [change,next])assert.notEqual(q.beforeHash,q.afterHash);
  assert.equal(run.restored.sourceHash,change.afterHash);
  assert.equal(run.restored.remaining,14);
  assert.equal(next.answer.includes('18'),true);
  const task=load('agent-audit/result');
  assert.equal(task.transport,'Codex CLI');
  assert(task.webSession);
  const [params,level]=task.turns;
  assert.deepEqual(task.turns.map(t=>t.mode),['read','edit']);
  assert.notEqual(params.thread,level.thread);
  assert.equal(params.before,params.after);
  assert.equal(params.after,level.before);
  assert.equal(level.audit.sourceHash,level.after);
  assert.equal(task.restored.sourceHash,level.before);
  assert.deepEqual(task.modified,{goal:37,turns:16,remaining:15});
  assert.equal(task.restored.remaining,11);
  assert.deepEqual(load('agent-audit/states').cases.map(c=>c.audit.status),['failed','failed','unavailable']);
}
function delivery(){
  const record=load('moon-delivery/results'), items=load('reference/inventory').channels;
  assert.equal(record.packages.length,2);
  for (const item of record.packages){
    const bytes=read('release/'+item.filename);
    assert.equal(bytes.length,item.bytes);
    assert.equal(sha(bytes),item.sha256,item.filename);
  }
  const contents=unzipSync(read('release/MoonHarbor-14-channels.zip'));
  assert.equal(record.cases.length,14);
  assert.equal(Object.keys(contents).filter(name=>name.startsWith('FULL/')&&/\.(?:zip|html)$/.test(name)).length,14);
  for (const expected of items) {
    const entry=record.cases.find(x=>x.id===expected.id);
    assert(entry,expected.id);
    const bytes=contents['FULL/'+entry.file];
    assert.equal(sha(bytes),entry.sha256,entry.file);
    assert.equal(bytes.length,entry.bytes);
    assert.equal(entry.format,expected.format,entry.id);
    if(entry.format==='zip') assert(Object.keys(unzipSync(bytes)).some(n=>n.endsWith('.html')),entry.id);
    else assert(/<html\b/i.test(Buffer.from(bytes).toString('utf8')),entry.id);
    assert.deepEqual([entry.checks.errorCount,entry.roundsCompleted,entry.failedAndRetried,entry.wonAndRetried,
      entry.taps,entry.sdkInstallCalls,entry.pageErrors.length,entry.progress.at(-1)],[0,2,true,true,12,2,0,'111111'],entry.id);
    assert(entry.warnings.includes('links.example'));
    counts.channels++;
  }
  assert.equal(record.cases.filter(c=>c.trackingEvents.length).length,3);
}
function evidence(){
  const tap=source('docs/evidence/core/tests.tap');
  const tests=Number(tap.match(/^# tests (\d+)\s*$/m)?.[1]);
  assert.ok(tests>=180);
  assert.equal(Number(tap.match(/^# pass (\d+)\s*$/m)?.[1]),tests);
  for(const name of ['fail','cancelled','skipped','todo'])assert.match(tap,new RegExp('^# '+name+' 0\\s*$','m'));
  counts.coreChecks=tests;
  for(const [file,keys] of Object.entries({
    'shell/results':{checks:18,layout:11,tabs:17,links:8,errors:0}, 'agent-assets/test':{passed:4,errors:0},
    'agent-design/report':{steps:6,errors:0,assets:2},'design/checks':{checks:7,errors:0},
    'mcp/live':{checks:3,errors:0}, 'repair/result':{checks:5,errors:0},
    'core/classic':{steps:11,packages:6},'core/recovery':{checks:7,errors:0},'core/running':{checks:6,errors:0},
    'core/install-win':{steps:9,browserErrors:0}, 'core/install-source':{steps:9,browserErrors:0},
    'workfiles/recovery':{checks:9},'params/cancel':{backend:2,browser:14,errors:0},
    'chat/summary':{results:9}, 'chat/reconnect':{results:15}, 'pages/group-test':{checks:12,errors:0,builds:11},
    'moon/play-fast':{clicks:12,errors:0}, 'moon/play-slow':{clicks:12,errors:0},
    'params/etc1s':{checks:3},'agent-audit/result':{checks:7,turns:2,errors:0},'agent-audit/states':{checks:5,errors:0},
    'agent-audit/controlled':{checks:7,turns:2,errors:0},'recheck/params-shell':{checks:8,errors:0},
    'recheck/delivery-ui':{steps:15,errors:0},'recheck/media-browser':{cases:20,pageErrors:0,policyViolations:0},
    'recheck/media-shell':{groups:6,httpErrors:0,errors:0},'recheck/media-cocos':{checks:6,pageErrors:0},
    'recheck/works-artifacts':{checks:11},'recheck/works-browser':{checks:11},'recheck/works-versions':{checks:7},
    'recheck/works-delivery':{checks:7},'recheck/works-studio':{checks:6}
  })){
    const obj=load(file);
    for(const [k,n] of Object.entries(keys))assert.equal(obj[k]?.length,n,file+' '+k);
    counts.testGroups++;
  }
}
for(const fn of [checkDocs,checkCode,matrix,screens,conversations,delivery,evidence])check(fn.name,fn);
check('P0 工作流与八个样例版本',()=>{counts.p0=require('./verify-p0.cjs').verify()});
console.log(JSON.stringify(counts));
if(errors.length){
  console.error(errors.slice(0,60).join('\n'));
  console.error('合计 '+errors.length+' 个检查问题');
  process.exitCode=1;
} else console.log('离线文档、证据、操作位置、界面对照、真实回合与成品归档核验完成。');
