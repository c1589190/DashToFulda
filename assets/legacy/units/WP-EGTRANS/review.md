# WP-EGTRANS · 东德联合运输航空兵 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-EGTRANS`；别名：`WP-EGTRANS`, `EGTRANS`, `东德联合运输航空兵`
- 阵营/国家/体制：`red` / GDR / `east-german-air-force`
- 层级/兵种/类型：`battalion`（旧码 `直属`） / `air` / 航空兵
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-LSKLV 东德空军／防空军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-EGTRANS]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/EGTRANS/简介.md`
- 经历：`../北德兵牌/game_units/EGTRANS/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/东德联合运输航空兵/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/东德联合运输航空兵/数据.json`
- 德国联邦档案馆 DVL 4-2，第34联队编制沿革、1980年统计卷及1981年交接目录：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVL_4-2.xml>
- 勃兰登堡州议会文件 2/1983，第18页布里斯特机场参考点：<https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w2/drs/ab_1900/1983.pdf#page=18>
- 勃兰登堡应用技术大学纪念文集，布里斯特直升机中队规模：<https://opus4.kobv.de/opus4-fhbrb/frontdoor/deliver/index/docId/10/file/Festschrift2007.pdf>
- Aviations Militaires，布里斯特驻地沿革及后期机型分布：<https://aviationsmilitaires.net/v3/kb/airfield/show/148/brandenburg-briest>
- 东德米-8机号与转隶记录：<http://hoegelbianca.net/flug/typen/ru/mil/mi-8-ddr.html>
- 东德米-4机号与退役记录：<http://hoegelbianca.net/flug/typen/ru/mil/mi-4-ddr.html>
- LUROKO，第24运输中队1980年与1982年年表：<http://www.luroko.de/ts24/chronik/chronik.html>
- LUROKO，第24运输中队机号与处置记录：<http://luroko.de/ts24/flugzeuge/flugzeuge.html>
- 新哈登贝格机场博物馆，第44运输联队史：<https://flugplatzmuseumneuhardenberg.de/fplm/tg444>
- Wings-Aviation，第44运输联队早期专机编制：<https://www.wings-aviation.ch/55-AirForce/GDR-East-Germany/4-Units/Transport/TG-44.htm>
- 东德图波列夫机队登记与移交日期：<http://hoegelbianca.net/flug/typen/ru/tupolew/tupolew-ddr.html>
- 东德伊尔-62机队登记与移交日期：<http://hoegelbianca.net/flug/typen/ru/iljushin/il-62-ddr.html>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| An-2 | `an-2` | 1 | 1 | 0 | 0 | 0 | 与母账一致 |
| Il-14 | `il-14` | 10 | 10 | 0 | 0 | 0 | 与母账一致 |
| Il-62M | `il-62m` | 2 | 0 | 2 | 0 | 0 | 与母账一致 |
| Mi-2 | `mi-2` | 14 | 2 | 12 | 0 | 0 | 与母账一致 |
| Mi-8PS | `mi-8ps` | 2 | 0 | 2 | 0 | 0 | 与母账一致 |
| Mi-8S | `mi-8s` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| Mi-8T | `mi-8t` | 22 | 0 | 22 | 0 | 0 | 与母账一致 |
| Tu-134A | `tu-134a` | 11 | 0 | 11 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-squadron-flights`×5、`air-wing-squadrons`×2
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧牌装备口径：第34直升机联队36架、第24运输中队13架、第44运输联队19架，共68架。第44联队全为专机，另两部的训练、航测及专用客舱机也不并入通用货运。北方边防司令部已列HG-54。本牌不计军属陆航及HS-64作战直升机。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 在图：棋盘像素 `(2709, 1861)` → 经纬度 `(12.457004, 52.437693)`；旧地名：勃兰登堡－布里斯特（Brandenburg-Briest）· 第34直升机联队代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：勃兰登堡－布里斯特（Brandenburg-Briest）· 第34直升机联队代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-EGTRANS-main` 锚定根节点 `WP-EGTRANS`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 8 个型号 / 68 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：分列东德空军／防空军所属的运输、训练、航测与政府专机勤务。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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
