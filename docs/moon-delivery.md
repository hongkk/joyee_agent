# 《月港点灯》第二版交付验证

[14 渠道包](../release/MoonHarbor-14-channels.zip) · [Cocos 源码](../release/MoonHarbor-Cocos-source.zip) · [逐件哈希、事件和操作记录](evidence/moon-delivery/results.json)

**运行与使用。** 渠道归档内的 `FULL/` 目录包含 14 个独立成品，每份都由玩家手动点击下载。另有 `checks.json` 记录编译来源、设置和每个文件的摘要。要在工作台编辑游戏，点项目下拉菜单 → 新项目 → 已有代码仓库 → 选择本机 Cocos 源码 ZIP，选择上面的**源码归档**。如需投放，先在导出参数中填写真实商店地址并重新导出。本次使用示例地址，14 个包均有这项警告。

|产物|渠道|数量|
|---|---|---:|
|HTML|AppLovin、ironSource、Unity Ads、Moloco|4|
|ZIP|Google、TikTok、Facebook、Liftoff、BIGO、Snapchat、InMobi、Adikteev、Remerge、Mintegral|10|

## 导出和实测

1. 第二版工程和已编译快照的 75 个文件摘要一致。为移除工作区身份，仅在隔离副本中改写了 `package.json` 的 name 和 uuid。下载的源码归档与该副本逐文件相同，其余 74 个文件也与原工程完全一致。未复制用户工作区配置、会话、构建记录或缓存。
2. 在独立目录启动本机工作台，通过真实网页的[批量导出](evidence/moon-delivery/channels.png)选择 14 个渠道各 1 个 FULL，确认[导出配置](evidence/moon-delivery/options.png)。使用本机 Cocos CLI 完整编译，Devkit 检查 12 个脚本中的 6 个必需调用。通过[下载全部](evidence/moon-delivery/delivery.png)及「项目设置 → 下载当前目录」取得原始 ZIP。Cocos 前一次尝试因引擎缓存只读而失败，取得该目录写入权限后完整编译成功。
3. 首轮运行发现模板的默认加载图 `./assets/logo.webp` 没有对应文件。打包时仅在资源表缺少该默认项时将运行时引用置空。保留原模板、现有图片及自定义路径。重新通过网页编译、下载并运行各个原件，缺图请求已消失。
4. 浏览器直接运行下载包内的文件，在 375×667 竖屏下用真实鼠标事件完成 14/14 份，每份 12 次操作、两局。逐步采样六枚进度灯及按钮的屏幕像素，核实先故意点错、失败后下载、重试、左右交替点亮六塔、胜利后下载、再试清零。合计 168 次操作，观察到 28 次 SDK 安装入口调用。浏览器报告拦截 26 次弹窗，Snapchat 的 2 次为 SDK 调用，未观察到独立弹窗。隔离环境禁止外部跳转，外部广告宿主脚本使用空响应，平台追踪宏不发送。未注入本地预览桥。
5. 另开空白测试工程，在[新建项目](evidence/moon-delivery/import.png)选择下载的源码。工作台实际[导入 12 项](evidence/moon-delivery/import.json)，跳过 63 项模板与配置文件，沿用本机标准构建脚本。导入后 74 个文件与源码 ZIP 完全相同，两个游戏业务脚本均相同。导入没有触发自动执行。
6. 再次直接读取 `release/` 中的两份交付文件，核对归档、源码树及逐件哈希，独立重玩全部 14 个渠道。逐项比对的进度、交互次数、SDK 请求、埋点序列与首次运行记录一致。复测结果不累加进上面的 168 次操作。

|起始画面|失败|点亮三盏|到港胜利|
|---|---|---|---|
|![开始](evidence/moon-delivery/home.png)|![失败](evidence/moon-delivery/loss.png)|![进度](evidence/moon-delivery/tower-3.png)|![胜利](evidence/moon-delivery/tower-6.png)|

**验收边界。** AppLovin 原件观察到开始、失败、重试、25% / 50% / 75% 进度、成功、结束卡及 CTA 事件。另在 InMobi 和 Mintegral 收到渠道格式的本机事件。其他 11 个渠道在此流程未观察到 `trackingEvent`。SDK 1.0.31 的游戏结果和结束调用分别发送 `playcraftFinish` 消息，每局两个消息，按画面变化和重试动作核对局数。测试不覆盖真实商店跳转、广告平台入库与审核，真机触控、横屏及各渠道容器仍需复测。

## 复测

[复测脚本](../scripts/export-moon.cjs)从项目根目录执行。将上面两个成品 ZIP 放在 `release/`，保留 `docs/evidence/moon-delivery/results.json`。下列命令无需原始验收工作区，分别检查哈希和文件结构，在本地浏览器重玩 14 个渠道，再从网页导入源码。若只需复测一个渠道，可给第二条附加 `--only=applovin`。

```powershell
node scripts/export-moon.cjs --release --static
node scripts/export-moon.cjs --release
node scripts/export-moon.cjs --import
```

保留原始验收快照的开发环境也可运行以下命令。第一条会在 `.local/moon-delivery` 建立全新工作区、完整编译、下载、验证并更新两个交付文件。需要已安装的 Cocos CLI 及可写引擎缓存。

```powershell
node scripts/export-moon.cjs
node scripts/export-moon.cjs --import
```

要保留同一下载文件反复验证，可分步使用 `--download-only`，再使用 `--verify=run-XXXXXX` 并替换为实际输出的临时目录名。额外加 `--only=applovin` 仅做指定渠道诊断，不更新发布文件。压缩时间和临时构建编号会影响归档本身的 SHA-256，源码按文件路径、长度和内容计算稳定摘要。
