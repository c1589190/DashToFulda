## Context

`command-preview-projections.ts` 把 `parameters.to` 直接放到 `after`。正式执行在 `ground-phase.ts` 调用 `r1-movement.ts` 的 `runMovementPlan`，包含任务延续、时间和速度修正。命令动作不一定具备完整裁判输入。

## Goals / Non-Goals

让地图明确哪些是意图、哪些已经按规则计算。联合分析不替代冻结、主裁决策或签署。此阶段不写前端，不修改 3A/3B/3C 规则和剧本。

## Decisions

1. 保留 `command_preview` 和现有 GET。新增 `command_preview_group` 及只读 GET `/api/runtime/command-preview-group`，沿用认证和响应信封。参数 `openingHour, stage, scope`，范围为 `seat | side | campaign`，对应需要 `seat` 或 `side`。按该范围当前有效版本建立稳定排序的输入集合。返回 `members` 列出意图、版本与摘要，`excluded` 解释未纳入的待澄清等条目。组请求可带 `selectionDigest` 拒绝陈旧选择。席位范围沿用读权限，阵营和全局默认 GM/主推。非本机要求显式认证，本机信任只适用于指定只读 GET。
2. 所有结果沿用 `previewOnly`、`published: false` 及旧摘要字段。新增 `level` 区分 `intent | projected | joint`，各单位保留 `before, after, moved, route, status`，增加 `target, plannedRoute, remainingKm, actionId` 和缺项说明。组内行动引用带意图和版本。无法推算则 `after=before`、`moved=false`、`status=pending_ruling`，未知剩余距离为空。`ready` 不能仅由目标存在决定。`conflicts` 列出稳定码、涉及条目和可见资源。同步派生 diff、警告、计数。
3. 先按回合阶段验证候选、目标、权限和问题。只有明确机动才适配到正式 MovementInput，复用正式时间窗、任务延续、速度因子和路段规则。禁止借旧式直接落点绕开耗时。无明确路线与执行条件时保留目标。侦察、转隶、申请、交战分别按其语义处理。航空沿用真实机场、战区、任务、资源和架次校验，不默认富尔达。接触仅使用第一阶段允许的视角数据。
4. 联合预演在同一隔离副本上按正式规则处理配属、地面冲突、航空优先级和合计预算。复用 `orders/freeze.ts` 中纯校验及现有试算逻辑，缺席或缺裁判条件只报告缺项。完整依据允许内存试算并取差异，不生成正式 trial、收据或签署。缺少裁判数据不得模拟主推批准。
5. 基线从指定局、已发布期初节点和规则读取，不能以当前状态替代。缓存键绑定上述依据、可见性、阶段、范围和有序版本摘要。外部仅返回视角安全的标识。旧版实时重算继续拒绝，历史只读展示已有且可验的结果，否则标不可用。使用有界内存缓存，失败不写缓存。

## Risks / Trade-offs

- 预演和正式机动分歧 → 用同一组机动输入比较终点、轨迹和剩余任务，覆盖跨轮和不同速度。
- 联合计算成本与信息泄露 → 先校验权限与范围，再按需计算。列表允许 `includePreview=false`，命中缓存仍重新鉴权。

## Migration Plan

先扩展单条字段，兼容旧列表，再接入联合查询。回退时停用联合和高阶计算，仅展示明确标注的意图，不恢复虚假抵达结果。
