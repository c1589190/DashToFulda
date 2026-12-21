# NATO-US5MD · 美军第5机械化步兵师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-US5MD`；别名：`NATO-US5MD`, `US5MD`, `美军第5机械化步兵师`
- 阵营/国家/体制：`blue` / USA / `us-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 机械化步兵师
- H+0 受令席：`blue:hq`；旧 `homeRegion=hq`；上级：NATO-HQ 北约总指挥部直属 · 美军返德者
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-US5MD]

## 原始出处与资料

- 美军返德与换装依据：`../总预备队/美军返德依据.md`
- 单位简介：`../北德兵牌/game_units/US5MD/简介.md`
- 经历：`../北德兵牌/game_units/US5MD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/美军第5机械化步兵师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/美军第5机械化步兵师/数据.json`
- McGrath《The Brigade》旅级沿革表，核对驻地与旅号：<https://webharvest.gov/peth04/20041021234823/http://www.cgsc.army.mil/carl/download/csipubs/mcgrath/Brigade_p159_240.pdf>
- 美国国民警卫局1977财年年报，核对第256旅改编：<http://www.nationalguard.mil/About-the-Guard/Historical-Publications/Annual-Reports/FileId/134551/>
- 本项目美军第2装甲师驻德旅样牌，营级与保障分项估值参照：<../../../game_units/US2AD/state.js>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| AH-1 | `ah-1` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| AVLB | `avlb-bridge` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Dragon | `dragon-missile` | 162 | 0 | 162 | 0 | 0 | 与母账一致 |
| M106 | `m106-mortar` | 40 | 0 | 40 | 0 | 0 | 与母账一致 |
| M109 | `m109-howitzer` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| M110 | `m110` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| M113 | `m113-apc` | 486 | 0 | 486 | 0 | 0 | 与母账一致 |
| M113 recce | `m113-recce` | 30 | 0 | 30 | 0 | 0 | 与母账一致 |
| M125 | `m125-mortar` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| M151 | `m151` | 288 | 0 | 288 | 0 | 288 | 旧账未细分288已按模板估算分配 |
| M163 | `m163-vulcan` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| M35 | `m35-truck` | 648 | 0 | 648 | 0 | 648 | 旧账未细分648已按模板估算分配 |
| M35 van | `m35-van` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| M48 | `m48` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| M49 | `m49` | 108 | 0 | 108 | 0 | 108 | 旧账未细分108已按模板估算分配 |
| M54 | `m54` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| M548 | `m548-cargo` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| M577 | `m577-command` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| M60A1 | `m60-tank` | 216 | 0 | 216 | 0 | 0 | 与母账一致 |
| M725 | `m725` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| M817 | `m817` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| M818 | `m818` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| M88 | `m88-recovery` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| OH-58 | `oh-58` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Redeye | `redeye-manpads` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| TOW | `tow-missile` | 148 | 0 | 148 | 0 | 0 | 与母账一致 |
| UH-1 | `uh-1` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battery`×1、`artillery-battalion`×3、`artillery-battery`×10、`generic-mechanized-company`×31、`generic-tank-company`×13、`us-armored-cavalry-squadron`×1、`us-combined-arms-brigade`×3、`us-mechanized-infantry-battalion`×9、`us-tank-battalion`×4
- 模板依据：US Army 1980s TO&Es (Fire and Fury v2.7), FM 71-3 (1980), Army of Excellence histories（http://www.fireandfury.com/orbats/modcwus.pdf）
- 模板说明：美军1980年代装甲/机械化师、装甲骑兵团与营连排结构模板；3AD/8ID/11ACR 的旧账总数与公开研究冲突另记。
- 旧账整牌推算口径：〔推算〕按三个旅份额合并，含师部用车，各类专用车从普通运输中分列。
- 旧牌装备口径：1980年8月整师游戏编制〔推算〕。分项均已计入总数，开局未判定到场。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：〔推算〕按三个旅份额合并，含师部用车，各类专用车从普通运输中分列。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 预定时点/入场点：H+312，像素 `(803, 1668)` → `(7.289599, 52.690414)`，梅彭（Meppen）。
- 旧版 timedEntry：{"personnel": 168, "issue": 120, "assembly": 24, "x": 803, "y": 1668, "loc": "梅彭（Meppen）", "str": 80, "morale": "高", "supply": 100, "phase": "人员未到", "finish": 288, "hour": 312, "percent": 0}。
- 离图状态：美国本土 · 返德者。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 27 个型号 / 2792 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：返德者预备队，按整师接收。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": 312, "entryRemaining": 312, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- H+0 不在图或未到场；进入条件/入场时刻见 offMap 与 review.md
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, USA 1980s TO&Es v2.7：<http://www.fireandfury.com/orbats/modcwus.pdf> — 美军装甲/机械化师、装甲骑兵团、营连排模板
- US Army, The Army of Excellence: The Development of the 1980s Army：<https://history.army.mil/portals/143/Images/Publications/catalog/69-4-1.pdf> — 区分1980年ROAD编制与1982年后Division 86/AOE编制
- USAREUR Units — 11th Armored Cavalry Regiment / 2nd Armored Cavalry Regiment：<https://usarmygermany.com/Units/ArmoredCav/USAREUR_11thACR.htm> — 核对装甲骑兵中队、团部与驻德沿革；与旧牌123辆/41辆中队口径冲突另记
- 11th ACR Squadron Tank Transition (eaglehorse.org)：<https://www.eaglehorse.org/home_station/hidden_stories/80s/tanks_1980s/tanks_1980s.htm> — 1978年1/2中队换装36辆M60A1的旁证，说明1980年8月实有不完全等于旧牌总数
