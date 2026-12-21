# WP-25TD · 苏军第25坦克师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-25TD`；别名：`WP-25TD`, `25TD`, `苏第25坦克师`
- 阵营/国家/体制：`red` / USSR / `soviet-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 坦克师
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-2GTA 苏军第2近卫坦克集团军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-25TD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/25TD/简介.md`
- 经历：`../北德兵牌/game_units/25TD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/苏军第25坦克师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/苏军第25坦克师/数据.json`
- Holm：该师的1980年编制和1979年装备栏：<https://ww2.dk/new/army/td/25td.htm>
- Holm：所属集团军1980年栏（与师页为同一汇编）：<https://ww2.dk/new/army/armies/2gvta.htm>
- Hryciuk：换装与两份不同时期的驻德序列：<https://wbh.wp.mil.pl/c/pages/atts/2025/10/b2.7.Grzegorz_Hryciuk_A_my_stoimy_tu_z_misja.pdf>
- 驻德苏军逐年编制中文汇编，见1980–81年栏（辅助旁证）：<http://warsawto.org/bbs/simple/index.php?t47156.html>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120-PM-43 | `120-pm-43` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| 2S1 | `2s1` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| 2S3 | `2s3` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| 9K111 | `9k111` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| AGS-17 | `ags-17` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Ammo truck | `ammo-truck` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| BM-21 | `bm-21` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| BMP-1 | `bmp-1` | 204 | 0 | 204 | 0 | 0 | 与母账一致 |
| BRDM-2 | `brdm-2` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| BTR-60 | `btr-60` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| D-30 | `d-30` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| Engineer vehicle | `engineer-vehicle` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Fuel truck | `fuel-truck` | 108 | 0 | 108 | 0 | 108 | 旧账未细分108已按模板估算分配 |
| Heavy tractor | `heavy-tractor` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Ambulance | `m113-ambulance` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| MTU class | `mtu-class` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| SA-6 | `sa-6` | 20 | 0 | 20 | 0 | 0 | 与母账一致 |
| SA-9/13 mixed | `sa-9-13-mixed` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |
| Signal truck | `signal-truck` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| Soviet MBT est | `soviet-mbt-est` | 31 | 0 | 31 | 0 | 31 | 旧账未细分31已按模板估算分配 |
| T-64 | `t-64` | 282 | 0 | 282 | 0 | 0 | 与母账一致 |
| UAZ GS | `uaz-gs` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| ZIL/Ural GS | `zil-ural-gs` | 660 | 0 | 660 | 0 | 660 | 旧账未细分660已按模板估算分配 |
| ZSU-23-4 | `zsu-23-4` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |

### 纯文字装备组（保留原文，不进入数值库存）

- 车载反坦克武器：9M14 婴儿：BMP-1 车载，发射架随车，不另计；实装分型及弹药未估。

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×4、`air-defence-battery`×12、`air-defence-regiment`×1、`anti-tank-company`×1、`artillery-battalion`×5、`artillery-battery`×15、`artillery-regiment`×1、`generic-mechanized-company`×21、`generic-tank-company`×30、`infantry-battalion`×1、`soviet-mr-battalion`×6、`soviet-mr-regiment`×1、`soviet-tank-battalion`×10、`soviet-tank-regiment`×3
- 模板依据：FM 100-2-3 The Soviet Army: Troops, Organization and Equipment; CIA DOC_0000969829; Fire and Fury Soviet TO&Es 1980-89（https://irp.fas.org/doddir/army/fm100-2-3.pdf）
- 模板说明：1980年代苏军坦克师/摩步师团营连排结构与本文采用的分项权重；不是1980年8月逐师点验表。
- 旧账整牌推算口径：按三坦克团、一摩步团和师直属的整师规模推算；已有防空、火炮和牵引装备仅补差额。按同型师313辆减已列282辆补差。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。数字是开发测试值，不是1980年8月点验或可动量。步战车／装甲输送车为代表型号；只按已有线索保留特定团的2S1、SA-9。便携发射器与车载武器分开，AGS-17及其他缺额仅在整师层面推算。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：按三坦克团、一摩步团和师直属的整师规模推算；已有防空、火炮和牵引装备仅补差额。按同型师313辆减已列282辆补差。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(3047, 1494)` → 经纬度 `(13.36676, 53.0575)`；旧地名：福格尔桑（Vogelsang） · 平时师部代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：福格尔桑（Vogelsang） · 平时师部代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-25TD-main` 锚定根节点 `WP-25TD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 25 个型号 / 1913 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 92 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：按平时驻地记录；未设定战时展开 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 92, "nominal": 92, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 存在纯文字装备组，未计入数值库存：车载反坦克武器: 9M14 婴儿：BMP-1 车载，发射架随车，不另计；实装分型及弹药未估。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- FM 100-2-3 The Soviet Army: Troops, Organization and Equipment：<https://irp.fas.org/doddir/army/fm100-2-3.pdf> — 1980年代苏军坦克师/摩步师团营连排结构与装备口径对照
- CIA, Organizational Changes in Soviet Tank and Motorized Rifle Divisions (1975-80)：<https://www.cia.gov/readingroom/docs/DOC_0000969829.pdf> — 1975-80年苏军师团编制调整的年份边界，避免把后期满编表倒填到1980年8月
- Fire and Fury, Soviet TO&Es 1980-89 v1.9：<https://www.fireandfury.com/orbats/modcwsov.pdf> — 用于核对1980年代苏军师、团、营、连、排的层级模板
