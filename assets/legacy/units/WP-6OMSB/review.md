# WP-6OMSB · 苏军第6独立摩步旅 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-6OMSB`；别名：`WP-6OMSB`, `6OMSB`, `苏第6独立摩步旅`
- 阵营/国家/体制：`red` / USSR / `soviet-army`
- 层级/兵种/类型：`brigade`（旧码 `X`） / `mechanizedInfantry` / 独立摩步旅
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-20GA 苏军第20近卫集团军（柏林方向）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-6OMSB]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/6OMSB/简介.md`
- 经历：`../北德兵牌/game_units/6OMSB/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/苏军第6独立摩步旅/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/苏军第6独立摩步旅/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120-PM-43 | `120-pm-43` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| 9K111 | `9k111` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Ammo truck | `ammo-truck` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| B1000 guard | `b1000-guard` | 4 | 0 | 4 | 0 | 0 | 与母账一致 |
| BRDM-2 | `brdm-2` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| BTR-60PB | `btr-60pb` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Fuel truck | `fuel-truck` | 28 | 0 | 28 | 0 | 28 | 旧账未细分28已按模板估算分配 |
| Light utility | `light-utility` | 42 | 0 | 42 | 0 | 42 | 旧账未细分42已按模板估算分配 |
| Ambulance | `m113-ambulance` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Cargo truck | `m35-truck` | 210 | 0 | 210 | 0 | 210 | 旧账未细分210已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 9 | 0 | 9 | 0 | 9 | 旧账未细分9已按模板估算分配 |
| MTU-20 | `mtu-20` | 3 | 0 | 3 | 0 | 3 | 旧账未细分3已按模板估算分配 |
| P3 guard | `p3-guard` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| SA-7 | `sa-7` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Signal truck | `signal-truck` | 15 | 0 | 15 | 0 | 15 | 旧账未细分15已按模板估算分配 |
| T-55 | `t-55` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| W50 guard | `w50-guard` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| ZSU-23-4 | `zsu-23-4` | 4 | 0 | 4 | 0 | 4 | 旧账未细分4已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`anti-tank-company`×1、`artillery-battalion`×1、`artillery-battery`×3、`generic-mechanized-company`×21、`generic-tank-company`×12、`infantry-battalion`×1、`soviet-mr-battalion`×6、`soviet-mr-regiment`×1、`soviet-tank-battalion`×4
- 模板依据：FM 100-2-3 The Soviet Army: Troops, Organization and Equipment; CIA DOC_0000969829; Fire and Fury Soviet TO&Es 1980-89（https://irp.fas.org/doddir/army/fm100-2-3.pdf）
- 模板说明：1980年代苏军坦克师/摩步师团营连排结构与本文采用的分项权重；不是1980年8月逐师点验表。
- 旧牌装备口径：苏军原有装备保留。配属东德柏林警卫团单列随行保障车辆，数量按团级规模推算。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(3106, 1837)` → 经纬度 `(13.523121, 52.47124)`；旧地名：柏林－卡尔斯霍斯特（Berlin-Karlshorst）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：柏林－卡尔斯霍斯特（Berlin-Karlshorst）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-6OMSB-main` 锚定根节点 `WP-6OMSB`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 19 个型号 / 687 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 92 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：柏林方向驻地守备，接收东德柏林警卫团。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 92, "nominal": 92, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
