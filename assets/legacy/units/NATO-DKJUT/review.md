# NATO-DKJUT · 丹麦日德兰师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-DKJUT`；别名：`NATO-DKJUT`, `DKJUT`, `丹麦日德兰师`
- 阵营/国家/体制：`blue` / DNK / `danish-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 机械化步兵师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-LANDJUT 德丹联合军（战时编组）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-DKJUT]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/DKJUT/简介.md`
- 经历：`../北德兵牌/game_units/DKJUT/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/丹麦日德兰师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/丹麦日德兰师/数据.json`
- 丹麦军事史期刊，1973年改革与豹1换装：<https://tidsskrift.dk/frakrigogfred/article/download/163893/205304/364051>
- 丹麦国家档案馆军队全宗目录（1660–1980）：<https://slaegtsbibliotek.dk/900261.pdf>
- 西班牙国防部《Ejército》，1981年初丹麦采购进度：<https://bibliotecavirtual.defensa.gob.es/BVMDefensa/es/catalogo_imagenes/grupo.do?path=71651>
- 日德兰师沿革及1975年迁驻：<https://de.wikipedia.org/wiki/J%C3%BCtland-Division>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm DK | `120mm-dk` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Bofors L/70 | `bofors-l-70` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| DK ambulance | `dk-ambulance` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| DK ammo | `dk-ammo` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| DK engineer | `dk-engineer` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| DK fuel | `dk-fuel` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| DK recovery | `dk-recovery` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| DK signal | `dk-signal` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| DK truck | `dk-truck` | 480 | 0 | 480 | 0 | 480 | 旧账未细分480已按模板估算分配 |
| DK utility | `dk-utility` | 180 | 0 | 180 | 0 | 180 | 旧账未细分180已按模板估算分配 |
| Leopard 1A3 DK | `leopard-1a3-dk` | 90 | 0 | 90 | 0 | 0 | 与母账一致 |
| M109 DK | `m109-dk` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| M113 DK | `m113-dk` | 180 | 0 | 180 | 0 | 0 | 与母账一致 |
| M114 DK | `m114-dk` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| TOW DK | `tow-dk` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`anti-tank-company`×3、`artillery-battalion`×4、`artillery-battery`×12、`generic-combined-arms-brigade`×3、`generic-infantry-battalion`×3、`generic-mechanized-company`×9、`generic-tank-battalion`×3、`generic-tank-company`×9
- 模板依据：Danish Jutland Division 1980 organisation template (legacy research plus generic NATO battalion templates)
- 模板说明：丹麦日德兰师按旧账整师估值分摊到旅营连排的估算模板。
- 旧牌装备口径：1976至1978年丹麦全国接收120辆豹1A3。师牌按三个旅合计90辆估列并留出全国其余份额。炮兵、运输和保障按同期混编师规模估算。1980年师部已迁弗雷德里西亚，当前地图北界外，开局装备视为丹麦本土编制。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 离图状态：丹麦本土 · 入场待裁定。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 15 个型号 / 1290 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：三个日德兰旅编为一张师牌，战时属德丹联合军。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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

- Fire and Fury, Belgian TO&Es; Belgian parliamentary record 1980：<http://www.fireandfury.com/orbats/modcwbelgian.pdf> — 比军1980年旅营连排模板与第16师两旅驻德结构
