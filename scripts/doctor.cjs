'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { root, home, findCLI, environment } = require('../server/project.cjs');
const { scan } = require('../server/engine.cjs');
const { detectCli, loginStatus, cliEnv } = require('../server/codex.cjs');
const { spawnSync } = require('node:child_process');
const versions = environment(),
  cc = findCLI();
function check(test, label, details) {
  console.log((test ? '[OK] ' : '[!]  ') + label + (details ? '    ' + details : ''));
  if (!test) process.exitCode = 1;
}
console.log(
  'PlayCraft Local Studio ' + require('../package.json').version + '   ' + os.platform() + ' ' + os.arch()
);
const [major, minor] = process.versions.node.split('.').map(Number);
check(major > 22 || (major === 22 && minor >= 17), 'Node.js', versions.node);
check(!!cc?.cli, 'Cocos CLI ' + (versions.cli || ''), cc?.cli || '请设置 COCOS_CLI_JS');
check(!!cc?.engineVersion, 'Cocos Engine ' + (versions.engine || ''), cc?.engine || '请设置 COCOS_ENGINE');
for (const lib of ['devkit', 'adsdk', 'ads-tracking']) {
  check(!!versions[lib], '@playcraft/' + lib, versions[lib] || '请安装依赖');
}
check(fs.existsSync(path.join(root, 'node_modules/typescript/bin/tsc')), 'TypeScript');
for (const name of ['index.html', 'studio.js', 'ui.css', 'icons.js'])
  check(fs.statSync(path.join(root, 'web', name)).size > 0, 'web/' + name);
const report = scan(path.join(root, 'templates/cocos'));
check(
  report.success,
  'Cocos ' + versions.template + ' 基础模板',
  report.methods.filter((m) => m.required && m.found).length + ' 项必需埋点'
);
check(fs.existsSync(path.join(root, 'templates/jelly/JellyBoard.ts')), '果冻消消乐模板');
check(fs.existsSync(path.join(root, 'templates/moon/MoonHarbor.ts')), '月港点灯模板');
check(require('./deps.cjs').issues().length===0, '与锁文件一致的本机依赖');
for(const f of ['portal/index.html','portal/main.js','portal/chat.js','portal/works.js','portal/brand/logo.svg'])
  check(fs.existsSync(path.join(root,f)), f);
check(!!require('./browser.cjs').browserPath(),'Chrome 或 Edge 浏览器','自动试玩与录屏需要浏览器');
let temp;
try {
  fs.mkdirSync(home, { recursive: true });
  temp = fs.mkdtempSync(path.join(home, 'doctor-'));
  fs.writeFileSync(path.join(temp, 'write-test'), 'ok', { flag: 'wx' });
  check(true, '工作区可写', home);
} catch (e) {
  check(false, '工作区不可写', e.message);
} finally {
  if (temp) {
    const f = path.join(temp, 'write-test');
    if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(temp);
  }
}
async function desktop(){
  const tool=(file,args,match)=>{
    if(!file)return '';
    const r=spawnSync(file,args,{shell:false,windowsHide:true,timeout:8000,env:cliEnv(),encoding:'utf8',stdio:['ignore','pipe','ignore']});
    return r.status===0?r.stdout?.match(match)?.[0]||'':'';
  };
  const git=tool(require('../server/git-local-repo.cjs').gitLocation(),['--version'],/git version [\.\w-]+/);
  check(!!git,'版本管理',git||'请设置 PLAYCRAFT_GIT_BIN，版本管理需要 Git');
  const ffmpeg=tool(process.env.FFMPEG_PATH&&path.isAbsolute(process.env.FFMPEG_PATH)?process.env.FFMPEG_PATH:'ffmpeg',['-version'],/ffmpeg version [\w.\-+]+/i);
  check(!!ffmpeg,'MP4 录制',ffmpeg||'请设置 FFMPEG_PATH，视频编码需要 FFmpeg');
  const exe=detectCli();
  const version=tool(exe,['--version'],/codex(?:-cli)? [\d.\-\w]+/i);
  check(!!version,'本机模型入口',version||'找不到 Codex，请指定 PLAYCRAFT_CODEX_PATH');
  const signed=exe&&await loginStatus(exe);
  check(signed===true,'Codex 账号',signed===true?'已登录 ChatGPT，未发送模型请求':'请在本机 Codex 应用中检查登录');
  console.log('检查结束。实际模型目录以 Agent 页面显示为准，编译与试玩需要另行验证。');
}
desktop().catch(()=>{console.error('本机工具检测中断，请检查安装和工作区权限。');process.exitCode=1});
