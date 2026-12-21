# NATO-UK3AD · 英国第3装甲师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-UK3AD`；别名：`NATO-UK3AD`, `3 UK AD`
- 阵营/国家/体制：`blue` / GBR / `british-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 装甲师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-UK1C 英国第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-UK3AD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/UK3AD/简介.md`
- 经历：`../北德兵牌/game_units/UK3AD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/英国第3装甲师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/英国第3装甲师/数据.json`
- 英国议会，1980-07-14：四个装甲师、酋长与第九团计划：<https://api.parliament.uk/historic-hansard/written-answers/1980/jul/14/tank-procurement>
- 英国议会，1980-12-16：特遣队在次年1月1日恢复旅名：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor>
- 英国议会，1981-02-05：各师恢复后的旅番号与非固定配属：<https://api.parliament.uk/historic-hansard/written-answers/1981/feb/05/british-army-of-the-rhine>
- BAOR Locations：驻防与特遣队沿革：<https://baor-locations.org/history-of-baor-from-1949/>
- 英国议会，1978-03-07：米兰开始向BAOR配发：<https://api.parliament.uk/historic-hansard/written-answers/1978/mar/07/milan-anti-tank-weapon>
- 英国议会，1979-07-06：酋长轻封存为军团级信息：<https://api.parliament.uk/historic-hansard/written-answers/1979/jul/06/chieftain-tanks>
- 英国议会，1980-12-01：Crusader与Spearpoint的关系：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/01/crusader-exercise>
- Military Database：1980年9月Spearpoint参加单位和演习角色（次级）：<https://military-database.de/1980-spearpoint-datenblatt/#abh_posts>
- BAOR Locations：克尔贝克 St Sebastian Barracks：<https://baor-locations.org/home-3/locations/soest/st-sebastian-barracks/>
- BAOR Locations：Alanbrooke Barracks 与 Echo、侦察团驻防：<https://baor-locations.org/home-3/locations/paderborn/alanbrooke-barracks/>
- BAOR Locations：Barker Barracks 与第3皇家坦克团驻防：<https://baor-locations.org/home-3/locations/paderborn/barker-barracks/>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 16500（已知） | 见formation人员小计 | 第一梯队汇编估算值，非1980年8月历史点验 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Abbot | `abbot` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Ammo truck | `ammo-truck` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| AVLB | `avlb-bridge` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| Bedford 4t | `bedford-4t` | 480 | 0 | 480 | 0 | 480 | 旧账未细分480已按模板估算分配 |
| Blowpipe | `blowpipe` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Carl Gustav 84mm | `carl-gustav-84mm` | 27 | 0 | 27 | 0 | 27 | 旧账未细分27已按模板估算分配 |
| Chieftain | `chieftain` | 132 | 0 | 132 | 0 | 0 | 与母账一致 |
| CVR(T) recce | `cvr-t-recce` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Fuel truck | `fuel-truck` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| FV432 | `fv432` | 144 | 0 | 144 | 0 | 0 | 与母账一致 |
| FV432 CP | `fv432-cp` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| FV438 | `fv438` | 8 | 0 | 8 | 0 | 0 | 与母账一致 |
| Gazelle AH.1 | `gazelle-ah-1` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| L16 81mm | `l16-81mm` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Land Rover GS | `land-rover-gs` | 240 | 0 | 240 | 0 | 240 | 旧账未细分240已按模板估算分配 |
| M109 | `m109-howitzer` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| MILAN | `milan` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| Scout AH.1 | `scout-ah-1` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |

### 纯文字装备组（保留原文，不进入数值库存）

- 步战车：FV432 按输送车计；不把后来服役的 Warrior 武士步兵战车写入1980年。

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`artillery-battalion`×1、`artillery-battery`×3、`british-armoured-regiment`×5、`british-mechanised-battalion`×3、`generic-mechanized-company`×9、`generic-tank-company`×20
- 模板依据：British BAOR 1980 task-force organisation (Fire and Fury British TO&Es 1980-89; Hansard 1980-12-16)（https://www.fireandfury.com/orbats/modcwbritish.pdf）
- 模板说明：1980年英军装甲师特遣队/装甲团/机步营模板；1981年恢复旅名不倒填。
- 旧账整牌推算口径：按两支装甲团、三个机步营及师属支援估算。师属装甲指挥车不占机步营FV432名额；军属防空和航空不转入。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。装备数量是H+0开发测试值，不是1980年8月点验或可动量。不把占位团营硬分给特遣队；军属航空与封存储备不计入师账。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：按两支装甲团、三个机步营及师属支援估算。师属装甲指挥车不占机步营FV432名额；军属防空和航空不转入。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1099, 2388)` → 经纬度 `(8.156917, 51.502899)`；旧地名：默讷湖-克尔贝克（Möhnesee-Körbecke，索斯特以南；平时师部 · 开局师牌棋位）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：默讷湖-克尔贝克（Möhnesee-Körbecke，索斯特以南；平时师部 · 开局师牌棋位）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-UK3AD-main` 锚定根节点 `NATO-UK3AD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 16500 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 22 个型号 / 1475 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：英国第1军／莱茵军团 · 依各自平时驻地记录，未设定集结 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- 存在纯文字装备组，未计入数值库存：步战车: FV432 按输送车计；不把后来服役的 Warrior 武士步兵战车写入1980年。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5：<https://www.fireandfury.com/orbats/modcwbritish.pdf> — 1980年英军装甲师特遣队、装甲团与机步营模板
- Hansard, BAOR (16 December 1980)：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor> — 确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构
