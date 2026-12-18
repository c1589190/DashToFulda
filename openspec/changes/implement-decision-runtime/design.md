## Context

设计依据为 `docs/decision-runtime-notes.md` 的「实施草案与交接顺序」，现有冻结、侦察发布、试算、签署、提交与情报查询接口作为底层。上层需要支持真人主推与多个 Agent 在不同客户端持续主持，而不依赖单个会话历史。

## Decisions

- 应用服务拆分为 `service-base`、`service-rounds`、`service-adjudication`、`service` 四层，保留 `executeScenarioRound()` 用于合成演示与回归；实时流程逐阶段调用现有冻结、试算、签署和提交函数。
- 参与者不直接携带角色权限；授权来自当前有效任职与委托，每次调用从连接凭据解析参与者并重算权限。替换 DM 席位自动撤销旧任职；撤权或凭据轮换立即失效。
- 工作状态与正式状态分离：`work/campaign.json` 保存参与者、任职、委托与战役收据；`work/rounds/H###.json` 保存回合收单、交流披露、任务、工作稿与收据；`work/rounds/H###/trials/<id>.json` 保存试算输入与结果。操作与收据写入同一文件后原子替换，实现写操作幂等和重启恢复。
- 写操作按 `operationId` 去重并校验请求摘要；更新已有对象携带 `expectedVersion` 或实体版本。同编号不同内容返回 `OPERATION_CONFLICT`，版本过期返回 `VERSION_CONFLICT`。
- `OrderConfirmation` 与 `ReconConfirmation` 扩展可选 `candidateVersion`、`contentDigest`。旧确认缺省字段继续兼容；新收单始终绑定当前版本和摘要，修订、撤回、退回清除旧确认，冻结再次校验。
- 情报查询直接复用 `src/intelligence/query.ts` 的席位与游戏时点过滤。答复草稿只能引用该席位和时点可见报告；送达前核对接收玩家仍为在任 DM，并为每条 cited report 写入披露记录。
- 侦察阶段先冻结六席决定，再由当前授权签署并发布到既有 `recon/` 节点，随后才开放正式命令收单。正式冻结绑定发布摘要，试算沿用已发布状态、资源余额与决策生效时刻。
- GM 任务限定负责人访问；工作稿版本保存裁判输入、意见、未决问题、修订原因及冻结原令/行动编号关联。试算结果单独持久化，差异对比覆盖阶段、单位、设施、资源、回执和未处理事项；改稿或新试算使旧签署失效。
- 签署人必须来自当前有效 GM/主推任职且不得为 `gm-synthetic`；正式发布仅主推可执行，发布前再次核对签署人当前授权、摘要和侦察绑定，成功提交才推进四小时。
- 共享 MCP 层只做参数转发与错误格式化；HTTP 每请求校验 Bearer 凭据，stdio 使用 `DASHTOFULDA_TOKEN`，会话绑定凭据但不缓存权限。工具日志只含白名单字段与计数。

## Risks / Trade-offs

- 当前按单进程服务作为唯一写入方运行，未实现跨进程文件锁；多进程同时写同一存档需后续加锁或外置存储。
- 工作目录保存草稿与裁判材料，虽与正式存档分开并受工具授权保护，本机文件权限仍由部署环境负责。
- 真实 DSH/Pi 客户端进程内未做端到端抓包验收，当前通过 MCP SDK 的 Streamable HTTP 与 stdio 客户端覆盖协议与跨会话场景。
