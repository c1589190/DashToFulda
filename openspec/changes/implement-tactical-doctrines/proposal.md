# Proposal

## Why

TODO-052：逐场解释自由文本成本高，固定增益又缺少取舍。玩家和 AI 需要可复用、可验证的战术选择。

## What Changes

- 八张预设与自定义卡共用声明式指令、编译、授权继承、绑定和执行。
- 把排序、能力兑换、额外开销、条件回退与损失侧重放入同一预算和确认流程。

## Capabilities

### New Capabilities
- `tactical-doctrines`：原令内的战术选择、合法性和实际代价。

### Modified Capabilities

无。

## Impact

依赖规则包与六维战力，执行接入 `automate-movement-engagements`。影响 `src/orders/`、试算和私有卡库，不运行玩家脚本或战时模型。
