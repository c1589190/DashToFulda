## Context

`src/mcp/server.ts` 统一注册工具，`runner.ts` 认证，业务在 `DecisionRuntimeService`。`command-translation.ts` 当前只发一次 JSON 请求。`command_intent_review` 已用于查询审阅列表，不能改成写入审核结果。

## Goals / Non-Goals

复用已有服务和 Zod 参数定义，为外部 GM/GA 和内置模型提供一致的工具语义。模型只能在本次任务范围内查询，写回由受权的业务入口执行。此阶段不扩展正式裁判权限，不要求所有候选经过模型。

## Decisions

1. 先登记现有工具及服务映射。按领域提取共享定义，含名称、说明、入参、读写性质、适用范围和执行函数。MCP 继续使用 `makeToolRunner`，内置调用直接传经服务端绑定的 principal 和目标席位，无需自连 HTTP。只迁移复用的工具，其他工具保留注册。校验同名工具无重复、旧客户端输入输出兼容。
2. 优先复用上下文、`seat_briefing`、授权情报、`action_get`、`command_intent_get` 和预演。对编制别名、地图目标、规则及候选校验缺口，先复用既有查询和校验函数，确有缺口才增加薄封装。禁止给模型未裁剪的 GM 全局上下文。按调用者、任务范围、接收席位的交集投影，每次调用重新授权。工具输出视为数据，不允许工具指定调用身份或触发嵌套生成。
3. 扩展 `llm-client.ts` 现有 Chat Completions 与 Responses 适配，保留路由、超时、并发和无工具模式。追踪调用 ID，校验参数，拒绝未知工具。建议默认每次任务最多 4 次模型请求、8 次工具调用、累计 32 KiB 工具结果、60 秒总时限，均可配置。复用现有生成上限，统一记录用量。模型不支持工具时用受限预取上下文走 JSON 模式。预算耗尽保留待澄清输入或报告审核失败。只对可机械修正的格式问题在预算内重试。
4. 结构化直交跳过翻译，组合输入按需比对，纯文本走翻译。校验复用阶段规则且无写入。语义审核按需发起，支持完全无原话的候选，明确此时无法判断原意。输出只给意见、依据、关联行动和可选建议，不接受模型自报认证信息。
5. 新增 `command_intent_assess` 与 `command_intent_adopt`，对应同名 HTTP 操作和共享服务。输入含 `operationId, openingHour, intentId, expectedVersion, contentDigest`，采纳另带 `assessmentId`。审核要求读取与代录授权，GA 可在委托内使用，纯读用户仅查看获准意见。按回合保存 `assessmentId, intentId, version, contentDigest, reviewer, status, findings[], suggestedCandidate?, createdAt`。意见含稳定类别、说明、行动引用。审阅查询按版本返回 `assessments`，不参与原候选摘要。异步写回校验版本，过期意见仅供历史查看。采纳走第一阶段更新服务，权限、去重、程序校验和确认失效规则相同。

## Risks / Trade-offs

- 模型端重复计费 → 检查收据及进行中操作，限制重试，超时不得重复写入，明确外部请求无法保证恰好一次。
- 私令混入错误或日志 → 工具返回按字段投影，用合成标记检查所有日志级别。

## Migration Plan

共享只读工具先用假模型对照验证，再接翻译和新增操作。缺少审核记录视为空列表。关闭工具和审核入口后保留查询与直交，不删除历史意见。
