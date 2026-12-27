import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { externalRegistry } from './external.js';
import { makeToolRunner } from "./runner.js";
import { registerMailTools } from './tools-mail.js';
import { registerCoreTools } from "./tools-core.js";
import { registerWorkflowTools } from "./tools-workflow.js";
import { registerGmTools } from "./tools-gm.js";
import { registerCommandTools } from "./tools-commands.js";
import { registerSharedTools } from "./tools-shared.js";
import { registerIntelligenceMap } from './tools-intelligence-map.js';
import { registerAdjudicationTools } from "./tools-adjudication.js";
import { registerDeliberationTools } from "./tools-deliberation.js";
import { registerTimelineTools } from "./tools-timeline.js";

export function createDecisionMcpServer(
  service: DecisionRuntimeService,
  token: string | undefined,
  external = false,
): McpServer {
  const restricted=external || !!service.store.readCampaign()?.externalCommand;
  if(restricted && !token) throw Error('AUTH_REQUIRED');
  const server = new McpServer(
    { name: "dash-to-fulda-decision-runtime", version: "0.1.0" },
    {
      instructions: restricted ?
        '外部双席指挥。只使用当前 tools/list 返回的工具。先读 work_stamp，写入携带最新 expectedWork 与唯一 operationId。规则以 rules_query 的锁定清单为准（富尔达 R2 ground-fronts-v3）。席位从 document_read({"id":"external"})、seat_briefing 和 seat_deployment_page 核对侦察部署、正式受令节点、战术及可达路线。阶段或任职变化后刷新工具目录。' :
        "新 R1 地面交战按 adjudication_prepare 的 intensityRule 逐场或分段提出 intensity:{level,reason} 与双方实际暴露量，先判烈度再算损失，倍率由引擎统一应用。独审员可在每条原令上独立预判档位。" +
        "独审员先调用 review_get，只通过 review_get / review_act 参与本轮审核，不读取工作稿或席位材料。主裁在试算前读取 review_get 核对阶段、主持人倾向与退回意见。" +
        "DashToFulda DM–GM 共享战役工具。身份由连接凭据决定，工具不接收角色声明。先调用 get_work_context 恢复进度；席位决策先用 seat_briefing 获取按任职过滤的简报，阶段研判用 activity_status / activity_complete，席间联络用 communication_*，个人记忆用 decision_memory_*；写操作携带 operationId，更新已有对象时携带 expectedVersion；冲突与重试可通过 operation_receipt 查询原收据。",
    },
  );
  if (token && restricted) externalRegistry(server,service,token);
  const run = makeToolRunner(service, token);
  registerCoreTools(server, run, service);
  registerMailTools(server, run, service);
  registerSharedTools(server, run, service);
  if (restricted && token) registerIntelligenceMap(server, run, service, token);
  registerWorkflowTools(server, run, service);
  registerAdjudicationTools(server, run, service);
  registerDeliberationTools(server, run, service);
  registerGmTools(server, run, service);
  registerCommandTools(server, run, service);
  registerTimelineTools(server, run, service);
  return server;
}
