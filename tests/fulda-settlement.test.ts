import assert from 'node:assert/strict';
import test from 'node:test';
import {inputDigest} from '../src/runtime/core.js';
import {digestOf} from '../src/storage/digest.js';

const {settlementOperation}=await import(new URL('../../scripts/fulda-gm.mjs',import.meta.url).href);

test('双席试算按原失败编号显式恢复；同次重试、普通复核和发布复用同一回执',()=>{
  const referee={turn:4,targetTurn:8};
  const receipts:Record<string,unknown>={};
  const trials:{trialId:string;status:string}[]=[];
  const work={phase:'orders_frozen',openingHour:4,frozenOrders:{digest:digestOf('frozen')},trials,receipts};
  const operation=(retry?:string)=>settlementOperation(work,referee,retry);
  const save=(id:string,trialId:string,status='failed')=>{
    receipts[id]={method:'trial_run',requestDigest:inputDigest('trial_run',{openingHour:4,refereeInput:referee}),
      result:{status:status==='failed'?'needs_ruling':'completed',trialId}};
    trials.push({trialId,status});
  };
  const original=operation();
  assert.equal(original,`trial-${digestOf([work.frozenOrders.digest,referee]).slice(0,20)}`);
  assert.throws(()=>operation('first'),/RETRY_NOT_ALLOWED/);
  save(original,'first');
  assert.equal(operation(),original);
  const before=digestOf(work),retry=operation('first');
  assert.notEqual(retry,original);assert.equal(digestOf(work),before);
  for(const changed of [{signed:{}},{phase:'signed'},{interactiveDice:{enabled:true}},
    {frozenOrders:{digest:'changed'}},{openingHour:8},{trials:[...trials,{trialId:'other',status:'failed'}]}]) {
    assert.throws(()=>settlementOperation({...work,...changed},referee,'first'),/RETRY_NOT_ALLOWED/);
  }
  assert.throws(()=>settlementOperation(work,{...referee,targetTurn:12},'first'),/RETRY_NOT_ALLOWED/);
  save(retry,'second');
  assert.equal(operation('first'),retry);assert.equal(operation(),retry);
  const last=operation('second');assert.notEqual(last,retry);
  save(last,'third','completed');
  assert.equal(operation(),last);assert.equal(operation('second'),last);
  assert.throws(()=>operation('third'),/RETRY_NOT_ALLOWED/);
  assert.equal(trials.length,3);
});
