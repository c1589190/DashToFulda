import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { isSeatId } from "../model/types.js";
import type { ToolRunner } from "./runner.js";

const jsonObject = z.record(z.string(), z.unknown());
const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
const roleSchema = z.enum(["host", "gm", "ga", "dm"]);
const permissionSchema = z.enum([
  "participants.manage",
  "delegation.manage",
  "context.read",
  "intel.query.seat",
  "intel.query.any",
  "inquiry.record",
  "inquiry.answer",
  "inquiry.escalate",
  "action.record",
  "action.confirm",
  "action.return",
  "action.withdraw",
  "round.control",
  "round.publish",
  "report.deliver",
  "adjudication.assign",
  "adjudication.write",
  "trial.run",
  "trial.sign",
]);

export function registerCoreTools(server: McpServer, run: ToolRunner, service: DecisionRuntimeService) {
  server.registerTool(
    "get_work_context",
    {
      description: "恢复当前战局与回合工作上下文，返回阶段、席位进度、待办和授权范围内的记录摘要。",
      inputSchema: {
        openingHour: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.getWorkContext(principal, {
          ...(args.openingHour !== undefined ? { openingHour: args.openingHour } : {}),
        }),
      ),
  );

  server.registerTool(
    "round_status",
    {
      description: "查看当前回合阶段、阻塞原因、待办和试算复核摘要。",
      inputSchema: {
        openingHour: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.getRoundStatus(principal, {
          ...(args.openingHour !== undefined ? { openingHour: args.openingHour } : {}),
        }),
      ),
  );

  server.registerTool(
    "participant_assign",
    {
      description: "主推为真人或 Agent 分配任职；新参与者返回一次性连接凭据。调用身份由连接凭据决定。",
      inputSchema: {
        operationId: z.string(),
        expectedVersion: z.number().optional(),
        participantId: z.string().optional(),
        displayName: z.string(),
        kind: z.enum(["human", "agent"]),
        role: roleSchema,
        seat: seatSchema.optional(),
        credential: z.string().optional(),
        rotateCredential: z.boolean().optional(),
        note: z.string().optional(),
        delegation: z
          .object({
            seats: z.array(seatSchema).optional(),
            permissions: z.array(permissionSchema).optional(),
            note: z.string().optional(),
          })
          .optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.assignParticipant(principal, {
          ...args,
          role: args.role as never,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.delegation
            ? {
                delegation: {
                  ...(args.delegation.seats ? { seats: args.delegation.seats as never } : {}),
                  ...(args.delegation.permissions
                    ? { permissions: args.delegation.permissions as never }
                    : {}),
                  ...(args.delegation.note ? { note: args.delegation.note } : {}),
                },
              }
            : {}),
        }),
      ),
  );

  server.registerTool(
    "participant_revoke",
    {
      description: "撤权参与者、单个任职或委托；撤权后旧凭据无法继续读取或代录。",
      inputSchema: {
        operationId: z.string(),
        expectedVersion: z.number().optional(),
        participantId: z.string(),
        appointmentId: z.string().optional(),
        delegationId: z.string().optional(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.revokeParticipant(principal, args)),
  );

  server.registerTool(
    "delegation_grant",
    {
      description: "主推为 GA 授予指定席位与权限范围的委托。",
      inputSchema: {
        operationId: z.string(),
        expectedVersion: z.number().optional(),
        delegateParticipantId: z.string(),
        seats: z.array(seatSchema),
        permissions: z.array(permissionSchema).optional(),
        taskIds: z.array(z.string()).optional(),
        note: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.grantDelegation(principal, {
          ...args,
          seats: args.seats as never,
          ...(args.permissions ? { permissions: args.permissions as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "delegation_revoke",
    {
      description: "主推撤回一项委托。",
      inputSchema: {
        operationId: z.string(),
        expectedVersion: z.number().optional(),
        delegationId: z.string(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.revokeDelegation(principal, args)),
  );

  server.registerTool(
    "round_open",
    {
      description: "主推在当前正式期初开启新一轮工作，先进入侦察收单。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        reconRules: jsonObject.optional(),
        reconDeadlineHour: z.number().optional(),
        availableSorties: jsonObject.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.openRound(principal, {
          ...args,
          ...(args.reconRules ? { reconRules: args.reconRules as never } : {}),
          ...(args.availableSorties ? { availableSorties: args.availableSorties as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "intelligence_query",
    {
      description: "按席位与游戏时点查询该玩家实际获知并存档的情报报告。",
      inputSchema: {
        seat: seatSchema,
        atHour: z.number(),
      },
    },
    async (args) =>
      run((principal) =>
        service.queryIntelligence(principal, {
          seat: args.seat as never,
          atHour: args.atHour,
        }),
      ),
  );

  server.registerTool(
    "operation_receipt",
    {
      description: "按操作编号查询原操作收据，用于冲突排查与重启后重试。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
      },
    },
    async (args) => run((principal) => service.getOperationReceipt(principal, args)),
  );

}
