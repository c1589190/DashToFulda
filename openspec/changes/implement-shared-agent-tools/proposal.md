## Why

外部 Agent 已共用 MCP 服务，内置 GA 翻译模型仍缺少查询上下文的能力。主推还需要 GA 检查候选与决策原意的差异，且能单独采纳建议。

## What Changes

- 提取可复用的工具定义，向内置模型提供受权限和预算约束的查询能力。
- 给自然语言翻译提供席位资料与程序校验反馈，保留直接结构化提交。
- 增加可选的版本化语义审核和显式采纳流程。

## Capabilities

### New Capabilities

- `agent-command-assistance` 共享查询工具、翻译、审核及建议采纳。

### Modified Capabilities

无。

## Impact

第二阶段，依赖 `repair-command-intent-runtime`。涉及 MCP 注册、模型协议、运行时授权、工作存档、HTTP 和测试。保持现有外部工具名与 GM、DM、主推权限边界。
