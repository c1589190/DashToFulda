# Proposal

## Why

战役底层已具备编制、情报侦察、R1 试算、签署与提交，但缺少真人主持所需的上层业务：参与者身份和任职授权、跨会话工作状态、答疑与信息披露、两阶段收单、GM 分工工作稿与共享 MCP 接入。缺少这些能力时，候选命令只能由剧本预先生成，无法由 GA 在不同客户端持续代录并在主推与 GM 之间暂停、恢复和交接。

## What Changes

- 新增 `src/runtime/` 战役应用服务：参与者、任职、GA 席位委托与按当前授权解析的权限；替换 DM 时旧授权失效且保留历史。
- 新增独立 `work/` 工作存档：按战局和回合保存待办、草稿、回复、披露、任务、工作稿、试算摘要、签署与操作收据；正式快照只保存续局状态，工作操作不改变正式时钟。
- 新增行动收单：侦察与正式命令分别跟踪草稿、确认、退回、撤回、冻结；确认绑定候选版本与内容摘要，改稿或退回使旧确认失效。
- 新增答疑与披露：按席位和游戏时点查询情报，答复草稿引用必须实际可见，送达核对接收玩家任职并逐条记录披露。
- 新增 GM 分工与发布：任务按阶段/战区分派，工作稿保留版本与修订，试算差异和未处理事项可查，当前授权 GM/主推签署后由主推原子发布并登记战报送达。
- 新增共享 MCP 服务端（Streamable HTTP 与 stdio）及 GM 工作台受权 HTTP 接口；身份从连接凭据解析，写请求携带操作编号和预期版本，重试返回原收据，日志保持白名单脱敏。

## Capabilities

### New Capabilities
- `decision-runtime`: 真人主持的参与者与授权、跨会话工作存档、答疑披露、两阶段收单、GM 裁判工作稿与审签发布，以及共享 MCP 接入行为。

### Modified Capabilities
- `turn-resolution`: 订单确认可绑定候选版本与内容摘要，冻结时拒绝过期确认；旧确认记录继续兼容。

## Impact

- 新增 `src/runtime/`、`src/mcp/` 与对应测试；新增依赖 `@modelcontextprotocol/sdk`、`zod`。
- `src/orders/types.ts`、`src/orders/freeze.ts`、`src/reconnaissance/types.ts`、`src/reconnaissance/freeze.ts` 增加可选版本/摘要绑定校验与 `STALE_CONFIRMATION` 错误码。
- `src/viewer/server.ts` 增加可选 `runtime` 注入，用于 GM 工作台接入同一应用服务；默认只读复盘行为不变。
- 正式存档布局、既有演示 `executeScenarioRound()` 与已发布历史摘要保持兼容。
