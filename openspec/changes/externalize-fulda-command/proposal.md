# Proposal

## Why

在任 DM 已能直接向 GM 提问，但 GM 没有主动联系指定席位的工具，现有问答也没有单独限定直询的可见范围。富尔达双席试推还缺少准确的锁定规则查询、统一的外部 GA 审核与终局通知；主持人要逐轮拼接脚本，地图会因只读开关丢失战果。目标是从 H+0 使用两个真实外部决策席连续推到一方获胜，主持人能在同一张图上核对经过、损失和判胜依据。

## What Changes

- 主推保留接管权，Pi 担任 GM。DM 可直接问 GM，GM 可主动向指定席位发通知或要求回复；GA 负责命令审核、补全与澄清，不是通信中转。
- **BREAKING** 将 DM 和 GA 的模型执行、配置、会话与重试移交指定外部 DSH。按战局、任职和角色隔离工作区；保留程序内的任职、规则、审核、确认、收据与存档。外部链路验收后退役内置执行入口。
- 通过共享 MCP 提供当前局规则与任务、分席简报、审核、确认和主持操作。以程序校验兜底，防止不同收单入口绕过审核。
- 富尔达测试新局拟默认锁定 R2 战斗面 V3。仅对主推已明确预授权的测试局自动审签无异常轮次；出现待裁、暂停或终局即停止相应推进。旧局按原规则恢复。
- 唯一 GM 工作台跟进正式发布，支持回看同场续段、核对分遣战损和城市控制。写权限与获准查看的已发布事实分开判断。

## Capabilities

### New Capabilities

- `gm-seat-messaging`：DM 直询、GM 定向通知、回复、送达和待办恢复。
- `external-seat-access`：外部席位工作区隔离、最小工具集、DM 分席态势总图和高清选区、当前规则与外部 GA 审核。
- `fulda-campaign-hosting`：双阶段连续主持、测试局预授权、恢复和终局停机。
- `gm-battle-review`：同一 GM 地图上的战斗解释、损失核对和终局展示。

### Modified Capabilities

无。主规范记录 0.7.0 六席战役；本变更接续[中央战区](../enable-central-sector-campaign/tasks.md)的双席场景，与既有活跃变更的差异见[设计](design.md)。

## Impact

- 对应 [TODO-014](../../../docs/todo/game-master.md#todo-014)、[054](../../../docs/todo/central-front.md#todo-054)、[055](../../../docs/todo/central-front.md#todo-055)、[056](../../../docs/todo/central-front.md#todo-056)、[057](../../../docs/todo/game-master.md#todo-057)。[实施顺序与验收](tasks.md)。
- 涉及 `src/runtime/`、`src/mcp/`、`src/review/`、`src/viewer/`、`assets/viewer/`、`assets/agents/`、启动配置和 `scripts/fulda-*.mjs`。DSH 是外部客户端，不作为引擎构建依赖。
- 不另建玩家或观战 GUI，不改变战斗公式、胜利条件或历史原判，不把固定命令演练当作自主对抗验收。
