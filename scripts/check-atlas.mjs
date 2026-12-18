// Run after npm run build and the offline import. No access to source archives.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadScenario } from '../dist/src/scenario/index.js';
import { initializeStore } from '../dist/src/storage/campaign-store.js';
import { listenViewerServer } from '../dist/src/viewer/index.js';
import { launchChromium } from '../dist/tests/browser-helpers.js';
import { makeTempDir } from '../dist/tests/helpers.js';

const saveDir = makeTempDir('theater-browser');
initializeStore(saveDir, loadScenario(resolve('assets')).openingState);
const server = await listenViewerServer({ saveDir, port: 0 });
const browser = await launchChromium();
const map = `document.querySelector('#map')`;
try {
  await browser.evaluate(`location.href = ${JSON.stringify(server.url)}`);
  await browser.waitFor(`${map}?.dataset.atlas === 'ready'`);
  for (const [name, lon, lat] of [['fulda',9.677,50.555], ['hannover',9.738,52.374], ['munich',11.576,48.137]]) {
    const start = performance.now();
    await browser.evaluate(`(() => {
      document.querySelector('#reset').click();
      const canvas=${map}, r=canvas.getBoundingClientRect();
      const x=131072*(${lon}+180)/360-263*256;
      const y=65536*(1-Math.asinh(Math.tan(${lat}*Math.PI/180))/Math.PI)-160*256;
      const [l,t,s]=canvas.dataset.view.split(',').map(Number);
      // Choose an anchor that brings the city to the canvas centre after zooming.
      const k=1.15**23;
      for(let i=0;i<23;i++) canvas.dispatchEvent(new WheelEvent('wheel',{
        deltaY:-1,clientX:r.left+r.width/2+(l+x*s-r.width/2)*k/(k-1),
        clientY:r.top+r.height/2+(t+y*s-r.height/2)*k/(k-1)}));
      canvas.dispatchEvent(new MouseEvent('click',{clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
    })()`);
    await browser.waitFor(`${map}.dataset.atlas==='ready' && document.querySelector('#terrain-query').textContent.includes('建成强度')`);
    const loadMs = Math.round(performance.now()-start);
    const data = await browser.evaluate(`(() => {
      const canvas=${map}, png=canvas.toDataURL(), r=canvas.getBoundingClientRect();
      const changed=['roads','rivers','forest','built','rail','towns','sites'].filter(id=>{
        const button=document.getElementById(id); button.click();
        const different=canvas.toDataURL()!==png; button.click(); return different;
      });
      return {png, changed, query:document.querySelector('#terrain-query').textContent, view:canvas.dataset.view, blocks:canvas.dataset.blocks};
    })()`);
    writeFileSync(`.runtime/atlas-${name}.png`, Buffer.from(data.png.split(',')[1], 'base64'));
    delete data.png;
    const times = await browser.evaluate(`(async () => {
      const canvas=${map}, r=canvas.getBoundingClientRect(), times=[];
      for(let i=0;i<20;i++) {
        const start=performance.now();
        canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:i%2?1:-1,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
        await new Promise(requestAnimationFrame);
        times.push(performance.now()-start);
      }
      return times.sort((a,b)=>a-b);
    })()`);
    console.log(name, data, {loadMs, wheelMedianMs:times[10], wheelP95Ms:times[18]});
    assert.ok(+data.blocks > 0 && +data.blocks < 15);
    for (const id of ['roads','rivers','forest','built','towns']) assert.ok(data.changed.includes(id), id);
  }
  await browser.evaluate(`(() => {
    const canvas=${map}, r=canvas.getBoundingClientRect();
    document.querySelector('#reset').click();
    const x=131072*(10.088896+180)/360-263*256;
    const y=65536*(1-Math.asinh(Math.tan(50.84027*Math.PI/180))/Math.PI)-160*256;
    for(let i=0;i<26;i++) {
      const [l,t,s]=canvas.dataset.view.split(',').map(Number);
      canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,clientX:r.x+l+x*s,clientY:r.y+t+y*s}));
    }
  })()`);
  await browser.waitFor(`${map}.dataset.atlas==='ready'`);
  await browser.evaluate(`(() => {
    const canvas=${map}, r=canvas.getBoundingClientRect(), [l,t,s]=canvas.dataset.view.split(',').map(Number);
    const x=131072*(10.088896+180)/360-263*256;
    const y=65536*(1-Math.asinh(Math.tan(50.84027*Math.PI/180))/Math.PI)-160*256;
    canvas.dispatchEvent(new MouseEvent('click',{clientX:r.x+l+x*s,clientY:r.y+t+y*s}));
  })()`);
  await browser.waitFor(`document.querySelector('#terrain-query').textContent.includes('推断桥梁')`);
  const dragStart = performance.now();
  const before = await browser.evaluate(`parseFloat(${map}.dataset.view)`);
  for (let i=0; i<5; i++) await browser.drag(500, 250, -270, 0);
  await browser.waitFor(`${map}.dataset.atlas==='ready'`);
  const after = await browser.evaluate(`parseFloat(${map}.dataset.view)`);
  assert.ok(Math.abs(before - after - 1350) < 2);
  console.log('1350 px drag and settle ms', Math.round(performance.now()-dragStart));
  assert.deepEqual(browser.getExceptions(), []);
} finally {
  await browser.close();
  await server.close();
}
