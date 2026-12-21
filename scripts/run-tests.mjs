import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, sep } from 'node:path';

// Discover sources so a moved or removed test cannot run again from stale dist output.
const groups = ['core', 'scenario', 'integration'];
const requested = process.argv[2];
if (requested && !groups.includes(requested)) throw new Error(`未知测试组 ${requested}`);
const files = readdirSync('tests', { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.test.ts'))
  .filter(file => {
    const directory = file.split(sep)[0];
    const group = groups.includes(directory) ? directory : 'core';
    return !requested || group === requested;
  })
  .sort()
  .map(file => join('dist', 'tests', file.replace(/\.ts$/, '.js')));
if (!files.length) throw new Error('未发现测试文件');
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
