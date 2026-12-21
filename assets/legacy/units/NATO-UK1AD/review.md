# NATO-UK1AD · 英国第1装甲师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-UK1AD`；别名：`NATO-UK1AD`, `1 UK AD`, `UK1AD`
- 阵营/国家/体制：`blue` / GBR / `british-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 装甲师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-UK1C 英国第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-UK1AD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/UK1AD/简介.md`
- 经历：`../北德兵牌/game_units/UK1AD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/英国第1装甲师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/英国第1装甲师/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Abbot | `abbot` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Ammo truck | `ammo-truck` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| AVLB | `avlb-bridge` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| Bedford 4t | `bedford-4t` | 480 | 0 | 480 | 0 | 480 | 旧账未细分480已按模板估算分配 |
| Blowpipe | `blowpipe` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Carl Gustav 84mm | `carl-gustav-84mm` | 27 | 0 | 27 | 0 | 27 | 旧账未细分27已按模板估算分配 |
| Chieftain | `chieftain` | 148 | 0 | 148 | 0 | 0 | 与母账一致 |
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

- 步战车：本测试编成不配独立步战车；FV432 按输送车计，不提前列 Warrior 武士步兵战车。

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`air-squadron-flights`×1、`artillery-battalion`×1、`artillery-battery`×3、`british-armoured-regiment`×5、`british-mechanised-battalion`×3、`generic-mechanized-company`×9、`generic-tank-company`×20
- 模板依据：British BAOR 1980 task-force organisation (Fire and Fury British TO&Es 1980-89; Hansard 1980-12-16)（https://www.fireandfury.com/orbats/modcwbritish.pdf）
- 模板说明：1980年英军装甲师特遣队/装甲团/机步营模板；1981年恢复旅名不倒填。
- 旧账整牌推算口径：按两支装甲团、三个机步营及师属支援估算。师属装甲指挥车不占机步营FV432名额；军属防空和航空不转入。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。下列师属数字为 H+0 开发测试值，不是1980年8月实有点验数或可动量。反坦克导弹栏按发射器／车辆计，不把弹药和载车混算。 Alpha／Bravo 配属未核，分项暂按占位团营。

## 冲突与口径记录

- 旧牌把装甲团A/B作为占位各74辆Chieftain、机步营1–3各48辆FV432；公开英国议会/研究资料只支持1980年8月两特遣队框架，未给出各团营确切番号与实有数。
- 203毫米牵引重炮、师属防空/工兵清单在旧牌中空项，本表按BAOR装甲师模板补列估算并保留待核。
- 旧账说明：旧账整牌估算条目：按两支装甲团、三个机步营及师属支援估算。师属装甲指挥车不占机步营FV432名额；军属防空和航空不转入。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1521, 1559)` → 经纬度 `(9.232613, 52.922989)`；旧地名：费尔登（Verden an der Aller；平时师部 · 开局师牌棋位）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：费尔登（Verden an der Aller；平时师部 · 开局师牌棋位）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-UK1AD-main` 锚定根节点 `NATO-UK1AD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 22 个型号 / 1491 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：按平时驻区记录，未设定集结或前出 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 存在纯文字装备组，未计入数值库存：步战车: 本测试编成不配独立步战车；FV432 按输送车计，不提前列 Warrior 武士步兵战车。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5：<https://www.fireandfury.com/orbats/modcwbritish.pdf> — 1980年英军装甲师特遣队、装甲团与机步营模板
- Hansard, BAOR (16 December 1980)：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor> — 确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构
