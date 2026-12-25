'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { assert, home, readJSON, jsonWrite, dirOf, AppError, sha } = require('./project.cjs');
const { folder, stat } = require('./workfiles-io.cjs');
const { readBlob } = require('./agent-context.cjs');
const { render, csp } = require('./preview.cjs');

const validId = id => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
const sharePath = (project, id) => '/share/' + project + '/' + id;
const randomId = () => randomBytes(16).toString('hex');
const budget = 64 * 1024 * 1024;
const formats = {
  image:['image/png','image/jpeg','image/webp','image/gif'],
  text:['text/plain','application/json'],
  preview:['text/html'],
};

function directory(projectId, create = false) {
  dirOf(projectId);
  let dir = home;
  for (const part of ['.agent','shares',projectId]) {
    dir = path.join(dir, part);
    if (!create && !stat(dir)) return null;
    folder(dir, create);
  }
  return dir;
}
const visible = (s = '') => String(s).replace(
  /\b(?:Bearer[ \t]+|sk-|(?:access[_-]?token|api[_-]?key)["']?[ \t]*[:=][ \t]*["']?)[^\s"'，。；,;<>]+/gi,
  '[已隐藏]');
const publicFile = ({id,kind,name,bytes}) => ({id,kind,name,bytes});
function summary({id,title,created,path,turns}) {
  const resourceCount = turns.reduce((n,turn) => n + (turn.resources?.length || 0),0);
  return { id, title, created, path, count:turns.length, ...(resourceCount ? {resourceCount} : {}) };
}
function select(dir,id,revoked = false) {
  assert(validId(id),'无效的分享编号。',404);
  const file = dir && path.join(dir,id + (revoked ? '.revoked.json' : '.json'));
  const info = file && fs.lstatSync(file, { throwIfNoEntry:false });
  assert(info?.isFile() && info.nlink === 1, '此分享已经撤销或不存在。',404);
  return file;
}

function readShare(projectId,dir,id) {
  const file = select(dir,id);
  try {
    const data = readJSON(file);
    if (data.id === id && typeof data.title === 'string' && Number.isSafeInteger(data.created) &&
        Array.isArray(data.turns) && data.turns.length && data.turns.length <= 200) {
      const turns = data.turns.map(({question,answer,resources}) => {
        if (typeof question !== 'string' || typeof answer !== 'string') throw new Error();
        if (!resources) return {question,answer};
        if (!Array.isArray(resources) || !resources.every(r => validId(r.id) && typeof r.name === 'string' &&
          Object.hasOwn(formats,r.kind) && formats[r.kind].includes(r.mime) &&
          Number.isSafeInteger(r.bytes) && r.bytes > 0 && r.bytes <= budget && /^[a-f0-9]{64}$/.test(r.sha256)))
          throw new Error();
        return {question,answer,resources};
      });
      return {id,title:data.title,created:data.created,path:sharePath(projectId,id),turns};
    }
  } catch { /* Other snapshots remain available if one file is unreadable. */ }
  throw new AppError('此分享快照暂时无法读取，请在「我的分享」中撤销后重新创建。',409);
}

function list(dir) {
  const items = [], revoked = [], unavailableIds = [];
  for (const entry of dir ? fs.readdirSync(dir,{withFileTypes:true}) : []) {
    if (!entry.isFile()) continue;
    const name = /^([0-9a-f]{32})(\.revoked)?\.json$/.exec(entry.name);
    if (!name) continue;
    const id = name[1];
    if (name[2]) {
      try {
        const {revokedAt} = readJSON(select(dir,id,true));
        if (Number.isSafeInteger(revokedAt)) revoked.push({id,revokedAt});
      } catch { /* A corrupt removal marker never restores a snapshot. */ }
      continue;
    }
    try { items.push(summary(readShare(path.basename(dir),dir,id))); }
    catch (error) {
      if (error.status === 409) unavailableIds.push(id);
      else if (error.status !== 404) throw error;
    }
  }
  items.sort((a,b) => b.created - a.created);
  revoked.sort((a,b) => b.revokedAt - a.revokedAt);
  return {items, ...(revoked.length ? {revoked} : {}),
    ...(unavailableIds.length ? { unavailable:unavailableIds.length,unavailableIds } : {})};
}

// No client path, source URL, job or attachment hash is used here. Resolve the
// explicit choices only from their already-selected, completed conversation turn.
function create(ctx,body) {
  const {project,assistant,data} = ctx;
  const {sessionId,title,turnIds,resourceIds = []} = body;
  const session = assistant.view(project.id).sessions.find(s => s.id === sessionId);
  assert(session,'当前项目没有此会话。',404);
  assert(title === undefined || typeof title === 'string' && title.trim() && title.length <= 100,
    '请输入 1 至 100 个字符的分享标题。');
  assert(Array.isArray(turnIds) && turnIds.length && turnIds.length <= 200 &&
    turnIds.every(id => typeof id === 'string') && new Set(turnIds).size === turnIds.length,
    '请选择 1 至 200 轮对话，每轮只能选择一次。');
  assert(Array.isArray(resourceIds) && resourceIds.length <= 200 &&
    resourceIds.every(id => typeof id === 'string') && new Set(resourceIds).size === resourceIds.length,
    '请选择不超过 200 份附件和试玩，每项只能选择一次。');
  const selected = session.turns.filter(t => turnIds.includes(t.id) && t.status === 'completed');
  assert(selected.length === turnIds.length,'请选择已经完成的对话。');
  const requested = new Set(resourceIds);
  const id = randomId(), blobs = new Map();
  let size = 0;
  function reserve(n) {
    size += n;
    assert(size <= budget,'分享快照超过 64 MiB，请减少对话、附件或试玩数量。',413);
  }
  function add(kind,name,mime,bytes) {
    reserve(bytes.length);
    const key = randomId();
    blobs.set(key,bytes);
    return {id:key,kind,name:visible(name),mime,bytes:bytes.length,sha256:sha(bytes)};
  }
  const turns = selected.map(t => {
    const resources = [];
    for (const [i,meta] of (t.attachments || []).entries()) {
      if (!requested.delete(t.id+':attachment:'+i)) continue;
      const kind = formats.image.includes(meta.mime) ? 'image' : 'text';
      assert(formats[kind].includes(meta.mime),'此附件格式暂不支持分享。');
      const original = readBlob(project.id,meta);
      resources.push(add(kind,meta.name,meta.mime,original));
    }
    if (requested.delete(t.id+':changes')) {
      assert(Array.isArray(t.changes) && t.changes.length,'此轮没有可分享的改动摘要。',409);
      const lines = t.changes.map(({path:rel,added,removed,binary,truncated}) => {
        assert(typeof rel === 'string' && !/[\\:\u0000-\u001f]/.test(rel) &&
          rel.split('/').every(s => s && s !== '.' && s !== '..') &&
          [added,removed].every(n => Number.isSafeInteger(n) && n >= 0),
          '本轮的改动摘要不完整，请取消勾选后重试。',409);
        // Preserve only the public summary. The underlying diff can include
        // source text, patch context, checksums and local revision metadata.
        return visible(rel) + (binary ? '  二进制文件' : truncated && !added && !removed ?
          '  差异过大，行数未知' : '  +' + added + ' / −' + removed);
      });
      resources.push(add('text','本轮改动摘要.txt','text/plain',Buffer.from(lines.join('\n'),'utf8')));
    }
    if (requested.delete(t.id+':preview')) {
      const job = t.jobId && data.jobs.find(j => j.id === t.jobId && j.projectId === project.id &&
        j.sessionId === session.id && j.turnId === t.id && j.status === 'success');
      assert(job,'此轮没有可分享的成功构建。',409);
      const files = [...(job.previews || []),...(job.artifacts || [])];
      const chosen = files.find(f => f.id === 'applovin') || files[0];
      assert(chosen,'此轮试玩暂不可用。',409);
      resources.push(add('preview','本轮试玩','text/html',Buffer.from(render(job,chosen.id),'utf8')));
    }
    const question = visible([t.message,...(t.supplements || [])].filter(Boolean).join('\n') ||
      (resources.length ? '此轮只有附件或引用。' : '此轮只有附件或引用，未包含在分享中。'));
    const answer = visible(t.answer);
    reserve(Buffer.byteLength(question) + Buffer.byteLength(answer));
    return {question,answer,...(resources.length ? {resources} : {})};
  });
  assert(!requested.size,'附件或试玩不属于所选对话。');
  // Generated source titles may be a file name or an unselected first turn.
  const fallback = selected[0].message?.trim().replace(/\s+/g,' ') || '对话分享';
  const snapshot = {id,title:visible(title?.trim() || fallback).slice(0,100).toWellFormed(),
    created:Date.now(),turns,path:sharePath(project.id,id)};
  const dir = directory(project.id,true);
  const written = [];
  try {
    for (const [key,bytes] of blobs) {
      const dest = path.join(dir,id+'-'+key+'.bin');
      fs.writeFileSync(dest,bytes,{flag:'wx'});
      written.push(dest);
    }
    // Commit the manifest last. Until then no resource can be requested.
    jsonWrite(path.join(dir,id+'.json'),snapshot);
  } catch (error) {
    for (const dest of written) fs.unlinkSync(dest);
    throw error;
  }
  return summary(snapshot);
}

function content(ctx,dir,op) {
  const match = /^content\/([0-9a-f]{32})\/([0-9a-f]{32})$/.exec(op);
  assert(match,'无效的分享资源。',404);
  const [,id,key] = match;
  const share = readShare(ctx.project.id,dir,id);
  const resource = share.turns.flatMap(t => t.resources || []).find(r => r.id === key);
  assert(resource,'当前分享不包含此资源。',404);
  const file = path.join(dir,id+'-'+key+'.bin');
  assert(stat(file)?.size === resource.bytes,'分享资源缺失或已更改。',409);
  const bytes = fs.readFileSync(file);
  assert(sha(bytes) === resource.sha256,'分享资源缺失或已更改。',409);
  const playable = resource.kind === 'preview';
  const type = playable ? 'text/html; charset=utf-8' :
    resource.kind === 'text' ? 'text/plain; charset=utf-8' : resource.mime;
  return ctx.send(type,bytes,200,{
    'Content-Security-Policy':playable ? csp : "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'Cross-Origin-Resource-Policy':'same-origin',
  });
}

function revoke(dir,id) {
  // Withdraw access before removing data. The marker has no title, message,
  // file names or references to the source conversation.
  fs.unlinkSync(select(dir,id));
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith(id+'-') && /^[a-f0-9]{32}-[a-f0-9]{32}\.bin$/.test(name))
      fs.unlinkSync(path.join(dir,name));
  }
  jsonWrite(path.join(dir,id+'.revoked.json'),{revokedAt:Date.now()});
  return {id,revoked:true};
}

async function handle(ctx) {
  const {project,op,req,json} = ctx;
  if (req.method === 'POST' && op === 'create') return json(create(ctx,await ctx.body(50000)),201);
  const dir = directory(project.id);
  if (req.method === 'GET') {
    if (op === 'list') return json(list(dir));
    if (op.startsWith('view/')) {
      const share = readShare(project.id,dir,op.slice(5));
      for (const t of share.turns) if (t.resources) t.resources = t.resources.map(publicFile);
      return json(share);
    }
    if (op.startsWith('content/')) return content(ctx,dir,op);
    if (op.startsWith('status/')) {
      select(dir,op.slice(7));
      return json({available:true});
    }
  }
  if (req.method === 'POST' && op === 'revoke') return json(revoke(dir,(await ctx.body()).id));
  if (req.method === 'POST' && op === 'forget') {
    const {id} = await ctx.body();
    fs.unlinkSync(select(dir,id,true));
    return json({id,removed:true});
  }
  throw new AppError('找不到该分享操作。',404);
}
module.exports = {handle};
