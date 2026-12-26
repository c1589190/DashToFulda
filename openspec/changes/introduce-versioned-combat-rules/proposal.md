# Proposal

## Why

TODO-008、051：未指定版本的历史走传统路径，R1 解析器只接受 R1。主持人需要明确选择新规则并保证旧档可重放。

## What Changes

- 在同一战役引擎内显式选择传统、R1 或 R2，锁定可配置规则与资源版本。
- 增加资源检查、备份和隔离试推；完整验收前不开放正式 R2 提交。

## Capabilities

### New Capabilities
- `combat-rule-pack`：规则选择、版本约束、资源恢复与隔离。

### Modified Capabilities

无。

## Impact

涉及开局、`src/simulation/trial.ts`、存档、交接、签署和重推。作为后续 R2 变更的基础，不重写空战或侦察。
