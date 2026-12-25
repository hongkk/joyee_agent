'use strict';
const { assert,dirOf,AppError } = require('./project.cjs');
const reads=new Set(['list','candidates','asset','levels','model','model/content','model/transcoder','trial']);
const posts=new Set(['patch','verify','theme','upload','bind','draft','levels/create','levels/transaction',
  'levels/verify','levels/activate','levels/import','model/prepare','model/cancel','model/version','model/adopt','model/import']);
async function handle(ctx) {
  assert(ctx.dir===dirOf(ctx.project.id),'工程与路径不匹配。',409);
  const op=ctx.op;
  assert(reads.has(op)||posts.has(op),'没有对应的编辑操作。',404);
  assert(ctx.req.method===(reads.has(op)?'GET':'POST'),'请求方式不正确。',405);
  const limit=op==='upload'||op==='model/import'?23*1024*1024:op==='levels/create'||op==='levels/import'?2*1024*1024:300*1024;
  const body=posts.has(op)?await ctx.body(limit):{};
  assert(body && typeof body==='object' && !Array.isArray(body),'请求内容必须为 JSON 对象。');
  const service=op==='draft'||op==='trial'?require('./params-trial.cjs'):op.startsWith('model') ? require('./params-models.cjs') :
    op.startsWith('levels') ? require('./params-levels.cjs') : require('./params-theme.cjs');
  try {return await service.handle(ctx,body);} catch (e) {
    if (e instanceof AppError) throw e;
    if (['ENOENT','EEXIST','EPERM','EACCES','EBUSY'].includes(e.code)) throw new AppError('文件已更改或不可用，请刷新后重试。',409);
    throw e;
  }
}
module.exports={handle};
