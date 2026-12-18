# 富尔达 1980 作战半径数据依据

本页记录 `assets/scenario/combat-radii.json` 的判定口径、来源与待核项。该字段只用于选中单位时以当前部署位置为圆心绘制范围圈，不参与战斗、补给、侦察或移动结算；场外部队即使保留估值也不补造坐标。数据以 `assets/legacy/manifest.json` 的 `motherId` 为唯一键，覆盖全部 111 个母建制（开局在图 88 个、场外 23 个）。

## 一、资料核对结论

- 已核对 [交接说明](combat-radius-handoff.md)、`openspec/changes/record-local-battles/` 的设计/任务/战斗复盘规范、`assets/legacy/manifest.json` 及每个 `assets/legacy/units/<motherId>/` 的 `legacy-extract.json`、`formation.json`、`deployments.json`、`review.md`。
- 只读核对的旧规范围限于 [旧版规则书导读](legacy-rulebook.md) 指向的规程文件：`提示词/01_推演主流程.md` 第 291–292 行、`提示词/04_裁决数值.md` 第 66 行只出现**补给半径**（苏军 100–150 km、美军 200 km）；[前置侦察说明](reconnaissance.md) 明确未找到统一的主动侦察半径；旧规“30 km 接敌”是接触判定，不是作战半径。
- `assets/scenario/scenario.json` 及旧版 `assets/legacy/units/*/review.md` 未提供与本字段同口径的“建制作战半径”数值；因此 **`documented` 为 0 条**，所有非空值均为 `estimated`，并在 `basis` 中逐条保留来源路径/链接与待核提示。
- 未改动兵牌聚合、地图代码、战斗规则、存档、运行服务或既有 ID；未把私令、会话或 `old/` 中非公开资料带入。

## 二、字段含义与游戏尺度

`combatRadiusKm` 表示：**一个母建制以当前显示部署点为圆心，在四小时回合与本作中欧地图尺度下，可组织协同攻防/机动的典型战术地域半宽**（展示用估算，5 km 档为主，轻小/轻装单位可到 2 km 细档）。

明确不作为本字段的同口径替代：

| 不采用 | 原因 |
|---|---|
| 单件武器射程（地空导弹、火炮/火箭炮、反坦克导弹等） | 属武器包线，不是建制地域半径 |
| 旧规补给半径（苏 100–150 km / 美 200 km） | 属后勤补给口径 |
| 最大行军距离 / 四小时理论位移 | 受道路、展开、拥堵、战斗修正影响，且非作战地域半径 |
| 侦察距离/覆盖半径 | 属侦察任务与情报能力，不是建制半径 |
| 飞机转场航程/最大航程 | 属转场性能，不是任务作战半径；航空兵任务半径另行待GM裁定 |
| 指挥部/通信/后勤保障半径 | 无剧本口径，不自动套用 |

## 三、估算方法与分档

以 1980 年同类编制（人员、坦克/步战车/装甲输送车、火炮与保障车辆）、旧账任务、开局状态（在图/离图、是否动员、是否仅平时代表点）和四小时回合尺度综合取整；条令/编制依据使用清单中已列公开资料，并在每条 `basis` 指向对应 `assets/legacy/units/<id>/review.md`。

| 档位 | 适用类型（本轮实例） | 口径说明 |
|---:|---|---|
| 30 km | 重型装甲/机械化/摩步/装甲掷弹兵师（48 个母建制） | 1980 年重型合成师典型攻防地带的半宽约 20–30 km，取 30 km；含第一/第二梯队、平时代表点及离图预备师（离图不补坐标） |
| 25 km | 动员师 4 个（WP-19/20/10/17MSD）、装甲骑兵团 3 个（NATO-11ACR/2ACR/US3ACR）、丹麦日德兰师（NATO-DKJUT） | 动员师开局仅 25–40% 骨干/缩编状态，先取 25 km，动员完成后是否升至 30 km 由 GM 定；装甲骑兵团为军级屏护/迟滞，覆盖正面大于旅，取 25 km；日德兰师 12,000 人三旅制取 25 km |
| 20 km | NATO-WBGD（12,000 人多国卫戍师）、WP-6OMSB（3,000 人独立摩步旅，120 辆 T-55/90 辆 BTR-60PB）、NATO-US2AD（3,000 人加强装甲旅） | 卫戍师装甲/车辆有限；独立摩步旅/加强旅小于师级，取 20 km |
| 18 km | WP-35DSHB（2,300 人空降突击旅）、NATO-BE10IB（3,000 人机械化旅） | 轻装/空降/预备机械化旅小于标准师，取 18 km |
| 15 km | NATO-UK24IB（3,500 人轻步兵旅）、NATO-WG27AB/WG26AB（3,000 人空降旅）、NATO-BE12IB（3,000 人摩托化旅） | 以轮式卡车/轻装步兵为主，取 15 km |
| 12 km | NATO-NL101IB（3,000 人本土动员步兵旅，离图） | 轻步兵预备旅，卡车与牵引炮为主，取 12 km |
| 8 km | WP-40FJB（500 人独立伞兵营） | 营级轻装伞兵，无装甲/重装备，取 8 km |

补充规则：

1. **符号与状态**：`estimated` 为按上述方法估算且有来源依据；`pending` 为口径可能适用但缺少剧本依据/任务未定/需 GM 裁定，数值写 `null`；`not-applicable` 为纯指挥、支援、炮兵、防空、运输/加油等不适用圆形地面建制半径，数值写 `null`。
2. **在图/场外**：场外母建制按同型编制估算，但不补造坐标；`NATO-4ID` H+0 未取装，按计划编制估算并在 `basis` 注明 POMCUS 与到场时刻。
3. **平时代表点/分驻**：`displayOnly` 或 `static` 的单位按建制潜力估算，圆圈仅表示该建制规模，不代表已在代表点集结。
4. **航空特种分类**：`WP-AIR-SPEC`、`NATO-AIR-SPEC` 的 `branch` 标为 `recon`，但装备为侦察/电子战飞机，按航空兵待核处理，不按地面侦察距离给半径。
5. **历史与设定区分**：旧账数值与 1980 年 8 月实有不完全等同；本轮全部为游戏显示估算，`readyForPlay=false` 与历史实有审签仍按原流程保留。

## 四、状态覆盖统计

| 范围 | estimated | pending | not-applicable | documented | 合计 |
|---|---:|---:|---:|---:|---:|
| 在图 | 55 | 15 | 18 | 0 | 88 |
| 场外 | 12 | 6 | 5 | 0 | 23 |
| 合计 | 67 | 21 | 23 | 0 | 111 |

- 全部 111 个母 ID 均有一条记录（ID 集合与 `manifest.json` 完全一致、无重复键、`basis` 非空、数值/状态合法）。
- 非空覆盖率（estimated+documented）：67/111 = **60.4%**；在图 55/88 = **62.5%**；场外 12/23 = **52.2%**。
- 适用性覆盖率（可作战地面机动建制 67/67）：**100%**；其余 44 个为航空、防空、炮兵、支援、指挥部或边防/军属混编等待核/不适用项。

### 已估算 ID 分组

- **30 km（48）**：WP-79GTD、WP-39GMRD、WP-57GMRD、WP-20GMRD、WP-7GTD、WP-9TD、WP-11GTD、WP-27GMRD、WP-4MSD、WP-11MSD、WP-7PD、WP-10GTD、WP-47GTD、WP-207MRD、WP-12GTD、WP-16GTD、WP-25TD、WP-21MRD、WP-94GMRD、WP-8MSD、WP-9PD、WP-1MSD、WP-6GMRD、WP-14GMRD、WP-35MRD、NATO-3AD、NATO-8ID、NATO-3ID、NATO-2PGD、NATO-5PD、NATO-12PD、NATO-4ID、NATO-UK1AD、NATO-UK2AD、NATO-UK3AD、NATO-UK4AD、NATO-WG1PGD、NATO-WG3PD、NATO-WG11PGD、NATO-WG7PGD、NATO-WG6PGD、NATO-BE1ID、NATO-BE16AD、NATO-US1CD、NATO-US5MD、NATO-NL4MD、NATO-NL1MD、NATO-NL5MD。
- **25 km（8）**：WP-19MSD、WP-20MSD、WP-10MSD、WP-17MSD、NATO-11ACR、NATO-2ACR、NATO-US3ACR、NATO-DKJUT。
- **20 km（3）**：NATO-WBGD、WP-6OMSB、NATO-US2AD。
- **18 km（2）**：WP-35DSHB、NATO-BE10IB。
- **15 km（4）**：NATO-UK24IB、NATO-WG27AB、NATO-WG26AB、NATO-BE12IB。
- **12 km（1）**：NATO-NL101IB。
- **8 km（1）**：WP-40FJB。

## 五、待核项目（pending，21 条）

这些条目保留 `combatRadiusKm=null`，需 GM 裁定（或补充剧本参数）后再定：

| 类别 | ID | 待核原因 |
|---|---|---|
| 战术/战略航空兵（18） | NATO-AIR-B52、NATO-CCF、NATO-CCA、NATO-RRF、NATO-RRS、NATO-1CAG、NATO-2LWD、NATO-4LWD、WP-AIR-CAP、WP-AIR-CAS、WP-AIR-SPEC、NATO-AIR-CAP、NATO-AIR-CAS、NATO-AIR-SPEC、NATO-EUROA、NATO-WGNORTHAIR、NATO-WGNAVAL、NATO-USUKAIR | 剧本未定义航空任务半径/高度/挂载/留空剖面；多机型、多任务混编，不能用转场航程或单件武器射程替代；离图航空兵无图上坐标不补造。`WP-AIR-SPEC`/`NATO-AIR-SPEC` 虽分支标 `recon`，实为航空侦察/电子战机。 |
| 集团军直属战斗群 | WP-2GTASUP | 含 147 辆 T-62、40 架 Mi-24 等机动兵力，但旧账为平时分驻、开局未指定配属与展开，单一中心圆会误导；需裁定是否按战斗群估算或拆分/维持无半径。 |
| 边防司令部 | WP-GKN | 9,036 人北方边防守备，责任区呈线状/多段分布（36 辆 SPW-60PB、直升机、巡逻艇），不是单一圆形半径；需 GM 指定责任区边界或拆分为具体分队。 |
| 军级联合指挥群 | NATO-UK1CSUP | 英比分驻的军级指挥部/直属群，含 CVR(T) 侦察/装甲、Leopard 1-BE、炮兵与防空分队；身份为 HQ 但具较强战斗兵力，需裁定按军属战斗群估算还是归入不适用。 |

另：所有 `estimated` 值均需 GM 按实际推演尺度核签；其中动员师 25 km 是否在动员完成后升至 30 km、`NATO-4ID` 等离图部队的入场后半径、平时代表点/分驻单位的适用性，均建议在开局审签时一并确认。

## 六、不适用项目（not-applicable，23 条）

| 类别 | ID | 不适用理由 |
|---|---|---|
| 防空/防空航空兵（4） | NATO-SAM、WP-EGAF、WP-3LVD、WP-AIR-PVO | 区域/国土防空司令部、防空师；地空导弹射程与截击/转场航程不是地面建制作战半径，防空包线如需显示应另设字段 |
| 炮兵/炮兵防空混编（3） | WP-34ART、NATO-UK1ART、NATO-US212FA | 方面军炮兵师、军属炮兵师/野战炮兵旅；火炮/火箭炮/导弹射程属武器包线，不当地面建制半径 |
| 集团军/军直属支援与指挥（11） | WP-8GA、WP-1GTAHQ、WP-3A、WP-5ASUP、WP-20GASUP、WP-3CAASUP、NATO-VCORPS、NATO-IIICORPS、NATO-WG1CSUP、NATO-US3CSUP、NATO-NL1CSUP | 军级火力/防空/工程/后勤/通信支援群或联合指挥群，无自身单一地面机动地带；不套用补给/指挥/火力半径 |
| 纯指挥所（1） | WP-2GTA | 30 人集团军指挥部、无装备库存，纯指挥节点 |
| 运输/加油航空兵（4） | WP-EGTRANS、WP-SOVTRANS、NATO-NATOTRANS、NATO-NATOAUX | 运输、训练、航测、专机、医疗后送或空中加油保障；不属地面机动建制，转场航程不是作战半径 |


## 七、来源与链接

- 本地资产：`assets/legacy/manifest.json`；各母建制 `assets/legacy/units/<motherId>/{legacy-extract.json,formation.json,deployments.json,review.md}`；旧账来源路径见各 `review.md`（如 `game_units/_war_state.js → units[<id>]`）。
- 规则核对：`docs/legacy-rulebook.md`；旧规 `提示词/01_推演主流程.md` 第 291–292 行、`提示词/04_裁决数值.md` 第 66 行（仅补给半径，未采用）；`docs/reconnaissance.md`；`docs/combat/rules.md`；`assets/scenario/scenario.json`。
- 编制/条令公开参考（与 `manifest.json` 的 `webReferences` 及各国 `review.md` 一致）：
  - 苏军：FM 100-2-3 <https://irp.fas.org/doddir/army/fm100-2-3.pdf>；CIA Soviet divisions <https://www.cia.gov/readingroom/docs/DOC_0000969829.pdf>；Fire and Fury Soviet TO&Es <https://www.fireandfury.com/orbats/modcwsov.pdf>
  - 东德：Gliederung der NVA-Land-SK <https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf>；Fire and Fury East German TO&Es <https://www.fireandfury.com/orbats/modcweastgerman.pdf>
  - 美军：Fire and Fury USA TO&Es <http://www.fireandfury.com/orbats/modcwus.pdf>；The Army of Excellence <https://history.army.mil/portals/143/Images/Publications/catalog/69-4-1.pdf>
  - 西德：Heeresstruktur 4 / PzGrenBtl 1980 <http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm>
  - 英国：Fire and Fury British TO&Es <https://www.fireandfury.com/orbats/modcwbritish.pdf>；Hansard BAOR 1980 <https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor>
  - 比利时：Fire and Fury Belgian TO&Es <http://www.fireandfury.com/orbats/modcwbelgian.pdf>
  - 荷兰：ORBAT85 <https://www.orbat85.nl/reference/unit-organisation-and-equipment.html>
  - 多国/合成编组按各组成国模板对照，具体来源见对应 `review.md`。

## 八、校验记录

校验脚本以 `object_pairs_hook` 检查重复键，并对照 `assets/legacy/manifest.json` 核对：ID 集合完全一致（111/111）、无重复键、每条恰含 `combatRadiusKm`/`status`/`basis`、`status` 属于允许集合、`estimated`/`documented` 为正有限数字、`pending`/`not-applicable` 为 `null`、`basis` 非空；同时统计在图/场外状态数量并抽查 `NATO-11ACR`、`NATO-3AD`、`WP-39GMRD`、`WP-79GTD` 及北德双方单位。
