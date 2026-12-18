import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedIntelligence, type IntelSeed, type ReportDraft } from '../intelligence/index.js';
import type { LoadedScenario, ScenarioReconSubmission } from './loader.js';
import type { ReconRefereeInput } from '../reconnaissance/index.js';

interface DemoReconRound {
  orders: Array<Omit<ScenarioReconSubmission, 'preparedBy' | 'confirmedBy'>>;
  referee: ReconRefereeInput;
  observations: ReportDraft[];
}

export function attachIntelligence(scenario: LoadedScenario, directory: string) {
  const read = <T>(name: string): T => JSON.parse(
    readFileSync(join(scenario.scenarioDir, directory, name), 'utf8'),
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
