'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { unzipSync } = require('fflate');

const sandbox = path.resolve(__dirname, '../.local/pages');
fs.mkdirSync(sandbox, { recursive: true });
const scratch = fs.mkdtempSync(path.join(sandbox, 'test-'));
process.env.PLAYCRAFT_HOME = scratch;
const project = require('../server/project.cjs');
assert.equal(project.home, scratch, '运行本测试时请为每个文件启用独立的 Node 测试进程');
const { handle } = require('../server/pages.cjs');
const data = project.initialize();
const seed = project.makeProject('原始工程', 'jelly');
data.projects.push(seed);
const file = 'assets/scripts/game/GameRoot.ts';
const change = (item, content) => fs.appendFileSync(path.join(project.dirOf(item.id), file), '\n' + content);
const save = () => project.jsonWrite(project.stateFile, data);
save();
const post = (id, op, payload, cfg = {}) => handle({
  project: data.projects.find(p => p.id === id), dir: project.dirOf(id), op: op.split('?')[0],
  req: { method: payload === undefined ? 'GET' : 'POST' }, url: new URL('http://localhost/' + op),
  body: async () => payload, json: x => x, download: (name, bytes) => ({ name, bytes }),
  send: (mime, bytes, status, headers) => ({ mime, bytes, status, headers }), queue: { save },
  busy: () => false, data, ...cfg,
});
const call = (op, payload, cfg) => post(seed.id, op, payload, cfg);
const error = code => err => err.status === code;
const batch = (...names) => ({ items: names.map(name => ({ name, branch: name })) });
function fakeBuild(item, content = 'local file') {
  const job = {
    projectId: item.id, mode: 'export', id: project.shortId(), created: Date.now(), status: 'success',
    previews: [], settings: item.settings, hasSource: true, artifacts: [{
      id: 'applovin', channel: 'applovin', filename: 'playable.html', bytes: Buffer.byteLength(content),
      format: 'html', sha256: project.sha(content),
    }],
  };
  const dir = project.buildDir(job.id);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'files', 'playable.html'), content);
  job.sourceHash = project.snapshot(project.dirOf(item.id), path.join(dir, 'source'));
  item.previewId = job.id;
  data.jobs.unshift(job);
  return job;
}
after(() => {
  if (path.dirname(scratch) === sandbox && /^test-[\w-]+$/.test(path.basename(scratch))
    && !fs.lstatSync(scratch).isSymbolicLink()) fs.rmSync(scratch, { recursive: true, force: true });
});

test('按源工程创建多个真实副本，保证重复请求不产生新工程', async () => {
  const request = { ...batch('easy', 'normal'), requestId: 'batch-123456' };
  const original = project.snapshot(project.dirOf(seed.id));
  const { projects } = await call('remix', request);
  assert.equal(projects.length, 2);
  for (const p of projects) {
    assert.equal(p.remix.branch, 'remix/' + p.name);
    assert.equal(p.previewId, null);
    assert.equal(project.snapshot(project.dirOf(p.id)), original);
  }
  const retry = await call('remix', request);
  assert.equal(retry.duplicate, true);
  assert.deepEqual(retry.projects, projects);
  await assert.rejects(call('remix', { ...request, items: batch('hard').items }), error(409));
  change(projects[0], '// independent');
  assert.equal(project.snapshot(project.dirOf(seed.id)), original);
  assert.equal(project.snapshot(project.dirOf(projects[1].id)), original);
  const list = await call('list');
  assert.equal(list.items.find(p => p.id === projects[0].id).template, seed.name);
  assert.equal(project.readJSON(project.stateFile).projects.length, 3);
});

test('重名、重分支、路径、忙碌、保存异常不会留下半成品', async () => {
  const before = fs.readdirSync(project.base);
  await assert.rejects(call('remix', batch('alpha', 'alpha')), error(409));
  await assert.rejects(call('remix', {items:[{name:'first',branch:'Main-A'},{name:'second',branch:'main-a'}]}), error(409));
  await assert.rejects(call('remix', {items:[{name:'third',branch:'remix/easy'}]}), error(409));
  await assert.rejects(call('remix', {items:[{name:'device',branch:'COM1'}]}), error(400));
  await assert.rejects(call('remix', { items: [{ name: 'alpha', branch: '../abc' }] }), error(400));
  await assert.rejects(call('remix', batch('alpha'), { busy: () => true }), error(409));
  await assert.rejects(call('remix', batch('alpha'), { queue: { save() { throw new Error('save failed'); } } }),
    /save failed/);
  assert.deepEqual(fs.readdirSync(project.base), before);
  assert.equal(data.projects.length, before.length);
});

test('按构建快照创建副本，旧记录无源码时绝不冒充历史版本', async () => {
  const job = fakeBuild(seed);
  change(seed, '// source edited after build');
  const result = await call('remix', { ...batch('historical'), jobId: job.id });
  assert.equal(project.snapshot(project.dirOf(result.projects[0].id)), job.sourceHash);
  assert.notEqual(project.snapshot(project.dirOf(seed.id)), job.sourceHash);
  job.hasSource = false;
  await assert.rejects(call('remix', { ...batch('old'), jobId: job.id }), error(409));
  await assert.rejects(post(result.projects[0].id, 'remix', { ...batch('mixed'), jobId: job.id }), error(404));
});

test('导入的外部工程创建 Remix 保留外部项目类型', async () => {
  const external = project.makeProject('外部源码', 'starter');
  external.projectType='external';
  data.projects.push(external);
  const {projects} = await post(external.id,'remix',batch('external-version'));
  const list = await call('list');
  assert.equal(list.items.find(p=>p.id===projects[0].id).projectType,'external');
  assert.equal(list.items.find(p=>p.id===external.id).projectType,'external');
  assert.equal(list.items.find(p=>p.id===seed.id).projectType,'internal');
});

test('灵感标注按工程与来源保存，支持去重、清空及跨工程拒绝', async () => {
  const job=fakeBuild(seed);
  const key=job.id+'-applovin';
  const payload={key,regions:['东亚','东亚','欧洲'],tags:['消除'],game:'果冻',summary:'测试备注'};
  await call('annotations',payload);
  const [annotation]=(await call('annotations')).records;
  assert.equal(annotation.game,'果冻');
  assert.equal(annotation.summary,'测试备注');
  assert.deepEqual(annotation.regions,['东亚','欧洲']);
  assert.deepEqual(annotation.tags,['消除']);
  const other = data.projects.find(p=>p.id!==seed.id);
  await assert.rejects(post(other.id,'annotations',payload),error(404));
  await assert.rejects(call('annotations',{...payload,regions:Array(21).fill('地区')}),error(400));
  await call('annotations',{key});
  assert.deepEqual((await call('annotations')).records,[]);
});

test('工程对比含文本差异、二进制新增和同版本拒绝', async () => {
  const [copy] = (await call('remix', batch('diff'))).projects;
  assert.deepEqual((await call('compare?other=' + copy.id)).files, []);
  change(copy, '// diff sample');
  fs.writeFileSync(path.join(project.dirOf(copy.id), 'assets', 'pic.png'), Buffer.from([0,1,2,3]));
  const diff = await call('compare?other=' + copy.id);
  assert.equal(diff.files.length, 2);
  assert.match(diff.files.find(f => f.path === file).patch, /\+\/\/ diff sample/);
  assert.equal(diff.files.find(f => f.path === 'assets/pic.png').binary, true);
  assert(diff.additions > 0);
  await assert.rejects(call('compare?other=' + seed.id), error(400));
});

test('参考文件只按选定路径返回，不允许越界或过量引用', async () => {
  const catalog = await call('reference');
  assert(catalog.files.some(f => f.path === file));
  const response = await call('reference', { paths: [file] });
  assert.deepEqual(Buffer.from(response.files[0].data, 'base64'), fs.readFileSync(path.join(project.dirOf(seed.id), file)));
  await assert.rejects(call('reference', { paths: ['../secrets.json'] }), error(404));
  await assert.rejects(call('reference', { paths: Array(9).fill(file) }), error(400));
});

test('收藏、目录、子目录、重命名、私密、封面、归档及恢复真实持久化', async () => {
  const [{ id: parent }] = (await call('folder', { action: 'create', name: '冬季版' })).folders;
  const child = (await call('folder', { action: 'create', name: '第一阶段', parentId: parent })).folders[1].id;
  await call('folder', { action: 'rename', name: '夏季版', id: parent });
  await assert.rejects(call('folder', { action: 'create', name: '夏季版' }), error(409));
  const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lwREkwAAAABJRU5ErkJggg==';
  await call('update', { name: '工作副本', tags: ['消除', '消除'], visibility: 'private', favorite: true,
    folderId: child, description: '测试', gameplay: '三消', cover });
  assert.equal((await call('cover')).bytes.toString('base64'), cover);
  await assert.rejects(call('update', { cover: 'YWJj' }), error(415));
  await assert.rejects(call('update', { folderId: 'absent' }), error(404));
  const read = async () => (await call('list')).items.find(p => p.id === seed.id);
  const found = await read();
  assert.equal(found.favorite, true);
  assert.equal(found.folderId, child);
  assert.deepEqual(found.tags, ['消除']);
  assert.equal(found.visibility, 'private');
  assert.equal(found.name, '工作副本');
  await call('folder', { action: 'delete', id: parent });
  assert.equal((await read()).folderId, null);
  await call('archive', { ids: [seed.id], archived: true });
  assert.equal((await read()).archived, true);
  await call('archive', { ids: [seed.id], archived: false });
  assert.equal((await read()).archived, false);
  assert(fs.existsSync(project.dirOf(seed.id)));
});

test('本机分享创建、撤回与跨构建 ZIP 校验', async () => {
  const first = fakeBuild(seed, 'one'), second = fakeBuild(seed, 'two');
  const items = [first, second].map(j => ({ projectId: seed.id, jobId: j.id, channel: 'applovin' }));
  const { shares } = await call('shares', { action: 'create', name: '试玩组', items });
  await assert.rejects(call('shares', { action:'create',name:'空记录',items:[null] }), error(400));
  await assert.rejects(call('shares', { action:'create',name:'异常记录',items:[{...items[0],channel:'bad'}] }), error(404));
  assert.equal((await call('shares')).shares.length, 1);
  await call('shares', { action: 'revoke', id: shares[0].id });
  assert.equal((await call('shares')).shares.length, 0);
  const zip = await call('zip', { items });
  const entries = unzipSync(zip.bytes);
  assert.equal(Buffer.from(entries[first.id + '/playable.html']).toString(), 'one');
  assert.equal(Buffer.from(entries[second.id + '/playable.html']).toString(), 'two');
  assert.equal(JSON.parse(Buffer.from(entries['manifest.json'])).length, 2);
  await assert.rejects(call('zip', { items: [{ jobId: first.id, channel: 'absent' }] }), error(404));
});

test('重跑指定、全部和失败渠道时带原始构建编号与设置，覆盖失败、取消和部分成功', async () => {
  const job = fakeBuild(seed);
  job.settings = {...job.settings, channels:['applovin','google'], version:'2.7.2'};
  const cfg = { queue: { enqueue:(p,mode,settings,source)=>({id:p.id,mode,settings,source}) } };
  const run = args => call('rerun',{jobId:job.id,...args},cfg);
  const single = await run({channel:'google'});
  assert.equal(single.id,seed.id);
  assert.equal(single.mode,'export');
  assert.deepEqual(single.source,{sourceJobId:job.id});
  assert.equal(single.settings.version,'2.7.2');
  assert.deepEqual(single.settings.channels,['google']);
  assert.deepEqual((await run()).settings.channels,['applovin','google']);
  await assert.rejects(run({failedOnly:true}), error(409));
  job.partial = true;
  job.failures = [{id:'google',channel:'google',error:'测试用失败渠道'}];
  assert.deepEqual((await run({failedOnly:true})).settings.channels,['google']);
  job.status = 'failed';
  assert.deepEqual((await run({failedOnly:true})).settings.channels,['applovin','google']);
  job.status = 'cancelled';
  assert.deepEqual((await run({channel:'applovin'})).settings.channels,['applovin']);
});

test('重跑拒绝混入其他工程、无效渠道、冲突配置、进行中、缺失或被修改的快照', async () => {
  const job = fakeBuild(seed);
  const cfg = { queue: { enqueue(){assert.fail('不可入队')} } };
  const run = (args,extra)=>call('rerun',{jobId:job.id,...args},{...cfg,...extra});
  await assert.rejects(post(data.projects.find(p=>p.id!==seed.id).id,'rerun',{jobId:job.id},cfg),error(404));
  await assert.rejects(run({channel:'invalid'}),error(404));
  await assert.rejects(run({channel:'applovin',failedOnly:true}),error(400));
  await assert.rejects(run({failedOnly:'no'}),error(400));
  await assert.rejects(run({},{busy:()=>true}),error(409));
  job.status='running';
  await assert.rejects(run(),error(409));
  job.status='success';
  job.hasSource=false;
  await assert.rejects(run(),error(409));
  job.hasSource=true;
  fs.appendFileSync(path.join(project.buildDir(job.id),'source',file),'\n// 已更改');
  await assert.rejects(run(),error(409));
});

test('反馈提交、追问、状态、附件下载及工单整包导出', async () => {
  const fileData = Buffer.from('错误日志');
  const issue = await call('feedback', { title: '预览问题', description: '复现步骤', projectId: seed.id,
    category: 'bug', attachments: [{ name: '错误.log', data: fileData.toString('base64') }] });
  assert.equal(issue.status, 'open');
  await call('feedback/update', { id: issue.id, comment: '补充说明' });
  await call('feedback/update', { id: issue.id, status: 'resolved' });
  const thread = await call('feedback?id=' + issue.id);
  assert.equal(thread.comments[0].text, '补充说明');
  assert.equal(thread.status, 'resolved');
  assert.equal((await call('feedback')).items[0].comments, 1);
  const file = await call('feedback/file?id=' + issue.id + '&file=' + issue.attachments[0].id);
  assert.deepEqual(file.bytes, fileData);
  const archive = unzipSync((await call('feedback/export?id=' + issue.id)).bytes);
  assert.equal(Buffer.from(archive['attachments/1-错误.log']).toString(), '错误日志');
  assert.equal(JSON.parse(Buffer.from(archive['feedback.json'])).comments.length, 1);
  await call('feedback/update', { id: issue.id, status: 'closed' });
  await assert.rejects(call('feedback/update', { id: issue.id, comment: '关闭后' }), error(409));
});

test('反馈拒绝无标题、错误邮箱、未授权路径、过多附件，保留已保存记录', async () => {
  const issue = { title: '正常标题', category: 'bug', description: '描述' };
  for (const change of [{ title: '' }, { email: 'bad' }, { attachments: Array(6).fill({}) }])
    await assert.rejects(call('feedback', { ...issue, ...change }), error(400));
  await assert.rejects(call('feedback', { ...issue, attachments: [{ name: '../abc.txt', data: 'YWJj' }] }), error(415));
  await assert.rejects(call('feedback?id=bad'), error(400));
  assert.equal((await call('feedback')).items.length, 1);
});
