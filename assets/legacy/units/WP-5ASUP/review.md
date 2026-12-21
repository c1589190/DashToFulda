# WP-5ASUP · 东德第5集团军直属群 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`WP-5ASUP`；别名：`WP-5ASUP`, `5. Armee`, `东德第5集直属`, `5ASUP`
- 阵营/国家/体制：`red` / GDR / `east-german-army`
- 层级/兵种/类型：`army`（旧码 `XXXX`） / `support` / 集团军直属支援群
- H+0 受令席：`red:northag`；旧 `homeRegion=northag`；上级：WP-5A 东德第5集团军（平时第5军区）
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[WP-5ASUP]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/5ASUP/简介.md`
- 经历：`../北德兵牌/game_units/5ASUP/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/东德第5集团军直属群/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/东德第5集团军直属群/数据.json`
- 第5军区与战时番号概览（晚期名单不直接套用）：<https://de.wikipedia.org/wiki/Milit%C3%A4rbezirk_V>
- 德国联邦档案馆 DVH 18-1：第5导弹旅沿革：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_18-1.xml>
- DVH 18-2：第5炮兵团：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_18-2.xml>
- DVH 18-3：第5防空导弹团及1979/80年度编年目录：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_18-3.xml>
- DVH 18-17：第5反坦克营：<https://open-data.bundesarchiv.de/ddb-bestand/DE-1958_DVH_18-17.xml>
- 第5通信团档案目录：<https://www.deutsche-digitale-bibliothek.de/item/WJDQAG4OFCRLND2HFY6TMBSUNKCMOJGA>
- 第5工兵营改编沿革：<https://www.deutsche-digitale-bibliothek.de/item/5P32AFHZQDY3IY644GZMU66JAQOYNMLS>
- DVH 18-12：直升机部队转隶、改名时间：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_DVH_18-12.xml>
- DVH 18-5：第5舟桥团：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_DVH_18-5.xml>
- DVH 18-14：第5防化营：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_DVH_18-14.xml>
- DVH 18-7：第5无线电中继及线路建设营：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_DVH_18-7.xml>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Ammo truck | `ammo-truck` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Armoured CP | `armoured-cp` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| ARS-14 | `ars-14` | 12 | 12 | 0 | 0 | 0 | 与母账一致 |
| AT gun 100 | `at-gun-100` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| AT tractor | `at-tractor` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| BRDM AT | `brdm-at` | 9 | 0 | 9 | 0 | 9 | 旧账未细分9已按模板估算分配 |
| Engineer tracked | `engineer-tracked` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 30 | 0 | 30 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Fuel truck | `fuel-truck` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Gun tractor | `gun-tractor` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| IFA W50 GS | `ifa-w50-gs` | 210 | 0 | 210 | 0 | 210 | 旧账未细分210已按模板估算分配 |
| M-46 | `m-46` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Ambulance | `m113-ambulance` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| PMP | `pmp` | 2 | 2 | 0 | 0 | 0 | 与母账一致 |
| R-405 | `r-405` | 6 | 6 | 0 | 0 | 0 | 与母账一致 |
| SA-4 | `sa-4` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Scud-B | `scud-b` | 8 | 0 | 8 | 0 | 8 | 旧账未细分8已按模板估算分配 |
| Signal truck | `signal-truck` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| UAZ GS | `uaz-gs` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`air-defence-regiment`×1、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×3、`artillery-battery`×9、`artillery-regiment`×2
- 模板依据：NVA 1980 structure references (fmkp946 Gliederung, ww2.dk, Fire and Fury East German TO&Es 1980-89)（https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf）
- 模板说明：东德NVA摩步师/坦克师三团一师属结构；具体团号与旧牌名称冲突时保留旧牌并记录。
- 旧账整牌推算口径：运输保障参照富尔达东德第3集团军直属群。按两个导弹营、六个防空连的历史规模取剧本额度；炮兵和反坦克牵引车分别计36和12辆。
- 旧牌装备口径：整牌装备标〔推算〕，不是1980年8月实有量。牵引车及专用车辆不计入通用卡车，车载架不再另计。专用器材与通用车辆分开，PMP按套计，配套车辆不另计。不含各师和空军所属直升机。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：运输保障参照富尔达东德第3集团军直属群。按两个导弹营、六个防空连的历史规模取剧本额度；炮兵和反坦克牵引车分别计36和12辆。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(3007, 1190)` → 经纬度 `(13.255988, 53.57532)`；旧地名：新勃兰登堡（Neubrandenburg） · 军区司令部代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：新勃兰登堡（Neubrandenburg） · 军区司令部代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`WP-5ASUP-main` 锚定根节点 `WP-5ASUP`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 20 个型号 / 613 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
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
