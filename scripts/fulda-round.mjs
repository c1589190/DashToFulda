import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openGame, readStartup } from '../dist/src/config/startup.js';
import { activeSeats } from '../dist/src/model/types.js';
import { loadOfficialState } from '../dist/src/runtime/core.js';
import { DecisionRuntimeService, ensureDecisionRuntimeHost } from '../dist/src/runtime/service.js';
import { listenViewerServer } from '../dist/src/viewer/server.js';
import { seats, models, rules, seatContext, draft } from './fulda-brief.mjs';
import { verifyAtlas } from './fulda-atlas.mjs';

process.umask(0o077);
const args = process.argv.slice(2);
const interactive = args.at(-1)==='--interactive';
if(interactive)args.pop();
let retryFailed;
if(args.at(-2)==='--retry-failed') {
  retryFailed=args.pop();args.pop();
  if(interactive || args[0]!=='--settle' || !/^[A-Za-z0-9_.-]{1,64}$/.test(retryFailed)) throw Error('INVALID_RETRY');
}
const [mode,id,from='0',flag,branch,extra]=args;
if(flag!==undefined && (flag!=='--branch'||!branch||!id||mode==='--new')) throw Error('INVALID_BRANCH');
const openingHour = Number(from);
if (extra || !/^(0|[1-9]\d*)$/.test(from) || !Number.isSafeInteger(openingHour) || openingHour % 4 || (mode==='--new' && openingHour)) throw Error('INVALID_HOUR');
const prefix = openingHour ? `H${openingHour}-` : '';
if (!['--new','--view','--recon','--orders','--settle','--publish','--draft'].includes(mode) ||
    (mode === '--new' ? !!id : !/^fulda-round-[A-Za-z0-9]{6}$/.test(id ?? ''))) throw Error('INVALID_RUN');
const atlasDir = verifyAtlas();
mkdirSync('.runtime', { recursive: true });
const root = id ? join('.runtime',id) : mkdtempSync('.runtime/fulda-round-');
const game = resolve(root,'game');
const {openLiveBranch}=await import('../dist/src/timeline/live-branch.js');
const saveDir = branch ? openLiveBranch(game,branch) : game;
const authorityRoot = branch ? game : undefined;
const workspace = branch ? join(root,'runs',branch) : root;
mkdirSync(workspace,{recursive:true});
const file = name => join(root,name);
const read = name => JSON.parse(readFileSync(file(name),'utf8'));
const store = (name,data) => writeFileSync(file(name),JSON.stringify(data),{flag:'wx'});
console.log(root);
if (!id) {
  openGame(readStartup('config/central.json'),saveDir);
  store('host.json',randomUUID());
}
const state = loadOfficialState(saveDir);
if (mode !== '--view' && (state.campaignId !== 'fulda-central' || state.combatRules.version !== 'R2')) throw Error('WRONG_SCENARIO');
const hostToken = read('host.json');
const runtime = id ? new DecisionRuntimeService({saveDir,authorityRoot}) : ensureDecisionRuntimeHost({saveDir,hostToken});
const host = runtime.authenticate(hostToken);
if (!id) {
  const profiles = {}, assistants = {};
  const active = activeSeats(state.formations);
  if(active.length!==seats.length || !seats.every(s=>active.includes(s))) throw Error('WRONG_SEATS');
  for (const seat of active) {
    const token = randomUUID(), participantId = randomUUID();
    profiles[seat] = { token, participantId };
    runtime.assignParticipant(host,{operationId:`dm-${seat}`,participantId,role:'dm',kind:'agent',seat,
      credential:token,displayName:`${seat} · 决策人`});
    const ga = randomUUID();
    assistants[seat] = randomUUID();
    runtime.assignParticipant(host,{operationId:`ga-${seat}`,participantId:ga,role:'ga',kind:'agent',credential:assistants[seat],displayName:`${seat} · Game Assistant`});
    runtime.grantDelegation(host,{operationId:`delegate-${seat}`,delegateParticipantId:ga,seats:[seat],permissions:['action.record','context.read']});
  }
  store('seats.json',profiles); store('ga.json',assistants);
  runtime.openRound(host,{operationId:'open',reconDeadlineHour:0.25,reconRules:rules});
}
const profiles = read('seats.json'), assistants = read('ga.json');
const dm = seat => runtime.authenticate(profiles[seat].token);
const ga = seat => runtime.authenticate(assistants[seat]);
const round = () => runtime.store.readRound(openingHour);
const env = {runtime,host,saveDir,authorityRoot,state,round,dm,ga,root:workspace,profileRoot:root,interactive,retryFailed};
async function main() {
  if (mode === '--view') {
    const server = await listenViewerServer({saveDir,runtime,atlasDir,host:'127.0.0.1',port:0});
    console.log(server.url); return;
  }
  if (mode === '--new') return;
  if (state.hour !== openingHour || state.victory) throw Error('WRONG_OPENING');
  if (!round() && openingHour && ['--recon','--draft'].includes(mode)) {
    if (runtime.store.readRound(openingHour-4)?.phase !== 'published') throw Error('PREVIOUS_ROUND_REQUIRED');
    runtime.openRound(host,{operationId:`open-${openingHour}`,openingHour,reconDeadlineHour:openingHour+0.25,reconRules:rules});
  }
  if (round()?.targetHour !== openingHour+4) throw Error('WRONG_ROUND');
  if (mode === '--settle' || mode === '--publish') return (await import('./fulda-gm.mjs')).settle(env, mode === '--publish');
  const stage = mode === '--orders' ? 'orders' : 'recon';
  if (stage === 'recon' && round().phase === 'recon_frozen') return (await import('./fulda-observe.mjs')).publish(env);
  if (round().phase !== `${stage}_intake`)  throw Error('WRONG_PHASE');
  const ask = models(env);
  const jobs = seats.map(async seat => {
    const path = join(branch ? `runs/${branch}` : '',`${prefix}${stage}-${seat.replace(':','-')}.json`);
    const context = seatContext(runtime,dm(seat),stage,openingHour);
    if (!existsSync(file(path))) store(path,await draft(ask,context,stage));
    console.log(stage,seat,'初稿收妥');
    if (mode !== '--draft') await (await import('./fulda-review.mjs')).review(env,context,stage,read(path).candidate,ask);
  });
  const failed = (await Promise.allSettled(jobs)).find(j=>j.status === 'rejected');
  if (failed) throw failed.reason;
  if (mode === '--draft') return;
  const {checkReviews} = await import('./fulda-gm.mjs');
  checkReviews(round(),stage);
  const joint = runtime.previewCommandGroup(host,{openingHour,stage,scope:'campaign'});
  const pending = new Set(['refereeInput','air.adjudication','ground.movements','ground.engagements','strikes','RECON_PENDING_RULING']);
  if (joint.errors.length || joint.conflicts.length || joint.missing.some(k=>!pending.has(k)) ||
      !seats.every(seat=>joint.members.some(m=>m.seat===seat))) throw Error('JOINT_REVIEW_REQUIRED');
  if (stage === 'recon') {
    runtime.freezeRecon(host,{openingHour,operationId:prefix+'freeze-recon'});
    await (await import('./fulda-observe.mjs')).publish(env);
  } else runtime.freezeOrders(host,{openingHour,operationId:prefix+'freeze-orders'});
  console.log(round().phase);
}
try { await main(); } catch (error) {
  const code = error.code ?? error.message;
  console.error(/^[A-Z_0-9]{2,64}$/.test(code)?code:'RUN_FAILED',[...String(error.stack).matchAll(/\/([a-zA-Z0-9-]+\.(?:js|mjs):\d+:\d+)/g)].slice(0,6).map(m=>m[1]));
  process.exitCode=1;
}
