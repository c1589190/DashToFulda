import { resolve } from 'node:path';
import { loadScenario as load } from '../src/scenario/index.js';
export * from '../src/scenario/index.js';

// Preserve the historical fixture roster independently of new campaign seats.
export const FIXTURE_SEATS = [
  'red:fulda', 'red:northag', 'red:hq', 'blue:fulda', 'blue:northag', 'blue:hq',
] as const;

// Small, deterministic quantities for isolated rule tests.
export function loadScenario(_assetsDir?: string) {
  return load(resolve('tests/fixtures'));
}
