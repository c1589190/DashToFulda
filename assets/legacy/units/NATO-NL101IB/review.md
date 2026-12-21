# NATO-NL101IB · 荷兰第101步兵旅 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-NL101IB`；别名：`NATO-NL101IB`, `NL101IB`, `荷兰第101步兵旅`
- 阵营/国家/体制：`blue` / NLD / `royal-netherlands-army`
- 层级/兵种/类型：`brigade`（旧码 `X`） / `infantry` / 动员步兵旅
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-NL1C 荷兰第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-NL101IB]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/NL101IB/简介.md`
- 经历：`../北德兵牌/game_units/NL101IB/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第101步兵旅/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第101步兵旅/数据.json`
- 荷兰国家档案馆2.13.110，第101旅供应连档案：<https://www.nationaalarchief.nl/onderzoeken/archief/2.13.110/download/pdf>
- 1982年陆军地址名录转录：<https://www.fortificatieforum.nl/viewtopic.php?t=3510&view=print>
- 1983年国防计划，第101旅装甲化：<https://www.orbat85.nl/documents/HTK/1983-1984-Defensienota.pdf>
- 荷兰第1军第101旅后期动员编制：<https://orbat85.nl/order-of-battle/royal-army/1-nl-corps/101-infbrig.html>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm NL | `120mm-nl` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| 81mm NL | `81mm-nl` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| DAF truck | `daf-truck` | 240 | 0 | 240 | 0 | 240 | 旧账未细分240已按模板估算分配 |
| DAF YA tractor | `daf-ya-tractor` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| DAF YA126 | `daf-ya126` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| M114 NL | `m114-nl` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| M40 NL | `m40-nl` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| NL ambulance | `nl-ambulance` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| NL ammo | `nl-ammo` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| NL engineer | `nl-engineer` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| NL fuel | `nl-fuel` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| NL recovery | `nl-recovery` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| NL signal | `nl-signal` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`artillery-battalion`×2、`artillery-battery`×6、`generic-infantry-battalion`×3、`generic-mechanized-company`×10
- 模板依据：Royal Netherlands Army 1978-80 organisation (ORBAT85 OTAS; Dutch 4th Division references)（https://www.orbat85.nl/reference/unit-organisation-and-equipment.html）
- 模板说明：荷军1979-80装甲旅/装甲步兵旅与营连排模板；1983年后豹2/改编未倒填。
- 旧牌装备口径：开局装备为待动员的旅级估值。1975至1979年荷兰国家档案列第101旅供应连。1983年国防计划提出给其中两个步兵营增配装甲车辆，开局按卡车输送的轻步兵旅列账。待裁判录入动员和入场时点后，再计图上兵力。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 离图状态：荷兰本土 · 待动员及入场裁定。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 13 个型号 / 528 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：荷兰本土动员旅，战时随荷兰第1军赴西德。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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

- ORBAT85, Royal Netherlands Army 1978-80 organisation：<https://www.orbat85.nl/reference/unit-organisation-and-equipment.html> — 荷军第4师、第1军及旅营连排模板
