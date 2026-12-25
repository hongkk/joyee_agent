'use strict';
const path = require('node:path');
const root = path.resolve(__dirname, '..', '.local');
const run = process.env.PLAYCRAFT_WORKS_RUN || '';
if (run && !/^[a-z0-9_-]{1,64}$/i.test(run)) throw new Error('PLAYCRAFT_WORKS_RUN 应为单个目录名');
module.exports = { root, dir: path.join(root, 'works', run) };
