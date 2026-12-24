import type { CampaignState } from "../model/campaign.js";
import { correctReadiness, currentReadinessOverride, readinessOverrideSchema } from "../readiness/access.js";
import { requireReadinessCheckpoint } from "../readiness/formation.js";
import { readinessSecond, ReadinessError, type ReadinessOverrideInput } from "../readiness/model.js";
import { assertReadinessRules, readReadinessRules } from "../readiness/rules.js";
import type { CorrectionTarget, ReadinessCorrectionTarget, CorrectionIssue } from "./types.js";

export function isReadinessCorrection(target: CorrectionTarget): target is ReadinessCorrectionTarget {
  return target.kind === "deployment.organization" || target.kind === "deployment.accessOverride";
}

function getReadiness(saveDir: string, state: CampaignState, target: ReadinessCorrectionTarget) {
  if (state.combatRules?.version !== "R2") throw new ReadinessError("NEEDS_RULING", "旧规则的士气须沿用旧版更正入口");
  const entity = state.deployments?.entities.find(row => row.id === target.deploymentId);
  if (!entity?.readiness) throw new ReadinessError("NEEDS_RULING", "指定独立部署缺少战备状态");
  requireReadinessCheckpoint(entity.readiness, readinessSecond(state.hour));
  assertReadinessRules(entity.readiness, readReadinessRules(saveDir, state.combatRules));
  return { entity, readiness: entity.readiness };
}

function correctionIssue(target: ReadinessCorrectionTarget, failure: unknown): CorrectionIssue {
  if (failure instanceof Error && "code" in failure && typeof failure.code === "string") {
    return { target, code: failure.code, message: failure.message };
  }
  return { target, code: "INVALID_READINESS", message: "战备更正资料无效" };
}

export function currentReadinessValue(saveDir: string, state: CampaignState, target: ReadinessCorrectionTarget) {
  try {
    const { readiness } = getReadiness(saveDir, state, target);
    if (target.kind === "deployment.organization") return { ok: true as const, value: readiness.organization };
    const override = currentReadinessOverride(readiness);
    const value = override ? { ...(override.status ? { status: override.status } : {}), allow: override.allow, untilHour: override.untilSecond / 3600 } : null;
    return { ok: true as const, value };
  } catch (error) {
    return { ok: false as const, issue: correctionIssue(target, error) };
  }
}

function parseOverride(value: unknown): ReadinessOverrideInput | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !["status", "allow", "untilHour"].includes(key))) {
    throw new ReadinessError("INVALID_READINESS", "状态覆盖只能填写状态、特批范围及到期时刻");
  }
  const { status, allow, untilHour } = value as Record<string, unknown>;
  const normalized = readinessOverrideSchema.safeParse({ status, allow, untilSecond: readinessSecond(Number.isFinite(untilHour) ? untilHour as number : NaN) });
  if (!normalized.success) throw new ReadinessError("INVALID_READINESS", "状态覆盖参数无效");
  return { ...(normalized.data.status ? { status: normalized.data.status } : {}), allow: normalized.data.allow.slice().sort(), untilSecond: normalized.data.untilSecond };
}

export function normalizeReadinessCorrection(target: ReadinessCorrectionTarget, value: unknown) {
  try {
    if (target.kind === "deployment.organization") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
        throw new ReadinessError("INVALID_READINESS", "更正须给出 0–100 的组织度，不能用士气档位代替");
      }
      return { ok: true as const, value };
    }
    const override = parseOverride(value);
    return { ok: true as const, value: override ? {
      ...(override.status ? { status: override.status } : {}), allow: override.allow, untilHour: override.untilSecond / 3600,
    } : null };
  } catch (error) {
    const { code, message } = correctionIssue(target, error);
    return { ok: false as const, code, message };
  }
}

export function applyReadinessCorrection(saveDir: string, state: CampaignState, target: ReadinessCorrectionTarget,
  value: unknown, basis: string,
): CorrectionIssue | undefined {
  try {
    const { entity, readiness } = getReadiness(saveDir, state, target);
    entity.readiness = correctReadiness(readiness, target.kind === "deployment.organization"
      ? { organization: value as number } : { override: parseOverride(value) }, basis);
  } catch (error) {
    return correctionIssue(target, error);
  }
}
