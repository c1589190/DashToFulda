# 开局动员剧本字段与引擎接口

实现位于 `src/mobilization/`，由 `CampaignState.mobilization` 可选字段承载；未配置动员的旧剧本和旧存档保持原行为。规则表见 [mobilization-rules.md](mobilization-rules.md)。

## 剧本字段

`assets/scenario/scenario.json` 的 `files.mobilization`（或顶层 `mobilization`）指向版本化计划文件，默认 `mobilization.json`：

```json
{
  "schemaVersion": 1,
  "planVersion": "mobilization-0.1.0",
  "plans": [
    {
      "planId": "NATO-5PD",
      "motherId": "NATO-5PD",
      "nodeId": "NATO-5PD",
      "side": "blue",
      "approval": "approved",
      "orderedHour": 0,
      "arrived": { "personnel": 21300, "equipment": { "leopard-1": 202 } },
      "target": { "personnel": 35500, "equipment": { "leopard-1": 320 } },
      "normalHours": 120,
      "source": { "kind": "legacy", "credibility": "scenario-estimate" }
    }
  ]
}
```

| 字段 | 含义 |
|---|---|
| `planVersion` | 计划版本，冻结进候选状态、签署摘要与逐轮历史。 |
| `planId` / `motherId` / `nodeId` | 稳定计划、母建制与范围根节点 ID；子节点由编制树和直属库存展开。 |
| `approval` | `approved` 才参与计算；`pending` / `unknown` / `excluded` / `not-required` 只保留调查记录，待裁值不作为正式参数。 |
| `configStatus` | 初始状态：`pending`、`active`、`completed`、`terminated`、`excluded`、`unknown`。 |
| `orderedHour` | 首次下令时刻；缺省或 `null` 表示待命，不计时；重复启动不覆盖既有首次启动时刻。 |
| `arrived` / `target` | H+0 已到量与核定目标（人员与逐型号装备）。已有到位量优先；仅标准编制 + 核准比例时按同比例推算一次并标 `arrivedEstimated`。 |
| `initialRatio` | 可选到位比例（0..1 或百分数）；仅在缺少 `arrived` 时用于推算。 |
| `normalHours` | 正常速度下完成剩余缺口的耗时；活动计划必须为正。 |
| `nodes` | 可选显式节点分配 `[{ nodeId, arrived?, target? }]`；缺省按直属库存分配整数余量。 |
| `source` / `credibility` / `date` / `basis` / `notes` | 出处、日期、可信度与依据；进入受限历史，不进入玩家投影或诊断日志。 |
| `pendingReason` | 未核定原因；`approval=pending` 时仅作说明。 |

### 读取与启动

- `initializeMobilizationState(state, fileOrPlans, options)` / `attachMobilizationFile(state, raw)`：读取、校验、按直属库存分配整数余量（小数部分降序、节点 ID 升序破同分），生成节点运行状态。目标缺失、目标低于初始、活动工时非正或引用未知节点时抛出 `NEEDS_RULING` / `INVALID_RULING`。
- `startMobilizationPlan(state, target, hour, options)`：启动计划。未配置返回 `ignored/not-configured`；未知目标、未核定目标返回 `NEEDS_RULING`；首启记录 `firstStartedHour`；重复启动返回 `duplicate`，不重置、不重复计时，已中止或已完成者不重启。
- 回合输入通过 `referee.r1.mobilization.activations`（或 `mobilizationActivations`）提交本轮下令。`planId`、`nodeId`、`motherId` 必须共同指向唯一计划。`hour` 省略时取轮初，显式指定时必须是本轮起止时刻之间的有限数值，含两端。
- 节点状态保存在 `state.mobilization.nodes[nodeId]`：`status`、`firstStartedHour`、`effectiveSeconds`、`cumulativeIssued`、`expectedCompletionHour`、`completionHour`、`stoppedAtHour`、`stopEventRefs`、`stopReason`、上一轮降幅/袭扰引用。快照只保留这些恢复所需字段，不重复嵌入逐轮历史。

## 动员核算

对每个计划节点，`缺口 = target - initial`，`累计应发 = floor(缺口 × min(累计有效时间, 正常耗时) / 正常耗时)`（整数秒与定点百分比）。本轮发放 = 累计应发 - 此前累计已发；到期补齐尾数。增量写入节点直属库存并同步部署投影，同一份库存只发一次；战损由既有损失账另行扣除，不改变计划缺口和累计已发。

回合内按游戏时刻结算：explicit 事件前、3B 每场交战前、3C 每个空袭生效前以及轮末，以单调时刻结算截至该刻的增量。禁止在较早交战使用较晚增量；同刻先结算增量再扣损。首次直接参战时刻截断剩余有效工时；完成与参战同刻保留完成状态。

## 裁定输入

裁判在 `referee.r1.mobilization.rulings`（或 `mobilizationRulings` / `mobilization.adjudications`）提交结构化裁定：

```json
{
  "rulingId": "mob-r1",
  "nodeIds": ["NATO-5PD:1"],
  "unitIds": ["NATO-5PD"],
  "eventIds": ["E1"],
  "directCombatHour": 2,
  "reduction": 0.33,
  "severity": "general",
  "side": "blue",
  "kind": "mobilization-interference",
  "basis": "受限历史中的裁定依据"
}
```

- `nodeIds` / `unitIds` 按当前部署范围展开并去重。已独立部署的下属须单独列入参与范围。交战、兵牌和战报遵循相同边界。未知节点或单位、缺少范围或缺少依据返回 `NEEDS_RULING`。
- `eventIds` 必须指向当前回合事件、交战或空袭编号；缺引用返回 `NEEDS_RULING`，跨轮或未知引用返回 `INVALID_RULING`。
- `directCombatHour` / `stopHour` 必须在当前时间窗及所引事件时段内，触发永久中止；`reduction` 取值 0..1（或百分数），越界返回 `INVALID_RULING`。`severity` 支持 `general`=0.33、`medium`=0.66、`severe`=1。
- 只有袭扰/炮击/空袭/导弹降幅不触发中止；`participation` 标为 `rear-support` 的后方支援裁定不判停。
- 3B 地面交战涉及的单位按其编制节点子树自动判为直接参战（可显式用 `supportOnly` / `rearSupport` / `noMobilizationStop` 排除）；单纯移动、3C 轰炸或受袭不自动判停。

## 持久化、签署与可见性

- `computeResultDigest` 覆盖 `r1.mobilization`（计划版本、裁定、节点增量/状态、时窗），改降幅或重算后旧签署失效。
- 逐轮历史 `r1.mobilization` 保存裁定依据、激活记录、节点本期增量与期末状态；`state.mobilization` 快照只保留计划版本、计划和节点累计状态。旧存档无 `mobilization` 字段按未配置处理。
- 快照外置：当 `state.mobilization.plans` 超过 16 KiB 时，写入 `resources/mobilization-plans/<digest>.json` 并在快照保存 `{ $resource: "mobilization-plans", digest, planVersion, planCount, path }` 引用；读取快照时按摘要校验并还原，计划目录不随每轮历史重复嵌入。
- 提交幂等由既有 `commitTrial` 保证：同一签署重复提交返回 `duplicate`，不再入账。
- 己方席位投影 `projectR1ForSeat` 的 `ownUnits[].mobilization` 与简报 `commandableUnits[].mobilization` 展示 `status`、`progressPercent`、`expectedCompletionHour`、`remainingHours`、`reductionThisRound`、`stopReason`、`warnings`；己方战报只写入本方 `own-mobilization` 事实，敌方投影与公共新闻不输出未授权计划或裁定依据。

## 统一日志

操作 `operation: "mobilization"`，事件：`mobilization.loaded`、`mobilization.started`、`mobilization.prepared`、`mobilization.progress.settled`、`mobilization.node.completed`、`mobilization.node.terminated`、`mobilization.settled`、`mobilization.failed`。记录白名单字段（战局号、游戏时间、试算编号、阶段、耗时、汇总计数、结果、错误码）；失败路径 `counts.officialStateChanged=false`。裁定依据、私令和盘面不进入日志；逐节点细节仅在调试开关下保留 `nodeId`/`unitId`。日志故障只经 `onFailure` 单独报告，不改变提交结果，也不造成重复提交。
