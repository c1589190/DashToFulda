import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { isSeatId } from "../model/types.js";
import type { ToolRunner } from "./runner.js";

const jsonObject = z.record(z.string(), z.unknown());
const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
const stageSchema = z.enum(["recon", "orders"]);
const questionsSchema = z
  .array(z.union([z.string(), jsonObject]))
  .optional();

function questionInput(value: unknown) {
  return value as Array<string | Record<string, unknown>>;
}

export function registerCommandTools(
  server: McpServer,
  run: ToolRunner,
  service: DecisionRuntimeService,
) {
  server.registerTool(
    "command_intent_submit",
    {
      description:
        "代录或提交某席位命令：可只交原话请求 GA 翻译、只交结构化候选直交，或两者并存；保存真实来源、输入方式、候选与未决问题，只等待本席 DM 确认，不改变正式盘面。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        stage: stageSchema.optional(),
        seat: seatSchema,
        originalText: z.string().nullable().optional(),
        candidate: jsonObject.optional(),
        openQuestions: questionsSchema,
      },
    },
    async (args) =>
      run((principal) =>
        service.submitCommandIntent(principal, {
          ...args,
          seat: args.seat as never,
          ...(args.stage ? { stage: args.stage as never } : {}),
          ...(args.candidate ? { candidate: args.candidate } : {}),
          ...(args.openQuestions !== undefined
            ? { openQuestions: questionInput(args.openQuestions) as never }
            : {}),
        }),
      ),
  );

  server.registerTool(
    "command_intent_update",
    {
      description:
        "按补丁修订命令原话、格式化候选或未决问题；须提供 expectedVersion，版本递增后旧确认自动失效。仅改原话会重新翻译，仅改候选保留原话并标注人工修订。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intentId: z.string(),
        expectedVersion: z.number(),
        originalText: z.string().nullable().optional(),
        candidate: jsonObject.optional(),
        openQuestions: questionsSchema,
      },
    },
    async (args) =>
      run((principal) =>
        service.updateCommandIntent(principal, {
          ...args,
          ...(args.candidate ? { candidate: args.candidate } : {}),
          ...(args.openQuestions !== undefined
            ? { openQuestions: questionInput(args.openQuestions) as never }
            : {}),
        }),
      ),
  );

  server.registerTool(
    "command_intent_confirm",
    {
      description:
        "仅目标席位在任 DM 确认当前命令意图版本，绑定意图版本与摘要并同步现有行动确认；GA/GM Agent 不能确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intentId: z.string(),
        expectedVersion: z.number(),
        intentVersion: z.number().optional(),
        contentDigest: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.confirmCommandIntent(principal, args)),
  );

  server.registerTool(
    "command_intent_return",
    {
      description: "GM 或主推退回命令意图草稿或已确认意图，要求修订后重新确认。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intentId: z.string(),
        expectedVersion: z.number(),
        reason: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.returnCommandIntent(principal, args)),
  );

  server.registerTool(
    "command_intent_assess",
    {
      description:
        "按需请求独立的语义审核：绑定当前意图版本与摘要，返回意见、依据、关联行动和可选建议候选；不改变确认状态、候选版本或正式盘面。需要该席位读取与代录授权。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intentId: z.string(),
        expectedVersion: z.number(),
        contentDigest: z.string(),
      },
    },
    async (args) => run((principal) => service.assessCommandIntent(principal, args)),
  );

  server.registerTool(
    "command_intent_adopt",
    {
      description:
        "显式采纳仍匹配当前版本的审核建议：重新按阶段规则校验，仅有效改动生成新版本并重置确认；重复操作返回原收据。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        intentId: z.string(),
        expectedVersion: z.number(),
        contentDigest: z.string(),
        assessmentId: z.string(),
      },
    },
    async (args) => run((principal) => service.adoptCommandIntent(principal, args)),
  );
}
