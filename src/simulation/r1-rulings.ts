import type { R1Phase, R1RulingInput, R1RulingRecord } from "./r1-types.js";
import { TrialError } from "./errors.js";

const PHASES: readonly R1Phase[] = ["recon", "3A", "3B", "3C", "natural", "summary"];

const PROTECTED_FIELDS = new Set([
  "availableSorties",
  "allocatedEffectiveSorties",
  "balance",
  "effectiveSorties",
  "decisionEffectiveHour",
  "earliestEffectiveHour",
  "decisionHour",
  "confirmationHour",
  "loss",
  "losses",
  "personnelLoss",
  "equipmentLoss",
  "difference",
  "advantage",
  "levelDifference",
  "openingDigest",
  "ordersDigest",
  "refereeDigest",
  "rulesDigest",
  "reconDigest",
  "digest",
  "signature",
  "candidateState",
  "stateAfter",
  "hour",
  "closingHour",
  "remainingSeconds",
  "remainingMinutes",
]);

function checkProtectedOverrides(
  rulingId: string,
  overrides: Record<string, unknown> | undefined,
  fieldPrefix: string,
): void {
  if (!overrides || typeof overrides !== "object") return;
  for (const key of Object.keys(overrides)) {
    if (PROTECTED_FIELDS.has(key)) {
      throw new TrialError(
        "INVALID_RULING",
        "summary",
        `裁定 ${rulingId} 不得覆盖程序派生字段 ${key}`,
        { details: { rulingId, field: `${fieldPrefix}${key}` } },
      );
    }
  }
}

function checkProtectedField(rulingId: string, field: string | undefined): void {
  if (!field) return;
  const top = field.split(".")[0] ?? field;
  if (PROTECTED_FIELDS.has(top) || PROTECTED_FIELDS.has(field)) {
    throw new TrialError(
      "INVALID_RULING",
      "summary",
      `裁定 ${rulingId} 不得覆盖程序派生字段 ${field}`,
      { details: { rulingId, field } },
    );
  }
}

export function validateRulings(raw: R1RulingInput[] | undefined): R1RulingRecord[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new TrialError("INVALID_RULING", "summary", "裁定列表必须为数组");
  }
  const seen = new Set<string>();
  const output: R1RulingRecord[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object") {
      throw new TrialError("INVALID_RULING", "summary", "裁定记录无效");
    }
    const rulingId = typeof item.rulingId === "string" ? item.rulingId.trim() : "";
    if (!rulingId) {
      throw new TrialError("NEEDS_RULING", "summary", "裁定缺少编号", {
        missing: [`rulings[${index}].rulingId`],
      });
    }
    if (seen.has(rulingId)) {
      throw new TrialError("INVALID_RULING", "summary", `裁定编号重复：${rulingId}`, {
        details: { rulingId },
      });
    }
    seen.add(rulingId);
    const basis = typeof item.basis === "string" ? item.basis.trim() : "";
    if (!basis) {
      throw new TrialError("NEEDS_RULING", "summary", `裁定 ${rulingId} 缺少依据`, {
        missing: [`rulings[${index}].basis`],
      });
    }
    const phase = item.phase ?? "summary";
    if (!PHASES.includes(phase)) {
      throw new TrialError("INVALID_RULING", "summary", `裁定 ${rulingId} 阶段无效`, {
        details: { rulingId },
      });
    }
    if (item.version !== undefined && (!Number.isInteger(item.version) || item.version < 1)) {
      throw new TrialError("INVALID_RULING", "summary", `裁定 ${rulingId} 版本无效`, {
        details: { rulingId },
      });
    }
    checkProtectedField(rulingId, item.field);
    checkProtectedOverrides(rulingId, item.overrides, "overrides.");
    checkProtectedOverrides(rulingId, item.sets, "sets.");
    if (item.adoptedValue && typeof item.adoptedValue === "object" && !Array.isArray(item.adoptedValue)) {
      checkProtectedOverrides(rulingId, item.adoptedValue as Record<string, unknown>, "adoptedValue.");
    }
    const record: R1RulingRecord = {
      rulingId,
      ...(item.actionId ? { actionId: item.actionId } : {}),
      ...(item.eventId ? { eventId: item.eventId } : {}),
      ...(item.naturalTrigger ? { naturalTrigger: item.naturalTrigger } : {}),
      phase,
      ruleClause: item.ruleClause ?? item.clause ?? "unspecified",
      ...(item.adoptedValue !== undefined
        ? { adoptedValue: structuredClone(item.adoptedValue) }
        : item.value !== undefined
          ? { adoptedValue: structuredClone(item.value) }
          : {}),
      ...(item.unit !== undefined ? { unit: item.unit } : {}),
      basis,
      version: item.version ?? 1,
      ...(item.note !== undefined ? { note: item.note.slice(0, 500) } : {}),
      ...(item.revisedReason !== undefined ? { revisedReason: item.revisedReason.slice(0, 500) } : {}),
    };
    output.push(record);
  });
  return output;
}

export function rulingValue<T>(rulings: R1RulingRecord[], rulingId: string): T | undefined {
  const found = rulings.find((item) => item.rulingId === rulingId);
  return found?.adoptedValue as T | undefined;
}
