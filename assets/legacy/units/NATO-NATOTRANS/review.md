# NATO-NATOTRANS · 北约联合运输航空兵 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-NATOTRANS`；别名：`NATO-NATOTRANS`, `NATOTRANS`, `北约联合运输航空兵`
- 阵营/国家/体制：`blue` / MULTI / `multinational`
- 层级/兵种/类型：`battalion`（旧码 `直属`） / `air` / 航空兵
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-AIRLIFT 北约联合空运（剧本编组）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-NATOTRANS]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/NATOTRANS/简介.md`
- 经历：`../北德兵牌/game_units/NATOTRANS/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/北约联合运输航空兵/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/北约联合运输航空兵/数据.json`
- 美空军历史资料，第435联队及1980年6月隶属调整：<https://www.dafhistory.af.mil/Sandbox/Fact-Sheets/Display/Article/433098/435-air-ground-operations-wing-usafe/>
- 美空军历史资料，第37中队沿革：<https://www.dafhistory.af.mil/About-Us/Fact-Sheets/Display/Article/432782/37-airlift-squadron/>
- AirHistory，1978年6月法兰克福第435联队C-130E：<https://www.airhistory.net/airframe/98194/382-4357>
- 德国联邦档案馆 BL 19，空运司令部下辖联队与驻地：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_BL_19.xml>
- 《Defensa》第35期，1981年3月，西德C-160D的三个联队与兼训职责：<https://www.defensa.com/s-500/el-transall-c-160>
- 德国联邦国防军第62联队馆藏介绍，1978年起驻文斯托夫：<https://zms.bundeswehr.de/de/zmsbw-kanal-forschung-und-bildung/museums-und-sammlungsverbund-der-bundeswehr/militaergeschichtliche-sammlung-lufttransportgeschwader-62-5495678>
- 《Scramble》第47期，1983年4月，Rhein Main机号表，估算参考：<https://scramble.nl/component/archive/?task=magazine.downloadFile&id=486&fileName=U2NyYW1ibGUgNDcgYXByODMucGRm>
- 《Vojenské rozhledy》1987年第1期，西德运输联队中队数与规模，估算参考：<https://vojenskerozhledy.cz/contents/vor/1987/01.pdf>
- Mapcarta，文斯托夫驻地位置：<https://mapcarta.com/de/18758968>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| C-130E | `c-130e` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| C-160D | `c-160d` | 56 | 0 | 56 | 0 | 0 | 与母账一致 |
| C-9A | `c-9a` | 4 | 0 | 4 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-squadron-flights`×8、`air-wing-squadrons`×3
- 模板依据：Generic 1980 NATO/Warsaw Pact battalion/company/platoon template
- 模板说明：仅用于旧账只到整牌/营级时的估算细分；不替代具体番号与当月点验。
- 旧牌装备口径：估列74架运输机和4架医疗后送机，共78架。只计第435联队常驻运输、医疗中队和西德第62、63联队。丹麦第721中队仍在欧罗巴联合空域联队，海军联络机与其他盟军航空牌均不重复计入。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1586, 1839)` → 经纬度 `(9.429539, 52.454511)`；旧地名：文斯托夫（Wunstorf）· 西德第62运输联队代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：文斯托夫（Wunstorf）· 西德第62运输联队代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-NATOTRANS-main` 锚定根节点 `NATO-NATOTRANS`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 3 个型号 / 78 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：美军第435战术空运联队与西德第62、63运输联队合列，普通运输与医疗后送分账。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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

- FM 100-2-3 The Soviet Army: Troops, Organization and Equipment：<https://irp.fas.org/doddir/army/fm100-2-3.pdf> — 1980年代苏军坦克师/摩步师团营连排结构与装备口径对照
- CIA, Organizational Changes in Soviet Tank and Motorized Rifle Divisions (1975-80)：<https://www.cia.gov/readingroom/docs/DOC_0000969829.pdf> — 1975-80年苏军师团编制调整的年份边界，避免把后期满编表倒填到1980年8月
- Fire and Fury, Soviet TO&Es 1980-89 v1.9：<https://www.fireandfury.com/orbats/modcwsov.pdf> — 用于核对1980年代苏军师、团、营、连、排的层级模板
- Gliederung der NVA-Land-SK in den 1980er Jahren (fmkp946)：<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf> — 东德NVA摩步师/装甲师团营结构对照
- Fire and Fury, East German TO&Es 1980-1989 v1.3：<https://www.fireandfury.com/orbats/modcweastgerman.pdf> — 东德团营连排与一BMP/两BTR团的估算拆分模板
- 4. Mot.-Schützendivision / 7. Panzerdivision (Wikipedia; ww2.dk; erfurt-web.de)：<https://de.wikipedia.org/wiki/4._Mot.-Sch%C3%BCtzendivision_(NVA)> — 核对1980年4MSD/7PD团号与驻区；与旧牌番号冲突时保留旧牌并记录
- Fire and Fury, USA 1980s TO&Es v2.7：<http://www.fireandfury.com/orbats/modcwus.pdf> — 美军装甲/机械化师、装甲骑兵团、营连排模板
- US Army, The Army of Excellence: The Development of the 1980s Army：<https://history.army.mil/portals/143/Images/Publications/catalog/69-4-1.pdf> — 区分1980年ROAD编制与1982年后Division 86/AOE编制
- USAREUR Units — 11th Armored Cavalry Regiment / 2nd Armored Cavalry Regiment：<https://usarmygermany.com/Units/ArmoredCav/USAREUR_11thACR.htm> — 核对装甲骑兵中队、团部与驻德沿革；与旧牌123辆/41辆中队口径冲突另记
- 11th ACR Squadron Tank Transition (eaglehorse.org)：<https://www.eaglehorse.org/home_station/hidden_stories/80s/tanks_1980s/tanks_1980s.htm> — 1978年1/2中队换装36辆M60A1的旁证，说明1980年8月实有不完全等于旧牌总数
- Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia：<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm> — 西德装甲掷弹兵营、坦克营、旅及师模板
- Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5：<https://www.fireandfury.com/orbats/modcwbritish.pdf> — 1980年英军装甲师特遣队、装甲团与机步营模板
- Hansard, BAOR (16 December 1980)：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor> — 确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构
- Fire and Fury, Belgian TO&Es; Belgian parliamentary record 1980：<http://www.fireandfury.com/orbats/modcwbelgian.pdf> — 比军1980年旅营连排模板与第16师两旅驻德结构
- ORBAT85, Royal Netherlands Army 1978-80 organisation：<https://www.orbat85.nl/reference/unit-organisation-and-equipment.html> — 荷军第4师、第1军及旅营连排模板
- 多国/合成编组按各组成国模板参考；详见旧账史料核对与本目录已列来源。
