# 接口草案（第 1 节，交接给 GUI 负责人）

本草案固定节点式时间线与分支重推的 DTO、操作、合成响应和错误码。第 5 节实现时会保持字段含义稳定；最终实际路由、工具名与差异在 `handoff.md` 记录。

## 1. 共同约定

- 全部操作仅当前在任 `host` 可调用；服务端用当前连接身份校验，普通席位、撤权身份与只读复盘一律拒绝。
- 写操作必须携带 `operationId`（安全字符 `[A-Za-z0-9_.:-]{1,128}`）和对象版本 `expectedVersion`（适用时）。重复 `operationId` 且请求摘要相同返回原结果；请求不同返回 `OPERATION_CONFLICT`。
- 所有 ID 为不透明字符串；不接受文件路径。非法 ID 返回 `INVALID_RUNTIME_INPUT` 或 `UNKNOWN_*`。
- 时间均为游戏小时（H+16 即 `16`）；现实时间用 ISO 字符串。
- 新写操作在旧档（`current.json` schemaVersion 1）上返回 `TIMELINE_NOT_UPGRADED`；读取映射、获取节点、比较可用于旧档只读映射。

## 2. DTO 摘要

- `NodeSummary`：`campaignId, nodeId, parentId, hour, kind(opening|round|correction), label, stateDigest, isFormalHead, isFormalLineage, branchIds, historyDigest?, sourceRoundId?, sourceHistoryDigest?, sourceTrialId?, sourceOrdersDigest?, reconDigest?, correction?, replayId?, replayStepIndex?, orderTextPresent?, createdAt, createdBy, availableActions[]`
- `BranchSummary`：`branchId, name?, forkNodeId, headNodeId, headHour, headKind, headStateDigest, revision, isFormal, workspaceVersion, activeReplayId?, createdAt, updatedAt, supersededAt?, supersededByNodeId?`
- `CorrectionChange`：`{ target, expectedValue, newValue }`。`target.kind` 允许：
  - `unit.morale`（`unitId`）
  - `unit.position`（`unitId`）
  - `unit.personnel`（`unitId`）
  - `unit.equipment`（`unitId, model`）
  - `unit.losses`（`unitId`，累计损失绝对值；首版只允许补记增量）
  - `airbase.status`（`airbaseId`）
- `CorrectionPreviewResult`：`valid, issues[], campaignId, branchId, branchVersion, sourceNodeId, sourceStateDigest, effectiveHour, previewDigest, changes[{index,target,before,after}], diff{summary,items}, counts`
- `ReplayStepRecord`：计划字段（`stepIndex, sourceNodeId, sourceHistoryDigest, sourceTrialId?, openingHour, closingHour, sourceOrdersDigest, orderItems[], rulePath(traditional|R1), rulesVersion?, rulesDigest?, recon{required,sourceReconDigest?,hasFrozenReconInput,hasReconRefereeInput}, gaps[]`）加进度字段（`status(pending|awaiting_signature|committed|blocked), boundOrdersDigest?, branchReconDigest?, trialId?, trialResultDigest?, signatureDigest?, signerParticipantId?, nodeId?, historyPath?, statePath?, stateDigest?, committedAt?, lastErrorCode?`）。
- `ReplayPendingItem`：`kind(needs_ruling|trial_failed|condition_changed|recon_failed|recon_input_missing|source_orders_invalid|rules_unavailable|signature_required|plan_gap), stepIndex, code?, message, phase?, missing?, details?, allowedActions[], trialId?, resultDigest?`
- `CompareItem`：`id, category(unit|ledger|facility|event|report|state), objectType, objectId, field?, change(added|removed|changed), before?, after?, sources[], basis(opening|round|correction|mixed|missing), missingBasis, missingBasisReasons[], affectedReports?, locator{category,objectType,objectId,field?}`
- `ActivationResult`：`status(activated|duplicate), operationId, campaignId, formalBranchId, formalNodeId, previousFormalBranchId, previousFormalNodeId, hour, stateDigest, branchRevision, formalRevision, comparisonDigest, activatedAt, staleProjections{oldBranchId,oldHeadNodeId,affectedReportIds[],reportDeliveryCount,invalidated}, counts`

## 3. 操作组

| 操作（HTTP `/api/runtime/call` / MCP） | 最少输入 | 返回 |
| --- | --- | --- |
| `timeline_upgrade` | `operationId` | `UpgradeTimelineResult` |
| `timeline_list_nodes` | 可选 `branchId/kind/cursor/limit` | 正式头、全部分支头、分页节点、`storageFormat`、`upgradeRequired` |
| `timeline_get_node` | `nodeId`, 可选 `includeState` | 节点、所属分支、历史摘要、可选状态 |
| `timeline_fork` | `operationId`, `sourceNodeId` 或 `sourceBranchId`, 可选 `expectedVersion/name` | 新分支与源节点 |
| `timeline_preview_correction` | `branchId`, `changes[]`, `reason` | 校验、逐项前后值、差异、`previewDigest` |
| `timeline_apply_correction` | 同上 + `operationId`, 可选 `previewDigest/expectedVersion/expectedHeadNodeId` | 同刻更正节点、新分支头版本、审计记录 |
| `timeline_start_replay` | `operationId`, `branchId`, `targetNodeId`, 可选 `sourceBranchId/expectedVersion` | 重推任务、逐轮计划、暂停项或完成进度 |
| `timeline_get_replay` | `replayId` | 进度、当前轮、待裁项、允许下一步 |
| `timeline_resume_replay` | `operationId`, `replayId`, `expectedVersion`, `resolution?` | 继续后的进度/待裁项 |
| `timeline_cancel_replay` | `operationId`, `replayId`, `requestedVersion?` | 已取消任务 |
| `timeline_compare` | `fromNodeId`, `toNodeId`, 可选 `category/objectType/objectId/field/cursor/limit` | 分页差异、`comparisonDigest`、缺失依据 |
| `timeline_activate` | `operationId`, `branchId`, `nodeId`, `approval{reason,comparisonDigest}` | 原子切换回执、受影响战报标记 |

HTTP REST 路由（主持人 Bearer 认证）：`GET /api/runtime/timeline/nodes`、`GET /api/runtime/timeline/nodes/:nodeId`、`GET /api/runtime/timeline/replays/:replayId`、`GET /api/runtime/timeline/compare`；`POST /api/runtime/timeline/upgrade`、`POST /api/runtime/timeline/fork`、`POST /api/runtime/timeline/corrections/preview`、`POST /api/runtime/timeline/corrections/apply`、`POST /api/runtime/timeline/replays/start`、`POST /api/runtime/timeline/replays/:replayId/resume`、`POST /api/runtime/timeline/replays/:replayId/cancel`、`POST /api/runtime/timeline/activate`。`/api/runtime/call` 同时映射上表蛇形方法名。

## 4. 合成响应示例

开分支并更正：

```json
{
  "operationId": "fork-h16",
  "method": "timeline_fork",
  "result": {
    "branch": {
      "branchId": "branch-6a1f...",
      "forkNodeId": "node-2f90...",
      "headNodeId": "node-2f90...",
      "headHour": 16,
      "revision": 1,
      "isFormal": false,
      "workspaceVersion": "branch-6a1f...@1"
    },
    "sourceNode": {
      "nodeId": "node-2f90...",
      "hour": 16,
      "kind": "round",
      "stateDigest": "sha256:...",
      "isFormalHead": false,
      "availableActions": ["fork", "compare"]
    },
    "counts": { "branches": 2, "nodes": 3 }
  }
}
```

重推暂停待签：

```json
{
  "replayId": "replay-41c2...",
  "status": "paused",
  "version": 3,
  "progress": { "total": 2, "committed": 0, "awaitingSignature": 1, "pending": 1, "blocked": 0 },
  "steps": [
    {
      "stepIndex": 0,
      "openingHour": 16,
      "closingHour": 20,
      "sourceNodeId": "node-a101...",
      "sourceOrdersDigest": "sha256:...",
      "rulePath": "traditional",
      "status": "awaiting_signature",
      "trialId": "trial-H016-replay-41c2-s1",
      "trialResultDigest": "sha256:...",
      "orderItems": [
        { "seat": "blue:fulda", "candidateId": "h16-blue-fulda", "kind": "command", "textPresent": true, "actionIds": [] }
      ]
    }
  ],
  "pendingItems": [
    {
      "kind": "signature_required",
      "stepIndex": 0,
      "trialId": "trial-H016-replay-41c2-s1",
      "resultDigest": "sha256:...",
      "message": "新试算已完成，等待主持人独立审签",
      "allowedActions": ["sign", "cancel"]
    }
  ]
}
```

比较分页：

```json
{
  "comparisonDigest": "sha256:...",
  "summary": {
    "unitsChanged": 2,
    "ledgersChanged": 1,
    "facilitiesChanged": 0,
    "eventsChanged": 0,
    "reportsAffected": 2,
    "totalItems": 5,
    "missingBasis": 0
  },
  "items": [
    {
      "id": "unit:unit:red-1st-armor:morale",
      "category": "unit",
      "objectType": "unit",
      "objectId": "red-1st-armor",
      "field": "morale",
      "change": "changed",
      "before": "high",
      "after": "low",
      "sources": [{ "nodeId": "node-c010...", "kind": "correction", "correctionId": "corr-...", "reason": "校正士气" }],
      "basis": "correction",
      "missingBasis": false,
      "missingBasisReasons": [],
      "locator": { "category": "unit", "objectType": "unit", "objectId": "red-1st-armor", "field": "morale" }
    }
  ],
  "page": { "limit": 50, "hasMore": false, "total": 5 }
}
```

## 5. 稳定错误码

- 通用：`AUTH_REQUIRED`、`INVALID_CREDENTIAL`、`PARTICIPANT_REVOKED`、`NO_ACTIVE_APPOINTMENT`、`PERMISSION_DENIED`、`WORK_NOT_INITIALIZED`、`INVALID_RUNTIME_INPUT`、`OPERATION_CONFLICT`、`VERSION_CONFLICT`。
- 节点/分支：`TIMELINE_NOT_UPGRADED`、`UNKNOWN_NODE`、`UNKNOWN_BRANCH`、`UNKNOWN_REPLAY`、`TIMELINE_SNAPSHOT_MISSING`、`TIMELINE_STORAGE_ERROR`、`BRANCH_READ_ONLY`、`BRANCH_HEAD_CONFLICT`。
- 更正：`CORRECTION_INVALID`、`CORRECTION_STALE_EXPECTED`、`STALE_PREVIEW`。
- 重推：`REPLAY_PENDING`、`REPLAY_NOT_PENDING`、`REPLAY_ALREADY_COMPLETED`、`REPLAY_CANCELLED`、`REPLAY_BLOCKED`、`REPLAY_STATE_CONFLICT`。
- 切换：`ACTIVATION_CONFLICT`、`ACTIVE_CANDIDATES`、`TARGET_INCOMPLETE`、`STALE_APPROVAL`、`ALREADY_FORMAL_LINE`。
- 所有错误响应带 `errorCode`、`message`，可带 `details`（冲突对象、当前版本、待裁项、允许下一步），不包含原令正文、凭据或完整盘面。

## 6. 权限与版本语义

- `expectedVersion`：分支操作指 `BranchSummary.revision`；重推恢复/取消指 `ReplayResult.version`；更正预览/提交可同时提供 `expectedHeadNodeId`；切换绑定 `approval.comparisonDigest` 以及可选 `expectedFormalHeadNodeId/expectedFormalRevision/expectedTargetRevision`。
- 查看对象与正式节点分开返回：`NodeSummary.isFormalHead/isFormalLineage`、`ListNodesResult.formal`。未调用 `timeline_activate` 时正式指针、正式状态、正式工作区保持不变。
- 重推每轮需独立审签；缺少裁定、原令失效、情报变化或资料缺口时停在对应轮并返回待裁项，不自动补造规则或沿用旧签署。
