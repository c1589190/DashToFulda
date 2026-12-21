# NATO-UK1ART · 英国第1炮兵师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-UK1ART`；别名：`NATO-UK1ART`, `1 UK ART`, `英国第1炮兵师`, `UK1ART`
- 阵营/国家/体制：`blue` / GBR / `british-army`
- 层级/兵种/类型：`division`（旧码 `XX`） / `airDefense` / 军属炮兵与防空支援编组
- H+0 受令席：`blue:northag`；旧 `homeRegion=northag`；上级：NATO-UK1C 英国第1军
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-UK1ART]

## 原始出处与资料

- 单位简介：`../北德兵牌/game_units/UK1ART/简介.md`
- 经历：`../北德兵牌/game_units/UK1ART/经历.md`
- 史料与估值依据：`../北德兵牌/初始部队状态/游戏母版数据/英国第1炮兵师/史料核对.md`
- 北德母版数据：`../北德兵牌/初始部队状态/游戏母版数据/英国第1炮兵师/数据.json`
- BAOR Locations：1977年合编与多特蒙德师部：<https://baor-locations.org/history-of-baor-from-1949/>
- 第1炮兵师成立编成（二手汇编引 Watson 与 Rinaldi）：<https://en.wikipedia-on-ipfs.org/wiki/1st_Artillery_Brigade_(United_Kingdom)>
- 1980年前后英军炮兵序列：导弹、防空数量仅作剧本估值：<https://www.arrse.co.uk/community/threads/baor-orbat-for-the-early-80s.109134/page-3#post-3434883>
- 门登营区与第50团M752、M688车辆记录：<https://preservedtanks.com/LocationProfile.aspx?LocationCategoryID=750>
- IWM：第50团履带式运输车（1984年旁证）：<https://film.iwmcollections.org.uk/record/40080>
- 早期牵引型短剑配套Land Rover车辆（型号细分未核）：<https://diccionario.sensagent.com/wiki/Rapier%20Missile/en-en/>
- BAOR Locations：第94炮位侦测团、采勒营区与装备类别：<https://baor-locations.org/home-3/locations/celle/taunton-barracks/>

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 未知（旧账未列） | 按同类编制估算 | 旧账无人员总数，formation中为estimated，不是实有数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| AMETS | `amets` | 3 | 0 | 3 | 0 | 3 | 旧账未细分3已按模板估算分配 |
| Ammo truck | `ammo-truck` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |
| AN/USD-501 set | `an-usd-501-set` | 3 | 0 | 3 | 0 | 3 | 旧账未细分3已按模板估算分配 |
| Bedford 4t | `bedford-4t` | 180 | 0 | 180 | 0 | 180 | 旧账未细分180已按模板估算分配 |
| Engineer vehicle | `engineer-vehicle` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Fuel truck | `fuel-truck` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| FV432 | `fv432` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| FV432 CP | `fv432-cp` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| Land Rover GS | `land-rover-gs` | 72 | 0 | 72 | 0 | 72 | 旧账未细分72已按模板估算分配 |
| Land Rover Rapier support | `land-rover-rapier-support` | 144 | 0 | 144 | 0 | 0 | 与母账一致 |
| M107 | `m107` | 12 | 0 | 12 | 0 | 0 | 与母账一致 |
| Ambulance | `m113-ambulance` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| M688 | `m688` | 9 | 0 | 9 | 0 | 9 | 旧账未细分9已按模板估算分配 |
| Recovery vehicle | `m88-recovery` | 12 | 0 | 12 | 0 | 12 | 旧账未细分12已按模板估算分配 |
| MGM-52 Lance | `mgm-52-lance` | 9 | 0 | 9 | 0 | 0 | 与母账一致 |
| Rapier | `rapier` | 72 | 0 | 72 | 0 | 0 | 与母账一致 |
| Signal truck | `signal-truck` | 24 | 0 | 24 | 0 | 24 | 旧账未细分24已按模板估算分配 |
| Sound ranging set | `sound-ranging-set` | 3 | 0 | 3 | 0 | 3 | 旧账未细分3已按模板估算分配 |

### 纯文字装备组（保留原文，不进入数值库存）

- 步兵战车：未核实本师建制配发；不套装甲师模板。
- 反坦克导弹发射器：未核实本师建制配发；短剑是防空装备、不列为反坦克导弹。

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×8、`air-defence-battery`×24、`air-defence-regiment`×2、`artillery-battalion`×5、`artillery-battery`×15、`artillery-regiment`×3、`british-mechanised-battalion`×1、`generic-mechanized-company`×3
- 模板依据：British BAOR 1980 task-force organisation (Fire and Fury British TO&Es 1980-89; Hansard 1980-12-16)（https://www.fireandfury.com/orbats/modcwbritish.pdf）
- 模板说明：1980年英军装甲师特遣队/装甲团/机步营模板；1981年恢复旅名不倒填。
- 旧账整牌推算口径：师部和五个团合计估算；通用车辆不含已入账的144辆短剑配套车。M688按现有9辆发射车等额估算，侦测装备按3套分队器材估算，不把套数当飞机数。
- 旧牌装备口径：〔推算〕为整牌剧本值，非当月点验；不另加分项。重炮、长矛与短剑沿用原账。配套车、运输装填车和通用卡车分别计车体，侦测器材按套计；不计弹药。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。
- 旧账说明：旧账整牌估算条目：师部和五个团合计估算；通用车辆不含已入账的144辆短剑配套车。M688按现有9辆发射车等额估算，侦测装备按3套分队器材估算，不把套数当飞机数。
- 旧版明确标注为〔推算〕/剧本估值；本表只将其当作旧账母账，不作为历史点验。

## 部署与入场条件

- H+0 在图：棋盘像素 `(789, 2368)` → 经纬度 `(7.323702, 51.515105)`；旧地名：多特蒙德（Dortmund） · 第1炮兵师平时司令部代表点。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：多特蒙德（Dortmund） · 第1炮兵师平时司令部代表点。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-UK1ART-main` 锚定根节点 `NATO-UK1ART`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 未知 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 18 个型号 / 633 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 90 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：待定；`task`：以平时分驻列账，未指定集结或下属配属 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `{"initial": 90, "nominal": 90, "phase": "免紧急动员", "mobilizationHours": 0, "remaining": 0, "arrivalCount": 0, "batches": [], "division": false, "entryHour": null, "entryRemaining": null, "entered": false}` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账未列母账人员总数，formation 中人员全为 `estimated`，不能作为实有员额。
- 旧账未列人员总数；编制中的人员为按同类编制估算，非实有数
- 存在纯文字装备组，未计入数值库存：步兵战车: 未核实本师建制配发；不套装甲师模板。；反坦克导弹发射器: 未核实本师建制配发；短剑是防空装备、不列为反坦克导弹。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5：<https://www.fireandfury.com/orbats/modcwbritish.pdf> — 1980年英军装甲师特遣队、装甲团与机步营模板
- Hansard, BAOR (16 December 1980)：<https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor> — 确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构
