# Proposal

## Why

[TODO-001](../../../docs/todo/integrity.md#todo-001)：主持人在 H+24 发现 H+16 的裁定有误，目前需要复制存档、手工修正和串联脚本。希望沿用当时的决定重推，在不破坏原局的前提下核对并采用修正结果。

## What Changes

- 从已提交节点建立独立分支，记录同刻更正、原令来源和新结果，复用共有历史。
- 按源线冻结命令逐轮重推，支持暂停裁定、重启恢复、差异对比及审签后切换正式线。
- 提供主持人专用 HTTP 与 MCP 操作，保持玩家视野和只读复盘隔离。旧档先只读映射，显式升级。
- 交接分工：核心 Agent 实现存储、服务、接口、测试和合成演示；原对话 Agent 保留 GUI 接入、调优和浏览器验收。详见 [任务书](tasks.md)。

## Capabilities

### New Capabilities

- 无独立新增能力域。

### Modified Capabilities

- `campaign-continuity`：增加分支节点、同刻更正、原令重推、隔离审签与正式线切换的连续性要求。正常回合收单和原有显式回档规则保持原义。

## Impact

涉及 `src/storage/`、`src/runtime/`、`src/simulation/`、`src/orders/`、`src/review/`、`src/mcp/`、`src/viewer/` 与 `assets/viewer/`。沿用现有推演引擎。新增版本化存储格式，须验证旧档读取、升级失败恢复、跨分支授权及多进程写入。
