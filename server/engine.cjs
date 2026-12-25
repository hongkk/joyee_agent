'use strict';
const fs = require('node:fs'),
  path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { root, cache, findCLI, readJSON, snapshot, sha, jsonWrite, assert } = require('./project.cjs');
const { validateTracking } = require('@playcraft/devkit/core/validators/tracking-validator');
const { padAdsdkCjsFile } = require('@playcraft/devkit/core/engines/cocos/pad-adsdk-cjs');
const themes = require('@playcraft/devkit/core/engines/cocos/theme-assets');
const { writeGeneratedLevels } = require(path.join(
  path.dirname(require.resolve('@playcraft/devkit/core/engines/cocos/theme-assets')), 'theme-levels.js'
));

const folders = { entryFile: 'src/theme/index.ts', sourceDir: 'src/theme' };
const scan = (src) => validateTracking(src, { engine: 'cocos' });
const webDest = (src) => path.join(src, 'build/web-mobile');
const levelsModule = (src) => path.join(src, 'assets/scripts/data/levels.generated.ts');
const webFiles = [
  'index.html',
  'src/settings.json',
  'assets/main/index.js',
  'src/chunks/bundle.js',
  'cocos-js/cc.js',
];
// Hash all output resources, including sub-bundles. Cache entries from an
// older build or with externally changed files always trigger recompilation.
function webDigest(src) {
  const base = webDest(src);
  assert(
    webFiles.every((rel) => fs.existsSync(path.join(base, rel))),
    '编译缺少 web-mobile 必要文件，请查看日志。'
  );
  const hash = createHash('sha256');
  function visit(rel) {
    const full = path.join(base, rel);
    const ent = fs.lstatSync(full);
    assert(!ent.isSymbolicLink(), '缓存目录不允许链接');
    if (ent.isDirectory()) {
      for (const name of fs.readdirSync(full).sort()) visit(rel ? rel + '/' + name : name);
    } else {
      assert(ent.isFile() && ent.nlink === 1, '编译目录存在异常资源或硬链接');
      hash.update(rel + '\0' + ent.size + '\0').update(fs.readFileSync(full));
    }
  }
  visit('');
  return hash.digest('hex');
}
const libVersion = (name) =>
  readJSON(path.join(root, 'node_modules/@playcraft', name, 'package.json')).version;
function engineKey(sourceHash, cc) {
  return sha(
    [
      sourceHash,
      cc.cli,
      cc.version,
      cc.engineVersion,
      cc.engine,
      libVersion('devkit'),
      libVersion('adsdk'),
      libVersion('ads-tracking'),
      'site.v1',
    ].join('\n')
  );
}
function configure(src, logs) {
  for (const pkg of ['adsdk', 'ads-tracking']) {
    const from = path.join(root, 'node_modules/@playcraft', pkg);
    const to = path.join(src, 'node_modules/@playcraft', pkg);
    fs.cpSync(from, to, {
      recursive: true,
      dereference: true,
      filter: (n) => !path.relative(from, n).split(path.sep).includes('node_modules'),
    });
  }
  padAdsdkCjsFile(src);
  // cocos-cli on Windows misreads the ESM package's file: URL. Resolve the
  // project's direct import to the same CJS module the ad SDK already uses.
  const trackingFile = path.join(src, 'node_modules/@playcraft/ads-tracking/package.json');
  const specTracking = readJSON(trackingFile);
  delete specTracking.module;
  specTracking.exports['.'] = { types: './dist/index.d.ts', default: './dist/index.js' };
  jsonWrite(trackingFile, specTracking);
  const name = themes.detectCurrentTheme(src, folders) || 'default';
  assert(/^[\w.-]+$/.test(name) && !name.includes('..'), '无效的主题目录');
  const payload = themes.loadThemePayload(src, name, folders);
  const generated = path.join(src, 'assets/scripts/platform/theme.generated.ts');
  if (fs.existsSync(generated))
    themes.writeGeneratedThemeModule(generated, { ...payload, assetRecordByPath: {} });
  const levels = levelsModule(src);
  if (fs.existsSync(levels) && Array.isArray(payload.levels)) {
    writeGeneratedLevels(levels, payload.levels);
    logs('同步关卡 ' + payload.levels.length + ' 个 · 临时编译副本');
  }
  const config = path.join(src, 'build-configs/web-mobile.json');
  const spec = readJSON(config);
  // Never let a user-supplied output path point outside this temporary project.
  Object.assign(spec, {
    platform: 'web-mobile',
    buildPath: 'project://build',
    outputName: 'web-mobile',
    taskName: 'web-mobile',
    server: '',
  });
  jsonWrite(config, spec);
  logs('主题 ' + name + ' · 运行库 ' + libVersion('adsdk') + ' · 打点 ' + libVersion('ads-tracking'));
  return payload;
}
function runCLI(cc, src, hooks) {
  const tmp = path.join(cache, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const env = {
    ...require('./build-env.cjs').buildEnv(),
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    CI: 'true',
    npm_config_cache: path.join(cache, 'npm'),
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    SENTRY_DSN: '',
    COCOS_CLI_TELEMETRY_DISABLED: '1',
  };
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  env[key] = [path.join(root, 'node_modules/.bin'), path.join(cc.dir, 'node_modules/.bin'), env[key]].join(
    path.delimiter
  );
  const args = [cc.cli, '--no-interactive'];
  if (process.env.COCOS_ENGINE) args.push('--engine-path', cc.engine);
  args.push(
    'build',
    '--project',
    src,
    '--platform',
    'web-mobile',
    '--build-config',
    path.join(src, 'build-configs/web-mobile.json')
  );
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: src,
      windowsHide: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    hooks.child?.(child);
    const errors = [];
    let prev = 0,
      expired = false;
    const t = setTimeout(
      () => {
        expired = true;
        child.kill();
      },
      15 * 60 * 1000
    );
    const handle = (line) => {
      line = line
        .replace(/\x1b\[[0-9;]+m/g, '')
        .trim()
        .slice(0, 1600);
      if (!line) return;
      hooks.log(line);
      if (/error TS\d+|\[error\]|Error:|^Error\b|^Reason:|Failed to build/i.test(line)) errors.push(line);
      const done = line.match(/(\d{1,3})%\s*-/);
      if (done && Number(done[1]) > prev) {
        prev = Number(done[1]);
        hooks.progress('Cocos 编译', Math.min(62, 13 + Math.floor(prev * 0.5)));
      }
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      let pending = '';
      stream.on('data', (s) => {
        const rows = (pending + s).split(/[\n\r]+/);
        pending = rows.pop().slice(-3200);
        rows.forEach(handle);
      });
      stream.on('end', () => {
        if (pending) handle(pending);
      });
    }
    child.once('error', (error) => {
      clearTimeout(t);
      reject(error);
    });
    child.once('close', (code) => {
      hooks.child?.(null);
      clearTimeout(t);
      if (expired) return reject(new Error('引擎编译超时，已停止。请查看最近的编译日志。'));
      if (code !== 0) {
        let message = errors.find((s) => /error TS\d+|^Reason:/.test(s)) || errors.at(-1) || '请查看编译日志';
        if (errors.some((s) => s.includes('EPERM') && /engine.*library/.test(s)))
          message = 'Cocos 引擎的素材缓存目录不可写，请用当前用户可写的 Cocos CLI 运行。';
        reject(new Error('Cocos 编译失败（退出码 ' + code + '）：' + message.slice(0, 320)));
      } else if (!webFiles.every((rel) => fs.existsSync(path.join(webDest(src), rel))))
        reject(new Error('编译缺少 web-mobile 必要文件，请查看日志。'));
      else resolve();
    });
  });
}
async function compile(source, { force = false, progress, log, child, tracking, expectedHash }) {
  const cc = findCLI();
  assert(cc, '没有找到 Cocos CLI。请设置 COCOS_CLI_JS 指向 cocos-cli/dist/cli.js。');
  progress('检查工程', 4);
  const report = scan(source);
  tracking?.(report);
  const required = report.methods.filter((x) => x.required);
  log(
    '扫描 ' +
      report.stats.scannedFiles +
      ' 个脚本 · 必需埋点 ' +
      required.filter((x) => x.found).length +
      '/' +
      required.length
  );
  for (const w of report.warnings) log(w);
  assert(report.success, report.errors.join(' · '));
  const sourceHash = snapshot(source);
  if (expectedHash) assert(sourceHash === expectedHash, '工程快照与提交时的摘要不一致，请重新构建。');
  const key = engineKey(sourceHash, cc);
  const manifest = path.join(cache, key + '.json');
  if (!force && fs.existsSync(manifest)) {
    try {
      const entry = readJSON(manifest);
      assert(/^engine-[A-Za-z0-9_-]+$/.test(entry.dir) && entry.sourceHash === sourceHash, '缓存索引无效');
      const src = path.join(cache, entry.dir);
      assert(!fs.lstatSync(src).isSymbolicLink() && webDigest(src) === entry.webHash, '缓存资源发生变化');
      const payload = themes.loadThemePayload(
        source,
        themes.detectCurrentTheme(source, folders) || 'default',
        folders
      );
      if (payload.levels?.length && fs.existsSync(levelsModule(source))) {
        assert(entry.levelsHash === sha(JSON.stringify(payload.levels)), '缓存未同步当前关卡');
      }
      progress('复用已编译资源', 61);
      log('源码、引擎版本与编译资源摘要一致，复用 web-mobile · ' + sourceHash.slice(0, 12));
      return { src, sourceHash, reused: true, payload, report };
    } catch (e) {
      log('缓存不可复用，将完整编译 · ' + e.message);
    }
  }
  progress('准备独立构建目录', 8);
  const src = fs.mkdtempSync(path.join(cache, 'engine-'));
  const copied = snapshot(source, src);
  assert(sourceHash === copied, '准备编译时源码发生变化，请重新编译。');
  const payload = configure(src, log);
  progress('Cocos 编译', 12);
  log('Cocos CLI ' + cc.version + ' · 引擎 ' + (cc.engineVersion || '自动') + ' · web-mobile');
  await runCLI(cc, src, { progress, log, child });
  jsonWrite(manifest, {
    dir: path.basename(src), sourceHash, webHash: webDigest(src),
    ...(payload.levels?.length ? { levelsHash: sha(JSON.stringify(payload.levels)) } : {}),
  });
  return { src, sourceHash, reused: false, payload, report };
}
module.exports = { runCLI, compile, folders, scan, webDest, webDigest, engineKey };
