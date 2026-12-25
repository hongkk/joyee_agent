import { available, workUrl } from './common.js';

export const types = {
  playable: ['可玩内容', 'play'], image: ['图片', 'image'], video: ['视频', 'video'],
  model: ['模型', 'box'], audio: ['音频', 'music'], document: ['文档', 'file-text'],
  file: ['文件', 'file'], delivery: ['渠道包', 'package'],
};
export const sorts = {
  updatedDesc: '最近更新', updatedAsc: '最早更新', nameAsc: '名称：升序',
  nameDesc: '名称：降序', sizeDesc: '大小：从大到小', sizeAsc: '大小：从小到大',
};

export function catalog(ctx, discovered, runs) {
  const items = new Map();
  function add(id, name, entry) {
    if (!items.has(id)) {
      const { kind, path, createdAt } = entry;
      items.set(id, { id, name, path, kind, updatedAt: createdAt, versions: [],
        directory: path.slice(0, path.lastIndexOf('/')), delivery: path.startsWith('dist/delivery/') });
    }
    items.get(id).versions.push(entry);
  }
  for (const job of ctx.jobs) {
    if (job.projectId !== ctx.project.id || job.status !== 'success') continue;
    const choices = available(job);
    const primary = choices.find(item => item.id === 'applovin') || choices[0];
    const descriptor = item => ({
      id: job.id, kind: 'playable', jobId: job.id, channel: item.id, filename: item.filename,
      sha256: item.sha256, size: item.bytes, createdAt: job.ended || job.created, source: '项目生成',
      tool: 'Cocos · ' + (job.mode === 'preview' ? '生成预览' : '渠道导出'), sourceHash: job.sourceHash,
        sessionId: job.sessionId, turnId:job.turnId, gitCommit:job.gitCommit, gitTurnCommit:job.gitTurnCommit,
        download: workUrl(ctx, 'download', { job: job.id, channel: item.id }),
    });
    if (primary) add('preview', ctx.project.name, {
      ...descriptor(primary), path: 'dist/preview/index.html', primary: true,
    });
    for (const item of job.artifacts || []) add('delivery-' + item.id, item.filename, {
      ...descriptor(item), path: 'dist/delivery/' + item.filename,
    });
  }
  for (const entry of discovered) {
    for (const version of entry.versions) {
      const url = workUrl(ctx, 'artifact', { id: version.id });
      add('dist-' + entry.id, entry.name, {
        ...version, artifactId: version.id, path: entry.path, url, download: url + '&download=1',
        source: '从 dist 输出目录发现', missing: entry.missing,
      });
    }
  }
  const prefix = ctx.api('playtest/runs/');
  for (const run of runs) {
    if (!run.ok || !run.url?.startsWith(prefix)) continue;
    const filename = run.channel + '-' + run.id + '.mp4';
    add('recording-' + run.id, filename, {
      id: run.id, recordingId: run.id, sha256: run.sha256, size: run.bytes, kind: 'video',
      path: 'dist/recordings/' + filename, createdAt: run.created,
      thumbnail: run.coverUrl?.startsWith(prefix) ? run.coverUrl : undefined,
      url: run.url, download: run.url, source: '项目生成', tool: '试玩录像',
      width: run.viewport?.width, height: run.viewport?.height, duration: run.durationMs / 1000,
      jobId: run.jobId, channel: run.channel,
    });
  }
  return [...items.values()];
}

// Mirrors module 371943's token matching, current-version directory filtering,
// and locale-aware sorting with stable ID tie breaks and missing sizes last.
export function filterAndSort(items, options) {
  const { query, kind, directory, sort, locale = 'zh-CN' } = options;
  const tokens = query.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const visible = items.filter(item => {
    if (kind === 'delivery' ? !item.delivery : kind !== 'all' && kind !== item.kind) return false;
    if (directory !== 'all' && item.directory !== directory) return false;
    const name = item.name.toLocaleLowerCase(locale);
    const path = item.path.toLocaleLowerCase(locale);
    return tokens.every(token => name.includes(token) || path.includes(token));
  });
  return visible.sort((left, right) => {
    const name = collator.compare(left.name, right.name);
    let order = 0;
    switch (sort) {
      case 'updatedDesc': order = right.updatedAt - left.updatedAt; break;
      case 'updatedAsc': order = left.updatedAt - right.updatedAt; break;
      case 'nameAsc': order = name; break;
      case 'nameDesc': order = -name; break;
      case 'sizeDesc':
      case 'sizeAsc': {
        const a = left.versions[0]?.size, b = right.versions[0]?.size;
        if (a == null && b != null) return 1;
        if (b == null && a != null) return -1;
        if (a != null && b != null) order = sort === 'sizeDesc' ? b - a : a - b;
        break;
      }
    }
    return order || name || (left.id < right.id ? -1 : Number(left.id > right.id));
  });
}
