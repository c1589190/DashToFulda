## Why

当前审阅面板切换席位后可能继续显示上一席位的地图预演。两方同名席位难以分辨，结构化直交和历史命令也需要正确的展示方式。

## What Changes

- 重做席位选择、命令卡、审核意见、版本对比和地图图层联动。
- 保留本机 GM 免令牌只读体验，验证历史、错误和异步切换状态。
- 用 Chromium 和独立八席战局验收从决策到发布、恢复的完整流程。

## Capabilities

### New Capabilities

- `command-review-workbench` 只读地图审阅、版本对比和预演联动。

### Modified Capabilities

无。

## Impact

第四阶段，依赖前三阶段输出。涉及 `assets/viewer/`、viewer 接入、浏览器测试和操作文档。发令、确认和发布继续走现有工作流，未来真人填单页面另行规划。
