'use strict';
const test=require('node:test');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
test('素材库在独立工程中校验上传、整理、复制、生成和恢复',async()=>{
  // The main test runner shares the module cache. Load project.cjs in a new process
  // so all library, project and history paths point exclusively to the test home.
  await promisify(execFile)(process.execPath,[path.resolve(__dirname,'../scripts/test-media-api.cjs')],{timeout:90000,windowsHide:true});
});
