# Design

## Context

基线 `632e5b3` 的编制数据使用 `FormationTree { root_id, nodes[] }`，节点仅含 `id`、`parent_id`、`name`、`direct.personnel` 和 `direct.equipment`。`CampaignState` 另有 `units`（`OperationalUnit`）保存位置、人员装备与损失。试算损失直接修改 `units`，不改编制树，长期会形成两套兵力账。`commandAssignments` 仅把节点映射到指挥席。本轮需要在不破坏现有六席、冻结、试算、签署、历史恢复和只读复盘的前提下，补齐完整编制、部署、互操作和图形化编制图。

调研结论：

- `dsh-orbat-workbench` 使用 Army_Editor 1.8.0 兼容节点（`name/type/echelon/personnel/equipment/children/custom`），`mil-org` 为单树包装，`mil-bundle` 为多树与装备库包装；引用 `milsymbol`（MIT）按 15 位 SIDC 绘制军标；横向/纵向子树布局以 120×120 兵牌、子节点横向并排或纵向叠放、底部向上计算包围盒。其证据命名空间 `custom.orbat` 和装备项 `orbat` 区分 `actual/standard/estimate/unknown/legacy-ambiguous`。
- WorldSimulator `military-formation.ts` 强调按稳定 ID 保存实际与标准编制、直属数量递归汇总、缺报保留已知小计和完整性标记，以及导入对账；不引入其宏观经济与人口系统。
- 旧富尔达项目中，母建制装备组和分牌损失归母账、未知人数不补零、`subunits` 只是文本说明，不能据此生成稳定节点；本轮只参考这些原则，不复制旧包。

## Goals / Non-Goals

目标：任意深度、多体系编制模型；装备目录与模板；独立部署与归建；临时指挥；统一损失账；兼容导入导出；可交互编制图；完整到排的合成师样例；严格测试与集成文档。

非目标：新的战斗裁决算法、DM-GA-GM 运行时、大模型接入、地图缩放聚合与主工作台导航、完整历史战斗序列、宏观经济/政治/人口。主工作台与主地图文件不修改，只提供稳定接口与集成说明。

## Decisions

### 1. 扩展既有 FormationTree，保持字段兼容

保留 `FormationTree { root_id, nodes[] }` 与 `FormationDocument.ideal`，新增可选字段：`schemaVersion`、`documentId`、`equipmentCatalogRef`、`templatesRef`、`metadata`。节点新增可选 `short_name`、`callsign`、`side`、`country`、`system`、`echelon`、`branch`、`type`、`symbol`、`source`、`metadata`、`template_id`、`layout`。旧文件缺省字段按旧语义读取，不做强制写回。`validateFormationTree` 增加重复 ID、循环、未知父节点、根节点、数量合法性检查，以及可选的阵营一致性检查（父节点与子节点均声明 side 时必须相同，跨阵营隶属报 `CROSS_SIDE_PARENT`）和层级/数量/符号结构校验。算法不写死军师旅团营连排层级；层级表仅用于显示标准符号与布局提示。

节点 `direct` 始终表示本级直属当前数量；上级汇总递归计算，父节点不得再填子节点汇总。数量状态沿用 `known/estimated/unknown/ambiguous`：`unknown` 与 `ambiguous` 不计入合计、不补零，汇总返回 `complete=false` 与 `missing[]`；`estimated` 计入合计并单列 `estimatedValue`。新增 `source` 可记录 `synthetic/estimate/unknown/actual/standard` 等来源性质与说明。

### 2. 装备目录稳定标识与模板

装备目录为独立 JSON：`{ version, items: { [id]: { id, name, aliases[], category, systems[], source, metadata? } } }`。目录校验拒绝重复 ID、重名/别名冲突和非法数量；提供按 ID、名称、别名解析和目录合并。编制节点 `direct.equipment` 以装备稳定 ID 为键；旧数据中的旧键在需要时通过目录别名解析，不新造重复条目。

模板库为独立 JSON：`{ version, templates: { [id]: { id, name, version, source?, tree } } }`。`instantiateTemplate` 与 `cloneSubtree` 复制子树并为全部节点生成唯一新 ID（默认 `prefix + 序号/随机 UUID`，可注入 ID 工厂），返回 `idMap`，不修改原模板；实例保留数量状态、来源与扩展元数据。`moveNode` 校验目标存在、非自身、非后代、非根、同阵营；`deleteNode` 默认拒绝删除根节点或有下属的节点，显式 `cascade` 才删除子树。

### 3. 永久编制、指挥配属、部署与地图实体分离

- **Formation**：`state.formations`，永久组织树，节点 `parent_id` 不被部署或临时指挥改变。
- **CommandAssignment**：`state.commandAssignments` 保持 `Record<nodeId, SeatId>` 兼容 `effectiveSeat/canCommand`；新增可选的临时指挥链接（`state.commandRelations`）用于单元到单元的临时作战隶属，校验同阵营、非自身/后代/祖先、重复和循环。`applyTemporaryAssignment` 保持签名；新增 `assignTemporaryCommand`、`releaseTemporaryAssignment`、`effectiveCommandChain` 等；非法跨阵营、重复和循环返回稳定错误码并记录 `deployment.validation_failed`。历史恢复沿用 `stateAfter` 中的配属与链接快照。
- **Deployment**：`state.deployments` 保存显式独立部署实体列表，每个实体引用 `formationNodeId` 根节点、位置、阵营、类型（formation/detachment/headquarters）和名称。未显式部署的下级继承最近祖先实体的部署。一个实体的包含节点 = 其根子树减去更下层其他部署实体根的子树；因此独立部署的下级不会在上级实体兵力中重复计入，永久编制查询仍能看到全部下级。归建删除对应部署实体；多级嵌套独立部署保持各自实体。旧战役状态没有 `deployments` 时，从 `state.units` 按 `formationNodeId` 合成部署视图，不写回旧存档。
- **MapRepresentation**：地图实体 ID 稳定为 `map:<deploymentId>`，只由部署实体派生，不参与持久化。地图显示聚合由主 Agent 负责。

### 4. 指挥部

部署实体 `kind="headquarters"` 时附带 `headquarters` 信息：`echelon`、`type`、`seatId?`、`commandScope?`。指挥部自身直属兵力取 `formationNodeId` 的直接数量；所辖单位按显式 `commandScope`、临时指挥链接和永久下属/当前配属查询。查询接口明确返回 `organicStrength` 与 `commandedUnits`/`commandedStrength`，两者不混同。

### 5. 权威兵力与损失账

编制树 `direct` 为唯一权威直属数量，`units` 降级为部署实体的兼容投影，由同步函数在损失/机动/部署变化后更新。`state.lossLedger` 记录损失事件：

- 目标明确到单一编制节点（旧示例单位一一对应，或裁判给出 `formationNodeId`）时，直接扣减该节点直属已知/估算数量并记录 `allocation: "direct"`；不得扣成负数，未知数量不能直接吸收损失。
- 目标为多节点部署实体（如师/旅级合成损失）且未指定受损下属节点时，记录 `allocation: "aggregate"` 的部署级损失，不向排/连分摊，不冒充真实裁定；当前可用数量按编制汇总减去对应聚合损失计算，仍保留累计损失与完整性。
- 同一 `lossId` 重复提交被拒绝；提交幂等由既有签署与指针机制保证，试算失败只改副本。历史快照包含当时的编制树、部署、配属、损失账与 `units` 投影，恢复时自洽。
- 旧战役状态直接扣减单节点直属，保证现有两轮演示与时间线数值不变。

`units` 投影与部署/编制同步后，读取接口始终从编制树和损失账重新计算当前作战兵力，避免两套账。

### 6. 历史存档与外部资源

旧存档 `schemaVersion: 1` 与旧编制字段继续可读；新字段均可选，缺失时按旧行为推导。新增 `state.dataVersion = 2`（可选）与新状态结构。为控制大型编制存储：

- 当实际编制文档序列化超过阈值（16 KiB）时，将完整编制文档写入 `resources/formations/<sha256>.json`（内容寻址、已存在则复用），快照与历史中的 `formations` 保存 `{ "$resource": "formation-document", "digest", "nodeCount", "schemaVersion": 2 }` 引用而非整树；加载时校验摘要并还原完整结构后再验历史摘要。小型旧样例仍内嵌，保持原有测试与文件形状。
- 模板库与装备目录不嵌入每轮状态，只在 `FormationDocument` 保存 `equipmentCatalogRef`/`templatesRef`（`id/version/digest/source`）；新验收战役通过可选 `orbatResources` 在初始化/提交时写入 `resources/catalog-<digest>.json`、`resources/templates-<digest>.json` 并去重。若资源缺失或摘要不符，加载明确报错而不静默替换。
- 快照不含地图、图形、完整历史或私令；`stateAfter` 仅保存恢复所需状态。

### 7. 编制互操作

实现 `src/orbat/interop.ts`：自动识别原生编制文档、裸树（Army_Editor 节点树）、`mil-org`、`mil-bundle`、WorldSimulator `orbat-native-v1` 风格嵌套树。导入时：

- 有稳定 ID（`id`/`nodeId`）则校验唯一性后保留并记录 `idMapping`；无 ID 按路径生成稳定实例 ID 并输出映射；不静默丢弃隶属关系。
- 人员装备数量按证据状态映射：`actual/standard -> known`、`estimate -> estimated`、`unknown -> unknown`、`legacy-ambiguous -> ambiguous`；无证据的正数为 known，无证据零按旧资料歧义标记并报告，不冒充确认零。
- 名称/别名按目录解析到稳定装备 ID；目录缺失的装备创建确定性的新目录项并记录映射与丢失/假设报告。节点扩展字段、来源、标准模板与 `custom.orbat` 证据保留在 `source`/`metadata`。
- 导出支持原生无损、`mil-org`（单文档）、`mil-bundle`（多文档 + 装备库）；Army_Editor 兼容导出把内部 ID、来源和证据写入 `custom` 扩展命名空间并同时提供 `custom.orbat`，返回逐项 `lossReport`（如上游不保证保留扩展字段、单文档格式不含模板等）。往返测试覆盖三种格式。

### 8. 图形化编制图

- Node 侧 `src/orbat/symbols.ts` 使用 `milsymbol@3.0.6`（MIT）生成 15 位 SIDC 的 SVG，兵种映射装甲/步兵/机步/装甲骑兵/侦察/炮兵/防空/工兵/通信/运输/维修/医疗/后勤/指挥部，梯队映射战区/集团军群/集团军/军/师/旅/团/营/连/排/班/分队。级别符号由军标绘制，禁止用汉字级别代替。
- `buildOrbatViewData` 输出自包含 JSON：节点树、直属/永久/当前/标准汇总、装备明细、符号缓存（按 SIDC+阵营预渲染的 `viewBox` 与内部标记）、部署信息与来源。浏览器组件无需访问网络或主地图。
- 浏览器组件 `assets/orbat/orbat-view.js` 为无框架 ES 模块 + SVG DOM。采用 120×120 兵牌、横向/纵向子树布局（参考 Army_Editor 布局：底部向上计算包围盒、父节点居中、连线正交），默认按节点层级折叠低层；支持平移、指针锚定滚轮缩放、适应窗口、展开/折叠、展开至指定层级、全部展开/折叠、搜索定位、选中高亮、详情回调、`onLocate` 回调与 SVG 导出。组件所有样式内联到 SVG 属性，不写全局 CSS/变量，不访问地图或存档；`destroy()` 移除监听、ResizeObserver 与 DOM。
- 独立页面 `assets/viewer/orbat/` 与 `src/orbat/viewer-server.ts` 提供开发验收服务，不改动现有 `src/viewer/server.ts`。页面展示工具栏、搜索、节点详情（直属/永久/当前/标准）、定位请求日志和导出按钮；真实 Chromium 测试覆盖完整交互。

### 9. 完整师级验收样例与性能

`src/orbat/sample-division.ts` 使用目录与模板生成器构造美军装甲师风格合成样例：3 个机动旅（每旅 2 坦克营 + 1 机步营）、师炮兵（3 个炮兵营）、装甲骑兵中队、防空营、工兵营、通信营、师部连、支援司令部（维修、补给运输、医疗、宪兵、防化）。全部营连排细化到排，节点来源标记 `synthetic`、数量 `estimated` 并附合成说明。生成脚本写入 `assets/orbat/us-3ad-synthetic/formation.json`、`deployments.json`、验收状态与说明。`src/orbat/benchmark.ts` 报告节点数、各级数量、装备条目、文档大小、汇总耗时、视图构建与真实浏览器首屏/展开/折叠/选中耗时。

### 10. 共享模块最小改动与兼容

- `src/simulation/ground-phase.ts`：机动同步更新部署位置；损失改走统一损失账，保留既有 `TrialError` 与失败回滚语义。
- `src/storage/campaign-store.ts` / `commit.ts` / `types.ts`：读取时还原资源引用；写入时按阈值外置编制文档并写资源文件；历史摘要仍覆盖还原后的完整状态。旧存档无引用不受影响。
- `src/review/details.ts` / `timeline.ts`：补充编制/部署详情读取，保持只读投影不暴露私令；旧字段保持。
- `src/scenario/loader.ts`：保持现有两轮合成场景不变，可选扩展资源加载。
- `src/formations/assignment.ts`：保留原函数与返回类型，补充错误码和校验，不删除既有授权能力。

## Risks / Trade-offs

- 师级损失若只给出整师/旅/营级数字，无法知道具体哪个排受损；本设计记录部署级聚合损失并在界面标明未分配，不伪造分配到排。后续若裁判提供明确 `formationNodeId` 可直接扣减。
- 编制文档外置为内容寻址引用后，旧测试对小型快照的形状保持不变；大型快照必须依赖 `resources/formations/` 文件，加载缺少资源时明确失败而不是回退旧数据。
- 兼容导出到 Army_Editor 时，未知扩展字段无法保证被上游编辑器保留；通过 `custom` 命名空间尽量保存并提供丢失报告，不声称与上游网页逐像素或逐字段无损。
- 浏览器 SVG 布局在 400+ 节点全部展开时尺寸较大，使用按需折叠与重排；性能测试记录真实环境数据，不为追求数字牺牲正确性。
- 新增 `milsymbol` 为 MIT 运行时依赖；不引入 React/Vue 等框架。

## Migration / Compatibility

旧 `assets/scenario/` 两轮演示数据、`assets/samples/formation-tree.json`、旧存档与历史文件均可直接读取；`FormationNode` 新字段可缺省。旧单位损失继续映射到单节点直属并同步 `units` 投影，时间线期望值保持。新字段持久化时带 `schemaVersion: 2` 与引用摘要。共享 API 只做向后兼容的增补；若主工作台需要编制图或部署查询，见 `docs/orbat-integration.md`。
