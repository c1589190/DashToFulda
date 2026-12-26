# Proposal

## Why

TODO-051、003：需要从实际投入推导可复核的概率表、双方损失和任务进度，避免主裁逐场计算及小单位取整漏损。

## What Changes

- R2 用场景权重、动态僵持率及单次 RD100 选择五档共同战果，自动判烈度。
- 分配整数战损与跨轮余量，核对时间、控制权、行动回执和签署依据。

## Capabilities

### New Capabilities
- `dynamic-ground-combat`：从有效投入到联合战果、战损与行动后果。

### Modified Capabilities

无。

## Impact

依赖 `automate-movement-engagements`、`implement-tactical-doctrines` 及其前置能力。接入试算、裁判、损失账与签署，不对旧版交战叠骰。
