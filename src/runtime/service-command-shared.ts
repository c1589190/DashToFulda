import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import {
  inputDigest,
  replayReceipt,
  requireOperationId,
  ordinaryAuth,
  type RunContext,
  type ServiceDeps,
} from "./core.js";
import { RuntimeError } from "./errors.js";
import type { RoundWorkFile } from "./work-types.js";

export function commandContextFor(deps: ServiceDeps, principal: Principal) {
  const campaign = deps.store.readCampaign();
  if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
  const auth = ordinaryAuth(deps, campaign, principal);
  return { campaign, auth, ctx: { deps, auth, campaign } as RunContext };
}

export function replayCommandIntent<T>(
  deps: ServiceDeps,
  principal: Principal,
  method: string,
  input: object,
  started: number,
  authorize?: (ctx: RunContext, round: RoundWorkFile) => void,
): T | undefined {
  const operationId = requireOperationId(input);
  const requestDigest = inputDigest(method, input);
  const campaign = deps.store.readCampaign();
  if (!campaign) return undefined;
  let auth;
  try {
    auth = ordinaryAuth(deps, campaign, principal);
  } catch {
    return undefined;
  }
  for (const hour of deps.store.listRoundHours().reverse()) {
    const round = deps.store.readRound(hour);
    if (!round?.receipts[operationId]) continue;
    if (authorize) {
      authorize({ deps, auth, campaign }, round);
    }
    const replayed = replayReceipt<T>(
      round.receipts,
      operationId,
      method,
      auth.participant.id,
      requestDigest,
    );
    if (replayed !== undefined) {
      deps.logger?.info(`runtime.${method}`, {
        operation: "runtime",
        result: "duplicate",
        campaignId: campaign.campaignId,
        gameHour: hour,
        durationMs: performance.now() - started,
        counts: { replayed: 1, officialStateChanged: false },
      });
      return replayed;
    }
  }
  return undefined;
}
