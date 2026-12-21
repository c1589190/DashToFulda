# WP-4MSD · 东德第4摩步师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-4MSD`；别名：`WP-4MSD`, `4. MSD`, `4MSD`
- 阵营/国家/体制：`red` / GDR / `east-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 摩托化步兵师
- H+0 受令席：`red:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-4MSD]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/4MSD/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 14506（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120-PM-43 | `120-pm-43` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| 2S1 122mm | `2s1-122mm` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| Ammo truck | `ammo-truck` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| ATGM carrier | `atgm-carrier` | 9 | 0 | 9 | 0 | 9 | 旧账未细分9已按模板估算分配 |
| ATGM portable | `atgm-portable` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| BM-21 | `bm-21` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| BMP-1 | `bmp-1` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| BRDM-2 | `brdm-2` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| BTR-60 | `btr-60` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| Engineer truck | `engineer-truck` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Fuel tanker | `fuel-tanker` | 84 | 0 | 84 | 0 | 84 | 旧账未细分84已按模板估算分配 |
| 通信车 | `legacy-12696dcc85` | 42 | 0 | 42 | 0 | 42 | 旧账未细分42已按模板估算分配 |
| 反坦克炮牵引车 | `legacy-585a38d2f2` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Light utility | `light-utility` | 144 | 0 | 144 | 0 | 144 | 旧账未细分144已按模板估算分配 |
| Ambulance | `m113-ambulance` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Cargo truck | `m35-truck` | 660 | 0 | 660 | 0 | 660 | 旧账未细分660已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Mi-2 | `mi-2` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| Mi-8 | `mi-8` | 4 | 0 | 4 | 0 | 4 | 旧账未细分4已按模板估算分配 |
| MT-12 100mm | `mt-12-100mm` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| MTU bridge | `mtu-bridge` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| SA-6/SA-8 | `sa-6-sa-8` | 20 | 0 | 20 | 0 | 20 | 旧账未细分20已按模板估算分配 |
| SA-7 | `sa-7` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| SA-9 | `sa-9` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| T-55 | `t-55` | 187 | 0 | 187 | 0 | 187 | 旧账未细分187已按模板估算分配 |
| ZSU-23-4 | `zsu-23-4` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×4、`air-defence-battery`×12、`air-defence-regiment`×1、`anti-tank-battalion`×1、`anti-tank-company`×6、`artillery-battalion`×7、`artillery-battery`×21、`artillery-regiment`×1、`generic-mechanized-company`×33、`generic-tank-company`×18、`infantry-battalion`×1、`soviet-mr-battalion`×10、`soviet-mr-regiment`×3、`soviet-tank-battalion`×6、`soviet-tank-regiment`×1
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧牌装备口径：〔推算〕为整牌剧本估值，非1980年8月点验。步战车自带的发射架不是另一辆车；新增反坦克车辆为独立车体。

## 冲突与口径记录

- 旧牌下级写“第4、第5、第6摩步团”；公开NVA资料（Wikipedia/ww2.dk）记4MSD为MSR-22/23/24、PR-4，其中MSR-23为BMP-1团、MSR-22/24为BTR-60团。
- 按规范保留旧牌名称与ID，不把MSR-22/23/24直接改写成旧牌名；BMP-1与BTR-60按“一BMP团+两BTR团”估算分配给旧牌第4/5/6团，具体对应待核。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1990, 2820)` → 经纬度 `(10.546301, 50.804273)`；旧地名：埃尔福特以西（战前前出，驻埃尔福特）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：埃尔福特以西（战前前出，驻埃尔福特）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-4MSD-main` 锚定根节点 `WP-4MSD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 14506 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 26 个型号 / 1850 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：东德第3集团军，配合苏军第8近卫集团军进攻，掩护其北翼 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `"无"` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Gliederung der NVA-Land-SK in den 1980er Jahren (fmkp946)：<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf> — 东德NVA摩步师/装甲师团营结构对照
- Fire and Fury, East German TO&Es 1980-1989 v1.3：<https://www.fireandfury.com/orbats/modcweastgerman.pdf> — 东德团营连排与一BMP/两BTR团的估算拆分模板
- 4. Mot.-Schützendivision / 7. Panzerdivision (Wikipedia; ww2.dk; erfurt-web.de)：<https://de.wikipedia.org/wiki/4._Mot.-Sch%C3%BCtzendivision_(NVA)> — 核对1980年4MSD/7PD团号与驻区；与旧牌番号冲突时保留旧牌并记录
