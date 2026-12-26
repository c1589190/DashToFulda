import type { R2AdjudicationInput } from "../simulation/r2-campaign-adjudication.js";
import { RuntimeError } from "./errors.js";
import type { RunContext } from "./core.js";
import type { RoundWorkFile } from "./work-types.js";
import { requireRoundVersion } from "./workflow.js";
import { requireJudge, reviewedFile } from "./review.js";
import { runRoundTrial } from "./adjudication-trials.js";

export interface R2ReviewInput {
  operationId: string;
  expectedVersion: number;
  openingHour?: number;
  sourceTrialId: string;
  rulings: R2AdjudicationInput;
}

type Entry = R2AdjudicationInput[number];

/** 工作台只提交变更项。其余参数和效果由主裁在新依据下重新确认，骰点始终从可信来源沿用。 */
function amend(previous: Entry | undefined, patch: Entry): Entry {
  if (!previous) return patch;
  const { decision: _decision, ...base } = previous;
  const updated = { ...base, ...patch };
  if (patch.organization) updated.organization = { ...base.organization, ...patch.organization };
  if (patch.weights) updated.weights = { ...base.weights, ...patch.weights };
  if (patch.losses) {
    const losses = { ...base.losses };
    for (const side of ["a", "b"] as const) {
      const change = patch.losses[side];
      if (!change) continue;
      const prior = base.losses?.[side];
      losses[side] = { ...prior, ...change, ...(change.equipment ? { equipment: { ...prior?.equipment, ...change.equipment } } : {}) };
    }
    updated.losses = losses;
  }
  if (patch.motion) updated.motion = [...(base.motion ?? []).filter(row => !patch.motion!.some(item => item.deploymentId === row.deploymentId)), ...patch.motion];
  if (patch.control) updated.control = [...(base.control ?? []).filter(row => !patch.control!.some(item => item.objectiveId === row.objectiveId)), ...patch.control];
  return updated;
}

/** 只接收事件裁定，服务器从已审核来源重建规则、原令与其他输入。 */
export function runR2Review(ctx: RunContext, input: R2ReviewInput, round: RoundWorkFile) {
  requireJudge(ctx, round);
  if (!Number.isSafeInteger(input.expectedVersion) || !Array.isArray(input.rulings) || !input.rulings.length) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "R2 重裁须绑定当前回合版本和裁定项");
  }
  requireRoundVersion(round, input.expectedVersion);
  const revision = round.review?.revision;
  if (round.review?.stage !== "revision" || input.sourceTrialId !== revision?.sourceTrialId) {
    throw new RuntimeError("INVALID_ROUND_STATE", "请先按当前来源候选申请重裁");
  }
  const source = reviewedFile(ctx, round, input.sourceTrialId);
  if (source.result.rulesVersion !== "R2" || !source.result.r2) throw new RuntimeError("INVALID_RUNTIME_INPUT", "来源不是 R2 候选");
  const allowed = new Set(source.result.r2.engagements.filter(row => revision!.scope === "full" || revision!.eventIds.includes(row.contest))
    .map(row => row.contest));
  if (input.rulings.some(row => !row || !allowed.has(row.eventId))) throw new RuntimeError("INVALID_RUNTIME_INPUT", "裁定项超出已授权重裁范围");
  const changed = new Set(input.rulings.map(row => row.eventId));
  const rulings = input.rulings.map(row => {
    const previous = source.refereeInput.r2Adjudications?.find(item => item.eventId === row.eventId);
    return amend(previous, row);
  });
  const refereeInput = { ...source.refereeInput, r2Adjudications: [
    ...(source.refereeInput.r2Adjudications ?? []).filter(row => !changed.has(row.eventId)), ...rulings,
  ] };
  return runRoundTrial(ctx, { operationId: input.operationId, openingHour: round.openingHour, refereeInput }, round);
}