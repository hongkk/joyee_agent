# 维护与集成

这份说明用于维护本地工作台。使用者从[首页说明](../README.md)进入。原站来源与可核验的差异见[功能对照表](功能对照表.md)和[后端说明](后端替代与差异.md)。

## 入口与代码结构

| 工作 | 入口和约定 |
| --- | --- |
| 服务启动 | [server/index.cjs](../server/index.cjs) 导出 `createStudio({demo,agentOptions})`。桌面入口使用[独占保护](../server/instance.cjs)。`demo` 仅在空工作区播种果冻示例并尝试第一次编译。重复打开不会再次播种 |
| 网页 | [portal/index.html](../portal/index.html)、[main.js](../portal/main.js)和[shell.css](../portal/shell.css)负责主题、工程、数据、路由和挂载。[静态资源服务](../server/portal.cjs)只映射已知入口。旧界面使用 `web` 目录和 `/classic/` |
| 导航和工作面板 | [navigation.js](../portal/navigation.js)注册 8 个主入口，[panels.js](../portal/panels.js)的 `catalog` 管理工作面板。新增视图应在挂载时取得当前项目标识，销毁时释放事件、计时器、对象 URL、渲染器与媒体 |
| 业务请求 | 项目模块导出 `async handle(ctx)`，在 [服务白名单](../server/index.cjs)登记后接收 `/api/projects/<id>/<模块>/<操作>`。`ctx.project` 由路径解析，不能信任正文提供的工程属性 |
| 对话 | [agent.cjs](../server/agent.cjs)处理会话操作，[agent-store.cjs](../server/agent-store.cjs)写盘和发事件，[agent-run.cjs](../server/agent-run.cjs)调度模型、批准、应用补丁、构建与试玩。工具定义在 [agent-tools.cjs](../server/agent-tools.cjs)，额外服务由 [mcp.cjs](../server/mcp.cjs)按配置绑定 |
| 构建与交付 | [jobs.cjs](../server/jobs.cjs)顺序调度独立快照，[worker.cjs](../server/worker.cjs)和[engine.cjs](../server/engine.cjs)完成编译。[delivery.cjs](../server/delivery.cjs)处理渠道和批量选项，[pack.cjs](../server/pack.cjs)提供成品文件。旧界面六渠道与新版十四渠道使用各自的显示和选择规则 |
| 状态目录 | `PLAYCRAFT_HOME` 在加载 [project.cjs](../server/project.cjs) 时确定。`studio.json` 管项目和构建索引，`projects` 保存源码，`builds` 保存构建。`.agent/projects` 存历史和附件。`workfiles` 存检查点、回收站与 Git 副本。`skills`、`media`、`pages`、`playtest` 和 `.works` 存各模块记录。另有只在本机有效的运行缓存和分享快照 |

## 在同一网页中接入操作

页面模块通过外层提供的 `ctx` 读取 `project`、`jobs`、`agent` 和 `currentSession`。使用 `ctx.api('模块/操作')` 取得当前工程地址。`ctx.request(url)` 读取，传第二个 JSON 对象执行提交。`ctx.refresh()` 更新项目和构建状态，`ctx.agentAction(op,body)` 提交会话动作。用 `ctx.on(事件,处理器)` 注册后保留返回的注销方法。

- `state` 表示项目、环境或作业更新。简版轮询可能沿用上一次完整源码摘要，保存和构建前由后端再核对。
- `agent` 表示指定工程的会话快照。`connection` 只有收到该工程的有效 SSE 快照才为真。组件应保留草稿并在离线时禁用依赖服务的操作。
- `compose` 携带草稿、文件、技能或引用。`fileChanged`、`openFile` 和 `previewReady` 分别用于重新读取、打开编辑器和标记试玩组件就绪。
- 异步操作跨越工程切换后，应放弃对新视图的写入。设置和审批弹窗使用 [ui.js](../portal/ui.js) 中的焦点与关闭逻辑。文本透传前转义，富文本使用受限渲染。

## 后端与任务生命周期

1. `GET /api/health` 返回版本，`GET /api/state` 返回项目、会话概要、作业及环境。`?brief` 跳过逐项目散列。仅在指定的本机来源操作。
2. `agent/state` 读取完整会话，`agent/events` 发送该工程快照。`agent/turn`、`steer`、`respond`、`interrupt` 和 `undo` 等操作归属当前工程和相应回合。传入稳定的请求号以便网络重试去重。
3. 业务模块用 `ctx.body(上限)` 读取受限 JSON，利用 `ctx.busy()` 和提交时的源码摘要保护并发写入。文件操作统一使用 [workfiles.cjs](../server/workfiles.cjs) 和受控 I/O。用户可见异常通过 `AppError` 传递，不传出原始子进程环境或完整错误堆栈。
4. `ctx.queue.enqueue(project,'preview')` 保存源码快照。成功后刷新预览。失败会展示旧版本且标明新版本没有生效。`/api/jobs/<id>/log`、`report`、`all.zip` 分别提供日志、任务报告和打包结果。
5. `stopIfIdle()` 用于桌面主动停止。进程仍有审批、模型任务、写入、构建或录制时拒绝停止。`app.stop()` 用于正常 SIGINT 退出和隔离测试的显式清场。

## 开发验证

先设置新的 `PLAYCRAFT_HOME`，再加载服务模块。测试需独立目录和回环随机端口。常规套件与耗用模型额度的测试分开运行。下面这组命令在项目根目录使用 PowerShell 执行。

```powershell
npm.cmd test
npm.cmd run test:shell
npm.cmd run test:visual
npm.cmd run test:reconnect
npm.cmd run test:delivery
npm.cmd run test:docs
```

真实回合使用 `npm.cmd run test:account`。该命令会向已登录的 Codex 发消息和调用本机引擎，创建独立测试工程。已验证的命令与证据详见[测试报告](测试报告.md)。

`npm.cmd run bundle` 会用[白名单打包脚本](../scripts/bundle.cjs)生成源码包。若需要附带依赖的 Windows 包，在新的 `.local/install-名称` 下复制当前 `package.json`、`package-lock.json` 与 `vendor`，在该子目录运行 `npm.cmd ci --ignore-scripts --no-audit --no-fund`，回到项目目录执行 `node scripts/bundle.cjs --win=install-名称`。这里的名称须是至少六个英文字母、数字或连字符。脚本核对平台、锁文件和包版本，并从磁盘重新读取每个压缩文件验证 SHA-256。两个包依次执行 `node scripts/verify-install.cjs` 和 `node scripts/verify-install.cjs --win` 可重做五个 Windows 脚本的安装验收。

### 交付包相互核验

两个包都构建完成后，运行 `node scripts/verify-release.cjs --archives` 核对交付清单中的每个文件、解压内容和两个外部摘要。执行上述两次安装测试后，把各自输出的 `i-src-...`、`i-win-...` 临时目录名称按此顺序传给 `node scripts/verify-release.cjs`，把散列、步骤和结果写到 ZIP 外的 `release/安装验收.json`。之后不带参数再次执行即可对照两份 ZIP、当前源码与回执。脚本只比较白名单中的源文件。发布之后本机继续改代码时，请使用原始解压副本重验。
