import type { LogFields, LogLevel, LogRecord } from "./types.js";
import {
  redactText,
  safeErrorCode,
  safeErrorMessage,
  safeIdentifier,
  sanitizeCounts,
} from "./sanitize.js";

const ALLOWED_RESULTS = new Set([
  "started",
  "ok",
  "completed",
  "failed",
  "rejected",
  "duplicate",
  "recovered",
  "ignored",
]);

const DEBUG_KEY_ALLOWLIST = new Set([
  "unitId",
  "seat",
  "shareId",
  "airbaseId",
  "status",
  "count",
  "theater",
]);

export function buildLogRecord(
  level: LogLevel,
  event: string,
  fields: LogFields,
  options: { now: string; debugEnabled: boolean },
): LogRecord {
  const record: LogRecord = {
    ts: options.now,
    level,
    event: safeIdentifier(event, "unknown.event"),
    operation: safeIdentifier(fields.operation ?? "system", "unknown"),
    result:
      fields.result && ALLOWED_RESULTS.has(fields.result) ? fields.result : "ok",
  };

  for (const key of ['attempt', 'usageTokens', 'repetitions'] as const) {
    const number = fields[key];
    if (typeof number === 'number' && Number.isSafeInteger(number) && number >= 0) record[key] = number;
  }
  if (typeof fields.usageKnown === 'boolean') record.usageKnown = fields.usageKnown;
  if (fields.usageKnown === false) delete record.usageTokens;
  const state = fields.formalState;
  if (state === 'changed' || state === 'unchanged' || state === 'unknown') record.formalState = state;
  else if (typeof fields.counts?.officialStateChanged === 'boolean') record.formalState = fields.counts.officialStateChanged ? 'changed' : 'unchanged';
  else if (event === 'commit.committed' || (event === 'timeline.timeline_activate' && record.result === 'ok')) record.formalState = 'changed';
  else if (event === 'commit.duplicate' || event === 'commit.rejected') record.formalState = 'unchanged';
  else if (level === 'error' || level === 'warn') record.formalState = 'unknown';
  if (fields.campaignId) {
    record.campaignId = safeIdentifier(fields.campaignId, "campaign");
  }
  if (typeof fields.gameHour === "number" && Number.isFinite(fields.gameHour)) {
    record.gameHour = fields.gameHour;
  }
  if (fields.trialId) {
    record.trialId = safeIdentifier(fields.trialId, "trial");
  }
  if (fields.branchId) {
    record.branchId = safeIdentifier(fields.branchId, "branch");
  }
  if (fields.nodeId) {
    record.nodeId = safeIdentifier(fields.nodeId, "node");
  }
  if (fields.replayId) {
    record.replayId = safeIdentifier(fields.replayId, "replay");
  }
  if (fields.phase) {
    record.phase = safeIdentifier(fields.phase, "unknown");
  }
  if (fields.conflictPhase) {
    record.conflictPhase = safeIdentifier(fields.conflictPhase, "unknown");
  }
  if (
    typeof fields.durationMs === "number" &&
    Number.isFinite(fields.durationMs) &&
    fields.durationMs >= 0
  ) {
    record.durationMs = Math.round(fields.durationMs);
  }
  const counts = sanitizeCounts(fields.counts);
  if (counts) {
    record.counts = counts;
  }
  if (fields.errorCode) {
    record.errorCode = safeErrorCode(fields.errorCode);
  }
  if (fields.message) {
    record.message = safeErrorMessage(fields.message);
  }

  if (options.debugEnabled && fields.debug) {
    const debug: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(fields.debug)) {
      if (!DEBUG_KEY_ALLOWLIST.has(key) || Object.keys(debug).length >= 8) {
        continue;
      }
      if (typeof value === "number" && Number.isFinite(value)) {
        debug[key] = value;
      } else if (typeof value === "boolean") {
        debug[key] = value;
      } else if (typeof value === "string") {
        debug[key] = redactText(value).slice(0, 60);
      }
    }
    if (Object.keys(debug).length > 0) {
      record.debug = debug;
    }
  }

  return record;
}
