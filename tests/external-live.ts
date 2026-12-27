import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';
import {findChromium,launchChromium} from './browser-helpers.js';

export async function followObservation(t:TestContext,url:string,token:string,publish:()=>Promise<void>,reply:()=>Promise<void>){
  if(!findChromium()||typeof WebSocket==='undefined'){
    await publish();await reply();t.skip('需 Chromium 和 WebSocket');return;
  }
  const desks=await Promise.all([1366,390].map(async width=>{
    const b=await launchChromium();t.after(()=>b.close());
    await b.viewport(width,800);
    await b.evaluate(`location.href=${JSON.stringify(url)}`);
    await b.waitFor(`document.querySelector('input[type=password]')`);
    await b.evaluate(`document.querySelector('input').value=${JSON.stringify(token)};document.querySelector('button').click()`);
    await b.waitFor(`innerWidth===${width} && document.querySelector('#gm-follow')?.hidden===false && document.querySelector('#selected-time').textContent==='H+0'`);
    return b;
  }));
  await publish();
  await Promise.all(desks.map(async b=>{
    await b.waitFor(`document.querySelector('#selected-time')?.textContent==='H+0.25' && document.querySelector('#current-time')?.textContent==='H+0' && document.querySelector('#map-recon') && !document.querySelector('#gm-follow')?.hidden`,20000);
    await b.waitFor(`document.querySelector('#loading')?.hidden`);
    assert.equal(await b.evaluate(`!!document.querySelector('#intel[open]')`),false);
    await b.evaluate(`document.querySelector('#map-recon').click()`);
    await b.waitFor(`document.querySelector('#intel[open]:not(.i-loading) #i-node')?.value==='0-recon'`);
    await b.evaluate(`document.querySelector('#i-close').click();document.querySelector('#gm-follow').click()`);
    await b.waitFor(`document.querySelector('#gm-inbox textarea')`);
    await b.evaluate(`window.draft=document.querySelector('#gm-inbox textarea');draft.value='尚未发送的草稿';draft.focus();draft.setSelectionRange(2,3)`);
  }));
  await reply();
  for(const b of desks){
    await b.waitFor(`document.querySelector('#gm-inbox').innerText.includes('合成回信') && document.querySelector('#gm-inbox [role=status]').innerText.includes('未读 1')`,15000);
    assert.equal(await b.evaluate(`draft===document.activeElement && draft.value==='尚未发送的草稿' && draft.selectionStart===2 && draft.selectionEnd===3 && document.querySelector('#gm-inbox').offsetWidth<=innerWidth`),true);
    assert.deepEqual(b.getExceptions(),[]);
  }
}
