## Why

当前同地部队在北约和华约的聚合方式不同，缩小后难以准确判断数量。服务端口冲突和新变更遗漏检查项也会增加演练准备成本。

## What Changes

- TODO-039：双方均按席位聚合；大幅缩小时按阵营、区域仅显示实际可见单位数，支持展开、配色和图例。
- TODO-041：启动冲突时提供安全复用、换端口或取消的明确选择。
- TODO-046：在 OpenSpec 规划中提示本项目适用的检查项，保留中文写作约定。

## Capabilities

### New Capabilities

- `map-counter-display`：随缩放切换单位、席位与阵营数量视图。
- `workbench-startup`：识别本机服务并处理端口占用。
- `change-checklist`：变更规划与验收提示。

### Modified Capabilities

无。地图展示不改变兵力、裁判或可见性规则。

## Impact

涉及 `assets/viewer/`、剧本显示配置、`src/viewer/`、启动器、`openspec/config.yaml` 和开发说明。三项可分别验证和回退。
