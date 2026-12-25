'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { zipSync } = require('fflate');
const { assert, AppError, shortId, readJSON, jsonWrite, sha } = require('./project.cjs');
const { storage, cleanText } = require('./pages.cjs');
const { decode } = require('./pages-files.cjs');
const { stat } = require('./workfiles-io.cjs');

const inbox = path.join(storage, 'feedback');
const ID = /^[a-f0-9]{12}$/;
const MB = 1024 * 1024;
const categories = ['bug', 'suggestion', 'question', 'other'];
const statuses = ['open', 'in_progress', 'resolved', 'closed'];

function ticketPath(id) {
  assert(ID.test(id), '反馈编号无效');
  return path.join(inbox, id + '.json');
}
function getTicket(id) {
  const file = ticketPath(id);
  assert(stat(file)?.isFile(), '反馈不存在', 404);
  const t = readJSON(file);
  assert(t.id === id && Array.isArray(t.comments) && Array.isArray(t.attachments), '反馈数据已损坏', 409);
  return t;
}
function list() {
  if (!fs.existsSync(inbox)) return { items: [] };
  const items = fs.readdirSync(inbox).filter(name => /^[a-f0-9]{12}\.json$/.test(name))
    .map(name => {
      const ticket = getTicket(name.slice(0, -5));
      const { id, title, description, category, status, created, updated, projectId } = ticket;
      return { id, title, description: description.slice(0, 240), category, status, created, updated,
        projectId, comments: ticket.comments.length, attachments: ticket.attachments.length };
    });
  return { items: items.sort((a, b) => b.updated - a.updated) };
}
function decodeAttachments(items = []) {
  assert(Array.isArray(items) && items.length <= 5, '最多上传 5 个附件');
  let remaining = 12 * MB;
  return items.map(item => {
    const name = cleanText(item?.name, 128, '附件名称', true);
    assert(name.isWellFormed() && !/[\\/:\x00-\x1f<>|*?"]/u.test(name)
      && /\.(?:png|jpe?g|gif|webp|txt|md|json|log|pdf|mp4|webm|zip)$/i.test(name),
      '附件请使用图片、文本、日志、PDF、视频或 ZIP', 415);
    const data = decode(item.data, 6 * MB, '附件');
    remaining -= data.length;
    assert(remaining >= 0, '附件合计最多 12 MB', 413);
    return { data, info: { id: shortId(), name, size: data.length, sha256: sha(data) } };
  });
}
function attachmentPath(ticket, file) {
  assert(ID.test(ticket.id) && ID.test(file.id), '附件编号无效');
  return path.join(inbox, ticket.id + '-' + file.id + '.bin');
}
function attachment(ticket, file) {
  assert(file, '未找到反馈附件', 404);
  const location = attachmentPath(ticket, file);
  assert(stat(location)?.size === file.size, '附件已丢失或损坏', 404);
  const data = fs.readFileSync(location);
  assert(sha(data) === file.sha256, '附件已更改', 409);
  return data;
}
function submit(ctx, args) {
  const now = Date.now();
  const projectId = cleanText(args.projectId ?? '', 48, '项目编号');
  if (projectId) assert(ctx.data.projects.some(p => p.id === projectId), '关联项目不存在', 404);
  const email = cleanText(args.email ?? '', 254, '联系邮箱');
  if (email) assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), '请填写有效的邮箱地址');
  assert(categories.includes(args.category), '请选择反馈分类');
  const files = decodeAttachments(args.attachments);
  const ticket = {
    id: shortId(), created: now, updated: now, title: cleanText(args.title, 120, '标题', true),
    description: cleanText(args.description, 12000, '详细描述', true),
    category: args.category, status: 'open', projectId, email,
    comments: [], attachments: files.map(f => f.info),
  };
  fs.mkdirSync(inbox, { recursive: true });
  const created = [];
  try {
    for (const file of files) {
      const loc = attachmentPath(ticket, file.info);
      fs.writeFileSync(loc, file.data, { flag: 'wx' });
      created.push(loc);
    }
    jsonWrite(ticketPath(ticket.id), ticket);
  } catch (err) {
    for (const file of created) fs.unlinkSync(file);
    throw err;
  }
  return ticket;
}
function update(args) {
  const ticket = getTicket(args.id);
  if ('comment' in args) {
    assert(ticket.status !== 'closed', '请先重新打开已关闭的反馈', 409);
    const entry = { id: shortId(), created: Date.now(), text: cleanText(args.comment, 6000, '补充说明', true) };
    ticket.comments.push(entry);
  } else {
    assert(statuses.includes(args.status), '反馈状态无效');
    ticket.status = args.status;
  }
  ticket.updated = Date.now();
  jsonWrite(ticketPath(ticket.id), ticket);
  return ticket;
}
async function handle(ctx) {
  const { req, url, op, body, json, send, download } = ctx;
  const id = url.searchParams.get('id');
  if (req.method === 'GET' && op === 'feedback') return json(id ? getTicket(id) : list());
  if (req.method === 'GET' && op === 'feedback/file') {
    const ticket = getTicket(id);
    const item = ticket.attachments.find(f => f.id === url.searchParams.get('file'));
    const data = attachment(ticket, item);
    return send('application/octet-stream', data, 200, {
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(item.name).replace(/'/g, '%27'),
    });
  }
  if (req.method === 'GET' && op === 'feedback/export') {
    const ticket = getTicket(id);
    const files = { 'feedback.json': Buffer.from(JSON.stringify(ticket, null, 2)) };
    for (const [i, item] of ticket.attachments.entries())
      files['attachments/' + (i + 1) + '-' + item.name] = attachment(ticket, item);
    return download('feedback-' + ticket.id + '.zip', Buffer.from(zipSync(files, { level: 0 })));
  }
  if (req.method === 'POST' && op === 'feedback')
    return json(submit(ctx, await body(17 * MB)), 201);
  if (req.method === 'POST' && op === 'feedback/update') return json(update(await body()));
  throw new AppError('反馈操作不存在', 404);
}
module.exports = { handle };
