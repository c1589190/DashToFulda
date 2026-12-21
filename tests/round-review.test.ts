import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { listenMcpHttpServer } from '../src/mcp/http.js';
import { handleRuntimeApi } from '../src/runtime/http-api.js';
import type { Principal } from '../src/runtime/types.js';
import { readCurrentPointer } from '../src/storage/campaign-store.js';
import { prepareFrozenRound0, RECON_RULES, setupRuntime } from './runtime-helpers.js';

const guidance = 'HOST_ONLY_GUIDANCE：按实际到场时刻审理';
const prediction = 'SEALED_PREDICTION：核对双方原令与延迟';
test('八席开局封存不可遗漏任一南德席',()=>{
  const env=setupRuntime('review-eight');
  const {service,host,principals}=env;
  prepareFrozenRound0(env);
  service.reviewAct(host,{...start,openingHour:0,operationId:'begin-8',expectedVersion:service.reviewGet(host).version});
  const reviewer=principals.gm2!, view=service.reviewGet(reviewer);
  assert.deepEqual(view.orders.map(order => order.seat).sort(), [...env.scenario.meta.seats].sort());
  const seal={action:'seal',operationId:'seal-8',expectedVersion:view.version,prediction};
  const checks=view.orders.map(o=>({id:o.id,note:o.seat}));
  for(const side of ['red','blue']) assert.throws(()=>service.reviewAct(reviewer,{
    ...seal,checks:checks.filter(c=>c.note!==`${side}:south`),
  }),{code:'INVALID_RUNTIME_INPUT'});
  service.reviewAct(reviewer,{...seal,checks});
  assert.equal(service.reviewGet(host).stage,'draft');
});
const start = { action:'start', judgeId:'gm-1', reviewerId:'gm-2', guidance } as const;

function frozenCase() {
  const env = setupRuntime('semi-auto-review');
  const { referee } = prepareFrozenRound0(env);
  const host = env.host, judge = env.principals.gm!, reviewer = env.principals.gm2!;
  const service = env.getService;
  const get = (user: Principal = host) => {
    const view = service().reviewGet(user, {openingHour:0});
    assert.ok(view.stage !== 'off');
    return view;
  };
  let seq = 0;
  const act = (user: Principal, fields: {action:string;[key:string]:unknown}) =>
    service().reviewAct(user, { operationId:`act-${++seq}`, openingHour:0,
      expectedVersion:service().reviewGet(host,{}).version, ...fields });
  const sealInput = () => ({
    action:'seal' as const, prediction,
    checks:get(reviewer).orders.map(({ id }) => ({id, note:`已核对原令 ${id}`})),
  });
  const run = (id:string, refereeInput = referee) => {
    const result = service().runTrial(judge, { operationId:`run-${id}`, trialId:id, refereeInput });
    assert.equal(result.status, 'completed');
    assert.equal(get(reviewer).stage, 'review');
    assert.equal(get(reviewer).trialId, id);
  };
  const begin = () => {
    act(host,start);
    service().assignTask(host, { operationId:'assign-judge', assigneeParticipantId:start.judgeId, phase:'cross' });
  };
  const clock = () => readCurrentPointer(env.saveDir).hour;
  return { env, host, judge, reviewer, referee, service, get, act, sealInput, begin, run, clock };
}

test('正式命令冻结前可记录真人倾向，独审不得提前封存', () => {
  const { service, host, principals } = setupRuntime('pre-freeze-guidance');
  service.openRound(host,{operationId:'open', reconRules:RECON_RULES});
  const input = {operationId:'early', openingHour:0, expectedVersion:service.reviewGet(host,{}).version, ...start};
  const receipt = service.reviewAct(host,input);
  assert.deepEqual(service.reviewAct(host,input),receipt);
  assert.throws(() => service.reviewAct(host,{...input,guidance:'新意见'}), {code:'OPERATION_CONFLICT'});
  const judge = service.reviewGet(principals.gm!,{});
  assert.ok(judge.stage !== 'off');
  assert.equal(judge.guidance,guidance);
  const blind = service.reviewGet(principals.gm2!,{});
  assert.ok(!JSON.stringify(blind).includes('HOST_ONLY_GUIDANCE'));
  assert.throws(() => service.reviewAct(principals.gm2!,{
    action:'seal',operationId:'too-early',openingHour:0,expectedVersion:blind.version,prediction,checks:[],
  }));
});

test('主持人兼任主裁时仍须由另一位 GM 独立封存和复核', () => {
  const {host,judge,reviewer,get,act,sealInput,service,referee,clock} = frozenCase();
  assert.throws(() => act(host,{...start,reviewerId:host.participantId}));
  act(host,{...start,judgeId:host.participantId});
  assert.throws(() => act(host,sealInput()), {code:'PERMISSION_DENIED'});
  assert.throws(() => get(judge), {code:'PERMISSION_DENIED'});
  act(reviewer,sealInput());
  assert.doesNotMatch(JSON.stringify(get(host)),/SEALED_PREDICTION/);
  const trial = service().runTrial(host,{operationId:'host-trial',refereeInput:referee});
  assert.equal(trial.status,'completed');
  assert.throws(() => act(host,{action:'review',issues:[]}), {code:'PERMISSION_DENIED'});
  act(reviewer,{action:'review',issues:[]});
  assert.equal(get().stage,'ready');
  assert.equal(clock(),0);
});

test('独审封存要求逐令覆盖，主裁试算前不可见底稿，玩家拒绝访问', () => {
  const {env,host,judge,reviewer,service,get,act,begin,run,sealInput,referee,clock} = frozenCase();
  assert.throws(() => act(host,{...start,reviewerId:start.judgeId}));
  assert.throws(() => act(judge,start));
  begin();
  for (const user of [env.principals.ga!,env.principals['red:hq']!]) {
    assert.throws(() => get(user), {code:'PERMISSION_DENIED'});
    assert.throws(() => act(user,sealInput()));
  }
  const blind = get(reviewer);
  assert.equal(blind.role,'reviewer');
  assert.throws(()=>service().reviewCommandIntents(reviewer, {openingHour:0}),{code:'PERMISSION_DENIED'});
  assert.equal(blind.stage,'blind');
  assert.equal(blind.orders.length,env.scenario.meta.seats.length);
  assert.match(JSON.stringify(blind.orders),/PRIVATE_ORDER_R0_BLUE_FULDA/);
  assert.doesNotMatch(JSON.stringify(blind),/HOST_ONLY_GUIDANCE/);
  assert.throws(() => service().getWorkContext(reviewer), {code:'PERMISSION_DENIED'});
  assert.throws(() => service().prepareAdjudication(reviewer), {code:'PERMISSION_DENIED'});
  assert.equal(get(judge).guidance,guidance);
  assert.throws(() => service().runTrial(judge,{operationId:'too-early', refereeInput:referee}));
  const seal = sealInput();
  assert.throws(() => act(judge,seal));
  assert.throws(() => act(reviewer,{...seal,checks:seal.checks.slice(1)}));
  assert.throws(() => act(reviewer,{...seal,checks:[...seal.checks,seal.checks[0]!]}));
  act(reviewer,seal);
  assert.throws(() => service().reviewAct(reviewer,{
    operationId:'stale',openingHour:0,expectedVersion:blind.version,...seal,
  }), {code:'VERSION_CONFLICT'});
  env.restart();
  assert.equal(get(judge).stage,'draft');
  assert.doesNotMatch(JSON.stringify(get(judge)),/SEALED_PREDICTION/);
  assert.throws(() => act(reviewer,seal));
  run('v1');
  assert.match(JSON.stringify(get(judge)),/SEALED_PREDICTION/);
  assert.throws(() => act(judge,{action:'review',issues:[]}));
  assert.throws(() => service().signTrial(judge,{operationId:'skip-review'}));
  act(reviewer,{action:'review',issues:[]});
  assert.equal(get().stage,'ready');
  assert.throws(() => act(judge,{action:'approve'}));
  assert.throws(() => service().signTrial(host,{operationId:'skip-human'}));
  assert.equal(clock(),0);
  act(host,{action:'approve'});
  assert.equal(get().stage,'approved');
  service().signTrial(judge,{operationId:'sign-v1',trialId:'v1'});
  const publish = {operationId:'publish-v1',openingHour:0};
  assert.throws(() => service().publishRound(judge,publish));
  const result = service().publishRound(host,publish);
  assert.equal(result.closingHour,4);
  assert.deepEqual(service().publishRound(host,publish),result);
  assert.equal(clock(),4);
  assert.doesNotMatch(JSON.stringify(env.sink.records),/HOST_ONLY_GUIDANCE|SEALED_PREDICTION|PRIVATE_ORDER_R0/);
});

test('异议逐项答辩、复核、真人仲裁，重启后仍需独立确认', () => {
  const {env,host,judge,reviewer,get,act,begin,run,sealInput,clock} = frozenCase();
  begin();
  act(reviewer,sealInput());
  run('v1');
  const issue = {id:'Q1',eventId:'round',reason:'请核对该单位参与时段'};
  assert.throws(() => act(reviewer,{action:'review',issues:[{...issue,eventId:'unknown-event'}]}));
  act(reviewer,{action:'review',issues:[issue]});
  assert.equal(get().stage,'reply');
  const answers = [{id:issue.id,reply:'已按原令确认时钟'}];
  assert.throws(() => act(reviewer,{action:'reply',answers}));
  assert.throws(() => act(judge,{action:'reply',answers:[]}));
  act(judge,{action:'reply',answers});
  assert.equal(get().stage,'recheck');
  act(reviewer,{action:'recheck',answers:[{id:issue.id,verdict:'maintain',explanation:'仍需真人决定'}]});
  assert.equal(get().stage,'arbitration');
  assert.throws(() => act(host,{action:'approve'}));
  env.restart();
  assert.equal(get().issues?.[0]?.reply,answers[0]!.reply);
  const decision = {action:'arbitrate' as const,answers:[{id:issue.id,choice:'judge' as const,note:'同意本轮处置'}]};
  assert.throws(() => act(judge,decision));
  act(host,decision);
  assert.equal(get().stage,'ready');
  assert.equal(clock(),0);
  act(host,{action:'approve'});
  assert.equal(get().stage,'approved');
});

test('退回已签候选使签署失效，局部重裁保留封存材料及版本历史', () => {
  const {env,host,judge,reviewer,get,act,begin,run,sealInput,referee,service,clock} = frozenCase();
  begin();
  act(reviewer,sealInput());
  run('v1');
  act(reviewer,{action:'review',issues:[]});
  act(host,{action:'approve'});
  service().signTrial(judge,{operationId:'sign-v1'});
  const eventId = referee.ground.engagements[0]!.id;
  const revision = {action:'revise' as const,scope:'local' as const,eventIds:[eventId],reason:'核对该事件战损'};
  assert.throws(() => act(host,{...revision,eventIds:['missing']}));
  act(host,revision);
  env.restart();
  assert.equal(get().stage,'revision');
  assert.equal(service().store.readRound(0)!.signed,undefined);
  assert.throws(() => service().publishRound(host,{operationId:'old-signature'}));
  assert.throws(() => service().signTrial(host,{operationId:'old-trial',trialId:'v1'}));
  const unrelated = structuredClone(referee);
  unrelated.ground.engagements[1]!.attackerLoss!.personnel = 1;
  assert.throws(() => service().runTrial(judge,{operationId:'unrelated',refereeInput:unrelated}), {code:'STALE_DEPENDENCY'});
  assert.equal(get().stage,'revision');
  const edited = structuredClone(referee);
  edited.ground.engagements[0]!.attackerLoss!.personnel = 8;
  run('v2',edited);
  assert.equal(get().history?.length,2);
  assert.match(JSON.stringify(get(judge)),/SEALED_PREDICTION/);
  assert.equal(clock(),0);
  act(reviewer,{action:'review',issues:[]});
  act(host,{action:'approve'});
  assert.throws(() => service().signTrial(judge,{operationId:'old-again',trialId:'v1'}));
  service().signTrial(judge,{operationId:'sign-v2',trialId:'v2'});
  service().publishRound(host,{operationId:'publish-v2'});
  assert.equal(clock(),4);
});

test('同一轮再次发生争议时暂停，整轮复审仍保留历史且不重复仲裁', () => {
  const {host,judge,reviewer,get,act,begin,run,sealInput,clock} = frozenCase();
  begin();
  act(reviewer,sealInput());
  const issue = {id:'Q1', eventId:'round', reason:'需确认交战时段'};
  const dispute = (id:string) => {
    run(id);
    act(reviewer,{action:'review',issues:[issue]});
    act(judge,{action:'reply',answers:[{id:'Q1',reply:'确认时段'}]});
    act(reviewer,{action:'recheck',answers:[{id:'Q1',verdict:'maintain',explanation:'原令未覆盖'}]});
  };
  dispute('v1');
  const pause = {action:'arbitrate',answers:[{id:'Q1',choice:'pause',note:'保留候选'}]};
  act(host,pause);
  assert.equal(get().stage,'paused');
  assert.throws(() => act(host,{action:'approve'}));
  act(host,{action:'revise',scope:'full',eventIds:[],reason:'整轮重核'});
  dispute('v2');
  assert.equal(get().stage,'paused');
  assert.throws(() => act(host,pause));
  act(host,{action:'revise',scope:'full',eventIds:[],sourceTrialId:'v1',reason:'取回第一版作参考'});
  assert.equal(get().revision?.sourceTrialId,'v1');
  assert.equal(get().history?.length,2);
  assert.equal(clock(),0);
});

test('指挥所 HTTP 发起审核后，独审通过 MCP 封存并保持主裁资料隔离', async t => {
  const {env,service,host,judge,clock} = frozenCase();
  const web = createServer((req,res)=>{ void handleRuntimeApi(req,res,service()); });
  web.listen(0,'127.0.0.1');
  t.after(()=>web.close());
  await once(web,'listening');
  const address = web.address();
  assert.ok(address && typeof address === 'object');
  const call = (who:string, method:string, input:unknown) =>
    fetch(`http://127.0.0.1:${address.port}/api/runtime/call`, {
      method:'POST', headers:{Authorization:`Bearer ${env.tokens[who]}`,'Content-Type':'application/json'},
      body:JSON.stringify({method,input}),
    });
  const opened = await call('host','review_act',{
    ...start, operationId:'web-open',openingHour:0,expectedVersion:service().reviewGet(host,{}).version,
  });
  assert.equal(opened.status,200);
  assert.equal((await call('red:hq','review_get',{})).status,403);
  const mcp = await listenMcpHttpServer({service:service(),port:0});
  const client = new Client({name:'blind-review',version:'1'});
  t.after(async()=>{ await client.close(); await mcp.close(); });
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url),{
    requestInit:{headers:{Authorization:`Bearer ${env.tokens.gm2}`}},
  }));
  const names = (await client.listTools()).tools.map(tool=>tool.name);
  assert.ok(names.includes('review_get') && names.includes('review_act'));
  const packet = await client.callTool({name:'review_get',arguments:{openingHour:0}});
  assert.ok(!packet.isError, JSON.stringify(packet.content));
  assert.doesNotMatch(JSON.stringify(packet.content),/HOST_ONLY_GUIDANCE/);
  const view = JSON.parse((packet.content as {text:string}[])[0]!.text);
  assert.equal(view.role,'reviewer');
  const sealed = await client.callTool({name:'review_act',arguments:{
    action:'seal', operationId:'mcp-seal',openingHour:0,expectedVersion:view.version,prediction,
    checks:view.orders.map(({id}:{id:string})=>({id,note:'检查通过'})),
  }});
  assert.ok(!sealed.isError,JSON.stringify(sealed.content));
  assert.equal(service().reviewGet(judge,{}).stage,'draft');
  const judgePacket = await call('gm','review_get',{openingHour:0});
  const data = await judgePacket.text();
  assert.match(data,/HOST_ONLY_GUIDANCE/);
  assert.doesNotMatch(data,/SEALED_PREDICTION/);
  assert.equal(clock(),0);
});
