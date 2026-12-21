# WP-EGAF · 东德空军第1防空师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-EGAF`；别名：`WP-EGAF`, `1. LVD`, `EGAF`
- 阵营/国家/体制：`red` / GDR / `east-german-air-force`
- 层级/兵种/类型：`division`（旧码 `XX`） / `airDefense` / 防空师
- H+0 受令席：`red:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-EGAF]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/EGAF/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 39000（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Engineer vehicle | `engineer-vehicle` | 29 | 0 | 29 | 0 | 29 | 旧账未细分29已按模板估算分配 |
| IFA W50 LA | `ifa-w50-la` | 384 | 0 | 384 | 0 | 384 | 旧账未细分384已按模板估算分配 |
| Ambulance | `m113-ambulance` | 19 | 0 | 19 | 0 | 19 | 旧账未细分19已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 19 | 0 | 19 | 0 | 19 | 旧账未细分19已按模板估算分配 |
| MiG-21MF | `mig-21mf` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| MiG-23BN | `mig-23bn` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| MiG-23MF | `mig-23mf` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| P-12/P-18 | `p-12-p-18` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |
| PRV-11 | `prv-11` | 8 | 0 | 8 | 0 | 8 | 旧账未细分8已按模板估算分配 |
| SA-2 | `sa-2` | 72 | 0 | 72 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 64 | 0 | 64 | 0 | 64 | 旧账未细分64已按模板估算分配 |
| Tatra 148 fuel | `tatra-148-fuel` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| UAZ-469 | `uaz-469` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| ZIL-131 missile transport | `zil-131-missile-transport` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×10、`air-defence-battery`×30、`air-defence-regiment`×3、`air-squadron-flights`×15、`air-wing-squadrons`×5
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧牌装备口径：138架沿用原剧本。地面装备按北德第3防空师样板推算，未查得1980年8月点验数。各分项共用整牌库存。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(3515, 2195)` → 经纬度 `(14.603499, 51.841909)`；旧地名：科特布斯（东德）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：科特布斯（东德）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-EGAF-main` 锚定根节点 `WP-EGAF`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 39000 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 14 个型号 / 1013 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：国土防空为主，配合第16航空集团军掩护华约进攻部队北翼 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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
