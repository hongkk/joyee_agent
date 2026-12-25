# 来源与使用范围

本项目供用户在有权使用下列材料的环境中做本机开发和比较。PlayCraft 标识、原界面素材、文案、各渠道名称及其商标归相应权利人。未取得原站私有服务源码、模型配置或后台运营数据。工作台不代表原站，也没有代原平台发布、计费或审核的能力。对外发布软件或游戏前请另行核对相关素材、项目文件、字体和 SDK 的使用范围。

| 内容 | 来源和修改 |
| --- | --- |
| `portal/brand/logo.svg`、三个 WOFF2 字体和 `workspace.css` | 用户授权对照的 PlayCraft 客户端资源。包含 Manrope、Syne、Geist Mono 和 `35fbf8a4069a7a06.css` 的部分工作区表面及色值规则。调整了样式作用域和变量。未保留线上登录和遥测代码 |
| `portal/editor/*rules.js`、界面语言与校验 | 从用户已有的 `work/webjs/99116627f5deab2c.js` 等浏览器脚本和中英页面确认规则，移植树、路径、合并等纯前端行为。其余组件根据可观察交互重写。来源和偏移见[功能对照](docs/功能对照表.md)、[报告](docs/editor.md)和各专题 |
| `docs/evidence/reference` | 从获准访问的界面和用户已有资料获得可对照的前端证据。保留打码截图、清单指纹和脚本定位。未打包原始工作目录、原始会话和登录资料 |
| `templates/cocos` | 本机提供的 `playable-template-cocos 1.0.0` 工程，标注 Creator 3.8.6。保留配套说明，为 `assets/scripts/platform/playcraft-adsdk.ts` 加入 Mintegral 接线。创建工程时另设 UUID 和当前包版本 |
| `templates/jelly`、`templates/moon` | 本项目的原创可玩示例。月港从空白模板用已登录的本机 Codex 生成，经运行、重试及进度事件修正后整理为内置示例。未包含其他游戏的关卡或角色资产 |
| `portal/brand/lighthouse.png` 和设计样例 | 文字模型生成绘画参数，本机渲染。对应的[设计与测试记录](docs/evidence/design/checks.json)随包提供 |
| `vendor/devkit-1.0.36.tgz` | 本地 `@playcraft/devkit` 原始包，包内保留 MIT 许可证 |
| `vendor/adsdk-1.0.31.tgz` | 本地 `@playcraft/adsdk` 原始包，包内保留 MIT 许可证 |
| `vendor/ads-tracking-1.2.2.tgz` | 本地 `@playcraft/ads-tracking` 原始包，包清单标注 MIT |
| 其余 JavaScript 依赖 | 安装版本与出处见 [package-lock.json](package-lock.json)。包括 Lucide、Monaco、Playwright Core、Three.js、YAML、TypeScript、fflate、diff、DOMPurify、Marked、JSON5、Zod 等。三维预览使用 Three.js 发行文件附带的解码器。Windows 附依赖版保留安装包内的许可证及声明 |

Node.js、Codex、Cocos CLI、引擎、浏览器、Git 和 FFmpeg 由本机提供。代码生成、设计与复测可能使用登录账号的在线服务。程序包不包含用户自己的工作区、备份和 CLI 登录配置。`docs/evidence` 使用隔离测试工程、测试消息、结果摘要与人工核验材料。广告示例中的商店链接仅用于本机测试。
