# NATO-12PD · 西德第12装甲师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-12PD`；别名：`NATO-12PD`, `12 PzDiv`, `12PD`
- 阵营/国家/体制：`blue` / FRG / `west-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 装甲师
- H+0 受令席：`blue:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-12PD]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/12PD/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 21300（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm | `120mm` | 14 | 0 | 14 | 0 | 14 | 旧账未细分14已按模板估算分配 |
| Ammo truck | `ammo-truck` | 42 | 0 | 42 | 0 | 42 | 旧账未细分42已按模板估算分配 |
| Biber | `biber` | 3 | 0 | 3 | 0 | 3 | 旧账未细分3已按模板估算分配 |
| Engineer truck | `engineer-truck` | 21 | 0 | 21 | 0 | 21 | 旧账未细分21已按模板估算分配 |
| Fuel tanker | `fuel-tanker` | 56 | 0 | 56 | 0 | 56 | 旧账未细分56已按模板估算分配 |
| Gepard | `gepard` | 21 | 0 | 21 | 0 | 21 | 旧账未细分21已按模板估算分配 |
| LARS | `lars` | 10 | 0 | 10 | 0 | 10 | 旧账未细分10已按模板估算分配 |
| 通信车 | `legacy-12696dcc85` | 35 | 0 | 35 | 0 | 35 | 旧账未细分35已按模板估算分配 |
| 混合型坦克歼击车 | `legacy-bb1c1f62de` | 21 | 0 | 21 | 0 | 21 | 旧账未细分21已按模板估算分配 |
| Leopard 1 | `leopard-1` | 185 | 0 | 185 | 0 | 185 | 旧账未细分185已按模板估算分配 |
| Light utility | `light-utility` | 174 | 0 | 174 | 0 | 174 | 旧账未细分174已按模板估算分配 |
| Luchs | `luchs` | 14 | 0 | 14 | 0 | 14 | 旧账未细分14已按模板估算分配 |
| M109G 155mm | `m109g-155mm` | 31 | 0 | 31 | 0 | 31 | 旧账未细分31已按模板估算分配 |
| M110 203mm | `m110-203mm` | 10 | 0 | 10 | 0 | 10 | 旧账未细分10已按模板估算分配 |
| Ambulance | `m113-ambulance` | 28 | 0 | 28 | 0 | 28 | 旧账未细分28已按模板估算分配 |
| M113 | `m113-apc` | 21 | 0 | 21 | 0 | 21 | 旧账未细分21已按模板估算分配 |
| Cargo truck | `m35-truck` | 417 | 0 | 417 | 0 | 417 | 旧账未细分417已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 28 | 0 | 28 | 0 | 28 | 旧账未细分28已按模板估算分配 |
| Marder | `marder` | 116 | 0 | 116 | 0 | 116 | 旧账未细分116已按模板估算分配 |
| MILAN | `milan` | 116 | 0 | 116 | 0 | 116 | 旧账未细分116已按模板估算分配 |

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
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`air-defence-regiment`×1、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×3、`artillery-battery`×10、`artillery-regiment`×1、`bundeswehr-panzerbataillon`×3、`bundeswehr-panzergrenadierbataillon`×1、`generic-mechanized-company`×3、`generic-tank-company`×9
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。
- 旧牌装备口径：〔推算〕为整牌剧本估值，非1980年8月点验。当前只列到位量，满编数见动员计划。米兰按黄鼠狼随车架计；载炮车不另计入普通M113，军属航空不下放。

## 冲突与口径记录

- 旧牌H+0为55%动员到位量（Leopard 1 185、Marder 116），旧版plan为320/200；本表只拆H+0母账，未把plan倒填入实编。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1710, 3450)` → 经纬度 `(9.812021, 49.727044)`；旧地名：维尔茨堡（西德）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：维尔茨堡（西德）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-12PD-main` 锚定根节点 `NATO-12PD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 21300 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 20 个型号 / 1363 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 55 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：动员整备中，可提前抽调；1980 年正按 Heeresstruktur 4 改编，本身就不满编，动员最慢 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 55, "ready": 0, "full": 120}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
