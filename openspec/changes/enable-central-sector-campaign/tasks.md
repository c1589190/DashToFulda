## 1. 开局与结算

- [x] 1.1 抽取两席，生成规则，验证各部署战力及通路，启用城市控制。
- [x] 1.2 固定回归验证自动交战、试算、签署、发布和重载。
- [x] 1.3 验证跨轮路段中途续推及多场追撤。核对退路经过相邻战场时已占用、同秒续战和释放后实际可拦截的区别，保持真实冲突待裁。
  - 合成复测：[跨轮追撤](../../../tests/r2-follow-up-runtime.test.ts)、[相邻战场占用](../../../tests/r2-front-sequence-runtime.test.ts)、[同秒续战与释放](../../../tests/r2-ground-continuation.test.ts)、[再次分遣](../../../tests/r2-ground-routes.test.ts)、[归建守恒](../../../tests/r2-ground-fronts.test.ts)。连同 r2-continuation、r2-retreat、r2-loss-settlement 共 48 项通过，真实冲突仍待裁。
- [x] 1.3a 修复[分遣守恒与同环切段](../../../docs/todo/adjudication.md#ground-coverage)：覆盖估算和混合来源、库存尾差、实投唯一继承与真歧义，保留失败回执、原令和原骰；验证[冻结后重试、签署与重载](../../../docs/combat/acceptance.md#节点续战与冻结后恢复)及[独立分遣队续轮收单和预演](../../../tests/r2-detachment-orders.test.ts)。
- [x] 1.3b 验证跨轮在路段中途和抵达点[再次分遣](../../../tests/r2-ground-routes.test.ts)，按锁定通路复核，保留缺证或歧义待裁；核对大批分遣前后编制、库存和流量，区分留守母体与真正接替原场的实投部署，验证同轮再接敌授权、成批机动和交火后再分遣的节点扣账。见[原局 H+12 验收](../../../docs/combat/acceptance.md#节点续战与冻结后恢复)。
- [x] 1.3c 区分多个已停火对位与独立新对抗；核对同源分遣、明确接替、同时实投及重复占用仍受保护。在隔离副本复核两份旧骰后从原冻结轮显式重试，核对历史、骰稿和核销。
  - [继承回归](../../../tests/r2-ground-lineage.test.ts)、[合并后复算及续战](../../../tests/r2-ground-continuation.test.ts)和[冻结后显式重试](../../../docs/combat/acceptance.md#外部-dsh-实测)：保留三份失败回执和五份原骰，合并两次各取一枚新骰。八段核损、累计时长和暴露互斥已复核，候选账本按节点和型号与直属余额核对一致。GM 已签署，正式发布及取报仍见外部验收 6.2。
- [x] 1.4 接入现有枢纽及道路、地形耗时，验证途中择路、指定退点、溃退、无路待裁与跨轮续撤。见[合成验证](../../../tests/r2-retreat.test.ts)、[中央战区 V3 决定性战果与距离版两轮发布](../../../tests/central-retreat.test.ts)及[席位录单](../../../tests/integration/r2-orders-gui.test.ts)。

## 2. 决策与复盘

- [x] 2.1 接入文档白名单、授权查询、双席 GA 审核与 DM 确认。
- [x] 2.2 完整地图 Chromium 桌面及窄屏检查战斗表、侦察子节点。
- [x] 2.3 双席真实模型推至 H+4，核对回执和浏览器。26 项行动，无主动接战授权，未发生交战。战斗表另用固定命令回归。见[验收记录](../../../docs/combat/acceptance.md#中央战区双席验收)。
- [ ] 2.4 将审核门禁及任务处置推广至通用服务，补验换任、撤权、恢复和追加决策。
  - [外部双席合成回归](../../../tests/external-fulda.test.ts)：已验证版本审核、冻结后定向澄清及继续待裁。当前规则不自动追认追加行动，保留本项待复核。
