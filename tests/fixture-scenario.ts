import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SeatId } from '../src/model/types.js';
import { loadScenario } from '../src/scenario/index.js';
export * from '../src/scenario/index.js';

const root = resolve('tests/fixtures');
export const FIXTURE_SEATS: readonly SeatId[] = JSON.parse(
  readFileSync(resolve(root, 'scenario/scenario.json'), 'utf8'),
).seats;

export function loadFixture() {
  return loadScenario(root);
}
