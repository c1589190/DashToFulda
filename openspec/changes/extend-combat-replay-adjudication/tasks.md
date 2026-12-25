# Tasks

## 1. 来源与保留选择

- [x] 1.1 对照 `add-campaign-branch-replay` 的完整条款和三项原场景，验证本变更保留原令、侦察重绑及独立审签；将前置规范同步顺序记入 `docs/timeline-branch-replay.md`。
- [x] 1.2 为 `src/timeline/replay.ts` 接入来源匹配及原骰索引；测试同场跨节点、骰 36 改判、增删交战、拆并歧义、旧骰制和缺骰暂停。
- [ ] 1.3 支持全量、按事件及按效果保留；验证原行动摘要不变、旧表与新表分开、保留理由可查、选择改变令旧批准失效，补 `docs/round-review.md`。

- [x] Debug A：`tests/timeline-replay.test.ts` 主持补裁改名、`LOSS`／`both` 加 6+6 暂停；恢复后沿用 3+4，双方各扣 3，原线摘要不变。`tests/timeline-correction-r1.test.ts` 覆盖首战 100→85 及重复签署；`tests/r2-isolated-round.test.ts` 覆盖换序、相接拆段、独立再遇及重试取骰次数。

  - 复验：主持服务拆段伪造行动、偏移 0.1 秒和 1 秒均暂停；同一双方再遇须有独立脱离依据。R2 还核对原场完整时窗、全轮凭据去重与真实再遇重试取骰次数。

## 2. 依赖、审签与恢复

- [ ] 2.1 在主持服务和 MCP 提供依赖预览与冲突处置；验证库存 4 保留损失 1 后不能投入 4、无权访问拒绝、硬错误禁止签署，更新 `docs/decision-runtime-notes.md`。
- [ ] 2.2 以隔离分支执行 H+16→20→24 和切线后续推，覆盖检查点中断、提交后重启、无重复费用、原线不变与隔离实验不可混入正式更正；运行 `npm run test:integration`，核对日志、源码增长及产物目录。

## Workflow follow-up

- 同步或归档本增量前，先由获授权维护者同步 `add-campaign-branch-replay`，确认主规范含“继承原令的连续重推”并复核届时完整条款，防止覆盖并行更新。
