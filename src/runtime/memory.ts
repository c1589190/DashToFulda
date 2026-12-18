import type { SeatId } from "../model/types.js";
import type { RunContext } from "./core.js";
import { RuntimeError } from "./errors.js";
import type { DecisionMemoryRecord } from "./types.js";

export interface DecisionMemoryInput {
  operationId: string;
  openingHour?: number;
  seat?: SeatId;
  expectedVersion?: number;
  facts?: string[];
  decisions?: string[];
  commitments?: string[];
  openItems?: string[];
  add?: Partial<Pick<DecisionMemoryRecord, "facts" | "decisions" | "commitments" | "openItems">>;
}

const FIELDS = ["facts", "decisions", "commitments", "openItems"] as const;
type MemoryField = (typeof FIELDS)[number];
const MAX_ITEMS = 50;
const MAX_ITEM_LENGTH = 2000;

function cleanList(value: unknown, field: MemoryField): string[] {
  if (!Array.isArray(value)) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", `个人记忆 ${field} 必须是字符串数组`);
  }
  if (value.length > MAX_ITEMS) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", `个人记忆 ${field} 条目过多`);
  }
  const output: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", `个人记忆 ${field} 只允许字符串`);
    }
    const text = raw.trim();
    if (!text) continue;
    if (text.length > MAX_ITEM_LENGTH) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", `个人记忆 ${field} 单条过长`);
    }
    if (!output.includes(text)) output.push(text);
  }
  return output;
}

function resolveMemoryScope(ctx: RunContext, requested?: SeatId): { seat: SeatId; appointmentId?: string } {
  if (!ctx.auth.dmSeats.size) {
    throw new RuntimeError("PERMISSION_DENIED", "只有本席 DM 可以读取或更新个人记忆");
  }
  if (requested !== undefined) {
    if (!ctx.auth.dmSeats.has(requested)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权访问该席位记忆", { seat: requested });
    }
    return { seat: requested, appointmentId: ctx.auth.appointmentFor("dm", requested)?.appointmentId };
  }
  const seats = [...ctx.auth.dmSeats];
  if (seats.length !== 1) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "代管多席时必须明确指定席位");
  }
  const seat = seats[0]!;
  return { seat, appointmentId: ctx.auth.appointmentFor("dm", seat)?.appointmentId };
}

function findRecord(
  ctx: RunContext,
  seat: SeatId,
  appointmentId: string | undefined,
): DecisionMemoryRecord | undefined {
  const list = ctx.campaign.memories ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const record = list[i]!;
    if (
      record.campaignId === ctx.campaign.campaignId &&
      record.seat === seat &&
      record.participantId === ctx.auth.participant.id &&
      record.appointmentId === appointmentId
    ) {
      return record;
    }
  }
  return undefined;
}

export function getDecisionMemory(ctx: RunContext, input: { seat?: SeatId } = {}) {
  const { seat, appointmentId } = resolveMemoryScope(ctx, input.seat);
  const record = findRecord(ctx, seat, appointmentId);
  return {
    campaignId: ctx.campaign.campaignId,
    seat,
    participantId: ctx.auth.participant.id,
    ...(appointmentId ? { appointmentId } : {}),
    version: record?.version ?? 0,
    facts: record ? [...record.facts] : [],
    decisions: record ? [...record.decisions] : [],
    commitments: record ? [...record.commitments] : [],
    openItems: record ? [...record.openItems] : [],
    ...(record ? { updatedAt: record.updatedAt } : {}),
    counts: {
      facts: record?.facts.length ?? 0,
      decisions: record?.decisions.length ?? 0,
      commitments: record?.commitments.length ?? 0,
      openItems: record?.openItems.length ?? 0,
    },
  };
}

export function updateDecisionMemory(ctx: RunContext, input: DecisionMemoryInput) {
  const { seat, appointmentId } = resolveMemoryScope(ctx, input.seat);
  const list = (ctx.campaign.memories ??= []);
  let record = findRecord(ctx, seat, appointmentId);
  const expected = input.expectedVersion;
  if (expected !== undefined && expected !== (record?.version ?? 0)) {
    throw new RuntimeError("VERSION_CONFLICT", "个人记忆版本已改变", {
      expectedVersion: expected,
      currentVersion: record?.version ?? 0,
    });
  }
  const now = ctx.deps.now();
  if (!record) {
    record = {
      memoryId: `memory-${seat.replace(":", "-")}-${appointmentId ?? ctx.auth.participant.id}`,
      campaignId: ctx.campaign.campaignId,
      seat,
      participantId: ctx.auth.participant.id,
      ...(appointmentId ? { appointmentId } : {}),
      version: 0,
      facts: [],
      decisions: [],
      commitments: [],
      openItems: [],
      createdAt: now,
      updatedAt: now,
    };
    list.push(record);
  }
  let changed = false;
  for (const field of FIELDS) {
    const value = input[field];
    if (value !== undefined) {
      record[field] = cleanList(value, field);
      changed = true;
    }
  }
  if (input.add !== undefined) {
    if (!input.add || typeof input.add !== "object") {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "个人记忆增量格式无效");
    }
    for (const field of FIELDS) {
      const value = input.add[field];
      if (value === undefined) continue;
      const additions = cleanList(value, field);
      for (const text of additions) {
        if (!record[field].includes(text)) record[field].push(text);
      }
      if (record[field].length > MAX_ITEMS) {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", `个人记忆 ${field} 条目过多`);
      }
      changed = true;
    }
  }
  if (!changed) {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "缺少要更新的个人记忆内容");
  }
  record.version += 1;
  record.updatedAt = now;
  return {
    ...getDecisionMemory(ctx, { ...(input.seat ? { seat: input.seat } : {}) }),
    counts: {
      facts: record.facts.length,
      decisions: record.decisions.length,
      commitments: record.commitments.length,
      openItems: record.openItems.length,
      version: record.version,
    },
  };
}

export function memoryRecordForSeat(
  campaign: { campaignId: string; memories?: DecisionMemoryRecord[] },
  seat: SeatId,
  participantId: string,
  appointmentId?: string,
): DecisionMemoryRecord | undefined {
  const list = campaign.memories ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const record = list[i]!;
    if (
      record.campaignId === campaign.campaignId &&
      record.seat === seat &&
      record.participantId === participantId &&
      record.appointmentId === appointmentId
    ) {
      return record;
    }
  }
  return undefined;
}
