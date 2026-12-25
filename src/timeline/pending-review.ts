import { WorkStore } from '../runtime/store.js';
import { computeResultDigest } from '../simulation/signing.js';
import { branchWorkspaceAbs } from './paths.js';
import { nodeStateForView, type TimelineView } from './store.js';
import type { ReplayResult, ReplayStepRecord, TimelineBranchRecord, TimelineNodeRecord } from './types.js';

// 和签署使用同一份试算文件，只返回复核所需的差异，缺失时仍允许取消。
export function pendingReview(saveDir: string, view: TimelineView, branch: TimelineBranchRecord,
  head: TimelineNodeRecord, step: ReplayStepRecord): ReplayResult['review'] {
  if (!step.trialId) return;
  const store = new WorkStore(saveDir, { workspaceRoot: branchWorkspaceAbs(saveDir, branch) });
  const trial = store.readTrial(step.openingHour, step.trialId);
  if (!trial || trial.result.openingDigest !== head.stateDigest ||
      trial.frozenOrdersDigest !== step.boundOrdersDigest || computeResultDigest(trial.result) !== step.trialResultDigest) return;
  const opening = nodeStateForView(saveDir, view, head);
  const result = trial.result;
  const ground = result.phases[1].outcome;
  const units: NonNullable<ReplayResult['review']>['units'] = [];
  for (const [unitId, unit] of Object.entries(result.candidateState.units)) {
    const before = opening.units[unitId];
    const personnelDelta = unit.personnel - (before?.personnel ?? 0);
    const count = (equipment: Record<string, number>) => Object.values(equipment).reduce((sum, n) => sum + n, 0);
    const equipmentDelta = count(unit.equipment) - count(before?.equipment ?? {});
    const location = before?.location?.lon !== unit.location?.lon || before?.location?.lat !== unit.location?.lat
      ? unit.location : undefined;
    const next = result.candidateState.r1?.units?.[unitId]?.morale;
    const morale = next !== opening.r1?.units?.[unitId]?.morale ? next : undefined;
    if (!before || personnelDelta || equipmentDelta || location || morale) {
      units.push({ unitId, personnelDelta, equipmentDelta, ...(location ? { location } : {}), ...(morale ? { morale } : {}) });
    }
  }
  return { events: result.events.length, movements: ground.movements.length, engagements: ground.engagements.length, units,
    ...(result.r2 ? { r2Engagements: result.r2.engagements } : {}) };
}
