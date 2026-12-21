# NATO-2LWD · 西德第2航空师 — H+0 部队数据补齐复核

- 状态：`readyForPlay = false`（采集表、实编树与部署记录已生成；历史实有、R1裁定与GM审签前不得接入正式剧本）。
- 母 ID：`NATO-2LWD`；别名：`NATO-2LWD`, `2 LwDiv`, `2LWD`
- 阵营/国家/体制：`blue` / FRG / `west-german-air-force`
- 层级/兵种/类型：`division`（旧码 `XX`） / `air` / 航空师
- H+0 受令席：`blue:fulda`；旧 `homeRegion=fulda`；上级：—
- 原始来源：old/unpacked/woran_精简可运行包/woran/富尔达1980_H16/game_units/_war_state.js → units[NATO-2LWD]

## 原始出处与资料

- 旧版兵牌数据：`../game_units/2LWD/数据.json`

## 人员与逐型号对账

| 项目 | 旧账/母账 | 编制分配 | 说明 |
|---|---:|---:|---|
| 人员 | 404（已知） | 见formation人员小计 | 旧版兵牌显示/剧本数值，非1980年8月历史实有或可用数 |

| 原型号（旧账） | 稳定装备ID | 母账总数 | 已知直属小计 | 估算直属小计 | 未分配余额 | 旧账明细分项后余额（估算前） | 说明 |
|---|---|---:|---:|---:|---:|---:|---|
| F-104G | `f-104g` | 108 | 0 | 108 | 0 | 108 | 旧账未细分108已按模板估算分配 |
| F-4F | `f-4f` | 36 | 0 | 36 | 0 | 36 | 旧账未细分36已按模板估算分配 |
| RF-4E | `rf-4e` | 18 | 0 | 18 | 0 | 18 | 旧账未细分18已按模板估算分配 |

## 分配方法、模板与来源

- 旧账明细分项：保留 `subunits`/`subunitEquip` 的番号与有数值分项，并以母账总数对账；合并条目按名称均分、逐项标注估算。
- 逐级拆分：按国籍/体制模板生成营/连/排结构，并分配人员；战斗装备最终按兵种岗位重新分配，数量均为 `estimated`，保留旧账总数作为母账核对值。
- 装备归位：模板展开后再重分配自动估算的战斗装备。装甲车族按营统一；坦克、火炮、防空与反坦克系统按连统一；牵引车按后勤处理。显式 `known` 分项不移动，母账固定总量不改。
- 装备归位范围：`airDefense`、`antiTank`、`apc`、`artillery`、`ifv`、`infantryWeapons`、`missile`、`mortar`、`reconTank`、`rocket`、`tank`。仍为估算，不是历史点验；未识别或无同职单位的型号保留原估算并记录在 formation.metadata.equipmentAllocation.fallbackModels。
- 使用模板：`air-defence-battalion`×2、`air-defence-battery`×6、`air-defence-regiment`×1、`air-squadron-flights`×5、`anti-tank-battalion`×1、`anti-tank-company`×3、`artillery-battalion`×2、`artillery-battery`×6、`artillery-regiment`×1
- 模板依据：Bundeswehr Heeresstruktur 4 (1980) references (PzGrenBtl 1980, Panzerbataillon 83, Wikipedia Heeresstruktur 4)（http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm）
- 模板说明：西德陆军结构4旅/营/连/排模板；旧账测试数按整牌到位量分摊，不把满编表当实有。

## 冲突与口径记录

- 未发现旧账内部型号/数量冲突；但旧牌数值多为1980年剧本推算值，不等同1980年8月历史实有。

## 部署与入场条件

- H+0 在图：棋盘像素 `(1050, 3450)` → 经纬度 `(8.083692, 49.704985)`；旧地名：Birkenfeld（西德）。
- 转换方法：legacy affine_quad.json quadratic polynomial (lon/lat)；地名/地形复核：Birkenfeld（西德）。旧配准存在数公里级残差，坐标已按旧版配准输出，仍需GM按地图核对。
- 部署实体：`NATO-2LWD-main` 锚定根节点 `NATO-2LWD`；未发现旧账 `splitOut`/`cardSplit` 独立拆分记录。

## 战备、动员、补给与 R1 初值

| R1/开局项 | 旧账值 | 说明 |
|---|---|---|
| `baselinePersonnel` | 404 | 旧账人员总数；逐节点分配为估算。 |
| `baselineEquipment` | 3 个型号 / 162 件（按旧计量单位混合） | 逐型号见 formation/legacy-extract；不计纯文字组。 |
| `initialCombatPower`/旧 `str` | 92 | 旧牌整备/战力百分比；非实有率。 |
| `morale` | 旧：高；R1映射：high | 旧牌为主观档位，映射待GM确认。 |
| 补给/后勤 | 旧 `log`：良好；`task`：4 ATAF 下辖，负责本防区制空、遮断与近距支援 | 旧版为文字档位，R1补给半径/日耗/断供需裁定。 |
| 动员/战备 | `"无"` | 旧版动员/到位进度；H+0未下令者不提前计入。 |
| 接触/损失 | `contact=0`；`lossLast=无`；`lossTotal=无`；`lastDeductTurn=H+0` | H+0 旧账记录；H+4后损失/调动未回填。 |
| R1 正式接入 | 未写入正式战役状态 | 需按 `docs/combat-resolution.md` 复核基线、士气、补给与损失账后由 GM 审签。 |

## 待裁项与完成度

- 证据与数量：本目录完成母账、实编、部署、复核四件套；逐分队数量除旧账明示分项外均为编制模板估算，历史真实性待考。
- 人员：旧账人员总数为旧牌显示值，form分项为按权重估算分摊，不等于花名册。
- 历史真实性、1980年8月实有数与可动数待考；逐分队分配为编制模板估算，见 review.md
- `readyForPlay` 保持 `false`：待GM核对历史实有、坐标、R1初值与编制估算后，再决定是否接入正式剧本。

## 联网与文献核对参考（按体系）

- Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia：<http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm> — 西德装甲掷弹兵营、坦克营、旅及师模板
