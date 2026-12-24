import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { setupTimelineRuntime, upgradeEnv, forkFromOpening, signReplaySteps } from './timeline-helpers.js';
import { FORMAL_LOCK, TIMELINE_LOCK, timelineNodePath } from '../src/timeline/paths.js';
import { readCurrentPointer } from '../src/storage/campaign-store.js';

test('升级交换前保留锁，故障恢复原索引；样例脚本拒绝覆盖既有存档', t => {
  const env = setupTimelineRuntime('timeline-upgrade-safety');
  const dir = env.saveDir;
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const original = readCurrentPointer(dir);
  const sample = spawnSync(process.execPath,['scripts/timeline-sample.mjs',dir]);
  assert.notEqual(sample.status,0);
  assert.deepEqual(readCurrentPointer(dir),original);
  const index = join(dir,'timeline');
  mkdirSync(index, {recursive:true});
  const marker = join(index,'prior-index');
  writeFileSync(marker,'prior');
  let inside = false;
  env.restart({timelineFaultInjector(stage:string) {
    if (stage !== 'upgrade-before-pointer-swap') return;
    inside = [FORMAL_LOCK,TIMELINE_LOCK].every(file => existsSync(join(dir,file)));
    throw Error('injected');
  }});
  assert.throws(() => upgradeEnv(env));
  assert.equal(inside,true);
  assert.equal(readFileSync(marker,'utf8'),'prior');
  assert.deepEqual(readCurrentPointer(dir),original);
  env.restart();
  const upgraded = upgradeEnv(env);
  assert.equal(readFileSync(join(dir,upgraded.backupPath!,'previous-timeline','prior-index'),'utf8'),'prior');
});

test('正式线切换核实重推来源，来源摘要错配时保留原正式线', t => {
  const env = setupTimelineRuntime('timeline-source');
  const {saveDir,service,host} = env;
  t.after(() => rmSync(saveDir,{recursive:true,force:true}));
  upgradeEnv(env);
  const {branchId} = forkFromOpening(env);
  const fromNodeId = service.listTimelineNodes(host).formal.headNodeId;
  const replay = signReplaySteps(env,service.startTimelineReplay(host,{
    operationId:'replay',branchId,targetNodeId:fromNodeId,
  }));
  const nodeId = replay.branch.headNodeId;
  const {comparisonDigest} = service.compareTimelineNodes(host,{fromNodeId,toNodeId:nodeId});
  const file = timelineNodePath(saveDir,nodeId);
  const node = JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...node,sourceOrdersDigest:'mismatch'}));
  assert.throws(() => service.activateTimelineBranch(host,{
    operationId:'activate',branchId,nodeId,approval:{comparisonDigest,reason:'复核'},
  }), {code:'TARGET_INCOMPLETE'});
  assert.equal(readCurrentPointer(saveDir).formalNodeId,fromNodeId);
});
