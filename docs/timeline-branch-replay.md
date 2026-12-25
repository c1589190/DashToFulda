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

以上操作已通过合成分支回归。只有锁定且显式就绪的 R2 合成局可走正式重推和切线。

### R2 节点六维战力裁定

填写「生效」「到期」可限定游戏时段，含起点、不含终点。例如 H+16 登记 H+20 至 H+24，仅在下一轮生效。生效留空从本节点起算，到期留空直至解除。未来裁定可提前取消；同一部署再次登记会替换当前设置。时段边界落入单个连续投入窗内时须先复核，避免整窗误用。

在有锁定战力定义的 R2 合成局创建分支后，使用「更正状态 → 六维战力裁定」。主持接口的目标为 `target: {kind: "deployment.combatPower", deploymentId: "<部署编号>"}`，首次期望值为 `null`。例如新值 `{"dimensions":{"infantry":{"mode":"set","value":110}},"untilHour":28}` 在 H+28 起恢复自动；`mode` 另支持 `add`、`multiply`，可一次选择多维。只用于一场时填写 `engagementId`。只用于当前轮时，将 `untilHour` 设为该轮结尾。预览、确认、重新加载与节点对比使用现有主持 HTTP/MCP 更正服务。解除时填写 `null`，只有分支新节点改变；原节点仍可追溯。到期或解除后，按当时的人员装备余额派生战力。

预览列出规则值和拟采用值。单场范围的裁定在对应交战计算时采用，节点常态视图仍显示自动值。余额不足、负战力或交战窗跨越到期边界时，隔离试算暂停复核；裁定不改变库存。工作台操作覆盖见 [桌面及窄屏实跑](../tests/integration/r2-power-gui.test.ts)。

### R2 分支逐场裁判

在「原令重推」核对来源战果，先选本轮忠实或独立重推，再按场次选择外骰实录、GM 指定骰点或直接战果，并填写依据。保留原战果与本场改判互斥；损失、组织度等效果仍可单选。强制撤退缺路线时先补裁或改选，不会生成签署请求。选择 A→B→A 仍须确认新候选，原骰稿不重复取骰。

`r2Selections[].selection.decisions` 为可选数组。例如 `{targetId: "<来源交战编号>", operationId: "manual-1", basis: "现场实录", mode: "specified", source: "external", roll: 85}`。指定骰用 `source: "gm"`；直接战果则用 `mode: "outcome", outcome: "draw"`，省略 `source` 和 `roll`。更改裁定时使用新的操作编号。

保留规则损失会用原场预算、目标分支暴露和当前小数余量核账。例如原场损失 0.4，目标分支期初余量 0.3，则结转 0.7；若余量 0.7 使应扣整数由 0 变 1，先暂停核对。GM 明确指定的整数损失不再计算同场损率。旧局无需补造裁定；缺失来源凭据须恢复可信备份。R2 历史载入时会核对裁判输入与签署摘要。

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
- R2 隔离重推需明确逐场谱系：忠实重推引用原节点和原骰，用新表查档；确认新增或显式选择独立重推时才取新骰。原线消失的交战不会自动扣账。隔离编排已覆盖指定骰、直接战果及有限效果保留，见[审裁与重裁](round-review.md#r2-isolated-review)。显式就绪的 R2 合成局可在「原令重推」选择「核对 R2 战果及保留范围」，查看原表和原骰、切换忠实或独立重推，以及按事件选留效果。损失按当前暴露和直属余额核账；组织度按实投部署应用保留的变化量。位置依原路段在新分支执行，控制按实际到达与本场参战资格判定。补给按当前通路、时窗与余额重算流量，保留的战术扣账不得低于重算成本；迟滞须用当前接触秒数兑现原任务结果。依赖冲突会暂停审签，请调整保留选项后重新批准。完全不选择时按原令忠实重推。主持 HTTP/MCP 的 `timeline_start_replay` 接受 `r2Selections`，形如 `[{openingHour: 16, selection: {mode: "independent", operationId: "compare-16", retain: []}}]`。切换使用同一权限、摘要确认及正式写锁。
- 首版 `unit.losses` 更正仅支持补记增加；减少已记损失会整项拒绝。
- 更正 `intel.report.status` 仅通过现有情报更正流程改变报告状态，不直接改写其他情报私有字段。
- 目标分支须至少完成一轮可审签重推（`TARGET_INCOMPLETE`），仅建立分支或更正节点尚不能切换正式线。
- GUI 操作见[工作台手册](operations.md)。本机直接展开底部时间线，关闭时清除面板节点数据。`viewer` 只读启动器关闭分支管理和全部运行时写入。
- 编辑器使用 `GET /api/runtime/timeline/nodes/:nodeId?includeState=editor` 读取可编辑对象。待签任务的 `review` 展示事件、机动、交战数量及单位净变化。需要补充裁定时，以 JSON 对象提交 `rulings`、`refereeInput`、`frozenRecon` 或 `reconRefereeInput`；缺失原令的阻断项请先核对源档。
- 升级和正式提交共用战局根目录下的正式写锁。升级前停止其他写入。若进程被强制终止后持续提示锁冲突，由运维确认没有活跃写入、备份并检查锁与正式指针后再恢复。
