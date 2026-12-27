# Proposal

## Why

同一战役工作台，GM 已登录且能看地图，点「时间线」却得到 401 和“请从本机主持工作台打开时间线”；换主推能打开，却也看不到已签署、待发布的 H+4 结果。主持人需要在发布前查清每场战斗发生了什么，而不是先改变正式战局才能核查。

## What Changes

- 只保留一套主持工作台。主推以自身身份进入，使用其已有主持权限；GM 可直接打开获授权的时间线，无需切换账号。保留登录，明确显示当前身份、正式时钟、所选时点及发布状态。
- 让底部时间条与「战役时间线」共用同一选择。正式历史、本轮进度、试算内事件分层展示；支持从侦察回执、确认与冻结、试算、交战段一路查到签署和正式发布。
- 点选事件联动地图、原令与执行、交战详情和战损。区分已记录的位置、仅能定位的事件和缺失资料。试算失败及历次重试可追溯；待发布战果不并入正式战损、战报或胜负。
- 查看与操作分别授权。更正、建分支、重推、切线、签署、发布和回退保留各自门禁。清查时间线、审阅、通信等面板的入口和错误提示，区分“模拟某席所见”和“整个工作台权限受限”。

## Capabilities

### New Capabilities

- `gm-timeline-review`：主持人按授权浏览正式节点与轮内事件，核对候选战果，保持查看与正式推进相互独立。

### Modified Capabilities

无。沿用[正式提交与恢复规则](../../specs/campaign-continuity/spec.md)。补充[工作台复盘](../externalize-fulda-command/specs/gm-battle-review/spec.md)与[分支管理](../add-campaign-branch-replay/specs/campaign-continuity/spec.md)之间的查看路径，不改变原有管理权限。

## Impact

- 关联 [TODO-055 地图复盘](../../../docs/todo/central-front.md#todo-055)和 [TODO-014 分步主持](../../../docs/todo/game-master.md#todo-014)。涉及 `src/viewer/`、`src/runtime/`、`src/review/`、`assets/viewer/` 及浏览器回归。
- 复用现有战役服务、正式历史、工作记录和已保存的试算。无新 GUI、无存档迁移、无规则变化，不改 DM/GA 使用的分席 MCP，不授予自动发布权。本变更不代替实际战役验收。
