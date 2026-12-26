# 编制、部署与图形化编制图集成说明

本文说明 `implement-operational-orbat` 变更交付的模块、数据格式、权威来源、地图查询接口、军事符号与交互组件接口，以及主 Agent 接入工作台和主地图所需的静态资源/API 需求。主工作台与主地图文件（`assets/viewer/app.js`、`index.html`、`style.css`、`workspace.js`、`workspace.css`、`cartography.js`、`overview.js`、`src/viewer/server.ts`）本轮未修改。

## 1. 模块划分

| 路径 | 职责 |
|---|---|
| `src/formations/model.ts` | 编制节点、数量、层级、来源、资源引用类型与稳定错误码 |
| `src/formations/echelon.ts` | 编制层级表、标准级别符号、milsymbol 梯队码与多体系预设 |
| `src/formations/equipment.ts` | 装备目录校验、稳定 ID/名称/别名解析、合并冲突拒绝、确定性建项 |
| `src/formations/validate.ts` | 重复 ID、循环、未知父节点、跨阵营隶属、数量/层级/符号校验 |
| `src/formations/summary.ts` | 直属/递归汇总、完整性、未知/歧义缺报、标准与实际对照 |
| `src/formations/templates.ts` | 模板库校验、模板实例化、ID 映射、模板节点溯源 |
| `src/formations/operations.ts` | 节点创建/更新/删除/挂接/移动/子树克隆 |
| `src/formations/queries.ts` | 祖先、后代、直属子节点、子树、层级查询 |
| `src/formations/assignment.ts` | 兼容原有 `effectiveSeat`/`canCommand` 的临时指挥席配属与解除 |
| `src/formations/command-links.ts` | 单元间临时指挥链接、有效指挥链、循环/重复/跨阵营拒绝 |
| `src/deployment/types.ts` | 部署实体、指挥部、损失账、地图实体、查询状态视图 |
| `src/deployment/validate.ts` | 部署/损失账校验与 `deployment.validation_failed` 诊断 |
| `src/deployment/deployments.ts` | 显式部署与旧 `units` 推导、包含节点去重、有效部署继承、地图实体转换 |
| `src/deployment/state-ops.ts` | 部署/独立部署/归建/移动/指挥部创建与投影同步 |
| `src/deployment/strength.ts` | 直属/永久/当前作战/部署兵力、聚合损失扣减、有效位置、累计损失 |
| `src/deployment/accounting.ts` | 聚合损失收集、拆分守恒检查、`UNRESOLVED_AGGREGATE_LOSS` 冲突报告 |
| `src/deployment/loss-validation.ts` | 直属/聚合损失统一可用量校验、装备别名合并、原子校验计划 |
| `src/deployment/ledger.ts` | 统一损失应用（节点直属扣减或部署级未分配聚合损失） |
| `src/deployment/consistency.ts` | `validateOperationalConsistency` / `checkOperationalConsistency` 全局兵力一致性校验 |
| `src/deployment/projection.ts` | 旧版 `units` 兼容投影同步与持久元数据保留 |
| `src/deployment/headquarters.ts` | 指挥部本级直属与所辖单位/兵力查询 |
| `src/deployment/queries.ts` | 面向地图 Agent 的公开稳定查询接口 |
| `src/orbat/symbols.ts` | `milsymbol` 军事符号适配、SIDC 生成、阵营配色、符号缓存与回退 |
| `src/orbat/view-data.ts` | 生成自包含 `OrbatViewData`（节点树、汇总、部署、符号缓存） |
| `src/orbat/view-strength.ts` | 视图数量/装备汇总格式化 |
| `src/orbat/interop-*.ts` | 原生/裸树/`mil-org`/`mil-bundle`/嵌套树导入导出、ID/装备映射与丢失报告 |
| `src/orbat/sample-*.ts`、`sample-division.ts` | 美军装甲师风格合成师样例生成器、部署样例与验收状态构造 |
| `src/orbat/viewer-server.ts` | 独立编制图验收服务（默认 `127.0.0.1:4174`），不改主复盘服务 |
| `src/orbat/benchmark.ts`、`benchmark-browser.ts` | 可重复性能测量（Node 与真实 Chromium） |
| `src/storage/resources.ts` | 内容寻址编制文档、装备目录、模板库资源读写与去重 |
| `assets/orbat/` | 装备目录、模板库、交互组件及完整师级合成验收资产 |
| `assets/viewer/orbat/` | 独立编制图验收页面（HTML/CSS/JS），离线加载 |
| `scripts/generate-orbat-sample.mjs` | 可重复生成 `assets/orbat/us-3ad-synthetic/formation.json` 与 `deployments.json` |
| `scripts/capture-orbat-screenshots.mjs` | 生成验收截图（输出到临时目录） |

## 2. 编制数据格式（Formation）

内部沿用既有 `FormationTree { root_id, nodes[] }` 与 `FormationDocument.ideal`，旧字段完全兼容；新增字段均可选，新资产使用 `schemaVersion: 2`、`documentId`、`metadata`、`equipmentCatalogRef`、`templatesRef`。

```json
{
  "schemaVersion": 2,
  "documentId": "us-3ad-synthetic-1980",
  "root_id": "us-3ad",
  "nodes": [
    {
      "id": "us-3ad-1bde-1bn-a",
      "parent_id": "us-3ad-1bde-1bn",
      "name": "A坦克连",
      "short_name": "A坦克连",
      "callsign": "1 BDE-1-A",
      "side": "blue",
      "system": "us-army",
      "country": "USA",
      "echelon": "company",
      "branch": "armor",
      "type": "armor",
      "symbol": { "sidc": "可选 15 位 SIDC" },
      "direct": {
        "personnel": { "status": "estimated", "value": 8, "basis": "合成样例估算（非历史实数）" },
        "equipment": {
          "m1-tank": { "status": "estimated", "value": 2, "basis": "..." }
        }
      },
      "template_id": "us-tank-company",
      "source": { "kind": "synthetic", "note": "不代表真实第3装甲师战斗序列" },
      "metadata": { "templateNodeId": "tank-company-hq" },
      "layout": "h"
    }
  ],
  "ideal": { "root_id": "us-3ad", "nodes": [] },
  "equipmentCatalogRef": { "kind": "equipment-catalog", "id": "...", "version": 1, "digest": "sha256…", "source": "assets/orbat/equipment-catalog.json" },
  "templatesRef": [{ "kind": "template-library", "id": "us-army-1980", "version": 1, "digest": "sha256…" }]
}
```

- **数量状态**：`known`、`estimated`、`unknown`、`ambiguous`。`known/estimated` 必须有非负数值；`unknown/ambiguous` 不计入合计、不补零，汇总返回 `complete=false` 与 `missing[]`；`estimated` 计入合计并单列 `estimatedValue`。
- **权威规则**：节点 `direct` 只保存本级直属数量；上级汇总递归计算。父节点不得再填下级汇总。
- **层级**：`theater/armyGroup/army/corps/division/brigade/regiment/battalion/company/platoon/section/squad/team/individual`，对应标准级别符号 `XXXXXX/XXXXX/XXXX/XXX/XX/X/III/II/I/•••/•/••/◦`。不在算法中强制层级顺序，允许跳级、直属与独立部署。`echelon.ts` 的 `MILITARY_SYSTEMS` 提供美军/苏军常用层级提示。
- **装备目录**（`assets/orbat/equipment-catalog.json`）：`{ version, source?, equip: { [stableId]: { id, name, aliases?, category?, systems?, source?, metadata? } } }`。`resolveEquipmentId` 按 ID/名称/别名归一；`mergeEquipmentCatalogs` 对同 ID/标签冲突拒绝；目录不嵌入逐回合快照，只保留带摘要的引用并写入存档 `resources/catalog/<digest>.json`。
- **模板库**（`assets/orbat/templates/us-army-1980.json`）：`{ version, templates: { [id]: { id, name, version, source?, tree } } }`。`instantiateTemplate` 与 `cloneSubtree` 返回 `idMap` 并生成唯一新 ID，不修改模板；节点保留 `template_id` 与 `metadata.templateNodeId`。
- **编制文档外置**：当编制文档序列化超过 16 KiB 时，写入 `resources/formations/<digest>.json`（内容寻址，已存在复用），快照/历史中 `state.formations` 只保存 `{ "$resource": "formation-document", "digest", "nodeCount", "schemaVersion", "path" }`；加载时校验摘要并还原完整文档后再验历史摘要。小型旧样例保持内嵌。

## 3. 部署实体、指挥部与损失账数据格式

`CampaignState` 新增可选字段：`dataVersion`、`deployments`、`lossLedger`、`commandRelations`；旧存档缺失时自动从 `units` 推导只读部署视图，不修改旧文件。

```json
{
  "deployments": {
    "schemaVersion": 1,
    "entities": [
      {
        "id": "blue-3ad-main",
        "name": "第3装甲师主力",
        "side": "blue",
        "kind": "headquarters",
        "formationNodeId": "us-3ad",
        "location": { "lon": 9.52, "lat": 50.43 },
        "hq": { "echelon": "division", "type": "headquarters", "seatId": "blue:fulda", "commandScope": [] },
        "source": "explicit"
      }
    ]
  },
  "lossLedger": {
    "schemaVersion": 1,
    "records": [
      {
        "id": "loss-1",
        "allocation": "aggregate",
        "targetNodeId": "us-3ad",
        "targetDeploymentId": "blue-3ad-main",
        "personnel": 10,
        "equipment": { "m1-tank": 2 },
        "hour": 3,
        "source": "3B"
      }
    ]
  },
  "commandRelations": {
    "us-3ad-2bde": { "nodeId": "us-3ad-2bde", "superiorNodeId": "us-3ad-1bde", "kind": "temporary" }
  }
}
```

- `DeploymentEntity.kind`：`formation`、`detachment`、`headquarters`；`hq` 含级别、类型、可选 `seatId` 与可选显式 `commandScope`。
- **包含节点去重**：一个部署实体包含其锚定节点的永久子树，但排除更下层其他部署实体锚定的整棵子树。未独立部署节点继承最近祖先部署位置。
- **归建**：删除部署实体；更深层嵌套部署保留。删除/新增后自动同步 `units` 兼容投影。归建时聚合损失记录保留，按 `targetNodeId` 归属到合并后的有效部署实体且只扣一次；再次拆分同一锚点时损失随该锚点带走，仍只扣一次。
- **拆分守恒与未分配聚合损失**：拆分（新增独立部署实体）前检查父部署中是否存在无法安全归属的聚合损失。若聚合损失锚定在父部署或拟拆出节点的严格祖先，拆分无法确定拆出子树的实际剩余兵力，拒绝并抛出 `UNRESOLVED_AGGREGATE_LOSS`；错误消息与 `details` 至少包含部署实体 ID/名称、拟拆出节点 ID/名称、未分配人员损失、未分配装备损失及原因，失败不修改正式状态。损失已经明确锚定在拟拆出节点自身或其内部子树时允许随拆分带走；已独立部署实体上的聚合损失不影响其他部署内部拆分；明确直属战损已反映在节点 `direct` 中，允许正常拆分。不得按比例摊派聚合损失。
- **指挥部**：`organicStrength` 只取指挥部锚点节点直属数量（扣除该节点聚合损失）；`commandedUnits` 返回其永久子树/临时指挥链接/显式范围下的其他独立部署实体；`commandedStrength` 按节点集合去重汇总，不把下级汇总当作本级直属。
- **临时指挥**：`commandAssignments` 保持 `Record<nodeId, SeatId>` 兼容 `effectiveSeat/canCommand`；`applyTemporaryAssignment`、`releaseTemporaryAssignment` 增加跨阵营与重复拒绝；`commandRelations` 支持单元间临时指挥链接，`assignTemporaryCommand` 拒绝自身/后代/链路循环、重复与跨阵营。

## 4. 人员装备权威来源与损失处理

- **唯一权威**：`state.formations` 的节点直属 `direct` 数量 + `state.lossLedger`。`state.units` 只是部署实体的兼容投影，由 `syncUnitProjection` 在损失、部署变化和移动后同步，不再独立记第二套账。
- **统一损失可用量校验**：`applyLoss` 在修改任何权威数量前一次性校验全部字段——损失数量为非负整数；明确节点的直属库存足够；所属有效部署/编制范围的实际可用余额足够（已扣除既有聚合损失和直属损失）；未知/歧义数量的相关余额不能确认时拒绝；不同装备别名先按目录合并到稳定 ID 再核对。任一人员或装备项失败整笔拒绝且不修改原状态；相同损失事件 ID 以 `DUPLICATE_LOSS` 拒绝重复扣减；已在账本中的同一聚合记录只计一次。
- **节点直属损失**：`applyLoss(state, { formationNodeId, personnel, equipment })` 直接扣减该节点直属数量；单节点部署亦走直属扣减并记录 `allocation: "direct"`；余额不足拒绝且不修改原状态；装备键按目录别名归一。
- **部署级聚合损失**：目标部署包含多个编制节点且未指定 `formationNodeId` 时，记录 `allocation: "aggregate"`，不修改任何连/排直属数量，查询明确返回 `unallocatedLoss`；当前作战兵力 = 部署包含节点直属汇总 − 聚合损失。余额校验先按别名合并再核对部署当前实际余额，不允许负库存或超额扣减。
- **既有裁判输入兼容**：`EngagementInput.attackerLoss/defenderLoss` 仍按单位/部署 ID 传入，由 `3B` 阶段调用统一损失函数；师/旅/营级合成损失记录为聚合未分配损失。若未来裁判能给出明确受损节点，应传 `formationNodeId`（API）或在裁判输入中扩展节点字段；不得把聚合损失自动分摊给排。跨回合损失事件 ID 形如 `${campaignId}:H${window.startHour}:${engagement.id}:${unitId}:${attacker|defender}`，包含战役、回合、交战、受损单位与角色，避免不同回合复用交战编号时冲突；同一回合重复提交仍由签署摘要与提交幂等保护，不重复扣损。
- **兼容投影字段策略**：`syncUnitProjection` 每次重算 `id/name/side/formationNodeId/location/personnel/equipment/losses`，`symbol` 在既有单位缺失时按编制推导；单位自身的持久元数据（例如主分支新增的 `combatRadiusKm`、既有 `symbol` 及任何其他扩展字段）从既有 `state.units[id]` 深拷贝保留，不从编制树伪造。显式部署状态会移除已不存在部署实体的过期 `units` 投影键。
- **全局一致性校验**：`validateOperationalConsistency(state, { catalog? })` 在发现不一致时抛出 `INCONSISTENT_OPERATIONAL_STATE`（`error.issues` 含分项），`checkOperationalConsistency` 返回 `{ ok, issues, deployedStrength, unassignedStrength, totalStrength, permanentStrength, entityIds, includedNodeIds, unassignedNodeIds }` 不抛异常。检查部署实体 ID/锚点唯一与引用存在、节点不被多个实体占有、损失账非负且 ID 唯一、聚合损失分配归属唯一不跨实体重复、未分配损失不超过可用库存且未在未知数量上强行扣减、`units` 投影与权威余额/累计损失一致、直属数量/聚合损失/实际余额可相互解释、临时配属/指挥链接合法；尚未部署的预备部队在 `unassignedNodeIds`/`unassignedStrength` 单独核算，不遗漏。关键状态变更（`deployFormationNode`、`reattachFormation`、`moveDeployment`、`applyLoss`）默认在提交前执行该校验（测试可通过 `validateConsistency: false` 关闭以测量原始路径）。
- **历史一致**：`stateAfter` 保存当时完整部署/配属/损失账/单位投影引用；重复提交由既有签署摘要与幂等提交保护；失败试算只操作副本；`parseRoundHistory` 还原外置编制后重算历史摘要。

## 5. 公开查询接口（TypeScript）

入口：`import { ... } from "./src/deployment/index.js"`（编译后 `dist/src/deployment/index.js`）。状态参数为 `DeploymentStateView`，`CampaignState` 结构兼容。

```ts
import {
  getFormationSubtree, getDirectStrength, getPermanentFormationStrength,
  getCurrentOperationalStrength, getEffectiveHeadquarters,
  getEffectiveDeploymentLocation, getHeadquartersCommandedUnits,
  listIndependentDeployments, getMapEntityForUnit,
  getFormationNodesInMapEntity, getHeadquartersProfile,
  getDeploymentStrength, listMapEntities,
} from "./src/deployment/index.js";

const subtree = getFormationSubtree(state, "us-3ad-1bde");          // 完整编制子树 FormationTree
const direct = getDirectStrength(state, "us-3ad-1bde");             // 本级直属（人员+装备）
const permanent = getPermanentFormationStrength(state, "us-3ad");   // 永久建制汇总（不去重部署）
const current = getCurrentOperationalStrength(state, "us-3ad");     // 当前作战兵力（锚定部署则去重并扣聚合损失）
const hq = getEffectiveHeadquarters(state, "us-3ad-1bde-1bn-a-2");  // 最近有效指挥部
const location = getEffectiveDeploymentLocation(state, "us-3ad-1bde-1bn-a-2"); // 有效部署位置（可继承）
const commanded = getHeadquartersCommandedUnits(state, "blue-3ad-main");       // 指挥部实际所辖独立单位
const entities = listIndependentDeployments(state);                 // 全部独立部署实体
const mapEntity = getMapEntityForUnit(state, "blue-3ad-main");      // 地图实体（map:<deploymentId>）
const nodes = getFormationNodesInMapEntity(state, "map:blue-3ad-main"); // 地图实体包含的编制节点（已去重）
```

每项汇总含 `personnel`、`equipment` 的 `AggregateQuantity`（`total/knownValue/estimatedValue/complete/hasUnknown/hasAmbiguous/missing`）、`includedNodeIds`、`unallocatedLoss` 与 `complete`。`getHeadquartersProfile` 返回 `organicStrength/commandedUnits/commandedStrength/seatId/commandScope`。旧状态无 `deployments` 时，以上接口从 `units` 推导部署视图（`source: "legacy-derived"`），无写盘副作用。

查询口径：

| 接口 | 语义 |
|---|---|
| `getDirectStrength` | 本节点直属数量（不递归，不扣未分配聚合损失） |
| `getPermanentFormationStrength` | 永久编制子树汇总（包含独立部署下级，不扣部署级聚合损失） |
| `getCurrentOperationalStrength` | 当前作战兵力：任意层级均排除其子树内全部独立部署实体，再扣除作用于所得集合的聚合损失；节点自身锚定部署时等价于该实体包含集合 |
| `getDeploymentStrength` | 指定部署实体实际包含的节点集合（已排除更深层独立部署）扣除其聚合损失 |
| `getHeadquartersProfile` | 分别统计指挥部本级直属与所辖单位/兵力 |

```ts
import {
  validateOperationalConsistency, checkOperationalConsistency,
} from "./src/deployment/index.js";

const report = validateOperationalConsistency(state, { catalog });
// 失败抛 DeploymentError { code: "INCONSISTENT_OPERATIONAL_STATE", issues: [...] }
const diagnostic = checkOperationalConsistency(state, { catalog });
console.log(diagnostic.ok, diagnostic.unassignedNodeIds, diagnostic.totalStrength);
```

其他编制操作入口：`createNode`、`updateNode`、`deleteNode`（默认拒绝删除根节点或有下属节点，`{cascade:true}` 删除子树）、`moveNode`、`attachSubtree`、`cloneSubtree`、`instantiateTemplate`、`getAncestors`、`getDescendants`、`getDirectChildren`、`queryByEchelon`、`compareNodeToStandard`、`compareDocumentToStandard`、`summarizeNode`、`summarizeFormationDocument`。

### R2 六维只读视图（合成验证）

`src/deployment/combat-power.ts` 的 `readFormationCombatView` 从指定战局摘要读取装备与人员定义。`deployed` 按当前有效部署去重，`permanent` 按永久隶属汇总直属余额，`ideal` 使用独立满编树，缺少满编资料时不偷用当前余额。同一编制按本级、最近编制上级、剧本默认解析整组训练；补入新人员按人数加权，换装不变更训练。六维只乘直属训练一次。

传入已授权 `visibleNodeIds` 可在全树解析后裁剪明细，不会因不可见上级而改变获准节点战力。`contributions` 保留直属节点、库存和配员依据；部署级聚合损失无法唯一归属时标记 `UNALLOCATED_LOSS`，不返回可用的战力合计。归建不产生新账。编制和部署均保持只读，按各时间线快照查询。此视图尚未接入玩家工作台或正式 R2 结算。

## 6. 军事符号渲染接口

`src/orbat/symbols.ts` 使用 `milsymbol@3.0.6`（MIT）生成 15 位 SIDC SVG：

```ts
import { renderMilitarySymbol, renderMilitarySymbolSvg, buildSidcForNode } from "./src/orbat/symbols.js";

const rendered = renderMilitarySymbol(node); // { key, sidc, branch, viewBox, inner, fallback? }
const svg = renderMilitarySymbolSvg(node, { width: 72, height: 64, title: "A坦克连" });
```

- 覆盖装甲、步兵、机械化步兵、装甲骑兵/侦察、炮兵、防空、工兵、通信、运输、后勤、维修、医疗、指挥部等兵种；级别码写入 SIDC 第 12 位，由 `milsymbol` 绘制 X/XX/XXX/III/II/I/点状级别标记，不使用汉字代替级别符号。
- 阵营配色：蓝方 `#21456b` 框/图标 + `#e6edf5` 填充；红方 `#7b3030` + `#f5e7e5`；低饱和扁平风。`renderMilitarySymbol` 结果按 `sidc|side` 缓存，`clearSymbolCache()` 可清空；未知兵种/非法 SIDC/渲染异常返回明确回退符号及 `fallback` 标记，并触发 `orbat.render_failed` 诊断。
- 视图数据 `OrbatViewData.symbols` 已包含预渲染的 `{ viewBox, inner }` 符号缓存，浏览器组件无需直接依赖 `milsymbol` 运行时或任何 CDN；未来主地图若需客户端绘制，可直接复用同一 `symbols` 缓存或调用 Node 侧 `renderMilitarySymbol`。

## 7. 编制图组件挂载与事件

组件文件：`assets/orbat/orbat-view.js`（ES 模块），依赖同目录 `orbat-view-model.js`、`orbat-view-render.js`、`orbat-view-interactions.js`；所有样式写在 SVG 属性中，不注入全局 CSS。静态路径约定为 `/orbat/orbat-view.js` 等（主服务可映射到 `assets/orbat/`）。

```html
<div id="orbat-host" style="width:100%;height:640px"></div>
<script type="module">
  import { createOrbatView } from "/orbat/orbat-view.js";
  const host = document.getElementById("orbat-host");
  const view = createOrbatView(host, {
    data: orbatViewData,              // 由 /api/orbat 或 buildOrbatViewData 生成
    initialExpandLevel: "brigade",    // 默认展开到旅；也可 "battalion"/"company"/"platoon"
    onSelect(nodeId) { /* 更新详情面板；不要在此直接改正式存档 */ },
    onLocate(nodeId) { /* 向主地图发出定位请求；组件不接触主地图对象 */ },
    onRender(info) { /* { durationMs, visibleNodes, hiddenNodes, totalNodes, renderCount } */ },
  });
  view.setData(nextData);
  view.select("us-3ad");
  view.focus("us-3ad-1bde-1bn-a-2"); // 自动展开祖先并居中高亮
  view.expandToLevel("platoon");
  view.expandNode(id); view.collapseNode(id); view.toggleNode(id);
  view.expandAll(); view.collapseAll();
  view.fit(); view.resize();
  view.requestLocate(id); view.locateSelected();
  const svgText = view.exportSvg();
  const state = view.getState(); // 调试/验收：选中、变换、可见节点、折叠集合、布局尺寸
  view.destroy(); // 移除监听、ResizeObserver、DOM；可重复调用
</script>
```

- 拖动平移、指针锚定滚轮缩放（0.005–4）、适应窗口、点击选中、节点折叠/展开、搜索（`view.search(query)` 或页面自建搜索）与 SVG 导出已由组件/验收页覆盖。
- 容器尺寸变化由 `ResizeObserver` 自动触发 `resize()`；销毁后释放全部监听并清空自身 SVG，不污染宿主页面其他区域。
- 地图定位对接：主 Agent 在 `onLocate(nodeId)` 中调用主地图聚焦/居中并高亮对应 `getMapEntityForUnit(state, nodeId)?.id`；页面只负责展示回调结果，不直接操作主地图。`onSelect(nodeId)` 可用于联动详情面板。
- 数据格式 `OrbatViewData`：`{ schemaVersion: 1, documentId, rootId, title, notice?, synthetic?, meta, nodes: Record<id, OrbatViewNode>, symbols: Record<key, { viewBox, inner }> }`；每个节点包含 `parentId/childIds/name/shortName/callsign/side/system/country/echelon{id,label,symbol,code}/branch/type/symbolKey/sidc/layoutHint/direct/permanent/operational/standard?/deployment?`。`buildOrbatViewData(document, { catalog, state, logger })` 可直接从任意 `FormationDocument` 生成。

## 8. 主 Agent 接入需求

本轮不修改主工作台/主服务，主 Agent 可按以下最小步骤接入：

1. **静态资源**：将 `assets/orbat/` 作为静态目录提供（至少映射 `/orbat/orbat-view.js`、`/orbat/orbat-view-model.js`、`/orbat/orbat-view-render.js`、`/orbat/orbat-view-interactions.js`），或把组件作为 ES 模块引入工作台；无需引入框架或 CDN。
2. **数据 API**：在现有主服务增加只读路由（示例 `GET /api/orbat?nodeId=`），使用 `buildOrbatViewData(state.formations, { catalog, state, logger })` 返回 `OrbatViewData`。编制图验收服务 `src/orbat/viewer-server.ts` 已提供可参考实现（`GET /api/orbat`、静态页、`HEAD/GET` 只读，POST 405）；主 Agent 也可直接使用该独立服务做验收，端口默认 4174，不影响主复盘 4173。
3. **资源加载**：读取 `assets/orbat/equipment-catalog.json` 与 `assets/orbat/templates/us-army-1980.json`（或存档 `resources/catalog|templates/<digest>.json`）；`formation.json` 中的 `equipmentCatalogRef`/`templatesRef` 提供摘要校验。
4. **挂载组件**：使用 `createOrbatView(container, { data, onSelect, onLocate, ... })`；容器需有明确宽高（flex/grid）。将 `onLocate(nodeId)` 接到主地图定位/高亮 `getMapEntityForUnit(state, nodeId)`；将 `onSelect(nodeId)` 接到详情/联动面板。
5. **新战役状态**：若主工作台要使用完整师级编制，使用 `buildSampleState()` 或从 `assets/orbat/us-3ad-synthetic/formation.json`、`deployments.json` 构造 `CampaignState`（`buildSampleState` 会调用 `syncUnitProjection` 生成 `units` 兼容投影）；旧两轮演示场景 `assets/scenario/` 保持不变。
6. **日志**：将现有 `Logger` 传入 `buildOrbatViewData`、`importOrbatPayload`、`deployFormationNode`/`reattachFormation` 等接口即可获得 `formation.*`、`deployment.*`、`orbat.render_failed` 事件；日志白名单已过滤敏感字段。

## 9. 存档兼容方案

- **旧存档读取**：`schemaVersion: 1` 信封、旧 `FormationDocument`（无 `schemaVersion`/新字段）、`state.units` 无 `deployments/lossLedger` 均直接可读；查询接口从 `units` 推导部署视图。旧快照无资源引用，不产生额外文件。`validateOperationalConsistency` 对旧版无部署字段状态按旧 `units` 口径兼容校验，不会强制要求新增字段。
- **新存档**：状态含 `dataVersion: 2`（可选）与新字段；大型编制文档外置 `resources/formations/<sha256>.json`，快照和历史只保存引用与摘要；`opening.json`、`states/*.json`、`history/*.json` 均通过 `hydrateState` 在读取时校验并还原。装备目录/模板按摘要写入 `resources/catalog|templates/<digest>.json`，跨回合复用不重复写。
- **旧存档兼容影响**：上一版可能在“聚合损失后拆分”或“聚合+直属超额扣损”下写出不一致状态；本轮不自动改写旧文件，读取仍按原数据结构兼容进行。若需诊断此类既有存档，请显式调用 `checkOperationalConsistency`；新的写操作在关键边界执行 `validateOperationalConsistency`，会在提交前拒绝继续破坏守恒。
- **失败保护**：资源缺失或摘要不一致时 `loadPublishedCampaign`/`parseRoundHistory` 明确抛出 `STORAGE_READ_ERROR`，不回退到猜测数据；提交中断仍由既有指针与恢复机制处理，资源目录不参与孤儿文件清理。
- **历史恢复**：`history.stateAfter` 中的编制、部署、指挥配属、损失账、`units` 投影均反映提交当时状态；`buildTimeline`/只读复盘不读取后续变动，也不暴露私令、候选、冻结原令或日志。

## 10. 验收命令与样例

```bash
npm run build
npm test
npm run demo
npm run orbat:sample      # 重新生成 assets/orbat/us-3ad-synthetic 资产
npm run orbat:viewer      # 启动独立编制图验收页 http://127.0.0.1:4174/
npm run orbat:benchmark   # 输出性能 JSON 并写 .runtime/orbat/benchmark.json
openspec validate --all --strict
```

完整师级合成样例：`assets/orbat/us-3ad-synthetic/formation.json`（426 节点、实际+标准各 426、深度到排、23 类装备、6,704 人、1,824 件装备；标记 `synthetic`/`estimated`，非历史实数），部署样例 `deployments.json`（师主力/第2旅/第3旅第1坦克营三个独立实体）。性能数据由 `npm run orbat:benchmark` 实时报告。

## 11. 已知限制

1. **合成数据性质**：师级样例仅按 1980 年代美军装甲师组织风格构造，所有数量为合成估算；不是第 3 装甲师真实战斗序列或历史实数，不得作为史实依据。
2. **聚合损失限制**：现有合成裁判输入只给单位/部署级损失时，多节点部署损失记录为未分配聚合损失，不细分到连排；此时拆分该部署内子树会被 `UNRESOLVED_AGGREGATE_LOSS` 拒绝（除非损失已明确锚定在拟拆出节点自身/内部）。若需要精确到排的损失与拆分，需裁判/接口提供明确 `formationNodeId`，或后续增加可追踪的损失归属分配机制。
3. **兼容格式边界**：`mil-org`/`mil-bundle` 通过 `custom.dashtofulda`/`custom.orbat`/装备项扩展保存内部 ID、来源、证据状态、模板与目录别名；Army_Editor 上游不保证保留未知扩展字段，`lossReport` 会明确列出限制。未在真实 Army_Editor 网页执行导入实测，仅基于其公开字段与 dsh-orbat-workbench 兼容格式验证。
4. **主工作台/主地图未接线**：本轮未修改主工作台、主地图与 `src/viewer/server.ts`；编制图组件、数据 API 与地图定位回调需由主 Agent 按第 8 节接入。地图按屏幕间距聚合与兵牌视觉仍由主 Agent 实现。
5. **指挥部/决策席位**：提供 `seatId` 与配属接口，但未实现 DM-GA-GM 运行时或决策人管理 GUI。
6. **性能规模**：完整师 426 节点全部展开时视图数据约 1.25 MB、浏览器首屏数据构建约 0.5 s、全展开渲染约 60 ms（Node 26/Chromium 159 环境）；数十个师同时挂载时建议按需加载单个师数据并复用符号缓存；未做数百个师同时前端渲染压力验收。
7. **旧版历史摘要与旧存档**：旧存档文件按原样读取，不进行自动写盘迁移；新写入使用新状态结构与资源引用。若旧文件已被外部工具改写导致摘要不一致，会按既有规则拒绝。旧版可能写出的不一致兵力账本不会被静默“修正”，需通过 `checkOperationalConsistency` 识别再由主 Agent 决定迁移策略。
8. **主分支兼容准备**：本轮测试已改用合法红蓝对立阵营交战数据，避免主分支同阵营校验冲突；部署投影保留 `combatRadiusKm` 及其他单位扩展字段，但主地图实际作战半径显示与深色界面适配由主 Agent 在合并后完成。
9. **军事符号细节**：`milsymbol` 版本 3.0.6，SIDC 采用友军矩形框并按阵营着色；部分兵种（如维修/后勤）共用近似功能码，具体图标细节以 `milsymbol` 输出为准；若需要严格 APP-6 专用符号可在 `symbols.ts` 扩展映射。

## 12. 来源与许可

- 编制字段/证据状态/横纵子树布局与兵牌尺寸常量参考并适配自项目所有者仓库 `dsh-orbat-workbench`（MIT License，Copyright (c) 2026 M.Hikari 与 ORBAT Workbench contributors）。其编辑器兵牌样式参考 Army_Editor 1.8.0（BiliBili@勘茶Kchs_ 与 DeepSeek，上游未声明标准许可证），本项目的组件为独立浏览器 DOM/SVG 实现，不是上游截图或像素级复刻。
- 军事符号绘制使用 `milsymbol@3.0.6`（MIT）。
- 运行时不依赖 `dsh-orbat-workbench`、`WorldSimulator`、`old/` 或任何网络 CDN；`old/` 仅作只读调查且排除出 Git。
