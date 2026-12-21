# NATO-BE12IB · 比利时第12摩托化步兵旅 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-BE12IB`；别名：`NATO-BE12IB`, `BE12IB`, `比利时第12摩托化步兵旅`
- 阵营/国家/体制：`blue` / BEL / `belgian-army`
- 层级/兵种/类型：`brigade`（旧码 `X`） / `mechanizedInfantry` / 摩托化步兵旅
- H+0 受令席：`blue:hq`；旧 `homeRegion=hq`；上级：NATO-RESERVE 北约预备队 · 返德者
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-BE12IB]

## 原始出处与资料

- 入场时刻与依据：`../总预备队/返德者入场依据.md`
- 单位简介：`../北德兵牌/game_units/BE12IB/简介.md`
- 经历：`../北德兵牌/game_units/BE12IB/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/比利时第12摩托化步兵旅/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/比利时第12摩托化步兵旅/数据.json`
- 比利时1980年军队员额法，仅核全国口径：<https://www.ejustice.just.fgov.be/eli/loi/1979/12/27/1979122701/justel>
- 比利时众议院，1980年12月5日次年员额报告，比较1980年与1981年：<https://www.dekamer.be/digidoc/DPS/K2029/K20290293/K20290293.pdf>
- 比利时参议院，预备旅召回及第12旅器材老化问题：<https://www.senate.be/lexdocs/S0615/S06151508.pdf>
- 1985年JPRS汇编，驻德常备旅与本土预备旅：<https://permanent.fdlp.gov/gpo34297/1985-5-30-ADA355844.pdf#page=9>
- DTIC ADA371346，野战军编制、战时师属关系及旅部位置：<https://apps.dtic.mil/sti/tr/pdf/ADA371346.pdf>
- Relikte 比利时驻德部队后期序列，参照两预备旅条目与 COMRECCE：<https://www.relikte.com/_basis/docs/bsd-fba-1.pdf>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 105mm BE | `105mm-be` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| 107mm M30 | `107mm-m30` | 8 | 0 | 8 | 0 | 0 | 与母账一致 |
| BE ambulance | `be-ambulance` | 10 | 0 | 10 | 0 | 0 | 与母账一致 |
| BE ammo | `be-ammo` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| BE engineer | `be-engineer` | 8 | 0 | 8 | 0 | 0 | 与母账一致 |
| BE fuel | `be-fuel` | 8 | 0 | 8 | 0 | 0 | 与母账一致 |
| BE light GS | `be-light-gs` | 48 | 0 | 48 | 0 | 0 | 与母账一致 |
| BE recovery | `be-recovery` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| BE signal | `be-signal` | 8 | 0 | 8 | 0 | 0 | 与母账一致 |
| BE tractor | `be-tractor` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| BE troop truck | `be-troop-truck` | 88 | 0 | 88 | 0 | 0 | 与母账一致 |
| BE truck GS | `be-truck-gs` | 120 | 0 | 120 | 0 | 0 | 与母账一致 |
| JPK 90 | `jpk-90` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`artillery-battalion`×1、`artillery-battery`×3、`generic-infantry-battalion`×2、`generic-mechanized-company`×7
- 模板依据：Belgian 1980 organisation references (Fire and Fury Belgian TO&Es; 1980 brigade records)（http://www.fireandfury.com/orbats/modcwbelgian.pdf）
- 模板说明：比军1980年装甲/机步师营连排模板；单坦克营40辆、机步营44辆等采用旧账尺度。
- 旧牌装备口径：未查到1980年8月逐旅点验清单。数量均为动员编制〔推算〕，分项已包含在总账内。第1、7旅和卢森堡营仍归 BE1ID。第7旅第12线列营与第12旅番号不同。后期战时配属线索涉及第3枪骑兵团（3L），该团已在欧洲前进指挥部 UK1CSUP 记账，本牌不计其人员和装备。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 预定时点/入场点：H+192，像素 `(1470, 2407)` → `(9.15125, 51.490293)`，瓦尔堡（Warburg）。
- 旧版 timedEntry：{"hour": 192, "x": 1470, "y": 2407, "loc": "瓦尔堡（Warburg）", "str": 75, "morale": "高", "basis": "同为本土动员旅，按第二批接收，比第10旅晚一天。先后次序为剧本安排。"}。
- 离图状态：比利时本土 · 未到达。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 13 个型号 / 364 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：比利时第1军战时编入第1步兵师的预备旅，按两个摩托化步兵营和旅属支援分队估列。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": 192, "entryRemaining": 192, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
