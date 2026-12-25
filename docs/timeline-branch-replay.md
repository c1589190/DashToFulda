# 节点时间线与分支重推

[启动与工作台](operations.md) · [推演总规程](combat-resolution.md) · [开发指南](../AGENTS.md)

在已提交时间线上从指定节点派生独立分支，记录同刻更正，沿用源线已确认命令逐轮重推，比较差异并在审签后切换正式线。原线、原命令、原签署与历史保留；分支演算不推进正式时钟，也不自动外发战报。

## 操作流程

1. **显式升级旧档**：旧档先按单线只读映射，确认无误后在主持人接口调用 `timeline_upgrade`。升级前会备份到 `backups/legacy-*`，构建并验证节点后原子切换 `current.json`（schemaVersion 2）；失败仍读原档，失败重试保持节点身份稳定。升级后旧程序因只识别 schemaVersion 1 而拒读。
2. **建立分支**：`timeline_fork` 指定同局源节点或源分支头。分支写入独立目录 `branches/<branchId>/`，共享内容寻址的编制与资源。
3. **预览并提交更正**：`timeline_preview_correction` 校验目标、期望原值、业务约束与余额并返回差异和 `previewDigest`；`timeline_apply_correction` 创建同刻修正节点，记录操作者、原因、生效时刻与前后值。支持单位士气、位置、人员余额、装备余额、累计损失补记、机场状态和情报报告状态；任意 JSON 路径、跨局引用、负余额、损失超余额与减少已记损失均拒绝，整项失败不产生部分写入。
4. **连续重推**：`timeline_start_replay` 固定源线、目标分支与目标节点，逐轮继承各席已确认的完整命令决定与原文引用/摘要，按修正后状态重新结算。传统路径与 R1 路径按原轮保持，不悄然降级或切换；绑定侦察的轮次在分支工作区重新走侦察发布。每轮试算完成后暂停等待主持人独立审签（`resume_replay` 的 `resolution.action = "sign"`），缺少裁定、原令失效、情报变化或资料缺口时停在对应轮并列出待裁项；补齐依据后可继续或取消。重试与中断对账依据分支节点，不重复扣减。
5. **比较与切换**：`timeline_compare` 分页列出单位、账目、设施、事件、情报状态与受影响战报，标出来源和缺失依据，并返回 `comparisonDigest`。`timeline_activate` 绑定当前正式头、目标分支头/版本与 `approval{reason, comparisonDigest}`；校验目标链每个轮次的签署与状态衔接、正式线无未发布活动回合、目标分支无活动重推，先持久化依赖再原子替换 `current.json`，同步工作区与缓存。旧线保留可查，原战报送达与投影标记失效；切换不自动登记或重发新战报。

### R1 士气更正后的首次交战

更正节点同步更新单位与 R1 档案的士气，并清除两处旧有效战力缓存，基础战力保留。首次交战按本轮士气表和实际补给修正由基础战力重新计算。有数值和依据的战力覆盖仅用于对应裁判输入；无据且会改变结果的覆盖返回 `NEEDS_RULING`。旧更正快照不迁移，重载后只在试算副本重算，已签历史保持原样。

[合成回归](../tests/timeline-correction-r1.test.ts)从 H+20 分支，使用同一原令和 3+4 原骰：H+21 首战原线为 100、更正线为 85，基础战力仍为 100。重新加载、重试和分支独立审签得到相同结果，不重复提交，也不推进正式时钟。传统裁判路径不读取该 R1 值。

### R2 组织度和通路状态更正

在已锁定 R2 规则且存在独立部署战备余额的合成局，同刻更正可通过现有主持接口登记：

- `target: {kind: "deployment.organization", deploymentId: "<部署编号>"}`：期望值和新值都填实际组织度 0–100。R2 不接受 `unit.morale`，士气档位从组织度派生，不反推数值。
- `target: {kind: "deployment.accessOverride", deploymentId: "<部署编号>"}`：未覆盖时的期望值为 `null`；可填 `{status: "isolated", allow: ["withdraw"], untilHour: 21}`（到期时刻必须晚于节点）。`status` 可省略，仅登记特批；`allow` 支持 `withdraw`、`reinforce`、`replenish`、`recover`。更正单原因作为依据；解除时新值填 `null`。到期后按当前路线重评，不保留失效的许可；缺图暂停核对，不猜包围。
- 部署位置变更后需要重查通路。节点保存组织度、库存、上次核算秒和人工依据；同一时段重试不重扣。分遣按实划拨容量，归建按实际人数加权组织度。主持差异可见依据，席位只读摘要不附路线或裁定正文。

以上操作已通过合成分支回归，未启用 R2 正式重推或切线。

## 主持人接口

MCP 工具与 HTTP `/api/runtime/call` 使用同一组方法名：

- `timeline_upgrade`
- `timeline_list_nodes`、`timeline_get_node`
- `timeline_fork`
- `timeline_preview_correction`、`timeline_apply_correction`
- `timeline_start_replay`、`timeline_get_replay`、`timeline_resume_replay`、`timeline_cancel_replay`
- `timeline_compare`
- `timeline_activate`

HTTP 主持人路由（本机同源工作台自动使用在任主持身份，外部客户端使用 Bearer 凭据，普通席位、撤权身份与只读复盘均拒绝）：

- `GET /api/runtime/timeline/nodes`
- `GET /api/runtime/timeline/nodes/:nodeId`
- `GET /api/runtime/timeline/replays/:replayId`
- `GET /api/runtime/timeline/compare`
- `POST /api/runtime/timeline/upgrade`
- `POST /api/runtime/timeline/fork`
- `POST /api/runtime/timeline/corrections/preview`
- `POST /api/runtime/timeline/corrections/apply`
- `POST /api/runtime/timeline/replays/start`
- `POST /api/runtime/timeline/replays/:replayId/resume`
- `POST /api/runtime/timeline/replays/:replayId/cancel`
- `POST /api/runtime/timeline/activate`

写操作携带 `operationId` 与适用版本，重复操作返回原收据；冲突返回稳定错误码（如 `VERSION_CONFLICT`、`OPERATION_CONFLICT`、`STALE_PREVIEW`、`STALE_APPROVAL`、`REPLAY_PENDING`、`ACTIVE_CANDIDATES`、`TARGET_INCOMPLETE`）。字段与示例见本变更 [接口草案](../openspec/changes/add-campaign-branch-replay/api-draft.md) 与 [交接文档](../openspec/changes/add-campaign-branch-replay/handoff.md)。

## 存档结构

- `current.json` 升级后为 schemaVersion 2，保存正式分支/节点与正式链；旧档保持只读映射。
- `timeline/nodes/` 保存不可变节点（父链、来源轮、更正审计、状态摘要）；`timeline/branches/` 保存分支头与版本；`timeline/replays/` 保存重推进度与待裁项；`timeline/receipts/` 保存主持操作回执。
- 分支工作区 `branches/<branchId>/` 分别保存工作稿、试算、侦察、草稿、状态、历史与重推输入；恢复扫描遍历全部保留分支。共享编制/动员/返德者资源仍按内容摘要复用。
- 回退：用升级备份目录覆盖回 `current.json`、`opening.json`、`states/`、`history/`、`work/`、`recon/`、`drafts/`（`restoreLegacyBackup`），保留 `timeline/` 与分支资料供复核，旧程序即可读取原档。

## 合成样例

```bash
npm run timeline:sample
```

默认新建 `.runtime/timeline-sample/`，已有目录原样保留并停止。若希望直接操作 GUI，改用 `npm run timeline:sample -- .runtime/timeline-practice --serve`，打开打印的本机地址。样例内容为：H+16→H+20→H+24 的 R1+侦察合成历史，升级后从 H+16 建立修正分支、更正士气并重推到 H+24，原线保持正式。样例使用合成测试凭据 `host-token-0123456789`（仅用于本机合成样例）。

```bash
npm run viewer -- --save .runtime/timeline-sample --port 4175
node dist/src/mcp/serve.js --save .runtime/timeline-sample --port 8765
```

## 工作台验收记录

- [浏览器验收](../tests/integration/timeline-gui.test.ts)：Chromium 在 1366 × 820 和 390 × 780 下执行本机自动接入、跨站拒绝、升级、分支、并行更正冲突、键盘切换同刻节点、断线重连、逐轮签署、地图定位和正式线切换。两次更正发生在 H+16，H+24 仍显示第 2 轮。另以七条时间线检查横向与纵向滚动布局。
- [安全回归](../tests/timeline-safety.test.ts)：模拟升级交换前失败，检查正式锁、旧索引恢复和原档保留；验证来源摘要错配时拒绝切换。只读入口和待签并发写入检查见浏览器验收文件。
- 同刻编制走查：合成单位在 H+16 补记人员损失 4 人，切换前公开编制接口拒绝沙盒节点，切换后原 H+16 与修正 H+16 分别返回 30 人、26 人。
- 验收使用项目合成局，`npm test` 371 项通过，无失败或跳过；`openspec validate --all --strict` 26 项通过。

## 规范同步顺序

原骰和部分保留扩展以 [`add-campaign-branch-replay` 的完整连续性条款](../openspec/changes/add-campaign-branch-replay/specs/campaign-continuity/spec.md)为基线。同步或归档扩展前，先由获授权维护者同步此前置变更，并核对主规范含“继承原令的连续重推”及三项原场景：H+16→20→24 沿用原令、输入不足时暂停、提交后中断可恢复。再同步 `extend-combat-replay-adjudication` 的增量与新增保留场景。重算与保留都要在新分支核验侦察关联、余额和审签；不复用旧审批。当前主规范尚未完成前置同步。

## 已知限制与待确认

- 当前实现可暂停、展示证据、记录人工输入并继续或取消。R1 分支按来源节点、稳定交战编号和用途继承 2D6；缺骰或拆并存疑则暂停。主持确认新增事件时，可在分支裁判输入的 `replayDice.newEvents` 记录事件编号、用途和依据，由此分支固定首次骰点。
- 同一双方再次交战时，把脱离凭据 `separation: {basisRef, atSecond}` 记在 R1 的新增项或 R2 后场的 `fire` 中。`atSecond` 是绝对游戏秒，必须在两场之间；R2 还须早于重新识别目标的时刻，交火和脱离凭据在本轮分别使用一次。只有时间空隙、改编号、缩短保留段或交换双方时，先核对原场，不补掷。R1 申报的行动编号须能追溯到原轮已冻结、覆盖参战单位和时窗的唯一事项。既有签署无需改写；旧补裁草稿缺少脱离依据时，补齐后再继续。
- R2 隔离重推需明确逐场谱系：同场引用原节点和原骰，用新表查档；明确新增才取新骰。原线消失的交战不会自动扣账。按事件或效果保留和正式切线仍待完成，见[节点介入待办](todo/combat-resolution.md#replay)。
- 首版 `unit.losses` 更正仅支持补记增加；减少已记损失会整项拒绝。
- 更正 `intel.report.status` 仅通过现有情报更正流程改变报告状态，不直接改写其他情报私有字段。
- 目标分支须至少完成一轮可审签重推（`TARGET_INCOMPLETE`），仅建立分支或更正节点尚不能切换正式线。
- GUI 操作见[工作台手册](operations.md)。本机直接展开底部时间线，关闭时清除面板节点数据。`viewer` 只读启动器关闭分支管理和全部运行时写入。
- 编辑器使用 `GET /api/runtime/timeline/nodes/:nodeId?includeState=editor` 读取可编辑对象。待签任务的 `review` 展示事件、机动、交战数量及单位净变化。需要补充裁定时，以 JSON 对象提交 `rulings`、`refereeInput`、`frozenRecon` 或 `reconRefereeInput`；缺失原令的阻断项请先核对源档。
- 升级和正式提交共用战局根目录下的正式写锁。升级前停止其他写入。若进程被强制终止后持续提示锁冲突，由运维确认没有活跃写入、备份并检查锁与正式指针后再恢复。
