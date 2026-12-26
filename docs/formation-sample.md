# 合成编制样例字段说明

样例文件：`assets/samples/formation-tree.json`。样例为独立小数据，用于验证实编、可选标准模板与直属数量汇总，不引用旧包或真实兵力档案。

## 顶层文件

| 字段 | 含义 |
|---|---|
| `description` | 样例用途与字段说明入口 |
| `root_id` | 实编树根节点稳定编号 |
| `nodes[]` | 实编节点列表，按 `parent_id` 表达永久编制隶属 |
| `ideal` | 可选标准编制模板，结构与实编树相同（`root_id` + `nodes[]`）；没有模板时不要求提供 |

## 节点与直属数量

| 字段 | 含义 |
|---|---|
| `id` | 稳定节点编号；同一棵树内不得重复 |
| `parent_id` | 永久编制上级；仅根节点为 `null`，其他节点必须指向存在的节点，且不得形成循环 |
| `name` | 可读名称（可选） |
| `direct.personnel` | 本节点直属人员数量，不包含下属节点汇总 |
| `direct.equipment[model]` | 本节点某装备型号的直属数量；型号键按字符串稳定排序 |
| `direct.equipment` 可省略 | 无直属装备时按空集合处理，不产生未知项 |

## 数量状态

| `status` | 其他字段 | 汇总语义 |
|---|---|---|
| `known` | 必有非负有限数 `value` | 计入合计；`value: 0` 是已知零值，不是缺报 |
| `estimated` | 必有非负 `value`，可带 `basis` 与 `confidence`（0..1） | 计入合计并单独累计 `estimatedValue`，保留依据与置信度 |
| `unknown` | 可带 `note` | 不计入合计，不自动补零；进入 `missing[]` 缺报标记 |
| `ambiguous` | 可带 `note`/`value` | 旧资料口径歧义，不计入合计；进入 `missing[]` 标记 |

## R2 合成战力定义

[合成规则清单](../tests/fixtures/combat-power.json)演示如何把 `equipment`、`personnel` 定义作为开局版本化组件绑定。它使用虚构型号 ID 和试推分值，正式目录未被替换。可用 `npm run build && node --test dist/tests/formation-combat-definition.test.js` 检查示例、计量与覆盖缺口。

- 装备先取 `templates` 的用途和六维向量，乘 `models` 中的 `weight`（缺省 1），再对 `overrides` 逐维覆盖；覆盖填 0 就是 0。乘员、容量及护甲/穿甲游戏分值独立于权重。`measure` 可为 `vehicle`（辆）、`team`（组）、`round`（发）、`item`（件）。有武器组与弹药就分别建目录 ID，`round` 不贡献武器组战力。
- 人员 `templates` 按兵种类型提供 `personnelPerUnit` 和六维向量，已含普通个人装备。`defaultTraining` 为可选的剧本默认组合，`level` 取 1–4，`progress` 取整数 0–99；不要用装备型号填补训练资料。
- `equipmentCombatCoverage` 以目录 ID 汇出计量和缺口：未知或歧义保留来源节点；缺模型且可能有实际数量时标记需复核；确定为零不生成虚假的非零贡献。定义和库存分开保存。

## 汇总结果

`summarizeNode(tree, nodeId)` 与 `summarizeFormationDocument(doc)` 返回：

- `personnel` / `equipment[model]`：`total`（known + estimated）、`knownValue`、`estimatedValue`、`complete`（无 unknown/ambiguous）、`hasUnknown`、`hasAmbiguous`、`missing[]`。
- `missing[]` 每项含 `nodeId`、`item`、`status`、可选 `note`，用于缺报标记。
- `includedNodeIds`：本次递归统计到的节点，每个节点只计一次，父节点汇总已包含子节点直属数量，不会重复累加子级明细。
- `document.actual` 为实编汇总，提供 `ideal` 时 `document.ideal` 为模板汇总。

`validateFormationTree` 会拒绝重复节点（`DUPLICATE_FORMATION_NODE`）、循环隶属（`FORMATION_CYCLE`）、未知上级/根节点（`UNKNOWN_FORMATION_PARENT` / `UNKNOWN_FORMATION_ROOT`）、多个根（`MULTIPLE_ROOTS`）和非法数量（`INVALID_QUANTITY`）。

## 临时指挥配属

临时指挥配属存放在独立的 `CommandAssignments`（`Record<nodeId, seat>`）中，不修改 `parent_id`。`effectiveSeat` 从节点向上查找最近配属，`canCommand`/`commandableNodes` 用于权限检查。跨区调拨后新席获得目标子树权限、原席失去相应权限；编制隶属与 `summarizeNode` 汇总保持不变，人员装备不重复统计。
