# Tasks

## 1. 首战回归

- [x] 1.1 用 `tests/timeline-helpers.ts` 在独立临时存档建立 R1 H+20 同刻分支，补 `tests/timeline-correction.test.ts`，先在地面入口和 `runTrial` 复现首战实际 100、预期 85。专项见同组的 `tests/timeline-correction-r1.test.ts`，修复前两入口均断言失败（100 ≠ 85）。
- [x] 1.2 统一有效战力读取与重算、更正后失效双份缓存；覆盖自定义士气表、非零补给修正、有据覆盖和无档案初始化，断言基础值不变。
- [x] 1.3 增加旧节点读档、重试、分支重推和传统路径对照；运行 `npm run test:core` 与 `npm run test:integration`，验证原线 100、更正线 85、无重复折减或提交。核心 342 项、集成 34 项，全套 396 项均通过；浏览器用例实际执行，未跳过。
- [x] 1.4 在 `docs/timeline-branch-replay.md` 和 TODO-048 补复现与修复依据，核对链接、日志脱敏、源码增长及构建产物隔离。专项测试检查日志不含冻结原令正文和覆盖依据；临时存档与忽略的 `dist/` 隔离。最长触及文件为既有 `r1-engagement.ts`，本次未扩展其职责；新增专项测试约 9 KB。
