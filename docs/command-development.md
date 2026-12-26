# 命令系统开发交接

## 开发顺序

每次只执行指定阶段。打开对应目录，读 `proposal.md`、`design.md`、`specs/*/spec.md`、`tasks.md`。按依赖完成并验证后逐项勾选。第一至三阶段由后端 Agent 串行实施，第四阶段由主审负责前端和最终验收。

| 阶段 | OpenSpec 变更与清单 | 交付给下一阶段 |
|---|---|---|
| 1 | [repair-command-intent-runtime](../openspec/changes/repair-command-intent-runtime/tasks.md) | 三种输入、来源、收单状态、读写授权、视角过滤和完整席位列表 |
| 2 | [implement-shared-agent-tools](../openspec/changes/implement-shared-agent-tools/tasks.md) | 共享工具、受限模型循环、翻译、独立审核和显式采纳 |
| 3 | [implement-rule-based-command-preview](../openspec/changes/implement-rule-based-command-preview/tasks.md) | 单条及联合预演、轨迹、缺项、冲突、历史与合成样例 |
| 4 | [redesign-command-review-workbench](../openspec/changes/redesign-command-review-workbench/tasks.md) | 代码复核、地图工作台、Chromium 实测、八席与真实模型联调 |

## 工作区与边界

- 从含未提交和未跟踪文件的当前工作区继续。先看 `git status -sb`、`git diff --stat HEAD`、`git ls-files --others --exclude-standard`。确认能读到 `src/runtime/command-intent.ts`、`tests/command-preview.test.ts` 和四份计划。仅检出远程 main 会缺少这些文件。保留现有改动，不执行清空、覆盖、提交、推送或归档。
- 阅读 `AGENTS.md`、`docs/initial-research.md`、`docs/command-intent-preview.md` 及原变更 `openspec/changes/add-command-intent-preview/`。原变更的勾选只代表旧实现。当前计划补充结构化直交、独立审核和规则预演。保留旧接口和原有自动模式。遇到本机会话历史可用时，修改前用 `deja --framed blame <路径> --json` 核对目标文件的既有决策。
- 后端阶段不改 `assets/viewer/`、剧本数据或正式裁判规则。复用现有业务服务和验证逻辑。可按阶段调整对应测试，说明被替代的旧预期，补等价或更强断言。不要删测试、放宽权限或用固定结果凑通过。前端契约变化须列出差异和兼容方式。
- 使用合成局、临时存档和本地假模型，禁用真实付费调用直至第四阶段获准联调。`old/`、私令、凭据、真实存档及完整对话不进入构建、测试、提示样例或报告。诊断日志遵守项目白名单，记录阶段、结果、耗时、计数、稳定错误码和正式状态是否改变。

## 已核实的基线

上一轮隔离测试时 `origin/main` 为 `c1d8988`，远程原版 267 项有 131 项失败，其中 130 项源于六席剧本无 `NATO-1CAG`，另一项动员人数断言过时。含本地修复的工作树 285 项全过。新测试数量可增长，阶段报告以实际运行结果为准。

保留 `src/scenario/loader.ts` 的南德条件加载和 `tests/mobilization-two-round.test.ts` 的人数修正。第 13、14、16 坦克师初始分别 4680、4680、1925 人，上限 7800、7800、7700 人，合计增量 11285、23300，正式剧本总数 130881、225718。编制压缩显示由第四阶段单独回归。

## R2 合成局的战术确认

R2 规则清单用 `rules.tactics` 锁定卡片规则。可在 `rules.tacticOrders` 按编制节点设置 `mandatory`、`allowExplicit` 和 `default`；其中卡名引用同一规则清单内的预设。在任 DM 可用运行服务的 `setCommandTactic` 为自己指挥的节点保存上级选择，提交预设或声明式源卡；同阵营共享对象须明确指定。正式 R2 发布仍关闭。

收单时可在原事项的 `parameters.tacticSelection` 填 `{ "preset": "preserve" }` 或服务端发出的 `{ "card": ... }` 引用。服务端重算 `parameters.tacticBinding`，不信任客户端提交的绑定。顺序为剧本约束、已授权显式选择、有效上级、编制默认、均衡。一个事项包含多支部队且各自解析结果不一致时，请拆分事项或在获准时明确选卡。

候选摘要包含战术绑定；若上级在确认前改卡、撤权或指挥关系变化导致结果不同，请重新提交并确认候选。已确认原令冻结时核对它所引用的不可变版本，后续重算不随工作卡库更新，缺资源则暂停。旧 R1 和传统收单保持原路径。

## 每阶段验收

在仓库根目录执行，`CHANGE` 替换为当前阶段目录名。先做针对性测试，再跑全量。运行产物放在已忽略目录。

```sh
CHANGE=repair-command-intent-runtime
openspec status --change "$CHANGE"
npm run build
node --test dist/tests/command-intent*.test.js dist/tests/command-preview*.test.js
npm test
openspec validate "$CHANGE" --strict
git diff --check
git status -sb
```

新增测试若不匹配上述通配符，另行指定。检查新文件体积和最长源码，接近 300 行时按职责评估拆分。报告变更文件、接口示例、测试通过/失败/跳过数、未完成项、假模型和真实模型覆盖、下一阶段注意事项。失败项保持未勾选，给出复现方式。阶段间核对前序接口和回归结果，避免并发修改同一工作树。

## 可复制提示词

1. 阅读 `docs/command-development.md`，按 OpenSpec 实施第 1 阶段 `repair-command-intent-runtime`。只做本阶段，逐项测试勾选，交付验收报告。
2. 阅读 `docs/command-development.md`，核对第一阶段交付，实施第 2 阶段 `implement-shared-agent-tools`。复用现有服务，用假模型验收，完成后报告。
3. 阅读 `docs/command-development.md`，核对前两阶段交付，实施第 3 阶段 `implement-rule-based-command-preview`。复用正式规则，交付测试结果和前端样例，保留前端给主审。
4. 主审按 `docs/command-development.md` 复核后端，实施第 4 阶段 `redesign-command-review-workbench`，亲自用 Chromium 验收并报告八席联调结果。
