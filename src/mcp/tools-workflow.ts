import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { isSeatId } from "../model/types.js";
import type { ToolRunner } from "./runner.js";

const jsonObject = z.record(z.string(), z.unknown());
const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
export function registerWorkflowTools(server: McpServer, run: ToolRunner, service: DecisionRuntimeService) {
  server.registerTool(
    "action_record",
    {
      description:
        "代录或修订侦察/正式命令草稿。新建后进入等待本人确认，修改须提供 expectedVersion；旧确认随版本失效。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: z.enum(["recon", "orders"]),
        seat: seatSchema,
        intakeId: z.string().optional(),
        expectedVersion: z.number().optional(),
        candidate: jsonObject,
      },
    },
    async (args) =>
      run((principal) =>
        service.actionRecord(principal, {
          ...args,
          seat: args.seat as never,
          candidate: args.candidate as never,
        }),
      ),
  );

  server.registerTool(
    "recon_request",
    {
      description: "以侦察阶段语义登记一条玩家侦察请求或明确不侦察决定。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        seat: seatSchema,
        intakeId: z.string().optional(),
        expectedVersion: z.number().optional(),
        request: jsonObject,
      },
    },
    async (args) =>
      run((principal) =>
        service.actionRecord(principal, {
          operationId: args.operationId,
          ...(args.openingHour !== undefined ? { openingHour: args.openingHour } : {}),
          stage: "recon",
          seat: args.seat as never,
          ...(args.intakeId ? { intakeId: args.intakeId } : {}),
          ...(args.expectedVersion !== undefined ? { expectedVersion: args.expectedVersion } : {}),
          candidate: args.request as never,
        }),
      ),
  );

  server.registerTool(
    "action_get",
    {
      description: "读取授权范围内行动记录的完整版本内容与当前候选。",
      inputSchema: {
        intakeId: z.string(),
        openingHour: z.number().optional(),
      },
    },
    async (args) => run((principal) => service.actionGet(principal, args)),
  );

  server.registerTool(
    "action_confirm",
    {
      description: "本席 DM 明确确认当前行动版本，确认绑定版本号与内容摘要；GA 不能确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intakeId: z.string(),
        expectedVersion: z.number(),
        candidateVersion: z.number().optional(),
        contentDigest: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.actionConfirm(principal, args)),
  );

  server.registerTool(
    "action_return",
    {
      description: "GM 或主推退回行动草稿或已确认行动，要求修订后重新确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intakeId: z.string(),
        expectedVersion: z.number(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.actionReturn(principal, args)),
  );

  server.registerTool(
    "action_withdraw",
    {
      description: "在冻结前撤回行动记录。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intakeId: z.string(),
        expectedVersion: z.number(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.actionWithdraw(principal, args)),
  );

  server.registerTool(
    "recon_freeze",
    {
      description: "主推核对本局全部启用席位的侦察决定并冻结；要求所有未撤回行动已由本席 DM 确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        deadlineHour: z.number().optional(),
        rules: jsonObject.optional(),
        supportRequestIds: z.array(z.string()).optional(),
        availableSorties: jsonObject.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.freezeRecon(principal, {
          ...args,
          ...(args.rules ? { rules: args.rules as never } : {}),
          ...(args.availableSorties ? { availableSorties: args.availableSorties as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "recon_publish",
    {
      description: "主推审签并发布侦察结果；发布后正式时钟不变，开放正式命令收单。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        referee: jsonObject,
        rules: jsonObject.optional(),
        availableSorties: jsonObject.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.publishRecon(principal, {
          ...args,
          referee: args.referee as never,
          ...(args.rules ? { rules: args.rules as never } : {}),
          ...(args.availableSorties ? { availableSorties: args.availableSorties as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "round_freeze",
    {
      description: "主推核对本局全部启用席位的正式命令并冻结原令，绑定已发布侦察摘要。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
      },
    },
    async (args) => run((principal) => service.freezeOrders(principal, args)),
  );

  server.registerTool(
    "inquiry_record",
    {
      description: "登记玩家询问原文并关联席位与来源玩家；不向未授权席位披露内容。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        seat: seatSchema,
        fromParticipantId: z.string().optional(),
        atHour: z.number().optional(),
        text: z.string(),
      },
    },
    async (args) =>
      run((principal) =>
        service.recordInquiry(principal, { ...args, seat: args.seat as never }),
      ),
  );

  server.registerTool(
    "inquiry_escalate",
    {
      description: "将疑难询问转交 GM 裁定，保留待办。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        inquiryId: z.string(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.escalateInquiry(principal, args)),
  );

  server.registerTool(
    "response_record",
    {
      description:
        "记录或修订答复草稿；引用报告版本必须在该席位和时点实际可见，草稿尚未送达。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        inquiryId: z.string(),
        text: z.string(),
        citedReportVersions: z.array(z.string()).optional(),
        atHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        note: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.recordResponse(principal, args)),
  );

  server.registerTool(
    "response_deliver",
    {
      description:
        "把当前答复版本送达给在任接收玩家，并逐条登记情报披露记录；核对玩家授权与报告可达性。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        inquiryId: z.string(),
        responseVersion: z.number().optional(),
        recipientParticipantId: z.string().optional(),
        deliveredAtHour: z.number().optional(),
        channel: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.deliverResponse(principal, args)),
  );

  server.registerTool(
    "report_deliver",
    {
      description: "正式发布后登记分方战报实际送达的接收人、渠道与时间。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        seat: seatSchema,
        reportId: z.string(),
        recipientParticipantId: z.string().optional(),
        channel: z.string().optional(),
        note: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.deliverReport(principal, { ...args, seat: args.seat as never }),
      ),
  );

}
