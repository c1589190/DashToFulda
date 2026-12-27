import { reviewBinding } from './external-review.js';
import { loadPublishedRecon } from "../storage/recon-store.js";
import { performance } from "node:perf_hooks";
import type { Principal } from "./types.js";
import type { SeatId, Side } from "../model/types.js";
import { isSide, seatSide } from "../model/types.js";
import { requireSeatId, ordinaryAuth } from "./core.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import { digestOf } from "../storage/digest.js";
import { canReadCommandIntent, stageForCommandIntent } from "./command-intent-access.js";
import { loadPreviewBaseline } from "./command-preview-baseline.js";
import {
  buildPreviewPerspective,
  isFullPreviewPerspective,
} from "./command-preview-perspective.js";
import { buildGroupPreview } from "./command-preview-group.js";
import {
  groupSelectionDigest,
  selectGroupMembers,
  type GroupPreviewScope,
} from "./command-preview-group-selection.js";
import { groupPreviewCacheFor } from "./command-preview-cache.js";
import { DecisionRuntimeCommandAssessService } from "./service-command-assess.js";
import type { RoundWorkFile } from "./work-types.js";
import type { IntakeStage } from "./types.js";
import type { RefereeInput } from "../simulation/types.js";

export interface CommandPreviewGroupInput {
  openingHour?: number;
  stage?: IntakeStage;
  scope?: "seat" | "side" | "campaign";
  seat?: SeatId;
  side?: Side;
  selectionDigest?: string;
  refereeInput?: RefereeInput;
}

function resolveScope(
  auth: Parameters<typeof canReadCommandIntent>[0],
  input: CommandPreviewGroupInput,
): GroupPreviewScope {
  const kind = input.scope ?? (input.seat ? "seat" : input.side ? "side" : "campaign");
  if (kind !== "seat" && kind !== "side" && kind !== "campaign") {
    throw new RuntimeError("INVALID_RUNTIME_INPUT", "联合预演范围无效");
  }
  if (kind === "seat") {
    const seat = requireSeatId(input.seat, auth.roster);
    if (!canReadCommandIntent(auth, seat)) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权执行该席位联合预演", { seat });
    }
    return { kind, seat };
  }
  if (!isFullPreviewPerspective(auth) && !(auth.host || auth.roles.has("gm"))) {
    throw new RuntimeError("PERMISSION_DENIED", "阵营和全局联合预演仅限 GM 或主推");
  }
  if (kind === "side") {
    if (typeof input.side !== "string" || !isSide(input.side)) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "阵营联合预演必须指定 red 或 blue");
    }
    return { kind, side: input.side };
  }
  return { kind };
}

import {previewRules} from './r2-preview.js';
function groupCacheKey(input: {
  campaignId: string;
  round: RoundWorkFile;
  stage: IntakeStage;
  scope: GroupPreviewScope;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest: string;
  perspective: string;
  selectionDigest: string;
  refereeInput?: RefereeInput;
}): string {
  return digestOf({
    campaignId: input.campaignId,
    openingHour: input.round.openingHour,
    stage: input.stage,
    scope: input.scope.kind,
    ...(input.scope.seat ? { seat: input.scope.seat } : {}),
    ...(input.scope.side ? { side: input.scope.side } : {}),
    baselineDigest: input.baselineDigest,
    rulesVersion: input.rulesVersion,
    rulesDigest: input.rulesDigest,
    perspective: input.perspective,
    selectionDigest: input.selectionDigest,
    reconDigest: input.round.reconPublication?.digest,
    refereeDigest: input.refereeInput ? digestOf(input.refereeInput) : "",
  });
}

export class DecisionRuntimeCommandPreviewGroupService extends DecisionRuntimeCommandAssessService {
  protected override jointReview(principal:Principal,round:RoundWorkFile,stage:IntakeStage) {
    const joint=this.previewCommandGroup(principal,{openingHour:round.openingHour,stage,scope:'campaign'});
    const pending=new Set(['refereeInput','air.adjudication','ground.movements','ground.engagements','strikes','RECON_PENDING_RULING']);
    const active=Object.values(round.commandInterpretations??{}).filter(i=>i.stage===stage&&i.status!=='withdrawn');
    if(joint.errors.length || joint.conflicts.length || joint.missing.some(k=>!pending.has(k)) ||
      active.some(i=>!joint.members.some(m=>m.intentId===i.intentId && m.intentVersion===i.currentVersion && m.contentDigest===i.contentDigest))) {
      throw new RuntimeError('INVALID_ROUND_STATE','联合预演存在冲突或缺项，请复核全部候选');
    }
    return reviewBinding(round,stage);
  }

  previewCommandGroup(principal: Principal, input: CommandPreviewGroupInput = {}) {
    const started = performance.now();
    try {
      const campaign = this.store.readCampaign();
      if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
      const auth = ordinaryAuth(this.deps, campaign, principal);
      const round = this.store.readRound(this.roundFor(input));
      if (!round) throw new RuntimeError("INVALID_ROUND_STATE", "本轮工作记录尚未开启");
      const stage = input.stage ?? stageForCommandIntent(round, undefined);
      if (stage !== "recon" && stage !== "orders") {
        throw new RuntimeError("INVALID_RUNTIME_INPUT", "联合预演阶段无效");
      }
      const scope = resolveScope(auth, input);
      const baseline = loadPreviewBaseline(this.deps, round);
      const perspectiveSeat =
        scope.seat ?? `${scope.side ?? "blue"}:hq` as SeatId;
      const perspective = buildPreviewPerspective({
        auth,
        seat: perspectiveSeat,
        state: baseline.state,
      });
      if (!perspective.full && input.refereeInput !== undefined) {
        throw new RuntimeError("PERMISSION_DENIED", "受限席位不能提供裁判输入");
      }
      const { members, excluded } = selectGroupMembers({
        round,
        stage,
        scope,
        roster: auth.roster,
      });
      const selectionDigest = groupSelectionDigest({
        campaignId: campaign.campaignId,
        round,
        stage,
        scope,
        baselineDigest: perspective.baselineDigest,
        rulesVersion: baseline.rulesVersion,
        rulesDigest: baseline.rulesDigest,
        perspective: perspective.key,
        members: members.map((item) => item.member),
        excluded,
      });
      if (input.selectionDigest !== undefined && input.selectionDigest !== selectionDigest) {
        throw new RuntimeError(
          "STALE_PREVIEW_SELECTION",
          "联合预演选择的成员或版本已改变，请重新选择",
          { currentSelectionDigest: selectionDigest },
        );
      }
      const refereeInput = !perspective.full ? undefined :
        input.refereeInput ??
        (() => {
          const draft = [...round.drafts].reverse().find((item) => {
            const current = item.versions.find((version) => version.version === item.currentVersion);
            return !!current?.refereeInput;
          });
          if (!draft) return undefined;
          const current = draft.versions.find((version) => version.version === draft.currentVersion);
          return current?.refereeInput;
        })();
      const reconPublication = scope.kind === 'campaign' && stage === 'orders' && refereeInput && round.reconPublication
        ? loadPublishedRecon(this.deps.saveDir, round.openingHour)?.publication
        : undefined;
      if (scope.kind === 'campaign' && stage === 'orders' && refereeInput &&
          reconPublication?.signature.digest !== round.reconPublication?.digest) {
        throw new RuntimeError('RECON_VERSION_MISMATCH', '联合预演缺少匹配的侦察发布记录');
      }
      const key = groupCacheKey({
        campaignId: campaign.campaignId,
        round,
        stage,
        scope,
        baselineDigest: perspective.baselineDigest,
        rulesVersion: baseline.rulesVersion,
        rulesDigest: baseline.rulesDigest,
        perspective: perspective.key,
        selectionDigest,
        ...(refereeInput ? { refereeInput } : {}),
      });
      const cache = groupPreviewCacheFor(this.deps);
      const verifyResources = Boolean(baseline.state.combatRules && refereeInput);
      const cached = verifyResources ? undefined : cache.get(key);
      if (cached) {
        this.deps.logger?.info("runtime.command_preview_group", {
          operation: "runtime",
          result: "duplicate",
          campaignId: campaign.campaignId,
          gameHour: round.openingHour,
          phase: "preview",
          durationMs: performance.now() - started,
          counts: { ...cached.counts, cached: 1, officialStateChanged: 0 },
        });
        return cached;
      }
      const result = buildGroupPreview({
        r2: previewRules(this.deps.saveDir,perspective.state),
        campaignId: campaign.campaignId,
        state: perspective.state,
        estimates: perspective.estimates,
        reconPublication,
        resourceRoot: this.deps.saveDir,
        round,
        stage,
        scope,
        roster: auth.roster,
        baselineDigest: perspective.baselineDigest,
        rulesVersion: baseline.rulesVersion,
        rulesDigest: baseline.rulesDigest,
        perspective: perspective.key,
        selectionDigest,
        ...(refereeInput ? { refereeInput } : {}),
      });
      if (!verifyResources) cache.set(key, result);
      this.deps.logger?.info("runtime.command_preview_group", {
        operation: "runtime",
        result: "ok",
        campaignId: campaign.campaignId,
        gameHour: round.openingHour,
        phase: "preview",
        durationMs: performance.now() - started,
        counts: {
          ...result.counts,
          cached: 0,
          officialStateChanged: 0,
        },
      });
      return result;
    } catch (error) {
      const runtime = toRuntimeError(error);
      this.deps.logger?.warn("runtime.command_preview_group", {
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
