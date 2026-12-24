# Proposal

## Why

TODO-014、018、048–052：只有计算服务不能让主持人完成一轮、玩家理解结果或制作者校准参数。各入口还必须遵守相同的信息边界。

## What Changes

- 交付部队详情、战术选择、战术工坊、战斗复盘、剧本规则配置五个入口。
- 统一 GUI、API、MCP 与 Agent 权限，验证完整回合、分支恢复和旧版兼容后开放 R2。

## Capabilities

### New Capabilities
- `combat-workbench`：按席位配置、指挥、复核和发布战斗结果。

### Modified Capabilities

无。

## Impact

依赖前七项 R2 能力，复用 `assets/viewer/`、`src/runtime/`、`src/mcp/`、交接投影。仅覆盖关联待办的战斗部分，不重做全套工作台。
