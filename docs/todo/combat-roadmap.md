# 自动战斗开发计划：R1 修复与 R2 规则包

[待办索引](../../TODO.md) · [裁判与接敌](adjudication.md) · [六维战力](platoon.md) · [战术卡](tactics.md) · [战果与重推](combat-resolution.md)

**已锁定就绪规则的合成局可通过战役服务审签发布，常规开局没有启用 R2。** [Debug 复验](combat-debug.md)记录早期隔离反例。合成验收与正式剧本参数校准分开。 A–N 是机制选择，数字为首轮可调试推值。各变更的 `proposal.md` 说明范围，`design.md` 记录计算和兼容方案，`specs/` 是验收约束，以下链接直达实施清单。任务状态以各自 `tasks.md` 为准，不能把规划完整度当作功能进度。

本阶段按[GM 主持战役实施与验收计划](combat-delivery.md)执行。[主审记录](../combat/acceptance.md#r2-campaign-check)区分两轮交战、真实 LLM 自主机动、离线重推和预算偏差。

## 交付顺序

| 编号 | 变更与任务 | 依赖 | 交付检查 |
| --- | --- | --- | --- |
| 0 | [R1 更正首战](../../openspec/changes/fix-r1-corrected-morale-power/tasks.md) | 独立 | 已验证：更正线首战 85、原线 100，读档重试一致 |
| 1 | [规则包与资源](../../openspec/changes/introduce-versioned-combat-rules/tasks.md) | A；与 0 协调公共入口 | 已验证：传统及 R1 兼容、规则资源锁定、R2 未就绪拒绝签署和发布 |
| 2 | [六维与配员](../../openspec/changes/derive-formation-combat-power/tasks.md) | B–D；1 | 已验证：机步排、混合训练、独立旅与金盾；已接入合成战役结算及节点特殊裁定 |
| 3 | [战备与通路](../../openspec/changes/implement-operational-readiness/tasks.md) | E–G；1 | 已验证：组织度、跨轮库存、包围解除和席位隔离；已接入合成机动时序 |
| 4 | [机动与接战](../../openspec/changes/automate-movement-engagements/tasks.md) | H–I；2、3 | 已验证：穿插、中途拦截、接续、预备队和余程；合成战役支持多段机动与并行正面 |
| 5 | [战术卡](../../openspec/changes/implement-tactical-doctrines/tasks.md) | L–M；1 后可做编译，绑定需 2、3，执行需 4 | 已验证：收单冻结、实际投入兑换、原子费用和批准回退；已接合成整轮，侧重方向待确认 |
| 6 | [动态战果与核销](../../openspec/changes/resolve-dynamic-ground-combat/tasks.md) | J–K；4、5 | 已验证：共同战果、分遣归建余量、行动回执及合成两轮审签发布 |
| 7 | [原骰和部分重推](../../openspec/changes/extend-combat-replay-adjudication/tasks.md) | N；6、已有分支服务 | 已验证合成战役的沿骰、GM 改判、部分保留、依赖预览及两轮切线恢复 |
| 8 | [工作台与全流程](../../openspec/changes/integrate-combat-workbench/tasks.md) | 1–7，旧版回归含 0 | 已验证：五个工作入口、敌对两席真实模型下令与执行、两轮恢复、冻结后零调用 |

## 追加决策：GM 主持推演

- **战力来源（2、5、6、8）**：常规值由原始编制与当前状态派生。GM 可改源数据，也可登记[随节点保存的特殊裁定](platoon.md#gm-power)，覆盖部分六维或单场最终权重，库存继续独立核账。
- **裁判方式（6–8，修订 N）**：[五种决定方式](adjudication.md#gm-modes)与[保留范围](combat-resolution.md#replay)分别选择。忠实重推默认沿骰；GM 可明确独立重推、指定骰点或直接指定战果。重试不等于新推演。
- **规范衔接**：第 7 项现有 [combat-result-replay](../../openspec/changes/extend-combat-replay-adjudication/specs/combat-result-replay/spec.md) 与 [campaign-continuity](../../openspec/changes/extend-combat-replay-adjudication/specs/campaign-continuity/spec.md) 把沿骰写成无条件要求。代码按已确认的 GM 追加决策实现。上述增量和相关设计修订待逐项确认，需同步对齐第 2、6、8 项的来源、核销和 GM 操作场景；主规范尚未同步。

## 联调约定

1. **先保护旧局。** 0 单独回归和交付。1 锁定规则清单与试算上下文，复用战役服务、命令冻结、侦察、空战、签署、资源库与原子提交。新规则仅供独立合成局试推，不改写已签历史。
2. **并行实现。** 2 输出部署及直属来源、六维、配员与穿甲组；3 输出同一部署在指定时刻的战备、资格与库存。两者都不维护第二份人员装备账。5 的纯编译不依赖盘面。共用状态模型、试算入口及资源白名单由 1 先界定，避免多处各自改写。
3. **先测时序，再接真实战果。** 4 用确定性模拟结果测试中断和续行。5 根据原令返回排序、预备、兑换和费用。6 从实际时段锁表，返回唯一效果、余量、位置与回执，替换模拟结果。对照同一组短接战、完整投入、旧 R1，禁止重复消耗、重复折损和额外掷骰。
4. **再测纠错。** 7 用同一 H+16 期初推至 H+24，分别全量重算和只保留损失，重启后续推。现行[分支变更](../../openspec/changes/add-campaign-branch-replay/specs/campaign-continuity/spec.md)尚未并入主规范，须先同步其完整条款，再同步 7 的 `campaign-continuity` 增量。未满足顺序时不能归档 7。
5. **最后启用。** 8 在桌面与窄屏验收部队详情、战术选择、战术工坊、战斗复盘、剧本规则配置。验证授权、换任、失效、恢复与正式发布。冻结至常规候选的额外模型调用为 0。未完成关键验收时保持正式入口关闭。

## 每项交付约束

- 实施前按当前工作区复核依赖、并行修改与相应规范。每项使用隔离的合成局、独立运行输出来验证，记录实际运行和跳过项；检查新增文件体积、最长源码、文档链接与日志脱敏。总验收运行 `npm test` 和 `openspec validate --all --strict`。
- 地形细表、正面容量、接续速率、烈度触发阈值、各类别损失系数和资源强化价格属于剧本调参。先交付带来源的可运行合成配置与边界测试；缺少实际剧本依据时明确提示，不能将试推值冒充历史定值。
- TODO-003、008、009、014、018 只衔接战斗相关范围，完成 R2 不等于自动关闭这些待办。保留既有验收记录，修复后的结论须附独立复验依据。
