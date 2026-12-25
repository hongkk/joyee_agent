'use strict';
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const { zipSync } = require('fflate');
const { spawn } = require('node:child_process');
const {
  root,
  home,
  assert,
  AppError,
  settings,
  initialize,
  dirOf,
  snapshot,
  sourceText,
  walk,
  environment,
  title,
  makeProject,
  channelList,
} = require('./project.cjs');
const { scan } = require('./engine.cjs');
const { getFile } = require('./pack.cjs');
const { csp, render } = require('./preview.cjs');
const { jobs, active, logPath } = require('./jobs.cjs');
const portal = require('./portal.cjs');
const { initializeProject } = require('./agent-git.cjs');
const services = new Set(['workfiles','skills','works','media','pages','params','delivery','playtest','runtime','importer','shares','manage','mcp','references']);

const staticFiles = {
  '/classic/': ['index.html', 'text/html; charset=utf-8'],
  '/classic': ['index.html', 'text/html; charset=utf-8'],
  '/ui.css': ['ui.css', 'text/css; charset=utf-8'],
  '/studio.js': ['studio.js', 'application/javascript; charset=utf-8'],
  '/icons.js': ['icons.js', 'application/javascript; charset=utf-8'],
  '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/jelly.svg': ['jelly.svg', 'image/svg+xml'],
};
const pageCsp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'self'; frame-ancestors 'none'; form-action 'self'";
function send(res, mime, body, code = 200, extra = {}) {
  res.writeHead(code, {
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': pageCsp,
    ...extra,
  });
  res.end(body);
}
const json = (res, obj, code = 200) =>
  send(res, 'application/json; charset=utf-8', JSON.stringify(obj), code);
const download = (res, name, data) =>
  send(res, name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream', data, 200, {
    'Content-Disposition': 'attachment; filename="' + String(name).replace(/[^a-zA-Z0-9._-]/g,'_') +
      '"; filename*=UTF-8\'\'' + encodeURIComponent(name).replace(/['()*]/g,s=>'%'+s.charCodeAt(0).toString(16)),
  });
async function body(req, limit=30000) {
  assert(
    (req.headers['content-type'] || '').split(';')[0].trim() === 'application/json',
    '需要 JSON 请求',
    415
  );
  let n = 0;
  const chunks = [];
  for await (const chunk of req) {
    n += chunk.length;
    assert(n <= Math.min(limit, 128*1024*1024), '请求体过大', 413);
    chunks.push(chunk);
  }
  let b;
  try {
    b = JSON.parse(Buffer.concat(chunks).toString());
  } catch {}
  assert(b && typeof b === 'object' && !Array.isArray(b), '请求内容错误');
  return b;
}
function current(p, hash) {
  const directory = dirOf(p.id);
  let sourceHash = null,
    issue = '';
  try {
    if (!fs.existsSync(directory)) issue = '工程目录不存在';
    else if (hash) sourceHash = snapshot(directory);
  } catch (e) {
    issue = e.message;
  }
  return { ...p, directory, sourceHash, issue };
}
function frontend(baseURL) {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [baseURL], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [baseURL], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  }
}
function createStudio({ demo = true, agentOptions = {} } = {}) {
  let data, queue, assistant;
  let closing = false, pendingWrites = 0;
  function busy(id) {
    return Boolean(assistant?.busy(id)) || data.jobs.some(j=>j.projectId===id && active(j));
  }
  const app = http.createServer(async (req, res) => {
    try {
      const port = req.socket.localPort,
        host = req.headers.host;
      assert(['127.0.0.1:' + port, 'localhost:' + port].includes(host), '仅允许本机访问', 403);
      const address = 'http://' + host;
      if (req.headers.origin) assert(req.headers.origin === address, '请在本地工作台内操作', 403);
      if (req.headers['sec-fetch-site'] === 'cross-site')
        assert(req.method === 'GET' && /^\/(?:agent|share\/[a-f0-9]{12}\/[a-f0-9]{32})?(?:\?|$)/.test(req.url), '不接受跨站请求', 403);
      const url = new URL(req.url, address),
        u = url.pathname;
      const get = req.method === 'GET',
        post = req.method === 'POST';
      assert(get || post, '请求方法不支持', 405);
      assert(!closing,'工作台正在关闭，请稍后重新连接。',503);
      if (post) {
        pendingWrites++;
        res.once('close',()=>{pendingWrites--});
      }
      if(get && portal.serve(u,res,send)) return;
      if (get && Object.hasOwn(staticFiles, u)) {
        const [file, mime] = staticFiles[u];
        return send(res, mime, fs.readFileSync(path.join(root, 'web', file)));
      }
      if (get && u === '/api/resources') return json(res,await require('./system-resources.cjs').getResources());
      if (get && u === '/api/health')
        return json(res, {
          ok: true,
          app: 'playcraft-local-studio',
          version: require('../package.json').version,
        });
      if (get && u === '/api/state') {
        const brief = url.searchParams.has('brief');
        return json(res, {
          environment: environment(),
          home,
          channels: channelList,
          projects: data.projects.map((p) => current(p, !brief)),
          sessions: assistant?.list() || [],
          jobs: data.jobs,
        });
      }
      if (post && u === '/api/projects') {
        const args = await body(req);
        assert(!data.projects.some((p) => p.name === title(args.name)), '工程名已存在，请换一个名称。', 409);
        const p = makeProject(args.name, args.kind);
        initializeProject(p);
        data.projects.unshift(p);
        queue.save();
        const job = args.build === false ? null : queue.enqueue(p, 'preview');
        return json(res, { project: current(p, true), job }, 201);
      }
      let m = u.match(/^\/api\/projects\/([a-f0-9]{12})\/([a-z]+)(?:\/(.*))?$/);
      if (m && (services.has(m[2]) || m[2]==='agent'||m[2]==='design')) {
        const project = data.projects.find(p=>p.id===m[1]);
        assert(project,'找不到工程',404);
        const service = m[2]==='agent' ? assistant : m[2]==='design' ? assistant?.design : require('./'+m[2]+'.cjs');
        assert(service?.handle,'本机未启用该模块',503);
        return await service.handle({
          req,res,url,op:m[3]||'',project,dir:dirOf(project.id),queue,data,
          body:limit=>body(req,limit),json:(v,s)=>json(res,v,s),send:(...args)=>send(res,...args),
          download:(...args)=>download(res,...args),busy:(id=project.id)=>busy(id),
          refresh:()=>current(project,true), assistant
        });
      }
      m = u.match(/^\/api\/projects\/([a-f0-9]{12})\/(files|source\.zip|tracking|build|settings|rename)$/);
      if (m) {
        const p = data.projects.find((p) => p.id === m[1]);
        assert(p, '找不到工程', 404);
        const src = dirOf(p.id),
          op = m[2];
        if (get && op === 'source.zip')
          return download(res, 'cocos-' + p.id + '.zip', snapshot(src, null, true));
        if (get && op === 'files') {
          if (url.searchParams.has('path'))
            return json(res, { text: sourceText(p.id, url.searchParams.get('path')) });
          return json(res, {
            files: walk(src).map((name) => ({ name, size: fs.statSync(path.join(src, name)).size })),
          });
        }
        if (get && op === 'tracking') return json(res, scan(src));
        if (post && op === 'settings') {
          p.settings = settings(await body(req));
          queue.save();
          return json(res, p.settings);
        }
        if (post && op === 'rename') {
          const name = title((await body(req)).name);
          assert(!data.projects.some((q) => q.name === name && p !== q), '工程名已存在，请换一个名称。', 409);
          p.name = name;
          queue.save();
          return json(res, p);
        }
        if (post && op === 'build') {
          const request = await body(req);
          assert(!assistant?.busy(p.id),'请等待当前对话结束，或先停止执行。',409);
          return json(res, queue.enqueue(p, request.mode, request.settings), 202);
        }
      }
      m = u.match(/^\/api\/jobs\/([a-f0-9]{12})\/(log|cancel|all\.zip|download|view|report)(?:\/([a-z]+(?:-[A-Z0-9]{1,16})?))?$/);
      if (m) {
        const job = queue.find(m[1]);
        assert(job, '没有这条构建记录', 404);
        const [, id, op, channel] = m;
        if (get && op === 'log') {
          const file = logPath(job);
          const contents = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '暂无构建日志';
          return send(res, 'text/plain; charset=utf-8', contents);
        }
        if (post && op === 'cancel') {
          await body(req);
          return json(res, queue.cancel(job));
        }
        if (get && op === 'view') {
          return send(res, 'text/html; charset=utf-8', render(job, channel), 200, {
            'Content-Security-Policy': csp,
          });
        }
        if (get && op === 'download') {
          const file = getFile(job, channel);
          return download(res, file.meta.filename, file.data);
        }
        if (get && op === 'report')
          return download(res, 'checks-' + id + '.json', Buffer.from(JSON.stringify(job, null, 2)));
        if (get && op === 'all.zip') {
          assert(job.status === 'success' && job.artifacts?.length, '本次构建没有导出包', 404);
          const files = {};
          for (const item of job.artifacts) files[item.filename] = getFile(job, item.id).data;
          files['checks.json'] = Buffer.from(
            JSON.stringify(
              {
                id,
                sourceHash: job.sourceHash,
                settings: job.settings,
                artifacts: job.artifacts,
                failures: job.failures || [],
                partial: job.partial || false,
                tracking: job.report,
              },
              null,
              2
            )
          );
          return download(
            res,
            'playable-' + job.projectId + '-v' + job.settings.version + '.zip',
            Buffer.from(zipSync(files, { level: 0 }))
          );
        }
      }
      throw new AppError('没有这个页面', 404);
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      if (!res.headersSent)
        json(
          res,
          { error: e instanceof AppError ? e.message : '本地文件或工作台异常，请检查工程和控制台日志。' },
          e.status || 500
        );
      else res.end();
    }
  });
  app.once('listening', () => {
    data = initialize();
    queue = jobs(data);
    const seeded = demo && !data.projects.length;
    if (seeded) data.projects.push(makeProject('果冻消消乐', 'jelly'));
    for(const project of data.projects)initializeProject(project);
    if (fs.existsSync(path.join(__dirname,'agent.cjs'))) {
      assistant = require('./agent.cjs').createAgent(data,queue,agentOptions);
    }
    queue.save();
    if (seeded && !data.jobs.length && environment().installed) {
      queue.enqueue(data.projects[0], 'preview');
    }
  });
  app.stopIfIdle = () => {
    if(!data || closing || pendingWrites || data.projects.some(p=>busy(p.id)) ||
      require('./playtest.cjs').hasRunningTask()||require('./references.cjs').hasTasks())return false;
    app.stop();
    return true;
  };
  app.stop = () => {
    if(closing)return;
    closing = true;
    assistant?.stop();
    if (fs.existsSync(path.join(__dirname,'playtest.cjs'))) require('./playtest.cjs').shutdown?.();
    queue?.shutdown();
    app.close();
  };
  app.once('close',()=>assistant?.stop());
  return app;
}
if (require.main === module) {
  const port = Number(process.env.PLAYCRAFT_PORT || 4380);
  assert(Number.isInteger(port) && port >= 1024 && port < 65536, '无效的 PLAYCRAFT_PORT');
  const app = createStudio(),
    url = 'http://127.0.0.1:' + port + '/';
  const open = process.argv.includes('--open') && process.env.PLAYCRAFT_NO_OPEN !== '1';
  async function problem(e) {
    if (e.code === 'EADDRINUSE'||e.status===409) {
      try {
        const status = await (await fetch(url + 'api/health', { signal: AbortSignal.timeout(2000) })).json();
        if (status.app === 'playcraft-local-studio') {
          const state=await (await fetch(url+'api/state?brief',{signal:AbortSignal.timeout(4500)})).json();
          if(status.version!==require('../package.json').version||path.resolve(state.home)!==home){
            console.error('端口 '+port+' 已由另一版本或工作区使用，请先关闭旧服务。');
            process.exitCode=1;return;
          }
          console.log('工作台正在运行 ' + url);
          if (open) frontend(url+'agent');
          return;
        }
      } catch {}
      console.error(e.status===409?e.message:'本地端口 ' + port + ' 已被占用，请设置其它 PLAYCRAFT_PORT');
    } else console.error(e);
    process.exitCode = 1;
  }
  require('./instance.cjs').claimWorkspace(home,app.stopIfIdle).then(()=>{
    app.on('error',problem);
    app.listen(port, '127.0.0.1', () => {
      console.log('PlayCraft Local Studio   ' + url + 'agent\n数据目录  ' + home + '\nCtrl+C 安全退出');
      if (open) frontend(url+'agent');
    });
    for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.stop());
  }).catch(problem);
}
module.exports = { createStudio };
