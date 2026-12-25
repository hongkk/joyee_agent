---
name: playable-multi-language
description: 对齐 17 种语言的资源键、主题数据和 SDK 语言回退，用语言参数验证切换与文本覆盖。
---

# 多语言适配

适用于多语言、国际化、语言适配、语言切换等任务。

1. 检查 src/theme/i18n.runtime.json5、对应主题的 theme.i18n.runtime.json5 和 assets/scripts/platform/themeI18n.ts，区分后台字段名称与游戏运行时文字。
2. 校验 en、zh、zh-TW、ja、ko、de、fr、es、pt、it、ru、ar、tr、id、ms、th、vi。按键合并主题覆盖，检查空白、缺词、占位符、默认语言回退和散落在绘制代码中的文字。
3. 在授权修改时复用现有语言入口，保持全局运行表与源码镜像一致。阿语核对方向、数字和镜像界面，东亚文字检查字体和截断，长文本测试窄屏。
4. 输出各语言覆盖数、缺失键和需人工确认的翻译，切换语言核验真实游戏画面。不能以默认值显示代替已翻译。
