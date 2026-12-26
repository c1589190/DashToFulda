## Why

运行中断后，磁盘上的任务可能仍显示运行中，另一服务实例又可能把活跃任务误判为中断。不同入口的日志覆盖不一致，主持人难以判断哪一步可以安全重试。

## What Changes

- TODO-024：统一关键流程的记录和脱敏，区分业务结果、日志写入结果和正式状态变化。
- TODO-022：按席位记录进度，自动重试可恢复的中断；耗尽后在工作台等待主持人处理。
- TODO-030：在主持工作台按回合检索、归档和导出脱敏诊断报告。

## Capabilities

### New Capabilities

- `runtime-diagnostics`：跨入口记录、归档、查询及诊断报告。
- `agent-job-recovery`：任务归属、进度、重试、恢复和人工处置。

### Modified Capabilities

无。重试只针对席位任务，不改变裁判重建次数、审核或正式提交规则。

## Impact

涉及 `src/logging/`、`src/runtime/`、`src/mcp/`、启动脚本、主持工作台及 `work/agent-runs`。保留旧任务读取和现有认证边界；不依赖真实模型验收。
