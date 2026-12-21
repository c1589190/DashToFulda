# NATO-5PD · 西德第5装甲师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-5PD`；别名：`NATO-5PD`, `5 PzDiv`, `5PD`
- 阵营/国家/体制：`blue` / FRG / `west-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 装甲师
- H+0 受令席：`blue:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-5PD]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/5PD/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 21300（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm | `120mm` | 15 | 0 | 15 | 0 | 15 | 旧账未细分15已按模板估算分配 |
| Ammo truck | `ammo-truck` | 45 | 0 | 45 | 0 | 45 | 旧账未细分45已按模板估算分配 |
| Biber | `biber` | 4 | 0 | 4 | 0 | 4 | 旧账未细分4已按模板估算分配 |
| Engineer truck | `engineer-truck` | 23 | 0 | 23 | 0 | 23 | 旧账未细分23已按模板估算分配 |
| Fuel tanker | `fuel-tanker` | 61 | 0 | 61 | 0 | 61 | 旧账未细分61已按模板估算分配 |
| Gepard | `gepard` | 23 | 0 | 23 | 0 | 23 | 旧账未细分23已按模板估算分配 |
| LARS | `lars` | 11 | 0 | 11 | 0 | 11 | 旧账未细分11已按模板估算分配 |
| 通信车 | `legacy-12696dcc85` | 38 | 0 | 38 | 0 | 38 | 旧账未细分38已按模板估算分配 |
| 混合型坦克歼击车 | `legacy-bb1c1f62de` | 23 | 0 | 23 | 0 | 23 | 旧账未细分23已按模板估算分配 |
| Leopard 1 | `leopard-1` | 202 | 0 | 202 | 0 | 202 | 旧账未细分202已按模板估算分配 |
| Light utility | `light-utility` | 189 | 0 | 189 | 0 | 189 | 旧账未细分189已按模板估算分配 |
| Luchs | `luchs` | 15 | 0 | 15 | 0 | 15 | 旧账未细分15已按模板估算分配 |
| M109G 155mm | `m109g-155mm` | 34 | 0 | 34 | 0 | 34 | 旧账未细分34已按模板估算分配 |
| M110 203mm | `m110-203mm` | 11 | 0 | 11 | 0 | 11 | 旧账未细分11已按模板估算分配 |
| Ambulance | `m113-ambulance` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| M113 | `m113-apc` | 23 | 0 | 23 | 0 | 23 | 旧账未细分23已按模板估算分配 |
| Cargo truck | `m35-truck` | 455 | 0 | 455 | 0 | 455 | 旧账未细分455已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Marder | `marder` | 126 | 0 | 126 | 0 | 126 | 旧账未细分126已按模板估算分配 |
| MILAN | `milan` | 126 | 0 | 126 | 0 | 126 | 旧账未细分126已按模板估算分配 |

### 旧账计划/满编额（与 H+0 库存分列）

- Leopard 1（`leopard-1`）：320 辆
- Marder（`marder`）：200 辆
- M109G 155mm（`m109g-155mm`）：54 门
- M110 203mm（`m110-203mm`）：18 门
- LARS（`lars`）：18 门
- M113（`m113-apc`）：36 辆
- MILAN（`milan`）：200 具
- 混合型坦克歼击车（`legacy-bb1c1f62de`）：36 辆
- 120mm（`120mm`）：24 门
- Gepard（`gepard`）：36 部
- Luchs（`luchs`）：24 辆
- Biber（`biber`）：6 辆
- Cargo truck（`m35-truck`）：720 辆
- Light utility（`light-utility`）：300 辆
- Fuel tanker（`fuel-tanker`）：96 辆
- Ammo truck（`ammo-truck`）：72 辆
- Recovery vehicle（`m88-recovery`）：48 辆
- Ambulance（`m113-ambulance`）：48 辆
- 通信车（`legacy-12696dcc85`）：60 辆
- Engineer truck（`engineer-truck`）：36 辆

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`air-defence-regiment`×1、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×4、`artillery-battery`×14、`artillery-regiment`×1、`bundeswehr-brigade-hs4`×1、`bundeswehr-panzerbataillon`×4、`bundeswehr-panzergrenadierbataillon`×2、`generic-mechanized-company`×6、`generic-tank-company`×12
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。
- 旧牌装备口径：〔推算〕为整牌剧本估值，非1980年8月点验。当前只列到位量，满编数见动员计划。米兰按黄鼠狼随车架计；载炮车不另计入普通M113，军属航空不下放。

## 冲突与口径记录

- 旧牌H+0为60%动员到位量（Leopard 1 202、Marder 126），旧版plan为320/200；本表只拆H+0母账，未把plan倒填入实编。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(700, 2900)` → 经纬度 `(7.129643, 50.613063)`；旧地名：迪茨（西德）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：迪茨（西德）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-5PD-main` 锚定根节点 `NATO-5PD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 21300 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 20 个型号 / 1484 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 60 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：动员整备中，可提前抽调；西德第3军战役预备队，动员启动最晚，但满编后是全战区最强的师之一 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 60, "ready": 0, "full": 120}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- H+0库存为零/未取装，旧版 plan 仅在 `legacy-extract.plannedTotals` 与本节分列，不填入实编实际合计。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia：<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm> — 西德装甲掷弹兵营、坦克营、旅及师模板
