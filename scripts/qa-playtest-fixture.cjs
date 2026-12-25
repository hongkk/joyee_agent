'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync } = require('fflate');
const root = path.resolve(__dirname, '..');

function fixture() {
  const base = path.join(root, '.local', 'playtest');
  fs.mkdirSync(base, { recursive: true });
  process.env.PLAYCRAFT_HOME = fs.mkdtempSync(path.join(base, 'smoke-'));
  const p = require('../server/project.cjs');
  if (p.home !== process.env.PLAYCRAFT_HOME) throw new Error('请在引入服务器前调用 fixture()，避免使用原工程');
  const sample = path.join(root, 'release', 'JellyPop-6-channels.zip');
  if (!fs.existsSync(sample)) throw new Error('请将 JellyPop-6-channels.zip 放在 release/ 再运行独立录像测试。');
  const files = unzipSync(fs.readFileSync(sample));
  const manifest = JSON.parse(Buffer.from(files['checks.json']).toString('utf8'));
  const state = p.initialize();
  const project = p.makeProject('试玩录像 QA', 'jelly');
  const job = { ...manifest, projectId: project.id, id: p.shortId(), status: 'success', mode: 'export', created: Date.now() };
  project.previewId = job.id;
  const dest = path.join(p.buildDir(job.id), 'files');
  fs.mkdirSync(dest, { recursive: true });
  for (const meta of job.artifacts) {
    if (!/^[\w.-]+\.(html|zip)$/.test(meta.filename) || p.sha(files[meta.filename]) !== meta.sha256) {
      throw new Error('样例包校验失败');
    }
    fs.writeFileSync(path.join(dest, meta.filename), files[meta.filename]);
  }
  state.projects.push(project);
  state.jobs.push(job);
  p.jsonWrite(p.stateFile, state);
  return { project, job, home: p.home, state };
}
module.exports = { fixture };
