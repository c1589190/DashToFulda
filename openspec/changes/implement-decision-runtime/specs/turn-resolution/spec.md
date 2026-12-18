# Spec Delta

## MODIFIED Requirements

### Requirement: 人工与自动提交边界

系统 MUST 默认采用人工模式，只有通过独审且争议已解决的 `ready` 候选可以提交。自动模式通过后直接发起提交。人工决定须匹配战局、回合、版本和令牌。订单确认 MUST 绑定候选版本或内容摘要；改稿、退回、撤回或更换确认者后旧确认 MUST 失效，冻结 MUST 拒绝过期确认。旧记录未提供版本或摘要时 MUST 继续兼容。

#### Scenario: 退回或取回旧版

- **WHEN** 主持人发出有效的 `revise` 或 `reopen`
- **THEN** 生成新的人工模式候选，重新构建和审查，旧确认失效

#### Scenario: 自动修正耗尽

- **WHEN** 从 `failed` 或 `blocked` 自动重建两次后再次失败或被阻断
- **THEN** 暂停自动修正，等待主持人处理

#### Scenario: 放弃本批

- **WHEN** 主持人提交有效 `discard`
- **THEN** 关闭批次，保留历史与原盘面，允许同一轮另起批次

#### Scenario: 确认绑定过期

- **WHEN** 候选在确认后被修改，冻结时仍引用旧版本或旧内容摘要
- **THEN** 返回 `STALE_CONFIRMATION` 并拒绝冻结，保留正式状态不变
