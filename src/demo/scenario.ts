import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedIntelligence, type IntelSeed, type ReportDraft } from '../intelligence/index.js';
import { loadScenario, type ScenarioReconSubmission } from '../scenario/index.js';
import type { ReconRefereeInput } from '../reconnaissance/index.js';

interface DemoReconRound {
  orders: Array<Omit<ScenarioReconSubmission, 'preparedBy' | 'confirmedBy'>>;
  referee: ReconRefereeInput;
  observations: ReportDraft[];
}

/** Keep the legacy no-recon fixture usable for independent core tests. */
export function loadDemoScenario(assetsDir: string) {
  const scenario = loadScenario(assetsDir);
  const read = <T>(name: string): T => JSON.parse(
    readFileSync(join(scenario.scenarioDir, 'intelligence', name), 'utf8'),
  );
  scenario.openingState = seedIntelligence(scenario.openingState, read<IntelSeed>('opening.json'));
  for (const round of scenario.rounds) {
    const { orders, referee, observations } = read<DemoReconRound>(`round-${round.turn}.json`);
    round.recon = {
      orderSubmissions: orders.map(order => {
        const dm = { role: 'dm' as const, seat: order.seat, id: `demo-${order.seat}` };
        return { ...order, preparedBy: dm, confirmedBy: dm };
      }),
      referee,
    };
    round.referee.ground.observations = observations;
  }
  return scenario;
}
