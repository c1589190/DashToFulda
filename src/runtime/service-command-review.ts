import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import type { SeatId } from "../model/types.js";
import {
  loadOfficialState,
  requireSeatId,
  ordinaryAuth,
} from "./core.js";
import { projectReconReceipts } from '../reconnaissance/receipt.js';
import { loadPublishedRecon } from '../storage/recon-store.js';
import { loadPreviewBaseline } from "./command-preview-baseline.js";
import type { RunContext } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { digestOf } from "../storage/digest.js";
import {
  canReadCommandIntent,
  readableCommandIntentSeats,
} from "./command-intent-access.js";
import { loadCommandIntent, intentsOf } from "./command-intent.js";
import { assessmentsForVersion } from "./command-assessment.js";
import { inspectIntentIntakeLink } from "./command-intent-link.js";
import {
  buildCommandPreviewResult,
  rulesVersionForState,
} from "./command-preview.js";
import {
  buildPreviewPerspective,
  isFullPreviewPerspective,
  type ContactEstimate,
} from "./command-preview-perspective.js";
import { previewCacheFor } from "./command-preview-cache.js";
import type {
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandPreviewResult,
} from "./command-intent-types.js";
import type { CampaignState } from "../model/campaign.js";
import type { RoundWorkFile } from "./work-types.js";
import { DecisionRuntimeCommandService } from "./service-commands.js";

export interface CommandIntentReviewInput {
  openingHour?: number;
  seat?: SeatId;
  stage?: "recon" | "orders";
  includePreview?: boolean;
}

export interface CommandPreviewInput {
  intentId: string;
  intentVersion?: number;
  openingHour?: number;
  baselineDigest?: string;
  rulesVersion?: string;
}

function previewKey(input: {
  campaignId: string;
  openingHour: number;
  intent: CommandInterpretation;
  version: CommandInterpretationVersion;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
}): string {
  return digestOf({
    campaignId: input.campaignId,
    openingHour: input.openingHour,
    stage: input.intent.stage,
    intentId: input.intent.intentId,
    intentVersion: input.version.version,
    contentDigest: input.version.contentDigest,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
  });
}

import {previewRules} from './r2-preview.js';
function previewForVersion(input: {
  deps: RunContext["deps"];
  state: CampaignState;
  round: RoundWorkFile;
  intent: CommandInterpretation;
  version: CommandInterpretationVersion;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
  estimates?: ContactEstimate[];
}): { result: CommandPreviewResult; cached: boolean } {
  const key = previewKey({
    campaignId: input.intent.campaignId,
    openingHour: input.round.openingHour,
    intent: input.intent,
    version: input.version,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
  });
  const cache = previewCacheFor(input.deps);
  const cached = cache.get(key);
  if (cached) return { result: cached, cached: true };
  const result = buildCommandPreviewResult({
    r2: previewRules(input.deps.saveDir,input.state),
    estimates: input.estimates,
    state: input.state,
    round: input.round,
    intent: input.intent,
    version: input.version,
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
  });
  cache.set(key, result);
  return { result, cached: false };
}

export class DecisionRuntimeCommandReviewService extends DecisionRuntimeCommandService {
  private reviewContext(principal: Principal) {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = ordinaryAuth(this.deps, campaign, principal);
    return { campaign, auth };
  }

  reviewCommandIntents(principal: Principal, input: CommandIntentReviewInput = {}) {
    const started = performance.now();
    try {
      const campaign = this.store.readCampaign();
      if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
      const auth = ordinaryAuth(this.deps, campaign, principal);
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      if (input.seat !== undefined) {
        const seat = requireSeatId(input.seat, auth.roster);
        if (!canReadCommandIntent(auth, seat)) {
          throw new RuntimeError("PERMISSION_DENIED", "当前身份无权读取该席位命令审阅", { seat });
        }
      }
      if (input.stage !== undefined && input.stage !== "recon" && input.stage !== "orders") {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "命令意图阶段无效");
      }
      const availableSeats = readableCommandIntentSeats(auth);
      const allowed = input.seat !== undefined ? [input.seat] : availableSeats;
      const allowedSet = new Set(allowed);
      const intents = Object.values(intentsOf(round))
        .filter(
          (intent) =>
            allowedSet.has(intent.seat) && (!input.stage || intent.stage === input.stage),
        )
        .sort(
          (a, b) =>
            a.seat.localeCompare(b.seat) ||
            a.stage.localeCompare(b.stage) ||
            a.createdAt.localeCompare(b.createdAt) ||
            a.intentId.localeCompare(b.intentId),
        );
      let baseline: ReturnType<typeof loadPreviewBaseline> | undefined;
      let baselineError: string | undefined;
      if (input.includePreview !== false || intents.some(i => i.stage === 'recon' && round.reconConfig.rules?.observationKm)) {
        try {
          baseline = loadPreviewBaseline(this.deps, round);
        } catch (error) {
          baselineError = toRuntimeError(error).code;
        }
      }
      const state = baseline?.state;
      const rulesVersion = baseline?.rulesVersion;
      const rulesDigest = baseline?.rulesDigest;
      // 仅从同轮、同摘要的发布件取本席已交付回执；未发布候选不能推断战场事实。
      const recon = round.reconPublication && intents.some(i => i.stage === 'recon')
        ? loadPublishedRecon(this.deps.saveDir, round.openingHour)?.publication : undefined;
      const views = intents.map((intent) => {
        const current = intent.versions.find((item) => item.version === intent.currentVersion);
        const intake = intent.intakeId ? round.intake[intent.intakeId] : undefined;
        const link = inspectIntentIntakeLink(round, intent);
        const receipt = intent.stage === 'recon' && intent.status === 'frozen' && link.state === 'valid' &&
          recon && recon.signature.digest === round.reconPublication?.digest
          ? projectReconReceipts(recon.result, intent.seat).find(item => item.requestId === current?.candidate?.id)
          : undefined;
        let preview: CommandPreviewResult | undefined;
        if (input.includePreview !== false && state && rulesVersion && rulesDigest && current) {
          const perspective = buildPreviewPerspective({
            auth,
            seat: intent.seat,
            state,
          });
          preview = previewForVersion({
            deps: this.deps,
            state: perspective.state,
            round,
            intent,
            version: current,
            baselineDigest: perspective.baselineDigest,
            rulesVersion,
            rulesDigest,
            perspective: perspective.key,
            estimates: perspective.estimates,
          }).result;
        }
        return {
          ...structuredClone(intent),
          versions: intent.versions.map(version => ({
            ...structuredClone(version),
            assessments: assessmentsForVersion(round, intent.intentId, version.version)
              .filter(item => item.contentDigest === version.contentDigest),
          })),
          currentCandidate: current?.candidate ? structuredClone(current.candidate) : null,
          ...(intent.stage === 'recon' ? {
            ...(current?.candidate?.method === 'point-observation' && !current.validationErrorCode && link.state === 'valid' ? {
              observationKm: round.reconConfig.rules?.observationKm?.['point-observation'],
              observers: ((current.candidate.force as {unitIds?: string[]})?.unitIds ?? []).flatMap(id => {
                const unit = state?.units[id];
                return unit && unit.side === intent.seat.split(':')[0] && unit.location ? [{ ...unit.location }] : [];
              }),
            } : {}),
            ...(receipt && recon ? { reconReceipt: receipt, decisionEffectiveHour: recon.result.decisionEffectiveHour } : {}),
          } : {}),
          assessments: current
            ? assessmentsForVersion(round, intent.intentId, current.version)
            : [],
          intakeStatus: intake?.status,
          intakeLinkState: link.state,
          ...(link.reason ? { intakeLinkConflict: link.reason } : {}),
          ...(preview ? { preview: structuredClone(preview) } : {}),
          ...(baselineError && !preview ? { previewUnavailable: baselineError } : {}),
        };
      });
      const counts = {
        intents: views.length,
        awaiting: views.filter((item) => item.status === "awaiting_confirmation").length,
        confirmed: views.filter((item) => item.status === "confirmed").length,
        needsClarification: views.filter((item) => item.status === "needs_clarification").length,
        returned: views.filter((item) => item.status === "returned").length,
        previewed: views.filter((item) => "preview" in item).length,
        officialStateChanged: 0,
      };
      this.deps.logger?.info("runtime.command_intent_review", {
        operation: "runtime",
        result: "ok",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        durationMs: performance.now() - started,
        counts,
      });
      const fullView = isFullPreviewPerspective(auth);
      return {
        campaignId: campaign.campaignId,
        officialHour: this.officialHour(),
        round: {
          openingHour: round.openingHour,
          targetHour: round.targetHour,
          phase: round.phase,
          published: Boolean(round.published),
          ...(fullView && round.reconPublication?.digest
            ? { reconDigest: round.reconPublication.digest }
            : {}),
        },
        seats: allowed,
        canReviewCampaign: fullView,
        availableSeats,
        intents: views,
        trials: round.trials.map((trial) =>
          fullView
            ? {
                trialId: trial.trialId,
                status: trial.status,
                resultDigest: trial.resultDigest,
                summary: trial.summary,
                errorCode: trial.errorCode,
                errorPhase: trial.errorPhase,
                createdAt: trial.createdAt,
              }
            : {
                trialId: trial.trialId,
                status: trial.status,
                createdAt: trial.createdAt,
              },
        ),
        officialStateChanged: false,
        counts,
      };
    } catch (error) {
      const runtime = toRuntimeError(error);
      this.deps.logger?.warn("runtime.command_intent_review", {
        operation: "runtime",
        result: "rejected",
        durationMs: performance.now() - started,
        errorCode: runtime.code,
        counts: { officialStateChanged: 0 },
      });
      throw runtime;
    }
  }

  previewCommand(principal: Principal, input: CommandPreviewInput) {
    const started = performance.now();
    try {
      const { auth } = this.reviewContext(principal);
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const intent = loadCommandIntent(round, input.intentId);
      if (!canReadCommandIntent(auth, intent.seat)) {
        throw new RuntimeError("PERMISSION_DENIED", "当前身份无权预演该席位命令意图", {
          intentId: intent.intentId,
        });
      }
      if (input.intentVersion !== undefined && input.intentVersion !== intent.currentVersion) {
        throw new RuntimeError("STALE_PREVIEW_VERSION", "预演引用的意图版本已过期", {
          requestedVersion: input.intentVersion,
          currentVersion: intent.currentVersion,
        });
      }
      const version = intent.versions.find((item) => item.version === intent.currentVersion);
      if (!version) throw new RuntimeError("WORK_STORAGE_ERROR", "命令意图当前版本缺失");
      const baseline = loadPreviewBaseline(this.deps, round);
      const perspective = buildPreviewPerspective({
        auth,
        seat: intent.seat,
        state: baseline.state,
      });
      const baselineDigest = perspective.baselineDigest;
      if (input.baselineDigest !== undefined && input.baselineDigest !== baselineDigest) {
        throw new RuntimeError("PREVIEW_BASELINE_MISMATCH", "预演基线摘要与当前正式状态不一致", {
          currentBaselineDigest: baselineDigest,
        });
      }
      const rulesVersion = baseline.rulesVersion;
      const rulesDigest = baseline.rulesDigest;
      if (input.rulesVersion !== undefined && input.rulesVersion !== rulesVersion) {
        throw new RuntimeError("PREVIEW_RULES_MISMATCH", "预演规则版本与当前规则不一致", {
          currentRulesVersion: rulesVersion,
        });
      }
      const { result, cached } = previewForVersion({
        deps: this.deps,
        state: perspective.state,
        round,
        intent,
        version,
        baselineDigest,
        rulesVersion,
        rulesDigest,
        perspective: perspective.key,
        estimates: perspective.estimates,
      });
      this.deps.logger?.info("runtime.command_preview", {
        operation: "runtime",
        result: cached ? "duplicate" : "ok",
        campaignId: intent.campaignId,
        gameHour: round.openingHour,
        phase: "preview",
        durationMs: performance.now() - started,
        counts: {
          unitPositions: result.counts.units,
          unitMoves: result.counts.unitMoves,
          airTasks: result.counts.airTasks,
          contactAreas: result.counts.contactAreas,
          warnings: result.counts.warnings,
          errors: result.counts.errors,
          cached: cached ? 1 : 0,
          officialStateChanged: 0,
        },
      });
      return result;
    } catch (error) {
      const runtime = toRuntimeError(error);
      this.deps.logger?.warn("runtime.command_preview", {
        operation: "runtime",
        result: "rejected",
        phase: "preview",
        durationMs: performance.now() - started,
        errorCode: runtime.code,
        counts: { officialStateChanged: 0 },
      });
      throw runtime;
    }
  }
}
