import { z } from "zod";
import { canCommand } from "../formations/assignment.js";
import type { CampaignState } from "../model/campaign.js";
import type { SeatId } from "../model/types.js";
import type { OrderCandidate } from "../orders/types.js";
import { ReadinessError } from "../readiness/model.js";
import type { CompiledTactic } from "./compiler.js";
import { readTacticResource, tacticContentRef, type TacticContentRef } from "./resources.js";
import type { TacticRules } from "./rules.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const tacticSelection = z.union([z.object({ preset: z.string().min(1).max(64) }).strict(), z.object({ card: tacticContentRef }).strict()]);
export type TacticSelection = z.infer<typeof tacticSelection>;
const binding = z.object({
  source: z.enum(["mandatory", "explicit", "superior", "formation", "balanced"]),
  authorityId: z.string().min(1), id: z.string(), version: z.number().int().positive(),
  rulesDigest: hash, compiledDigest: hash,
  approvedFallback: z.enum(["balanced", "preserve"]).optional(),
  card: tacticContentRef.optional(), preset: z.string().optional(),
}).strict().refine(row => (row.card === undefined) !== (row.preset === undefined));
export type TacticBinding = z.infer<typeof binding>;

export interface AuthorizedTacticChoice { authorityId: string; selection: TacticSelection }
export interface TacticChoiceContext {
  mandatory?: AuthorizedTacticChoice;
  allowExplicit: boolean;
  superior?: AuthorizedTacticChoice;
  formation?: AuthorizedTacticChoice;
}

function unavailable(): never { throw new ReadinessError("NEEDS_RULING", "战术选择未授权、未锁定或不可用"); }

function resolve(saveDir: string, rules: TacticRules, access: { campaignId: string; seat: SeatId }, chosen: TacticSelection): CompiledTactic {
  if ("card" in chosen) return readTacticResource(saveDir, chosen.card, rules, access);
  return rules.presets.get(chosen.preset) ?? unavailable();
}

/** 准备确认稿；只改原事项的参数。上下级候选必须来自当前可信指挥上下文。 */
export function bindTacticBeforeConfirmation(input: {
  saveDir: string; state: CampaignState; candidate: OrderCandidate; actionId: string; rules: TacticRules;
  choices: TacticChoiceContext; explicit?: unknown;
}): OrderCandidate {
  const { candidate, choices, state, rules } = input;
  const matched = candidate.actions?.filter(row => row.actionId === input.actionId);
  const action = matched?.[0];
  if (state.combatRules?.version !== "R2" || !action || matched?.length !== 1 || candidate.campaignId !== state.campaignId ||
      candidate.turn !== state.hour || candidate.kind !== "command") return unavailable();
  const targets = tacticTargetNodes(state, candidate, action);
  if (!targets.length || targets.some(id => !candidate.units.includes(id) ||
      !canCommand(state.formations, state.commandAssignments, candidate.seat, id))) return unavailable();
  let chosen: AuthorizedTacticChoice;
  let source: TacticBinding["source"];
  if (choices.mandatory) { chosen = choices.mandatory; source = "mandatory"; }
  else if (input.explicit !== undefined) {
    const explicit = tacticSelection.safeParse(input.explicit);
    if (!choices.allowExplicit || !explicit.success) return unavailable();
    chosen = { authorityId: candidate.seat, selection: explicit.data }; source = "explicit";
  } else if (choices.superior) { chosen = choices.superior; source = "superior"; }
  else if (choices.formation) { chosen = choices.formation; source = "formation"; }
  else { chosen = { authorityId: "scenario", selection: { preset: "balanced" } }; source = "balanced"; }
  const compiled = resolve(input.saveDir, rules, candidate, chosen.selection);
  const frozen = binding.parse({ ...chosen.selection, source, authorityId: chosen.authorityId, id: compiled.instructions.id,
    version: compiled.instructions.version, rulesDigest: rules.compiler.digest, compiledDigest: compiled.digest,
    ...(compiled.instructions.fallback ? { approvedFallback: compiled.instructions.fallback } : {}) });
  return { ...candidate, actions: candidate.actions!.map(row => row === action ?
    { ...row, parameters: { ...row.parameters, tacticBinding: frozen } } : row) };
}

export function tacticTargetNodes(state: CampaignState, candidate: OrderCandidate, action: NonNullable<OrderCandidate["actions"]>[number]) {
  const units = [...(action.targetUnit ? [action.targetUnit] : []), ...(action.targetUnitIds ?? [])];
  return [...new Set((units.length ? units : candidate.units).map(id =>
    state.deployments?.entities.find(entity => entity.id === id)?.formationNodeId ?? id))];
}

/** 恢复时使用原令所锁版本而非重新继承；材料缺失则停裁。旧令无卡时仍返回 undefined。 */
export function resolveFrozenTactic(saveDir: string, value: unknown, rules: TacticRules,
  access: { campaignId: string; seat: SeatId }) {
  if (value === undefined) return undefined;
  const parsed = binding.safeParse(value);
  if (!parsed.success || parsed.data.rulesDigest !== rules.compiler.digest) return unavailable();
  const row = parsed.data;
  const card = resolve(saveDir, rules, access, row.card ? { card: row.card as TacticContentRef } : { preset: row.preset! });
  if (card.digest !== row.compiledDigest || card.instructions.id !== row.id || card.instructions.version !== row.version ||
      card.instructions.fallback !== row.approvedFallback) return unavailable();
  return { binding: row, card };
}
