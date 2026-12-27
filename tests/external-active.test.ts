import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {followObservation} from './external-live.js';
import {makeTempDir} from './helpers.js';

// 只准备隔离启动配置。建任职开始所有决定、裁判及状态核对都经 HTTP MCP。
for(const revoke of [false,true])test(`完整 V3 HTTP MCP：五个 Agent 主动观察、机动与防御，${revoke?'撤权阻断审签':'正式发布并获报'}`,async t=>{
  const root=makeTempDir('active-mcp'),file=join(root,'startup.json');
  execFileSync(process.execPath,['scripts/fulda-v3.mjs',root,'--check']);
  const cfg=JSON.parse(readFileSync(file,'utf8'));
  const port=createServer().listen(0,'127.0.0.1');await once(port,'listening');
  cfg.mcp.port=(port.address() as {port:number}).port;port.close();await once(port,'close');
  writeFileSync(file,JSON.stringify(cfg));
  const secret=randomUUID();
  const child=spawn(process.execPath,['dist/src/demo/play.js','--external','--port','0'],{
    env:{HOME:root,PATH:process.env.PATH,DASHTOFULDA_CONFIG:file,DASHTOFULDA_HOST_TOKEN:secret},stdio:['ignore','pipe','ignore']});
  const clients:Client[]=[];
  t.after(async()=>{await Promise.all(clients.map(c=>c.close()));child.kill()});
  let viewer='';
  await new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('启动超时')),30000);
    child.once('exit',()=>{clearTimeout(timer);reject(Error('外部工作台未启动'))});
    child.stdout.on('data',b=>{
      const url=String(b).match(/工作台 · (http:\/\/[^\s]+)/)?.[1];if(url)viewer=url;
      if(String(b).includes('共享席位 MCP')){clearTimeout(timer);resolve()}
    });
  });
  async function connect(credential:string){
    const client=new Client({name:'external-test',version:'1'});clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${cfg.mcp.port}/mcp`),{
      requestInit:{headers:{Authorization:`Bearer ${credential}`}}}));
    assert.match(client.getInstructions()??'',/R2/);assert.doesNotMatch(client.getInstructions()??'',/R1|decision_memory/);
    async function call(name:string,args:Record<string,unknown>={}){
      const r=await client.callTool({name,arguments:args});
      const data=JSON.parse((r.content as {text:string}[])[0]!.text);
      if(r.isError)throw Error(`${name}: ${data.errorCode}`);
      return data;
    }
    async function write(name:string,args:Record<string,unknown>={}){
      const {expectedWork}=await call('work_stamp');
      return call(name,{operationId:randomUUID(),expectedWork,...args});
    }
    async function map(args:Record<string,unknown>){
      const result=await client.callTool({name:'intelligence_map',arguments:args});
      const blocks=result.content as {type:string;text:string;data:string;mimeType:string}[];
      if(result.isError){assert.equal(blocks.length,1);throw Error(blocks[0]!.text)}
      assert.deepEqual(blocks.map(b=>b.type),['text','image']);
      assert.equal(blocks[1]!.mimeType,'image/png');
      const png=Buffer.from(blocks[1]!.data,'base64');
      assert.equal(png.subarray(1,4).toString(),'PNG');assert.ok(png.length<1024*1024);
      const meta=JSON.parse(blocks[0]!.text);assert.equal(png.readUInt32BE(16),meta.width);
      return meta;
    }
    return {call,write,map};
  }
  const host=await connect(secret);
  async function agent(role:string,seat?:string){
    const credential=randomUUID();
    const {appointment}=await host.write('participant_assign',{kind:'agent',role,seat,displayName:role,credential});
    return {appointment,credential};
  }
  const ref=await agent('gm'),gm=await connect(ref.credential);
  const players:{seat:string;dm:typeof host;ga:typeof host}[]=[];
  let readGrant='';
  for(const seat of ['blue:fulda','red:fulda']){
    const dm=await agent('dm',seat),ga=await agent('ga');
    const scope={delegateParticipantId:ga.appointment.participantId,seats:[seat]};
    await host.write('delegation_grant',{...scope,permissions:['action.record']});
    const grant=await host.write('delegation_grant',{...scope,permissions:['context.read','intel.query.seat']});
    if(!players.length)readGrant=grant.delegation.delegationId;
    players.push({seat,dm:await connect(dm.credential),ga:await connect(ga.credential)});
  }
  const {instanceLine}=await host.call('work_stamp');
  const {rulesDigest}=await host.call('rules_query',{seat:players[0]!.seat});
  await host.write('campaign_control',{action:'authorize',instanceLine,rulesDigest,appointmentId:ref.appointment.appointmentId});
  const step=async(phase:string)=>{const r=await gm.write('campaign_step',{instanceLine});assert.equal(r.phase,phase,r.reason)};
  await step('round_open');
  const blue=players[0]!,red=players[1]!;
  const firstMap=await blue.dm.map({seat:blue.seat});
  assert.equal(firstMap.atHour,0);assert.equal(firstMap.coverage,0);
  assert.ok(firstMap.markers.some((m:{ref:string})=>m.ref==='F1'));
  await assert.rejects(blue.dm.map({seat:red.seat}),/PERMISSION_DENIED/);
  await assert.rejects(blue.ga.map({seat:blue.seat}));
  await assert.rejects(blue.dm.map({seat:blue.seat,focus:'F1'}),/INVALID_MAP_AREA/);
  await assert.rejects(blue.dm.map({seat:blue.seat,atHour:4}));
  await assert.rejects(blue.dm.map({seat:blue.seat,center:{lat:50,lon:10},widthKm:501,baseline:firstMap.baseline}));
  const detail={baseline:firstMap.baseline,focus:'F1',widthKm:36};
  await assert.rejects(red.dm.map({seat:red.seat,...detail}),/VERSION_CONFLICT/);
  assert.equal((await blue.dm.map({seat:blue.seat,...detail})).baseline,firstMap.baseline);
  if(revoke){
    const p=players[0]!,old=p.dm;
    const issue=async()=>gm.write('gm_seat_send',{toSeat:p.seat,openingHour:0,kind:'reply_required',text:'前任核对事项',
      expectedRosterVersion:(await gm.call('gm_seat_inbox')).rosterVersion});
    const first=await issue(),second=await issue();
    p.dm=await connect((await agent('dm',p.seat)).credential);
    await assert.rejects(old.map({seat:p.seat}));
    await assert.rejects(p.dm.map({seat:p.seat,...detail}),/VERSION_CONFLICT/);
    await step('ruling');
    const inbox=await gm.call('gm_seat_inbox');assert.equal(inbox.pending,0);assert.equal(inbox.needsReview,2);
    assert.equal((await p.dm.call('gm_seat_inbox')).messages.length,0);
    for(const dm of [old,p.dm]) await assert.rejects(dm.write('gm_seat_reply',{openingHour:0,replyTo:first.messageId,text:'无权回复'}));
    const review={openingHour:0,expectedRosterVersion:inbox.rosterVersion,basis:'换任后主持人重新核实'};
    await gm.write('gm_seat_resolve',{...review,messageId:first.messageId,action:'close'});
    await step('ruling');
    const fresh=await gm.write('gm_seat_resolve',{...review,expectedRosterVersion:(await gm.call('gm_seat_inbox')).rosterVersion,messageId:second.messageId,action:'reissue',text:'重新确认本轮时窗'});
    await step('waiting');
    const now=await p.dm.call('gm_seat_inbox');assert.equal(now.pending,1);assert.equal(now.messages.length,1);
    assert.equal(now.messages[0].threadId,fresh.replacementId);
    await p.dm.write('gm_seat_reply',{openingHour:0,replyTo:fresh.replacementId,text:'已确认'});
    const audit=await gm.call('gm_seat_inbox');assert.equal(audit.pending,0);assert.equal(audit.needsReview,0);
    assert.equal(audit.messages[1].review.replacementId,fresh.replacementId);
  }
  async function decide(p:typeof players[number],stage:string,candidate:Record<string,unknown>,actionId:string,suggestion?:Record<string,unknown>){
    const {seat,dm,ga}=p;
    let i=await dm.write('command_intent_submit',{seat,stage,candidate});
    const binding=()=>({intentId:i.intentId,contentDigest:i.contentDigest,expectedVersion:i.version});
    const reasons=[{actionId,reason:'已核对本席受令对象、执行时间和授权'}];
    if(suggestion){
      const a=await ga.write('command_assessment_submit',{...binding(),decision:'object',reasons,suggestedCandidate:suggestion});
      i=await dm.write('command_intent_adopt',{...binding(),assessmentId:a.assessmentId});
      assert.equal(i.version,2);
    }
    await ga.write('command_assessment_submit',{...binding(),decision:'approve',reasons});
    const confirmed=await dm.write('command_intent_confirm',{...binding(),intentVersion:i.version});
    assert.equal(confirmed.status,'confirmed');
  }
  for(const p of players){
    const {dm,seat}=p,rule=await dm.call('rules_query',{seat});
    assert.equal(rule.groundFronts,'ground-fronts-v3');assert.equal(rule.rulesDigest,rulesDigest);
    assert.match((await dm.call('document_read',{id:'external'}))[0].content,/routeLaneIds/);
    const u=(await dm.call('seat_deployment_page',{seat})).items.find((v:{personnel:number})=>v.personnel>0);
    const c=rule.examples.observation;c.area.center=u.location;c.force.unitIds=[u.deploymentId];
    await decide(p,'recon',c,'intent');
  }
  await step('recon_freeze');
  if(revoke)await step('recon_publish');
  else await t.test('桌面与窄屏：正式头不变，自动跟进侦察；收到回复保留草稿',async sub=>{
    await followObservation(sub,viewer,secret,()=>step('recon_publish'),async()=>{
      const {dm,seat}=players[0]!;
      const msg=await gm.write('gm_seat_send',{openingHour:0,expectedRosterVersion:(await gm.call('gm_seat_inbox')).rosterVersion,
        toSeat:seat,kind:'reply_required',text:'确认侦察已发布'});
      await dm.write('gm_seat_reply',{openingHour:0,replyTo:msg.messageId,text:'合成回信'});
    });
  });
  await assert.rejects(blue.dm.map({seat:blue.seat,...detail}),/VERSION_CONFLICT/);
  const refreshed=await blue.dm.map({seat:blue.seat});
  assert.equal(refreshed.atHour,.25);assert.ok(refreshed.coverage>0);
  let moved='',arrival:unknown;
  for(const p of players){
    const {dm,seat}=p,move=seat==='blue:fulda';
    const brief=await dm.call('seat_briefing',{seat});assert.equal(brief.atHour,.25);assert.ok(brief.reconnaissance.published);
    const {examples}=await dm.call('rules_query',{seat});
    const {items}=await dm.call('seat_deployment_page',{seat});
    const tactics=await p.ga.call('tactic_query',{seat});
    assert.ok(tactics.presets.length && tactics.nodes.length);
    assert.deepEqual(tactics,await dm.call('tactic_query',{seat}));
    assert.deepEqual(tactics.nodes.map((n:{deploymentId:string})=>n.deploymentId).sort(),
      items.map((u:{deploymentId:string})=>u.deploymentId).sort());
    assert.ok(tactics.nodes.every((n:Record<string,unknown>)=>!('own' in n) && !('editable' in n)));
    assert.ok(!('shared' in tactics));
    await assert.rejects(p.ga.call('tactic_query',{seat:move?'red:fulda':'blue:fulda'}),/PERMISSION_DENIED/);
    type Lane={seconds:number;withdrawalOnly?:boolean;arrival:unknown;id:string};
    const available=(l:Lane)=>!l.withdrawalOnly&&l.seconds<13500;
    const u=items.find((v:{personnel:number;routes:{availableRoutes:Lane[]}})=>v.personnel>0&&(!move||v.routes.availableRoutes.some(available)));
    const c=move?examples.move:examples.defend,a=c.actions[0];
    c.units=[u.formationNodeId];a.targetUnit=u.formationNodeId;
    if(move){
      const route=u.routes.availableRoutes.find(available);a.parameters.routeLaneIds=[route.id];
      moved=u.deploymentId;arrival=route.arrival;assert.notDeepEqual(u.location,arrival);
    }
    const draft=structuredClone(c);delete draft.actions[0].parameters.tacticSelection;
    await decide(p,'orders',draft,a.actionId,c);
  }
  await step('round_freeze');await step('trial_run');
  if(revoke){
    await host.write('delegation_revoke',{delegationId:readGrant});
    await assert.rejects(gm.write('campaign_step',{instanceLine}),/STALE_ASSESSMENT/);
    await assert.rejects(gm.write('trial_sign',{openingHour:0}),/STALE_ASSESSMENT/);
    const current=await gm.call('work_stamp');assert.equal(current.phase,'orders_frozen');assert.equal(current.hour,0);
    return;
  }
  for(const phase of ['trial_sign','round_publish','report_deliver_batch'])await step(phase);
  for(const {dm,seat} of players){
    assert.equal((await dm.call('work_stamp')).hour,4);
    assert.ok(await dm.call('report_export',{seat,openingHour:0}));
    if(seat==='blue:fulda'){
      const units=(await dm.call('seat_deployment_page',{seat})).items;
      assert.deepEqual(units.find((u:{deploymentId:string})=>u.deploymentId===moved).location,arrival);
    }
  }
});
