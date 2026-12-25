---
name: playable-cocos-guard
description: >-
  Cocos 可玩广告模板的改动红线。任何基于本模板生成、改造、remix 可玩广告的任务，
  动手前必须先读本技能。只允许改 src/ 和 assets/ 下的业务文件；
  package.json 依赖、构建配置、Cocos 项目设置、SDK 薄桥、埋点生命周期一律禁止修改。
disable: false
---

# 改动红线（Cocos 可玩模板）

本仓库是**模板工程**，不是普通游戏项目。构建链路、渠道打包、SDK 生命周期、数据上报由
`@playcraft/devkit` + `@playcraft/adsdk` 控制。
改错会直接导致：打包失败、渠道审核被拒、埋点归因错误、平台面板配置与运行时不一致。

## 0. 一句话铁律

> 只写 `src/` 和 `assets/`，其余目录一个字节都不要动。
> `assets/` 内也不是全部可改：`assets/scripts/platform/**` 是 SDK 桥和生成物，
> `assets/scenes/Game.scene` 是手写高危区。

动手前先确认改动范围：

```bash
git status --porcelain
```

出现 `src/`、`assets/` 之外的路径就是越界，先回滚再继续。

## 与其他技能的分工

本技能只管**改动范围**，不管具体怎么改：

| 要做的事 | 看 |
| --- | --- |
| 改主题字段、文案、素材 | `.claude/skills/playcraft-common-config/SKILL.md` |
| 改顶栏 / 底栏 / 结算页 / 加载页的位置和尺寸 | `.claude/skills/playcraft-layout/SKILL.md` |
| 加协议字段、i18n 同步 | `.claude/skills/playcraft-skill/SKILL.md` |
| remix 整体流程 | `.claude/skills/playcraft-remix-workflow/SKILL.md` |
| 把小游戏收成可玩 | `.agents/skills/mini-game-to-playable/SKILL.md` |

范围冲突时以本技能为准：其他技能让你改的文件如果落在红区，停下并说明。

## 1. 允许修改（绿区）

| 路径 | 说明 |
| --- | --- |
| `src/theme/default/**` | 当前主题：`theme.data.json5`、`theme.i18n.runtime.json5`、`assets/**`。首选修改目标 |
| `src/theme/i18n.runtime.json5` | 全局默认文案。只新增 key、只补语言，不删已有 key |
| `src/theme/<新主题>/**` | 需要新主题时从 `default/` 复制，并改 `src/theme/index.ts` 的导出 |
| `assets/scripts/game/**` | 玩法实现。除 `GameRoot.ts` 的禁改区外，可自由新增文件 |
| `assets/scripts/ui/**` | HUD、底栏、结算页、加载页的视觉与布局 |
| `assets/scripts/core/**` | 事件总线。只能新增事件常量，不删已有常量 |
| `assets/resources/textures/**`、`assets/resources/audio/**` | 运行时资源镜像（png / webp / jpg / mp3） |
| `assets/genLayout/**` | 生图参考图（schema 的 `xplatform.ext.reference_image`） |

资源约束：主题目录单文件 < 1MB，图片 `.meta` 的 `fixAlphaTransparencyArtifacts` 保持 `false`。

## 2. 有条件修改（黄区）

改之前先满足条件，改之后必须做对应验证，否则视为违规。

| 路径 | 允许范围 | 必须同步 / 验证 |
| --- | --- | --- |
| `assets/scripts/game/GameRoot.ts` | 只允许改 `startGame()` 方法体，用来接自己的玩法 | 末尾的 `sdk.playcraftInteractive()` 必须保留且只调 1 次 |
| `src/theme/theme.schema.json5` | 仅当已有字段无法表达需求时新增节点，新玩法开关统一用 `enabled`，默认 `false` | 同步 `src/theme/i18n.platform.json5` 与 `assets/scripts/platform/themeDefaults.ts`；禁改已有字段的 key / 类型 / 默认值 |
| `src/theme/i18n.platform.json5` | 仅跟随 schema 变更，补 `_self.title` / `_self.description` 的 en + zh | 树结构必须与 schema 对齐 |
| `assets/scripts/platform/themeDefaults.ts` | 仅跟随 schema 变更 | 默认值必须与 schema 完全一致 |
| `assets/scripts/platform/ThemeConfig.ts` | 只允许调整布局常量（如 `hudTopHeight`）或新增只读 getter | 不改 `sdk.getConfig()` 的读取路径、不改 i18n 解析逻辑 |
| `assets/scripts/platform/themeI18n.ts` | 只允许跟随文案改动同步字符串 | 结构与 key 不变 |
| `assets/scripts/ui/LoadingOverlay.ts` | 只允许改视觉与 `layout()` | 必须保留 `markResourcesReady()` / `waitUntilReady()` / `hide()` 的语义与调用关系 |
| `src/theme/index.ts` | 只有切换默认主题时改 | 一次只导出 1 个主题 |
| `assets/scenes/Game.scene` | 默认不改。优先在脚本里 `new Node()` 动态创建 | 确需改时必须 `node tools/verify-scene.js` 全通过；组件引用必须用压缩 UUID |
| `assets/scenes/Game.scene.meta` | 禁改。`uuid` 被 `settings/cocos.config.json` 与 `build-configs/web-mobile.json` 的 `startScene` 写死 | 改了会找不到启动场景 |
| 新增资源产生的 `.meta` | 由编辑器生成，或按同目录现有文件手抄字段 | 已有资源的 `.meta` 与 uuid 禁改 |

`GameRoot.ts` 内的禁改区（见 3.3）不属于黄区，任何情况下都不动。

## 3. 禁止修改（红区）

### 3.1 依赖、构建与工程配置

- `package.json`：`scripts`、`dependencies`、`devDependencies`、`creator.version`、`type`、`uuid` 全部禁止删除已有内容。
  `packageManager`、`resolutions`、`overrides`。
- `package-lock.json`（存在时）、`pnpm-lock.yaml`、`yarn.lock`：禁止删除、手改。
- `builds.config.js`：`channels`、`obfuscateLevel`、`fflateCompression`、`googlePlayUrl`、`appStoreUrl`、
  `themes.entryFile` 禁改。要加渠道或改混淆档位，交回维护人。
- `build-configs/web-mobile.json`、`build-templates/**`：Creator 构建配置与引擎启动模板，禁改。
- `settings/**`：起始场景、引擎模块、设备与构建面板设置，禁改。
- `tsconfig.json`、`globals.d.ts`、`src/json5.d.ts`、`.npmrc`、`.gitignore`：禁改。
- `scripts/**`、`tools/**`、`cocos-cli/**`：本地工具链，禁改。
- `README.md`、`.claude/skills/**`、`SKILL/**`：文档与约束本身，禁改。
- `assets/**/*.meta`：已有资源的 `uuid`、`importer`、`ver` 禁改。改 uuid 会让场景引用失效、
  让 `startScene` 指向空场景。新增资源只新增文件，不动别人的 `.meta`。
- 禁止在根目录新建任何构建类配置：`vite.config.*`、`webpack.config.*`、`rollup.config.*`、
  `babel.config.*`、`.eslintrc*`、`jest.config.*`、`postcss.config.*`。

### 3.2 SDK 与生成物

| 文件 | 原因 |
| --- | --- |
| `assets/scripts/platform/playcraft-adsdk.ts` | SDK 薄桥，Creator 里唯一的 SDK 入口 |
| `assets/scripts/platform/playcraft-defines.ts` | preview / Creator 的 define 垫片。`playcraft-adsdk.ts` 首行 `import './playcraft-defines'` 也不能删 |
| `assets/scripts/platform/theme.generated.ts` | `playable-scripts` 从 `src/theme` 生成，手改下次构建即被覆盖 |
| `assets/scripts/platform/ThemeAsset.ts` | 主题资源解析 |

### 3.3 SDK 生命周期与埋点（`GameRoot.ts` 内禁改）

以下方法一行都不能动，包括顺序、参数与语义：
`onLoad`、`start`、`applyThemeConfig`、`bindPlaycraft`、`onFirstInteract`、
`finishLoadingThenStart`、`markInteracted`。

必须保持的调用链：

```
onLoad:      sdk.setConfig([THEME_SCHEMA, GENERATED_THEME_DATA ?? THEME_DATA, liveData], {...})
  → start:   sdk.playcraftInit(cb, { customCursor: false })
  → 加载结束: sdk.playcraftStart()          // 1 次
  → 可交互:   sdk.playcraftInteractive()    // 1 次
  → 首次交互: sdk.playcraftChallengeStart() // 全局 1 次
  → 通关:     sdk.playcraftRecordSuccess()
  → 失败:     sdk.playcraftRecordFailed()
  → 无结算页结束前: sdk.playcraftFinish()
  → CTA:      sdk.playcraftInstall()        // 可多次
```

明令禁止：

- 禁止把 `playcraftChallengeStart()` 改成每次交互都打，或挪到 `playcraftInteractive()` 之前。
- 禁止删除、合并、调换 `playcraftStart()` 与 `playcraftInteractive()`。
- 禁止改写 `setConfig` 的合并顺序（schema 默认值 → 主题覆盖 → `liveData`）。
- 禁止绕过薄桥：`assets/scripts/**` 内不允许 `import { sdk } from '@playcraft/adsdk'`，
  只能用 `import { sdk } from '../platform/playcraft-adsdk'`。
- 禁止另起上报：不允许 `fetch` / `XMLHttpRequest` / `navigator.sendBeacon` / 自建统计打到广告平台。
- 禁止改 `playcraftResize` / `playcraftPause` / `playcraftResume` / `playcraftVolume` 的绑定，
  也不要重复注册同名监听。
- 禁止在 `GameRoot.onLoad` 之前触达 SDK。
- 禁止自行跳商店（`window.open` / `location.href` 指向商店），一律走 `sdk.playcraftInstall()`。

## 4. 红线诉求的替代方案

遇到必须改红区才能做的需求，先停手，向用户说明：要改的文件与字段 → 不改的后果 → 绿区内的替代方案。

| 诉求 | 替代做法 |
| --- | --- |
| 想引入第三方库 | 用 Cocos 内置 `cc` 模块或纯 TS 手写，不加依赖 |
| 想加渠道 / 改混淆 / 改压缩 | 不动 `builds.config.js`，只改 `src/theme` 与玩法 |
| 想加场景节点 | 在 `assets/scripts/**` 里运行时 `new Node()` 创建，并设 `node.layer = Layers.Enum.UI_2D` |
| 想加玩法配置项 | 先查 `theme.schema.json5` 是否已有字段；没有再走黄区加 schema 三步同步 |
| 想动态加载资源 | 走 `src/theme/default/assets/` + `THEME_ASSETS`，或 `assets/resources/**` + `resources.load` |

## 5. 提交前自查

```bash
# 1. 改动是否越出 src/ 和 assets/
git status --porcelain | awk '{print $NF}' | grep -Ev '^(src/|assets/)' \
  && echo "越界改动，回滚" || echo "范围 OK"

# 2. 红区文件是否有 diff
git diff --name-only | grep -E '^(package\.json|builds\.config\.js|tsconfig\.json|globals\.d\.ts|\.npmrc|\.gitignore|build-configs/|build-templates/|settings/|scripts/|tools/|cocos-cli/|\.claude/|SKILL/|assets/scripts/platform/(playcraft-adsdk|playcraft-defines|theme\.generated|ThemeAsset)\.ts)' \
  && echo "改了红区" || echo "红区 OK"

# 3. 改过场景才需要
node tools/verify-scene.js

# 4. 必须能构建
npm run builds
```

## 6. 直接判违规的行为

| 行为 | 后果 |
| --- | --- |
| 改 `package.json` 已有任一字段，可以新增，不能删除已有内容 | 依赖与构建脚本失控，模板分发即坏 |
| 执行 `npm install <pkg>` | 锁文件漂移，其他变体构建失败 |
| 改 `builds.config.js` 的渠道 / 混淆 / 压缩 | 渠道包不合规，审核被拒 |
| 改 `settings/**` 的起始场景或引擎模块 | 打包黑屏、模块缺失 |
| 改 `theme.generated.ts` | 下次 build 被覆盖，且与 `src/theme` 不一致 |
| 绕过 `playcraft-adsdk` 直接引 SDK | Creator 里 `sdk` 为 undefined，运行时报错 |
| 埋点少打 / 多打 / 乱序 | 数据归因错误，投放侧无法评估 |
| 手写 `Game.scene` 且跳过 `verify-scene` | 运行时 `Cannot set properties of null` |
| 在根目录新增构建配置 | 与 `playable-scripts` 打包链路冲突 |
