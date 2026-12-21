# NATO-NL1CSUP · 荷兰第1军直属群 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-NL1CSUP`；别名：`NATO-NL1CSUP`, `NL1CSUP`, `荷兰第1军直属群`
- 阵营/国家/体制：`blue` / NLD / `royal-netherlands-army`
- 层级/兵种/类型：`regiment`（旧码 `直属`） / `support` / 军直属支援群
- H+0 受令席：`blue:hq`；旧 `homeRegion=hq`；上级：NATO-RESERVE 北约预备队 · 返德者
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-NL1CSUP]

## 原始出处与资料

- 入场时刻与依据：`../总预备队/返德者入场依据.md`
- 单位简介：`../北德兵牌/game_units/NL1CSUP/简介.md`
- 经历：`../北德兵牌/game_units/NL1CSUP/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第1军直属群/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第1军直属群/数据.json`
- 荷兰议会1980—81年度文件，第1军九旅与车型总数、改编进度：<https://repository.overheid.nl/frbr/sgd/19801981/0000162179/1/pdf/SGD_19801981_0004273.pdf>
- 荷兰国家档案馆2.13.110，卷184—187及军后勤机关改编目录：<https://www.nationaalarchief.nl/onderzoeken/archief/2.13.110/download/pdf>
- Boersma，第1军编组与1979年动员改革，1985年表仅作旁证：<https://www.orbat85.nl/order-of-battle/royal-army/1-nl-corps/1-lk.html>
- 第103侦察营六十年营史，军直属与塞多夫驻地：<https://www.huzarenvanboreel.nl/wp-content/uploads/2024/06/Boek-60-jaar-103-Verkenningsbataljon-definitief-derde-druk.pdf>
- 第1军炮兵编成及换装注释，1985年旁证：<https://www.orbat85.nl/order-of-battle/royal-army/1-nl-corps/1-lka.html>
- 荷兰《军事观察家》1982年第1期，第129营：<https://www.orbat85.nl/documents/MS_PDF/1982/1982-0037-01-0011.PDF>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Ammo truck | `ammo-truck` | 48 | 0 | 48 | 0 | 0 | 与母账一致 |
| DAF GS | `daf-gs` | 510 | 90 | 420 | 0 | 0 | 与母账一致 |
| DAF tractor | `daf-tractor` | 108 | 0 | 108 | 0 | 0 | 与母账一致 |
| Engineer vehicle | `engineer-vehicle` | 48 | 48 | 0 | 0 | 0 | 与母账一致 |
| Fuel truck | `fuel-truck` | 60 | 0 | 60 | 0 | 0 | 与母账一致 |
| Lance | `lance` | 6 | 0 | 6 | 0 | 0 | 与母账一致 |
| Leopard 1 NL | `leopard-1-nl` | 66 | 0 | 66 | 0 | 0 | 与母账一致 |
| M106 | `m106-mortar` | 33 | 0 | 33 | 0 | 0 | 与母账一致 |
| M107 | `m107` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| M110 | `m110` | 44 | 0 | 44 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| M113 C&V | `m113-c-v` | 176 | 0 | 176 | 0 | 0 | 与母账一致 |
| M113A1 | `m113a1` | 55 | 0 | 55 | 0 | 0 | 与母账一致 |
| M114A1 | `m114a1` | 108 | 0 | 108 | 0 | 0 | 与母账一致 |
| M548 | `m548-cargo` | 56 | 0 | 56 | 0 | 0 | 与母账一致 |
| Recovery vehicle | `m88-recovery` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| NL light GS | `nl-light-gs` | 216 | 36 | 180 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 72 | 72 | 0 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`artillery-battalion`×2、`artillery-battery`×6
- 模板依据：Royal Netherlands Army 1978-80 organisation (ORBAT85 OTAS; Dutch 4th Division references)（https://www.orbat85.nl/reference/unit-organisation-and-equipment.html）
- 模板说明：荷军1979-80装甲旅/装甲步兵旅与营连排模板；1983年后豹2/改编未倒填。
- 旧牌装备口径：原NL41AB仅迁入A、B两中队的四项样板数，不计预备C中队、第41旅及41 ZVE、第101步兵旅或各师旅属保障。其余军属数量按同类编制推算。军炮兵后期资料仅作规模参考，换装细分待核。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 预定时点/入场点：H+84，像素 `(1285, 1443)` → `(8.579361, 53.10399)`，不来梅（Bremen）。
- 旧版 timedEntry：{"hour": 84, "x": 1285, "y": 1443, "loc": "不来梅（Bremen）", "str": 80, "morale": "高", "basis": "军直属各分队分驻多地，按主要支援分队完成接收时计入。"}。
- 离图状态：荷兰本土 · 预备队待入场。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 18 个型号 / 1666 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：军直属群合列侦察、军炮兵、工兵、通信和后勤单位。第103侦察营两个现役中队归军统一记账。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": 84, "entryRemaining": 84, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- H+0 不在图或未到场；进入条件/入场时刻见 offMap 与 review.md
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- ORBAT85, Royal Netherlands Army 1978-80 organisation：<https://www.orbat85.nl/reference/unit-organisation-and-equipment.html> — 荷军第4师、第1军及旅营连排模板
