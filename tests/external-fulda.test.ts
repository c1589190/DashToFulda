import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {cpSync,readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {checkEntrypoints} from './external-access.js';
import {makeTempDir} from './helpers.js';
import {openGame,readStartup} from '../src/config/startup.js';
import {DecisionRuntimeService} from '../src/runtime/service.js';
import {combatManifestRef,makeCombatManifest} from '../src/model/combat-rules.js';
import {computeResultDigest} from '../src/simulation/signing.js';
import {lineStamp} from '../src/runtime/service-mail.js';
import {SHARED_TOOL_DEFINITIONS} from '../src/runtime/shared-tools.js';

import {loadOfficialState} from '../src/runtime/core.js';
import {readCurrentPointer} from '../src/storage/campaign-store.js';
import {initializeStore} from '../src/storage/campaign-store.js';
import {writeCombatManifest} from '../src/storage/combat-resources.js';
import {r2CampaignRules} from '../src/simulation/r2-campaign-rules.js';
import {listenViewerServer} from '../src/viewer/server.js';
import {launchChromium,findChromium} from './browser-helpers.js';

function fixture(occupy=false){
  const root=makeTempDir('external-fulda');
  execFileSync(process.execPath,['scripts/fulda-v3.mjs',root,'--check']);
  const config=readStartup(join(root,'startup.json'));
  let saveDir=config.saveDir;
  const generated=JSON.parse(execFileSync(process.execPath,['scripts/build-central.mjs','--ground-fronts-v3','--stdout'],{encoding:'utf8'}));
  const digest=combatManifestRef(makeCombatManifest(generated.combatRules)).digest;
  openGame(config,saveDir);
  if(occupy){
    const state=loadOfficialState(saveDir),selection=config.combatRules!;
    const cities=r2CampaignRules.parse(selection.rules.r2Campaign).cityControl!.cities;
    // 全新合成期初，直接布置在目标城，仅验证停局与无交火显示。
    const point=cities.find(c=>c.owner==='blue')!.point;
    const unit=state.units['WP-39GMRD']!;
    unit.location={...point};state.deployments!.entities.find(e=>e.id===unit.id)!.location={...point};
    saveDir=join(root,'terminal');state.combatRules=writeCombatManifest(saveDir,selection);
    initializeStore(saveDir,state);
  }
  const service=new DecisionRuntimeService({saveDir,externalCommand:true});
  const credential=randomUUID();service.bootstrapHost({credential});const host=service.authenticate(credential);
  let seatCredential='';
  const assign=(role:'dm'|'ga'|'gm',seat?:'blue:fulda'|'red:fulda')=>{
    const credential=randomUUID();
    if(role==='dm' && seat==='blue:fulda') seatCredential=credential;
    service.assignParticipant(host,{operationId:randomUUID(),role,seat,credential,kind:'human',displayName:role});
    return service.authenticate(credential);
  };
  const gm=assign('gm');
  const players=(['blue:fulda','red:fulda'] as const).map(seat=>{
    const dm=assign('dm',seat),ga=assign('ga');
    service.grantDelegation(host,{operationId:randomUUID(),delegateParticipantId:ga.participantId,seats:[seat]});
    return {seat,dm,ga};
  });
  return {service,host,gm,players,saveDir,digest,credential,seatCredential};
}
async function decide(s:DecisionRuntimeService,player:ReturnType<typeof fixture>['players'][number],stage:'orders'|'recon'){
  const {seat,ga,dm}=player;
  const candidate=stage==='recon'?{kind:'none'}:{kind:'hold',units:[]};
  const i=await s.submitCommandIntent(dm,{operationId:randomUUID(),seat,stage,candidate});
  const binding={expectedVersion:i.version,intentVersion:i.version,intentId:i.intentId,contentDigest:i.contentDigest};
  const confirm={...binding,operationId:randomUUID()};
  assert.throws(()=>s.confirmCommandIntent(dm,confirm),{code:'STALE_ASSESSMENT'});
  const a=s.submitCommandAssessment(ga,{...binding,operationId:randomUUID(),decision:'approve',reasons:[{actionId:'intent',reason:'本阶段明确不行动'}]});
  assert.throws(()=>s.confirmCommandIntent(dm,{...confirm,contentDigest:'old'}));
  assert.equal(s.confirmCommandIntent(dm,confirm).status,'confirmed');
  assert.equal(s.store.readRound(s.getWorkContext(dm).officialHour)!.commandInterpretations![i.intentId]!.confirmation!.assessmentId,a.assessmentId);
}

test('无交火目标城：终局只在发布后生效，重启、补报、工作台回看',async t=>{
  const {service:s,host,gm,players,saveDir,digest:rulesDigest,credential}=fixture(true);
  const instanceLine=lineStamp(saveDir),appointmentId=s.store.readCampaign()!.appointments.find(a=>a.role==='gm')!.appointmentId;
  s.campaignControl(host,{action:'authorize',instanceLine,appointmentId,rulesDigest,operationId:'grant'});
  const step=(operationId:string)=>s.campaignStep(gm,{operationId,instanceLine}).phase;
  step('open');
  for(const p of players) await decide(s,p,'recon');
  step('rf');step('rp');
  for(const p of players) await decide(s,p,'orders');
  step('of');assert.equal(step('trial'),'trial_run');
  assert.equal(s.getWorkContext(gm).ended,false);
  const before=s.store.readRound(0)!;
  for(const field of ['jointReviews','frozenRecon','frozenOrders','reconPublication','commandAssessments'] as const){
    const changed=structuredClone(before);delete changed[field];s.store.writeRound(changed);
    assert.throws(()=>step(`incomplete-${field}`));assert.equal(s.store.readRound(0)!.signed,undefined);
  }
  const originalTrial=s.store.readTrial(0,before.trials[0]!.trialId)!;
  for(const fault of ['balance','order','dice']){
    const changed=structuredClone(before),trial=structuredClone(originalTrial);
    if(fault==='balance')trial.result.candidateState.units['WP-39GMRD']!.personnel++;
    if(fault==='order')trial.result.ordersDigest='stale';
    if(fault==='dice')changed.interactiveDice={...changed.interactiveDice!,enabled:true};
    changed.trials[0]!.resultDigest=computeResultDigest(trial.result);
    s.store.writeTrial(trial);s.store.writeRound(changed);
    if(fault==='dice')assert.equal(step(fault),'ruling');else assert.throws(()=>step(fault));
    assert.equal(s.store.readRound(0)!.signed,undefined);
  }
  s.store.writeTrial(originalTrial);s.store.writeRound(before);
  const viewer=await listenViewerServer({port:0,runtime:s,saveDir,atlasDir:'assets/atlas'});
  t.after(()=>viewer.close());
  assert.equal((await fetch(new URL('/api/projection',viewer.url))).status,403);
  const browser=findChromium() && typeof WebSocket!=='undefined' ? await launchChromium():null;
  const live=browser ? await launchChromium():null;
  if(browser && live){
    t.after(()=>browser.close());t.after(()=>live.close());
    await live.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
    await live.waitFor(`document.querySelector('input[type=password]')`);
    await live.evaluate(`document.querySelector('input').value=${JSON.stringify(credential)};document.querySelector('button').click()`);
    await live.waitFor(`document.querySelector('#gm-follow')?.hidden===false`);
    await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
    await browser.waitFor(`document.querySelector('input[type=password]')`);
    await browser.evaluate(`document.querySelector('input').value=${JSON.stringify(credential)};document.querySelector('button').click()`);
    await browser.waitFor(`document.querySelector('#gm-follow')?.hidden===false`);
    await browser.evaluate(`document.querySelector('#gm-follow').click();document.querySelector('#gm-inbox button:nth-child(2)').click()`);
    await browser.waitFor(`document.querySelector('#gm-inbox textarea')`);
    await browser.evaluate(`window.originalFetch=window.fetch;window.fetch=(url,...args)=>url==='/api/host-progress'?Promise.reject(Error('offline')):originalFetch(url,...args)`);
    await browser.waitFor(`document.querySelector('#gm-follow').textContent.includes('连接中断')`);
  }
  assert.equal(step('sign'),'trial_sign');
  const signed=s.store.readRound(0)!,changed=structuredClone(signed);
  changed.trials[0]!.resultDigest='stale';s.store.writeRound(changed);
  assert.throws(()=>step('stale'));assert.equal(s.getWorkContext(gm).officialHour,0);
  s.store.writeRound(signed);
  const roster=s.store.readCampaign()!,revoked=structuredClone(roster);
  revoked.delegations[0]!.status='revoked';s.store.writeCampaign(revoked);
  assert.throws(()=>s.publishRound(host,{operationId:'manual-stale'}),{code:'STALE_ASSESSMENT'});
  assert.throws(()=>step('auto-stale'),{code:'STALE_ASSESSMENT'});
  assert.equal(readCurrentPointer(saveDir).hour,0);s.store.writeCampaign(roster);
  // 正式头已落盘，工作收据丢失。重启后同号恢复并补报，不能再核销一次。
  s.store.writeRound=()=>{throw Error('合成中断')};
  assert.throws(()=>step('publish'),{code:'WORK_STORAGE_ERROR'});
  const head=readCurrentPointer(saveDir);assert.equal(head.hour,4);
  const restored=new DecisionRuntimeService({saveDir});
  assert.equal(restored.campaignStep(gm,{operationId:'publish',instanceLine}).phase,'round_publish');
  assert.equal(restored.store.readRound(0)!.published!.status,'duplicate');
  assert.deepEqual(readCurrentPointer(saveDir),head);
  const reports=()=>restored.campaignStep(gm,{operationId:'reports',instanceLine});
  assert.equal(reports().phase,'report_deliver_batch');assert.equal(reports().phase,'report_deliver_batch');
  assert.equal(restored.store.readRound(0)!.reportDeliveries.length,2);
  assert.equal(restored.campaignStep(gm,{operationId:'stop',instanceLine}).phase,'ended');
  for(const {dm,seat} of players){
    for(const result of [restored.getSeatBriefing(dm,{seat}),restored.getWorkContext(dm),restored.getRoundStatus(dm)]){
      assert.equal(result.ended,true);assert.equal(result.winner,'red');assert.equal(result.hour,4);
    }
    assert.ok(restored.exportReport(dm,{seat,openingHour:0}));
    assert.throws(()=>restored.actionRecord(dm,{operationId:randomUUID(),seat,stage:'recon',candidate:{kind:'none'}}));
  }
  assert.throws(()=>restored.openRound(host,{operationId:'forbidden'}),/终局/);
  assert.equal(restored.campaignStep(gm,{operationId:'publish',instanceLine}).phase,'round_publish');
  if(!browser||!live)return t.skip('需 Chromium 和 WebSocket');
  await live.waitFor(`document.querySelector('#current-time')?.textContent==='H+4'`,20000);
  assert.deepEqual(live.getExceptions(),[]);
  await browser.evaluate(`window.fetch=window.originalFetch`);
  await browser.waitFor(`document.querySelector('#gm-follow').textContent.includes('有新节点')`);
  assert.equal(await browser.evaluate(`document.querySelector('#current-time').textContent`),'H+0');
  await browser.evaluate(`document.querySelector('#gm-inbox button:nth-child(3)').click()`);
  await browser.waitFor(`document.querySelector('#current-time')?.textContent==='H+4' && document.querySelector('#gm-follow')?.hidden===false`);
  await browser.evaluate(`document.querySelector('#gm-follow').click()`);
  for(const width of [1366,390]){
    await browser.viewport(width,800);
    await browser.waitFor(`innerWidth===${width} && document.querySelector('#gm-inbox').innerText.includes('红方胜') && document.querySelector('#gm-inbox').innerText.includes('Frankfurt') && document.querySelector('#gm-inbox').offsetWidth<=innerWidth && document.querySelector('#battle-total').disabled`);
  }
  const campaign=restored.store.readCampaign()!;
  campaign.appointments.find(a=>a.role==='host')!.status='revoked';
  restored.store.writeCampaign(campaign);
  await browser.waitFor(`!document.querySelector('#map') && document.body.innerText.includes('权限已撤销')`);
  assert.deepEqual(browser.getExceptions(),[]);
});

test('授权不跟随普通局、复制恢复、改线、换任和主推接管',()=>{
  const {service:s,host,gm,saveDir,digest:rulesDigest}=fixture();
  assert.throws(()=>new DecisionRuntimeService({saveDir,externalCommand:false}),/外部指挥档/);
  assert.throws(()=>new DecisionRuntimeService({saveDir,assessmentModel:{} as never}),/禁止内置模型/);
  const env={HOME:join(saveDir,'..'),PATH:process.env.PATH,DASHTOFULDA_CONFIG:join(saveDir,'..','startup.json')};
  for(const [entry,...args] of [['mcp/serve','--stdio'],['demo/play','--port','0']]){
    const proc=spawnSync(process.execPath,[`dist/src/${entry}.js`,...args],{env,encoding:'utf8',timeout:15000});
    assert.equal(proc.status,1);assert.ok(proc.stderr.includes('外部指挥档'));
  }
  const c=s.store.readCampaign()!,instanceLine=lineStamp(saveDir);
  const appointmentId=c.appointments.find(a=>a.role==='gm')!.appointmentId;
  const grant={operationId:'grant',action:'authorize' as const,instanceLine,rulesDigest,appointmentId};
  s.store.writeCampaign({...c,externalCommand:false});
  assert.throws(()=>s.campaignControl(host,grant));
  s.store.writeCampaign(c);s.campaignControl(host,grant);
  const copy=makeTempDir('copy');cpSync(saveDir,copy,{recursive:true});
  const restored=new DecisionRuntimeService({saveDir:copy});
  assert.throws(()=>restored.campaignStep(gm,{operationId:'copy',instanceLine:lineStamp(copy)}));
  const path=join(saveDir,'current.json'),original=readFileSync(path);
  writeFileSync(path,JSON.stringify({...JSON.parse(original.toString()),lastActivation:{operationId:'switch'}}));
  assert.throws(()=>s.campaignStep(gm,{operationId:'line',instanceLine}));writeFileSync(path,original);
  const granted=s.store.readCampaign()!,changed=structuredClone(granted);
  changed.appointments.find(a=>a.role==='gm')!.appointmentId='replacement';s.store.writeCampaign(changed);
  assert.throws(()=>s.campaignStep(gm,{operationId:'changed',instanceLine}));s.store.writeCampaign(granted);
  s.campaignControl(host,{action:'takeover',operationId:'takeover'});
  assert.throws(()=>s.campaignStep(gm,{operationId:'later',instanceLine}));
  assert.equal(s.campaignStep(host,{operationId:'paused',instanceLine}).phase,'paused');
  assert.equal(s.store.readRound(0),null);
});

test('六轮合成主持：单步、重启、撤销、人工接管及补送',async()=>{
  const env=fixture(),{host,gm,players,saveDir,digest:rulesDigest}=env;
  let s=env.service;
  const instanceLine=lineStamp(saveDir),appointmentId=s.store.readCampaign()!.appointments.find(a=>a.role==='gm')!.appointmentId;
  const grant={operationId:randomUUID(),action:'authorize' as const,instanceLine,rulesDigest,appointmentId};
  assert.throws(()=>s.campaignControl(gm,grant));
  const step=(p=gm)=>s.campaignStep(p,{operationId:randomUUID(),instanceLine}).phase;
  assert.throws(()=>step());
  assert.throws(()=>s.campaignControl(host,{...grant,instanceLine:'copy'}));
  s.campaignControl(host,grant);
  s.campaignControl(host,{operationId:randomUUID(),action:'pause'});assert.equal(step(),'paused');
  s.campaignControl(host,{operationId:randomUUID(),action:'resume'});
  for(let h=0;h<24;h+=4){
    assert.equal(step(),'round_open');
    assert.equal(step(),'waiting');
    if(!h){
      const {seat,dm}=players[0]!;
      const send=(kind:'notice'|'reply_required')=>s.gmSeatSend(gm,{operationId:randomUUID(),openingHour:h,kind,
        toSeat:seat,text:'合成核对',expectedRosterVersion:s.store.readCampaign()!.version});
      send('notice');const ask=send('reply_required');
      assert.equal(s.campaignStep(gm,{operationId:'pending',instanceLine}).reason,'待席位回复');
      s.gmSeatReply(dm,{operationId:'reply',openingHour:h,replyTo:ask.messageId,text:'确认收悉'});
    }
    for(const p of players) await decide(s,p,'recon');
    assert.equal(step(),'recon_freeze');assert.equal(step(),'recon_publish');
    assert.equal(s.getWorkContext(host).officialHour,h);
    for(const p of players) await decide(s,p,'orders');
    assert.equal(step(),'round_freeze');assert.equal(step(),'trial_run');
    if(h===8) s=new DecisionRuntimeService({saveDir});
    if(h===12){
      s.campaignControl(host,{operationId:randomUUID(),action:'revoke'});
      assert.throws(()=>step());assert.equal(step(host),'manual');
      s.signTrial(gm,{operationId:randomUUID()});s.publishRound(host,{operationId:randomUUID()});
      s.campaignControl(host,{...grant,operationId:randomUUID()});
    } else {
      assert.equal(step(),'trial_sign');
      if(!h){
        s.campaignControl(host,{operationId:randomUUID(),action:'revoke'});assert.throws(()=>step());
        s.campaignControl(host,{...grant,operationId:randomUUID()});
      }
      if(!h){
        assert.equal(step(),'manual');s.publishRound(host,{operationId:randomUUID()});
      } else {
        const op={operationId:randomUUID(),instanceLine};
        const receipt=s.campaignStep(gm,op);assert.equal(receipt.phase,'round_publish');
        assert.deepEqual(s.campaignStep(gm,op),receipt);
      }
    }
    assert.equal(step(),'report_deliver_batch');
    assert.equal(s.store.readRound(h)!.reportDeliveries.length,2);
    assert.equal(s.getWorkContext(host).officialHour,h+4);
  }
});

test('完整 V3 外部双席：锁定规则、分页、两次审核及联合预演',async()=>{
  const {service:s,players,host,gm,digest,seatCredential}=fixture();
  const rules={deadlineMinutes:15,decisionEffectiveMinutes:15,observationKm:{'point-observation':8},returnRequiredByDefault:true};
  s.openRound(host,{operationId:'open',reconRules:rules,reconDeadlineHour:.25});
  await checkEntrypoints(s,seatCredential,digest);
  for(const p of players){
    const q=s.queryRules(p.dm,{seat:p.seat});
    assert.ok('groundFronts' in q);assert.equal(q.rulesDigest,digest);assert.equal(q.groundFronts,'ground-fronts-v3');assert.equal(q.objectives?.cities.length,2);
    const page=SHARED_TOOL_DEFINITIONS.find(d=>d.name==='seat_deployment_page')!;
    const first=page.execute(s,p.dm,{seat:p.seat,limit:1}) as {baseline:string;total:number};
    assert.ok(first.total>1);
    assert.throws(()=>page.execute(s,p.dm,{seat:p.seat,offset:1,baseline:'wrong'}));
    await decide(s,p,'recon');
  }
  const recon=s.store.readRound(0)!;
  const tampered=structuredClone(recon);
  delete tampered.commandAssessments![Object.keys(tampered.commandAssessments!)[1]!];
  s.store.writeRound(tampered);
  assert.throws(()=>s.freezeRecon(host,{operationId:'partial'}),/GA/);
  assert.throws(()=>s.actionConfirm(players[0]!.dm,{operationId:'low-level',intakeId:Object.keys(recon.intake)[0]!,expectedVersion:1}),/command_intent_confirm/);
  s.store.writeRound(recon);
  const assigned=s.store.readCampaign()!;
  for(const role of ['dm','ga']){
    const changed=structuredClone(assigned);
    changed.appointments.find(a=>a.role===role)!.appointmentId='new-appointment';s.store.writeCampaign(changed);
    assert.throws(()=>s.freezeRecon(host,{operationId:`changed-${role}`}));
  }
  s.store.writeCampaign(assigned);
  s.freezeRecon(host,{operationId:'freeze'});
  const publishRecon=()=>s.publishRecon(host,{operationId:'publish',referee:{turn:0,targetTurn:4,deadlineHour:.25,decisionEffectiveHour:.25,rules,tasks:[]}});
  const revoked=structuredClone(assigned);revoked.delegations[0]!.status='revoked';s.store.writeCampaign(revoked);
  assert.throws(publishRecon,{code:'STALE_ASSESSMENT'});
  assert.equal(s.store.readRound(0)!.reconPublication,undefined);
  s.store.writeCampaign(assigned);publishRecon();
  for(const p of players){
    assert.equal(s.getSeatBriefing(p.dm,{seat:p.seat,atHour:.25}).reconnaissance.published,true);
    await decide(s,p,'orders');
  }
  s.freezeOrders(host,{operationId:'freeze-orders'});
  const r=s.store.readRound(0)!;
  assert.deepEqual(Object.keys(r.jointReviews!),['recon','orders']);
  const i=Object.values(r.commandInterpretations!).find(i=>i.stage==='orders')!;
  const pending=s.campaignSupplement(gm,{openingHour:0,operationId:'extra',expectedVersion:r.version,intentId:i.intentId,action:'request'});
  const ask=s.gmSeatSend(gm,{operationId:'clarify',openingHour:0,toSeat:i.seat,kind:'reply_required',relatedId:pending.id,
    text:'核实授权',expectedRosterVersion:s.store.readCampaign()!.version});
  s.gmSeatReply(players.find(p=>p.seat===i.seat)!.dm,{operationId:'answer',openingHour:0,replyTo:ask.messageId,text:'仍需裁定'});
  assert.equal(s.campaignStep(host,{operationId:'blocked',instanceLine:lineStamp(s.store.saveDir)}).phase,'ruling');
  assert.throws(()=>s.runTrial(host,{operationId:'bypass'}),/追加决定/);
  const after=s.store.readRound(0)!;
  assert.deepEqual(after.frozenOrders,r.frozenOrders);assert.deepEqual(after.trials,r.trials);
  assert.deepEqual(after.interactiveDice,r.interactiveDice);
  assert.equal(after.supplements?.[0]?.status,'pending');
  const todos=s.getWorkContext(gm).todos;
  assert.ok(todos.some(t=>t.kind==='ruling_required'&&t.id===pending.id));
  assert.ok(!todos.some(t=>t.kind==='gm_reply_required'));
  assert.equal(s.getWorkContext(gm).officialHour,0);
});
