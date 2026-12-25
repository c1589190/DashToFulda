# Tasks

## 1. 来源与保留选择

- [x] 1.1 对照 `add-campaign-branch-replay` 的完整条款和三项原场景，验证本变更保留原令、侦察重绑及独立审签；将前置规范同步顺序记入 `docs/timeline-branch-replay.md`。
- [x] 1.2 为 `src/timeline/replay.ts` 接入来源匹配及原骰索引；测试同场跨节点、骰 36 改判、增删交战、拆并歧义、旧骰制和缺骰暂停。
- [x] 1.3 支持全量、按事件及按效果保留；验证原行动摘要不变、旧表与新表分开、保留理由可查、选择改变令旧批准失效，补 `docs/round-review.md`。

- [x] Debug A：`tests/timeline-replay.test.ts` 主持补裁改名、`LOSS`／`both` 加 6+6 暂停；恢复后沿用 3+4，双方各扣 3，原线摘要不变。`tests/timeline-correction-r1.test.ts` 覆盖首战 100→85 及重复签署；`tests/r2-isolated-round.test.ts` 覆盖换序、相接拆段、独立再遇及重试取骰次数。

  - 复验：主持服务拆段伪造行动、偏移 0.1 秒和 1 秒均暂停；同一双方再遇须有独立脱离依据。R2 还核对原场完整时窗、全轮凭据去重与真实再遇重试取骰次数。

## 2. 依赖、审签与恢复

- [x] 2.1 在主持服务和 MCP 提供依赖预览与冲突处置；验证库存 4 保留损失 1 后不能投入 4、无权访问拒绝、硬错误禁止签署，更新 `docs/decision-runtime-notes.md`。
- [x] 2.2 以隔离分支执行 H+16→20→24 和切线后续推，覆盖检查点中断、提交后重启、无重复费用、原线不变与隔离实验不可混入正式更正；运行 `npm run test:integration`，核对日志、源码增长及产物目录。

### 已验证的合成路径

- `tests/r2-campaign-runtime.test.ts`：真实战役服务的冻结原令、前置侦察、裁定、审签、发布中断与重试；地形重判沿同骰，按侧整数损失、撤退、验收位置和控制权均记录来源，超暴露、不可达位置、无在场控制会停止；H+16→20→24 后独立重推、保留损失/组织度/位置/控制/补给/迟滞、旧候选失效、原线不变、切线及恢复副本 H+28 续推。
- `tests/r2-front-sequence-runtime.test.ts`：冻结行动驱动同场分批投入、正面释放后接续、未投入免责、并行短场先结算及轮末后续机动；各场仅一份骰稿。`tests/integration/r2-effect-gui.test.ts` 核对新主持裁定入口和无权限拒绝。
- `tests/r2-loss-settlement.test.ts`：保留 1 辆损失后 4 辆余 3，拒绝下一场超额投入。`tests/integration/r2-replay-gui.test.ts` 实际运行桌面及窄屏保留依赖预检、更改并重新确认。`tests/r2-replay-decisions.test.ts` 实测 MCP 主持预检、席位拒绝、全部效果保留、签后重载、外骰与无骰、缺退路暂停、改选回旧方案须重新批准。`tests/timeline-replay.test.ts` 复验提交后中断恢复。见[主审记录](../../../docs/combat/acceptance.md#r2-campaign-check)；此处不改沿骰规范。

## Workflow follow-up

- 同步或归档本增量前，先由获授权维护者同步 `add-campaign-branch-replay`，确认主规范含“继承原令的连续重推”并复核届时完整条款，防止覆盖并行更新。
