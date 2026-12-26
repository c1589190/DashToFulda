# Proposal

## Why

TODO-051、003：更正会改变期初摘要，主持人需要保持原行动与原骰，同时明确选择重推或保留的结果。活动变更 `add-campaign-branch-replay` 禁止直接用原战果替代重推，需明确受控的保留例外。

## What Changes

- 支持全量重推、事件保留及按效果保留，校验时序与共享余额后独立审签。
- 关联原骰、原表和来源，拆并有歧义则暂停，区分更正与隔离实验。

## Capabilities

### New Capabilities
- `combat-result-replay`：骰点溯源、选择保留和依赖冲突处理。

### Modified Capabilities
- `campaign-continuity`：扩展继承原令的连续重推；以分支变更先同步为前提。

## Impact

依赖 `add-campaign-branch-replay` 和 `resolve-dynamic-ground-combat`；涉及 `src/timeline/`、骰稿、签署、恢复、主持服务与 MCP，不复制旧签署。
