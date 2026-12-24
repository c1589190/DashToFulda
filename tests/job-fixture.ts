import { setTimeout as delay } from 'node:timers/promises';
import { setupRuntime, RECON_RULES, seatToken } from './runtime-helpers.js';
import { agentJobs } from '../src/runtime/agent-jobs.js';
import type { SeatModelContext } from '../src/runtime/agent-model.js';
import type { Job } from '../src/runtime/agent-job-store.js';

export const seats = (['red:hq', 'blue:hq'] as const).map((seat) => ({ seat, token: seatToken(seat) }));
export const input = { openingHour: 0, stage: 'recon' as const, operationId: 'run' };
export function reply(c: SeatModelContext) {
  return c.mode === 'deliberate'
    ? { complete: true, memo: '演练' }
    : { complete: true, candidate: { kind: 'none' }, submit: true };
}
export function jobFixture() {
  const env = setupRuntime('job-runtime', { seats: false });
  for (const { seat, token } of seats)
    env.service.assignParticipant(env.host, {
      operationId: `assign-${seat}`,
      participantId: `dm-${seat.replace(':', '-')}`,
      role: 'dm',
      seat,
      displayName: seat,
      kind: 'agent',
      credential: token,
    });
  env.service.openRound(env.host, { operationId: 'open', reconRules: RECON_RULES });
  const jobs = agentJobs(env.service);
  return {
    ...env,
    jobs,
    async until(match: (j: Job) => boolean) {
      for (let i = 0; i < 300; i++) {
        const job = jobs.status(env.host, 'run');
        if (match(job)) return job;
        await delay(10);
      }
      throw Error('任务未达到预期状态');
    },
  };
}
