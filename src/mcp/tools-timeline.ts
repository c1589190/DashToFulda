import { r2ReplaySelection } from "../simulation/r2-campaign-replay.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DecisionRuntimeService } from "../runtime/service.js";
import type { ToolRunner } from "./runner.js";

const jsonObject = z.record(z.string(), z.unknown());
const operationId = z.string().trim().min(1).max(128);
const id = z.string().trim().min(1).max(128);
const changes = z.array(jsonObject).min(1).max(50);

export function registerTimelineTools(
  server: McpServer,
  run: ToolRunner,
  service: DecisionRuntimeService,
) {
  server.registerTool(
    "timeline_upgrade",
    {
      description:
        "主持人将线性旧档显式升级为节点时间线格式；先备份、校验后原子切换，重复操作返回原收据。",
      inputSchema: { operationId, campaignId: z.string().optional() },
    },
    async (args) => run((principal) => service.upgradeTimeline(principal, args)),
  );

  server.registerTool(
    "timeline_list_nodes",
    {
      description:
        "主持人查看正式头、保留分支与分页节点；旧档返回只读映射并标出需升级。",
      inputSchema: {
        campaignId: z.string().optional(),
        branchId: z.string().optional(),
        kind: z.enum(["opening", "round", "correction"]).optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) =>
      run((principal) => service.listTimelineNodes(principal, args)),
  );

  server.registerTool(
    "timeline_get_node",
    {
      description:
        "主持人读取节点父链、所属分支、来源摘要与审计；可选返回节点盘面状态。",
      inputSchema: {
        nodeId: id,
        includeState: z.boolean().optional(),
        includeR2Review: z.boolean().optional(),
      },
    },
    async (args) => run((principal) => service.getTimelineNode(principal, args)),
  );

  server.registerTool(
    "timeline_fork",
    {
      description:
        "主持人从同局历史节点建立独立分支；分支使用隔离工作区，正式线与原历史保持不变。",
      inputSchema: {
        operationId,
        campaignId: z.string().optional(),
        sourceNodeId: z.string().optional(),
        sourceBranchId: z.string().optional(),
        branchId: z.string().optional(),
        name: z.string().optional(),
        expectedVersion: z.number().int().optional(),
        expectedHeadNodeId: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) => service.forkTimelineBranch(principal, args as never)),
  );

  server.registerTool(
    "timeline_preview_correction",
    {
      description:
        "主持人预览结构化同刻更正：校验期望原值、余额与账目，返回前后差异与预览摘要；不写入。",
      inputSchema: {
        campaignId: z.string().optional(),
        branchId: z.string().optional(),
        sourceNodeId: z.string().optional(),
        expectedVersion: z.number().int().optional(),
        expectedHeadNodeId: z.string().optional(),
        changes,
        reason: z.string(),
        effectiveHour: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.previewTimelineCorrection(principal, args as never),
      ),
  );

  server.registerTool(
    "timeline_apply_correction",
    {
      description:
        "主持人确认预览并创建同刻修正节点，记录操作者、原因与生效时刻；整项校验失败时不写入。",
      inputSchema: {
        operationId,
        campaignId: z.string().optional(),
        branchId: z.string().optional(),
        sourceNodeId: z.string().optional(),
        expectedVersion: z.number().int().optional(),
        expectedHeadNodeId: z.string().optional(),
        previewDigest: z.string().optional(),
        changes,
        reason: z.string(),
        effectiveHour: z.number().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.applyTimelineCorrection(principal, args as never),
      ),
  );

  server.registerTool("timeline_preview_r2_retention", { description: "主持人只读检查 R2 原战果、保留范围与目标期初余额依赖。",
    inputSchema: { branchId: id, sourceNodeId: id, selection: r2ReplaySelection } },
    async args => run(principal => service.previewTimelineR2Retention(principal, args)));
  server.registerTool(
    "timeline_start_replay",
    {
      description:
        "主持人按源线目标节点启动分支连续重推；逐轮验证原令、规则、侦察并独立审签，遇待裁项暂停。",
      inputSchema: {
        operationId,
        campaignId: z.string().optional(),
        branchId: z.string().optional(),
        sourceBranchId: z.string().optional(),
        targetNodeId: id,
        r2Selections: z.array(z.strictObject({ openingHour: z.number().nonnegative(), selection: r2ReplaySelection })).max(200).optional(),
        expectedVersion: z.number().int().optional(),
        expectedHeadNodeId: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) => service.startTimelineReplay(principal, args as never)),
  );

  server.registerTool(
    "timeline_get_replay",
    {
      description:
        "主持人读取重推进度、当前轮、待裁项、人工处理记录与可恢复操作。",
      inputSchema: { replayId: id },
    },
    async (args) => run((principal) => service.getTimelineReplay(principal, args)),
  );

  server.registerTool(
    "timeline_resume_replay",
    {
      description:
        "主持人处理待裁项或独立审签后继续重推；缺少证据或裁定须显式补齐，旧签署不可复用。",
      inputSchema: {
        operationId,
        replayId: id,
        expectedVersion: z.number().int().optional(),
        resolution: jsonObject.optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.resumeTimelineReplay(principal, args as never),
      ),
  );

  server.registerTool(
    "timeline_cancel_replay",
    {
      description: "主持人取消未完成重推；保留分支已提交沙盒节点与原正式线。",
      inputSchema: {
        operationId,
        replayId: id,
        expectedVersion: z.number().int().optional(),
        reason: z.string().optional(),
      },
    },
    async (args) =>
      run((principal) =>
        service.cancelTimelineReplay(principal, args as never),
      ),
  );

  server.registerTool(
    "timeline_compare",
    {
      description:
        "主持人分页比较同局节点，列出单位、账目、事件与受影响战报，标出来源和缺失依据。",
      inputSchema: {
        campaignId: z.string().optional(),
        fromNodeId: id,
        toNodeId: id,
        category: z
          .enum(["unit", "ledger", "facility", "event", "report", "state"])
          .optional(),
        objectType: z.string().optional(),
        objectId: z.string().optional(),
        field: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) =>
      run((principal) => service.compareTimelineNodes(principal, args as never)),
  );

  server.registerTool(
    "timeline_activate",
    {
      description:
        "主持人以最新比较摘要和审核依据切换正式线；校验目标链签署、活动候选与版本并原子切换。",
      inputSchema: {
        operationId,
        campaignId: z.string().optional(),
        branchId: id,
        nodeId: id,
        expectedFormalHeadNodeId: z.string().optional(),
        expectedFormalRevision: z.number().int().optional(),
        expectedTargetRevision: z.number().int().optional(),
        approval: z.object({
          reason: z.string(),
          comparisonDigest: z.string(),
          reference: z.string().optional(),
          note: z.string().optional(),
        }),
      },
    },
    async (args) =>
      run((principal) =>
        service.activateTimelineBranch(principal, args as never),
      ),
  );
}
