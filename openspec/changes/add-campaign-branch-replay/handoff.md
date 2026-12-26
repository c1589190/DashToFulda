# 交接文档：add-campaign-branch-replay（节点式时间线与分支重推）

**交接对象：原对话 Agent（GUI 负责人）**
**范围：任务书第 1–6 节已完成；未修改 `assets/viewer/`，未实施第 7 节，未归档本变更。**

本文件记录实际接口、样例、错误与待裁状态、验证结果和已知限制；第 1 节草案见 [api-draft.md](api-draft.md)，差异见第 11 节。

## 1. 实际 HTTP 路由与 MCP 工具

### HTTP（主持人 Bearer 连接凭据；普通席位、GM、GA、撤权身份与只读复盘均拒绝）

- GET
  - `/api/runtime/timeline/nodes`（查询参数：`campaignId?`、`branchId?`、`kind?`、`cursor?`、`limit?`）
  - `/api/runtime/timeline/nodes/:nodeId`（`includeState=true|1` 可带盘面）
  - `/api/runtime/timeline/replays/:replayId`
  - `/api/runtime/timeline/compare`（`fromNodeId`、`toNodeId`、`category?`、`objectType?`、`objectId?`、`field?`、`cursor?`、`limit?`）
- POST
  - `/api/runtime/timeline/upgrade`
  - `/api/runtime/timeline/fork`
  - `/api/runtime/timeline/corrections/preview`
  - `/api/runtime/timeline/corrections/apply`
  - `/api/runtime/timeline/replays/start`
  - `/api/runtime/timeline/replays/:replayId/resume`（路径 `replayId` 覆盖请求体同名字段）
  - `/api/runtime/timeline/replays/:replayId/cancel`
  - `/api/runtime/timeline/activate`
- 兼容统一调用入口：`POST /api/runtime/call`，`method` 为 `timeline_upgrade`、`timeline_list_nodes`、`timeline_get_node`、`timeline_fork`、`timeline_preview_correction`、`timeline_apply_correction`、`timeline_start_replay`、`timeline_get_replay`、`timeline_resume_replay`、`timeline_cancel_replay`、`timeline_compare`、`timeline_activate`。
- HTTP 响应统一 `{ ok: true, result }`；错误为 `{ ok:false, errorCode, message, details? }`。权限 403，认证/撤权 401，未知节点/分支/任务 404，冲突与校验失败 409，非法输入 400。

### MCP 工具（与 HTTP 同一授权服务）

`timeline_upgrade`、`timeline_list_nodes`、`timeline_get_node`、`timeline_fork`、`timeline_preview_correction`、`timeline_apply_correction`、`timeline_start_replay`、`timeline_get_replay`、`timeline_resume_replay`、`timeline_cancel_replay`、`timeline_compare`、`timeline_activate`。

MCP 工具失败返回 `isError: true`，文本为 `{ ok:false, errorCode, message, details? }`；不泄露原令、凭据或完整盘面。

## 2. 请求与响应示例（实际字段）

### 升级旧档

```json
// POST /api/runtime/timeline/upgrade
{ "operationId": "upgrade-1" }
```

```json
{
  "ok": true,
  "result": {
    "status": "upgraded",
    "operationId": "upgrade-1",
    "campaignId": "fulda-synthetic-1980",
    "format": "timeline-v1",
    "backupPath": "backups/legacy-ccbb00fbd543",
    "formalBranchId": "main",
    "formalNodeId": "node-febf7f9e30f680a6",
    "nodeCount": 3,
    "branchCount": 1,
    "counts": { "nodes": 3, "branches": 1 }
  }
}
```

重复升级（同 `operationId`）返回原结果；新操作号在已升级存档返回 `status:"duplicate"` 并补齐计数。旧档读取接口返回 `storageFormat:"legacy-v1", upgradeRequired:true`，写操作返回 `TIMELINE_NOT_UPGRADED`。

### 节点与分支

```json
// GET /api/runtime/timeline/nodes?branchId=main&limit=50
{
  "ok": true,
  "result": {
    "campaignId": "fulda-synthetic-1980",
    "storageFormat": "timeline-v1",
    "upgradeRequired": false,
    "formal": { "branchId": "main", "headNodeId": "node-febf...", "hour": 24, "revision": 1 },
    "branches": [
      {
        "branchId": "main", "name": "正式线", "forkNodeId": "node-21d4...",
        "headNodeId": "node-febf...", "headHour": 24, "headKind": "round",
        "headStateDigest": "29a11e...", "revision": 1, "isFormal": true,
        "workspaceVersion": "main@1", "createdAt": "…", "updatedAt": "…"
      }
    ],
    "nodes": [
      {
        "campaignId": "fulda-synthetic-1980", "nodeId": "node-21d4...", "parentId": null,
        "hour": 16, "kind": "opening", "label": "H+16 开局",
        "stateDigest": "sha256…", "isFormalHead": false, "isFormalLineage": false,
        "branchIds": ["main"], "orderTextPresent": true,
        "createdAt": "…", "createdBy": "legacy",
        "availableActions": ["getNode", "fork", "compare"]
      }
    ],
    "page": { "limit": 50, "hasMore": false, "total": 3 },
    "counts": { "branches": 1, "nodes": 3, "formalBranches": 1 }
  }
}
```

`timeline_get_node` 返回 `node`、包含该节点的 `branches`、可选 `state`、可选 `history`（`trialId, openingHour, closingHour, ordersDigest, refereeDigest, reconDigest?, rulesVersion?, rulesDigest?, eventCount, reportIds`）与 `counts`。

```json
// POST /api/runtime/timeline/fork
{ "operationId": "fork-h16", "sourceNodeId": "node-21d4...", "name": "H+16 修正分支" }
```

```json
{
  "ok": true,
  "result": {
    "branch": {
      "branchId": "branch-8a37...", "name": "H+16 修正分支",
      "forkNodeId": "node-21d4...", "headNodeId": "node-21d4...",
      "headHour": 16, "headKind": "opening", "headStateDigest": "…",
      "revision": 1, "isFormal": false, "workspaceVersion": "branch-8a37...@1",
      "createdAt": "…", "updatedAt": "…"
    },
    "sourceNode": { "nodeId": "node-21d4...", "hour": 16, "kind": "opening", "…": "…" },
    "counts": { "branches": 2, "nodes": 3 }
  }
}
```

### 更正预览与提交

```json
// POST /api/runtime/timeline/corrections/preview
{
  "branchId": "branch-8a37...",
  "changes": [
    {
      "target": { "kind": "unit.morale", "unitId": "red-1st-armor" },
      "expectedValue": "high",
      "newValue": "low"
    }
  ],
  "reason": "依据补记战报校正士气",
  "effectiveHour": 16
}
```

```json
{
  "ok": true,
  "result": {
    "valid": true, "issues": [],
    "campaignId": "fulda-synthetic-1980", "branchId": "branch-8a37...",
    "branchVersion": 1, "sourceNodeId": "node-21d4...", "sourceStateDigest": "…",
    "effectiveHour": 16, "previewDigest": "45735202…",
    "changes": [{ "index": 0, "target": { "kind": "unit.morale", "unitId": "red-1st-armor" }, "before": "high", "after": "low" }],
    "diff": { "summary": { "unitsChanged": 1, "ledgersChanged": 0, "facilitiesChanged": 0, "eventsChanged": 0, "reportsAffected": 0, "totalItems": 1, "missingBasis": 0 }, "items": [{ "id": "unit:unit:red-1st-armor:morale", "field": "morale", "change": "changed", "before": "high", "after": "low", "basis": "correction", "…": "…" }] },
    "counts": { "changes": 1, "issues": 0, "changedItems": 1 }
  }
}
```

```json
// POST /api/runtime/timeline/corrections/apply
{
  "operationId": "correction-1",
  "branchId": "branch-8a37...",
  "expectedVersion": 1,
  "expectedHeadNodeId": "node-21d4...",
  "previewDigest": "45735202…",
  "changes": [ /* 同上 */ ],
  "reason": "依据补记战报校正士气",
  "effectiveHour": 16
}
```

返回 `branchId, branchVersion, node(NodeSummary), correction{correctionId, changes, reason, operator, registeredAt, effectiveHour}, diff, counts`。支持目标：`unit.morale`、`unit.position`、`unit.personnel`、`unit.equipment`、`unit.losses`（补记增量）、`airbase.status`、`intel.report.status`。非法输入返回 `CORRECTION_INVALID` 或 `INVALID_RUNTIME_INPUT`，不写入。

### 重推、暂停与继续

```json
// POST /api/runtime/timeline/replays/start
{ "operationId": "replay-1", "branchId": "branch-8a37...", "targetNodeId": "node-febf..." }
```

```json
{
  "ok": true,
  "result": {
    "replayId": "replay-23d1...", "campaignId": "fulda-synthetic-1980",
    "targetBranchId": "branch-8a37...", "sourceBranchId": "main",
    "targetNodeId": "node-febf...", "sourceHeadNodeId": "node-febf...", "startNodeId": "node-a062...",
    "status": "paused", "version": 2, "createdAt": "…", "updatedAt": "…",
    "progress": { "total": 2, "committed": 0, "awaitingSignature": 1, "pending": 1, "blocked": 0 },
    "currentStep": {
      "stepIndex": 0, "sourceNodeId": "node-0cc7...", "sourceHistoryDigest": "…", "sourceTrialId": "…",
      "openingHour": 16, "closingHour": 20, "sourceOrdersDigest": "…",
      "orderItems": [{ "seat": "blue:fulda", "candidateId": "h16-blue-fulda", "kind": "command", "confirmedBy": { "…": "…" }, "orderDigest": "…", "textPresent": true, "actionIds": [] }],
      "rulePath": "traditional", "recon": { "required": false, "hasFrozenReconInput": false, "hasReconRefereeInput": false },
      "gaps": [], "status": "awaiting_signature",
      "trialId": "trial-H016-23d1dcad-s1", "trialResultDigest": "…", "boundOrdersDigest": "…"
    },
    "steps": [ /* 逐轮计划与进度 */ ],
    "pendingItems": [{
      "kind": "signature_required", "stepIndex": 0,
      "trialId": "trial-H016-23d1dcad-s1", "resultDigest": "…",
      "message": "新试算已完成，等待主持人独立审签",
      "allowedActions": ["sign", "cancelReplay"]
    }],
    "sourceCorrections": [], "manualResolutions": [],
    "branch": { "branchId": "branch-8a37...", "headNodeId": "node-a062...", "headHour": 16, "revision": 2 },
    "allowedActions": ["resumeReplay", "cancelReplay", "getReplay"],
    "counts": { "steps": 2, "committed": 0, "pending": 1 }
  }
}
```

继续审签：

```json
// POST /api/runtime/timeline/replays/replay-23d1.../resume
{
  "operationId": "sign-step-0",
  "expectedVersion": 2,
  "resolution": { "action": "sign", "trialId": "trial-H016-23d1dcad-s1", "resultDigest": "…" }
}
```

返回同一 `ReplayResult`（下一轮仍为 `awaiting_signature`，或全部提交后 `status:"completed"`）。待裁/条件变化恢复示例：

```json
{
  "operationId": "resume-2",
  "expectedVersion": 3,
  "resolution": {
    "action": "provide_referee_input",
    "refereeInput": { "turn": 16, "targetTurn": 20, "air": {}, "ground": {}, "strikes": [] },
    "note": "主持人补充人工裁判输入"
  }
}
```

- 缺少裁定：`pendingItems[0] = { kind:"needs_ruling", code:"NEEDS_RULING", phase, missing[], allowedActions:["provide_ruling","provide_referee_input","cancelReplay"] }`；可用 `resolution.rulings`（R1）或 `resolution.refereeInput`。
- 条件变化/情报变化：`kind:"condition_changed"`（如 `INTEL_REPORT_FALSE` / `INTEL_REPORT_SUPERSEDED` / `AIR_ORDER_MISMATCH` / `INVALID_LOSS`），`allowedActions:["provide_referee_input","cancelReplay"]`，不自动补造裁定。
- 侦察资料缺口：`kind:"recon_input_missing", code:"RECON_INPUT_MISSING", allowedActions:["provide_recon","cancelReplay"]`；`resolution` 提供 `frozenRecon` 与 `reconRefereeInput`。
- 规则缺失：`kind:"rules_unavailable"`，需提供匹配路径的 `refereeInput`/`rulings`。
- 原令失效/资料损坏/计划缺口：`kind:"source_orders_invalid"` 或 `"plan_gap"`，`allowedActions:["cancelReplay"]`；`resumeReplay` 返回 `REPLAY_BLOCKED`。
- 取消：`POST /api/runtime/timeline/replays/:id/cancel { operationId, expectedVersion, reason? }`；保留分支已提交节点，状态 `cancelled`，之后继续返回 `REPLAY_CANCELLED`。
- 提交后进度未写入：重启后 `timeline_get_replay` 根据分支节点 `replayId/replayStepIndex` 对账；重试原操作不会重复扣减。

### 比较与切换

```json
// GET /api/runtime/timeline/compare?fromNodeId=node-febf...&toNodeId=node-763f...&limit=50
{
  "ok": true,
  "result": {
    "campaignId": "fulda-synthetic-1980",
    "from": { "nodeId": "node-febf...", "hour": 24, "kind": "round", "stateDigest": "…" },
    "to": { "nodeId": "node-763f...", "hour": 24, "kind": "round", "stateDigest": "…" },
    "comparisonDigest": "25074bce…",
    "summary": { "unitsChanged": 1, "ledgersChanged": 0, "facilitiesChanged": 0, "eventsChanged": 0, "reportsAffected": 0, "totalItems": 1, "missingBasis": 0 },
    "items": [{
      "id": "unit:unit:red-1st-armor:morale", "category": "unit", "objectType": "unit",
      "objectId": "red-1st-armor", "field": "morale", "change": "changed",
      "before": "high", "after": "low",
      "sources": [{ "nodeId": "node-a062...", "kind": "correction", "correctionId": "corr-…", "reason": "…", "operator": "host-1" }],
      "basis": "correction", "missingBasis": false, "missingBasisReasons": [],
      "locator": { "category": "unit", "objectType": "unit", "objectId": "red-1st-armor", "field": "morale" }
    }],
    "page": { "limit": 50, "hasMore": false, "total": 1 },
    "counts": { /* 同 summary */ }
  }
}
```

```json
// POST /api/runtime/timeline/activate
{
  "operationId": "activate-1",
  "branchId": "branch-8a37...",
  "nodeId": "node-763f...",
  "expectedFormalHeadNodeId": "node-febf...",
  "expectedFormalRevision": 1,
  "expectedTargetRevision": 4,
  "approval": { "reason": "核对差异后采用修正线", "comparisonDigest": "25074bce…" }
}
```

```json
{
  "ok": true,
  "result": {
    "status": "activated", "operationId": "activate-1",
    "campaignId": "fulda-synthetic-1980",
    "formalBranchId": "branch-8a37...", "formalNodeId": "node-763f...",
    "previousFormalBranchId": "main", "previousFormalNodeId": "node-febf...",
    "hour": 24, "stateDigest": "…", "branchRevision": 4, "formalRevision": 4,
    "comparisonDigest": "25074bce…", "activatedAt": "…",
    "staleProjections": {
      "oldBranchId": "main", "oldHeadNodeId": "node-febf...",
      "affectedReportIds": [], "reportDeliveryCount": 0, "invalidated": true
    },
    "counts": { "historyRecords": 2, "affectedReports": 0 }
  }
}
```

切换成功后 `current.json` 写入 schemaVersion 2、正式分支/节点、`activeWorkspace: "branches/<branchId>"`，工作区与进程内预演缓存同步失效；旧分支标记 `supersededAt/supersededByNodeId`，旧线节点仍可读取。`expectedFormalHeadNodeId/expectedFormalRevision/expectedTargetRevision` 可选，提供时校验；`approval.comparisonDigest` 必须与当前比较结果一致。

## 3. 冲突与待裁状态

| 错误码 | 触发 |
| --- | --- |
| `AUTH_REQUIRED` / `INVALID_CREDENTIAL` / `PARTICIPANT_REVOKED` / `NO_ACTIVE_APPOINTMENT` | 缺少或失效凭据 |
| `PERMISSION_DENIED` | 非主持角色访问时间线接口 |
| `TIMELINE_NOT_UPGRADED` | 旧档未显式升级即执行写操作 |
| `TIMELINE_SNAPSHOT_MISSING` / `TIMELINE_STORAGE_ERROR` | 状态/历史/资源缺失或指针损坏，带路径/节点/时刻 |
| `UNKNOWN_NODE` / `UNKNOWN_BRANCH` / `UNKNOWN_REPLAY` | 未知不透明 ID |
| `INVALID_RUNTIME_INPUT` | 非法 ID、格式、分页、时窗或路径越界 |
| `VERSION_CONFLICT` / `BRANCH_HEAD_CONFLICT` | 分支/重推/正式版本或头已变化 |
| `OPERATION_CONFLICT` | 同 `operationId` 重用于不同请求 |
| `BRANCH_READ_ONLY` / `ALREADY_FORMAL_LINE` | 直接修改正式线，或切换到已生效线 |
| `STALE_PREVIEW` / `CORRECTION_STALE_EXPECTED` / `CORRECTION_INVALID` | 预览过期、期望原值失效、业务约束/一致性/余额失败（整项无写入） |
| `REPLAY_PENDING` / `REPLAY_NOT_PENDING` / `REPLAY_BLOCKED` | 有待裁项未给处理、无待裁却给恢复、证据不可绕过 |
| `REPLAY_STATE_CONFLICT` / `REPLAY_ALREADY_COMPLETED` / `REPLAY_CANCELLED` | 对账/待签不一致、任务已结束 |
| `ACTIVE_CANDIDATES` | 正式线存在未发布活动回合，或目标分支有活动重推 |
| `TARGET_INCOMPLETE` | 目标链缺节点/历史/状态、签署人失效、旧签署复用、无可审签重推轮次 |
| `STALE_APPROVAL` | 对比结果或正式头/目标头改变后旧 `comparisonDigest` |
| `ACTIVATION_CONFLICT` / `FORMAL_LINE_LOCKED` | 正式锁占用（并发切换/写入） |

`pendingItems` 的 `kind`：`needs_ruling`、`trial_failed`、`condition_changed`、`recon_failed`、`recon_input_missing`、`source_orders_invalid`、`rules_unavailable`、`signature_required`、`plan_gap`；均带 `stepIndex, code?, message, phase?, missing?, details?, allowedActions[]`。

## 4. 生成样例与启动命令

```bash
npm run timeline:sample
```

重建 `.runtime/timeline-sample/`：H+16→H+20→H+24 的 R1+侦察合成历史，升级后从 H+16 分支更正士气并重推至 H+24，原线保持正式；输出正式头、分支头、比较摘要和启动命令。

```bash
# 只读复盘（正式旧线）
npm run viewer -- --save .runtime/timeline-sample --port 4175
# MCP 主持人服务（HTTP 主持人路由也可经同一 viewer 运行时访问）
node dist/src/mcp/serve.js --save .runtime/timeline-sample --port 8765 --host-token host-token-0123456789
```

样例主持凭据 `host-token-0123456789` 为合成测试值，仅用于 `.runtime/timeline-sample/`。正式战局请通过 `DASHTOFULDA_HOST_TOKEN` 设置自选高强度凭据。也可以使用 `setupTimelineRuntime` / `createTimelineSave`（`tests/timeline-helpers.ts`）在测试中可重复创建 H+16/H+20/H+24 合成场景。

## 5. 验证结果与基线差异

- 基线（实施前，详见 [baseline.md](baseline.md)）：`npm test` 349 项，通过 347，失败 2（均为既有浏览器用例：`command-intent-browser.test.ts`、`command-workbench-lifecycle.test.ts`），跳过 0；`openspec validate --all --strict` 26 项通过。
- 最终：`npm test`（先 `npm run build`，含 core/scenario/integration 与浏览器用例）**367 项通过，0 失败，0 跳过**；上述 2 项浏览器用例本次运行通过，无跳过。
- 最终：`openspec validate add-campaign-branch-replay --strict` 通过（有效）；`openspec validate --all --strict` 26 项通过。
- 新增自动化回归：`tests/timeline-baseline.test.ts`、`timeline-storage.test.ts`、`timeline-correction.test.ts`、`timeline-replay.test.ts`、`timeline-activate.test.ts`、`timeline-integration.test.ts`、`tests/integration/timeline-branch-replay.test.ts`。覆盖显式升级/失败回退/旧程序拒读/缺失快照定位、两分支工作区/试算/侦察/草稿/回执/投影/恢复隔离、全部更正类型与非法组合原子拒绝、传统与 R1/侦察原令重推、暂停/人工处理/取消/重启对账、分页比较/对象定位/缺失依据、活动候选/并发推进/过期确认/切换中断/旧回执重试、H+16→H+24 双线验收与 H+24→H+28 续推、HTTP/MCP 授权隔离、错误码/幂等/日志脱敏与写日志失败。
- 浏览器用例实际执行情况：`npm test` 中 2 项浏览器用例执行并通过；未修改 `assets/viewer/`。

## 6. 已知限制

- 未确认裁判口径（原骰复用条件、失效原令执行、情报依据变化、旧人工裁定沿用）保持人工入口：实现只暂停、展示证据/待裁项、记录主持人输入并继续或取消，不自动制定规则。
- `unit.losses` 首版只支持补记增加；减少已记损失整项拒绝（`LOSS_REDUCTION_UNSUPPORTED`）。
- 更正对象限定为白名单结构 `unit.morale/position/personnel/equipment/losses`、`airbase.status`、`intel.report.status`；不接受任意 JSON 路径；`intel.report.status` 仅调用既有情报更正流程改状态/版本。
- 目标分支必须包含至少一轮可审签重推（`replayId` 轮次），仅 fork 或仅更正节点不可直接切换。
- 显式升级后的新格式（schemaVersion 2）会被旧程序按 schemaVersion 1 校验拒绝；回退使用 `backups/legacy-*`，分支资料保留。
- 第 7 节 GUI 接入、时间线交互与视觉调优未实施；当前只读复盘默认仍只展示正式线节点，分支查看/更正/比较/切换界面由 GUI 负责人按本交接接入。
- 诊断日志只记录战局/分支/节点/重推/耗时/错误码与汇总计数，不记录原令、原因正文、凭据或整盘；更细的逐单位诊断按统一日志调试开关另行扩展。

## 7. 改动文件

**新增**
- `src/storage/lock.ts`、`src/storage/workspace.ts`
- `src/timeline/{paths,state,legacy,upgrade,recovery,store,op-runner,service,compare,correction,replay-plan,replay-commit,replay,activate,types}.ts`
- `src/runtime/service-timeline.ts`
- `src/mcp/tools-timeline.ts`
- `docs/timeline-branch-replay.md`
- `scripts/timeline-sample.mjs`
- `tests/{timeline-helpers,timeline-baseline,timeline-storage,timeline-correction,timeline-replay,timeline-activate,timeline-integration}.ts`、`tests/integration/timeline-branch-replay.test.ts`
- `openspec/changes/add-campaign-branch-replay/{baseline.md,api-draft.md,handoff.md}`

**修改**
- `src/storage/{types,campaign-store,commit,recon-store,errors}.ts`
- `src/runtime/{store,auth,types,core,publication,workflow,service-base,service,http-api,command-preview-cache}.ts`、`src/runtime/work-types.ts`
- `src/simulation/r1-draft-store.ts`
- `src/campaign/service.ts`
- `src/review/timeline.ts`
- `src/logging/{types,record}.ts`
- `src/mcp/server.ts`
- `docs/operations.md`、`package.json`
- `openspec/changes/add-campaign-branch-replay/tasks.md`

未改动 `assets/viewer/`；保留工作区原有 `AGENTS.md`、`TODO.md`、`docs/todo/*` 等未提交文档改动；未归档本变更，未勾选第 7 节。

## 8. 与第 1 节草案的差异

1. 更正目标新增 `intel.report.status`（用于“情报变化”暂停验收，走既有情报更正流程），其余白名单与草案一致。
2. `timeline_cancel_replay` 实际字段为 `expectedVersion`（草案正文误写为 `requestedVersion`）；`timeline_apply_correction` 的 `previewDigest` 可选，提供时校验 `STALE_PREVIEW`。
3. 实际额外错误码：`FORMAL_LINE_LOCKED`、`TIMELINE_STORAGE_ERROR`、`TIMELINE_SNAPSHOT_MISSING`；HTTP 状态：未知对象 404、冲突/存储状态 409、非法输入 400、认证 401、权限 403。
4. 实际 `timeline_activate` 额外要求：目标分支须含可审签重推轮次（否则 `TARGET_INCOMPLETE`）、目标分支无活动重推且正式线无未发布活动回合（`ACTIVE_CANDIDATES`）；`approval.comparisonDigest` 必填并绑定当前比较。
5. 实际响应保留草案字段，并补充 `counts`、`progress`、`branch`、`allowedActions`、`manualResolutions`、`staleProjections.reportDeliveryCount` 等便于 GUI 展示；`ReplayResult` 的 `pendingItems` 包含 `kind/code/phase/missing/details/allowedActions`。
6. 实际 MCP/HTTP 名称与草案一致（蛇形 `timeline_*`）；REST 路径与 `/api/runtime/call` 同时可用；HTTP 主持人路由不适用本机只读回退。
7. 升级后 `current.json` schemaVersion 2 为正式入口，`timeline/receipts/` 独立保存时间线操作收据；分支工作区在 `branches/<branchId>/`，共享 `resources/`。

## 9. 文件规模检查

- 新增源码最长文件为 `src/timeline/replay.ts`（重推状态机/暂停恢复编排）；已按职责拆出 `replay-plan.ts`（计划与验证）与 `replay-commit.ts`（分支提交与事故注入点），本轮保持状态机内聚以验证中断对账与旧令绑定；后续 GUI 联调若继续扩展，可再按输入装载/推进拆分为独立模块。
- 其余较大模块：`src/timeline/correction.ts`、`src/timeline/compare.ts`、`src/timeline/service.ts`、`src/timeline/activate.ts`、`src/timeline/types.ts` 分别为更正校验/差异/授权操作/切换/DTO 声明，职责单一；测试文件按功能拆分。未新增大型构建产物或资源副本，既有内容寻址资源复用逻辑未变。
