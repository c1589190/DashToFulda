# Proposal

## Why

TODO-050：单一战力无法解释型号、训练、缺员与分遣对具体能力的影响。混合编制不能用平均护甲代替实际暴露。

## What Changes

- 用装备模板、型号权重及覆盖值、直属人员和训练推导六维能力，提供满编和当前视图。
- 分离库存、乘员、实际贡献和暴露，按穿甲与防护分组计算金盾。

## Capabilities

### New Capabilities
- `formation-combat-power`：编制到部署的六维贡献与目标配对。

### Modified Capabilities

无。

## Impact

依赖 `introduce-versioned-combat-rules`；涉及 `src/formations/`、`src/deployment/`、`src/orbat/` 和剧本目录，不复用 R1 累计损失权重。
