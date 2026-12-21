# NATO-WGNAVAL · 西德海军航空师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-WGNAVAL`；别名：`NATO-WGNAVAL`, `WGNAVAL`, `西德海军航空师`
- 阵营/国家/体制：`blue` / FRG / `west-german-navy`
- 层级/兵种/类型：`division`（旧码 `师`） / `air` / 航空兵
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-WGNAVY 西德海军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-WGNAVAL]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/WGNAVAL/简介.md`
- 经历：`../北德兵牌/game_units/WGNAVAL/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/西德海军航空师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/西德海军航空师/数据.json`
- 德国联邦档案馆 BM 6，海军航空师名称、隶属和1980年改编：<https://portal.ehri-project.eu/units/de-002525-bm_6>
- 德国联邦档案馆 BM 24，第1、4联队沿革及第5联队同期档案目录：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_BM_24.xml>
- 《波罗的海入口的海上安全》附录M，转引1982年手册西德海航统计：<https://upload.wikimedia.org/wikipedia/commons/0/0d/The_maritime_security_of_the_Baltic_Approaches-_NATO_and_the_Warsaw_Pact_%28IA_maritimesecurity00gaud%29.pdf>
- 第2联队年表，1978—1981年：<http://www.rolfferch.de/F104G/Geschwaderchronik_MFG2.pdf>
- AirHistory，1980年6月2日第2联队RF-104G：<https://www.airhistory.net/airframe/126345>
- AirHistory，大西洋机队20架中5架改装：<https://www.airhistory.net/photo/544134>
- 航空安全网，1978年4月25日大西洋61+07注销：<https://aviation-safety.net/asndb/328882>
- AirHistory，海山猫接收年份：<https://www.airhistory.net/photo/97641/8312>
- 霍尔特瑙联队史，1972年引入Do 28，1975年海王接替搜救任务：<https://seeflieger.de/geschichte/geschichte1.php>
- 奥地利AIRPOWER，海军接收20架Do 28 D-2：<https://www.airpower.gv.at/dornier-do-28/?lang=en>
- 德国直升机博物馆，海王采购数：<https://www.hubschraubermuseum.de/index.php/de/?view=article&id=117&catid=14>
- 基尔机场，霍尔特瑙位置：<https://www.airport-kiel.de/files/Airport/Downloads/Airport%20Kiel%20-%20web%20DE.pdf>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Br.1150 MPA | `br-1150-mpa` | 14 | 0 | 14 | 0 | 0 | 与母账一致 |
| Br.1150 SIGINT | `br-1150-sigint` | 5 | 0 | 5 | 0 | 0 | 与母账一致 |
| Do 28 D-2 | `do-28-d-2` | 20 | 0 | 20 | 0 | 0 | 与母账一致 |
| F-104G | `f-104g` | 66 | 0 | 66 | 0 | 0 | 与母账一致 |
| RF-104G | `rf-104g` | 27 | 0 | 27 | 0 | 0 | 与母账一致 |
| Sea King Mk.41 | `sea-king-mk-41` | 21 | 0 | 21 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`air-defence-regiment`×1、`air-squadron-flights`×11、`air-wing-squadrons`×4、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×2、`artillery-battery`×6、`artillery-regiment`×1
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。
- 旧牌装备口径：四个海航联队共估153架，含93架星式、19架大西洋、20架联络机和21架搜救直升机。按1982年资料回推，专用教练机不列入开局库存。海军与空军同型飞机分账。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1881, 703)` → 经纬度 `(10.14409, 54.379589)`；旧地名：基尔－霍尔特瑙（Kiel-Holtenau）· 海军航空师代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：基尔－霍尔特瑙（Kiel-Holtenau）· 海军航空师代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-WGNAVAL-main` 锚定根节点 `NATO-WGNAVAL`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 6 个型号 / 153 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：第1、2联队合列海军喷气机，第3联队负责海上巡逻和侦察，第5联队承担搜救与联络。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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

- Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia：<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm> — 西德装甲掷弹兵营、坦克营、旅及师模板
