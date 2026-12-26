import { readFormationCombatView } from "../deployment/combat-power.js";
import { changeCombatPowerRuling, combatPowerRulingInput, pendingOrActivePowerRuling, selectCombatPower, type CombatPowerRulingInput } from "../deployment/combat-power-ruling.js";
import type { CampaignState } from "../model/campaign.js";
import type { CorrectionIssue, CorrectionTarget } from "./types.js";

type Target = Extract<CorrectionTarget, { kind: "deployment.combatPower" }>;
function issue(target: Target): CorrectionIssue {
  return { target, code: "INVALID_COMBAT_POWER_RULING", message: "战力裁定需要已锁定的 R2、独立部署、有效参数与可核对余额" };
}

export function currentPowerCorrection(state: CampaignState, target: Target) {
  if (state.combatRules?.version !== "R2" || !state.deployments?.entities.some(row => row.id === target.deploymentId)) {
    return { ok: false as const, issue: issue(target) };
  }
  const current = pendingOrActivePowerRuling(state, target.deploymentId);
  return { ok: true as const, value: current ? combatPowerRulingInput.parse({ dimensions: current.dimensions,
    ...(current.fromHour > state.hour ? { fromHour: current.fromHour } : {}),
    ...(current.untilHour !== undefined ? { untilHour: current.untilHour } : {}),
    ...(current.engagementId !== undefined ? { engagementId: current.engagementId } : {}),
  }) : null };
}

export function normalizePowerCorrection(target: Target, value: unknown) {
  const parsed = combatPowerRulingInput.nullable().safeParse(value);
  if (parsed.success) return { ok: true as const, value: parsed.data };
  const { code, message } = issue(target);
  return { ok: false as const, code, message };
}

export function applyPowerCorrection(saveDir: string, state: CampaignState, target: Target, value: unknown) {
  try {
    const next: CombatPowerRulingInput | null = combatPowerRulingInput.nullable().parse(value);
    if (next) {
      const view = readFormationCombatView(saveDir, { ...state, combatPowerRulings: undefined }, target.deploymentId, { scope: "deployed" });
      if (!view.trainedPower || view.gaps.length || view.deploymentId !== target.deploymentId) return issue(target);
      selectCombatPower(view.trainedPower, next);
    }
    changeCombatPowerRuling(state, target.deploymentId, next);
  } catch {
    return issue(target);
  }
}
