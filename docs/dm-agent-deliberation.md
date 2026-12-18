# A · DM Agent 两次先行研判与席间通信

优先开发。建议变更名 `implement-dm-agent-deliberation`。在现有六席合成局完成验收，无需等待 [B 旧剧本迁移](legacy-scenario-migration.md)。主持权限与提交边界沿用 [DM–GM 工作流](decision-runtime-notes.md)。

## 一轮怎么玩

1. **侦察前研判**。各席领取期初简报、上轮回执和个人待办，查询已知情况，按需联系友方。AI DM 完成一次研判后提交侦察决定，可明确不侦察。
2. **侦察反馈**。主推冻结并审签发布。各席只能读取在对应时点已向本席送达的报告。保存已耗时间和资源，正式时钟保持不变。
3. **作战前研判**。各席依据新情报和来信更新判断，处理需要回复的事项，再提交并确认正式命令。主推按现有流程组织试算、审签和发布。

研判本身不额外推进战役时钟。建议 AI 每阶段都留下简短工作备忘，允许无新增事项，通信自愿。真人可直接参与交流与确认。讨论、承诺和正式原令分开保存，GA 不能代替 DM 确认。

## 实施顺序

1. **先接通简报和反馈**。在 `src/runtime/` 提供按当前任职过滤的开局简报，包含职责、可指挥单位、可见位置与情报。`report_export` 依赖已发布的整轮历史，H+0 需要独立入口。检查 `intel-query.ts` 及答复引用校验，侦察发布后应读取本轮发布节点，避免只读期初快照。先用有实际观测的用例验证。
2. **接入研判和通信**。在两次收单中分别记录每席研判进度，按战局、轮次、阶段和任职恢复。支持同阵营总部与下级、同级之间的定向信件、回复、待办和限时等待。敌对阵营默认隔离。正式收单期间可继续交流。主推能查进度、暂停、处理超时与接管，换任后重新校验可见范围。
3. **接入执行器**。按席位加载模型和独立凭据，通过应用服务或共享 MCP 操作。复用现有候选、确认、冻结和收据。限制并发、调用预算与等待时长，等待来信时释放模型并发名额。个人记忆只保留可见事实、决定、承诺和未办事项，不保存完整模型对话。诊断日志按白名单脱敏。

参考 WorldSimulator 的 `packages/decision-agent/src/{activity-round,seat-mail,memory}.ts` 与 `scenarios/default/pilot/activity.mjs`。本机 `.runtime/dm/` 有六席配置和 H+0 测试局。自动化测试用独立临时局与离线模型，构建不依赖相邻仓库、本地凭据或真实模型。

## 首轮验收

六席走完两次研判，至少一对友席互相回复，一份新侦察报告只改变获报席位的简报。中途重启后不重复发信、交单或扣账。覆盖跨阵营拒绝、换任、超时、真人接管和未完成研判的提交处理。主推正式发布一次到 H+4，下一轮能恢复各席待办。

## 实现状态

已完成并通过合成回归（`tests/dm-agent-*.test.ts`）：

- `src/runtime/briefing.ts`、`recon-receipt` 与 `intel-state.ts` 提供 H+0 席位简报、本轮侦察回执，并让情报查询、答复引用校验和简报读取本轮侦察发布节点。
- `deliberation.ts`、`communications-seat.ts` 与 `memory.ts` 记录两阶段研判进度、主推暂停/恢复/超时/接管、同阵营信件/待办/回复/限时等待与按任职隔离的个人记忆。
- `agent-config.ts`、`agent-model.ts` 与 `agent-executor.ts` 按席位加载独立凭据和模型，提供离线确定性模型与 OpenAI 兼容适配器；限制并发、调用预算和等待时长，等待回信时释放模型名额，重启重跑不重复发信或交单。
- 共享 MCP 新增 `seat_briefing`、`recon_receipt`、`activity_status`、`activity_complete`、`activity_control`、`communication_contacts`、`communication_send`、`communication_reply`、`communication_inbox`、`communication_handle`、`communication_wait`、`decision_memory_get` 与 `decision_memory_update`，GM 工作台 HTTP 接口同步接入。
- 自动化测试使用独立临时局与离线模型，不读取相邻仓库、`.runtime/dm/` 凭据或真实模型。
