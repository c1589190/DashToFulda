import type { CampaignState } from "../model/campaign.js";
import { allocateInteger } from "../mobilization/progress.js";
import { allocateQuotas } from "./quota.js";
import type { ReforgerRecipientState, ReforgerSegmentState } from "./types.js";

const EPS = 1e-9;

export function desiredFromSegment(segment: ReforgerSegmentState, hour: number): number {
  const span = segment.endHour - segment.startHour;
  if (span <= EPS) {
    return hour >= segment.endHour - EPS ? segment.quota : segment.startIssued;
  }
  const bounded = Math.max(0, Math.min(segment.endHour, hour) - segment.startHour);
  if (bounded <= 0) return segment.startIssued;
  if (bounded >= span) return segment.quota;
  const added = segment.quota - segment.startIssued;
  if (added <= 0) return segment.startIssued;
  return segment.startIssued + Math.floor((added * bounded) / span + 1e-12);
}

export function recipientIssuedAtHour(
  recipient: ReforgerRecipientState,
  model: string,
  hour: number,
): number {
  const segment = recipient.segments[model];
  if (!segment) return recipient.issued[model] ?? 0;
  return Math.max(recipient.issued[model] ?? 0, desiredFromSegment(segment, hour));
}

export function groupModelStockRemaining(
  state: CampaignState,
  groupId: string,
  model: string,
): number {
  const reforger = state.reforger;
  if (!reforger) return 0;
  const group = reforger.plan.groups.find((item) => item.groupId === groupId);
  if (!group) return 0;
  return group.siteIds.reduce(
    (sum, siteId) => sum + (reforger.depots[siteId]?.models[model]?.remaining ?? 0),
    0,
  );
}

export function groupRecipients(
  state: CampaignState,
  groupId: string,
): ReforgerRecipientState[] {
  if (!state.reforger) return [];
  return Object.values(state.reforger.recipients)
    .filter((recipient) => recipient.groupId === groupId)
    .sort((a, b) => a.unitId.localeCompare(b.unitId));
}

/**
 * 外部扣库后：先结清此前发放段已计入 issued，再以当前已发为新起点重排余下工时。
 * 未到者起点取到达时刻；已过换装截止者不再获得新工时。
 */
export function refreshSegmentsAfterExternalChange(
  state: CampaignState,
  eventHour: number,
): void {
  const reforger = state.reforger;
  if (!reforger) return;
  const groupIds = new Set(Object.values(reforger.recipients).map((item) => item.groupId));
  for (const groupId of [...groupIds].sort()) {
    const recipients = groupRecipients(state, groupId);
    const models = new Set<string>();
    for (const recipient of recipients) {
      for (const model of Object.keys(recipient.target)) models.add(model);
    }
    for (const model of [...models].sort()) {
      const stockRemaining = groupModelStockRemaining(state, groupId, model);
      const participants = recipients
        .filter((recipient) => (recipient.target[model] ?? 0) > 0)
        .map((recipient) => ({
          id: recipient.unitId,
          target: recipient.target[model] ?? 0,
          issued: recipient.issued[model] ?? 0,
        }));
      if (participants.length === 0) continue;
      const quotas = allocateQuotas(participants, stockRemaining);
      for (const recipient of recipients) {
        const target = recipient.target[model] ?? 0;
        if (target <= 0) continue;
        const issued = recipient.issued[model] ?? 0;
        const alreadyComplete =
          recipient.refitComplete || eventHour >= recipient.refitEndHour - EPS;
        if (alreadyComplete) {
          recipient.segments[model] = {
            startHour: eventHour,
            startIssued: issued,
            quota: issued,
            endHour: eventHour,
          };
          continue;
        }
        const start = Math.max(eventHour, recipient.arrivingHour);
        const end = recipient.refitEndHour;
        const quota = end <= start + EPS ? issued : Math.max(issued, quotas[recipient.unitId] ?? issued);
        recipient.segments[model] = {
          startHour: start,
          startIssued: issued,
          quota,
          endHour: end,
        };
      }
    }
  }
}

export function nodeDistributionForIssued(
  recipient: ReforgerRecipientState,
  model: string,
  cumulativeIssued: number,
  airlift = false,
): Record<string, number> {
  const targets = airlift ? recipient.airliftNodeTargets[model] : recipient.nodeTargets[model];
  if (!targets || Object.keys(targets).length === 0) {
    return cumulativeIssued > 0 ? { [recipient.nodeId]: cumulativeIssued } : {};
  }
  const weights = Object.entries(targets)
    .filter(([, amount]) => amount > 0)
    .map(([id, weight]) => ({ id, weight }));
  if (weights.length === 0) {
    return cumulativeIssued > 0 ? { [recipient.nodeId]: cumulativeIssued } : {};
  }
  const allocation = allocateInteger(cumulativeIssued, weights);
  const output: Record<string, number> = {};
  for (const [id, amount] of Object.entries(allocation)) {
    if (amount > 0) output[id] = amount;
  }
  return output;
}

export function nodeDeltaForIssuance(
  recipient: ReforgerRecipientState,
  model: string,
  previousIssued: number,
  nextIssued: number,
  airlift = false,
): Record<string, number> {
  const before = nodeDistributionForIssued(recipient, model, previousIssued, airlift);
  const after = nodeDistributionForIssued(recipient, model, nextIssued, airlift);
  const delta: Record<string, number> = {};
  for (const nodeId of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const amount = (after[nodeId] ?? 0) - (before[nodeId] ?? 0);
    if (amount !== 0) delta[nodeId] = amount;
  }
  return delta;
}
