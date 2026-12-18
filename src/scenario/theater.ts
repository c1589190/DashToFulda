import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CampaignState } from '../model/campaign.js';
import type { SeatId } from '../model/types.js';
import type { FormationDocument } from '../formations/model.js';
import { deriveLegacyDeployments } from '../deployment/deployments.js';
import { syncUnitProjection } from '../deployment/projection.js';
import type { DeploymentDocument } from '../deployment/types.js';

interface Entry {
  motherId: string;
  assignedSeat: SeatId;
  deploymentEntityId: string | null;
  formationNodes: number;
}

export function assembleTheater(state: CampaignState, manifest: string): CampaignState {
  const entries: Entry[] = JSON.parse(readFileSync(manifest, 'utf8')).units;
  const deployments = deriveLegacyDeployments(state.units);
  const commands = new Map(deployments.entities.map(e => [state.commandAssignments[e.id], e.formationNodeId]));
  for (const entry of entries) {
    const { motherId: id, assignedSeat: seat } = entry;
    const command = commands.get(seat);
    if (!command || !/^[\w-]+$/.test(id)) throw Error(`Invalid formation assignment: ${id}`);
    const read = (file: string) => JSON.parse(readFileSync(join(dirname(manifest), 'units', id, file), 'utf8'));
    const tree: FormationDocument = read('formation.json');
    const doc: DeploymentDocument = read('deployments.json');
    const root = tree.nodes.find(node => node.id === id);
    if (!root || tree.root_id !== id || root.parent_id !== null || root.side !== seat.split(':')[0]
      || tree.nodes.length !== entry.formationNodes) throw Error(`Invalid formation: ${id}`);
    const entity = doc.entities[0];
    if (doc.entities.length !== (entry.deploymentEntityId ? 1 : 0)
      || (entity && (entity.id !== entry.deploymentEntityId || entity.formationNodeId !== id))) {
      throw Error(`Invalid deployment: ${id}`);
    }
    // Off-map formations must not inherit the command post's location or strength.
    root.parent_id = entity ? command : state.formations.root_id;
    if (entity) deployments.entities.push({ ...entity, id });
    else root.metadata = { ...root.metadata, offMap: doc.metadata?.offMap };
    state.commandAssignments[id] = seat;
    state.formations.nodes.push(...tree.nodes);
  }
  state.deployments = deployments;
  state.dataVersion = 2;
  return syncUnitProjection(state);
}
