## Why

现有命令入口要求填写原话，直接下达结构化命令时可能误用私人备忘。旧收单和新意图的确认结果会分叉，授权和预演还存在越界问题。

## What Changes

- 支持真人及 Agent 提交文本、结构化候选或两者，分开记录决策来源和提交身份。
- 统一两阶段收单状态、版本、确认和恢复，收紧委托权限，隔离各视角的预演。
- 复核南德兼容修复，保留已有六席和八席行为。

## Capabilities

### New Capabilities

- `command-intake-integrity` 覆盖不同输入、授权和关联收单的一致性。

### Modified Capabilities

无。沿用正式冻结与发布规则。

## Impact

第一阶段。在未归档的 `add-command-intent-preview` 实现上增量开发。涉及 runtime、MCP、HTTP、工作存档和测试。结构化直交允许无原话，替代旧变更对所有输入都有原话的假设。旧文本请求保持兼容。
