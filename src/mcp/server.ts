import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { makeToolRunner } from "./runner.js";
import { registerCoreTools } from "./tools-core.js";
import { registerWorkflowTools } from "./tools-workflow.js";
import { registerGmTools } from "./tools-gm.js";
import { registerCommandTools } from "./tools-commands.js";
import { registerSharedTools } from "./tools-shared.js";
import { registerAdjudicationTools } from "./tools-adjudication.js";
import { registerDeliberationTools } from "./tools-deliberation.js";

export function createDecisionMcpServer(
  service: DecisionRuntimeService,
  token: string | undefined,
): McpServer {
  const server = new McpServer(
    { name: "dash-to-fulda-decision-runtime", version: "0.1.0" },
    {
      instructions:
        "DashToFulda DM–GM 共享战役工具。身份由连接凭据决定，工具不接收角色声明。先调用 get_work_context 恢复进度；席位决策先用 seat_briefing 获取按任职过滤的简报，阶段研判用 activity_status / activity_complete，席间联络用 communication_*，个人记忆用 decision_memory_*；写操作携带 operationId，更新已有对象时携带 expectedVersion；冲突与重试可通过 operation_receipt 查询原收据。",
    },
  );
  const run = makeToolRunner(service, token);
  registerCoreTools(server, run, service);
  registerSharedTools(server, run, service);
  registerWorkflowTools(server, run, service);
  registerAdjudicationTools(server, run, service);
  registerDeliberationTools(server, run, service);
  registerGmTools(server, run, service);
  registerCommandTools(server, run, service);
  return server;
}
