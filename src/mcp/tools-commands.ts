import { reviewFields } from '../runtime/external-review.js';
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
  server.registerTool('command_assessment_submit',{description:'受托 GA 按原版本与摘要逐行动审核，无行动用 intent。补全建议由 DM 采纳并复审。',inputSchema:{
    operationId:z.string(),openingHour:z.number().optional(),intentId:z.string(),expectedVersion:z.number().int(),contentDigest:z.string(),...reviewFields,
  }},args=>run(p=>service.submitCommandAssessment(p,args)));
  const tacticChoice = z.union([z.strictObject({ preset: z.string() }),
    z.strictObject({ source: jsonObject, sharedWith: z.array(seatSchema).optional() }), z.null()]);
  const tacticBatch = { seat: seatSchema, nodeIds: z.array(z.string()).min(1).max(50), choice: tacticChoice };
  server.registerTool("seat_combat_power", { description: "按本席实际指挥范围查询部署六维战力及缺报代码。", inputSchema: { seat: seatSchema, deploymentId: z.string() } },
    async args => run(principal => service.getSeatCombatPower(principal, args as never)));
  server.registerTool("command_tactic_catalog", { description: "在任席位查看所辖部队的战术继承与可编辑卡片。", inputSchema: { seat: seatSchema } },
    async args => run(principal => service.getCommandTactics(principal, args as never)));
  server.registerTool("command_tactic_preview", { description: "验证批量战术选择并返回投入口径、标价和编译错误。", inputSchema: tacticBatch },
    async args => run(principal => service.previewCommandTactics(principal, args as never)));
  server.registerTool("command_tactic_set_batch", { description: "写入本席战术批次；choice=null 恢复自动继承。", inputSchema: {
    ...tacticBatch, operationId: z.string(), expectedVersion: z.number().int().positive(),
  } }, async args => run(principal => service.setCommandTacticBatch(principal, args as never)));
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
