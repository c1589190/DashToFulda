# DashToFulda 项目待办

按编号查找，点击标题查看实际问题、功能缺陷、预期修复方式和效果。详情标记证据强度：**已确认**指观察到现象，**待验证**表示仍需复现或核实，**改进需求**来自使用反馈。六轮推演的数字描述当次交接样本。

优先级是排期建议：**P0** 正式结果与数据安全 · **P1** 推演流程与人工负担 · **P2** 体验、性能与诊断 · **P3** 长期治理。维护流程见 [AGENTS.md](AGENTS.md)。已立项条目在状态栏链接对应 OpenSpec 变更。

## 正式结算与数据一致性

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-001 | P0 | [正式结算全链路一致性校验](docs/todo/integrity.md#todo-001) | 待处理 |
| TODO-002 | P0 | [正式结算后的更正机制](docs/todo/integrity.md#todo-002) | 待处理 |
| TODO-003 | P0 | [冻结命令与机动执行核对](docs/todo/integrity.md#todo-003) | 待处理 |
| TODO-004 | P0 | [战损事件与账本双向校验](docs/todo/integrity.md#todo-004) | 待处理 |
| TODO-005 | P0 | [重裁分支与正式版本切换](docs/todo/integrity.md#todo-005) | 待处理 |
| TODO-006 | P0 | [重裁后的旧试算和回执有效性](docs/todo/integrity.md#todo-006) | 待处理 |
| TODO-007 | P0 | [跨回合更正影响分析](docs/todo/integrity.md#todo-007) | 待处理 |

## 规则引擎与裁判

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-008 | P1 | [明确人工裁判与 R1 规则路径](docs/todo/adjudication.md#todo-008) | 待处理 |
| TODO-009 | P1 | [在人工裁判中复用途中接触判定](docs/todo/adjudication.md#todo-009) | 待处理 |
| TODO-010 | P1 | [待裁接触逐项复核](docs/todo/adjudication.md#todo-010) | 待处理 |
| TODO-011 | P1 | [移除接触复核中的剧本硬编码](docs/todo/adjudication.md#todo-011) | 待处理 |
| TODO-012 | P1 | [侦察覆盖与分队接触复核](docs/todo/adjudication.md#todo-012) | 待处理 |
| TODO-013 | P1 | [核实正式裁判输入的来源标识](docs/todo/adjudication.md#todo-013) | 待确认 |

## 主持工作台、战报与席位

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-014 | P1 | [统一 GM 回合执行入口](docs/todo/game-master.md#todo-014) | 待处理 |
| TODO-015 | P1 | [让人工裁判工作台覆盖常用操作](docs/todo/game-master.md#todo-015) | 待处理 |
| TODO-016 | P1 | [独立沙盒与多方案比较](docs/todo/game-master.md#todo-016) | 待处理 |
| TODO-017 | P1 | [核实命令评估与半自动审裁的使用障碍](docs/todo/game-master.md#todo-017) | 待确认 |
| TODO-018 | P0 | [战报绑定正式版本](docs/todo/reporting.md#todo-018) | 待处理 |
| TODO-019 | P1 | [人工裁判结果生成战报与执行回执](docs/todo/reporting.md#todo-019) | 待处理 |
| TODO-020 | P1 | [战报送达与签收登记](docs/todo/reporting.md#todo-020) | 待处理 |
| TODO-021 | P2 | [适合外部通信渠道的战报导出](docs/todo/reporting.md#todo-021) | 待处理 |
| TODO-022 | P1 | [AI 任务生命周期与中断恢复](docs/todo/agents.md#todo-022) | 待处理 |
| TODO-023 | P1 | [AI 调用统计与失败诊断](docs/todo/agents.md#todo-023) | 待处理 |

## 日志与诊断

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-024 | P1 | [统一接入正式推演日志](docs/todo/observability.md#todo-024) | 待处理 |
| TODO-025 | P1 | [人工裁定与更正审计](docs/todo/observability.md#todo-025) | 待处理 |
| TODO-026 | P2 | [降低只读查询日志噪声](docs/todo/observability.md#todo-026) | 待处理 |
| TODO-027 | P2 | [按战局和回合归档日志](docs/todo/observability.md#todo-027) | 待处理 |
| TODO-028 | P2 | [统一启动入口的调试配置](docs/todo/observability.md#todo-028) | 待处理 |
| TODO-029 | P2 | [核实前端异常的持久化诊断能力](docs/todo/observability.md#todo-029) | 待确认 |
| TODO-030 | P2 | [日志检索与脱敏诊断报告](docs/todo/observability.md#todo-030) | 待处理 |

## 存档与数据安全

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-031 | P1 | [试算文件复用编制与大型资源](docs/todo/storage.md#todo-031) | 待处理 |
| TODO-032 | P1 | [安全清理临时运行目录](docs/todo/storage.md#todo-032) | 待处理 |
| TODO-033 | P2 | [建立长期存档增长基准](docs/todo/storage.md#todo-033) | 待处理 |
| TODO-034 | P2 | [核实历史快照的孤立文件误报](docs/todo/storage.md#todo-034) | 待确认 |
| TODO-035 | P1 | [提供只读存档健康检查工具](docs/todo/storage.md#todo-035) | 待处理 |
| TODO-036 | P0 | [安全导出与战局交接](docs/todo/security.md#todo-036) | 待处理 |
| TODO-037 | P0 | [核实并处置交接包凭据风险](docs/todo/security.md#todo-037) | 待处理 |
| TODO-038 | P2 | [按用途隔离运行目录](docs/todo/security.md#todo-038) | 待处理 |

## 地图、服务与工程治理

| 编号 | 优先级 | 详情 | 状态 |
| --- | --- | --- | --- |
| TODO-039 | P2 | [确认双方兵牌聚合策略](docs/todo/interface.md#todo-039) | 待确认 |
| TODO-040 | P2 | [席位配色、图例与可读性](docs/todo/interface.md#todo-040) | 待处理 |
| TODO-041 | P2 | [服务启动与端口冲突提示](docs/todo/interface.md#todo-041) | 待处理 |
| TODO-042 | P1 | [用合成案例回归实际主持流程](docs/todo/engineering.md#todo-042) | 待处理 |
| TODO-043 | P2 | [补齐地图与接触复核专项测试](docs/todo/engineering.md#todo-043) | 待处理 |
| TODO-044 | P3 | [建立项目待办机制](docs/todo/engineering.md#todo-044) | 已完成 |
| TODO-045 | P3 | [重整门户与 Agent 开发指南](docs/todo/engineering.md#todo-045) | 已完成 |
| TODO-046 | P3 | [完善 OpenSpec 项目配置](docs/todo/engineering.md#todo-046) | 待处理 |
| TODO-047 | P3 | [将成熟的临时工具纳入版本管理](docs/todo/engineering.md#todo-047) | 待处理 |
