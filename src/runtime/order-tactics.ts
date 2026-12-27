import { z } from "zod";
import { canCommand } from "../formations/assignment.js";
import { effectiveCommandRelation } from "../formations/command-links.js";
import { withFormationIndex } from "../formations/validate.js";
import type { CampaignState } from "../model/campaign.js";
import { activeSeats, SEAT_IDS, seatSide, type SeatId } from "../model/types.js";
import type { OrderCandidate } from "../orders/types.js";
import { loadCombatManifest } from "../storage/combat-resources.js";
import { digestOf } from "../storage/digest.js";
import { bindTacticBeforeConfirmation, resolveFrozenTactic, tacticSelection, tacticTargetNodes,
  type AuthorizedTacticChoice, type TacticChoiceContext, type TacticSelection } from "../tactics/binding.js";
import { readAuthorizedTactic, writeTacticResource } from "../tactics/resources.js";
import { TacticCompileError } from "../tactics/compiler.js";
import { parseTacticRules } from "../tactics/rules.js";
import { loadOfficialState, type RunContext } from "./core.js";
import { estimateOwnTactic } from "./order-tactic-preview.js";
import { RuntimeError } from "./errors.js";
import type { CampaignWorkFile } from "./types.js";

const scenarioOrders = z.record(z.string().min(1), z.strictObject({
  mandatory: z.string().min(1).optional(), allowExplicit: z.boolean().optional(), default: z.string().min(1).optional(),
}));
const editInput = z.strictObject({ operationId: z.string(), expectedVersion: z.number().int().positive(),
  seat: z.enum(SEAT_IDS), nodeId: z.string().min(1), choice: z.union([
    z.strictObject({ preset: z.string().min(1) }),
    z.strictObject({ source: z.record(z.string(), z.unknown()), sharedWith: z.array(z.enum(SEAT_IDS)).max(SEAT_IDS.length).optional() }),
    z.null(),
  ]),
});
export type SetOrderTacticInput = z.infer<typeof editInput>;
const batchInput = editInput.omit({ nodeId: true }).extend({ nodeIds: z.array(z.string().min(1)).min(1).max(50) });
export type SetOrderTacticBatchInput = z.infer<typeof batchInput>;
export type PreviewOrderTacticInput = Omit<SetOrderTacticBatchInput, "operationId" | "expectedVersion">;
export interface CommandTacticPreference {
  seat: SeatId;
  appointmentId: string;
  selection: TacticSelection;
}

function configuration(saveDir: string, state: CampaignState) {
  if (state.combatRules?.version !== "R2") return undefined;
  const manifest = loadCombatManifest(saveDir, state.combatRules);
  if (manifest.rules.tactics === undefined) return undefined;
  const rules = parseTacticRules(manifest.rules.tactics);
  const nodes = scenarioOrders.safeParse(manifest.rules.tacticOrders ?? {});
  const known = new Set(state.formations.nodes.map(node => node.id));
  if (!nodes.success || Object.entries(nodes.data).some(([id, row]) => !known.has(id) ||
      [row.mandatory, row.default].some(preset => preset !== undefined && !rules.presets.has(preset)))) {
    throw new RuntimeError("INVALID_TACTIC", "剧本战术继承配置无效");
  }
  return { rules, nodes: nodes.data };
}

function configuredChoice(authorityId: string, preset?: string): AuthorizedTacticChoice | undefined {
  return preset ? { authorityId, selection: { preset } } : undefined;
}

function choicesFor(campaign: CampaignWorkFile, state: CampaignState, nodeId: string,
  config: NonNullable<ReturnType<typeof configuration>>): TacticChoiceContext {
  const chain = effectiveCommandRelation(state.formations, state.commandRelations ?? {}, nodeId).chain;
  const policy = (id: string) => Object.hasOwn(config.nodes, id) ? config.nodes[id] : undefined;
  const mandatory = chain.map(id => configuredChoice(id, policy(id)?.mandatory)).find(Boolean);
  const activeSelection = (id: string) => {
    const row = Object.hasOwn(campaign.commandTactics ?? {}, id) ? campaign.commandTactics?.[id] : undefined;
    if (!row || !canCommand(state.formations, state.commandAssignments, row.seat, id)) return undefined;
    const appointment = campaign.appointments.find(item => item.appointmentId === row.appointmentId &&
      item.seat === row.seat && item.role === "dm" && item.status === "active" &&
      campaign.participants[item.participantId]?.status === "active");
    return appointment ? { authorityId: appointment.appointmentId, selection: row.selection } : undefined;
  };
  const superior = chain.slice(1).map(activeSelection).find(Boolean);
  return { mandatory, allowExplicit: !chain.some(id => policy(id)?.allowExplicit === false), superior,
    formation: activeSelection(nodeId) ?? configuredChoice(nodeId, policy(nodeId)?.default) };
}

/** 客户端只能提交选择；服务端重建绑定后才计算候选摘要。 */
export function prepareOrderTactics(ctx: RunContext, state: CampaignState, candidate: OrderCandidate): OrderCandidate {
  if (state.combatRules?.version !== "R2" || candidate.kind !== "command" || !candidate.actions?.length) return candidate;
  const { saveDir } = ctx.deps;
  const config = configuration(saveDir, state);
  let prepared = candidate;
  for (const action of candidate.actions) {
    const { tacticBinding: _untrusted, tacticSelection: requested, ...params } = action.parameters ?? {};
    const explicit = requested === undefined ? undefined : tacticSelection.safeParse(requested);
    const nodes = tacticTargetNodes(state, candidate, action);
    if ((explicit && !explicit.success) || (requested !== undefined && (!config || !nodes.length))) {
      throw new RuntimeError("INVALID_TACTIC", "事项的战术选择无效或剧本未启用战术卡");
    }
    if (_untrusted !== undefined || requested !== undefined) {
      prepared = { ...prepared, actions: prepared.actions!.map(row => row.actionId === action.actionId ?
        { ...row, parameters: { ...params, ...(explicit?.success ? { tacticSelection: explicit.data } : {}) } } : row) };
    }
    if (!config || !nodes.length) continue;
    const contexts = nodes.map(id => choicesFor(ctx.campaign, state, id, config));
    const variants = contexts.map(choices => bindTacticBeforeConfirmation({ saveDir, state, candidate: prepared, actionId: action.actionId,
      choices, explicit: explicit?.data, rules: config.rules }));
    const bindings = variants.map(variant => variant.actions!.find(row => row.actionId === action.actionId)?.parameters?.tacticBinding);
    if (bindings.some(binding => digestOf(binding) !== digestOf(bindings[0]))) {
      throw new RuntimeError("NEEDS_RULING", "事项的受令单位继承不同战术，请分开编列或在获准时明确选择");
    }
    prepared = variants[0]!;
  }
  return prepared;
}

export function assertCurrentOrderTactics(ctx: RunContext, state: CampaignState, candidate: OrderCandidate): void {
  if (digestOf(prepareOrderTactics(ctx, state, candidate).actions ?? []) !== digestOf(candidate.actions ?? [])) {
    throw new RuntimeError("STALE_CONFIRMATION", "战术选择或上级授权已变化，请重新提交候选再确认");
  }
}

/** 已确认原令冻结时只验证资源，不按新上级或新工作稿重新继承。 */
export function verifyConfirmedOrderTactics(saveDir: string, state: CampaignState, candidate: OrderCandidate): void {
  if (state.combatRules?.version !== "R2") return;
  const actions = candidate.actions?.filter(row => row.parameters?.tacticBinding !== undefined) ?? [];
  if (!actions.length) return;
  const config = configuration(saveDir, state);
  if (!config) throw new RuntimeError("NEEDS_RULING", "已确认战术缺少锁定的规则配置");
  for (const action of actions) resolveFrozenTactic(saveDir, action.parameters!.tacticBinding, config.rules, candidate);
}

function tacticAuthority(ctx: RunContext, seat: SeatId) {
  if (!SEAT_IDS.includes(seat)) throw new RuntimeError("INVALID_TACTIC", "席位无效");
  ctx.auth.require("action.confirm", { seat });
  const appointment = ctx.auth.appointmentFor("dm", seat);
  if (!appointment) throw new RuntimeError("PERMISSION_DENIED", "只有在任指挥席可以维护战术选择");
  return { ...tacticBaseline(ctx), appointment };
}

function tacticBaseline(ctx: RunContext) {
  const state = loadOfficialState(ctx.deps.saveDir);
  const config = configuration(ctx.deps.saveDir, state);
  if (!config) throw new RuntimeError("INVALID_TACTIC", "剧本未启用战术卡");
  return { state, config };
}

function inheritanceView(ctx: RunContext, seat: SeatId, { state, config }: ReturnType<typeof tacticBaseline>) {
  const access = { campaignId: state.campaignId, seat };
  const summarize = (choice: AuthorizedTacticChoice | undefined) => {
    if (!choice) return undefined;
    if ("preset" in choice.selection) return { preset: choice.selection.preset };
    try {
      const { compiled } = readAuthorizedTactic(ctx.deps.saveDir, choice.selection.card, config.rules, access);
      return { cardId: compiled.instructions.id, version: compiled.instructions.version };
    } catch { return { unavailable: true }; }
  };
  return (id: string) => {
    const inherited = choicesFor(ctx.campaign, state, id, config);
    return { mandatory: summarize(inherited.mandatory), superior: summarize(inherited.superior),
      formation: summarize(inherited.formation), allowExplicit: inherited.allowExplicit };
  };
}

/** 席位规则查询只列受令部署与继承摘要，不授予编辑权或返回私有源卡。 */
export function deployedTactics(ctx: RunContext, seat: SeatId) {
  ctx.auth.require('context.read', { seat });
  ctx.auth.require('intel.query.seat', { seat });
  const baseline = tacticBaseline(ctx);
  const { state, config } = baseline;
  const inheritance = inheritanceView(ctx, seat, baseline);
  const nodes = withFormationIndex(state.formations, () => Object.values(state.units).flatMap(row => {
    const id = row.formationNodeId;
    if (row.side !== seatSide(seat) || !canCommand(state.formations, state.commandAssignments, seat, id)) return [];
    return [{ id, deploymentId: row.id, ...inheritance(id) }];
  }));
  return { rulesDigest: config.rules.compiler.digest, nodes,
    presets: [...config.rules.presets.values()].map(card => card.instructions) };
}

export function orderTacticCatalog(ctx: RunContext, seat: SeatId) {
  const authority = tacticAuthority(ctx, seat);
  const { state, config, appointment } = authority;
  const access = { campaignId: state.campaignId, seat };
  const inheritance = inheritanceView(ctx, seat, authority);
  // 目录只读遍历整棵编制树；权限与继承链查询共用本次校验的索引。
  const nodes = withFormationIndex(state.formations, () => state.formations.nodes.flatMap(node => {
    if (!canCommand(state.formations, state.commandAssignments, seat, node.id)) return [];
    const saved = ctx.campaign.commandTactics?.[node.id];
    const own = saved?.seat === seat && saved.appointmentId === appointment.appointmentId ? saved.selection : undefined;
    const editable = own && "card" in own ? readAuthorizedTactic(ctx.deps.saveDir, own.card, config.rules, access).source : undefined;
    return [{ id: node.id, name: node.name, deploymentId: state.deployments?.entities.find(row => row.formationNodeId === node.id)?.id,
      ...inheritance(node.id), own, editable }];
  }));
  const peers = activeSeats(state.formations).filter(other => other !== seat && seatSide(other) === seatSide(seat));
  const shared = new Map<string, { owner: SeatId; id: string; version: number; source: unknown }>();
  // 只列友席当前有效且确实授权给本席的版本，不暴露应用部队、其他收件人或私有资源路径。
  for (const [nodeId, saved] of Object.entries(ctx.campaign.commandTactics ?? {})) {
    if (!peers.includes(saved.seat) || !("card" in saved.selection) || shared.has(saved.selection.card.digest)) continue;
    if (!ctx.campaign.appointments.some(row => row.appointmentId === saved.appointmentId && row.status === "active" &&
      row.seat === saved.seat && row.role === "dm" && ctx.campaign.participants[row.participantId]?.status === "active") ||
      !canCommand(state.formations, state.commandAssignments, saved.seat, nodeId)) continue;
    try {
      const { source, compiled } = readAuthorizedTactic(ctx.deps.saveDir, saved.selection.card, config.rules, access);
      shared.set(saved.selection.card.digest, { owner: saved.seat, id: compiled.instructions.id, version: compiled.instructions.version, source });
    } catch { /* 无权或资源不可核验时均不列出。 */ }
  }
  return { version: ctx.campaign.version, rulesDigest: config.rules.compiler.digest, nodes, peers, shared: [...shared.values()],
    presets: [...config.rules.presets.values()].map(card => card.instructions) };
}

function validateBatch(ctx: RunContext, raw: PreviewOrderTacticInput) {
  const parsed = batchInput.omit({ operationId: true, expectedVersion: true }).safeParse(raw);
  if (!parsed.success) throw new RuntimeError("INVALID_TACTIC", "战术选择格式无效");
  const { seat, nodeIds, choice } = parsed.data;
  const authority = tacticAuthority(ctx, seat);
  const { state, config } = authority;
  if (new Set(nodeIds).size !== nodeIds.length || nodeIds.some(id => ["__proto__", "constructor", "prototype"].includes(id) || !state.formations.nodes.some(row => row.id === id) ||
      !canCommand(state.formations, state.commandAssignments, seat, id))) {
    throw new RuntimeError("PERMISSION_DENIED", "战术批次含不属于本席的部署或重复对象");
  }
  if (choice && "source" in choice && choice.sharedWith?.some(other => seatSide(other) !== seatSide(seat) || !activeSeats(state.formations).includes(other))) {
    throw new RuntimeError("PERMISSION_DENIED", "不能把私有战术卡分享给敌对阵营");
  }
  try {
    const card = !choice ? undefined : "preset" in choice ? config.rules.presets.get(choice.preset) : config.rules.compile(choice.source);
    if (choice && !card) throw new RuntimeError("INVALID_TACTIC", "未找到指定预设");
    return { ...authority, card, parsed: parsed.data };
  } catch (error) {
    if (error instanceof TacticCompileError) throw new RuntimeError("INVALID_TACTIC", error.message, { issues: [...error.issues] });
    throw error;
  }
}

export function previewOrderTactics(ctx: RunContext, raw: PreviewOrderTacticInput) {
  const { card, config, parsed, state } = validateBatch(ctx, raw);
  return { version: ctx.campaign.version, digest: card?.digest, instructions: card?.instructions,
    prices: [...config.rules.priceByKind].filter(([kind]) => card?.instructions.cost?.[kind] !== undefined)
      .map(([kind, price]) => ({ kind, price })),
    estimates: card ? estimateOwnTactic(ctx.deps.saveDir, state, parsed.seat, parsed.nodeIds, card, config.rules) : [],
    counts: { targets: parsed.nodeIds.length } };
}

export function setOrderTacticBatch(ctx: RunContext, raw: SetOrderTacticBatchInput) {
  const input = batchInput.safeParse(raw);
  if (!input.success) throw new RuntimeError("INVALID_TACTIC", "战术写入参数无效");
  const { operationId: _operation, expectedVersion: _version, ...payload } = input.data;
  const { state, config, appointment, parsed } = validateBatch(ctx, payload);
  const { seat, nodeIds, choice } = parsed;
  const selection: TacticSelection | undefined = !choice ? undefined : "preset" in choice ? { preset: choice.preset } : {
    card: writeTacticResource(ctx.deps.saveDir, { campaignId: state.campaignId, ownerSeat: seat, sharedWith: choice.sharedWith, source: choice.source, rules: config.rules }),
  };
  const rows = { ...ctx.campaign.commandTactics };
  for (const id of nodeIds) {
    if (selection) rows[id] = { seat, appointmentId: appointment.appointmentId, selection };
    else delete rows[id];
  }
  ctx.campaign.commandTactics = rows;
  return { selection, counts: { updated: nodeIds.length } };
}

export function setOrderTactic(ctx: RunContext, raw: SetOrderTacticInput) {
  const input = editInput.safeParse(raw);
  if (!input.success) throw new RuntimeError("INVALID_TACTIC", "战术库写入参数无效");
  const { nodeId, ...batch } = input.data;
  return setOrderTacticBatch(ctx, { ...batch, nodeIds: [nodeId] });
}
