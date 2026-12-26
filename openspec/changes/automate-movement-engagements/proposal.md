# Proposal

## Why

TODO-009、049：目前 R1 处理预填交战后才生成途中接触，无法由途中遭遇决定剩余路线。接近同一走廊也不应自动阻止穿插。

## What Changes

- 按实际时序发现接触，以已知情报、授权和战备决定交火、牵制、绕行或继续机动。
- 用正面容量和接续时段确定双方投入、暴露、预备队及交战来源。
- 单独启用节点续战：在四小时总结算时按有效交火累计时长补付增量，未脱离的同场沿用首次战果表和原骰。
- 在独立双席新局试推地面覆盖与分面分遣，同批先锁定互斥来源，各面单独掷骰、核账和追撤。保留旧局的临时距离判据与周长算法；新版用双方边界的空间中点线，完全包含时按完整外围交战并提高双方实投战损。

## Capabilities

### New Capabilities
- `engagement-scheduling`：机动中断、授权接敌及有效投入时序。

### Modified Capabilities

无。

## Impact

依赖 `derive-formation-combat-power` 和 `implement-operational-readiness`。涉及机动、接触、侦察投影、命令回执；战果由后续变更提供。
