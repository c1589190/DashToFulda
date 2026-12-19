import { readFileSync } from 'node:fs';
import type { CampaignState } from '../model/campaign.js';
import { syncUnitProjection } from '../deployment/projection.js';
import { attachMobilizationFile } from '../mobilization/plan.js';
import { allocateStockToNodes, collectInventoryNodeIds, directStockOfFormationNode } from '../mobilization/progress.js';
import { addStock, emptyStock } from '../mobilization/stock.js';
import type { Curve } from '../mobilization/curve.js';

interface Profile {
  version: string;
  curves: Record<string, Curve>;
  units: Record<string, { initial: number; hours: number; curve: string; disabled?: boolean }>;
}

// Apply only at scenario creation, never when reading a saved ledger.
export function applyMobilization1980(state: CampaignState, path: string) {
  const profile: Profile = JSON.parse(readFileSync(path, 'utf8'));
  const plans = state.mobilization!.plans;
  const tree = state.formations;
  const index = new Map(tree.nodes.map(n => [n.id, n]));
  const candidates = plans.filter(p => p.initialRatio !== undefined && p.initialRatio < 0.9);
  if (candidates.length !== Object.keys(profile.units).length) throw Error('请复核动员候选名单');
  for (const p of candidates) {
    const rule = profile.units[p.motherId];
    if (!rule || rule.initial / 100 !== p.initialRatio || !profile.curves[rule.curve] ||
        !Number.isInteger(rule.hours) || rule.hours <= 0) throw Error(`动员配置异常 ${p.motherId}`);
    p.planVersion = profile.version;
    p.normalHours = rule.hours;
    p.issueCurve = profile.curves[rule.curve];
    if (rule.disabled) {
      p.approval = 'excluded';
      p.pendingReason = '年代或编制待复核，保留原盘，不执行动员';
      continue;
    }
    const ids = collectInventoryNodeIds(tree, p.nodeId);
    const stock = ids.reduce((sum, id) => addStock(sum, directStockOfFormationNode(index.get(id)!)), emptyStock());
    // The mixed legacy ledger cannot safely be divided by readiness to infer headcount.
    const target = { personnel: stock.personnel, equipment: p.target?.equipment ?? stock.equipment };
    const arrived = { personnel: Math.round(target.personnel * p.initialRatio!), equipment: stock.equipment };
    const split = allocateStockToNodes({ personnel: arrived.personnel, equipment: {} }, ids, id => index.get(id));
    for (const id of ids) {
      const node = index.get(id)!;
      if (directStockOfFormationNode(node).personnel > 0) {
        node.direct.personnel = { status: 'estimated', value: split[id]!.personnel, basis: `${profile.version} 编制上限 × ${rule.initial}%` };
      }
    }
    delete p.pendingReason;
    Object.assign(p, {
      approval: 'approved', configStatus: 'active', orderedHour: 0, arrived, target, arrivedEstimated: true,
      basis: `剧本估算 ${rule.curve}，见 docs/mob1980.md`, credibility: 'scenario-estimate',
      targetBasis: '原树员额作上限，装备有旧计划按计划，无目标保持原库存',
      notes: ['时限从下令起算，未计训练与到场时间。'],
    });
  }
  Object.assign(state, syncUnitProjection(state));
  attachMobilizationFile(state, { planVersion: profile.version, plans });
}
