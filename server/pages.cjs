'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {
  root, home, base, title, dirOf, buildDir, AppError, assert, jsonWrite, readJSON,
  shortId, snapshot, settings, sha,
} = require('./project.cjs');

const storage = path.join(home, 'pages');
const indexFile = path.join(storage, 'index.json');
const idPattern = /^[\da-f]{12}$/;
const blankLibrary = () => ({ schema: 1, folders: [], meta: {}, shares: [] });

function readLibrary() {
  if (!fs.existsSync(indexFile)) return blankLibrary();
  const lib = readJSON(indexFile);
  assert(lib.schema === 1 && Array.isArray(lib.folders) && lib.meta && Array.isArray(lib.shares),
    '作品库索引格式错误，已停止操作以保护数据。', 409);
  return lib;
}
function saveLibrary(lib) {
  fs.mkdirSync(storage, { recursive: true });
  jsonWrite(indexFile, lib);
}
function cleanText(str, max, label, required = false) {
  assert(typeof str === 'string', label + '格式错误');
  const result = str.trim();
  assert(!required || result, '请填写' + label);
  assert(!result.includes('\0') && [...result].length <= max, label + '最多 ' + max + ' 个字符');
  return result;
}
function lookUp(ctx, id) {
  const project = ctx.data.projects.find(p => p.id === id);
  assert(project && idPattern.test(id), '找不到工程', 404);
  return project;
}
function getTags(value) {
  assert(Array.isArray(value) && value.length <= 20, '标签最多 20 个');
  return [...new Set(value.map(x => cleanText(x, 24, '标签', true)))];
}
function metadata(lib, project) {
  const meta = lib.meta[project.id] || {};
  return {
    description: meta.description ?? project.remix?.description ?? '',
    tags: meta.tags ?? project.remix?.tags ?? [],
    gameplay: meta.gameplay ?? project.remix?.gameplay ?? '',
    visibility: meta.visibility ?? project.remix?.visibility ?? 'team',
    folderId: meta.folderId || null, favorite: !!meta.favorite,
    archived: !!meta.archived, autoCover: meta.autoCover !== false, cover: meta.cover || null,
    views: meta.views || 0, plays: meta.plays || 0, updated: meta.updated || project.created,
  };
}
function projectRow(ctx, lib, project) {
  const props = metadata(lib, project);
  const jobs = ctx.data.jobs.filter(j => j.projectId === project.id);
  const latest = jobs.find(j => j.status === 'success' && j.id === project.previewId);
  const templateId = project.remix?.templateId || project.id;
  const sourceId = project.remix?.sourceId || null;
  return {
    ...props, id: project.id, name: project.name, kind: project.kind, created: project.created,
    sourceId, templateId, branch: project.remix?.branch || 'main', sourceHash: project.remix?.sourceHash,
    sourceJobId: project.remix?.sourceJobId || null,
    template: ctx.data.projects.find(p => p.id === templateId)?.name || project.remix?.template || project.name,
    updated: Math.max(props.updated, project.updated || 0, jobs[0]?.ended || jobs[0]?.created || 0),
    previewId: latest?.id || null, busy: ctx.busy(project.id),
    buildCount: jobs.filter(j => j.mode === 'export').length,
    engine: 'Cocos', projectType: project.projectType === 'external' ? 'external' : 'internal',
    missing: !fs.existsSync(dirOf(project.id)),
  };
}
function list(ctx) {
  const lib = readLibrary();
  return { items: ctx.data.projects.map(p => projectRow(ctx, lib, p)), folders: lib.folders };
}
// Notes belong to individual local sources. Nothing here claims platform
// delivery, impressions, or a model-generated analysis.
function annotations(ctx, args) {
  const lib = readLibrary();
  lib.annotations ??= {};
  if (args) {
    const projectId = ctx.project.id;
    const key = cleanText(args.key, 3072, '素材编号', true);
    if (!/^(?:work|media|record)-[^\r\n]+$/.test(key)) {
      const job = ctx.data.jobs.find(j => j.projectId === projectId && j.status === 'success'
        && j.id === key.slice(0,12));
      assert(job && [...(job.artifacts || []), ...(job.previews || [])].some(f => key === job.id + '-' + f.id),
        '该创意不属于此工程', 404);
    }
    const id = sha(projectId + '/' + key);
    const record = {
      projectId, key, regions: getTags(args.regions || []), tags: getTags(args.tags || []),
      game: cleanText(args.game ?? '', 80, '游戏名称'), summary: cleanText(args.summary ?? '', 3000, '创意概览'),
      updated: Date.now(),
    };
    if (!record.regions.length && !record.tags.length && !record.game && !record.summary)
      delete lib.annotations[id];
    else lib.annotations[id] = record;
    saveLibrary(lib);
    return { record };
  }
  const allowed = new Set(ctx.data.projects.filter(p => p.id === ctx.project.id ||
    (!metadata(lib,p).archived && metadata(lib,p).visibility === 'team')).map(p => p.id));
  return { records: Object.values(lib.annotations).filter(x => allowed.has(x.projectId)) };
}
function updateProject(ctx, args) {
  const lib = readLibrary(), p = ctx.project;
  const props = metadata(lib, p);
  if ('favorite' in args) {
    assert(typeof args.favorite === 'boolean', '收藏状态无效');
    props.favorite = args.favorite;
  }
  if ('folderId' in args) {
    assert(args.folderId === null || lib.folders.some(x => x.id === args.folderId), '目录不存在', 404);
    props.folderId = args.folderId;
  }
  if ('description' in args) props.description = cleanText(args.description, 2048, '描述');
  if ('gameplay' in args) props.gameplay = cleanText(args.gameplay, 40, '玩法');
  if ('tags' in args) props.tags = getTags(args.tags);
  if ('visibility' in args) {
    assert(['team', 'private'].includes(args.visibility), '可见性设置无效');
    props.visibility = args.visibility;
  }
  if ('autoCover' in args) {
    assert(typeof args.autoCover === 'boolean', '封面设置无效');
    props.autoCover = args.autoCover;
  }
  const name = 'name' in args ? title(args.name) : p.name;
  if (name !== p.name) {
    assert(!ctx.busy(p.id), '项目正在编辑或构建中，稍后再重命名。', 409);
    assert(!ctx.data.projects.some(x => x.name === name && x.id !== p.id), '工程名已存在，请换一个名称。', 409);
  }
  if ('cover' in args) props.cover = require('./pages-files.cjs').saveCover(p.id, args.cover);
  const previous = p.name;
  if (name !== previous) {
    p.name = name;
    try { ctx.queue.save(); } catch (e) { p.name = previous; throw e; }
  }
  if (Object.keys(args).some(k => k !== 'favorite')) props.updated = Date.now();
  lib.meta[p.id] = props;
  try { saveLibrary(lib); } catch (e) {
    if (name !== previous) { p.name = previous; ctx.queue.save(); }
    throw e;
  }
  return projectRow(ctx, lib, p);
}
function track(ctx, args) {
  const lib = readLibrary(), props = metadata(lib, ctx.project);
  assert(['views', 'plays'].includes(args.type), '未知统计类型');
  if (args.type === 'plays') assert(ctx.project.previewId, '此工程暂无预览', 409);
  props[args.type]++;
  lib.meta[ctx.project.id] = props;
  saveLibrary(lib);
  return { views: props.views, plays: props.plays };
}
function archive(ctx, args) {
  const lib = readLibrary();
  assert(typeof args.archived === 'boolean' && Array.isArray(args.ids)
    && args.ids.length && args.ids.length <= 250, '请重新选择作品');
  const ids = [...new Set(args.ids)];
  for (const id of ids) {
    const p = lookUp(ctx, id);
    assert(!ctx.busy(id), p.name + ' 正在编辑或构建中，请稍后重试。', 409);
    lib.meta[id] = { ...metadata(lib, p), archived: args.archived, updated: Date.now() };
  }
  saveLibrary(lib);
  return { ids };
}
function folder(args) {
  const lib = readLibrary(), action = args.action;
  const found = lib.folders.find(x => x.id === args.id);
  assert(['create', 'rename', 'delete'].includes(action), '无效目录操作');
  if (action !== 'create') assert(found, '目录不存在', 404);
  if (action === 'delete') {
    // Folders are a local index. Removing one never deletes any game or source.
    const remove = new Set([found.id]);
    for (const f of lib.folders) if (remove.has(f.parentId)) remove.add(f.id);
    lib.folders = lib.folders.filter(f => !remove.has(f.id));
    for (const props of Object.values(lib.meta)) if (remove.has(props.folderId)) props.folderId = null;
  } else {
    const name = cleanText(args.name, 40, '目录名称', true);
    const parentId = action === 'create' ? args.parentId ?? null : found.parentId;
    let node = parentId, depth = 0;
    while (node !== null) {
      const parent = lib.folders.find(f => f.id === node);
      assert(parent, '上级目录不存在', 404);
      assert(++depth < 8, '目录最多 8 层');
      node = parent.parentId;
    }
    assert(!lib.folders.some(f => f.parentId === parentId && f.name === name
      && (action === 'create' || f !== found)), '目录已存在，请更换名称', 409);
    if (found && action === 'rename') found.name = name;
    else lib.folders.push({ id: shortId(), parentId, name });
  }
  saveLibrary(lib);
  return { folders: lib.folders };
}
function remix(ctx, args) {
  const { data, project: source } = ctx;
  const idempotency = args.requestId;
  assert(!idempotency || typeof idempotency === 'string' && /^[\w-]{8,72}$/.test(idempotency),
    '创建请求编号无效');
  const signature = sha(JSON.stringify(args));
  if (idempotency) {
    const existing = data.projects.filter(p => p.remix?.requestId === idempotency);
    if (existing.length) {
      assert(existing.every(p => p.remix.sourceId === source.id && p.remix.signature === signature),
        '创建请求已使用，请刷新后重试。', 409);
      return { projects: existing, duplicate: true };
    }
  }
  const lib = readLibrary(), original = projectRow(ctx, lib, source);
  const jobs = data.jobs;
  let job = null, sourceDir = dirOf(source.id);
  if (args.jobId) {
    job = jobs.find(j => j.id === args.jobId && j.projectId === source.id);
    assert(job && job.status === 'success' && job.sourceHash, '当前项目没有该成功构建', 404);
    if (job.hasSource) sourceDir = path.join(buildDir(job.id), 'source');
  }
  if (!job?.hasSource) assert(!ctx.busy(source.id), '项目正在编辑或构建中，请稍后再创建副本。', 409);
  assert(fs.existsSync(sourceDir), '没有找到基础版本的源码', 404);
  const sourceHash = snapshot(sourceDir);
  assert(!job || sourceHash === job.sourceHash, '历史源码已不可用，无法按该版本创建。请改用当前工程。', 409);
  assert(!args.sourceHash || args.sourceHash === sourceHash, '基础版本已更新，请重新选择。', 409);
  const rows = args.items;
  assert(Array.isArray(rows) && rows.length && rows.length <= 12, '每次可以创建 1 至 12 个 Remix');
  const names = new Set(data.projects.map(p => p.name));
  const branches = new Set(data.projects.filter(p => p.remix?.templateId === original.templateId)
    .map(p => p.remix.branch.toLowerCase()));
  const visibility = args.visibility ?? original.visibility;
  assert(['team', 'private'].includes(visibility), '可见性设置无效');
  const tags = getTags(args.tags ?? original.tags);
  const drafts = rows.map(entry => {
    assert(entry && typeof entry === 'object', '请检查名称和分支名字');
    const name = title(entry.name);
    assert(!names.has(name), '工程名已存在，请更换名称。' + name, 409);
    names.add(name);
    const suffix = cleanText(entry.branch, 96, '分支名字', true).replace(/^remix\//, '');
    assert(/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(suffix)
      && !/^(?:aux|con|prn|nul|lpt\d|com\d)$/i.test(suffix), '请使用有效的分支名字，仅支持字母、数字、连字符和下划线');
    const branch = 'remix/' + suffix;
    assert(!branches.has(branch.toLowerCase()), '分支名字已存在，请更换。' + branch, 409);
    branches.add(branch.toLowerCase());
    return {
      id: shortId(), name, kind: source.kind, projectType: original.projectType, created: Date.now(), previewId: null,
      settings: settings(job?.settings ?? source.settings),
      remix: {
        sourceId: source.id, sourceHash, sourceJobId: job?.id || null,
        templateId: original.templateId, template: original.template,
        branch, tags, visibility, description: original.description, gameplay: original.gameplay,
        ...(idempotency ? { requestId: idempotency, signature } : {}),
      },
    };
  });
  const created = [];
  try {
    for (const project of drafts) {
      const dest = dirOf(project.id);
      fs.mkdirSync(dest);
      created.push(dest);
      const copied = snapshot(sourceDir, dest);
      assert(copied === sourceHash, '创建期间源码发生了变化，请重试。', 409);
    }
    for(const project of drafts)require('./agent-git.cjs').initializeProject(project);
    data.projects.unshift(...drafts);
    try { ctx.queue.save(); } catch (error) { data.projects.splice(0, drafts.length); throw error; }
  } catch (e) {
    // Only freshly created, unpublished directories belong to this transaction.
    for (const dest of created) {
      if (path.dirname(dest) === base && !fs.lstatSync(dest).isSymbolicLink())
        fs.rmSync(dest, { recursive: true, force: true });
    }
    throw e;
  }
  return { projects: drafts };
}
function shares(ctx, args) {
  const lib = readLibrary();
  if (args) {
    if (args.action === 'create') {
      assert(Array.isArray(args.items) && args.items.length && args.items.length <= 64,
        '一次可选择 1 至 64 个作品');
      const items = args.items.map(item => {
        assert(item && typeof item === 'object', '请重新选择分享内容');
        const { projectId, jobId, channel } = item;
        const p = lookUp(ctx, projectId);
        const job = ctx.data.jobs.find(j => j.projectId === p.id && j.id === jobId && j.status === 'success');
        assert(job && [...(job.artifacts || []), ...(job.previews || [])].some(a => a.id === channel),
          '所选内容没有可用预览。', 404);
        return { projectId: p.id, jobId, channel };
      });
      lib.shares.unshift({ id: shortId(), name: cleanText(args.name, 80, '分享名称', true), items,
        created: Date.now() });
    } else {
      assert(args.action === 'revoke' && lib.shares.some(s => s.id === args.id), '分享记录不存在', 404);
      lib.shares = lib.shares.filter(s => s.id !== args.id);
    }
    saveLibrary(lib);
  }
  return { shares: lib.shares };
}
function rerun(ctx, args) {
  const p = ctx.project;
  const source = ctx.data.jobs.find(j => j.id === args.jobId && j.projectId === p.id && j.mode === 'export');
  assert(source, '当前项目不存在该渠道构建', 404);
  assert(!ctx.busy(p.id) && ['success','failed','cancelled'].includes(source.status),
    '项目正在编辑或构建，请稍后再重跑。', 409);
  assert(source.hasSource && source.sourceHash, '该记录未保留历史源码，请选择复制配置后使用当前版本。', 409);
  const sourceDir = path.join(buildDir(source.id), 'source');
  assert(fs.existsSync(sourceDir) && snapshot(sourceDir) === source.sourceHash,
    '历史源码不可用或已更改，请选择复制配置后使用当前版本。', 409);
  assert(args.failedOnly == null || typeof args.failedOnly === 'boolean', '重跑范围无效');
  assert(!args.failedOnly || !args.channel, '请分别选择重跑单渠道或全部失败渠道');
  let channels = source.settings.channels;
  if (args.failedOnly) {
    const failed = new Set((source.failures || []).map(f => f.channel));
    if (source.status !== 'failed') channels = channels.filter(id => failed.has(id));
    assert(channels.length, '没有可重跑的失败渠道', 409);
  } else if (args.channel) {
    assert(channels.includes(args.channel), '该记录没有所选渠道', 404);
    channels = [args.channel];
  }
  return ctx.queue.enqueue(p, 'export', settings({ ...source.settings, channels }), { sourceJobId: source.id });
}
async function handle(ctx) {
  const { req, url, op, json, body } = ctx;
  const files = require('./pages-files.cjs');
  if (op === 'feedback' || op.startsWith('feedback/')) {
    return require('./pages-feedback.cjs').handle(ctx);
  }
  if (req.method === 'GET') {
    if (op === 'licenses') {
      const dependencies = readJSON(path.join(root, 'package.json')).dependencies;
      const packageName = /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/;
      const packages = Object.keys(dependencies).filter(name => packageName.test(name)).flatMap(name => {
        const dir = path.join(root, 'node_modules', name);
        if (!fs.existsSync(path.join(dir, 'package.json'))) return [];
        const info = readJSON(path.join(dir, 'package.json'));
        const license = fs.readdirSync(dir).find(file => /^license(?:\.md|\.txt)?$/i.test(file));
        const file = license && path.join(dir, license);
        const entry = file && fs.lstatSync(file);
        return [{ name, version: info.version, license: info.license || '见组件说明',
          text: entry?.isFile() && entry.size < 120000 ? fs.readFileSync(file, 'utf8') : '' }];
      });
      return json({ packages });
    }
    if (op === 'list') return json(list(ctx));
    if (op === 'annotations') return json(annotations(ctx));
    if (op === 'shares') return json(shares(ctx));
    if (op === 'cover') return files.cover(ctx, metadata(readLibrary(), ctx.project).cover);
    if (op === 'compare') {
      const other = lookUp(ctx, url.searchParams.get('other'));
      assert(other.id !== ctx.project.id, '不能对比同一个版本');
      return json(files.compare(ctx.project, other));
    }
    if (op === 'reference') return json(files.reference(ctx.project));
  }
  if (req.method === 'POST') {
    if (op === 'update') return json(updateProject(ctx, await body(4 * 1024 * 1024)));
    if (op === 'annotations') return json(annotations(ctx, await body(64 * 1024)));
    if (op === 'track') return json(track(ctx, await body()));
    if (op === 'archive') return json(archive(ctx, await body()));
    if (op === 'folder') return json(folder(await body()));
    if (op === 'remix') return json(remix(ctx, await body()), 201);
    if (op === 'shares') return json(shares(ctx, await body()));
    if (op === 'zip') return files.zip(ctx, await body());
    if (op === 'rerun') return json(rerun(ctx, await body()), 202);
    if (op === 'reference') return json(files.reference(ctx.project, await body()));
  }
  throw new AppError('作品库操作不存在', 404);
}
module.exports = { handle, storage, cleanText, lookUp };
