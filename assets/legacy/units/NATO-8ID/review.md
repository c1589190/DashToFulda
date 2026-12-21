# NATO-8ID · 美军第8步兵师（机械化） — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-8ID`；别名：`NATO-8ID`, `8 ID`, `8ID`
- 阵营/国家/体制：`blue` / USA / `us-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 机械化步兵师
- H+0 受令席：`blue:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-8ID]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/8ID/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 18000（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| AH-1 | `ah-1` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Ammo truck | `ammo-truck` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| AVLB | `avlb-bridge` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Chaparral | `chaparral-sam` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Dragon | `dragon-missile` | 250 | 0 | 250 | 0 | 250 | 旧账未细分250已按模板估算分配 |
| Engineer truck | `engineer-truck` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Fuel tanker | `fuel-tanker` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| 通信车 | `legacy-12696dcc85` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| Light utility | `light-utility` | 300 | 0 | 300 | 0 | 300 | 旧账未细分300已按模板估算分配 |
| M106 | `m106-mortar` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| M109 155mm | `m109-155mm` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| M110 203mm | `m110-203mm` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Ambulance | `m113-ambulance` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| M113 | `m113-apc` | 480 | 0 | 480 | 0 | 0 | 与母账一致 |
| M125 | `m125-mortar` | 45 | 0 | 45 | 0 | 45 | 旧账未细分45已按模板估算分配 |
| M163 | `m163-vulcan` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| M203 | `m203` | 405 | 0 | 405 | 0 | 405 | 旧账未细分405已按模板估算分配 |
| Cargo truck | `m35-truck` | 720 | 0 | 720 | 0 | 720 | 旧账未细分720已按模板估算分配 |
| M548 | `m548-cargo` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| M577 | `m577-command` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| M60A1 | `m60-tank` | 260 | 0 | 260 | 0 | 0 | 与母账一致 |
| Recovery vehicle | `m88-recovery` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| OH-58 | `oh-58` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| Redeye | `redeye-manpads` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| TOW 车载 | `tow-b7384248` | 140 | 0 | 140 | 0 | 140 | 旧账未细分140已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`air-squadron-flights`×3、`air-wing-squadrons`×1、`artillery-battalion`×4、`artillery-battery`×12、`generic-mechanized-company`×27、`generic-tank-company`×18、`us-combined-arms-brigade`×4、`us-mechanized-infantry-battalion`×9、`us-tank-battalion`×5
- 模板依据：US Army 1980s TO&Es (Fire and Fury v2.7), FM 71-3 (1980), Army of Excellence histories（http://www.fireandfury.com/orbats/modcwus.pdf）
- 模板说明：美军1980年代装甲/机械化师、装甲骑兵团与营连排结构模板；3AD/8ID/11ACR 的旧账总数与公开研究冲突另记。
- 旧牌装备口径：〔推算〕为整牌剧本估值，非1980年8月点验。普通M113不含另列的指挥、运输与迫击炮车型；TOW按随车架计，不另加载车。

## 冲突与口径记录

- 旧牌列第1、2、3旅及第4旅/Brigade-76（四个机动旅）；公开资料对冷战后期8ID常记三个机动旅加航空旅，并称该师曾辖六机步营/五坦克营。
- 旧版《第一梯队》给出旅分项坦克58/58/58/86、M113 108/108/108/156，合计260/480与母账一致；本表保留旧版四旅与分项，把第4旅的86/156按估算细分，历史旅数与1980年8月实际待裁。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(963, 3344)` → 经纬度 `(7.851065, 49.880041)`；旧地名：巴特克罗伊茨纳赫。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：巴特克罗伊茨纳赫。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-8ID-main` 锚定根节点 `NATO-8ID`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 18000 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 25 个型号 / 3362 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 95 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：南翼防御，守莱茵河渡口 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `"无"` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, USA 1980s TO&Es v2.7：<http://www.fireandfury.com/orbats/modcwus.pdf> — 美军装甲/机械化师、装甲骑兵团、营连排模板
- US Army, The Army of Excellence: The Development of the 1980s Army：<https://history.army.mil/portals/143/Images/Publications/catalog/69-4-1.pdf> — 区分1980年ROAD编制与1982年后Division 86/AOE编制
- USAREUR Units — 11th Armored Cavalry Regiment / 2nd Armored Cavalry Regiment：<https://usarmygermany.com/Units/ArmoredCav/USAREUR_11thACR.htm> — 核对装甲骑兵中队、团部与驻德沿革；与旧牌123辆/41辆中队口径冲突另记
- 11th ACR Squadron Tank Transition (eaglehorse.org)：<https://www.eaglehorse.org/home_station/hidden_stories/80s/tanks_1980s/tanks_1980s.htm> — 1978年1/2中队换装36辆M60A1的旁证，说明1980年8月实有不完全等于旧牌总数
