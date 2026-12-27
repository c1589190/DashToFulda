import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { DecisionRuntimeService } from "../src/runtime/service.js";
import { listenMcpHttpServer, type RunningMcpHttp } from "../src/mcp/http.js";
import { readFileSync, writeFileSync } from 'node:fs';
import { setupRuntime, prepareFrozenRound0, TOKENS, seatToken } from "./runtime-helpers.js";

test('跨轮补读、非唯一收件人、冻结后回复和切线等待',async()=>{
  const env=setupRuntime('mail-round'), {host,referee}=prepareFrozenRound0(env,{withAction:true});
  const s=env.service, seat='blue:fulda', dm=s.authenticate(seatToken(seat));
  const args={openingHour:0,operationId:'notice',kind:'notice' as const,toSeat:'blue:fulda' as const,text:'synthetic-private-notice',expectedRosterVersion:s.store.readCampaign()!.version};
  const c=s.store.readCampaign()!, active=c.appointments.find(a=>a.seat===seat)!;
  s.store.writeCampaign({...c,appointments:[...c.appointments,{...active,appointmentId:'duplicate'}]});
  assert.throws(()=>s.gmSeatSend(host,args));
  s.store.writeCampaign(c);
  const frozen=s.store.readRound(0)!.frozenOrders;
  const {messageId}=s.gmSeatSend(host,args);
  assert.ok(s.getWorkContext(host).todos.some(t=>t.kind==='gm_notice'));
  assert.equal(s.getWorkContext(dm).officialHour,0);
  const cursor=s.gmSeatInbox(dm).nextCursor;
  assert.deepEqual(s.store.readRound(0)!.frozenOrders,frozen);
  s.runTrial(host,{operationId:'trial',refereeInput:referee});
  s.signTrial(host,{operationId:'sign'});s.publishRound(host,{operationId:'publish'});
  assert.doesNotMatch(JSON.stringify(s.exportReport(dm,{openingHour:0,seat})),/synthetic-private-notice/);
  s.openRound(host,{operationId:'next'});
  assert.equal(s.gmSeatInbox(dm).unread,1);
  s.gmSeatAck(dm,{operationId:'read-old',openingHour:0,messageId});
  assert.equal(s.gmSeatInbox(dm,{cursor}).unread,0);
  const wait=s.gmSeatWait(dm,{cursor,timeoutMs:500});
  const file=resolve(env.saveDir,'current.json'),pointer=JSON.parse(readFileSync(file,'utf8'));
  writeFileSync(file,JSON.stringify({...pointer,formalBranchId:'another'}));
  await assert.rejects(wait);
  assert.throws(()=>s.getOperationReceipt(host,{operationId:'notice'}),{code:'VERSION_CONFLICT'});
  assert.throws(()=>s.gmSeatSend(host,args),{code:'VERSION_CONFLICT'});
});

test('外部接入：实例隔离、单写入者、角色目录与乐观版本',async t=>{
  const env=setupRuntime('shared-access'),other=setupRuntime('shared-access'),s=env.service;
  s.openRound(env.host,{operationId:'open'});
  s.grantDelegation(env.host,{operationId:'grant',delegateParticipantId:'ga-1',seats:['blue:fulda']});
  const a=await listenMcpHttpServer({service:s,port:0,external:true});
  const b=await listenMcpHttpServer({service:other.service,port:0,external:true});
  t.after(async()=>{await stopHttp(a);await stopHttp(b)});
  await assert.rejects(listenMcpHttpServer({service:env.restart(),port:0}),/WRITER_BUSY/);
  const clients=await Promise.all([seatToken('blue:fulda'),TOKENS.ga,TOKENS.gm,TOKENS.host].map(token=>connectHttp(a.url,token)));
  const [dm,ga,gm,host]=clients,otherDm=await connectHttp(b.url,seatToken('blue:fulda'));
  t.after(async()=>{for(const c of [...clients,otherDm]) await c.close()});
  const names=await Promise.all(clients.map(async c=>(await c.client.listTools()).tools.map(t=>t.name)));
  assert.ok(names[0]!.includes('inquiry_record') && !names[0]!.includes('trial_sign'));
  assert.ok(!names[1]!.includes('gm_seat_inbox') && !names[1]!.includes('command_intent_confirm'));
  assert.ok(names[2]!.includes('gm_seat_send') && !names[2]!.includes('round_publish'));
  assert.ok(names[3]!.includes('round_publish'));
  const stamp=textOf(await dm!.call('work_stamp'));
  assert.notEqual(stamp.instanceLine,textOf(await otherDm.call('work_stamp')).instanceLine);
  const input={seat:'blue:fulda',target:'gm',text:'synthetic',operationId:'ask',expectedWork:stamp.expectedWork};
  const results=await Promise.all([dm!.call('inquiry_record',input),dm!.call('inquiry_record',{...input,operationId:'race'})]);
  assert.equal(results.filter(r=>r.isError).length,1);
  assert.equal(s.store.readRound(0)!.inquiries.length,1);
  assert.ok((await ga!.call('rules_query',{seat:'red:fulda'})).isError);
  const id=results[0]!.isError?'race':'ask';
  await dm!.close();
  const reconnect=await connectHttp(a.url,seatToken('blue:fulda'));
  assert.ok(! (await reconnect.call('operation_receipt',{operationId:id})).isError);
  const before=s.store.readCampaign()!,changed=structuredClone(before);
  changed.appointments.find(a=>a.role==='gm')!.appointmentId='new-gm';s.store.writeCampaign(changed);
  assert.equal((await gm!.client.listTools()).tools.length,0);
  s.store.writeCampaign(before);
  const guessed=await ga!.call('gm_seat_inbox').catch(()=>({isError:true}));
  assert.equal(guessed.isError,true);
  const delegation=s.store.readCampaign()!.delegations[0]!;
  s.revokeDelegation(env.host,{operationId:'revoked',delegationId:delegation.delegationId});
  assert.equal((await ga!.client.listTools()).tools.length,0);
  const waiting=reconnect.call('gm_seat_wait',{timeoutMs:500}).catch(()=>({isError:true}));
  await new Promise(resolve=>setTimeout(resolve,50));
  s.controlActivity(env.host,{operationId:'takeover',seat:'blue:fulda',stage:'recon',action:'takeover'});
  assert.ok((await waiting).isError);
  assert.equal((await reconnect.client.listTools()).tools.length,0);
  await reconnect.close();
});

type ToolResult = {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
};

function textOf(result: unknown): Record<string, unknown> {
  const tool = result as ToolResult;
  const raw = tool.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(raw) as Record<string, unknown>;
}

async function connectHttp(url: string, token?: string) {
  const client = new Client({ name: "dsh-or-pi-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    ...(token
      ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
      : {}),
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await transport.close().catch(() => undefined);
      await client.close().catch(() => undefined);
    },
    call: async (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args }),
  };
}

async function stopHttp(running: RunningMcpHttp): Promise<void> {
  running.server.closeAllConnections?.();
  await running.close();
}

test('主持信箱：独立客户端、重启补读、披露、回复与等待撤权', async t=>{
  const env=setupRuntime('gm-mail',{withIntel:true}), s=env.service;
  const seat='blue:fulda', dm=s.authenticate(seatToken(seat)), gm=s.authenticate(TOKENS.gm);
  s.openRound(env.host,{operationId:'open'});
  let http=await listenMcpHttpServer({service:s,port:0});
  t.after(async()=>stopHttp(http));
  const client=await connectHttp(http.url,TOKENS.gm);
  const expectedRosterVersion=Number(textOf(await client.call('gm_seat_inbox')).rosterVersion);
  const report=s.queryIntelligence(dm,{seat,atHour:0}).reports[0]!.id;
  const args={operationId:'send',openingHour:0,toSeat:seat,kind:'reply_required',expectedRosterVersion,
    text:'synthetic-notice',citedReportVersions:[report,report]} as const;
  const send={...args,citedReportVersions:[report]};
  assert.throws(()=>s.gmSeatSend(dm,send));
  assert.throws(()=>s.gmSeatSend(gm,{...send,expectedRosterVersion:0}));
  assert.throws(()=>s.gmSeatSend(gm,{...send,citedReportVersions:['absent']}));
  const receipt=textOf(await client.call('gm_seat_send',args));
  assert.equal(receipt.status,'delivered');
  assert.equal(s.gmSeatInbox(s.authenticate(seatToken('red:fulda'))).messages.length,0);
  assert.throws(()=>s.gmSeatInbox(s.authenticate(TOKENS.ga)));
  await client.close(); await stopHttp(http);
  const service=env.restart();
  http=await listenMcpHttpServer({service,port:0});
  const blue=await connectHttp(http.url,seatToken(seat)), pi=await connectHttp(http.url,TOKENS.gm);
  t.after(async()=>{await blue.close();await pi.close()});
  assert.deepEqual(textOf(await pi.call('gm_seat_send',args)),receipt);
  assert.ok((await pi.call('gm_seat_send',{...args,text:'changed'})).isError);
  const page=service.gmSeatInbox(dm);
  assert.equal(page.messages.length,1);assert.equal(page.messages[0]!.disclosures.length,1);
  assert.equal(textOf(await blue.call('gm_seat_wait',{cursor:page.nextCursor,timeoutMs:10})).unread,1);
  assert.throws(()=>service.gmSeatInbox(gm,{cursor:page.nextCursor}));
  const messageId=receipt.messageId;
  await blue.call('gm_seat_ack',{operationId:'ack',openingHour:0,messageId});
  assert.equal(service.gmSeatInbox(dm).unread,0);
  assert.equal(service.gmSeatInbox(gm).pending,1);
  const reply={operationId:'reply',openingHour:0,replyTo:messageId,text:'synthetic-reply'};
  assert.ok((await blue.call('gm_seat_reply',{...reply,toSeat:'red:fulda'})).isError);
  assert.equal(textOf(await blue.call('gm_seat_reply',reply)).threadId,receipt.threadId);
  assert.equal(service.gmSeatInbox(gm).pending,0);
  const ask=textOf(await blue.call('inquiry_record',{operationId:'ask',seat,target:'gm',text:'synthetic-question'}));
  assert.ok(ask.inquiryId);
  const inquiryId=ask.inquiryId;
  await pi.call('inquiry_escalate',{operationId:'escalate',inquiryId});
  assert.ok(service.getWorkContext(gm).todos.some(i=>i.kind==='ruling_required'));
  await pi.call('response_record',{operationId:'answer',inquiryId,text:'synthetic-answer'});
  assert.equal(textOf(await pi.call('response_deliver',{operationId:'deliver',inquiryId})).status,'delivered');
  assert.equal(service.getWorkContext(gm).officialHour,0);
  for(const projection of [env.sink,service.getSeatBriefing(dm,{seat}),service.getOperationReceipt(gm,{operationId:'send'}),service.getWorkContext(service.authenticate(seatToken('red:fulda')))]) {
    assert.doesNotMatch(JSON.stringify(projection),/synthetic-(notice|reply|question|answer)/);
  }
  const wait=service.gmSeatWait(dm,{cursor:service.gmSeatInbox(dm).nextCursor,timeoutMs:500});
  service.revokeParticipant(env.host,{operationId:'remove',participantId:dm.participantId});
  await assert.rejects(wait);
});

test("共享 MCP HTTP：DSH 代录后重启服务，Pi 恢复同一版本与待办，权限与幂等生效", async () => {
  const env = setupRuntime("mcp-runtime");
  env.service.openRound(env.host, {
    operationId: "mcp-open-round",
    reconDeadlineHour: 1,
  });
  let running = await listenMcpHttpServer({ service: env.getService(), port: 0 });

  // 未认证连接被拒绝。
  const unauth = await fetch(running.url, { method: "POST", body: "{}" });
  assert.equal(unauth.status, 401);

  const hostClient = await connectHttp(running.url, TOKENS.host);
  const tools = await hostClient.client.listTools();
  const names = tools.tools.map((tool) => tool.name);
  for (const expected of [
    "get_work_context",
    "round_status",
    "participant_assign",
    "action_record",
    "action_confirm",
    "action_return",
    "inquiry_record",
    "response_record",
    "recon_freeze",
    "recon_publish",
    "round_freeze",
    "task_assign",
    "adjudication_save_draft",
    "trial_run",
    "trial_diff",
    "trial_sign",
    "round_publish",
    "report_export",
    "intelligence_query",
  ]) {
    assert.equal(names.includes(expected), true, `缺少工具 ${expected}`);
  }
  const granted = textOf(
    await hostClient.call("delegation_grant", {
      operationId: "mcp-delegate-ga",
      delegateParticipantId: "ga-1",
      seats: ["blue:fulda"],
    }),
  );
  assert.equal(typeof (granted.delegation as Record<string, unknown>).delegationId, "string");

  // DSH：GA 代录一条草稿。
  const gaClient = await connectHttp(running.url, TOKENS.ga);
  const draftArgs = {
    operationId: "mcp-ga-record",
    stage: "recon",
    seat: "blue:fulda",
    candidate: {
      id: "mcp-blue-draft",
      kind: "none",
      purpose: "PRIVATE_MCP_DRAFT_TEXT",
    },
  };
  const recorded = textOf(await gaClient.call("action_record", draftArgs));
  assert.equal(recorded.status, "awaiting_confirmation");
  assert.equal(recorded.version, 1);
  await gaClient.close();
  await hostClient.close();
  await stopHttp(running);

  // 重启战役服务与 MCP 服务；Pi 使用主推凭据接续同一进度。
  const restarted = new DecisionRuntimeService({ saveDir: env.saveDir, logger: env.logger, now: env.now });
  running = await listenMcpHttpServer({ service: restarted, port: 0 });
  const pi = await connectHttp(running.url, TOKENS.host);
  const context = textOf(await pi.call("get_work_context"));
  assert.equal((context.round as Record<string, unknown>).phase, "recon_intake");
  const seats = context.seats as Array<Record<string, unknown>>;
  const blue = seats.find((item) => item.seat === "blue:fulda")!;
  const records = (blue.recon as { records: Array<Record<string, unknown>> }).records;
  assert.equal(records[0]?.version, 1);
  assert.equal(records[0]?.contentDigest, recorded.contentDigest);
  assert.equal(
    (context.todos as Array<Record<string, unknown>>).some(
      (todo) => todo.id === recorded.intakeId,
    ),
    true,
  );
  const fetched = textOf(await pi.call("action_get", { intakeId: recorded.intakeId }));
  assert.equal(
    ((fetched.currentCandidate as Record<string, unknown>).purpose as string),
    "PRIVATE_MCP_DRAFT_TEXT",
  );

  // Pi 上重试同一操作编号只取回原收据；改内容产生冲突。
  const gaRetry = await connectHttp(running.url, TOKENS.ga);
  const replay = textOf(await gaRetry.call("action_record", draftArgs));
  assert.deepEqual(replay, recorded);
  const conflict = await gaRetry.call("action_record", {
    ...draftArgs,
    candidate: { id: "mcp-blue-draft", kind: "none", purpose: "changed" },
  });
  assert.equal((conflict as ToolResult).isError, true);
  assert.equal(textOf(conflict).errorCode, "OPERATION_CONFLICT");
  await gaRetry.close();

  // 无权连接（其他席位 DM）读不到草稿，不能通过参数声明角色越权。
  const red = await connectHttp(running.url, seatToken("red:fulda"));
  const deniedGet = await red.call("action_get", { intakeId: recorded.intakeId });
  assert.equal((deniedGet as ToolResult).isError, true);
  assert.equal(textOf(deniedGet).errorCode, "PERMISSION_DENIED");
  const redContext = textOf(await red.call("get_work_context"));
  assert.equal(JSON.stringify(redContext).includes("mcp-blue-draft"), false);
  assert.equal(JSON.stringify(redContext).includes("PRIVATE_MCP_DRAFT_TEXT"), false);
  const forged = await red.call("action_record", {
    operationId: "forged-record",
    stage: "recon",
    seat: "blue:fulda",
    candidate: { kind: "none" },
  });
  assert.equal((forged as ToolResult).isError, true);
  assert.equal(textOf(forged).errorCode, "PERMISSION_DENIED");
  await red.close();
  await pi.close();
  await stopHttp(running);

  // 日志不包含私令正文和凭据。
  const logText = JSON.stringify(env.sink.records);
  assert.equal(logText.includes("PRIVATE_MCP_DRAFT_TEXT"), false);
  assert.equal(logText.includes(TOKENS.host), false);
  assert.equal(logText.includes(TOKENS.ga), false);
});

test("共享 MCP stdio：同一存档读取进度并拒绝无权席位", async () => {
  const env = setupRuntime("mcp-stdio");
  env.service.openRound(env.host, { operationId: "stdio-open" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      resolve("dist/src/mcp/serve.js"),
      "--stdio",
      "--save",
      env.saveDir,
    ],
    env: {
      ...process.env,
      DASHTOFULDA_TOKEN: TOKENS.host,
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "pi-stdio-test", version: "0.1.0" });
  await client.connect(transport);
  const context = textOf(await client.callTool({ name: "round_status", arguments: {} }));
  assert.equal(context.phase, "recon_intake");
  assert.equal(Array.isArray(context.seats), true);
  await transport.close();
  await client.close().catch(() => undefined);
});
