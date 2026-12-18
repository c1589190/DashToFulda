import { resolve } from 'node:path';
import { loadScenario as load } from '../src/scenario/index.js';
export * from '../src/scenario/index.js';

// Small, deterministic quantities for isolated rule tests.
export function loadScenario(_assetsDir?: string) {
  return load(resolve('tests/fixtures'));
}
