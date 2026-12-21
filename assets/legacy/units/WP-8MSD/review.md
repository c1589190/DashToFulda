# WP-8MSD · 东德第8摩步师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-8MSD`；别名：`WP-8MSD`, `8. MSD`, `东德第8摩步师`, `8MSD`
- 阵营/国家/体制：`red` / GDR / `east-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 摩托化步兵师
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-5A 东德第5集团军（平时第5军区）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-8MSD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/8MSD/简介.md`
- 经历：`../北德兵牌/game_units/8MSD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/东德第8摩步师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/东德第8摩步师/数据.json`
- 德国联邦档案馆 DVH 21：师部及所属部队：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_21.xml>
- DVH 22-3：第29摩步团沿革：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_22-3.xml>
- 普罗拉地方史：第29团1980年迁出：<https://denkmalprora.de/von-der-heimlichen-aufruestung-zur-friedlichen-revolution/block-ii/motorisiertes-schutzenregiment-msr-29>
- 第8师分驻记录（回忆资料旁证）：<https://pocketbook.de/en/downloadable/download/sample/sample_id/4751104/?bookId=ODQwMDUyNA==>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120-PM-43 | `120-pm-43` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| Ammo truck | `ammo-truck` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| AT gun 100 | `at-gun-100` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| AT tractor | `at-tractor` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| ATGM portable | `atgm-portable` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| BM-21 | `bm-21` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| BMP-1 | `bmp-1` | 90 | 0 | 90 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| BRDM-2 | `brdm-2` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| BRDM AT | `brdm-at` | 9 | 0 | 9 | 0 | 9 | 旧账未细分9已按模板估算分配 |
| BTR-60 | `btr-60` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| Divisional howitzer | `divisional-howitzer` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| Divisional SAM | `divisional-sam` | 20 | 0 | 20 | 0 | 20 | 旧账未细分20已按模板估算分配 |
| Divisional SSM | `divisional-ssm` | 4 | 0 | 4 | 0 | 4 | 旧账未细分4已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Fuel truck | `fuel-truck` | 84 | 0 | 84 | 0 | 84 | 旧账未细分84已按模板估算分配 |
| Gun tractor | `gun-tractor` | 54 | 0 | 54 | 0 | 54 | 旧账未细分54已按模板估算分配 |
| IFA W50 GS | `ifa-w50-gs` | 660 | 0 | 660 | 0 | 660 | 旧账未细分660已按模板估算分配 |
| Ambulance | `m113-ambulance` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| MTU class | `mtu-class` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| SA-7 | `sa-7` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |
| SA-9 | `sa-9` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Signal truck | `signal-truck` | 42 | 0 | 42 | 0 | 42 | 旧账未细分42已按模板估算分配 |
| T-55 | `t-55` | 187 | 0 | 187 | 0 | 187 | 旧账未细分187已按模板估算分配 |
| UAZ GS | `uaz-gs` | 144 | 0 | 144 | 0 | 144 | 旧账未细分144已按模板估算分配 |
| ZSU-23-4 | `zsu-23-4` | 16 | 0 | 16 | 0 | 16 | 旧账未细分16已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×4、`air-defence-battery`×12、`air-defence-regiment`×1、`anti-tank-battalion`×2、`anti-tank-company`×9、`artillery-battalion`×8、`artillery-battery`×24、`artillery-regiment`×1、`generic-mechanized-company`×39、`generic-tank-company`×18、`infantry-battalion`×2、`soviet-mr-battalion`×11、`soviet-mr-regiment`×3、`soviet-tank-battalion`×6、`soviet-tank-regiment`×1
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧账整牌推算口径：参照富尔达东德第4、第11摩步师的整师规模。师炮兵按牵引式估算，师属与军属分别列账。
- 旧牌装备口径：整牌装备标〔推算〕，不是1980年8月实有量。牵引车及专用车辆不计入通用卡车，车载架不再另计。不含军区直属装备和外部航空支援。

## 冲突与口径记录

- 旧牌子项为第27/28/29摩步团、第8坦克团等；公开档案与地方史确认师部什未林，第29团1980年移防普罗拉/哈格诺。
- 旧牌到货/驻区说明较略，本表保留旧牌名称，BMP/BTR按NVA同类师一BMP+两BTR结构估算，团番号与当月驻区待核。
- 旧账说明：旧账整牌估算条目：参照富尔达东德第4、第11摩步师的整师规模。师炮兵按牵引式估算，师属与军属分别列账。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(2308, 1130)` → 经纬度 `(11.348595, 53.674877)`；旧地名：什未林（Schwerin） · 平时师部代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：什未林（Schwerin） · 平时师部代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-8MSD-main` 锚定根节点 `WP-8MSD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 26 个型号 / 1898 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：各部按平时驻区记录，尚未指定战时任务。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Gliederung der NVA-Land-SK in den 1980er Jahren (fmkp946)：<https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf> — 东德NVA摩步师/装甲师团营结构对照
- Fire and Fury, East German TO&Es 1980-1989 v1.3：<https://www.fireandfury.com/orbats/modcweastgerman.pdf> — 东德团营连排与一BMP/两BTR团的估算拆分模板
- 4. Mot.-Schützendivision / 7. Panzerdivision (Wikipedia; ww2.dk; erfurt-web.de)：<https://de.wikipedia.org/wiki/4._Mot.-Sch%C3%BCtzendivision_(NVA)> — 核对1980年4MSD/7PD团号与驻区；与旧牌番号冲突时保留旧牌并记录
