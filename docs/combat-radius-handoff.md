# 富尔达 1980 作战半径数据交接

请在当前工作区直接补齐正式剧本 `fulda-1980` 的作战半径数据并验证。主 Agent 正在接入地图显示与现有存档。你负责 `assets/scenario/combat-radii.json` 和必要的数据依据文档。保留其他人的工作，不改兵牌聚合、地图代码、战斗规则、存档或正在运行的服务。

先读 AGENTS.md、`openspec/changes/record-local-battles/` 下的设计、任务和 battle-review 规范。以 `assets/legacy/manifest.json` 的 `motherId` 为唯一键，逐一核对全部 111 个母建制，包括开局在图的 88 个和场外的 23 个。核对 `assets/legacy/units/<motherId>/` 的母账、编制、部署和复核记录，结合兵种、实编规模、任务和机动能力研判，注意航空特种单位的分类可能是 recon。六个席位指挥部和机场不属于母建制清单。限制查询范围，不全盘扫描 old/，不复制私令或会话。

文件顶层为母 ID 到记录的 JSON 对象。每条包含 combatRadiusKm、status 和 basis。combatRadiusKm 为正有限数字，单位公里。status 取 documented、estimated、pending 或 not-applicable。后两类将 combatRadiusKm 写为 null，并在 basis 说明原因。不要改变已有 ID。例子如下，数值仅展示字段格式。

```json
{
  "NATO-11ACR": {"combatRadiusKm": 18, "status": "estimated", "basis": "原试玩示意值，待核定"}
}
```

该字段用于选中单位时以当前部署位置为中心绘制范围圈，不影响战斗结算。优先使用剧本明确给出的同口径资料。无直接资料时，说明采用的游戏尺度、估算方法和可核查依据。不要把单件武器射程、补给半径、最大行军距离、侦察距离或飞机转场航程直接当成该建制作战半径。对航空、防空、炮兵、支援和指挥部逐项判断是否适用。缺少依据时保留待核，勿用统一数字凑齐。场外部队即使有值也不补造坐标。保留来源路径、页码或链接，区分历史资料与游戏设定。

交付前用脚本校验 ID 集合与清单完全一致、无重复键、数值及状态合法、依据非空。分别统计在图和场外各状态数量，抽查 NATO-11ACR、NATO-3AD、WP-39GMRD、WP-79GTD 和北德双方单位。报告修改文件、估算口径和仍需 GM 裁定的项目。若 4173 正在运行，可只读检查 `/api/projection` 的当前单位是否取得配置值。无需重开战局。
