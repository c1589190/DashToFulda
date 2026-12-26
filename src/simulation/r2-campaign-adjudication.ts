import { z } from "zod";
import { R2_OUTCOMES } from "./r2-probability.js";
import { digestOf } from "../storage/digest.js";
import { ReadinessError } from "../readiness/model.js";
import { r2LossChoice, r2MotionChoice, r2ControlChoice, type R2EffectAuthority } from "./r2-effect-rulings.js";
import type { R2IsolatedEncounter } from "./r2-isolated-round.js";
import type { R2TrialSummary } from "./r2-ground-phase.js";

const basis = z.string().max(1000).regex(/\S/);
const roll = z.int().min(1).max(100);
const strength = z.number().positive().finite();
const organization = z.number().min(0).max(100).finite();
const decision = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("specified"), source: z.enum(["external", "gm"]), roll }),
  z.strictObject({ mode: z.literal("outcome"), outcome: z.enum(R2_OUTCOMES) }),
]);
const ruling = z.strictObject({ eventId: z.string().min(1).max(200), operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), basis,
  refereeId: z.string().min(1).max(200).optional(), decidedAt: z.iso.datetime().optional(), decision: decision.optional(),
  intensity: z.enum(["low", "normal", "high", "extreme"]).optional(),
  weights: z.strictObject({ a: strength.optional(), b: strength.optional() }).refine(row => row.a !== undefined || row.b !== undefined).optional(),
  organization: z.strictObject({ a: organization.optional(), b: organization.optional() }).refine(row => row.a !== undefined || row.b !== undefined).optional(),
  scene: z.enum(["plain", "city", "forest", "mountain", "river"]).optional(),
  priorDiceOperationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  losses: r2LossChoice.optional(),
  motion: z.array(r2MotionChoice).min(1).max(100).refine(rows => new Set(rows.map(row => row.deploymentId)).size === rows.length).optional(),
  control: z.array(r2ControlChoice).min(1).max(100).refine(rows => new Set(rows.map(row => row.objectiveId)).size === rows.length).optional(),
}).refine(row => row.decision !== undefined || row.intensity !== undefined || row.weights !== undefined || row.organization !== undefined ||
  row.scene !== undefined || row.losses !== undefined || row.motion !== undefined || row.control !== undefined);
const entries = z.array(ruling).max(200).refine(rows => new Set(rows.map(row => row.eventId)).size === rows.length);
export type R2AdjudicationInput = z.input<typeof entries>;

function invalid(code: string): never { throw new ReadinessError("NEEDS_RULING", code); }

export function bindR2Adjudications(input: R2AdjudicationInput | undefined, refereeId: string, decidedAt: string,
  trustedPrior?: R2AdjudicationInput, reviewed?: R2TrialSummary) {
  if (input === undefined) return undefined;
  const parsed = entries.safeParse(input);
  if (!parsed.success) return invalid("R2_ADJUDICATION_INVALID");
  const payload = ({ refereeId: _actor, decidedAt: _time, priorDiceOperationId: _prior, ...row }: R2AdjudicationInput[number]) => row;
  return parsed.data.map(row => {
    const prior = trustedPrior?.find(candidate => candidate.eventId === row.eventId && digestOf(payload(candidate)) === digestOf(payload(row)));
    if (prior) return structuredClone(prior);
    // 完整 trial_run 和指挥所局部编辑都只能引用本次重裁的来源，不接受客户端指定旧稿。
    const dice = reviewed?.engagements.find(event => event.contest === row.eventId)?.dice;
    const origin = dice?.ruling?.operationId ?? dice?.parameterSource?.operationId;
    return { ...payload(row), refereeId, decidedAt, ...(origin && !row.decision ? { priorDiceOperationId: origin } : {}) };
  });
}

export function campaignAdjudications(input?: R2AdjudicationInput) {
  const parsed = entries.safeParse(input ?? []);
  if (!parsed.success || parsed.data.some(row => !row.decidedAt || !row.refereeId)) return invalid("R2_ADJUDICATION_AUTHORITY_MISSING");
  const indexed = new Map(parsed.data.map(row => [row.eventId, row]));
  const used = new Set<string>();
  function apply(event: R2IsolatedEncounter): R2IsolatedEncounter {
    const row = indexed.get(event.id);
    if (!row) return event;
    used.add(event.id);
    const { basis, operationId } = row;
    const refereeId = row.refereeId!, decidedAt = row.decidedAt!;
    const authority: R2EffectAuthority = { source: "gm", basis, refereeId, decidedAt };
    return { ...event, ...(row.scene ? { scene: row.scene, terrainRuling: { rules: event.scene, adopted: row.scene, authority } } : {}),
      ...(!row.decision && (row.priorDiceOperationId !== undefined || row.scene !== undefined || row.weights !== undefined || row.intensity !== undefined) ? {
        parameterRevision: { operationId, priorOperationId: row.priorDiceOperationId },
      } : {}),
      ...(row.losses ? { lossRuling: { chosen: row.losses, authority } } : {}),
      ...(row.motion ? { motionRulings: row.motion.map(item => ({ ...item, authority })) } : {}),
      ...(row.control ? { controlRulings: row.control.map(item => ({ ...item, authority })) } : {}),
      ...(row.decision ? { ruling: { ...row.decision, operationId, basis, refereeId, decidedAt } } : {}),
      ...(row.intensity ? { intensityOverride: { level: row.intensity, basis, refereeId } } : {}),
      ...(row.weights ? { weightRuling: { ...row.weights, basis, refereeId, decidedAt } } : {}),
      ...(row.organization ? { organizationRuling: { ...row.organization, basis, refereeId, decidedAt } } : {}) };
  }
  function finish() {
    if (used.size !== indexed.size) return invalid("R2_ADJUDICATION_EVENT_ABSENT");
  }
  return { apply, finish };
}