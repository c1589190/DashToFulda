import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {readStartup,openGame} from '../src/config/startup.js';
import {loadOfficialState} from '../src/runtime/core.js';
import {ensureDecisionRuntimeHost} from '../src/runtime/service.js';
import {activeSeats} from '../src/model/types.js';
import {digestOf} from '../src/storage/digest.js';
import {determineControl} from '../src/simulation/victory.js';
import {r2CampaignRules} from '../src/simulation/r2-campaign-rules.js';
import {makeTempDir} from './helpers.js';
import {findChromium,launchChromium} from './browser-helpers.js';
import {listenViewerServer} from '../src/viewer/index.js';
import {openR2Round,submitR2Order,publishR2Recon} from './r2-campaign-helpers.js';
import {eventLosses,buildTimeline} from '../src/review/timeline.js';
import {randomUUID} from 'node:crypto';
import {resumeLanes} from '../src/simulation/r2-campaign-route.js';
import {publicDocuments} from '../src/runtime/agent-library.js';
import {asTrialError} from '../src/simulation/phase-runner.js';
import {ReadinessError} from '../src/readiness/model.js';
import {TacticUnavailable} from '../src/tactics/budget.js';

test('中央战区：半途续行只用原通路剩余时长，战术不可执行时保留原因',()=>{
  const rules=readStartup('config/central.json').combatRules!.rules;
  const lane=r2CampaignRules.parse(rules.r2Campaign).lanes[0]!;
  const midpoint={lon:(lane.from.lon+lane.to.lon)/2,lat:(lane.from.lat+lane.to.lat)/2};
  const resumed=resumeLanes([lane],midpoint)[0]!;
  assert.deepEqual(resumed.from,midpoint);
  assert.ok(Math.abs(resumed.durationSeconds-lane.durationSeconds/2)<=0.5);
  assert.equal(resumed.id,lane.id);
  assert.equal(resumeLanes([lane],{...midpoint,lat:midpoint.lat+0.01})[0],lane);
  const blocked=asTrialError(new TacticUnavailable('capacity'),'3B');
  assert.equal(blocked.code,'NEEDS_RULING');
  assert.match(JSON.stringify(blocked),/R2_TACTIC_CAPACITY/);
  for(const reason of ['GROUND_BALANCE_MISMATCH','GROUND_LINEAGE_AMBIGUOUS','GROUND_含私令的文本']) {
    const error=asTrialError(new ReadinessError('NEEDS_RULING',reason),'3B');
    assert.deepEqual(error.missing,[reason.includes('文本')?'NEEDS_RULING':reason]);
  }
});

test('分遣、归建只计直属损失事件；同骰续段不去重',()=>{
  const history=(losses:unknown[][])=>({stateAfter:{formations:{nodes:[{id:'child',side:'red',name:'分遣队'}]}},
    r2:{engagements:losses.map(rows=>({dice:{digest:'same'},losses:rows}))}} as unknown as Parameters<typeof eventLosses>[0]);
  const loss={nodeId:'child',whole:2};
  assert.equal(eventLosses(history([[loss]]))![0]!.personnelDelta,2);
  assert.deepEqual(eventLosses(history([])),[]);
  const rows=eventLosses(history([[loss],[loss,{...loss,equipmentId:'model'}]]))!;
  assert.equal(rows[0]!.personnelDelta,4);assert.deepEqual(rows[0]!.equipmentDelta,{model:2});
});

test('文档库仅允许公开编号，拒绝角色指令和任意路径',()=>{
  assert.ok(publicDocuments({id:'tactics'})[0]?.content);
  for(const id of ['../config/startup','dm','ga','gm','__proto__']) assert.throws(()=>publicDocuments({id}));
});

test('双席 GA 逐行动补全，保留 DM 明示与原有战术，缺项不得静默转自卫',async()=>{
  const {defaultRequests,applyDefaults}=await import(new URL('../../scripts/fulda-review.mjs',import.meta.url).href);
  const candidate={actions:[
    {actionId:'one',parameters:{engagementAuthorization:'avoid',tacticBinding:{source:'balanced'}}},
    {actionId:'two',parameters:{tacticSelection:{preset:'preserve'}}},
    {actionId:'three',parameters:{engagementAuthorization:'active',tacticBinding:{source:'superior'}}},
  ]};
  const before=structuredClone(candidate);
  assert.deepEqual(defaultRequests(candidate),[{actionId:'one',fields:['preset']},{actionId:'two',fields:['engagementAuthorization']}]);
  const decisions=[{actionId:'two',engagementAuthorization:'active',reason:'任务判断'},
    {actionId:'one',preset:'balanced',engagementAuthorization:'active',reason:'保留战力'}];
  assert.throws(()=>applyDefaults(candidate,[],['balanced']),/INCOMPLETE/);
  assert.throws(()=>applyDefaults(candidate,decisions,[]),/PRESET_REQUIRED/);
  assert.deepEqual(candidate,before);
  applyDefaults(candidate,decisions,['balanced']);
  assert.deepEqual(candidate.actions[0]!.parameters,{engagementAuthorization:'avoid',tacticSelection:{preset:'balanced'}});
  assert.deepEqual(candidate.actions[1]!.parameters,{engagementAuthorization:'active',tacticSelection:{preset:'preserve'}});
  assert.deepEqual(candidate.actions[2],before.actions[2]);
  assert.deepEqual(defaultRequests(candidate),[]);
});

test('双席续推：H+4 初稿使用本轮时窗，旧轮命令不得沿用',async()=>{
  const {supplement}=await import(new URL('../../scripts/fulda-review.mjs',import.meta.url).href);
  const location={lon:10,lat:51};
  const context={openingHour:4,decisionHour:4.25,targetHour:8,units:[{id:'a',location}]};
  const recon=supplement(context,'recon',{kind:'recon',method:'point-observation',force:{unitIds:['a']},
    area:{kind:'circle',center:location,radiusKm:1}}).candidate;
  assert.deepEqual(recon.constraints,{startHour:4,endHour:4.25,returnRequired:true});
  const order={kind:'command',units:['a'],actions:[{actionId:'a1',type:'defend',targetUnit:'a'}]};
  const action=supplement(context,'orders',order).candidate.actions[0];
  assert.equal(action.startHour,4.25);
  assert.equal(action.endHour,8);
  assert.throws(()=>supplement(context,'orders',{...order,actions:[{...action,startHour:0.25,endHour:4}]}),/CHECK_TIME/);
});

for(const fronts of [undefined,'ground-fronts-v1','ground-fronts-v2','ground-fronts-v3'] as const) test(`中央战区：${fronts??'range-v1'} 双席、城市胜负、六维交战、发布重载`,async t=>{
  const node=fronts==='ground-fronts-v3',midline=node || fronts==='ground-fronts-v2';
  const root=makeTempDir('central-sector');
  const file=fronts?join(root,'config.json'):'config/central.json';
  if(fronts) writeFileSync(file,execFileSync(process.execPath,['scripts/build-central.mjs',midline?`--${fronts}`:'--ground-fronts','--stdout']));
  const config=readStartup(file);
  const saveDir=join(root,'game');
  openGame(config,saveDir);
  const state=loadOfficialState(saveDir);
  const seats=activeSeats(state.formations);
  assert.deepEqual(seats,['blue:fulda','red:fulda']);
  assert.equal(Object.keys(state.units).length,26);
  const rules=config.combatRules!.rules;
  const city=r2CampaignRules.parse(rules.r2Campaign).cityControl!;
  const copy=structuredClone(state);
  const blue='NATO-11ACR',red='WP-39GMRD';
  // 捕获真实画在兵牌下方的名称，在同一位置悬停、点击；既查军标层，也查命中层。
  const pickCounter=`(()=>{
    const q=s=>document.querySelector(s), c=q('#map'), ctx=c.getContext('2d'), rect=c.getBoundingClientRect();
    const name=${JSON.stringify(state.units[red]!.name)}, original=ctx.fillText, dpr=Math.min(devicePixelRatio,2);
    q('#units').click();
    const hidden=c.dataset.counters==='0';let point;
    const stroke=ctx.stroke;let gold=false;
    ctx.stroke=function(...args){
      if(this.strokeStyle==='#ffce41') gold=true;
      return stroke.apply(this,args);
    };
    ctx.fillText=function(text,x,y,...rest){
      if(text===name)point=new DOMPoint(x,y).matrixTransform(this.getTransform());
      return original.call(this,text,x,y,...rest);
    };
    try{q('#units').click();}finally{ctx.fillText=original;ctx.stroke=stroke;}
    if(!gold) return '未绘制金色战斗面';
    if(!point) return '兵牌未标明单位名称';
    const p={clientX:rect.left+point.x/dpr,clientY:rect.top+point.y/dpr};
    c.dispatchEvent(new PointerEvent('pointermove',p));c.dispatchEvent(new MouseEvent('click',p));
    const row=q('.front-key .front-selected');
    return hidden && document.elementFromPoint(p.clientX,p.clientY)===c && c.title===name &&
      row?.dataset.source==='${red}' && row.innerText.includes(name) && row.innerText.includes('实投');
  })()`;
  assert.equal(determineControl(copy,city,4),undefined);
  copy.units[blue]!.location=city.cities[1]!.point;
  assert.equal(determineControl(copy,city,4)?.winner,'blue');
  copy.units[red]!.location=city.cities[1]!.point;
  assert.equal(determineControl(copy,city,4),undefined);
  copy.units[red]!.location=city.cities[0]!.point;
  assert.equal(determineControl(copy,city,4)?.winner,'draw');
  const hostToken=randomUUID();
  const service=ensureDecisionRuntimeHost({saveDir,hostToken});
  const host=service.authenticate(hostToken);
  const players=seats.map(seat=>{
    const credential=randomUUID();
    service.assignParticipant(host,{seat,role:'dm',participantId:randomUUID(),credential,displayName:seat,kind:'human',operationId:`assign-${seat}`});
    return {seat,principal:service.authenticate(credential)};
  });
  openR2Round(service,host,0);
  for(const {seat,principal} of players) submitR2Order(service,principal,seat,0,'recon');
  publishR2Recon(service,host,0);
  for(const {seat,principal} of players) submitR2Order(service,principal,seat,0,'orders',seat==='red:fulda'?
    {actionId:'advance',type:'move',targetUnit:red,parameters:{destination:state.units[blue]!.location,engagementAuthorization:'active'}}:
    {actionId:'defend',type:'defend',targetUnit:blue,parameters:{engagementAuthorization:'self-defense'}});
  service.freezeOrders(host,{operationId:'freeze'});
  // 发布回归只覆盖可审签的有限战果；大胜后缺撤退路线的阻断由 r2-aftermath 另测。
  service.setInteractiveDice(host,{operationId:'enable-dice',openingHour:0,enabled:true});
  let trial=service.runTrial(host,{operationId:'test',refereeInput:{turn:0,targetTurn:4,synthetic:false,rulesVersion:'R2',rulesDigest:digestOf(rules),rules,
    air:{adjudication:{superiority:{fulda:'contested',northag:'contested'},availableSorties:{blue:0,red:0}},shares:[]},ground:{movements:[],engagements:[]},strikes:[]}});
  const pending=service.diceStatus(host,0).pending;
  if(fronts) {
    assert.ok(pending?.map);
    const unitCount=pending.map.front.disks.length;
    assert.equal(!!pending.map.front.lines,midline);
    assert.equal(pending.map.front.meleeLossMultiplier,undefined);
    assert.throws(()=>service.diceStatus(players[0]!.principal,0),{code:'PERMISSION_DENIED'});
    await t.test('主持时间线可见试算时刻，桌面与窄屏可直接输入骰点，收起和重开不取骰',async t=>{
      if(!findChromium() || typeof WebSocket==='undefined') return t.skip('Chromium 或 WebSocket 不可用');
      const viewer=await listenViewerServer({saveDir,runtime:service,port:0});
      t.after(()=>viewer.close());
      const browser=await launchChromium();
      try {
        await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
        await browser.waitFor(`document.querySelector('#dice-desk[open] .d-front-controls') && document.querySelector('#map').dataset.frontGroups==='2'`,20000);
        // 不能只检查 DOM 存在：窄屏曾把表单排在骰窗可见区域以下。
        await browser.evaluate(`window.q=s=>document.querySelector(s);window.visible=s=>{
          const e=q(s),r=e?.getBoundingClientRect();
          return !!r && r.width>0 && r.height>0 && r.top>=0 && r.bottom<=innerHeight &&
            e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        };true`);
        const at=pending.fromSecond, start=`H+${Math.floor(at/3600)}:${String(Math.floor(at/60)%60).padStart(2,'0')}`;
        for(const width of [1366,390]){
          await browser.viewport(width,720);
          // 先等 ResizeObserver 按当前可用地图区域完成重排，避免用上一视口的坐标点兵牌。
          await browser.waitFor(`innerWidth===${width} && q('#map').width===Math.round(q('#map').clientWidth*Math.min(devicePixelRatio,2)) &&
            q('#map').dataset.counters==='${unitCount}' && ['#dice-toggle','#branch-toggle','#timeline-pending','#dice-roll','#dice-submit','#dice-auto'].every(visible)`);
          assert.deepEqual(await browser.evaluate(`[q('#current-time').textContent,q('#timeline-pending').textContent.includes('试算 ${start}'),
            q('#timeline-pending').hasAttribute('data-hour'),q('#dice-roll').value,q('#dice-auto').disabled]`),['H+0',true,false,'',false]);
          assert.equal(await browser.evaluate(`q('#map').dataset.frontLines==='${midline?1:0}' && q('#dice-desk').textContent.includes('中点线')===${midline}`),true);
          assert.equal(await browser.evaluate(pickCounter),true);
          assert.equal(await browser.evaluate(`visible('#dice-roll') && !q('.front-selected button')`),true);
          await browser.evaluate(`q('#branch-toggle').click()`);
          await browser.waitFor(`visible('#tl-pending') && q('#tl-body [data-node]') && !q('#branch-desk').hasAttribute('aria-busy') && q('#map').dataset.frontGroups==='0'`);
          assert.equal(await browser.evaluate(`q('#tl-pending').textContent===q('#timeline-pending').textContent && q('#tl-official').textContent.includes('H+0') && !q('#tl-pending').hasAttribute('data-node')`),true);
          for(const id of ['tl-pending','timeline-pending','dice-toggle']){
            if(id!=='tl-pending'){
              await browser.evaluate(`q('#dice-desk .d-heading button').click()`);
              await browser.waitFor(`q('#map').dataset.frontGroups==='0'`);
            }
            await browser.evaluate(`q('#${id}').click()`);
            await browser.waitFor(`!q('#branch-desk').open && visible('#dice-roll') && q('#map').dataset.frontUnits==='${unitCount}'`);
          }
        }
        assert.deepEqual(browser.getExceptions(),[]);
        assert.equal(service.diceStatus(host,0).pending?.eventId,pending.eventId);
        assert.equal(service.diceStatus(host,0).results.length,0);
      } finally { await browser.close(); }
    });
  } else assert.equal(pending?.map,undefined);
  while(trial.status==='awaiting_dice'){
    const event=service.diceStatus(host,0).pending!;
    assert.ok(event.number<=16 && event.cells[1]!>0);
    trial=service.submitDice(host,{operationId:`example-${event.number}`,openingHour:0,
      choice:{eventId:event.eventId,mode:'manual',roll:event.cells[0]!+1}});
  }
  assert.equal(trial.status,'completed',JSON.stringify(trial));
  const result=service.store.readTrial(0,trial.trialId)!.result;
  assert.ok(result.r2);
  if(fronts) {
    assert.ok(result.r2.coverage?.length);
    if(node) {
      assert.equal(service.diceStatus(host,0).results.length,1);
      assert.equal(new Set(result.r2.engagements.map(e=>e.dice.digest)).size,1);
      const [first,next]=result.r2.engagements;
      assert.equal(result.r2.engagements.length,2);
      assert.equal(first!.duration!.seconds,900);
      assert.equal(first!.fire.ground!.meleeLossMultiplier,undefined);
      assert.equal(next!.fire.ground!.meleeLossMultiplier,3);
      assert.ok(next!.contact.fromSecond>first!.contact.toSecond);
      assert.equal(next!.duration!.cumulative,900+14400-next!.contact.fromSecond); // 途中行军不计交火
      assert.equal(result.candidateState.lossLedger!.r2LastBatch!.atSecond,14400);
    } else assert.equal(result.r2.engagements.length,1);
    assert.equal(result.r2.groundVersion,fronts);
    assert.equal(result.r2.engagements[0]!.distance?.model,fronts);
    assert.equal(result.r2.engagements[0]!.distance!.km>10,true);
  } else assert.equal(result.r2.distanceModel,'range-v1');
  assert.ok(result.r2.engagements.length>0);
  t.diagnostic(JSON.stringify({model:result.r2.groundVersion??result.r2.distanceModel,
    contacts:result.r2.coverage ? new Set(result.r2.coverage.flatMap(c=>c.faces.map(f=>f.id))).size : undefined,
    contests:result.r2.engagements.length,dice:new Set(result.r2.engagements.filter(e=>e.dice.roll!==undefined).map(e=>e.dice.digest)).size,
    detachments:result.r2.coverage?.flatMap(c=>c.groups.flatMap(g=>g.deploymentIds.filter(id=>id!==g.source))).length??0,
    stopped:result.r2.actions.filter(a=>a.status==='stopped').length,pending:result.r2.engagements.filter(e=>!e.effects.reviewable).length,
    lost:result.r2.engagements.flatMap(e=>e.losses.filter(l=>!l.equipmentId)).reduce((n,l)=>n+l.whole,0)}));
  assert.equal(new Set(result.r2.engagements.map(e=>e.fire.series)).size,1);
  assert.ok(result.r2.engagements.every(e=>e.distance?.direct && (node || e.contact.toSecond-e.contact.fromSecond<=900)));
  assert.equal(result.combatAdjudication?.synthetic,false);
  service.signTrial(host,{operationId:'sign'});
  if(node){
    const {viewerAccess,timelineQuery}=await import('../src/viewer/gm-timeline.js');
    const access=viewerAccess(service,host,{saveDir,readOnly:true});
    const index=timelineQuery(service,access,new URLSearchParams());
    assert.ok(index.entries);
    const candidate=index.entries.at(-1)!;
    assert.equal(candidate.title,'H+4 · 已签署待发布');
    const detail=timelineQuery(service,access,new URLSearchParams({version:index.version,key:candidate.key}));
    assert.ok('node' in detail && detail.node.trace?.engagements[0]?.review?.front);
    assert.equal(detail.node.trace.engagements.length,result.r2.engagements.length);
    assert.ok(detail.node.state.cityControl);
    await t.test('V3 待发布盘面：在同一时间线选择复战段，不重复取骰或核销',async t=>{
      if(!findChromium() || typeof WebSocket==='undefined')return t.skip('需 Chromium 及 WebSocket');
      const viewer=await listenViewerServer({saveDir,runtime:service,port:0,readOnly:true});
      t.after(()=>viewer.close());
      const browser=await launchChromium();t.after(()=>browser.close());
      await browser.viewport(390,800);
      await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
      await browser.waitFor(`document.querySelector('#timeline [data-review-key]')`,20000);
      await browser.evaluate(`window.q=s=>document.querySelector(s);q('#branch-toggle').click();q('[data-kind=candidate]').click()`);
      await browser.waitFor(`q('#gm-evidence').textContent.includes('已签署待发布')`,20000);
      await browser.evaluate(`[...document.querySelectorAll('#gm-review [data-event]')].find(b=>b.textContent.includes('复战')).click()`);
      await browser.waitFor(`q('#map').dataset.frontGroups==='2' && q('#battle-map').textContent.includes('沿用原骰')`);
      assert.equal(await browser.evaluate(`q('#current-time').textContent==='H+0' && q('#gm-status').textContent.includes('接战快照') && !q('#dice-toggle')`),true);
      assert.deepEqual(browser.getExceptions(),[]);
      assert.equal(service.store.readRound(0)?.phase,'signed');
      assert.equal(service.diceStatus(host,0).results.length,1);
    });
  }
  service.publishRound(host,{operationId:'publish'});
  if(node){
    const options={saveDir,runtime:service,port:0,atlasDir:'assets/atlas'};
    const writable=await listenViewerServer(options),readonly=await listenViewerServer({...options,readOnly:true});
    const denied=await listenViewerServer({...options,publishedReview:false});
    try {
      const projection=async(url:string)=>(await (await fetch(new URL('/api/projection',url))).json()) as {nodes:ReturnType<typeof buildTimeline>['nodes'];timelineDesk:boolean};
      const [a,b]=await Promise.all([projection(writable.url),projection(readonly.url)]);
      assert.equal(b.timelineDesk,false);
      assert.ok(b.nodes.at(-1)?.trace?.engagements[0]?.review?.front);
      assert.deepEqual(a.nodes.at(-1)?.trace,b.nodes.at(-1)?.trace);
      assert.equal((await fetch(new URL('/api/projection',denied.url))).status,403);
      assert.equal((await fetch(new URL('/api/projection?branch=other',readonly.url))).status,403);
      assert.equal((await fetch(new URL('/api/runtime/call',readonly.url),{method:'POST'})).status,405);
    } finally {await Promise.all([writable.close(),readonly.close(),denied.close()])}
  }
  assert.equal(openGame(config,saveDir).hour,4);
  const published=buildTimeline(saveDir).nodes.at(-1)!;
  const changes=published.changesFromPrevious!;
  assert.equal(changes.lossEvidence,'events');
  const totals=(rows:{personnel:number;equipment:Record<string,number>}[])=>{
    const count:Record<string,number>={personnel:0};
    for(const r of rows){
      count.personnel!+=r.personnel;
      for(const [id,n] of Object.entries(r.equipment))if(n)count[id]=(count[id]??0)+n;
    }
    return count;
  };
  const ledger=result.candidateState.lossLedger!.records.filter(r=>r.source?.startsWith('r2-'));
  assert.deepEqual(totals(changes.losses.map(l=>({personnel:l.personnelDelta,equipment:l.equipmentDelta}))),totals(ledger));
  const review=published.trace?.engagements[0]?.review;
  assert.equal(review?.cells.reduce((a,b)=>a+b,0),100);
  assert.equal(review?.forces,undefined);
  assert.equal(review?.front,undefined);
  const detail=buildTimeline(saveDir,true).nodes.at(-1)?.trace?.engagements[0]!;
  assert.equal(detail.site?.name,fronts?'战斗面代表点':'接战双方位置中点');
  assert.equal(detail.review?.forces?.length,2);
  if(fronts) {
    const front=detail.review!.front!;
    assert.deepEqual(front,pending!.map!.front);
    assert.equal(front.coverage.length,2);
    assert.ok(front.disks.length>front.groups.length);
    assert.equal(front.coverage.flatMap(g=>g.members).length,front.disks.length);
    const moving=front.disks.find(d=>d.id===red)!;
    const position=detail.review!.forces!.find(f=>f.id===red)!.strength!.position;
    assert.ok(Math.abs(moving.y-position.lat*6371*Math.PI/180)<1e-8);
    await t.test('主持桌面与窄屏点击战斗图标，核对群界、战斗面特写及关闭恢复',async t=>{
      if(!findChromium() || typeof WebSocket==='undefined') return t.skip('Chromium 或 WebSocket 不可用');
      const viewer=await listenViewerServer({saveDir,runtime:service,port:0});
      t.after(()=>viewer.close());
      const browser=await launchChromium();
      try {
        await browser.evaluate(`location.href=${JSON.stringify(viewer.url)}`);
        await browser.waitFor(`document.querySelector('#timeline button[data-hour="4"]')`);
        await browser.evaluate(`window.failureSites=[];window.addEventListener('error',e=>failureSites.push([new URL(e.filename).pathname,e.lineno,e.colno,e.error?.name]));document.querySelector('#timeline button[data-hour="4"]').click()`);
        for(const width of [1366,390]) {
          await browser.viewport(width,800);
          // CSS 视口先变，画布在 ResizeObserver 后才更新；必须在同一画布尺寸下对比开关前后的视野。
          await browser.waitFor(`(()=>{
            const canvas=document.querySelector('#map'), dpr=Math.min(devicePixelRatio,2);
            return document.querySelector('#selected-time')?.textContent==='H+4' && innerWidth===${width} &&
              ${node?'+canvas?.dataset.battleMarkers>0':"canvas?.dataset.battleMarkers==='1'"} && canvas.width===Math.round(canvas.clientWidth*dpr) &&
              canvas.height===Math.round(canvas.clientHeight*dpr);
          })()`);
          const view=await browser.evaluate(`(()=>{
            const q=s=>document.querySelector(s), canvas=q('#map'), data=canvas.dataset;
            const before=data.view, markers=data.battleMarkers, rect=canvas.getBoundingClientRect();
            if(${node}) {
              q('#battle-count').click();
              const list=[...document.querySelectorAll('#battle-map > div > div > button')];
              if(!list[0]?.textContent.includes('同场 1/2') || !list[1]?.textContent.includes('同场 2/2'))return '未按原骰合场';
              list[1].click();
              const header=q('#battle-map .front-key')?.innerText;
              if(!header?.includes('续战') || !header.includes('白刃战'))return '缺少续战说明';
              q('#battle-map > div > button').click();
            }
            // 单段用真实图标，多段从同场列表选择续战后切回首次交火。
            find:for(let y=12;!${node} && y<rect.height;y+=24) for(let x=12;x<rect.width;x+=24) {
              const p={clientX:x+rect.left,clientY:y+rect.top};
              canvas.dispatchEvent(new PointerEvent('pointermove',p));
              if(canvas.title==='查看战斗详情') { canvas.dispatchEvent(new MouseEvent('click',p)); break find; }
            }
            const table=q('#battle-map .battle-data'), panel=q('#battle-map');
            if(!table) return '未打开详情';
            const full=data.view, picked=${pickCounter};
            q('#battle-map .front-selected button')?.click();
            const dossier=q('#detail:not([hidden]) h3')?.textContent===${JSON.stringify(state.units[red]!.name)};
            q('#detail .heading button').click();
            const shown=[picked,dossier,data.battleMarkers,data.frontGroups,data.frontUnits,data.frontArcs,data.counters,
              table.textContent.includes('配额'),table.querySelectorAll('.front-key b').length,
              panel.offsetWidth<rect.width && panel.offsetHeight<rect.height];
            table.querySelector('.front-zoom').click();
            const zoomed=Number(data.view.split(',')[2])>Number(full.split(',')[2]) && data.frontLines==='${midline?1:0}' &&
              table.textContent.includes('中点线')===${midline};
            table.querySelector('button').click();
            const restored=data.view===full;
            q('#battle-map [aria-label="关闭战斗详情"]').click();
            return [...shown,zoomed,restored,data.view===before,data.battleMarkers===markers,data.frontGroups,data.frontArcs,q('#battle-map > div').hidden];
          })()`);
          assert.deepEqual(await browser.evaluate('window.failureSites'),[]);
          assert.deepEqual(browser.getExceptions(),[]);
          assert.deepEqual(view,[true,true,'0','2',String(front.disks.length),String(front.arcs.length),String(front.disks.length),true,front.disks.length,true,
            true,true,true,true,'0','0',true]);
        }
        assert.deepEqual(browser.getExceptions(),[]);
      } finally { await browser.close(); }
    });
  }
  for(const f of detail.review!.forces!) {
    assert.ok(f.strength!.personnel>=f.shares && f.shares>0);
    assert.ok(f.strength!.operable>=f.strength!.committed);
    assert.equal(Object.keys(f.result).length,6);
  }
});
