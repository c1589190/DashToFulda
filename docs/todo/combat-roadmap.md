# 自动战斗开发计划：R1 修复与 R2 规则包

[待办索引](../../TODO.md) · [裁判与接敌](adjudication.md) · [六维战力](platoon.md) · [战术卡](tactics.md) · [战果与重推](combat-resolution.md)

**本批审计反例已通过隔离复验，R2 正式发布仍关闭。** [Debug 复验](combat-debug.md)已覆盖默认重推、已到场双方的直接交火、单路段通路重评与跨轮强制撤退；第 7、8 项仍待完整验收。下表记录原有样例覆盖范围。 A–N 是机制选择，数字为首轮可调试推值。各变更的 `proposal.md` 说明范围，`design.md` 记录计算和兼容方案，`specs/` 是验收约束，以下链接直达实施清单。任务状态以各自 `tasks.md` 为准，不能把规划完整度当作功能进度。

## 交付顺序

| 编号 | 变更与任务 | 依赖 | 交付检查 |
| --- | --- | --- | --- |
| 0 | [R1 更正首战](../../openspec/changes/fix-r1-corrected-morale-power/tasks.md) | 独立 | 已验证：更正线首战 85、原线 100，读档重试一致 |
| 1 | [规则包与资源](../../openspec/changes/introduce-versioned-combat-rules/tasks.md) | A；与 0 协调公共入口 | 已验证：传统及 R1 兼容、规则资源锁定、R2 未就绪拒绝签署和发布 |
| 2 | [六维与配员](../../openspec/changes/derive-formation-combat-power/tasks.md) | B–D；1 | 已验证：机步排、混合训练、独立旅与金盾；待接入 R2 结算和工作台 |
| 3 | [战备与通路](../../openspec/changes/implement-operational-readiness/tasks.md) | E–G；1 | 已验证：组织度、跨轮库存、包围解除和席位隔离；待接入机动时序 |
| 4 | [机动与接战](../../openspec/changes/automate-movement-engagements/tasks.md) | H–I；2、3 | 已验证：穿插、中途拦截、接续、预备队和余程；隔离交火已接单路段推进，多段仍用模拟 |
| 5 | [战术卡](../../openspec/changes/implement-tactical-doctrines/tasks.md) | L–M；1 后可做编译，绑定需 2、3，执行需 4 | 已验证：收单冻结、实际投入兑换、原子费用和批准回退；已接隔离整轮，侧重方向待确认 |
| 6 | [动态战果与核销](../../openspec/changes/resolve-dynamic-ground-combat/tasks.md) | J–K；4、5 | 已验证：共同战果、分遣归建余量、行动回执及隔离两轮审查；不改正式头 |
| 7 | [原骰和部分重推](../../openspec/changes/extend-combat-replay-adjudication/tasks.md) | N；6、已有分支服务 | 默认重推同场误配已修复；待接入 GM 改判、部分保留、依赖预览和两轮切线 |
| 8 | [工作台与全流程](../../openspec/changes/integrate-combat-workbench/tasks.md) | 1–7，旧版回归含 0 | 五个入口、两席与主持、两轮恢复、无模型常规结算 |

## 追加决策：GM 主持推演

- **战力来源（2、5、6、8）**：常规值由原始编制与当前状态派生。GM 可改源数据，也可登记[随节点保存的特殊裁定](platoon.md#gm-power)，覆盖部分六维或单场最终权重，库存继续独立核账。
- **裁判方式（6–8，修订 N）**：[五种决定方式](adjudication.md#gm-modes)与[保留范围](combat-resolution.md#replay)分别选择。忠实重推默认沿骰；GM 可明确独立重推、指定骰点或直接指定战果。重试不等于新推演。
- **规范衔接**：第 7 项现有 [combat-result-replay](../../openspec/changes/extend-combat-replay-adjudication/specs/combat-result-replay/spec.md) 与 [campaign-continuity](../../openspec/changes/extend-combat-replay-adjudication/specs/campaign-continuity/spec.md) 把沿骰写成无条件要求。实施新增方式前需修订这两处和相关设计、任务，并对齐第 2、6、8 项的来源、核销和 GM 操作场景。本次只追加待办设计和调试计划，未同步主规范或变更正式规则。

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
