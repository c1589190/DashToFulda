# DashToFulda 功能待办

**一个 TODO 记录一项需要交付的功能。** 同一功能涉及的多个问题、待核实原因和验收案例写在一起。点击功能名查看实际问题、功能缺陷、预期修复方式与效果。维护规则见 [AGENTS.md](AGENTS.md)。

优先级为排期建议。立项后在状态栏链接 OpenSpec 变更。已合并编号保留原链接，新增编号接续历史最大编号。

## P0 · 正式结果与数据安全

| 编号 | 功能 | 状态 | 归入的旧编号 |
| --- | --- | --- | --- |
| TODO-003 | [签署前核对命令与实际行动](docs/todo/integrity.md#todo-003) | 待处理 | — |
| TODO-018 | [按席位生成、分发和更正战报](docs/todo/reporting.md#todo-018) | 待处理 | 019–021 |

**既有交接包需单独处理**：请获授权负责人及时核实凭据有效性和传播范围，必要时轮换。详见 [TODO-036](docs/todo/security.md#todo-036)。

## P1 · 主持流程与战局恢复

[自动战斗开发计划](docs/todo/combat-roadmap.md) · [Debug 计划与复现条件](docs/todo/combat-debug.md)：R1 同场重推误换骰已修复；R2 仍在隔离验收。

| 编号 | 功能 | 状态 | 归入的旧编号 |
| --- | --- | --- | --- |
| TODO-008 | [选择裁判模式并标明结果来源](docs/todo/adjudication.md#todo-008) | [规则包基础已验证](openspec/changes/introduce-versioned-combat-rules/tasks.md)；[GM 五种裁判方式](docs/todo/adjudication.md#gm-modes)待实施 | 013 |
| TODO-009 | [自动发现途中接触并逐项复核](docs/todo/adjudication.md#todo-009) | [途中接敌](openspec/changes/automate-movement-engagements/)已接入试推；[地面覆盖与战斗面](docs/todo/adjudication.md#ground-coverage)已验证递归分遣、同环续战、邻场占用及原局恢复至 H+12，复杂拆并、跨分支保留项及全战役待验 | 010–012 |
| TODO-014 | [在工作台分步主持完整回合](docs/todo/game-master.md#todo-014) | 待处理 | 015、017 |
| TODO-048 | [跨轮记录和应用士气与包围效果](docs/todo/adjudication.md#todo-048) | [R1 修复](openspec/changes/fix-r1-corrected-morale-power/tasks.md)及 [R2 合成战役战备](openspec/changes/implement-operational-readiness/tasks.md)已验证；待正式剧本校准 | — |
| TODO-049 | [缩小接战触发范围，让部队能够穿插](docs/todo/adjudication.md#todo-049) | [合成局机动与接战](openspec/changes/automate-movement-engagements/)已接入，待扩大剧本覆盖 | — |
| TODO-050 | [按编制、训练与装备查看部队六维战力](docs/todo/platoon.md#todo-050) | [派生核心已验证](openspec/changes/derive-formation-combat-power/tasks.md)；[节点特殊裁定](docs/todo/platoon.md#gm-power)及自动来源已接合成战役，待正式装备校准 | — |
| TODO-051 | [按动态战果表用一次 RD100 判定地面交战](docs/todo/combat-resolution.md#todo-051) | [战果](openspec/changes/resolve-dynamic-ground-combat/)与[默认重推](openspec/changes/extend-combat-replay-adjudication/)及[保留与改判](docs/todo/combat-resolution.md#replay)已通过[合成战役与工作台验收](docs/combat/acceptance.md#r2-campaign-check)；正式剧本参数待校准 | — |
| TODO-052 | [用可复用战术卡表达师级战斗侧重](docs/todo/tactics.md#todo-052) | [战术](openspec/changes/implement-tactical-doctrines/)与[工作台](openspec/changes/integrate-combat-workbench/)已接合成局；损失侧重语义待确认 | — |
| TODO-053 | [按任务裁定并复盘空战与特殊袭击](docs/todo/non-ground.md#todo-053) | 暂缓；六维陆战接入期间空战可沿用旧规则，特殊袭击范围待确认 | — |

### 中央战区试推

- [TODO-054 双席中央战区与城市控制](docs/todo/central-front.md#todo-054) · 实施中，接续 049–051。
- [TODO-055 地图复盘与战斗解释](docs/todo/central-front.md#todo-055) · 实施中，接续 052。
- [TODO-056 统一文档库与决策工作流](docs/todo/central-front.md#todo-056) · 实施中，关联 014。

## 已完成与旧编号去向

工程阶段验收：[运行可靠性](openspec/changes/improve-runtime-reliability/tasks.md) · [存档与数据安全](openspec/changes/safeguard-campaign-storage/tasks.md) · [地图与启动](openspec/changes/improve-map-and-startup/tasks.md)。

[旧编号去向](docs/todo/engineering.md#todo-042)：042、043 的回归案例及 047 的工具整理随对应功能实施；044、045 已完成。
