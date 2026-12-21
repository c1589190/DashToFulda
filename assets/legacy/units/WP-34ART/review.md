# WP-34ART · 苏军第34炮兵师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-34ART`；别名：`WP-34ART`, `苏第34炮兵师`
- 阵营/国家/体制：`red` / USSR / `soviet-army`
- 层级/兵种/类型：`armyGroup`（旧码 `XX`） / `artillery` / 方面军直属炮兵师
- H+0 受令席：`red:hq`；旧 `homeRegion=hq`；上级：— 驻德苏军集群直属
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-34ART]

## 原始出处与资料

- 旧版H+0统一账 `game_units/_war_state.js`（单位字段、装备组、subunits）；未发现单独单位文档条目。

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 2S3 | `2s3` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| 9P140（BM-27） | `9p140-bm-27` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| ATZ-5-375 | `atz-5-375` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| BM-21 | `bm-21` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| BTR-60PU | `btr-60pu` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| D-20 | `d-20` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| KrAZ-255B | `kraz-255b` | 144 | 0 | 144 | 0 | 144 | 旧账未细分144已按模板估算分配 |
| M-46 | `m-46` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| MTP-AT | `mtp-at` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| R-142N | `r-142n` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| UAZ-452A | `uaz-452a` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| UAZ-469 | `uaz-469` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| ZIL-131 Ammo | `zil-131-ammo` | 144 | 0 | 144 | 0 | 144 | 旧账未细分144已按模板估算分配 |
| ZIL-131 Engineer | `zil-131-engineer` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| ZIL-131／Ural-375D | `zil-131-ural-375d` | 360 | 0 | 360 | 0 | 360 | 旧账未细分360已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`artillery-battalion`×16、`artillery-battery`×48、`artillery-regiment`×4、`generic-mechanized-company`×3、`soviet-mr-battalion`×1
- 模板依据：FM 100-2-3 The Soviet Army: Troops, Organization and Equipment; CIA DOC_0000969829; Fire and Fury Soviet TO&Es 1980-89（https://irp.fas.org/doddir/army/fm100-2-3.pdf）
- 模板说明：1980年代苏军坦克师/摩步师团营连排结构与本文采用的分项权重；不是1980年8月逐师点验表。
- 旧牌装备口径：四旅1980年编制合计216门身管火炮和72辆火箭炮。牵引和运输车辆另估。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 在图：棋盘像素 `(2949, 1884)` → 经纬度 `(13.101336, 52.394889)`；旧地名：波茨坦（Potsdam）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：波茨坦（Potsdam）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-34ART-main` 锚定根节点 `WP-34ART`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 15 个型号 / 1188 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 92 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：—；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：—；`task`：总指挥部直辖 · 暂未划归战线 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `"参照北德苏军常备部队，开局整备取92%作为剧本估值。"` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=None`；`lossLast=None`；`lossTotal=None`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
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
