---
name: playable-ad-pipeline
description: 组织模板检查、语言、横竖屏布局等阶段。Cocos、Phaser 与 Three 的路径约束由对应参考文件补充。
---

# 可玩广告制作流程

适用于制作游戏、制作一个、做个游戏、做一个游戏等任务。

1. 先检查 package.json、SKILL/SKILL.md、assets/scenes/Game.scene、assets/scripts/game/GameRoot.ts 和 src/theme。当前本机编译链支持 Cocos。识别现有玩法和用户明确要求保留的行为。
2. 定义可玩目标与输入规则，搭出开始、交互、进度、胜利、失败、重试、CTA 状态。新建玩法应替换原示例机制。保留 GameRoot、挂载关系与 SDK 初始化，在 assets/scripts/game 组织玩法和界面。
3. 核对 sdk.playcraftInit、playcraftStart、playcraftInteractive、playcraftChallengeStart、进度、成功或失败、playcraftFinish、playcraftRetry、playcraftInstall 和暂停恢复。按真实游戏状态触发，CTA 只在点击时执行。检查横竖屏和可读性。
4. 先做静态检查，再让工作台编译当前源码，核对构建号和试玩结果。明确列出变更、实际检查、尚未运行和需验证的路径。
