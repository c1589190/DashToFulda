# NATO-WG3PD · 西德第3装甲师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-WG3PD`；别名：`NATO-WG3PD`, `3 WG PzDiv`, `西德第3装甲师`, `3. Panzerdivision`
- 阵营/国家/体制：`blue` / FRG / `west-german-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `armor` / 装甲师
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-WG1C 西德第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-WG3PD]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/WG3PD/简介.md`
- 经历：`../北德兵牌/game_units/WG3PD/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/西德第3装甲师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/西德第3装甲师/数据.json`
- 德国联邦档案 BH 7-1：西德第1军：<https://archivfinder.de/archive_nodes/7f9b7f77-8671-4918-9041-1c596604154a>
- 德国联邦档案 BH 8-3：第3装甲师：<https://archivfinder.de/archive_nodes/e81eb403-5279-4ec2-9509-171388426fed>
- BH 9-7：第7旅：<https://archivfinder.de/archive_nodes/23e2a7fc-c24f-43f8-9e6b-b35548889c41>
- BH 9-8：第8旅：<https://archivfinder.de/archive_nodes/8f95e6c1-726a-4d99-a920-7ea7c645c35a>
- 第83坦克营传统协会：1966年换豹1，1981年换豹2：<https://panzerbataillon83.com/kommandeure-pzbtl-83/>
- 德国联邦档案 BH 9-9：第9旅：<https://open-data.bundesarchiv.de/apex-ead/DE-1958_BH_9-9.xml>
- 装甲兵军官协会：第93教导营沿革：<https://www.panzertruppe.com/verbaende-einzelansicht/panzerlehrbataillon-93>
- VDI：1979年首辆豹2交付：<https://www.vdi-nachrichten.com/technik/sicherheit-verteidigung/der-leopard-2-begeht-sein-40-dienstjubilaeum/>
- Relikte：第3师及跨国防区背景：<https://www.relikte.com/nds_heer/div03.htm>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 16500（已知） | 见formation人员小计 | 第一梯队汇编估算值，非1980年8月历史点验 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 120mm | `120mm` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| Ammo truck | `ammo-truck` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| Biber | `biber` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| BW light GS | `bw-light-gs` | 300 | 0 | 300 | 0 | 300 | 旧账未细分300已按模板估算分配 |
| BW Lkw GS | `bw-lkw-gs` | 720 | 0 | 720 | 0 | 720 | 旧账未细分720已按模板估算分配 |
| Div heavy 155 | `div-heavy-155` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| Fuel truck | `fuel-truck` | 96 | 0 | 96 | 0 | 96 | 旧账未细分96已按模板估算分配 |
| Gepard | `gepard` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| Heavy tractor | `heavy-tractor` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Jagdpanzer mixed | `jagdpanzer-mixed` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| LARS 1 | `lars-1` | 16 | 0 | 16 | 0 | 0 | 与母账一致 |
| Leopard 1 | `leopard-1` | 231 | 0 | 231 | 0 | 0 | 与母账一致 |
| Leopard 2 | `leopard-2` | 41 | 0 | 41 | 0 | 0 | 与母账一致 |
| Luchs | `luchs` | 24 | 0 | 24 | 0 | 0 | 与母账一致 |
| M109G 155mm | `m109g-155mm` | 54 | 0 | 54 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| M113 | `m113-apc` | 36 | 0 | 36 | 0 | 0 | 与母账一致 |
| Recovery vehicle | `m88-recovery` | 48 | 0 | 48 | 0 | 48 | 旧账未细分48已按模板估算分配 |
| Marder | `marder` | 155 | 0 | 155 | 0 | 0 | 与母账一致 |
| MILAN | `milan` | 155 | 0 | 155 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 60 | 0 | 60 | 0 | 60 | 旧账未细分60已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×5、`artillery-battery`×20、`artillery-regiment`×1、`bundeswehr-brigade-hs4`×2、`bundeswehr-panzerbataillon`×6、`bundeswehr-panzergrenadierbataillon`×5、`bundeswehr-panzerlehrbrigade-1980`×1、`generic-mechanized-company`×15、`generic-tank-company`×18
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。
- 旧账整牌推算口径：按三个旅及师直属支援估算；反坦克车按每旅一个12辆的混合额度，不强定换装型号，师属牵引重炮与旅属自行炮分列。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。1980年8月框架下的开发测试值；MILAN随黄鼠狼编配，车上／下车是同一具，不计导弹库存。120毫米迫击炮按整建制机步营估算，不另加M113底盘；反坦克车辆仅估车体，不额外计车载发射器。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：按三个旅及师直属支援估算；反坦克车按每旅一个12辆的混合额度，不强定换装型号，师属牵引重炮与旅属自行炮分列。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1702, 1239)` → 经纬度 `(9.69985, 53.470419)`；旧地名：布克斯特胡德（Buxtehude，平时师部 · 开局师牌棋位）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：布克斯特胡德（Buxtehude，平时师部 · 开局师牌棋位）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-WG3PD-main` 锚定根节点 `NATO-WG3PD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 16500 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 22 个型号 / 2230 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 70 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：西德第1军 · 1980年8月编制样板；尚未设定开局任务 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 70, "ready": 0, "full": 96}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia：<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm> — 西德装甲掷弹兵营、坦克营、旅及师模板
