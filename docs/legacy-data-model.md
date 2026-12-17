# 旧版战役数据字典

范围为《富尔达 1980》0.7.0 的战役数据、回合交换文件和存档。数量取自交接包 H+0。后续回合结构来自写入代码和临时副本生成的 H+4、H+8 合成回归快照。下文的英文实体名用于索引。文件路径相对 `old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/`。参谋会话、界面偏好及第三方运行库不在本表内。

## 数据之间怎样连接

```mermaid
flowchart LR
  Scenario[剧本] --> Goal[双方目标]
  Campaign[战局] --> State[当前战役状态]
  State --> Unit[母建制]
  Unit --> Group[装备组] --> Model[型号库存]
  Unit --> Card[显示分牌]
  Airbase[机场] -->|users| Unit
  Seat[阵营与席位] --> Order[命令] -->|units| Unit
  Submission[本轮提交] --> Order
  Submission --> Draft[裁判稿] --> Update[建制变化]
  Update -->|母 ID 或别名| Unit
  Draft --> Engagement[交战] --> Phase[损失阶段] --> Pool[损失池] --> Update
  State --> Ledger[历轮账目] --> Record[每轮各建制记录]
  Record -->|母 ID| Unit
  Ledger --> Receipt[移动与设施凭据]
  Ledger --> Report[双方战报]
```

以 `NATO-11ACR` 为例。`game_units/11ACR/state.js` 的目录简称为 `11ACR`，名册加载器建立简称到母 ID 的映射。H+0 时 `units["NATO-11ACR"]` 的正式位置为 `[1658,2982]`，`assignedTo` 与 `assignments["NATO-11ACR"]` 均为 `fulda`。其坦克组记录 `M60A1` 数量 123。下达命令时引用母 ID，记损时引用该建制下的型号字符串，回合账仍按母 ID 汇总。

## 1. 剧本、战局和时钟

| 单元 | 标识与字段 | 位置与用途 |
|---|---|---|
| Scenario 剧本 | `id, name, desc, turn, rounds, hoursPerRound, red[], blue[], histNote` | `scenarios/current.js` 选择活动剧本，`leiting80.js` 定义 42 轮 × 4 小时 |
| Goal 目标 | 阵营数组中的 `id, name, x, y, deadline, status, tier, desc` | 红蓝各 9 项。判定条件主要写在 `desc`，同坐标可有多个目标。目标定义和当前进度同文件 |
| Campaign 战局 | `campaignId` 标识一次战局，`turn` 为 `H+数字` | `game_units/campaign.js` 与 `turn.js` 分别提供身份和时间。剧本 ID 与战局 ID 用途不同 |
| WarState 统一账 | `version, campaignId, turn, units, assignments, mobilizations, ledger, briefs` | `game_units/_war_state.js`。前三项后依次为母建制表、席位映射、动员起始小时表、历史数组和战报集合。`finish` 另写 `bridges, bridgeVersion`，H+0 尚无这两项 |
| Seat 席位 | `red` 或 `blue` 与 `fulda, northag, hq` 之一组成 | 同一席位名在双方复用。`homeRegion` 标记来源，`assignedTo` 标记本轮归属 |

`ledger` 在 H+0 为空。`briefs.northag` 分红蓝数组，富尔达战报和新闻还由 `game_units/briefs.js`、`news.js` 单独保存。只复制 `_war_state.js` 会遗漏实时文件、设施和剧本进度。

## 2. 母建制、兵牌与装备

`工具/war_roster.cjs` 读取 `game_units/*/state.js` 的 43 份与 `北德兵牌/game_units/*/state.js` 的 63 份局部状态，再执行汇总、增援和预备队脚本，最终按 `UNITS`、`NORTHAG_CARDS`、`RESERVE_CARDS` 三组投影。不能用目录数推算正式建制数。

| 来源 | 红 | 蓝 | 总数 |
|---|---:|---:|---:|
| 富尔达 | 20 | 23 | 43 |
| 北德 | 25 | 26 | 51 |
| 总部 | 5 | 12 | 17 |
| 合计 | 50 | 61 | 111 |

`初始部队状态/` 与北德对应目录保存编制母版和依据。单兵牌目录还可能含 `数据.json`、`简介.md` 和 `经历.md`。例如 11ACR 的 JSON 有 `men, location, state`，统一账用 `loc` 及平铺状态字段。`工具/war_engine.py` 对原富尔达实时库存与统一账交叉检查，其他建制结合脚本投影和上轮实绩更新。

### Unit 的 76 个顶层字段

H+0 有 17 个字段出现在全部记录中。其余按来源和功能出现。以下覆盖全部观察到的键，出现频率不能直接当作必填约束。

| 内容 | 字段 | 读法 |
|---|---|---|
| 共有身份与归属 | `id, side, cname, name, type, arm, echelon, homeRegion, assignedTo` | 母 ID 是 `units` 的键，`arm` 表示兵种，`echelon` 表示级别 |
| 共有状态 | `loc, task, str, lastDeductTurn, contact, morale, log, equip` | 地点、任务、实力、最近核销轮、接敌、士气、后勤描述和装备。`str` 有 15 个 null，`contact` 有 5 个 null，不能统一填零 |
| 定位和显示 | `x, y, terrain, onMap, displayOnly, displayOffset, positionStatus, openingPosition, mapName, cardLabel, sectorTag` | 95 个建制具有完整坐标。`onMap` 只在 70 条出现，显示偏移不改变正式位置 |
| 编制关系 | `parentCommand, commandName, commandOnly, subordinateIds, subunits, subunitEquip, splitOut` | 只有 1 条有 `subordinateIds`。`subunits` 通常为描述文本列表，不能直接据此生成母 ID 引用 |
| 损失与士气 | `moraleChange, lossLast, lossTotal, lossAcc, personnelLoss` | 区分文字摘要、按型号累计的 `{model,n}[]` 及累计人员损失 |
| 到场与整备 | `mobilize, readiness, readinessBasis, readyIn, fullIn, timedEntry, arrival, arrivalBase, progress, deployed, arrived, notArrived, plan, static` | 区分动员、人员到齐、装备到齐、展开和实际可用状态 |
| 预备队与特殊支援 | `reserve, returning, usReturn, reforger, scenarioEarly, offMapStatus, offMapSupport, directSupport, mode, tier` | 离图支援可参与特定任务，不能据此推定占有棋位 |
| 档案和依据 | `short, intro, historyNote, hint, pros, cons, spec, weak, combatSummary, inventoryNote, modelBasis, documents` | 包括显示简称、长短处、估算依据和文档链接 |

### 嵌套单元

| 单元 | 结构与语义 |
|---|---|
| EquipmentGroup 装备组 | `equip[]` 共 1,466 组。1,439 组含 `k, models[]`，27 组含 `k, text`。纯文本组不产生数量库存 |
| ModelStock 型号库存 | `models[]` 含 `model, cn, n`，另有 `estimate, estimatedModel, typeSource, countBasis, countSource, estimatedIncrement`。1,948 条整数库存，417 个不同型号字符串。同一母建制内未发现重复型号。跨单位同名只说明字符串相同 |
| SubunitEquip 分队明细 | `subunitEquip[]` 可含 `name, location, counts, note`。`counts` 按型号列数。核算库存走母账，禁止把分队明细再累加一次 |
| CardSplit 分遣显示 | `界面/分遣兵牌.js` 读取 `cardSplit.cards[]`、`key, equipCounts, remainderTo, textTo`，输出 `parentId` 及母 ID 或 `母ID:分牌键`。这是代码支持的结构，H+0 统一账未出现 `cardSplit` |
| Readiness 整备 | `readiness` 可含 `initial, nominal, phase, mobilizationHours, remaining, arrivalCount, batches`。`timedEntry` 记录 `hour, x, y, loc, str, morale, basis`。`progress` 记录人员和装备投送进度 |
| Reinforcement 增援 | `game_units/_reinforce.json` 含 `turn, hours, factors, units`，开局有 24 条单位记录，键可用目录简称。`_northag_reforger.js` 和 `总预备队/` 脚本参与名册生成 |

## 3. 地图与设施

| 单元 | 来源及结构 | 关键关系 |
|---|---|---|
| 旧棋盘坐标 | `地图/affine_quad.json` 含 `lon, lat` 两组转换系数 | 单位、目标、移动路线使用棋盘点。桌面地图有自己的 `../atlas1980/cache/grid.json` 和高程、坡度、森林图层 |
| 道路 | `地图/roads-1980.json` 有 7,996 个 GeoJSON 要素，含几何和 `fid, kind, NCLASS_980, source, confidence` 等属性 | 道路几何用经纬度。`movement-v1.bin` 供移动计算，不能拿棋盘整数直接当经纬度 |
| 固定桥目录 | `地图/bridge_catalogue.json` 有 `version, items[]`，每项 `id, point, grade, river, roadIds, origin` | 1,079 个唯一桥号，均为 `inferred`。点为经纬度，记录关联道路和河流编号，历史真实性待考 |
| 桥梁状态 | `bridgeEvents[]` 以 `id, state, note` 更新统一账的 `bridges`。临时桥 `P-` 另有棋盘 `point`、施工 `hours` 或 `progress` | 固定桥目录与战时变化分开读取。`bridgeReceipt` 保存结算凭据 |
| 机场 | `地图/airbases.js` 含 `id, name, side, theater, region, role, tier, main, weight, users, x, y, status, repair, repairRate, sinceTurn, map, note` | 92 座中 76 主用、16 非主用。79 条 `users` 引用指向 19 个母 ID，均能解析。机场用 `WP/NATO`，部队用 `red/blue` |
| 机场变化 | `facilities[]` 含 `id, status, repair, note, override` 等 | 通过机场 ID 更新 `normal/damaged/destroyed` 和剩余修复小时，账本留存前后摘要 |
| 仓库 | `地图/depots.js` 有 13 条，样例含 `id, name, side, kind, x, y, status, stock` | 和机场同属可随候选附表变化的设施。增援摘要另有库存与投送系数 |

## 4. 单轮输入、交战与变化量

| 单元 | 字段与依赖 |
|---|---|
| Submission 六席提交 | `version, campaignId, from, turn, orders, assignments, guidance`。外层操作包 `turn` 是期初，内层 `turn` 是目标时刻。`assignments[阵营]` 按母 ID 指向席位，`guidance[战区]` 是裁判私有文本数组 |
| Order 命令 | `orders[阵营][席位][]` 含 `kind, text, units[]`。`order` 引用母 ID，`request` 表示申请，`hold` 单独出现且单位数组为空 |
| Draft 裁判稿 | `turn, submission, orderReview, units, loss_pools, engagements, facilities, bridgeEvents, reports, news` 等。无交战时有 `no_engagements_reason`。退修及仲裁另有 `revisionReply, arbitrationReply` |
| UnitUpdate 建制变化 | `draft.units[母ID或别名]` 可含 `issuingSeat, x, y, loc, ops, loss[], personnel, history, mobilize`。只描述本轮改动，不能作为完整建制读取 |
| Movement 移动 | `ops.route` 为棋盘点序列，其他字段有 `start_min, march_km, deploy_h, crossing, stationaryNote`。出发用分钟，展开用小时。定时入场单列 `entries` |
| Engagement 交战 | `engagements[]` 用 `id` 标识，`evidence.window` 限定分钟区间，双方证据分阶段记录状态。`loss_phases[]` 包含阶段 `window, rows[]` |
| LossPool 损失池 | `loss_pools[池ID]` 含 `unit, side, opening, basis` 和可选 `model`。`unit` 引用本稿 `units` 的键，有型号时核算装备，省略时核算人员 |
| PhaseRow 阶段损失 | `rows[]` 通过 `pool` 引用池，记录 `exposed, rate_pct, loss_mult, basis`。同池按时序接续余额，汇总结果须与 `UnitUpdate.personnel` 和 `loss[{model,n}]` 一致 |
| Report 战报 | 裁判规程要求 `reports[fulda或northag][red或blue]` 填 `title, body, summary, loss, diceNote`。合成回归中富尔达已发布战报只有 `title, body, t`。写入 `ledger[i].reports` 时富尔达每方是数组，北德每方是单个对象。`news[]` 与客观裁判日志分开 |

## 5. 结算账本、裁判记录与快照

| 单元 | 结构与存储 |
|---|---|
| LedgerEntry 每轮账目 | `ledger[]` 按时间追加 `start, turn, submissionHash, units, overridden, phases, airbaseBefore, airbaseAfter, movement, bridgeReceipt, reports`。`工具/war_engine.py::finish` 写入。实测 H+4 有 1 条、H+8 有 2 条，每条含 111 个建制记录 |
| UnitRecord 单位轮次记录 | `ledger[i].units[母ID]` 含 `side, seat, issuedBy, loss, personnel, loc, str, history`。记录该轮变化与摘要，完整当前状态仍在顶层 `units` |
| MovementReceipt 移动凭据 | `version, rules, map, roads, bridges, before, after, moves, entries`，供提交时复算和核对 |
| BridgeReceipt 与机场摘要 | `bridgeReceipt` 保存 `catalogue, before, after, events, planned`。`airbaseAfter` 按 `cards, theaters` 归集 |
| Batch 与 Candidate | `staging/<战局号>/H<目标小时>/<批次号>/` 保存 `base/`、原令、盲审和工作稿。`vN/board/` 是候选盘面。阶段、版本、模式和令牌控制有效操作 |
| Review 审查 | `draftHash, version, reviewer, status, summary` 等绑定候选。答辩和复核按题号组织 `answers`，引用 `reviewHash, replyHash`。提交归档含 `receipt.json` 和审查材料 |
| Snapshot 快照 | `manifest.json` 含 `version, turn, files`，按相对路径校验文件摘要。当前完整开局为 `saves/统一战役/<战局号>/回合_H0/`，同时存在旧 43 单位档。后续快照路径由 `工具/war_snapshot.py::_target` 选择 |

## 核查入口

[数据一致性规范](../openspec/specs/campaign-data/spec.md)记录可验证的读写行为。[回合流程](turn-workflow.md)说明这些对象的生命周期。涉及命令、交战、移动和设施的字段分别可查 `工具/war_orders.py`、`check_neutrality.py`、`board_motion.py`、`airbase_state.py` 和 `bridge_state.py`。本字典按业务对象归类，未推断新引擎的数据库表、字段必填性或序列化格式。
