import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {makeTempDir} from './helpers.js';

function fixture() {
  const root=makeTempDir('seat-template'), llm=join(root,'llm.json');
  writeFileSync(llm,JSON.stringify({base_url:'http://relay.invalid',model:'synthetic-flash',api_format:'auto',
    api_key_file:'absent-key',profiles_file:'seats.json'}));
  writeFileSync(join(root,'seats.json'),JSON.stringify({
    'red:fulda':{model:'synthetic-red',token_file:'absent-token'},
    'blue:fulda':{model:'synthetic-blue',api_format:'responses',token:'not-for-export'},
  }));
  const generate=(seat:string, role:string, output:string, ...args:string[])=>spawnSync(process.execPath,
    ['scripts/fulda-dsh.mjs','--llm',llm,'--seat',seat,'--role',role,'--mcp','http://127.0.0.1:8815/mcp','--output',output,...args],
    {encoding:'utf8',env:{PATH:process.env.PATH,HOME:root,FULDA_DSH_LLM_KEY:'not-for-export',FULDA_SEAT_TOKEN:'not-for-export'}});
  return {root,generate};
}

test('DSH 覆盖层：按席选模型，GA 使用来源默认值，不携带凭据或读密钥文件',()=>{
  const {root,generate}=fixture();
  for (const side of ['red','blue']) for(const role of ['dm','ga']) {
    const seat=`${side}:fulda`, output=join(root,`${side}-${role}.yml`);
    const args=['--gateway','https://gateway.invalid/v1/'];
    const result=generate(seat,role,output,...args);
    assert.equal(result.status,0);
    const text=readFileSync(output,'utf8');
    assert.doesNotMatch(text+result.stdout+result.stderr,/absent-key|absent-token|not-for-export|relay\.invalid/);
    if(process.platform!=='win32')assert.equal(statSync(output).mode & 0o077,0);
    const entries=JSON.parse(text),entry=(id:string)=>entries.find((e:{id?:string})=>e.id===id);
    const route=entry('llm-pi-ai').config.providers['fulda-relay'];
    assert.equal(route.baseURL,'https://gateway.invalid/v1');
    assert.equal(route.api,role==='dm'&&side==='blue'?'openai-responses':'openai-completions');
    assert.equal(entry('agent-default-model').config.model,role==='dm'?`synthetic-${side}`:'synthetic-flash');
    assert.equal(route.models[0].id,entry('agent-default-model').config.model);
    assert.ok(entry('system-prompt').config.personaPrefix.includes(seat));
    assert.equal(entry('credentials').disabled,false);
    const mcp=entries.at(-1).insert[0];
    assert.ok(mcp.inject.includes('credentials') && mcp.config.expandTemplates && mcp.config.failOnStartupError);
    assert.equal(mcp.config.headers.Authorization,'Bearer ${credential:FULDA_SEAT_TOKEN}');
    for(const id of ['tool-fs','tool-web','tool-bash','tool-subagent','session-telemetry-otel'])assert.equal(entry(id).disabled,true);
    assert.notEqual(generate(seat,role,output,...args).status,0);
    assert.equal(readFileSync(output,'utf8'),text);
  }
});

test('经验证的 DM 可显式启用图片附件；默认文本，GA 不开放',()=>{
  const {root,generate}=fixture();
  for(const vision of [true,false]){
    const output=join(root,`${vision}.yml`),args=['--gateway','https://relay.invalid/v1',...(vision?['--vision']:[])];
    assert.equal(generate('blue:fulda','dm',output,...args).status,0);
    const entries=JSON.parse(readFileSync(output,'utf8'));
    const route=entries.find((e:{id:string})=>e.id==='llm-pi-ai').config.providers['fulda-relay'];
    assert.deepEqual(route.models[0].input,vision?['text','image']:['text']);
    assert.equal(entries.at(-1).insert[0].inject.includes('attachments'),vision);
    if(vision)assert.notEqual(generate('blue:fulda','ga',output+'.ga',...args).status,0);
  }
});

test('DSH 覆盖层：拒绝公网明文、内嵌凭据、未知角色和仓库内输出',()=>{
  const {root,generate}=fixture(), output=join(root,'unsafe.yml');
  for(const args of [[],['--gateway','https://not-for-export@relay.invalid/'],['--gateway','https://relay.invalid/?key=not-for-export']]){
    const result=generate('red:fulda','dm',output,...args);
    assert.notEqual(result.status,0);assert.doesNotMatch(result.stdout+result.stderr,/not-for-export/);
  }
  const secure=['--gateway','https://relay.invalid/v1'];
  assert.notEqual(generate('red:fulda','host',output,...secure).status,0);
  assert.notEqual(generate('red:hq','ga',output,...secure).status,0);
  assert.ok(!existsSync(output));
  symlinkSync(process.cwd(),join(root,'repo'),'junction');
  const check=generate('blue:fulda','ga',join(root,'repo','package.json'),...secure);
  assert.notEqual(check.status,0);assert.match(check.stderr,/仓库外/);
});
