import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { RuntimeError, toRuntimeError } from "../runtime/errors.js";
import { digestOf } from "../storage/digest.js";
import { withFileLock } from "../storage/lock.js";
import {
  assertSafeId,
  TIMELINE_LOCK,
} from "./paths.js";
import {
  readTimelineReceipt,
  readTimelineView,
  requireUpgraded,
  writeTimelineReceipt,
} from "./store.js";
import type { TimelineFaultInjector, TimelineReceipt } from "./types.js";

export interface TimelineDeps {
  saveDir: string;
  logger?: Logger;
  now: () => string;
  faultInjector?: TimelineFaultInjector;
}

export interface TimelineActor {
  participantId: string;
  appointmentId?: string;
}

function resultLogFields(result: unknown): {
  branchId?: string;
  nodeId?: string;
  replayId?: string;
  gameHour?: number;
} {
  if (!result || typeof result !== "object") return {};
  const raw = result as Record<string, unknown>;
  const node = raw.node && typeof raw.node === "object"
    ? (raw.node as Record<string, unknown>)
    : undefined;
  const branch = raw.branch && typeof raw.branch === "object"
    ? (raw.branch as Record<string, unknown>)
    : undefined;
  const branchId =
    typeof raw.branchId === "string"
      ? raw.branchId
      : typeof raw.formalBranchId === "string"
        ? raw.formalBranchId
        : typeof branch?.branchId === "string"
          ? branch.branchId
          : typeof raw.targetBranchId === "string"
            ? raw.targetBranchId
            : undefined;
  const nodeId =
    typeof raw.nodeId === "string"
      ? raw.nodeId
      : typeof raw.formalNodeId === "string"
        ? raw.formalNodeId
        : typeof node?.nodeId === "string"
          ? node.nodeId
          : undefined;
  const replayId = typeof raw.replayId === "string" ? raw.replayId : undefined;
  const hour =
    typeof raw.hour === "number"
      ? raw.hour
      : typeof node?.hour === "number"
        ? node.hour
        : typeof raw.currentStep === "object" && raw.currentStep
          ? ((raw.currentStep as Record<string, unknown>).openingHour as number | undefined)
          : undefined;
  return {
    ...(branchId ? { branchId } : {}),
    ...(nodeId ? { nodeId } : {}),
    ...(replayId ? { replayId } : {}),
    ...(typeof hour === "number" ? { gameHour: hour } : {}),
  };
}

export function requestDigestFor(method: string, input: unknown): string {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const { operationId: _operationId, ...rest } = raw;
  return digestOf({ method, input: rest });
}

export function runTimelineWrite<T>(
  deps: TimelineDeps,
  actor: TimelineActor,
  method: string,
  input: object & { operationId: string },
  handler: (view: ReturnType<typeof readTimelineView>) => T,
): T {
  const started = performance.now();
  const operationId = assertSafeId(input.operationId, "操作编号");
  const requestDigest = requestDigestFor(method, input);
  try {
    return withFileLock(
      `${deps.saveDir}/${TIMELINE_LOCK}`,
      () => {
        throw new RuntimeError("VERSION_CONFLICT", "时间线正在写入，请刷新后重试");
      },
      () => {
        const view = readTimelineView(deps.saveDir);
        requireUpgraded(view);
        const existing = readTimelineReceipt<T>(deps.saveDir, operationId);
        if (existing) {
          if (
            existing.method !== method ||
            existing.actorParticipantId !== actor.participantId ||
            existing.requestDigest !== requestDigest
          ) {
            throw new RuntimeError("OPERATION_CONFLICT", "操作编号已用于不同的时间线请求", {
              operationId,
              method: existing.method,
            });
          }
          deps.logger?.info(`timeline.${method}`, {
            operation: "timeline",
            result: "duplicate",
            campaignId: view.campaignId,
            ...resultLogFields(existing.result),
            durationMs: performance.now() - started,
            counts: { replayed: 1, officialStateChanged: false },
          });
          return structuredClone(existing.result);
        }
        const result = handler(view);
        const receipt: TimelineReceipt<T> = {
          operationId,
          method,
          actorParticipantId: actor.participantId,
          campaignId: view.campaignId,
          requestDigest,
          createdAt: deps.now(),
          result,
        };
        writeTimelineReceipt(deps.saveDir, receipt);
        const counts =
          result && typeof result === "object" && "counts" in result
            ? (result as { counts?: Record<string, number | boolean> }).counts
            : undefined;
        deps.logger?.info(`timeline.${method}`, {
          operation: "timeline",
          result: "ok",
          campaignId: view.campaignId,
          ...resultLogFields(result),
          durationMs: performance.now() - started,
          ...(counts ? { counts } : {}),
        });
        return result;
      },
    );
  } catch (error) {
    const runtime = toRuntimeError(error, "TIMELINE_STORAGE_ERROR");
    deps.logger?.warn(`timeline.${method}`, {
      operation: "timeline",
      result: "rejected",
      durationMs: performance.now() - started,
      errorCode: runtime.code,
      counts: { officialStateChanged: false },
    });
    throw runtime;
  }
}
