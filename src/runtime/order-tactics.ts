import { z } from "zod";
import { canCommand } from "../formations/assignment.js";
import { effectiveCommandRelation } from "../formations/command-links.js";
import type { CampaignState } from "../model/campaign.js";
import { SEAT_IDS, type SeatId } from "../model/types.js";
import type { OrderCandidate } from "../orders/types.js";
import { loadCombatManifest } from "../storage/combat-resources.js";
import { digestOf } from "../storage/digest.js";
import { bindTacticBeforeConfirmation, resolveFrozenTactic, tacticSelection, tacticTargetNodes,
  type AuthorizedTacticChoice, type TacticChoiceContext, type TacticSelection } from "../tactics/binding.js";
import { writeTacticResource } from "../tactics/resources.js";
import { parseTacticRules } from "../tactics/rules.js";
import { loadOfficialState, type RunContext } from "./core.js";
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
    formation: configuredChoice(nodeId, policy(nodeId)?.default) };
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

export function setOrderTactic(ctx: RunContext, raw: SetOrderTacticInput) {
  const input = editInput.safeParse(raw);
  if (!input.success) throw new RuntimeError("INVALID_TACTIC", "战术库写入参数无效");
  const { seat, nodeId, choice } = input.data;
  ctx.auth.require("action.confirm", { seat });
  const appointment = ctx.auth.appointmentFor("dm", seat);
  const state = loadOfficialState(ctx.deps.saveDir);
  if (!appointment || !canCommand(state.formations, state.commandAssignments, seat, nodeId)) {
    throw new RuntimeError("PERMISSION_DENIED", "只有在任指挥席可以维护所辖上级战术选择");
  }
  const config = configuration(ctx.deps.saveDir, state);
  if (!config) throw new RuntimeError("INVALID_TACTIC", "剧本未启用战术卡");
  const rows = { ...ctx.campaign.commandTactics };
  let selection: TacticSelection | undefined;
  if (choice === null) delete rows[nodeId];
  else {
    if ("preset" in choice) {
      if (!config.rules.presets.has(choice.preset)) throw new RuntimeError("INVALID_TACTIC", "未找到指定预设");
      selection = { preset: choice.preset };
    } else {
      selection = { card: writeTacticResource(ctx.deps.saveDir, { campaignId: state.campaignId, ownerSeat: seat,
        sharedWith: choice.sharedWith, source: choice.source, rules: config.rules }) };
    }
    rows[nodeId] = { seat, appointmentId: appointment.appointmentId, selection };
  }
  ctx.campaign.commandTactics = rows;
  return { selection, counts: { updated: 1 } };
}
