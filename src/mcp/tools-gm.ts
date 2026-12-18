import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SEAT_IDS } from "../model/types.js";
import { agentJobs } from "../runtime/agent-jobs.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import type { ToolRunner } from "./runner.js";

const seat = z.enum(SEAT_IDS);
const seats = z.array(seat).min(1).max(SEAT_IDS.length);
const openingHour = z.number().int().nonnegative();
const operationId = z.string().trim().min(1).max(128);
const job = { operationId, openingHour, stage: z.enum(["recon", "orders"]), maxModelCalls: z.number().int().positive().optional() };

export function registerGmTools(server: McpServer, run: ToolRunner, service: DecisionRuntimeService) {
  const jobs = agentJobs(service);
  server.registerTool("agent_run_stage", {
    description: "主推启动当前阶段的 AI 研判和交单，可能产生模型费用。返回后台任务编号 operationId，重复请求复用任务。",
    inputSchema: { ...job, seats: seats.optional() },
  }, args => run(p => jobs.start(p, args)));
  server.registerTool("agent_run_status", {
    description: "按 operationId 查询 AI 任务、调用数、供应商报告用量和完成后的分席状态。",
    inputSchema: { operationId },
  }, args => run(p => jobs.status(p, args.operationId)));
  server.registerTool("agent_retry", {
    description: "主推用新 operationId 重试指定未交单或被退回的席位，跳过已确认单。",
    inputSchema: { ...job, seats },
  }, args => run(p => jobs.start(p, args, true)));
  server.registerTool("round_preflight", {
    description: "GM 预检正式命令和冻结条件，返回逐席问题、版本和预期摘要，不改变进度。",
    inputSchema: { openingHour: openingHour.optional() },
  }, args => run(p => service.preflightOrders(p, args)));
  server.registerTool("adjudication_prepare", {
    description: "GM 汇总冻结命令与总部航空份额，列出冲突、潜在接触、待裁事项和需补全的 refereeTemplate。",
    inputSchema: { openingHour: openingHour.optional() },
  }, args => run(p => service.prepareAdjudication(p, args)));
  server.registerTool("report_export_batch", {
    description: "批量生成指定席位的战报和各自送达记录，按席授权，导出不会登记送达。",
    inputSchema: { openingHour, seats },
  }, args => run(p => service.exportReportBatch(p, args)));
  server.registerTool("report_deliver_batch", {
    description: "仅在实际送达后批量登记，逐条校验权限和接收人，整批成功才写入。",
    inputSchema: { operationId, openingHour, expectedVersion: z.number().int().optional(),
      deliveries: z.array(z.strictObject({ seat, reportId: z.string().min(1), recipientParticipantId: z.string().optional(),
        channel: z.string().optional() })).min(1).max(100) },
  }, args => run(p => service.deliverReportBatch(p, args)));
}
