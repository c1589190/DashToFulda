# 命令意图、GA 翻译与只读地图预演

命令意图把**真人原话**、**提交来源**、**GA 格式化候选**、**未决问题**和**版本摘要**串成可恢复的审计链，并复用现有行动收单、DM 确认、冻结和试算格式。未确认或未发布的意图只在 `work/rounds/H###.json` 的 `commandInterpretations` 桶和授权工作台接口中出现，不进入正式快照、公开复盘投影或战报。

## 边界与权限

| 角色 / 委托 | 提交/修订（写） | 确认当前版本 | 读取完整审阅（读） | 只读预演 |
|---|---|---|---|---|
| GM Agent（`gm`，代录） | 可为目标席位提交，记录真实来源 `gm_agent`，决策来源标未知 | 拒绝（`UNAUTHORIZED_CONFIRMATION`） | 全部席位 | 全部席位（完整视角） |
| GA 仅 `context.read` | 拒绝（`PERMISSION_DENIED`），零模型调用、无写入 | 拒绝（`GA_CANNOT_CONFIRM`） | 仅委托席位 | 仅委托席位（受限视角） |
| GA 仅 `action.record` | 可代录，记录 `ga`，只返回最小收据（不含原话/候选正文） | 拒绝（`GA_CANNOT_CONFIRM`） | 拒绝（`PERMISSION_DENIED`） | 拒绝（`PERMISSION_DENIED`） |
| GA 同时获 `context.read` + `action.record` | 可代录，返回完整回执 | 拒绝（`GA_CANNOT_CONFIRM`） | 仅委托席位 | 仅委托席位（受限视角） |
| DM Agent（`dm`，AI 席位） | 仅本席，记录 `dm_agent`；可纯文本、结构化直交或二者并存 | 仅目标席位在任 DM | 仅本席 | 仅本席（受限视角） |
| DM 本人（`dm`） | 仅本席，记录 `dm` | 仅目标席位在任 DM | 仅本席 | 仅本席（受限视角） |
| 主推（`host`） | 可代录，记录 `host`，决策来源标未知 | 不能代替 DM 确认（`UNAUTHORIZED_CONFIRMATION`） | 全部席位 | 全部席位（完整视角） |
| 公开地图投影 | 不提供 | 不提供 | 不返回原话、候选或预演 | 不提供 |

- 读、代录、确认逐项独立检查：`context.read` 不赋予写权限，`action.record` 不赋予读权限；仅写委托返回最小收据（含 `receiptOnly: true`，不含 `originalText`、`candidate`、`openQuestions`、`submittedBy`）。
- 所有代录者只核实提交身份；代理提交的 `decisionSource` 记为 `source: "unknown", verified: false`，DM 本席提交才记为已核实。旧存档缺少输入方式/证据字段时显示 `legacy`，不重算原 `contentDigest`。
- 撤权、替换任职或委托失效后，模型调用前、异步写回、幂等重放和缓存命中都会重新校验当前授权与阶段；冲突或拒绝不产生部分写入。

- `command_intent_submit` 的提交来源由连接凭据和当前任职/委托解析，不接受参数伪造角色或 `inputKind`；发令候选仍按现有 `preparedBy` 格式保存，真实来源和目标席位保存在意图版本 `submittedBy` 与 `source`。DM Agent 的候选输出同样接入该链路，保留既有明确结构化直交的自动确认与对既有草稿的人工确认行为；纯文本经翻译出的候选需由本席核对摘要后显式确认。备忘、候选说明和占位符不得补造 `originalText`。
- 只有目标席位在任 DM 调用 `command_intent_confirm` 才能把意图推进到 `confirmed`，确认同时绑定意图版本号与摘要，并同步确认关联的现有 `IntakeRecord`。GA、GM Agent 和其他席位 DM 均不能绕过。
- 修改原话、格式化候选或未决问题必须提供 `expectedVersion`；版本递增后旧确认立即清除并要求重新确认。过期版本返回 `VERSION_CONFLICT`（附 `currentVersion`），确认引用旧版本/旧摘要返回 `STALE_CONFIRMATION`。待澄清版本使关联旧行动失效并禁止确认或冻结；恢复时关联冲突返回 `INTENT_INTAKE_CONFLICT`。
- 翻译失败、模型空答/无效 JSON、未决问题或候选规则校验失败都保留原话，状态为 `needs_clarification`，不生成或确认正式行动。`openQuestions` 非空时不能请求确认。
- 日志只记录阶段、模型标识、耗时、计数和稳定错误码，不写原话、候选正文、完整模型回复、凭据或预演正文。

- 语义审核（`command_intent_assess` / HTTP `command_intent_assess`）需要**读取与代录两项授权同时成立**：目标席位在任 DM、GM/主推，或同时获 `context.read` 与 `action.record` 的 GA 可发起；仅有 `context.read` 的纯读者只能在 `command_intent_get` / `command_intent_review` 查看获准意见，不能发起审核；仅有 `action.record` 的 GA 既不能读也不能审核。采纳建议（`command_intent_adopt`）复用第一阶段更新授权：可修订该席位意图者（本席 DM、GM/主推、具 `action.record` 的 GA）可按当前版本与摘要采纳仍匹配的审核建议；纯读用户不能采纳。
- 审核意见按回合文件独立保存（`assessmentId`、`intentId`、`version`、`contentDigest`、`reviewer`、`status`、`findings[]`、可选 `suggestedCandidate`、`createdAt`），不写入原候选摘要、不改变确认状态或正式盘面。模型输出只接受意见、依据、行动引用和候选建议，审核者身份、状态与确认字段始终由服务端从当前连接身份生成；无原话的结构化直交会明确记录无法判断原意。审核模型失败记录为 `status: "failed"` 与稳定 `errorCode`，仍可历史查看但不可采纳。
- 采纳仍匹配当前版本的审核建议时，复用第一阶段更新校验与写入：建议候选必须通过当前阶段程序校验且产生实际改动才新建版本并清除旧确认；相同候选、无建议、失败审核、过期意见、版本冲突、无效候选或撤权后的请求均被拒绝且不产生部分写入。采纳幂等，重复操作编号只返回原收据。

## 翻译与提交

- 提交支持三种输入：仅非空 `originalText`、仅对象 `candidate` 或二者并存；`inputKind` 由服务端推断为 `natural | structured | combined`，拒绝二者均为空的请求。每版分别保存 `originalText`（无原话为 `null`）、原始 `inputCandidate`、经校验补齐的 `candidate`、`candidateSource`、`translation`、真实提交快照 `submittedBy`、决策来源 `decisionSource` 和问题。
- 未传 `candidate` 时调用翻译模型。`serve.js --llm <llm.json>` 使用与席位 Agent 相同的 OpenAI 兼容客户端与 JSON 解析协议创建翻译模型，配置 `api_format`、`generation`、`model_routes`、`model_concurrency` 等设置即可；未配置模型时使用离线确定性翻译器：支持原话内 JSON，以及整句“不侦察/维持现状”等完整表达，复合句（如“第一营待命，第二营机动”）不会按关键词整体转成 `hold`，而是保留原话并返回待澄清问题。
- 传入 `candidate` 时跳过模型，直接按现有命令/侦察规则校验并进入 `awaiting_confirmation`。简单机动的结构化终点放在 `actions[].parameters.to = {lon, lat}`；复杂交战由后续裁判试算处理。
- 更新按补丁处理：仅修改 `originalText` 会重新翻译并替换候选；仅修改 `candidate` 保留原话、跳过模型并标记 `candidateSource: "manual_revision"`；仅修改 `openQuestions` 保留已有候选并重新校验。明确清除原话（`originalText: null` 或空串）必须同时提供有效候选。失败或待澄清后可继续用 `command_intent_update` 修订。
- 支持阶段为侦察和正式命令的任一阶段，席位来自当前剧本启用名单（六席或八席均由 `activeSeats` 动态确定），不硬编码席位数量。
- 重复 `operationId` 返回原收据（仍校验当前授权与阶段）；同编号不同内容返回 `OPERATION_CONFLICT`；撤权后旧凭据立即失效；并发版本冲突不产生部分写入。

## 只读预演

`command_preview`（MCP）与 `GET /api/runtime/command-preview`（HTTP）在正式状态副本上验证当前意图版本，绑定：

- `intentId`、`intentVersion`（必须等于当前版本，否则 `STALE_PREVIEW_VERSION`）
- `baselineDigest`（当前视角的正式状态基线摘要；主推/GM 为完整状态摘要，受限 DM/GA 为仅含本方与已识别敌军的视角摘要，内部完整摘要不作为外部标识；不一致返回 `PREVIEW_BASELINE_MISMATCH`）
- `rulesVersion`（当前 `r1.rulesVersion` 或默认 `R1`，不一致返回 `PREVIEW_RULES_MISMATCH`）

返回结果带 `mode: "unpublished_preview"`、`label: "未发布预演"`、`previewOnly: true`、`published: false`，包含：

- `unitPositions`：受令单位前后位置、移动距离、轨迹与投影状态；
- `airTasks`：总部或侦察航空任务、基地与架次；
- `contactAreas`：按现有地面接触阈值计算的候选接触区域；
- `warnings` / `errors` / `openQuestions`：未结构化终点、复杂交战或侦察待裁判、候选校验错误等；
- `diff` 与 `counts`：与正式盘面的差异摘要；`officialStateChanged` 恒为 0。

受限视角只读取该席位获准情报；未识别敌军不参与接触区、摘要、标识、坐标、警告、错误或计数计算。列表内嵌预演与独立预演共用同一视角过滤；审阅返回 `availableSeats` 表示完整授权席位列表，旧 `seats` 保留筛选后的列表语义。预演结果只缓存在进程内有界 LRU（最多 64 条，键包含视角、意图版本摘要、可见基线摘要和规则版本），不写正式账本、历史、工作存档，不推进游戏时钟、不消耗资源。服务重启后会按相同绑定重算相同结果；无效候选、缺失单位或预演失败也不改变正式状态。

### 代答、收据与情报范围

- 内置翻译工具沿用调用者身份，每次执行时再按目标席位限制访问。按编号读取行动或意图也检查所属席位。GM 代答期间，模型只获得目标席位的工作摘要与受限预演。
- 通用操作收据按查询时的授权返回。只有代录权限的 GA 只能取回提交或修订的最小收据，撤权后无法重新读取。采纳审核建议需要同时有读取与代录权限。
- 受限预演的接触提示仅使用该席位有权查询、已部分或完整识别且仍活跃的情报代号与估计位置。受限查询不加载裁判草稿，不能提供裁判输入。

## 规则预演与联合查询（第三阶段）

`command_preview` 的单条结果新增 `level`（`intent | projected | joint`）、`conflicts`、`missing`；每个 `unitPositions` 保留 `before/after/moved/route/status` 并补充 `target`、`plannedRoute`、`remainingKm`（未知时为 `null`）、`actionId`、`intentId/intentVersion` 与 `missing[]`。机动动作只有在存在明确 `parameters.route`/`points`/`steps` 且具备速度或带依据的 GM 估值等执行条件时，才适配到正式 `MovementInput` 并调用 `runMovementPlan`（复用四小时时间窗、任务延续、速度/地形/雨泥修正与路段规则）；否则 `after=before`、`moved=false`、`status="pending_ruling"` 且 `remainingKm=null`，同时报告 `MOVE_ROUTE_MISSING`、`MOVE_SPEED_MISSING` 等缺项。攻击、侦察、转隶、申请等带坐标的非机动动作不会搬动单位；侦察不产生报告或观测结果。航空任务使用真实机场、`theater`、任务和架次校验，缺战区时采用机场真实 `theater`，不默认 `fulda`；机场战区不符返回 `AIR_THEATER_MISMATCH`。

联合预演工具 `command_preview_group` 与只读 `GET /api/runtime/command-preview-group` 接受 `openingHour`、`stage`（`recon | orders`）、`scope`（`seat | side | campaign`）以及范围内的 `seat`/`side` 和可选 `selectionDigest`。`seat` 范围沿用命令意图读取权限；`side`/`campaign` 仅 GM/主推可用；非本机访问必须携带显式 Bearer 凭据，loopback 本机 GM 才适用免令牌只读 GET。响应沿用 `previewId/mode/label/previewOnly/published/diff/counts/summary`，并新增 `level: "joint"`、`members`（按范围稳定排序，含意图、版本与摘要）、`excluded`（列出待澄清、退回、撤回等未纳入原因）、`selectionDigest`、`conflicts` 和 `missing`。联合查询在隔离副本上处理配属、地面重复占用、航空共享份额与合计架次预算；冲突带稳定码、涉及原令的 `intentId/intentVersion/actionId`、可见资源与席位，如 `UNIT_REUSED`、`SHARE_REUSED`、`SORTIE_CAPACITY_EXCEEDED`。总部命令在应用与架次核算顺序中优先；缺少裁判输入或裁定条件时只报告缺项和阻塞警告，不模拟主推批准，不生成正式 trial、收据、签署或核销；完整依据可在内存试算。

预演基线从指定局、回合对应已发布期初节点和规则读取，不能以当前盘面替代历史期初；历史依据缺失或不匹配返回 `PREVIEW_BASELINE_UNAVAILABLE`，旧意图版本继续返回 `STALE_PREVIEW_VERSION`，审阅列表对不可用历史预演标 `previewUnavailable`。单条与联合预演各自使用进程内有界 LRU（最多 64 条），缓存键绑定局号、回合/阶段、范围、有序成员版本摘要、基线摘要、规则版本/摘要和视角；权限每次先于缓存检查，撤权后立即拒绝，跨视角/重启/成员或规则变化不会误用旧结果，失败不写缓存。旧版实时重算继续拒绝，历史只读只展示可验证结果。

全局内存试算要求所有在场席位各有一条有效正式命令，并通过同一套冻结校验。缺席写入 `missing`，同席多条候选在 `conflicts` 中列出全部相关意图。确认状态和排除列表变化会更新 `selectionDigest`，客户端收到 `STALE_PREVIEW_SELECTION` 后应重新选取。

### 可复现合成样例（第三阶段测试）

- 缺项：`blue:fulda` 仅提交 `actions[0].parameters.to` 不带路线/速度 -> `level: "intent"`、`status: "pending_ruling"`、`target` 保留、`missing` 含 `MOVE_ROUTE_MISSING`，`after===before`；补全 `route` 但无速度 -> `MOVE_SPEED_MISSING`。
- 超远与速度修正：`blue-11acr` 从 `9.64,50.56` 向约 557 公里外目标路线机动四小时 -> `level: "projected"`、`target` 保留、`after!=target`、`remainingKm>0`，与同输入 `runMovementPlan` 一致；夜战/雨泥修正同样与正式计算一致，短途目标四小时内可达时 `remainingKm=0`。
- 跨轮延续：把首轮 `runMovementPlan` 返回的 `ongoing` 写入正式状态 `r1.ongoingTasks`，下一回合 `openingHour+4` 的意图引用 `parameters.taskId` -> 继续剩余步骤，终点与正式续办一致。
- 冲突：同一 `blue:fulda` 两条当前有效意图均命令 `blue-11acr` -> `conflicts[].code="UNIT_REUSED"`，`members` 同时定位两条原令（含 `intentId/intentVersion/actionId`），两条单位位置均 `pending_ruling` 且不按最后一条覆盖；`blue:hq` 两条航空意图合计 10 有效架次而 `availableSorties.blue=8` -> `SORTIE_CAPACITY_EXCEEDED`（`resource="blue:sorties"`, `available=8`, `required=10`），重复 `shareId` 返回 `SHARE_REUSED`。
- 缺裁判与历史不可用：联合查询不传裁判输入 -> `missing` 含 `refereeInput/air.adjudication/ground.movements...` 且 `ADJUDICATION_INPUT_MISSING` 阻塞；没有历史期初记录的 `H004` 回合 -> `PREVIEW_BASELINE_UNAVAILABLE` 且不写盘。
- 受限视角：同一 `blue:fulda` 联合/单条预演，主推完整视角可见未识别敌军接触与冲突；本席 DM/GA 受限视角的 `contactAreas/conflicts/warnings` 不出现隐藏敌军标识或坐标，且主推先预热缓存后受限视角结果仍不同。

## MCP 接口示例

工具参数与 JSON 回执示例（请求写操作必须带 `operationId`；仅交 `candidate` 即结构化直交，`originalText` 可省略，纯文本提交才触发翻译）：

```json
{
  "operationId": "intent-submit-1",
  "openingHour": 0,
  "stage": "orders",
  "seat": "blue:fulda",
  "candidate": {
    "id": "intent-move-blue-11acr",
    "kind": "command",
    "publicIntent": "redeploy",
    "units": ["blue-11acr"],
    "actions": [
      {
        "actionId": "move-1",
        "type": "move",
        "targetUnitIds": ["blue-11acr"],
        "parameters": {
          "to": { "lon": 9.71, "lat": 50.61 },
          "route": [{ "lon": 9.64, "lat": 50.56 }, { "lon": 9.71, "lat": 50.61 }],
          "baseSpeedKmPerHour": 40,
          "terrain": "paved"
        }
      }
    ]
  }
}
```

```json
{
  "operationId": "intent-update-1",
  "openingHour": 0,
  "intentId": "intent-H000-orders-blue-fulda-1",
  "expectedVersion": 1,
  "originalText": "第11装甲骑兵团向西南机动到 9.71,50.61 附近，保持戒备",
  "candidate": {
    "id": "intent-move-blue-11acr",
    "kind": "command",
    "publicIntent": "redeploy",
    "units": ["blue-11acr"],
    "actions": [
      {
        "actionId": "move-1",
        "type": "move",
        "targetUnitIds": ["blue-11acr"],
        "parameters": {
          "to": { "lon": 9.71, "lat": 50.61 },
          "route": [{ "lon": 9.64, "lat": 50.56 }, { "lon": 9.71, "lat": 50.61 }],
          "baseSpeedKmPerHour": 40,
          "terrain": "paved"
        }
      }
    ]
  }
}
```

```json
{
  "operationId": "intent-confirm-1",
  "openingHour": 0,
  "intentId": "intent-H000-orders-blue-fulda-1",
  "expectedVersion": 2,
  "intentVersion": 2,
  "contentDigest": "<command_intent_get 返回的 contentDigest>"
}
```

```json
{
  "intentId": "intent-H000-orders-blue-fulda-1",
  "intentVersion": 2,
  "openingHour": 0,
  "baselineDigest": "<command_preview 首次返回的 baselineDigest>",
  "rulesVersion": "R1"
}
```

```json
{
  "operationId": "intent-assess-1",
  "openingHour": 0,
  "intentId": "intent-H000-orders-blue-fulda-1",
  "expectedVersion": 2,
  "contentDigest": "<command_intent_get 返回的 contentDigest>"
}
```

```json
{
  "operationId": "intent-adopt-1",
  "openingHour": 0,
  "intentId": "intent-H000-orders-blue-fulda-1",
  "expectedVersion": 2,
  "contentDigest": "<command_intent_get 返回的 contentDigest>",
  "assessmentId": "<command_intent_assess 返回的 assessmentId>"
}
```

已注册的命令相关 MCP 工具：`command_intent_submit`、`command_intent_update`、`command_intent_get`、`command_intent_confirm`、`command_intent_return`、`command_intent_review`、`command_intent_assess`、`command_intent_adopt`、`command_preview`、`command_preview_group`。`command_intent_get`/`command_intent_review` 支持按 `version`、`seat`、`stage` 查看；`command_intent_get` 和 `command_intent_review` 按所选或当前版本返回独立保存的 `assessments`，不参与原候选摘要；`command_intent_review` 仍是只读查询，返回每个意图的原话、格式化候选、未决问题、版本、来源、输入方式、确认状态、关联行动状态、审核意见、未发布预演和本轮试算摘要，并返回完整授权席位列表 `availableSeats`。

## HTTP 与地图工作台

工作台 HTTP 接口与 MCP 共用同一应用服务与权限：

```bash
# 审阅授权席位（未认证 401，越权席位 403；公开 /api/projection 不含命令正文）
curl -s -H "Authorization: Bearer $DASHTOFULDA_HOST_TOKEN" \
  "http://127.0.0.1:4173/api/runtime/commands?openingHour=0"

# 提交原话/候选（也可通过 MCP command_intent_submit）
curl -s -X POST "http://127.0.0.1:4173/api/runtime/call" \
  -H "Authorization: Bearer $DASHTOFULDA_HOST_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"method":"command_intent_submit","input":{"operationId":"http-intent-1","openingHour":0,"stage":"orders","seat":"blue:fulda","candidate":{"id":"http-move","kind":"command","publicIntent":"redeploy","units":["blue-11acr"],"actions":[{"actionId":"move-1","type":"move","targetUnitIds":["blue-11acr"],"parameters":{"to":{"lon":9.71,"lat":50.61}}}]}}}'

# 只读预演（首次用不带 baselineDigest/rulesVersion 的查询取得绑定值）
curl -s -H "Authorization: Bearer $DASHTOFULDA_HOST_TOKEN" \
  "http://127.0.0.1:4173/api/runtime/command-preview?intentId=intent-H000-orders-blue-fulda-1&intentVersion=1"

# 联合只读预演（范围 seat/side/campaign；非本机必须显式认证）
curl -s -H "Authorization: Bearer $DASHTOFULDA_HOST_TOKEN" \
  "http://127.0.0.1:4173/api/runtime/command-preview-group?openingHour=0&stage=orders&scope=side&side=blue&selectionDigest=<command_preview_group 返回的 selectionDigest>"
```

地图工作台（`npm run viewer`，存档已存在 `work/campaign.json` 时自动挂载运行时会话）：

1. 本机可信 GM 打开 `http://127.0.0.1:4173/`；loopback viewer 会将只读命令审阅和预演绑定到存档中的当前 GM/主推身份，因此不要求重复输入浏览器令牌。若通过非 loopback 地址访问，仍需 `?token=<凭据>`；页面读取后将令牌保存在 `sessionStorage` 并从地址栏移除。
2. 打开「命令审阅」，选择侦察或正式命令，再点蓝方、红方的席位。导航保留空席，符号 ✓、待、!、— 分别代表已确认、待处理、待澄清和空席。窄屏选席后导航自动折叠，点击进度行可重新展开。按 Esc 可关闭窗口。
3. 核对原话、录入来源、行动和程序校验。直交版本会标明没有原话。点版本号查看该版审核意见和相对上一版的行动变化，可展开原始及完整候选 JSON。旧版本和历史节点只读。已发布轮的侦察阶段可点当前版本的「预演本条」，按历史期初和已发布回执复看：黄虚线为申请区，蓝虚线为配置的定点观察上限（未计遮挡），绿实线为实际覆盖。未发现目标、未执行和未收到回执分别查看，不用当前部署重算历史结果。
4. 「预演本条」只画当前版本。「本席预演」汇总当前席位，「本方预演」和「全局预演」需有全局权限。联合冲突列出关联意图，缺少裁判输入时仅显示已有依据支持的结果。正式试算单独列出编号、状态、时间和可见摘要，展开时清空预演。
5. 点单位、机场、目标或接触区域定位，点「查看全程」同时看正式位置、实线推进、半透明预计终点、虚线余程和空心最终目标。可拖动地图和滚轮缩放。切席、换版、切节点、刷新、复位、关闭或点「正式盘面」清除旧图层。窗口只发送 GET 请求，不改变存档或时钟。

[第四阶段验收说明](command-workbench-acceptance.md)包含合成局复现、真实模型覆盖和回退步骤。

当前不在地图上增加发令单或直接下令控件；命令原话、GA 翻译与预演仅面向授权的 GM/GA/主推工作台，不进入公开地图投影、敌方席位视图或公开战报。