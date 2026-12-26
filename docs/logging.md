# 结构化运行日志

运行日志由 `src/logging/` 统一提供，与正式账本、战报和存档分开存放（默认运行目录 `.runtime/logs/`，已排除出 Git）。所有事件通过同一个白名单记录接口写出 JSON 行。

## 事件字段

每条记录包含以下字段（按需出现）：

| 字段 | 含义 |
|---|---|
| `ts` | 现实时间，ISO 8601 字符串（不是游戏时间） |
| `level` | `debug` / `info` / `warn` / `error` |
| `event` | 稳定事件名，如 `orders.frozen`、`trial.failed` |
| `operation` | 所属操作：`store` / `orders` / `trial` / `sign` / `commit` / `round` 等 |
| `result` | `started` / `ok` / `completed` / `failed` / `rejected` / `duplicate` / `recovered` / `ignored` |
| `campaignId` | 战局号（可用时） |
| `gameHour` | 游戏时钟，自 H+0 起算的小时数（如 `4` 表示 H+4） |
| `trialId` | 试算编号（试算、签署、提交及失败定位） |
| `phase` | 阶段或操作阶段，如 `3A` / `3B` / `3C` / `summary` |
| `conflictPhase` | 重复核销等冲突的既核销阶段 |
| `durationMs` | 阶段耗时（现实毫秒） |
| `counts` | 汇总数量/状态，键名和字符串值受白名单与脱敏过滤 |
| `errorCode` | 稳定错误码，如 `DUPLICATE_ALLOCATION` |
| `message` | 脱敏后的简短说明（敏感模式替换为 `[REDACTED]`） |
| `debug` | 仅调试开关打开时保留的白名单逐单位/份额标识 |
| `truncated` | 超出单条字节上限时的有效摘要标记 |

## 白名单、脱敏与调试开关

- 任何未在白名单中的顶层字段（如 `orderText`、`credential`、`modelConversation`、`board`、`guidance`）都会被丢弃，不会写入日志。
- 私令正文和裁判私有说明只保留在内存/正式历史中，不进入日志、异常消息或只读复盘投影。
- 所有字符串均经过控制字符清理与敏感模式脱敏：凭据/token/口令、私令/模型对话/完整盘面关键词及 `PRIVATE_*` 标记会变为 `[REDACTED]`；异常输出只记录稳定错误码与安全说明。
- 逐单位细节默认关闭；构造 `Logger` 时显式传入 `debug: true`（或 `level: "debug"`）才保留 `debug` 内的单位/份额白名单字段。演示程序可用环境变量 `DASHTOFULDA_LOG_DEBUG=1` 打开。

## 跨入口诊断

`play`（含工作台 HTTP）、MCP、演示和续推共用 `runtimeLogger`，从启动配置读取日志目录，MCP 可用 `--log-dir` 覆盖。独立时间线样例写入存档旁的 `<目录>.logs/`。`DASHTOFULDA_LOG_DEBUG=1` 启用调试白名单。

- `commit.validated` 是提交输入校验通过，不等于 `commit.committed`。`formalState` 为 `changed`、`unchanged` 或 `unknown`；未知时以正式指针和回执为准。
- `attempt` 为请求尝试序号；`usageKnown=false` 表示用量未知，此时不写 `usageTokens`。数字 0 仅代表已知为零。
- 聊天、活动、收件箱与回合状态快速查询首条即写，5 秒窗口内重复成功记录用 `repetitions` 表示额外次数，耗时为这些重复请求的总和。错误和耗时达到 500 毫秒的请求单独保留。进程强制退出可能丢失末尾未刷新的查询汇总。

## 文件上限、轮转与故障

- 默认每个文件 1 MiB、含当前文件保留 3 份、单条记录上限 4096 UTF-8 字节，可通过 `RotatingFileSinkOptions` 配置 `maxFileBytes`、`maxFiles`、`maxRecordBytes`。
- 写入前按 UTF-8 字节检查单条记录；超长中文记录会缩减为仍可解析的 JSON 摘要并标记 `truncated: true`。
- 超过单文件上限时轮转当前文件，清理只发生在配置的日志目录和日志文件名模式内，不影响存档与账本。
- 日志写入失败只返回 `{ ok: false, errorCode: "LOG_WRITE_FAILED" }` 并通过 `onFailure` 单独报告；不抛出异常、不撤销正式提交。提交结果会把诊断故障单独放入 `diagnostics`，恢复日志后可识别既有提交，重复提交不会再次推进时钟。

## 主持诊断报告

从本机服务配置的日志目录读取 `campaign`、`mcp`、`demo`、`demo-continue`、`sample` 的日志及轮转文件。MCP 自定义日志目录与工作台不同时，工作台不会跨目录读取。旧记录缺少战局号时不归入任何战局。诊断中的 H+ 取事件的 `gameHour`，提交事件用期末时间；查完整一轮时一并检查期初和期末。

- 每页 50 条，窗口最多 5000 条，按现实时间倒序；源记录变化时需刷新再翻页。单文件超过 16 MiB 或行超过 65536 字符时跳过并提示。轮转、损坏、截短及缺失不能作为未执行的证明。
- 手动按战局和 H+ 归档，忽略其他筛选项。仅存白名单字段，按内容去重，每局至多 64 份，达到上限应先离线转存；不随活动日志轮转删除。报告不携带原始消息、调试明细、模型对话或任务文件。
- `agent.request.started` 按物理请求计数；`completed` 和 `failed` 汇总已知用量。`agent.model.*` 是执行器视角，不能再叠加。阶段耗时按报告的单项累加，并发时不等于总墙钟时间。故障先按错误码缩小范围，再核对相应业务回执。

## 关键事件覆盖

读档（`store.loaded` / `store.recovered`）、收单（`orders.candidate_prepared` / `orders.confirmed`）、冻结与拒绝（`orders.frozen` / `orders.freeze_rejected`）、试算阶段与耗时（`trial.phase.start` / `trial.phase.complete` / `trial.phase.failed`、`trial.complete`、`trial.failed`）、签署（`trial.signed` / `trial.sign_rejected`）、提交与幂等（`commit.committed` / `commit.duplicate` / `commit.rejected` / `commit.interrupted`）以及回合汇总（`round.completed`）。

DM–GM 应用服务沿用同一白名单接口记录 `runtime.<操作名>` 事件（如 `runtime.round_open`、`runtime.action_record`、`runtime.action_confirm`、`runtime.inquiry_record`、`runtime.response_deliver`、`runtime.task_assign`、`runtime.adjudication_save_draft`、`runtime.trial_run`、`runtime.trial_sign`、`runtime.round_publish`、`runtime.report_deliver`、`runtime.activity_complete`、`runtime.activity_control`、`runtime.communication_send`、`runtime.communication_reply`、`runtime.communication_handle`、`runtime.chat_send`、`runtime.chat_mark_read`、`runtime.chat_channels`、`runtime.chat_read`、`runtime.chat_wait`、`runtime.chat_history`、`runtime.decision_memory_update`），重复操作记录为 `result: "duplicate"`。只记录战局号、游戏时钟、阶段、耗时、计数、稳定错误码与是否改变正式状态；命令/询问/答复正文、席间信件正文、群聊消息正文、研判备忘、个人记忆条目、裁判工作稿、完整模型对话、参与者凭据、模型服务密钥和 Bearer 令牌均不得进入日志，测试日志会检查敏感样例与凭据不泄露。席位执行器记录 `agent.stage.completed`、`agent.model.completed` 与 `agent.model.failed`，只含阶段、耗时、调用计数、等待与预算状态及稳定错误码。共享 MCP 服务默认写入 `.runtime/logs/mcp*.log`，同样受单条上限、轮转与保留份数限制。
