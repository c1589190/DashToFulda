import type {
  CommandIntentAssessment,
  CommandIntentFinding,
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandIntentCandidateSource,
  CommandIntentDecisionSource,
  CommandIntentStoredInputKind,
} from "./command-intent-types.js";

const INPUT_KINDS = new Set(["natural", "structured", "combined", "legacy"]);
const CANDIDATE_SOURCES = new Set(["submitted", "translated", "manual_revision", "legacy"]);

function normalizeDecisionSource(value: unknown): CommandIntentDecisionSource {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { source: "unknown", verified: false };
  }
  const raw = value as Partial<CommandIntentDecisionSource>;
  const source = typeof raw.source === "string" ? raw.source : "unknown";
  return {
    source: source as CommandIntentDecisionSource["source"],
    verified: raw.verified === true,
    ...(typeof raw.participantId === "string" && raw.participantId
      ? { participantId: raw.participantId }
      : {}),
  };
}

function normalizeVersion(raw: unknown): CommandInterpretationVersion | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const version = raw as Partial<CommandInterpretationVersion>;
  if (
    typeof version.version !== "number" ||
    typeof version.contentDigest !== "string" ||
    typeof version.status !== "string" ||
    typeof version.createdAt !== "string"
  ) {
    return null;
  }
  const inputKind: CommandIntentStoredInputKind =
    typeof version.inputKind === "string" && INPUT_KINDS.has(version.inputKind)
      ? (version.inputKind as CommandIntentStoredInputKind)
      : "legacy";
  const candidateSource: CommandIntentCandidateSource =
    typeof version.candidateSource === "string" && CANDIDATE_SOURCES.has(version.candidateSource)
      ? (version.candidateSource as CommandIntentCandidateSource)
      : "legacy";
  return {
    ...version,
    inputKind,
    originalText: typeof version.originalText === "string" ? version.originalText : null,
    inputCandidate:
      version.inputCandidate && typeof version.inputCandidate === "object" && !Array.isArray(version.inputCandidate)
        ? version.inputCandidate
        : null,
    candidate:
      version.candidate && typeof version.candidate === "object" && !Array.isArray(version.candidate)
        ? version.candidate
        : null,
    candidateSource,
    decisionSource: normalizeDecisionSource(version.decisionSource),
    openQuestions: Array.isArray(version.openQuestions) ? version.openQuestions : [],
    source: typeof version.source === "string" ? version.source : "unknown",
    submittedBy: version.submittedBy ?? {
      participantId: "unknown",
      participantKind: "human",
      role: "dm",
      source: "unknown",
      recordedAt: version.createdAt,
      snapshot: { participantId: "unknown", role: "dm" },
    },
  } as CommandInterpretationVersion;
}

/**
 * 兼容没有命令意图桶的旧工作存档：缺省按无意图处理。
 * 存在但结构无效时返回 null，由 WorkStore 抛出稳定存储错误。
 * 旧记录缺少新证据字段时仅补展示默认值，不重算 contentDigest 或改写原摘要。
 */
export function normalizeCommandInterpretations(
  value: unknown,
): Record<string, CommandInterpretation> | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const output: Record<string, CommandInterpretation> = {};
  for (const [intentId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = raw as Partial<CommandInterpretation>;
    if (
      record.intentId !== intentId ||
      typeof record.campaignId !== "string" ||
      typeof record.openingHour !== "number" ||
      (record.stage !== "recon" && record.stage !== "orders") ||
      typeof record.seat !== "string" ||
      typeof record.currentVersion !== "number" ||
      !Array.isArray(record.versions) ||
      typeof record.contentDigest !== "string"
    ) {
      return null;
    }
    if (!Array.isArray(record.openQuestions)) record.openQuestions = [];
    if (!Array.isArray(record.history)) record.history = [];
    const versions: CommandInterpretationVersion[] = [];
    for (const rawVersion of record.versions) {
      const version = normalizeVersion(rawVersion);
      if (!version) return null;
      versions.push(version);
    }
    const inputKind: CommandIntentStoredInputKind =
      typeof record.inputKind === "string" && INPUT_KINDS.has(record.inputKind)
        ? (record.inputKind as CommandIntentStoredInputKind)
        : "legacy";
    const candidateSource: CommandIntentCandidateSource =
      typeof record.candidateSource === "string" &&
      CANDIDATE_SOURCES.has(record.candidateSource)
        ? (record.candidateSource as CommandIntentCandidateSource)
        : "legacy";
    const normalized = {
      ...record,
      versions,
      inputKind,
      originalText: typeof record.originalText === "string" ? record.originalText : null,
      inputCandidate:
        record.inputCandidate &&
        typeof record.inputCandidate === "object" &&
        !Array.isArray(record.inputCandidate)
          ? record.inputCandidate
          : null,
      candidate:
        record.candidate &&
        typeof record.candidate === "object" &&
        !Array.isArray(record.candidate)
          ? record.candidate
          : null,
      candidateSource,
      decisionSource: normalizeDecisionSource(record.decisionSource),
      source: typeof record.source === "string" ? record.source : "unknown",
      submittedBy: record.submittedBy ?? versions[versions.length - 1]?.submittedBy,
    } as CommandInterpretation;
    output[intentId] = normalized;
  }
  return output;
}


function normalizeFinding(raw: unknown): CommandIntentFinding | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Partial<CommandIntentFinding>;
  if (typeof item.message !== "string" || !item.message.trim()) return null;
  const code =
    typeof item.code === "string" && item.code.trim()
      ? item.code.trim()
      : typeof item.category === "string" && item.category.trim()
        ? item.category.trim()
        : "FINDING";
  const category =
    typeof item.category === "string" && item.category.trim()
      ? item.category.trim()
      : code;
  return {
    code,
    category,
    message: item.message.trim(),
    ...(typeof item.actionId === "string" && item.actionId.trim()
      ? { actionId: item.actionId.trim() }
      : {}),
    ...(typeof item.basis === "string" && item.basis.trim() ? { basis: item.basis.trim() } : {}),
    ...(item.severity === "info" || item.severity === "warning" || item.severity === "critical"
      ? { severity: item.severity }
      : {}),
  };
}

function normalizeAssessment(raw: unknown, assessmentId: string): CommandIntentAssessment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Partial<CommandIntentAssessment>;
  if (
    record.assessmentId !== assessmentId ||
    typeof record.intentId !== "string" ||
    typeof record.version !== "number" ||
    typeof record.contentDigest !== "string" ||
    (record.status !== "completed" && record.status !== "failed") ||
    !Array.isArray(record.findings) ||
    typeof record.createdAt !== "string" ||
    !record.reviewer ||
    typeof record.reviewer !== "object"
  ) {
    return null;
  }
  const findings = record.findings.map(normalizeFinding);
  if (findings.some((item) => item === null)) return null;
  return {
    assessmentId,
    intentId: record.intentId,
    version: record.version,
    ...(typeof record.externalAppointment==='string' ? {externalAppointment:record.externalAppointment}:{}),
    ...(typeof record.externalReadGrants?.context==='string' && typeof record.externalReadGrants.intel==='string'
      ? {externalReadGrants:{context:record.externalReadGrants.context,intel:record.externalReadGrants.intel}} : {}),
    contentDigest: record.contentDigest,
    status: record.status,
    findings: findings as CommandIntentFinding[],
    ...(record.suggestedCandidate &&
    typeof record.suggestedCandidate === "object" &&
    !Array.isArray(record.suggestedCandidate)
      ? { suggestedCandidate: structuredClone(record.suggestedCandidate) }
      : record.suggestedCandidate === null
        ? { suggestedCandidate: null }
        : {}),
    createdAt: record.createdAt,
    reviewer: {
      participantId: String(record.reviewer.participantId ?? "unknown"),
      role: String(record.reviewer.role ?? "unknown"),
      ...(typeof record.reviewer.seat === "string" && record.reviewer.seat
        ? { seat: record.reviewer.seat as CommandIntentAssessment["reviewer"]["seat"] }
        : {}),
      source: (typeof record.reviewer.source === "string"
        ? record.reviewer.source
        : "unknown") as CommandIntentAssessment["reviewer"]["source"],
      ...(typeof record.reviewer.delegationId === "string" && record.reviewer.delegationId
        ? { delegationId: record.reviewer.delegationId }
        : {}),
    },
    ...(typeof record.errorCode === "string" && record.errorCode
      ? { errorCode: record.errorCode }
      : {}),
    ...(typeof record.model === "string" && record.model ? { model: record.model } : {}),
    ...(record.counts && typeof record.counts === "object" && !Array.isArray(record.counts)
      ? { counts: record.counts }
      : {}),
  };
}

export function normalizeCommandAssessments(
  value: unknown,
): Record<string, CommandIntentAssessment> | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const output: Record<string, CommandIntentAssessment> = {};
  for (const [assessmentId, raw] of Object.entries(value as Record<string, unknown>)) {
    const normalized = normalizeAssessment(raw, assessmentId);
    if (!normalized) return null;
    output[assessmentId] = normalized;
  }
  return output;
}
