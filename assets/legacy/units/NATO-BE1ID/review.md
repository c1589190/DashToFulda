# NATO-BE1ID · 比利时第1步兵师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-BE1ID`；别名：`NATO-BE1ID`, `1 BE ID`, `比利时第1步兵师`, `BE1ID`, `1re Division d’Infanterie / 1ste Infanteriedivisie`
- 阵营/国家/体制：`blue` / BEL / `belgian-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 机械化步兵师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-BE1C 比利时第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-BE1ID]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/BE1ID/简介.md`
- 经历：`../北德兵牌/game_units/BE1ID/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/比利时第1步兵师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/比利时第1步兵师/数据.json`
- 韦尔维耶营区沿革：1978年师部回国、1979–81年交接：<https://abl-militaria.blog/2023/12/12/stembert-verviers-quartier-major-cogniaux/>
- 驻欧美军历史汇编：第1师1978年退驻韦尔维耶：<https://usarmygermany.com/Units/Ordnance/I_BE_Corps_Additional.htm>
- 布拉斯哈特营区史：第1旅回国、第18骑炮营转隶与换装：<https://www.het-kamp-van-brasschaat.be/MilSit_KampBrasschaat.html>
- 比军第2枪骑兵团友会沿革：1969年底换装豹1，1976年6月回国：<https://www.2-4l.be/2l-2/>
- 比军旧官网：第67战斗工兵连随第7旅于1978年回国：<https://web.archive.org/web/20040203135733/http://www.mil.be/armycomp/unit.asp?LAN=E&UNIT=G31667>
- 第1枪骑兵团沿革：1980年9月离开迪伦：<https://defencebelgium.com/2022/06/14/le-bataillon-1-3-lanciers-unite-dinfanterie-vers-un-retour-a-ses-origines-de-cavalerie/>
- 第1枪骑兵团沿革：1975年转第7旅：<https://fr.wikipedia.org/wiki?oldid=213618482&title=1er_r%C3%A9giment_de_lanciers_(Belgique)>
- 阿登猎兵团友会：第1营1978年迁回比利时：<https://www.fraternellechasseursardennais.be/onewebmedia/ChA250.pdf>
- 1985年JPRS转译，第9页：第1师驻韦尔维耶，约两旅，少量分驻西德：<https://permanent.fdlp.gov/gpo34297/1985-5-30-ADA355844.pdf#page=9>
- 1986年JPRS西欧报告，第9页：第1师退驻比利时造成部署困难与后备动员说明：<https://apps.dtic.mil/sti/tr/pdf/ADA371346.pdf#page=9>
- Relikte驻德比军，第9页：1989年时第12旅为动员梯队：<https://www.relikte.com/_basis/docs/bsd-fba-1.pdf#page=9>
- 北约档案：卢森堡轻步兵营分配给盟军机动部队：<https://archives.nato.int/uploads/r/nato-archives-online/4/1/4/41456767014def12bf01d756a708b08887750217be46a79366d8e74c485440ca/LOCOM_8134_ENG_PDP.pdf>
- 卢森堡军史与早期营编制人数：<https://www.globalsecurity.org/military/world/europe/lu-armee.htm>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 107mm M30 | `107mm-m30` | 16 | 0 | 16 | 0 | 0 | 与母账一致 |
| 81mm | `81mm` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| AA tractor | `aa-tractor` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| Ammo truck | `ammo-truck` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| AMX-13 VCI | `amx-13-vci` | 132 | 0 | 132 | 0 | 0 | 与母账一致 |
| AMX PC | `amx-pc` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| AVLB | `avlb-bridge` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| BE 40mm | `be-40mm` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| BE light GS | `be-light-gs` | 156 | 0 | 156 | 0 | 156 | 旧账未细分156已按模板估算分配 |
| BE truck GS | `be-truck-gs` | 360 | 0 | 360 | 0 | 360 | 旧账未细分360已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Fuel truck | `fuel-truck` | 42 | 0 | 42 | 0 | 42 | 旧账未细分42已按模板估算分配 |
| JPK 90 | `jpk-90` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| Leopard 1 BE | `leopard-1-be` | 80 | 0 | 80 | 0 | 0 | 与母账一致 |
| M108 BE | `m108-be` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| M75 | `m75` | 44 | 0 | 44 | 0 | 0 | 与母账一致 |
| Recovery vehicle | `m88-recovery` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| MILAN | `milan` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |

### 纯文字装备组（保留原文，不进入数值库存）

- 步战车：1980年8月尚无25mm AIFV-B，本师以AMX-13 VCI与M75履带输送车为主。

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`anti-tank-battalion`×1、`anti-tank-company`×5、`artillery-battalion`×3、`artillery-battery`×9、`generic-combined-arms-brigade`×2、`generic-infantry-battalion`×3、`generic-mechanized-company`×10、`generic-tank-battalion`×2、`generic-tank-company`×6
- 模板依据：Belgian 1980 organisation references (Fire and Fury Belgian TO&Es; 1980 brigade records)（http://www.fireandfury.com/orbats/modcwbelgian.pdf）
- 模板说明：比军1980年装甲/机步师营连排模板；单坦克营40辆、机步营44辆等采用旧账尺度。
- 旧账整牌推算口径：按本土两个常备旅及师属支援估算，只随师入场。不计动员预备或卢森堡营未核装备。不计军属猎豹和侦察团。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。装备栏为常备主力的开发编制估值（含机步营输送车、迫击炮、MILAN与旅属反坦克连JPK 90），不是1980年8月点验。到场前不计可用量；1980年尚无AIFV-B或M113A1-B，第1枪骑兵团只记一次，不从第16师及军直属部队复制。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：按本土两个常备旅及师属支援估算，只随师入场。不计动员预备或卢森堡营未核装备。不计军属猎豹和侦察团。
- 旧账说明：旧账说明条目：动员梯队 · 不随本次到场
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 预定时点/入场点：H+120，像素 `(1325, 2268)` → `(8.754768, 51.718114)`，西德帕德博恩（Paderborn） · 北德南翼后方入场点。
- 旧版 timedEntry：{"hour": 120, "x": 1325, "y": 2268, "loc": "西德帕德博恩（Paderborn） · 北德南翼后方入场点", "str": 80, "morale": "高", "task": "常备主力与剧本配属的卢森堡轻步兵营入场；尚未接敌或展开"}。
- 离图状态：未到达 · 余 120h（H+120）。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 20 个型号 / 1052 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待核；`task`：主力在比利时整备；第1枪骑兵团按剧本归建，卢森堡轻步兵营按剧本配属，两者随师到场 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": 120, "entryRemaining": 120, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 存在纯文字装备组，未计入数值库存：步战车: 1980年8月尚无25mm AIFV-B，本师以AMX-13 VCI与M75履带输送车为主。
- H+0 不在图或未到场；进入条件/入场时刻见 offMap 与 review.md
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, Belgian TO&Es; Belgian parliamentary record 1980：<http://www.fireandfury.com/orbats/modcwbelgian.pdf> — 比军1980年旅营连排模板与第16师两旅驻德结构
