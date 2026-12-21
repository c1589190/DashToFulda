import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { isSeatId } from "../model/types.js";
import type { ToolRunner } from "./runner.js";

const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
const stageSchema = z.enum(["recon", "orders"]);
const letterKindSchema = z.enum(["letter", "todo"]);
const channelSchema = z.enum(["red", "blue"]);
const memoryFields = {
  facts: z.array(z.string()).optional(),
  decisions: z.array(z.string()).optional(),
  commitments: z.array(z.string()).optional(),
  openItems: z.array(z.string()).optional(),
};

export function registerDeliberationTools(
  server: McpServer,
  run: ToolRunner,
  service: DecisionRuntimeService,
) {
  server.registerTool(
    "activity_status",
    {
      description: "查询两阶段先行研判进度、当前任职对应记录、暂停状态与待处理信件。",
      inputSchema: {
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        seat: seatSchema.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.getActivityStatus(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.stage ? { stage: args.stage as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "activity_complete",
    {
      description:
        "本席 DM 登记当前阶段研判完成并留下简短工作备忘；允许无新增事项。不会推进正式时钟，也不代替正式命令确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        memo: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.completeActivity(principal, {
          ...args,
          ...(args.stage ? { stage: args.stage as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "activity_control",
    {
      description:
        "主推查看/暂停/恢复研判阶段，处理席位超时、接管或代记完成；换任后重新校验在任 DM。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        stage: stageSchema.optional(),
        action: z.enum(["pause", "resume", "timeout", "takeover", "complete"]),
        seat: seatSchema.optional(),
        reason: z.string().optional(),
        memo: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.controlActivity(principal, {
          ...args,
          ...(args.stage ? { stage: args.stage as never } : {}),
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "communication_contacts",
    {
      description: "列出同阵营可定向联络的总部、下级与同级席位；敌对阵营默认隔离。",
      inputSchema: {
        seat: seatSchema.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.communicationContacts(principal, {
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "communication_send",
    {
      description:
        "向同阵营席位发送定向信件或待办；可带 reply_to。正式收单期间仍可通信，不推进时钟。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        seat: seatSchema.optional(),
        toSeat: seatSchema,
        text: z.string(),
        kind: letterKindSchema.optional(),
        replyTo: z.string().optional(),
        requiresReply: z.boolean().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.communicationSend(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          toSeat: args.toSeat as never,
          ...(args.stage ? { stage: args.stage as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "communication_reply",
    {
      description: "回复送达本席的同阵营信件，自动将原信件标为已处理。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        seat: seatSchema.optional(),
        letterId: z.string(),
        text: z.string(),
        kind: letterKindSchema.optional(),
        requiresReply: z.boolean().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.communicationReply(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.stage ? { stage: args.stage as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "communication_inbox",
    {
      description: "读取本席收件箱与已发信件，按状态和序号过滤；换任后按当前任职重新校验。",
      inputSchema: {
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
        status: z.enum(["pending", "handled", "all"]).optional(),
        afterSequence: z.number().optional(),
        limit: z.number().optional(),
        includeSent: z.boolean().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.communicationInbox(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "communication_handle",
    {
      description: "将送达本席的信件标为已处理；无需回复的来信或待办可用此结束。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        letterId: z.string(),
        expectedVersion: z.number().optional(),
      },
    },
    async (args) => run((principal) => service.communicationHandle(principal, args)),
  );

  server.registerTool(
    "communication_wait",
    {
      description: "限时等待指定回复、指定序号之后或待处理的来信；超时返回当前状态并保留待办。",
      inputSchema: {
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
        afterSequence: z.number().optional(),
        replyTo: z.string().optional(),
        timeoutMs: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.communicationWait(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_channels",
    {
      description: "列出当前身份可访问的阵营群聊频道、成员、未读计数与当前阶段是否只读。",
      inputSchema: {
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatChannels(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_read",
    {
      description:
        "读取阵营频道消息，支持按 afterSequence 或读取游标增量读取；同阵营 DM 仅能读取本方频道，主持人只读旁观。",
      inputSchema: {
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
        channelId: channelSchema.optional(),
        afterSequence: z.number().optional(),
        limit: z.number().optional(),
        unreadOnly: z.boolean().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatRead(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.channelId ? { channelId: args.channelId as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_send",
    {
      description:
        "向本方阵营频道发送群消息，可带 @ 席位与引用回复；冻结后只读，不推进时钟，也不修改正式命令版本。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        seat: seatSchema.optional(),
        channelId: channelSchema.optional(),
        text: z.string(),
        mentions: z.array(seatSchema).optional(),
        replyTo: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatSend(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.channelId ? { channelId: args.channelId as never } : {}),
          ...(args.stage ? { stage: args.stage as never } : {}),
          ...(args.mentions ? { mentions: args.mentions as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_wait",
    {
      description:
        "限时等待阵营频道新消息，可仅等待 @ 本席或引用本席发言的消息；暂停返回 paused，冻结返回 read_only。",
      inputSchema: {
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
        channelId: channelSchema.optional(),
        afterSequence: z.number().optional(),
        mentionOnly: z.boolean().optional(),
        timeoutMs: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatWait(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.channelId ? { channelId: args.channelId as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_mark_read",
    {
      description: "更新本席在指定阵营频道的读取进度，按当前任职保存并支持操作编号幂等。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        seat: seatSchema.optional(),
        channelId: channelSchema.optional(),
        lastReadSequence: z.number(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatMarkRead(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.channelId ? { channelId: args.channelId as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "chat_history",
    {
      description: "按历史回合读取本方或主持人指定阵营频道的群聊记录。",
      inputSchema: {
        seat: seatSchema.optional(),
        channelId: channelSchema.optional(),
        openingHour: z.number().int().nonnegative().optional(),
        limitPerRound: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.chatHistory(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
          ...(args.channelId ? { channelId: args.channelId as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "decision_memory_get",
    {
      description: "读取本席个人工作记忆：可见事实、决定、承诺和未办事项，按任职保存。",
      inputSchema: {
        seat: seatSchema.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.getDecisionMemory(principal, {
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );

  server.registerTool(
    "decision_memory_update",
    {
      description:
        "更新本席个人工作记忆；只保存可见事实、决定、承诺和未办事项，不保存完整模型对话。",
      inputSchema: {
        operationId: z.string(),
        expectedVersion: z.number().optional(),
        seat: seatSchema.optional(),
        ...memoryFields,
        add: z
          .object({
            facts: z.array(z.string()).optional(),
            decisions: z.array(z.string()).optional(),
            commitments: z.array(z.string()).optional(),
            openItems: z.array(z.string()).optional(),
          })
          .optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.updateDecisionMemory(principal, {
          ...args,
          ...(args.seat ? { seat: args.seat as never } : {}),
        }),
      ),
  );
}
