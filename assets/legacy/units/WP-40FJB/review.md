# WP-40FJB · 东德第40伞兵营 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-40FJB`；别名：`WP-40FJB`, `FJB-40`, `东德第40伞兵营`, `40FJB`
- 阵营/国家/体制：`red` / GDR / `east-german-army`
- 层级/兵种/类型：`battalion`（旧码 `II`） / `airborne` / 独立伞兵营
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-LaSK 东德陆军司令部直属
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-40FJB]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/40FJB/简介.md`
- 经历：`../北德兵牌/game_units/40FJB/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/东德第40伞兵营/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/东德第40伞兵营/数据.json`
- 联邦档案馆 DVH 22-3 · 普罗拉1980／81训练年度记录：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_22-3.xml>
- 德国数字图书馆 · 联邦档案馆所藏第40部队沿革：<https://www.deutsche-digitale-bibliothek.de/item/GF7KDOH4IOSJB74OD6EMDCJZTE4PDLHV>
- 普罗拉纪念项目 · 1982年迁驻记录：<https://denkmalprora.de/von-der-heimlichen-aufruestung-zur-friedlichen-revolution/block-v/nordlicher-abschnitt/fallschirmjager>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| B1000 ambulance | `b1000-ambulance` | 2 | 0 | 2 | 0 | 0 | 与母账一致 |
| IFA W50 | `ifa-w50` | 4 | 0 | 4 | 0 | 0 | 与母账一致 |
| Robur LO 2002 A | `robur-lo-2002-a` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| Robur signal | `robur-signal` | 2 | 0 | 2 | 0 | 0 | 与母账一致 |
| UAZ-469 | `uaz-469` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| W50 workshop | `w50-workshop` | 1 | 0 | 1 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`generic-mechanized-company`×1
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧牌装备口径：同期记录确认营级番号与驻区。营属保障车辆按同类轻步兵营推算，具体连级编制与个人携行装备待核。运输机、直升机由所属航空单位单独记账。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(3126, 680)` → 经纬度 `(13.570432, 54.439394)`；旧地名：吕根岛普罗拉（Prora）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：吕根岛普罗拉（Prora）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-40FJB-main` 锚定根节点 `WP-40FJB`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 6 个型号 / 27 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：驻普罗拉待命，归东德陆军司令部直属。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Gliederung der NVA-Land-SK in den 1980er Jahren (fmkp946)：<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf> — 东德NVA摩步师/装甲师团营结构对照
- Fire and Fury, East German TO&Es 1980-1989 v1.3：<https://www.fireandfury.com/orbats/modcweastgerman.pdf> — 东德团营连排与一BMP/两BTR团的估算拆分模板
- 4. Mot.-Schützendivision / 7. Panzerdivision (Wikipedia; ww2.dk; erfurt-web.de)：<https://de.wikipedia.org/wiki/4._Mot.-Sch%C3%BCtzendivision_(NVA)> — 核对1980年4MSD/7PD团号与驻区；与旧牌番号冲突时保留旧牌并记录
