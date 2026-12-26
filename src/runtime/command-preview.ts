import type { CampaignState } from "../model/campaign.js";
import { R1_RULES_DEFAULTS } from "../simulation/r1-rules.js";
import { digestOf } from "../storage/digest.js";
import type { RoundWorkFile } from "./work-types.js";
import type {
  CommandInterpretation,
  CommandInterpretationVersion,
  CommandPreviewError,
  CommandPreviewResult,
  CommandPreviewStatus,
} from "./command-intent-types.js";
import { previewOrders, previewRecon } from "./command-preview-projections.js";

export function rulesVersionForState(state: CampaignState): string {
  return state.r1?.rulesVersion ?? R1_RULES_DEFAULTS.version ?? "R1";
}

function baseResult(input: {
  state: CampaignState;
  round: RoundWorkFile;
  intent: CommandInterpretation;
  version: CommandInterpretationVersion;
  baselineDigest: string;
  rulesVersion: string;
  perspective?: string;
}) {
  const { intent, version, baselineDigest, rulesVersion, perspective } = input;
  const previewId = digestOf({
    campaignId: intent.campaignId,
    intentId: intent.intentId,
    intentVersion: version.version,
    contentDigest: version.contentDigest,
    baselineDigest,
    rulesVersion,
    ...(perspective ? { perspective } : {}),
  });
  const result: CommandPreviewResult = {
    previewId,
    mode: "unpublished_preview",
    label: "未发布预演",
    previewOnly: true,
    published: false,
    intentId: intent.intentId,
    intentVersion: version.version,
    contentDigest: version.contentDigest,
    ...(perspective ? { perspective } : {}),
    seat: intent.seat,
    stage: intent.stage,
    officialHour: input.state.hour,
    targetHour: input.round.targetHour,
    baselineDigest,
    rulesVersion,
    level: "intent",
    status: "ready",
    unitPositions: [],
    airTasks: [],
    contactAreas: [],
    warnings: [],
    errors: [],
    conflicts: [],
    missing: [],
    openQuestions: structuredClone(version.openQuestions),
    diff: {
      unitPositionChanges: [],
      airTasks: [],
      contactAreas: [],
      warnings: [],
      errors: [],
      changed: false,
      counts: {
        unitPositions: 0,
        unitMoves: 0,
        airTasks: 0,
        contactAreas: 0,
        warnings: 0,
        errors: 0,
      },
    },
    summary: "未发布预演",
    counts: {
      units: 0,
      unitMoves: 0,
      airTasks: 0,
      contactAreas: 0,
      warnings: 0,
      errors: 0,
      openQuestions: version.openQuestions.length,
      officialStateChanged: 0,
    },
  };
  return result;
}

export function finalizeCommandPreview(result: CommandPreviewResult): CommandPreviewResult {
  const blocking = result.warnings.some((item) => item.blocking);
  let status: CommandPreviewStatus;
  if (result.errors.length > 0) status = "invalid";
  else if (result.openQuestions.length > 0) status = "needs_clarification";
  else if (blocking) status = "pending_ruling";
  else status = "ready";
  result.status = status;
  result.diff = {
    unitPositionChanges: structuredClone(result.unitPositions),
    airTasks: structuredClone(result.airTasks),
    contactAreas: structuredClone(result.contactAreas),
    warnings: structuredClone(result.warnings),
    errors: structuredClone(result.errors),
    changed:
      result.unitPositions.some((item) => item.moved) ||
      result.airTasks.length > 0 ||
      result.contactAreas.length > 0,
    counts: {
      unitPositions: result.unitPositions.length,
      unitMoves: result.unitPositions.filter((item) => item.moved).length,
      airTasks: result.airTasks.length,
      contactAreas: result.contactAreas.length,
      warnings: result.warnings.length,
      errors: result.errors.length,
    },
  };
  if (result.level === "intent" && result.unitPositions.some((item) => item.status === "projected")) {
    result.level = "projected";
  }
  result.counts = {
    units: result.unitPositions.length,
    unitMoves: result.unitPositions.filter((item) => item.moved).length,
    airTasks: result.airTasks.length,
    contactAreas: result.contactAreas.length,
    warnings: result.warnings.length,
    errors: result.errors.length,
    openQuestions: result.openQuestions.length,
    officialStateChanged: 0,
  };
  result.summary = `未发布预演 ${status}：单位 ${result.counts.units}（移动 ${result.counts.unitMoves}），航空任务 ${result.counts.airTasks}，接触区域 ${result.counts.contactAreas}，警告 ${result.counts.warnings}，错误 ${result.counts.errors}`;
  return result;
}

export function buildCommandPreviewResult(input: {
  r2?: import('../simulation/r2-campaign-rules.js').R2CampaignRules;
  state: CampaignState;
  round: RoundWorkFile;
  intent: CommandInterpretation;
  version: CommandInterpretationVersion;
  baselineDigest: string;
  rulesVersion: string;
  rulesDigest?: string;
  estimates?: readonly import("./command-preview-perspective.js").ContactEstimate[];
  perspective?: string;
}): CommandPreviewResult {
  const result = baseResult(input);
  const { intent, version, state, round } = input;
  if (version.translation?.status === "failed" || version.translation?.errorCode) {
    result.errors.push({
      code: version.translation?.errorCode ?? "COMMAND_TRANSLATION_FAILED",
      message: "该版本翻译未得到可用候选，保留原话等待补充",
    });
  }
  if (!version.candidate) {
    if (result.errors.length === 0) {
      result.errors.push({ code: "NO_CANDIDATE", message: "该意图版本缺少格式化候选" });
    }
    return finalizeCommandPreview(result);
  }
  if (version.validationErrorCode) {
    result.errors.push({
      code: version.validationErrorCode,
      message: "候选未通过命令校验，需修订后重新提交",
    });
  }
  if (version.openQuestions.length > 0) {
    result.warnings.push({
      code: "OPEN_QUESTIONS",
      message: `存在 ${version.openQuestions.length} 项未决问题，确认前需澄清`,
      blocking: true,
    });
  }
  if (version.openQuestions.length > 0) {
    return finalizeCommandPreview(result);
  }
  if (intent.stage === "orders") {
    previewOrders(state, round, intent, version, result, input.estimates, input.r2);
  } else {
    previewRecon(state, intent, version, result, round);
  }
  return finalizeCommandPreview(result);
}

export type { CommandPreviewError };
