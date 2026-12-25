import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import { isSeatId } from "../model/types.js";
import type { ToolRunner } from "./runner.js";
import { INTENSITY_LEVELS } from '../simulation/r1-intensity.js';
import { overrideSchema } from '../runtime/review-intensity.js';

const jsonObject = z.record(z.string(), z.unknown());
const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
const taskPhase = z.enum(["recon", "3A", "3B", "3C", "summary", "cross"]);
const theater = z.enum(["fulda", "northag", "south"]);

export function registerAdjudicationTools(server: McpServer, run: ToolRunner, service: DecisionRuntimeService) {
  server.registerTool('r2_adjudication_trial', { description: '主裁为已经授权重裁的 R2 候选录入逐事件效果裁定并生成待独审候选。',
    inputSchema: { operationId: z.string(), expectedVersion: z.int().positive(), openingHour: z.number().optional(), sourceTrialId: z.string(),
      rulings: z.array(z.record(z.string(), z.unknown())).min(1).max(200) } },
    async args => run(principal => service.runR2Adjudication(principal, args as never)));
  server.registerTool('combat_rules_get', { description: '主持人读取当前锁定规则与部件版本。', inputSchema: {} },
    async () => run(principal => service.getCombatRules(principal)));
  server.registerTool('combat_rules_preview', { description: '主持人验证新局规则配置并预览摘要，不写入任何存档。',
    inputSchema: { selection: z.record(z.string(), z.unknown()) } },
    async ({ selection }) => run(principal => service.previewCombatRules(principal, { selection })));
  const text = z.string().trim().min(1);
  const openingHour = z.number().int().nonnegative().optional();
  server.registerTool("review_get", {
    description: "按当前身份读取半自动审裁进度和获准材料。独审员只用此工具接收盲审包和揭卷；主裁在此读取主持人的事前倾向。写入后重读 version。",
    inputSchema: { openingHour },
  }, args => run(p => service.reviewGet(p, args)));
  server.registerTool("review_act", {
    description: "半自动审裁。主持人 start 指派主裁与独审并保存倾向，revise 退回重裁。独审 seal 逐令封存，试算后 review 提交 issues（空数组通过）。主裁 reply、独审 recheck 逐项答复。仲裁和最终确认仅限真人主持人在已认证的指挥所操作，之后仍需签署、发布。",
    inputSchema: {
      operationId: text, openingHour, expectedVersion: z.number().int().nonnegative(),
      action: z.enum(["start", "seal", "review", "reply", "recheck", "revise"]),
      judgeId: text.optional(), reviewerId: text.optional(), guidance: z.string().optional(),
      prediction: text.optional(), checks: z.array(z.strictObject({id:text, note:text, intensity:z.enum(INTENSITY_LEVELS).optional()})).optional(),
      issues: z.array(z.strictObject({id:text, eventId:text.describe("本版事件编号或 round"), reason:text})).optional(),
      answers: z.array(z.strictObject({
        id:text, reply:text.optional(), verdict:z.enum(["accept", "revise", "maintain"]).optional(),
        explanation:text.optional(),
      })).optional(),
      scope: z.enum(["local", "full"]).optional(), eventIds: z.array(text).optional(),
      intensityOverrides: z.array(overrideSchema).optional().describe('仅局部重裁，使用已勾选事件及有效交战段的编号指定烈度'),
      reason: text.optional(), sourceTrialId: text.optional(),
    },
  }, args => run(p => service.reviewAct(p, args)));

  server.registerTool(
    "task_assign",
    {
      description: "主推按战区或阶段分派裁判任务给在任 GM，关联冻结原令的行动编号。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        taskId: z.string().optional(),
        assigneeParticipantId: z.string(),
        phase: taskPhase.optional(),
        theater: theater.optional(),
        relatedActionIds: z.array(z.string()).optional(),
        allowedMaterials: z.array(z.string()).optional(),
        dependsOn: z.array(z.string()).optional(),
        openQuestions: z.array(z.string()).optional(),
      },
    },
    async (args) => run((principal) => service.assignTask(principal, args as never)),
  );

  server.registerTool(
    "task_update",
    {
      description: "更新裁判任务状态、负责人或未决问题；主推可接管任务。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        taskId: z.string(),
        expectedVersion: z.number(),
        status: z.enum(["open", "in_progress", "completed", "cancelled"]).optional(),
        assigneeParticipantId: z.string().optional(),
        openQuestions: z.array(z.string()).optional(),
        relatedActionIds: z.array(z.string()).optional(),
      },
    },
    async (args) => run((principal) => service.updateTask(principal, args as never)),
  );

  const draftSchema = {
    operationId: z.string(),
    openingHour: z.number().optional(),
    expectedVersion: z.number().optional(),
    taskId: z.string().optional(),
    draftId: z.string().optional(),
    refereeInput: jsonObject.optional(),
    notes: z.string().optional(),
    openQuestions: z.array(z.string()).optional(),
    rulings: z.array(jsonObject).optional(),
    revisionReason: z.string().optional(),
    actionIds: z.array(z.string()).optional(),
  };
  const draftHandler = async (args: unknown) =>
    run((principal) => service.saveAdjudicationDraft(principal, args as never));
  server.registerTool(
    "adjudication_save_draft",
    {
      description:
        "保存或修订裁判工作稿：关联冻结原令与行动编号，记录裁判输入、意见、未决问题和修订原因；版本可追踪。",
      inputSchema: draftSchema,
    },
    draftHandler,
  );
  server.registerTool(
    "adjudication_create_draft",
    {
      description: "adjudication_save_draft 的别名，用于创建或修订裁判工作稿。",
      inputSchema: draftSchema,
    },
    draftHandler,
  );

  server.registerTool(
    "trial_run",
    {
      description:
        "根据裁判工作稿或输入执行程序试算；失败保留草稿与错误，正式存档不动。返回差异摘要与回执覆盖。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        taskId: z.string().optional(),
        draftId: z.string().optional(),
        draftVersion: z.number().optional(),
        refereeInput: jsonObject.optional(),
        trialId: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.runTrial(principal, {
          ...args,
          ...(args.refereeInput ? { refereeInput: args.refereeInput as never } : {}),
        } as never),
      ),
  );

  server.registerTool(
    "trial_diff",
    {
      description: "对比两次已完成试算的阶段、单位、设施、资源与原令回执差异，并给出未处理事项核查。",
      inputSchema: {
        openingHour: z.number().optional(),
        trialId: z.string().optional(),
        previousTrialId: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.trialDiff(principal, args)),
  );

  server.registerTool(
    "trial_sign",
    {
      description: "由当前获授权的 GM 或主推签署当前试算摘要；禁用演示默认签署人。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
        trialId: z.string().optional(),
      },
    },
    async (args) => run((principal) => service.signTrial(principal, args)),
  );

  server.registerTool(
    "round_publish",
    {
      description: "主推在核对差异、冲突与未处理事项后正式发布：原子提交战局、历史与快照，时钟前进四小时。",
      inputSchema: {
        operationId: z.string(),
        openingHour: z.number().optional(),
        expectedVersion: z.number().optional(),
      },
    },
    async (args) => run((principal) => service.publishRound(principal, args)),
  );

  server.registerTool(
    "report_export",
    {
      description: "按席位导出正式回合；提供既有摘要时，切线后的过期战报会被拒绝。",
      inputSchema: {
        openingHour: z.number().optional(),
        expectedDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        seat: seatSchema,
      },
    },
    async (args) =>
      run((principal) =>
        service.exportReport(principal, {
          ...(args.openingHour !== undefined ? { openingHour: args.openingHour } : {}),
          ...(args.expectedDigest !== undefined ? { expectedDigest: args.expectedDigest } : {}),
          seat: args.seat as never,
        }),
      ),
  );

  void jsonObject;
}
