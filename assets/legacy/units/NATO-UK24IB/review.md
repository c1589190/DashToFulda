# NATO-UK24IB · 英国第24步兵旅 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-UK24IB`；别名：`NATO-UK24IB`, `24 UK IB`, `英国第24步兵旅`, `UK24IB`
- 阵营/国家/体制：`blue` / GBR / `british-army`
- 层级/兵种/类型：`brigade`（旧码 `X`） / `infantry` / 轻步兵旅级编组
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-UK1C 英国第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-UK24IB]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/UK24IB/简介.md`
- 经历：`../北德兵牌/game_units/UK24IB/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/英国第24步兵旅/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/英国第24步兵旅/数据.json`
- 英国议会：第5野战部队恢复旅番号改称第24步兵旅：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor>
- Quebec Barracks：司令部、三营、炮兵与工兵：<https://baor-locations.org/home-3/locations/osnabruck/quebec-barracks/>
- Roberts Barracks：第7皇家骑炮团驻地：<https://baor-locations.org/home-3/locations/osnabruck/roberts-barracks/>
- 第7皇家骑炮团G连沿革：1978年FH70换装：<https://airbornegunner.org.uk/airborne-1961-2002-g-bty/>
- 1981年炮兵回忆：同型编制每连6门：<https://www.arrse.co.uk/community/threads/baor-orbat-for-the-early-80s.109134/page-3#post-3434883>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| 51mm light | `51mm-light` | 27 | 0 | 27 | 0 | 27 | 旧账未细分27已按模板估算分配 |
| Ammo truck | `ammo-truck` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Bedford 4t | `bedford-4t` | 120 | 0 | 120 | 0 | 120 | 旧账未细分120已按模板估算分配 |
| Blowpipe | `blowpipe` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| Carl Gustav 84mm | `carl-gustav-84mm` | 27 | 0 | 27 | 0 | 27 | 旧账未细分27已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| FH70 | `fh70` | 18 | 0 | 18 | 0 | 0 | 与母账一致 |
| FH70 tractor | `fh70-tractor` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| Fuel truck | `fuel-truck` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| L16 81mm | `l16-81mm` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| L7 GPMG | `l7-gpmg` | 99 | 0 | 99 | 0 | 99 | 旧账未细分99已按模板估算分配 |
| Land Rover GS | `land-rover-gs` | 84 | 0 | 84 | 0 | 84 | 旧账未细分84已按模板估算分配 |
| Ambulance | `m113-ambulance` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 6 | 0 | 6 | 0 | 6 | 旧账未细分6已按模板估算分配 |
| MILAN | `milan` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Signal truck | `signal-truck` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×1、`air-defence-battery`×3、`artillery-battalion`×1、`artillery-battery`×3、`artillery-regiment`×1、`british-mechanised-battalion`×2、`generic-mechanized-company`×6
- 模板依据：British BAOR 1980 task-force organisation (Fire and Fury British TO&Es 1980-89; Hansard 1980-12-16)（https://www.fireandfury.com/orbats/modcwbritish.pdf）
- 模板说明：1980年英军装甲师特遣队/装甲团/机步营模板；1981年恢复旅名不倒填。
- 旧账整牌推算口径：按3个常备轻步兵营及旅部、炮兵和工兵的整旅规模估算；迫击炮和米兰参照英军同剧本步兵基数。机动以轮式车辆为主，不套装甲旅。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。FH70原账只计一次，其牵引车与通用卡车分列。轻步兵按轮式运输估算，不加整营步战车、坦克或装甲输送车。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：按3个常备轻步兵营及旅部、炮兵和工兵的整旅规模估算；迫击炮和米兰参照英军同剧本步兵基数。机动以轮式车辆为主，不套装甲旅。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1002, 1915)` → 经纬度 `(7.855959, 52.292081)`；旧地名：奥斯纳布吕克（Osnabrück，Quebec Barracks） · 平时指挥部代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：奥斯纳布吕克（Osnabrück，Quebec Barracks） · 平时指挥部代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-UK24IB-main` 锚定根节点 `NATO-UK24IB`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 16 个型号 / 513 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：驻西德，编为英国第1军后方地域守备；分驻不等于已集结 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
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

- Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5：<https://www.fireandfury.com/orbats/modcwbritish.pdf> — 1980年英军装甲师特遣队、装甲团与机步营模板
- Hansard, BAOR (16 December 1980)：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor> — 确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构
