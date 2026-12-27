import { z } from "zod";
import { digestOf } from '../storage/digest.js';
import { RuntimeError } from './errors.js';
import { publicDocuments } from './agent-library.js';
import type { DecisionRuntimeService } from "./service.js";
import type { Principal } from "./types.js";
import { isSeatId } from "../model/types.js";

const jsonObject = z.record(z.string(), z.unknown());
const seatSchema = z.string().refine((value) => isSeatId(value), "席位无效");
const stageSchema = z.enum(["recon", "orders"]);
const questionsSchema = z.array(z.union([z.string(), jsonObject])).optional();

export type SharedToolDomain =
  | "context"
  | "briefing"
  | "intelligence"
  | "formation"
  | "place"
  | "rules"
  | "command"
  | "preview";

export type SharedToolRole = "host" | "gm" | "ga" | "dm";

export interface SharedToolDefinition {
  name: string;
  domain: SharedToolDomain;
  access: "read";
  description: string;
  /** 声明性的适用范围说明；实际授权始终在服务层逐次判断。 */
  roles: readonly SharedToolRole[];
  input: z.ZodRawShape;
  execute(service: DecisionRuntimeService, principal: Principal, args: Record<string, unknown>): unknown;
}

export const SHARED_TOOL_DEFINITIONS: readonly SharedToolDefinition[] = [
  ...(['list','read','search'] as const).map((action):SharedToolDefinition=>({
    name:`document_${action}`,domain:'rules',access:'read',roles:['host','gm','ga','dm'],
    description:({list:'列出公开手册编号和摘要',read:'按编号读取公开手册',search:'按关键词查找公开手册'})[action],
    input:action==='read'?{id:z.string().min(1).max(64)}:action==='search'?{query:z.string().trim().min(1).max(80)}:{},
    execute(service,principal,args){
      service.getWorkContext(principal,{});
      return publicDocuments(args);
    },
  })),
  {name:'deployment_power',domain:'formation',access:'read',roles:['dm','ga','gm','host'],description:'按席位部署编号查询本方六维战力与战备',
    input:{seat:seatSchema,deploymentId:z.string().min(1)},execute:(service,principal,args)=>service.getSeatCombatPower(principal,{seat:args.seat as never,deploymentId:String(args.deploymentId)})},
  {name:'tactic_query',domain:'rules',access:'read',roles:['dm','ga','gm','host'],description:'只读查询本席战术预设、受令部署与继承摘要，不含源卡',input:{seat:seatSchema},
    execute:(service,principal,args)=>service.getDeployedTactics(principal,{seat:args.seat as never})},
  {
    name: "get_work_context",
    domain: "context",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description: "恢复当前战局与回合工作上下文，返回阶段、席位进度、待办和授权范围内的记录摘要。",
    input: { openingHour: z.number().optional() },
    execute: (service, principal, args) =>
      service.getWorkContext(principal, {
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
      }),
  },
  {
    name: "seat_briefing",
    domain: "briefing",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "获取按当前任职过滤的席位简报：职责、可指挥单位、可见位置与情报、回执和待办。R2 正式收单含本席可用起步路段与可达目的地；H+0 独立可用。",
    input: {
      seat: seatSchema.optional(),
      openingHour: z.number().optional(),
      atHour: z.number().optional(),
      stage: stageSchema.optional(),
    },
    execute: (service, principal, args) =>
      service.getSeatBriefing(principal, {
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.atHour === "number" ? { atHour: args.atHour } : {}),
        ...(args.stage ? { stage: args.stage as never } : {}),
      }),
  },
  {
    name: "recon_receipt",
    domain: "briefing",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "读取本席已发布的侦察报告、任务回执、实际覆盖与资源消耗。当前轮省略 openingHour；历史轮填期初正式钟。查询时点用 atHour，默认侦察生效时刻。",
    input: {
      openingHour: z.number().optional(),
      atHour: z.number().optional(),
      seat: seatSchema.optional(),
    },
    execute: (service, principal, args) =>
      service.getReconReceipt(principal, {
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.atHour === "number" ? { atHour: args.atHour } : {}),
      }),
  },
  {
    name: "intelligence_query",
    domain: "intelligence",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description: "按席位与游戏时点查询该玩家实际获知并存档的情报报告。",
    input: {
      seat: seatSchema,
      atHour: z.number(),
    },
    execute: (service, principal, args) =>
      service.queryIntelligence(principal, {
        seat: args.seat as never,
        atHour: args.atHour as number,
      }),
  },
  {
    name: 'seat_deployment_page',domain:'formation',access:'read',roles:['host','gm','dm','ga'],
    description:'分页查授权部署和正式受令节点，后续页须带 baseline；路线及情报按本席简报读取。',
    input:{seat:seatSchema,offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional(),baseline:z.string().optional()},
    execute(service,principal,args){
      const b=service.getSeatBriefing(principal,{seat:args.seat as never});
      const baseline=digestOf([b.campaignId,b.seat,b.atHour,b.stage,b.reconnaissance,b.commandableUnits,b.movementOptions,b.readiness,b.intelligence]);
      const offset=Number(args.offset??0),limit=Number(args.limit??50);
      if((offset || args.baseline!==undefined) && args.baseline!==baseline) throw new RuntimeError('VERSION_CONFLICT','请从第一页刷新部署基线');
      const total=b.commandableUnits.length;
      return {baseline,total,offset,items:b.commandableUnits.slice(offset,offset+limit).map(u=>({...u,deploymentId:u.id,
        readiness:b.readiness?.find(r=>r.deploymentId===u.id),routes:b.movementOptions?.find(r=>r.unitId===u.formationNodeId)})),
        ...(offset+limit<total ? {nextOffset:offset+limit}:{})};
    },
  },
  {
    name: "formation_query",
    domain: "formation",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "查询授权范围内的编制与指挥配属：支持稳定节点编号、名称或别名，返回直属、汇总、上下级、可指挥席位与归属赛季项。",
    input: {
      seat: seatSchema.optional(),
      nodeId: z.string().optional(),
      query: z.string().optional(),
      openingHour: z.number().optional(),
      includeSubtree: z.boolean().optional(),
    },
    execute: (service, principal, args) =>
      service.queryFormation(principal, {
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(typeof args.nodeId === "string" ? { nodeId: args.nodeId } : {}),
        ...(typeof args.query === "string" ? { query: args.query } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.includeSubtree === "boolean" ? { includeSubtree: args.includeSubtree } : {}),
      }),
  },
  {
    name: "place_query",
    domain: "place",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "解析授权范围内的地名或地图目标，支持按名称别名或经纬度查询；不返回未识别敌军或私令信息。",
    input: {
      seat: seatSchema.optional(),
      query: z.string().optional(),
      lon: z.number().optional(),
      lat: z.number().optional(),
      openingHour: z.number().optional(),
    },
    execute: (service, principal, args) =>
      service.queryPlace(principal, {
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(typeof args.query === "string" ? { query: args.query } : {}),
        ...(typeof args.lon === "number" ? { lon: args.lon } : {}),
        ...(typeof args.lat === "number" ? { lat: args.lat } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
      }),
  },
  {
    name: "rules_query",
    domain: "rules",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description: "查询当前规则版本、摘要、侦察规则与 R1 默认参数；剔除裁判私有说明。",
    input: {
      seat: seatSchema.optional(),
      openingHour: z.number().optional(),
    },
    execute: (service, principal, args) =>
      service.queryRules(principal, {
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
      }),
  },
  {
    name: "action_get",
    domain: "command",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description: "读取授权范围内行动记录的完整版本内容与当前候选。",
    input: {
      intakeId: z.string(),
      openingHour: z.number().optional(),
    },
    execute: (service, principal, args) =>
      service.actionGet(principal, {
        intakeId: args.intakeId as string,
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
      }),
  },
  {
    name: "command_intent_get",
    domain: "command",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description: "读取授权范围内的命令意图版本、原话、格式化候选、未决问题、审核意见与确认状态。",
    input: {
      intentId: z.string(),
      openingHour: z.number().optional(),
      version: z.number().optional(),
    },
    execute: (service, principal, args) =>
      service.getCommandIntent(principal, {
        intentId: args.intentId as string,
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.version === "number" ? { version: args.version } : {}),
      }),
  },
  {
    name: "command_candidate_validate",
    domain: "command",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "无写入校验命令或侦察候选：复用当前阶段规则、席位权限和航空约束，返回规范化候选或稳定错误与问题。",
    input: {
      seat: seatSchema,
      candidate: jsonObject,
      stage: stageSchema.optional(),
      openingHour: z.number().optional(),
      intentId: z.string().optional(),
      intakeId: z.string().optional(),
    },
    execute: (service, principal, args) =>
      service.validateCommandCandidate(principal, {
        seat: args.seat as never,
        candidate: args.candidate as Record<string, unknown>,
        ...(args.stage ? { stage: args.stage as never } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.intentId === "string" ? { intentId: args.intentId } : {}),
        ...(typeof args.intakeId === "string" ? { intakeId: args.intakeId } : {}),
      }),
  },
  {
    name: "command_intent_review",
    domain: "command",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "按席位与回合读取授权命令审阅信息（原话、GA 命令、未决问题、来源、确认状态、审核意见与未发布预演）；公开地图与敌方席位不返回正文。",
    input: {
      openingHour: z.number().optional(),
      seat: seatSchema.optional(),
      stage: stageSchema.optional(),
      includePreview: z.boolean().optional(),
    },
    execute: (service, principal, args) =>
      service.reviewCommandIntents(principal, {
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(args.stage ? { stage: args.stage as never } : {}),
        ...(typeof args.includePreview === "boolean" ? { includePreview: args.includePreview } : {}),
      }),
  },
  {
    name: "command_preview_group",
    domain: "preview",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "按席位、阵营或全局范围联合只读预演当前有效命令版本：返回成员与排除项、目标/预计位置/余程、航空任务、冲突、缺项和差异；不生成正式试算、收据或签署。",
    input: {
      openingHour: z.number().optional(),
      stage: stageSchema.optional(),
      scope: z.enum(["seat", "side", "campaign"]).optional(),
      seat: seatSchema.optional(),
      side: z.enum(["red", "blue"]).optional(),
      selectionDigest: z.string().optional(),
    },
    execute: (service, principal, args) =>
      service.previewCommandGroup(principal, {
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(args.stage ? { stage: args.stage as never } : {}),
        ...(args.scope ? { scope: args.scope as never } : {}),
        ...(args.seat ? { seat: args.seat as never } : {}),
        ...(args.side ? { side: args.side as never } : {}),
        ...(typeof args.selectionDigest === "string"
          ? { selectionDigest: args.selectionDigest }
          : {}),
      }),
  },
  {
    name: "command_preview",
    domain: "preview",
    access: "read",
    roles: ["host", "gm", "ga", "dm"],
    description:
      "在正式状态副本上预演当前意图版本并绑定基线摘要与规则版本，返回单位位置、航空任务、接触区域、警告与差异；只读不推进时钟、不消耗资源。",
    input: {
      intentId: z.string(),
      intentVersion: z.number().optional(),
      openingHour: z.number().optional(),
      baselineDigest: z.string().optional(),
      rulesVersion: z.string().optional(),
    },
    execute: (service, principal, args) =>
      service.previewCommand(principal, {
        intentId: args.intentId as string,
        ...(typeof args.intentVersion === "number" ? { intentVersion: args.intentVersion } : {}),
        ...(typeof args.openingHour === "number" ? { openingHour: args.openingHour } : {}),
        ...(typeof args.baselineDigest === "string" ? { baselineDigest: args.baselineDigest } : {}),
        ...(typeof args.rulesVersion === "string" ? { rulesVersion: args.rulesVersion } : {}),
      }),
  },
];

export const SHARED_TOOL_BY_NAME = new Map(
  SHARED_TOOL_DEFINITIONS.map((definition) => [definition.name, definition]),
);

export function sharedToolInputSchema(definition: SharedToolDefinition): z.ZodObject<z.ZodRawShape> {
  // 内置模型调用不允许额外身份、凭据或嵌套执行字段。
  return z.object(definition.input).strict();
}

export function jsonSchemaForSharedTool(definition: SharedToolDefinition): Record<string, unknown> {
  return z.toJSONSchema(z.object(definition.input)) as Record<string, unknown>;
}

void questionsSchema;
