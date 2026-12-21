# NATO-USUKAIR · 美国驻英战术航空兵 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-USUKAIR`；别名：`NATO-USUKAIR`, `USUKAIR`, `美国驻英战术航空兵`
- 阵营/国家/体制：`blue` / USA / `us-air-force`
- 层级/兵种/类型：`battalion`（旧码 `航空群`） / `air` / 离图航空支援
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-USAFEUK 美国驻欧空军 · 英国
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-USUKAIR]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/USUKAIR/简介.md`
- 经历：`../北德兵牌/game_units/USUKAIR/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/美国驻英战术航空兵/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/美国驻英战术航空兵/数据.json`
- 美国空军第20联队沿革：<https://www.dafhistory.af.mil/Sandbox/Fact-Sheets/Display/Article/433641/20-fighter-wing-acc/>
- 美国空军博物馆 · 上黑福德第77中队：<https://www.nationalmuseum.af.mil/Upcoming/Photos/igphoto/2000544005/>
- 第48联队沿革：<https://www.dafhistory.af.mil/Sandbox/Fact-Sheets/Display/Article/433457/48-fighter-wing-usafe/>
- 1978至1980年莱肯希思第492中队及第48联队记录：<https://www.af.mil/About-Us/Biographies/Display/Article/105067/major-general-richard-bh-rick-lewis/>
- 第10联队沿革与1976年缩编：<https://www.usafa.af.mil/About-Us/Fact-Sheets/Article/428281/10th-air-base-wing/>
- 阿尔康伯里基地史 · 1987年改编：<https://www.501csw.usafe.af.mil/News/Article-Display/Article/437404/tri-base-history/>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| F-111E | `f-111e` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| F-111F | `f-111f` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| RF-4C | `rf-4c` | 18 | 18 | 0 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-squadron-flights`×6、`air-wing-squadrons`×2
- 模板依据：US Army 1980s TO&Es (Fire and Fury v2.7), FM 71-3 (1980), Army of Excellence histories（http://www.fireandfury.com/orbats/modcwus.pdf）
- 模板说明：美军1980年代装甲/机械化师、装甲骑兵团与营连排结构模板；3AD/8ID/11ACR 的旧账总数与公开研究冲突另记。
- 旧牌装备口径：仅列驻英机队的剧本份额。第81联队、驻荷第32中队和从美国本土增援的第366联队各有原账。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 离图状态：英国本土 · 离图待命。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 3 个型号 / 126 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：以英国本土为驻地，出动由裁判另行判定。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "离图待命", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
