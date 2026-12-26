import { setupTimelineRuntime, upgradeEnv, forkFromOpening, correctBranch, signReplaySteps } from './timeline-helpers.js';
import type { CombatSelection } from '../src/model/combat-rules.js';

export function doubleLine(combatRules?: CombatSelection) {
  const env = setupTimelineRuntime('care-recon', { rulePath: 'R1', recon: true, largeFormation: true,
    ...(combatRules ? { combatRules } : {}),
  });
  upgradeEnv(env, 'upgrade-care');
  const branch = forkFromOpening(env, 'fork-care');
  correctBranch(
    env,
    branch.branchId,
    [{ target: { kind: 'unit.morale', unitId: 'blue-11acr' }, expectedValue: 'high', newValue: 'low' }],
    '合成修正',
    'correct-care',
  );
  const s = env.getService();
  const target = s.listTimelineNodes(env.host, {}).nodes.find((n) => n.hour === 24)!;
  signReplaySteps(
    env,
    s.startTimelineReplay(env.host, { operationId: 'replay-care', branchId: branch.branchId, targetNodeId: target.nodeId }),
    'sign-care',
  );
  return env;
}
