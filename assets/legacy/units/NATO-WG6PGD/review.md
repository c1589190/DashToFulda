# NATO-WG6PGD · 西德第6装甲掷弹兵师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-WG6PGD`；别名：`NATO-WG6PGD`, `WG6PGD`, `西德第6装掷师`
- 阵营/国家/体制：`blue` / FRG / `west-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 装甲掷弹兵师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-LANDJUT 德丹联合军（战时编组）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-WG6PGD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/WG6PGD/简介.md`
- 经历：`../北德兵牌/game_units/WG6PGD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/西德第6装甲掷弹兵师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/西德第6装甲掷弹兵师/数据.json`
- 德国联邦档案馆BH 8-6，第6师沿革：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_BH_8-6.xml>
- 德国联邦档案馆BH 9-18，第18装甲旅：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_BH_9-18.xml>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm | `120mm` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Biber | `biber` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| BPz 2 | `bpz-2` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| BW ambulance | `bw-ambulance` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| BW ammo | `bw-ammo` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| BW engineer | `bw-engineer` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| BW fuel | `bw-fuel` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| BW radio | `bw-radio` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| BW recovery | `bw-recovery` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| BW truck | `bw-truck` | 720 | 0 | 720 | 0 | 720 | 旧账未细分720已按模板估算分配 |
| Gepard | `gepard` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Iltis | `iltis` | 300 | 0 | 300 | 0 | 300 | 旧账未细分300已按模板估算分配 |
| Kanonenjagdpanzer | `kanonenjagdpanzer` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| LARS 1 | `lars-1` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |
| Leopard 1 | `leopard-1` | 216 | 0 | 216 | 0 | 0 | 与母账一致 |
| Luchs | `luchs` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| M109G | `m109g` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| M113 | `m113-apc` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| Marder | `marder` | 180 | 0 | 180 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×4、`air-defence-battery`×12、`air-defence-regiment`×1、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×4、`artillery-battery`×17、`artillery-regiment`×1、`bundeswehr-brigade-hs4`×3、`bundeswehr-panzerbataillon`×4、`bundeswehr-panzergrenadierbataillon`×5、`generic-mechanized-company`×15、`generic-tank-company`×12
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。
- 旧牌装备口径：以第16、第17装甲掷弹兵旅和第18装甲旅为基础。装备规模参照游戏第11装甲掷弹兵师与同期西德旧编。坦克按四个54辆营、步战车按五个36辆营、旅炮兵按每旅18门估算。保障车按整师估列。国土防卫第51旅单列于其他编制范围。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账说明条目：军籍与战时编组
- 旧账说明：旧账说明条目：军籍与战时编组 · 西德第1军／德丹联合军（LANDJUT）

## 部署与入场条件

- H+0 在图：棋盘像素 `(1819, 886)` → 经纬度 `(9.990089, 54.069348)`；旧地名：新明斯特（Neumünster）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：新明斯特（Neumünster）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-WG6PGD-main` 锚定根节点 `NATO-WG6PGD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 19 个型号 / 2002 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 65 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：西德第1军的北翼机步师，战时编入德丹联合军。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 65, "ready": 0, "full": 96, "orderedHour": null}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
