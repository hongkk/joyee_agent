# 主题系统说明

结构和用法对齐 Phaser 模板：一份 schema，每个主题一个文件夹，`index.ts` 只负责切换当前主题。

## 目录

```
src/theme/
├── README.md
├── index.ts                 # 当前主题入口（批量构建读这里）
├── theme.schema.json5       # 全局默认值 + PlayCraft 协议
├── theme.metadata.md
├── i18n.runtime.json5       # 全局文案
├── i18n.platform.json5      # 平台编辑器字段标题
└── default/                 # 基础主题
    ├── index.ts
    ├── theme.data.json5     # 只写和 schema 不同的覆盖
    ├── theme.i18n.runtime.json5
    └── assets/              # 主题专属图 / 音频
```

Creator 预览读不到 `src/theme` 的 json5，所以 `assets/scripts/platform/themeDefaults.ts` 和 `themeI18n.ts` 是同一份协议的 TS 镜像。改 schema 时两边一起改。打包时 playable-scripts 会生成 `theme.generated.ts`。

## 开发时切换主题

```typescript
// src/theme/index.ts
export { default } from './default';
```

## 添加新主题

1. 复制 `default/` 为 `blue-theme/`
2. 改 `theme.data.json5` 的 `name` / `id` / `visual`
3. 主题图放进 `blue-theme/assets/`，路径写成 `./assets/文件名`
4. 把 `index.ts` 指过去做预览
5. `npm run builds` 会按主题目录批量打渠道

## 在游戏里读配置

```typescript
import { ThemeConfig } from '../platform/ThemeConfig';

label.string = ThemeConfig.TITLE;
label.color = /* parse ThemeConfig.TEXT_COLOR */;
```

不要在主题文件里写玩法逻辑。所有主题共用同一份 schema。
