import type { MobilizationRulingInput } from "./types.js";
import { isRecord } from "./stock.js";

export function stringList(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && !!item.trim()).map((item) => item.trim()))];
}

function includesMobilizationKeyword(value: unknown): boolean {
  return typeof value === "string" && /mobil|动员/i.test(value);
}

function looksLikeMobilizationRuling(raw: Record<string, unknown>): boolean {
  if (
    includesMobilizationKeyword(raw.kind) ||
    includesMobilizationKeyword(raw.type) ||
    includesMobilizationKeyword(raw.ruleClause) ||
    includesMobilizationKeyword(raw.action)
  ) {
    return true;
  }
  return (
    raw.nodeIds !== undefined ||
    raw.formationNodeIds !== undefined ||
    raw.directCombatHour !== undefined ||
    raw.stopHour !== undefined ||
    raw.participation !== undefined ||
    raw.severity !== undefined ||
    raw.reduction !== undefined
  );
}

export function extractMobilizationRulingInputs(
  referee: Record<string, unknown>,
  worksheet: Record<string, unknown>,
  rawEvents: unknown[] = [],
): MobilizationRulingInput[] {
  const output: MobilizationRulingInput[] = [];
  const seenObjects = new Set<unknown>();
  const seenIds = new Set<string>();
  const push = (item: unknown): void => {
    if (!isRecord(item) || seenObjects.has(item)) return;
    seenObjects.add(item);
    const id =
      (typeof item.rulingId === "string" && item.rulingId) ||
      (typeof item.id === "string" && item.id) ||
      undefined;
    if (id && seenIds.has(id)) return;
    if (id) seenIds.add(id);
    output.push(item as MobilizationRulingInput);
  };
  const mobilization = isRecord(worksheet.mobilization) ? worksheet.mobilization : undefined;
  for (const source of [
    mobilization?.rulings,
    mobilization?.adjudications,
    mobilization?.interference,
    worksheet.mobilizationRulings,
    worksheet.mobilizationAdjudications,
    referee.mobilizationRulings,
  ]) {
    if (Array.isArray(source)) for (const item of source) push(item);
  }
  if (Array.isArray(worksheet.rulings)) {
    for (const item of worksheet.rulings) {
      if (isRecord(item) && looksLikeMobilizationRuling(item)) push(item);
    }
  }
  if (Array.isArray(referee.rulings)) {
    for (const item of referee.rulings) {
      if (isRecord(item) && looksLikeMobilizationRuling(item)) push(item);
    }
  }
  for (const event of rawEvents) {
    if (!isRecord(event)) continue;
    const payload = isRecord(event.payload) ? event.payload : undefined;
    const nested = isRecord(payload?.mobilizationRuling)
      ? payload.mobilizationRuling
      : isRecord(event.mobilization)
        ? event.mobilization
        : undefined;
    if (nested) {
      push({
        ...nested,
        ...(nested.eventIds === undefined && nested.eventId === undefined
          ? { eventId: event.eventId ?? event.id }
          : {}),
      });
      continue;
    }
    const type = typeof event.type === "string" ? event.type : "";
    if (/mobil|动员/i.test(type) && payload) {
      if (
        payload.nodeIds !== undefined ||
        payload.reduction !== undefined ||
        payload.directCombatHour !== undefined ||
        payload.severity !== undefined
      ) {
        push({ ...payload, eventId: event.eventId ?? event.id });
      }
    }
  }
  return output;
}
