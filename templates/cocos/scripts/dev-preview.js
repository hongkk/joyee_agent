#!/usr/bin/env node
/**
 * 常驻 cocos CLI 预览：start-mcp-server（同一端口既有 / 也有 /mcp）。
 *
 *   npm run dev
 *   npm run dev:compile
 *
 * Linux：自动 xvfb-run -a。
 * 端口：PREVIEW_PORT，默认 3000。
 * 指定 CLI：COCOS_CLI。
 *
 * 现网 Slot Manager / backend 会认这个文件，从而走 `npm run dev`
 *（json pack / script concat / 主题热更），而不是裸 start-mcp-server。
 */
const path = require('path');
const { runCocosDev } = require('@playcraft/devkit/core/engines/cocos/dev-server.js');

runCocosDev({
  projectRoot: path.resolve(__dirname, '..'),
  port: process.env.PREVIEW_PORT || 3000,
  cmd: process.argv[2] || 'start',
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
