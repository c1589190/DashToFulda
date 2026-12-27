import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {listenMcpHttpServer} from '../src/mcp/http.js';
import type {DecisionRuntimeService} from '../src/runtime/service.js';
import {listenViewerServer} from '../src/viewer/server.js';

/** 只通过协议获取开局指引和版本；服务端不向客户端传递目录。 */
export async function checkEntrypoints(service:DecisionRuntimeService,credential:string,digest:string){
  const mcp=await listenMcpHttpServer({service,external:true,port:0});
  const viewer=await listenViewerServer({saveDir:service.store.saveDir,runtime:service,port:0,atlasDir:'assets/atlas'});
  const headers={Authorization:`Bearer ${credential}`};
  const client=new Client({name:'isolated-seat',version:'1'});
  const seat='blue:fulda';
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url),{requestInit:{headers}}));
    async function call(name:string,args:Record<string,unknown>={}){
      const result=await client.callTool({name,arguments:args});
      assert.ok(!result.isError,name);
      return JSON.parse((result.content as {text:string}[])[0]!.text);
    }
    const {expectedWork,phase,hour}=await call('work_stamp');
    assert.equal(hour,0);assert.equal(phase,'recon_intake');
    assert.equal((await call('rules_query',{seat})).rulesDigest,digest);
    assert.match((await call('document_read',{id:'external'}))[0].content,/"kind":"none"/);
    await call('intelligence_query',{seat,atHour:hour});
    const brief=await call('seat_briefing',{seat});
    const first=await call('seat_deployment_page',{seat,limit:1});
    const ids=[first.items[0].deploymentId];
    let offset=first.nextOffset;
    while(offset!==undefined){
      const page=await call('seat_deployment_page',{seat,offset,baseline:first.baseline});
      ids.push(...page.items.map((u:{deploymentId:string})=>u.deploymentId));offset=page.nextOffset;
    }
    assert.deepEqual(ids,brief.commandableUnits.map((u:{id:string})=>u.id));
    const input={operationId:'skip-review',expectedVersion:1,intakeId:'absent'};
    assert.ok((await client.callTool({name:'action_confirm',arguments:{...input,expectedWork}})).isError);
    const response=await fetch(new URL('/api/runtime/call',viewer.url),{method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({method:'action_confirm',input})});
    assert.equal(response.status,403);
    for(const method of ['get_work_context','gm_seat_inbox','command_intent_submit']){
      const result=await fetch(new URL('/api/runtime/call',viewer.url),{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Fulda-Workbench':'local'},
        body:JSON.stringify({method,input:{operationId:'outside',stage:'recon',seat,candidate:{kind:'none'}}})});
      assert.equal(result.status,403);
    }
    for(const path of ['/api/runtime/operations/jobs','/api/projection','/api/host-progress']){
      assert.equal((await fetch(new URL(path,viewer.url),{headers})).status,403);
    }
    const bare=await listenViewerServer({saveDir:service.store.saveDir,port:0,readOnly:true});
    try{assert.equal((await fetch(new URL('/api/projection',bare.url))).status,403)}finally{await bare.close()}
    assert.equal((await call('work_stamp')).expectedWork,expectedWork);
  }finally{await client.close();await mcp.close();await viewer.close()}
}
