# 主题元数据

## 主题列表

| 主题 ID | 说明 |
|---------|------|
| default | 基础主题。复制这一份做变体。 |

## 配色

- 背景：`0x1c1c1c`
- 主色：`0x4a90e2`
- 辅色：`0x3498db`
- 文字：`#ffffff`

## 切换

改 `src/theme/index.ts`：

```typescript
export { default } from './default';
```

配置优先级：`theme.data.json5` > `theme.schema.json5`
