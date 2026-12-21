# NATO-NL4MD · 荷兰第4机械化师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-NL4MD`；别名：`NATO-NL4MD`, `NL4MD`, `荷兰第4机械化师`
- 阵营/国家/体制：`blue` / NLD / `royal-netherlands-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `mechanizedInfantry` / 机械化步兵师
- H+0 受令席：`blue:hq`；旧 `homeRegion=hq`；上级：NATO-RESERVE 北约预备队 · 返德者
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-NL4MD]

## 原始出处与资料

- 入场时刻与依据：`../总预备队/返德者入场依据.md`
- 单位简介：`../北德兵牌/game_units/NL4MD/简介.md`
- 经历：`../北德兵牌/game_units/NL4MD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第4机械化师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/荷兰第4机械化师/数据.json`
- 荷兰国家档案馆 2.13.110，1978—1980年各旅修理连和补给连目录，卷307—312、328：<https://www.nationaalarchief.nl/onderzoeken/archief/2.13.110/download/pdf>
- 荷军编制资料，1978—1979年OTAS及改编前坦克营：<https://www.orbat85.nl/reference/unit-organisation-and-equipment.html>
- 荷兰陆军博物馆《Armamentaria》37，百夫长换装沿革：<https://www.orbat85.nl/documents/Armamentaria%2037%20Centuriontank.pdf>
- 《Armamentaria》38，DAF YP-408沿革：<https://www.orbat85.nl/documents/Armamentaria%2038%20DAF%20YP-408.pdf>
- 林堡猎兵团刊：前驻与塞多夫第42装甲步兵营：<https://www.limburgsejagers.nl/upload/medialibrary/lj_2011_1.pdf>
- 荷兰军史研究所：第43坦克营豹1照片：<https://data.collectienederland.nl/page/aggregation/nimh/2155-052345>
- 荷兰骑兵军官协会：第41坦克营早期1980年代的回忆、编制更新：<https://www.orbat85.nl/documents/VOC%20Mededelingen%202009-4.pdf>
- 第41野战炮兵营沿革：<https://web.archive.org/web/20161016164156fw_/http://41afdva.net/Geschiedenis_41afdva.htm>
- Boreel 骑兵团史：41 ZVE 1966–83驻塞多夫，1979年8月第3排装备抵德：<https://huzarenvanboreel.nl/index.php/41-zelfstandig-verkenningseskadron/>
- 第103侦察营60年团史：103营驻塞多夫属第1军掩护部队，1980年两现役中队：<https://www.huzarenvanboreel.nl/wp-content/uploads/2024/06/Boek-60-jaar-103-Verkenningsbataljon-definitief-derde-druk.pdf#page=5>
- ORBAT85 第41旅，1985年名册及改编脚注，仅作旁证：<https://www.orbat85.nl/order-of-battle/royal-army/1-nl-corps/41-pabrig.html>
- ORBAT85 第42旅，1985年名册及改编脚注，仅作旁证：<https://www.orbat85.nl/order-of-battle/royal-army/1-nl-corps/42-painfbrig.html>
- ORBAT85 第43旅，1985年名册及改编脚注，仅作旁证：<https://www.orbat85.nl/order-of-battle/royal-army/1-nl-corps/43-painfbrig.html>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| Ammo truck | `ammo-truck` | 72 | 0 | 72 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| AVLB | `avlb-bridge` | 12 | 0 | 12 | 0 | 4 | 旧账未细分4已按模板估算分配 |
| Carl Gustav 84mm | `carl-gustav-84mm` | 135 | 0 | 135 | 0 | 0 | 与母账一致 |
| Centurion Mk 5/2 | `centurion-mk-5-2` | 53 | 0 | 53 | 0 | 0 | 与母账一致 |
| DAF GS | `daf-gs` | 630 | 0 | 630 | 0 | 210 | 旧账未细分210已按模板估算分配 |
| M47 Dragon | `dragon-missile` | 90 | 0 | 90 | 0 | 0 | 与母账一致 |
| Engineer vehicle | `engineer-vehicle` | 36 | 0 | 36 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Fuel truck | `fuel-truck` | 90 | 0 | 90 | 0 | 30 | 旧账未细分30已按模板估算分配 |
| Leopard 1 NL | `leopard-1-nl` | 165 | 6 | 159 | 0 | 0 | 与母账一致 |
| M106 | `m106-mortar` | 3 | 3 | 0 | 0 | 0 | 与母账一致 |
| M109 NL | `m109-nl` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 36 | 0 | 36 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| M113 C&V | `m113-c-v` | 16 | 16 | 0 | 0 | 0 | 与母账一致 |
| M113 engineer | `m113-engineer` | 24 | 0 | 24 | 0 | 8 | 旧账未细分8已按模板估算分配 |
| M113A1 | `m113a1` | 5 | 5 | 0 | 0 | 0 | 与母账一致 |
| M548 | `m548-cargo` | 54 | 0 | 54 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 36 | 0 | 36 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| MO-120-RT | `mo-120-rt` | 45 | 0 | 45 | 0 | 0 | 与母账一致 |
| NL light GS | `nl-light-gs` | 270 | 0 | 270 | 0 | 90 | 旧账未细分90已按模板估算分配 |
| PRTL | `prtl` | 27 | 0 | 27 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 54 | 0 | 54 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| TOW | `tow-missile` | 48 | 0 | 48 | 0 | 0 | 与母账一致 |
| YP-408 | `yp-408` | 100 | 0 | 100 | 0 | 0 | 与母账一致 |
| YPR-765 | `ypr-765` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| YPR-765 PRI | `ypr-765-pri` | 126 | 0 | 126 | 0 | 0 | 与母账一致 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battery`×1、`anti-tank-company`×2、`artillery-battalion`×3、`artillery-battery`×9、`generic-combined-arms-brigade`×2、`generic-infantry-battalion`×7、`generic-mechanized-company`×21、`generic-tank-battalion`×4、`generic-tank-company`×12
- 模板依据：Royal Netherlands Army 1978-80 organisation (ORBAT85 OTAS; Dutch 4th Division references)（https://www.orbat85.nl/reference/unit-organisation-and-equipment.html）
- 模板说明：荷军1979-80装甲旅/装甲步兵旅与营连排模板；1983年后豹2/改编未倒填。
- 旧账整牌推算口径：保留原牌未分摊的保障车估数，工兵连不再另计。
- 旧牌装备口径：1980年8月游戏估值。各分项已计入整师总数，专用载车不再按通用车重复计算。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：保留原牌未分摊的保障车估数，工兵连不再另计。

## 部署与入场条件

- H+0 不在图或未到达，`deployments.json` 的 `entities` 为空，入场条件记录在 `metadata.offMap`。
- 预定时点/入场点：H+72，像素 `(1530, 1314)` → `(9.236217, 53.335431)`，塞多夫（Seedorf）。
- 旧版 timedEntry：{"hour": 72, "x": 1530, "y": 1314, "loc": "塞多夫（Seedorf）", "str": 85, "morale": "高", "basis": "第41旅已有驻德骨干，整师按本土后续接收完成时计入。"}。
- 离图状态：荷兰本土 · 总预备队。
- 未设置默认原点坐标；入场坐标/条件按旧账保留，缺项待GM裁定。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 25 个型号 / 2235 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | None | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：待核；R1映射：待裁 | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：总预备队，按整师接收。 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": null, "nominal": null, "phase": "未到达", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": 72, "entryRemaining": 72, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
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
