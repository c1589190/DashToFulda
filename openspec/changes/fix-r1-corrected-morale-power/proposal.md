# Proposal

## Why

TODO-048 已在 R1 合成分支复现：H+20 士气由高改低，H+21 首战仍取 100 而非 85。更正必须在首战前生效，无需等待 R2。

## What Changes

- 更正和恢复后按本轮规则重建有效战力，区分派生缓存和有依据的覆盖。
- 保护原线、已签历史和其他相同小时的分支。

## Capabilities

### New Capabilities
- `r1-correction-power`：更正节点首次读取有效战力的一致性。

### Modified Capabilities

无。

## Impact

涉及 `src/timeline/correction.ts`、`src/simulation/r1-units.ts` 和跨模块回归；独立发布，不改 R1 士气表或传统路径。
