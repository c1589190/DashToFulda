# DM–GM 文游工作流与 Pi、DSH 共享 MCP

## 外部工作区与恢复

首次启动前按[主推登录说明](operations.md#富尔达外部双席-v3-测试入口)在服务端注入主推凭据。用 `npm run fulda -- <独立目录>` 启动唯一工作台及同进程 MCP，连接 `http://127.0.0.1:8815/mcp`（以独立目录 startup.json 的 mcp.port 为准）。不要再启动另一个 stdio 或 HTTP 写入者。启动后先读 `work_stamp`，核实 instanceLine、branch、head、hour、phase；每次写入附最新 expectedWork，冲突先查收据，不盲重试。断开后重连同一任职，按上次游标补读。切线、接管、换任、撤权后停止旧会话。主推在受控端轮换凭据，撤销旧委托；新任从空工作区连接。退出关闭客户端，再停止服务；意外中断遗留存档目录同级的 `<存档目录名>.writer.lock` 时必须先核实无进程持有该目录，备份后再人工清理。

仓库外每个受限身份一份配置，示意（占位值由主推分配，不含凭据）：

```json
{"workspace":"<外部根>/<实例>/<线>/<席位>/<角色>/<任职>","profile":"<主推指定>","mcp":"<本身份专用转发端点>/mcp","tools":["seat-mcp"],"storage":["work","session","cache","memory","tmp","config"]}
```

分别建立红蓝 DM 和红蓝 GA 四个受限身份，使用不同低权限账户或等效沙箱。只允许本身份模型和席位端点，凭据由身份专属通道注入；不得挂载宿主仓库、战局目录、宿主历史、其他会话、管理端口或代理。`python3 scripts/check-seat.py` 在临时目录内以四个无凭据进程做 Linux Landlock、seccomp 负向检查（所有网络均禁止），不会配置真实 DSH。再逐一以实际身份核实本席端点可用、跨身份文件及链接、历史、全图和管理端均不可达；任何一项未验证，禁止真实试推。按[分角色协议](../assets/agents/external.md)复核权限。

### 项目配置 DSH 模型

主推在受控端用[配置转换工具](../scripts/fulda-dsh.mjs)为每个任职生成独立的 `headless` 覆盖层。默认来源 `.runtime/dm/llm.json`，可用 `--llm <本地配置文件>` 指定另一份。DM 沿用 `profiles_file` 中本席模型，GA 用来源默认模型；读取接口格式和上下文窗口，调用参数、会话及重试由 DSH 管理。生成时不读取密钥文件、不复制原席位凭据、不调用模型、不修改用户全局配置。

```bash
npm run build
# 以下变量为占位值：本任职专用的受控模型转发地址、席位 MCP 地址和仓库外空目录。
node scripts/fulda-dsh.mjs --seat blue:fulda --role dm \
  --gateway "$MODEL_GATEWAY" --mcp "$SEAT_MCP" --output "$SEAT_DIR/seat.yml"
```

`--gateway` 仅替换模型基地址（例如本席转发器的回环地址）；原来源使用 HTTPS 时可省略。模型和 MCP 均只接受 HTTPS 或隔离环境内的回环 HTTP，地址中不得夹带认证信息。公网 HTTP 会暴露密钥和推演内容，须先配置有加密上行的可信转发。输出文件以 `0600` 新建，拒绝覆盖。分别替换为 `red:fulda`、`blue:fulda` 和 `dm`、`ga`，每个身份单独生成，勿把主推工作区挂进席位。

通过专用通道向每个受限进程注入各自的 `FULDA_DSH_LLM_KEY` 和 `FULDA_SEAT_TOKEN`。共用中转站时由受控转发端保管上游密钥，给每个身份独立的调用凭据。为该身份设置独占 `HOME`、`DSH_HOME`、临时目录与工作目录，清除无关环境和历史配置。完成上述隔离检查后，在该身份内执行（`SEAT_DIR` 指隔离环境内本席目录）：

```bash
dsh headless --patch "$SEAT_DIR/seat.yml" --permission-mode read-only --approval-policy never -
```

从标准输入交任务。首轮只查 `work_stamp` 和本席角色；核对实例、任职与阶段，模型侧应只见 `mcp__fulda__` 前缀工具。插件未激活、任一凭据缺失或发现额外工具时停止；不能仅凭 DSH 退出码判成功。阶段变化后重连，续用会话时仅传本任职的 `--session-id <会话号>`。模型费用由中转站计量。配置层不提供操作系统沙箱，不能替代四身份访问验证。

### DM 情报图与局部放大

为支持图像输入的 DM 生成覆盖层时，在上面的 `node scripts/fulda-dsh.mjs` 命令后加 `--vision`，选择新的输出文件，重连时指定该文件。默认纯文本；GA 不接受该选项。先用无战局内容的图片核对模型，再按隔离要求实测 DSH 附件和模型请求。若模型或客户端无法识图，切回文字配置，继续查询 `seat_briefing` 和 `recon_receipt`。

外部 V3 局的 DM 先调用 `intelligence_map`，如 `{"seat":"blue:fulda"}`。整幅图集额外传 `theater:true`。放大示例（`baseline` 为占位值，替换为当前地图返回值）：

```json
{"seat":"blue:fulda","baseline":"<当前地图基线>","focus":"F1","widthKm":36}
```

`focus` 可换成 `"center":{"lon":9.67,"lat":50.55}`。局部宽 5–500 km，默认 60 km。图集 4096×5376，按窗口选取原始块并在 1440×1080 PNG 上重绘矢量标记、比例和图例。编号对照返回视窗内前 100 个标记，密集区按需再次放大或查询部署页。坐标为经纬度；目标城控制圈仅示范围。底图使用[森林和道路](theater-atlas.md)作定位参考，通路和战术以本席规则查询为准。

图像按任职和时点重新生成，服务不共享或持久化分席图。DSH 将图片保存到本任职私有附件库；已收到的图片是历史资料，换任不得复用。服务需要 `npm ci` 安装当前平台对应的 `@napi-rs/canvas` 原生组件和可用的系统拉丁字体。出图失败可继续查文字。长会话反复带图会增加请求体，注意网关大小限制，分阶段使用新会话。

## 独立客户端通信

以下用合成局 H+0 举例。每个写入都用本局唯一 `operationId`，示例中的编号和版本换成上次返回值。先查 `get_work_context` 确认轮次。下列示例只列业务字段；外部模式写操作还须加上最新 `work_stamp` 返回的 `expectedWork`。

- DM 调 `inquiry_record {"operationId":"q1","target":"gm","seat":"blue:fulda","text":"何时进入正式阶段？"}`。GM 从工作上下文取 `inquiryId`，调 `response_record {"operationId":"a1","inquiryId":"inquiry-1","text":"侦察发布后。"}`，核对可见性后 `response_deliver {"operationId":"d1","inquiryId":"inquiry-1","responseVersion":1}`。DM 补取上下文。省略 target 保持委托问答。
- 主持端先读 `gm_seat_inbox {}`，用 rosterVersion 调 `gm_seat_send {"operationId":"n1","openingHour":0,"expectedRosterVersion":3,"toSeat":"blue:fulda","kind":"reply_required","text":"请核对执行时窗。"}`。普通提醒改用 `notice`。仅可引用已送达该席的 `citedReportVersions`，自由文本由主持人复核。
- DM 调 `gm_seat_wait {"timeoutMs":5000}`，核对后 `gm_seat_ack {"openingHour":0,"operationId":"k1","messageId":"gm-0-2"}`，再 `gm_seat_reply {"openingHour":0,"operationId":"r1","replyTo":"gm-0-2","text":"已核对。"}`。已读用原消息轮次，回复用当前轮次。回复只完成催复，待裁另走正式流程。断线用同一身份和筛选条件传 `cursor`（上一页 nextCursor），失效时从头按消息号去重。先用 `operation_receipt` 查写入结果，未命中才原样同号重试。

- 催复期间换任，GM 从 `gm_seat_inbox` 取 `needsReview` 和最新 `rosterVersion`。用 `gm_seat_resolve` 提交 `messageId`、`openingHour`、`expectedRosterVersion`、`basis` 和 `action: close`；需新任回答则改用 `action: reissue` 并给出重新核定的 `text`。新任收到新线程，不继承原文和引用。复核前暂停自动推进。

以下兼容入口与历史方案见 [DM Agent 两次先行研判与席间通信](dm-agent-deliberation.md)。富尔达外部双席按上方接入步骤运行，使用独立的[主持流程](operations.md#富尔达外部双席-v3-测试入口)。

## 已定方向

项目面向大量真人参与的文游，优先建设 DM–GM 系统。主推可以通过 DSH 或 Pi 查看和管理剧本、主持推演。两个客户端共用一套可复用的 MCP 工具。单回合内的[侦察、空战与地面战](tactical-actions.md)单独推进，完整历史剧本另行制作。

每轮有两次决策，详见[前置侦察与阵营视野](reconnaissance.md)。GUI 仅供 GM 使用，DM 选区、提交、确认和领取回执由后端支持，可由 GA 代录。

1. **侦察决策与反馈**。玩家依据期初情报确认侦察区域、任务或不主动侦察。双方冻结后由主推组织裁定，审签发布分方报告，保留已耗资源与交付记录。
2. **正式命令与结算**。玩家依据获报情况提出、补充并确认正式命令。主推组织空战、地面战和独立空袭，整合结果并正式推进四小时。

| 归属 | 角色 | 职责 |
|---|---|---|
| 玩家 | DM 真人或 DM Agent | 根据自己掌握的信息作出决定并出行动 |
| GM 组 | GA | 接待询问、按授权查询、整理答复和行动，把疑难事项转交裁定 |
| GM 组 | GM Agent | 查阅获准使用的裁判资料，推演、核查、整合结果和准备战报 |
| GM 组 | 真人主推 | 软件的最终使用者，管理剧本、参与者和分工，干预或接管推演，决定正式发布 |

GA 受 GM 组委托，可服务多名玩家。代录保留玩家来源、代录者、版本和确认依据。GA 无权代替 DM 作决定。GM 组内部的全图查询、裁定、签署和发布权限分别授权。

## 建议的业务记录

- 剧本保存规则和初始数据。战局引用开局时的剧本版本。每个回合独立保存进行中的工作、正式结果和回执。
- 玩家、席位、指挥部、任期和指挥配属分别维护。区分实际玩家人数和演示的六个指挥席。多人协作、缺席、代管和截止规则由剧本与主推如何配置仍待确定。
- 将询问、答复、行动和临时裁定关联到战局、回合、当事人和相关事件。记录已向谁说过什么，区分草稿与已送达内容。查询已有情报和发起新侦察分别处理。
- 区分客观战局、阵营共享情报和玩家认知。GA 代答时按接收玩家过滤，保留观察时间、来源、可信度及历史修正。GM 的席位预览和对外答复共用授权后的数据。现有全图复盘适用于裁判视角。
- 每席可拟一包多个事项，保留原文、结构化意图及稳定编号。结束收单前可撤回和退回。冻结后保留原令，改变意图需重新确认。每项行动关联裁定、事件或未执行原因。
- GM 可拆分任务，修订局部工作稿，核对交叉影响和原令覆盖。程序校验资源、时序与守恒，结果变化后重新审签。发布成功才推进四小时。独审和仲裁是否恢复待定。

## 共享 MCP 现状

服务端提供 Streamable HTTP 和 stdio。多客户端共同主持时，建议 Pi 和 DSH 连接同一个本机 HTTP 服务。`--stdio` 会另起进程直接访问存档，当前没有跨进程写锁。GM 工作台可通过受权 HTTP 接口调用应用服务。MCP SDK 已覆盖两种传输与跨会话恢复，真实 DSH/Pi 联调仍待验证。

`src/mcp/tools-*.ts` 注册共享工具，其中 `adjudication_create_draft` 是 `adjudication_save_draft` 的别名。工具列表供各角色共用，权限在调用时检查。注册清单与共享只读矩阵见下文“共享工具矩阵”。

### 共享工具矩阵（第二、三阶段）

共享只读定义集中在 `src/runtime/shared-tools.ts`，MCP 通过 `src/mcp/tools-shared.ts` 使用同一份名称、说明、Zod 入参和领域映射；内置翻译/审核模型通过 `AgentToolRuntime` 直接调用同一服务方法，不经过自连 HTTP。所有共享定义标明领域、读写性质、声明角色、执行函数和应用服务入口；同名重复注册会在启动时失败。权限始终由服务层按当前连接凭据逐次判断，入参不接收角色、凭据或代理身份。

| 工具 | 领域 | 读写 | 服务入口 | 主要入参 | 授权与投影 |
|---|---|---|---|---|---|
| `get_work_context`、`round_status` | 上下文 | 读 | `getWorkContext` / `getRoundStatus` | `openingHour?` | `context.read`；按席位/委托裁剪 |
| `seat_briefing`、`recon_receipt` | 简报 | 读 | `getSeatBriefing` / `getReconReceipt` | `seat?`, `openingHour?`, `atHour?`, `stage?` | 仅授权席位；情报与回执按接收席过滤 |
| `intelligence_query` | 授权情报 | 读 | `queryIntelligence` | `seat`, `atHour` | `intel.query.seat` / `intel.query.any`，按席位阵营投影 |
| `formation_query` | 编制 | 读 | `queryFormation` | `seat?`, `nodeId?`, `query?`, `openingHour?`, `includeSubtree?` | 支持编号/名称/别名；GM 代答与受限席位均按接收席阵营过滤，未知/越权返回稳定错误码 |
| `place_query` | 地名/地图目标 | 读 | `queryPlace` | `seat?`, `query?`, `lon?`, `lat?`, `openingHour?` | 仅返回授权席位可见的友方单位/机场/部署和地名，不返回未识别敌军 |
| `rules_query` | 规则 | 读 | `queryRules` | `seat?`, `openingHour?` | 返回规则版本、摘要、侦察规则与 R1 默认值；剔除 `privateGuidance` |
| `action_get` | 行动候选 | 读 | `actionGet` | `intakeId`, `openingHour?` | `context.read` 按行动席位过滤 |
| `command_intent_get`、`command_intent_review` | 命令意图/审阅 | 读 | `getCommandIntent` / `reviewCommandIntents` | 意图/席位/阶段/版本，见接口文档 | 读取授权按席位过滤；按版本返回独立 `assessments`，不参与原候选摘要 |
| `command_candidate_validate` | 候选校验 | 读（无写入） | `validateCommandCandidate` | `seat`, `candidate`, `stage?`, `openingHour?`, `intentId?`, `intakeId?` | 复用阶段规则、指挥权限和航空约束，不写工作档或正式状态 |
| `command_preview`、`command_preview_group` | 只读预演 | 读 | `previewCommand` / `previewCommandGroup` | 单条意图或 `openingHour/stage/scope(+seat/side/selectionDigest)` | 按视角、基线和规则缓存；成员/阵营/全局范围限制 GM/主推 |

写工具仍由各领域 `tools-*.ts` 薄层注册：命令意图提交/修订/确认/退回、`command_intent_assess`、`command_intent_adopt`、行动收单与确认、冻结/发布/裁判/试算/战报等。`command_intent_assess` 需要目标席位读取与代录同时成立；`command_intent_adopt` 复用第一阶段更新授权与校验。`command_intent_review` 保持只读。

内置模型工具循环配置：`DecisionRuntimeOptions.commandToolBudget` 或 `setCommandToolBudget()`（也可通过 `--llm` 加载后的服务默认配置）可覆盖，模型请求默认不限次数，任务默认最多 `8` 次工具调用、累计 `32768` 字节工具结果、总时限 `60000` ms。模型只暴露共享只读定义，严格校验参数并返回/拒绝未知工具；每次调用按调用者、任务范围和目标席位交集重新授权。轨迹只记录阶段、模型标识、耗时、调用/工具/字节/用量计数与稳定错误码。模型不支持工具协议时降级为受限预取上下文的 JSON 模式，并在元数据记录 `fallbackToJson`。

### 首轮试玩后的主持操作

服务启动参数加 `--llm .runtime/dm/llm.json` 后可由主推调度 AI。先用 `npm run llm:check` 离线检查分席配置。省略 `--llm` 时仍可主持和查看既往任务。多客户端共用同一个服务进程。

1. 主推调用 `agent_run_stage`，传 `operationId`、`openingHour`、`stage`（`recon` 或 `orders`），可选 `seats`、`maxModelCalls`。此操作可能产生模型费用。用 `agent_run_status` 和原操作编号查询进度。`finished` 表示执行器已结束，请检查 `result.results` 中各席状态。`reportedTokens` 只累计供应商返回用量的成功响应，`callsWithUsage` 是对应次数。进程中断时状态为 `interrupted`，只保留已落盘统计。相同请求复用任务，重新尝试用 `agent_retry` 和新编号，指定待处理席位，已确认席位跳过。
2. 收单时 `command`、`request` 需要非空受令单位。总部可在地面 `hold` 上同时填写 `airOrders`，每项包含 `shareId`、`baseId`、`mission`、`theater`、`sorties`，见 `assets/scenario/round-0.json`。空数组明确不出动，字段缺省兼容旧剧本。正式收单后运行 `round_preflight`，按 `issues` 处理问题，`ready` 后用其 `version` 作为 `round_freeze` 的 `expectedVersion`。
3. 冻结后用 `adjudication_prepare` 查看各席事项、航空份额、冲突和可能接触。接触提示依赖结构化目标编号，需由裁判核对。补全 `refereeTemplate` 的 `pending` 项后交给 `adjudication_save_draft` 或 `trial_run`。运行时试算检查总部已声明的航空份额。
4. 正式发布后用 `report_export_batch` 传期初 `openingHour` 和 `seats`。按各席分开发送，逐席投影含送达记录。确认实际送达后调用 `report_deliver_batch`，传 `operationId`、`openingHour` 和 `deliveries`，每项含 `seat`、`reportId`，可加 `recipientParticipantId` 和 `channel`。任一项校验失败则整批不写入。

| 工具组 | 已注册工具 | 用途 |
|---|---|---|
| 身份与委托 | `participant_assign`、`participant_revoke`、`delegation_grant`、`delegation_revoke` | 任职、替换、授权和撤权 |
| 回合进度 | `get_work_context`、`round_status`、`round_open`、`operation_receipt` | 恢复上下文、查看待办、开轮和取回收据 |
| 交流与情报 | `inquiry_record`、`inquiry_escalate`、`response_record`、`response_deliver`、`intelligence_query` | 玩家与推演组答疑、送达与情报查询 |
| 简报与研判 | `seat_briefing`、`recon_receipt`、`activity_status`、`activity_complete`、`activity_control` | 按任职过滤的席位简报、本轮侦察回执、两阶段研判进度与主推控制 |
| 席间通信与记忆 | `communication_contacts`、`communication_send`、`communication_reply`、`communication_inbox`、`communication_handle`、`communication_wait`、`decision_memory_get`、`decision_memory_update` | 同阵营定向信件/待办/回复/限时等待与个人工作记忆 |
| 阵营群聊 | `chat_channels`、`chat_read`、`chat_send`、`chat_wait`、`chat_mark_read`、`chat_history` | 动态阵营频道、引用回复、`@`、增量等待、已读进度与跨回合历史 |
| 行动与侦察 | `action_record`、`recon_request`、`action_get`、`action_confirm`、`action_return`、`action_withdraw` | 代录、读稿、确认、退回和撤回 |
| 命令意图与预演 | `command_intent_submit`、`command_intent_update`、`command_intent_get`、`command_intent_confirm`、`command_intent_return`、`command_intent_review`、`command_preview` | 原话—GA 翻译—版本链、目标席位 DM 确认、授权审阅与只读预演 |
| 冻结与反馈 | `recon_freeze`、`recon_publish`、`round_freeze` | 冻结两阶段原令并发布侦察结果 |
| 裁判与试算 | `task_assign`、`task_update`、`adjudication_create_draft`、`adjudication_save_draft`、`trial_run`、`trial_diff` | 分派、修订、试算和复查 |
| 审签与战报 | `trial_sign`、`round_publish`、`report_export`、`report_deliver` | 审签、正式推进、分方导出与登记送达 |

尚未注册剧本校验、战局创建与对比、单位检索、编制树、地图定位工具。`round_open` 需要已有正式存档。`report_export` 从已发布整轮历史取数据；首轮 H+0 席位简报使用独立入口 `seat_briefing`，本轮侦察反馈使用 `recon_receipt`，两者与情报查询、答复引用校验共用本轮发布节点。

当前实现还提供 `action_get`、`recon_freeze`、`recon_publish`、`round_open`、`response_deliver` 等工具；工具参数不接收角色声明，服务端从连接凭据解析参与者与当前有效任职。

服务端从连接身份和有效授权判断每次读写。受限 Agent 的文件系统访问也要隔离。工具支持按需查询、分页、稳定 ID 和简短摘要。写请求携带操作编号和预期版本，冲突可查，重试可取回原收据。诊断日志不含私令、凭据或完整模型对话。

首先验证 DSH 查询战局和待办后，Pi 可在新会话接续同一进度。再逐步打通收单、裁判和发布。可为两个客户端配套接待、剧本维护、推演和审阅操作指南，Skills 装载方式待验证。玩家与推演组的外部沟通渠道待定，当前不建设独立玩家界面。

## 实施草案与交接顺序

保留 `src/campaign/service.ts` 的 `executeScenarioRound()` 用于剧本演示和回归测试。真人主持时由 `src/runtime/service.ts` 的 `DecisionRuntimeService` 分步调用现有冻结、试算、签署和提交接口，每步都能暂停和恢复。签署人取自当前授权，禁用演示默认值 `gm-synthetic`。按战局和回合单独保存待办、草稿与操作收据，正式快照只保持续推所需的状态。

以下四项均已实现并有合成回归：

1. **跨会话接续。** `src/runtime/` 保存参与者、任职、GA 委托、操作收据、两阶段研判、席间信件与个人记忆；`src/mcp/` 提供共享 Streamable HTTP 与 stdio 工具。GA 登记草稿后关闭会话、重启服务，获授权主推在另一客户端读到同一版本与待办；无权或已撤权连接读不到草稿，重复操作编号只取回原收据。替换 DM 任职时旧任职自动撤销，历史确认保留；新任职获得自己的研判进度与个人记忆，旧任不能继续访问。
2. **答疑和两次收单。** `queryIntelligence` 按席位与游戏时点调用 `src/intelligence/query.ts`；答复草稿引用报告必须在该席位和时点可见，送达时核对接收玩家仍为在任 DM 并逐条写入披露记录。侦察与正式命令分别跟踪草稿、确认、退回、撤回、冻结；确认与冻结校验绑定候选版本和内容摘要，改稿后旧确认失效。侦察发布后正式命令冻结绑定发布摘要，试算继承剩余资源与决策生效时刻。
3. **GM 分工和正式发布。** 裁判任务按阶段/战区/行动编号分派并限制负责人访问；工作稿保留版本、裁判意见、未决问题与修订原因，试算文件记录规则/原骰绑定和差异。主推通过 `trial_diff` 核对阶段、单位、设施、资源、原令回执与未处理事项后审签发布，正式提交只在发布时推进时钟。`report_deliver` 登记分方战报送达，`report_export` 输出本席授权投影；GM 工作台可通过 `src/runtime/http-api.ts` 接入同一应用服务。
4. **命令意图、GA 翻译与只读预演。** `commandInterpretations` 桶按版本保存原话、真实来源（GM Agent/GA/DM Agent/DM/主推）、格式化候选、未决问题与摘要；翻译失败或规则错误保留原话且不生成正式行动。GM/GM Agent/GA 可代录，只有目标席位在任 DM 能确认；改稿或退回使旧确认失效。`command_preview` 绑定意图版本、正式状态基线和规则版本，在状态副本上返回单位位置、航空任务、接触区域、警告与差异，结果只做进程内有界缓存，不写正式账本/工作存档也不推进时钟。地图工作台「命令审阅」并排展示原话与 GA 命令、确认状态和未发布预演，并用 `data-preview*` 标记地图投影；公开投影和敌方席位不返回命令正文。接口与示例见 [命令意图、GA 翻译与只读地图预演](command-intent-preview.md)。

## 现有实现与接入依据

`src/orders/freeze.ts` 接收候选和本人确认，校验席位、权限与可选版本/内容摘要绑定后冻结。`src/simulation/signing.ts` 检查 GM 角色并将签署绑定至试算摘要。现有演示由剧本准备这些输入。已发布正式历史可核对 DM 确认席位和 GM 摘要；GA 代录者、玩家来源、版本与委托依据保留在 `work/` 工作记录中。工作台 `src/review/details.ts` 只投影席位和核对结果，不返回参与者凭据、命令正文、候选或私人说明。

### 当前剧本演示的接入建议

1. 从 WorldSimulator 的 `packages/runtime/src/decision/assistance.ts` 借鉴按回合、席位和事项授权的做法。GA 每次读取上下文和准备候选都复核授权。撤换、冻结或进入下一轮时，旧授权失效。GA 只能读取本事项及准备候选。
2. 为人类与 AI 提供相同的席位操作。将参与者、席位、指挥部单位 ID 及任期单独保存，按时点解析关联。本人确认绑定候选版本，改稿、撤回或 GM 退回后重验版本。保留已冻结的原令。
3. 在 `freezeOrders` 上游按侦察、正式命令分别持久化收单状态。GM 进度查询分别返回已收、待收和退回记录。正式命令绑定已发布的侦察版本，恢复后沿用剩余时间与资源，按 3A、3B、3C 顺序结算。
4. 受授权的当前战局操作与公开复盘查询分开。实时状态仅供对应席位或主持使用，签署及正式发布后更新公开投影。历史节点始终只读。

## 优先验证

覆盖 GA 越权、代理人更换、旧候选确认、并发撤回与冻结、跨席查询、模型超时、恢复后重复发布。首次联调可用人工席位与离线模拟适配器验证，模型调用独立接入。


## 实现状态与使用

### 模块与存储

| 路径 | 职责 |
|---|---|
| `src/runtime/types.ts`、`work-types.ts` | 参与者、任职、委托、收据、个人记忆、回合、收单、交流、研判进度与信件、裁判任务与试算记录 |
| `src/runtime/service-*.ts` | `DecisionRuntimeService` 分步应用服务：身份、参与者、收单、冻结、侦察发布、命令意图/审阅/预演、答疑、任务、试算、签署、提交、送达，以及简报/回执/研判/通信/记忆 |
| `src/runtime/briefing.ts`、`intel-state.ts` | 按任职过滤的席位简报、本轮侦察回执与按游戏时点选择正式/侦察发布节点状态 |
| `src/runtime/deliberation.ts`、`communications-seat.ts`、`memory.ts` | 两阶段研判进度与主推控制、同阵营席间通信、个人工作记忆 |
| `src/runtime/chat-*.ts`、`service-chat.ts` | 动态阵营频道、独立 `work/chat/` 群聊存储、权限/阶段只读、引用回复、`@`、读取进度与历史 |
| `src/runtime/agent-*.ts` | 按席位模型/凭据配置、离线确定性模型与席位执行器（并发、预算、等待释放、群聊按需唤醒、重启幂等） |
| `src/runtime/command-intent*.ts`、`command-assessment.ts`、`command-translation.ts`、`command-tool-loop.ts`、`command-preview*.ts`、`shared-tools.ts` | 命令意图版本链、独立语义审核与采纳、GA 翻译与受限工具循环、共享只读工具定义、只读预演投影与有界缓存 |
| `src/runtime/auth.ts` | 按连接凭据解析参与者，按当前有效任职与委托逐次校验权限 |
| `src/runtime/store.ts` | `work/` 工作存档：按战局和回合拆分，原子写入，不进入正式快照与历史 |
| `src/mcp/server.ts`、`tools-*.ts` | 共享 MCP 工具注册；薄层转发到应用服务，统一错误码与结构化 JSON 回执 |
| `src/mcp/http.ts`、`serve.ts` | 本机 Streamable HTTP 会话与 stdio 入口，逐请求解析 Bearer 凭据 |
| `src/runtime/http-api.ts` | GM 工作台受权 HTTP 接口（含 `/api/runtime/chat/*` 只读查询与群聊调用），与 MCP 共用同一服务实例 |

工作目录位于 `<存档目录>/work/`，群聊单独保存在 `work/chat/H###.json`（不写入回合工作文件）：

- `campaign.json`：参与者、任职、委托、个人工作记忆、战役级操作收据；凭据只保存摘要，明文仅在创建/轮换时返回一次。
- `rounds/H###.json`：该回合收单、冻结、交流与披露、两阶段研判进度与暂停控制、席间信件、裁判任务、工作稿、试算摘要、签署与发布回执，以及可选的 `commandInterpretations` 命令意图桶。旧回合缺省 `commandInterpretations` 时按无意图读取，首次写入后补上。
- `rounds/H###/trials/<trialId>.json`：该次试算的裁判输入与完整结果，用于差异对比、复签和提交恢复。
- 正式快照、`history/` 与 `recon/` 保持原有格式；所有工作操作不改变正式状态，只有 `round_publish` 原子提交才推进时钟。

### 启动共享 MCP

```bash
npm run build
# 首次：用主推凭据初始化工作存档并启动本机 Streamable HTTP（默认 127.0.0.1:8765/mcp）
node dist/src/mcp/serve.js --save <存档目录> --host-token <主推凭据> --port 8765
# 已有工作存档时只启动：
node dist/src/mcp/serve.js --save <存档目录> --port 8765
# stdio 独立进程，避免与其他进程同时写同一存档
DASHTOFULDA_TOKEN=<参与者凭据> node dist/src/mcp/serve.js --save <存档目录> --stdio --token <参与者凭据>
```

DSH/Pi 连接 `http://127.0.0.1:8765/mcp` 并在请求头携带 `Authorization: Bearer <参与者凭据>`；stdio 方式通过 `DASHTOFULDA_TOKEN` 指定。主推使用 `participant_assign` 为 GA、DM Agent 与其他 GM 分配任职与凭据；连接身份决定权限，不应在工具参数中声明角色。运行日志写入 `.runtime/logs/mcp*.log`（可用 `--log-dir` 调整），只记录白名单事件、计数、状态与错误码，不含命令/询问/答复正文、裁判私有说明或凭据。

### 权限与主要流程

- **主推（`host`）**：管理参与者/委托、开启回合、冻结、正式发布、登记送达；不能代替 DM 确认。正式发布前必须由当前在任 GM 或主推签署，`gm-synthetic` 被拒绝。
- **GA（`ga`）**：只有获得指定席位与权限的委托后才能代录行动、提交/修订命令意图原话与候选、查询该席情报、记录答复草稿/送达、登记送达；不能确认命令意图或行动，也不能冻结；撤权、替换任职或委托撤回后立即失效。
- **DM（`dm`）**：仅本席范围内读取简报、侦察回执与上下文，查询情报，登记阶段研判，与同阵营席位通信并维护个人记忆，记录询问、确认/撤回行动；可提交本席命令意图并确认其当前版本（绑定意图与行动候选版本/摘要）；直接提交未完成研判时记为隐式完成。
- **GM Agent（`gm`）**：在获分派任务范围内读写裁判工作稿、试算与查看差异；可为目标席位代录命令意图原话与翻译候选，记录真实来源但不能代替 DM 确认；可在授权下签署，正式发布仍归主推。主推可查看研判进度、暂停/恢复阶段、处理超时、接管席位或代记完成；敌对阵营通信默认拒绝（`CROSS_SIDE_COMMUNICATION_DENIED`），同阵营总部/下级/同级可定向通信与限时等待。
- 写请求都带 `operationId`；更新已有对象带 `expectedVersion`。重复操作编号返回原收据，同编号不同内容返回 `OPERATION_CONFLICT`，版本不符返回 `VERSION_CONFLICT` 并带当前版本，可用 `operation_receipt` 查询。

### R2 主持重推与依赖预览

主持人通过 HTTP 或 MCP 调用 `timeline_preview_r2_retention`，给出 `branchId`、原轮 `sourceNodeId` 和 `selection`，核对原表、实际损失、期初库存与依赖。预检不能代替真实暴露、余量和后续行动复算。通过 `timeline_start_replay` 或 `timeline_resume_replay` 送审；缺路、无库存或谱系冲突先处理，改选使用 `reselect`，重新核对新候选再签。席位接口 `seat_combat_power` 只读当前本席授权部署。详见[时间线操作](timeline-branch-replay.md)。

### 真实 R2 决策人专项（显式联网）

席位模型默认不设单席、整轮请求次数和单席步骤上限。显式传入的预算、旧任务保存的预算仍生效；并发、等待超时、群聊调度周期、暂停和接管保持原约束。联网按实际用量计费。

正式剧本双席重新决策见[工作台演练](operations.md#fulda-dm)。以下仅为合成机动回归。运行 `npm run test:r2:live -- --live --budget <新计数目录>`，目录用仓库外的绝对路径。参数名沿用旧版，目录独占绑定临时局，发送前登记请求，不限制总次数。命令仅由现有加载器读取 `.runtime/dm/llm.json`，在独立合成局建立两个临时敌对 DM，用正式任务执行器完成两阶段收单，再由战役服务冻结、试算、复核、签署并读取正式席位回执。普通测试不调用模型。联网命令不自动重试超时；标准输出只报告脱敏用量、结果计数和失败码。若两席正式命令均因超时或未完成而暂停、没有需要人工复核的请求，可用 `npm run test:r2:live -- --live --budget <原计数目录> --resume <该专项临时存档目录>` 继续一次；它从已有任务收据累计用量，不再请求已完成的侦察。未取得两席可核验的有效行动及发布回执即失败，不以离线模型代替。此专项的重试核对使用同一任务编号和重启后的工作凭据，不重新发令。`calls`、`reportedTokens` 包含恢复前的已知用量，`requestsThisRun` 仅统计本次进程的网络请求。模型超时使用本机配置；冻结前阻止后续网络访问，核对候选、期末位置、本席回执及沿原令重推，`additionalCalls` 必须为 0。临时目录含私有工作材料，勿提交、打包或对外共享。非总部席位必须省略 `airOrders`，空数组也会被拒绝。

### 验收与限制

合成回归位于 `tests/dm-gm-runtime.test.ts`、`dm-gm-intake.test.ts`、`dm-gm-adjudication.test.ts`、`tests/integration/dm-gm-access.test.ts`、`dm-gm-mcp.test.ts`、`dm-agent-*.test.ts` 与 `tests/command-intent-*.test.ts`、`command-preview.test.ts`，覆盖跨会话重启接续、无权/撤权隔离、重复代录收据、版本冲突、代理更换、答疑披露、两次收单、任务分派、工作稿修订、试算差异、签署与撤销授权、原子发布、战报送达、工作台接口、命令意图/GA 翻译权限与版本、只读预演隔离/缓存/错误路径、日志脱敏及 Chromium 地图工作台验收；DM Agent 用例覆盖 H+0 简报、实际观测发布节点反馈与引用、跨阵营拒绝、研判暂停/超时/接管、未完成研判提交、离线全席双阶段研判、友席互相回复、重启幂等、命令意图链一致性、发布 H+4 与下一轮待办恢复。运行 `npm test` 与 `openspec validate --all --strict`。

当前不提供独立 DM 图形界面与外部聊天渠道接入；剧本/战役管理工具的完整编辑面、真实 DSH/Pi 客户端进程内的端到端抓包验收与多进程文件锁仍属后续工作。当前部署按“一个本机常驻服务进程作为唯一写入方”运行。席位执行器默认使用离线确定性模型；真实模型接入通过按席位配置和 OpenAI 兼容适配器，本地 `.runtime/dm/` 配置仅作可选运行输入，构建与自动化测试不依赖它。
