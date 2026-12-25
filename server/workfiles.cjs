'use strict';
const {AppError,assert,dirOf}=require('./project.cjs');
const {readProjectFile,writeProjectFile,canReadProjectPath,canWriteProjectPath}=require('./workfiles-io.cjs');
const {checkpoint,listCheckpoints,diff,restore,recordAssets}=require('./workfiles-history.cjs');

async function handle(ctx) {
  const id=ctx.project.id;
  assert(ctx.dir===dirOf(id),'工程与路径不一致',409);
  try{
    if(ctx.op.startsWith('git/'))return await require('./git-local.cjs').handleGit(ctx);
    return await require('./workfiles-routes.cjs').handleFiles(ctx);
  }catch(err){
    if(err instanceof AppError)throw err;
    const labels={ENOENT:'文件没有找到，请刷新后重试',EEXIST:'同名文件或目录已经存在',EACCES:'文件不可读写',
      EPERM:'文件被占用或不可写',ENOTEMPTY:'目录存在未记录的内容，操作被取消',EBUSY:'文件正在使用中'};
    if(labels[err.code])throw new AppError(labels[err.code],err.code==='ENOENT'?404:409);
    throw err;
  }
}
module.exports={handle,readProjectFile,writeProjectFile,canReadProjectPath,canWriteProjectPath,
  checkpoint,listCheckpoints,diff,restore,recordAssets};
