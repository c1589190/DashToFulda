import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { executeScenarioRound } from "../../src/campaign/service.js";
import { loadFixture } from "../fixture-scenario.js";
import { initializeStore } from "../../src/storage/campaign-store.js";
import { listenViewerServer } from "../../src/viewer/index.js";
import { findChromium, launchChromium } from "../browser-helpers.js";
import { hashFiles, listFilesRecursive, makeTempDir } from "../helpers.js";

interface PageSnapshot {
  current: string;
  selected: string;
  diff: string;
  query: string;
  stateList: string;
  notices: string;
  bodyText: string;
  canvas: { width: number; height: number; dataLength: number };
  activeHour: number | null;
  buttons: string[];
}

const terrainDir = resolve(process.cwd(), "assets/terrain");
const scenarioDir = resolve(process.cwd(), "assets/scenario");

async function snapshot(browser: Awaited<ReturnType<typeof launchChromium>>): Promise<PageSnapshot> {
  return browser.evaluate<PageSnapshot>(`(() => {
    const canvas = document.getElementById('map');
    const active = document.querySelector('#timeline button.active');
    return {
      current: document.getElementById('current-time').textContent,
      selected: document.getElementById('selected-time').textContent,
      diff: document.getElementById('diff').textContent + [...document.querySelectorAll('#diff [data-id]')].map(el=>el.dataset.id).join(','),
      query: document.getElementById('terrain-query').textContent,
      stateList: document.getElementById('state-list').textContent,
      notices: document.getElementById('notices').textContent,
      bodyText: document.body.innerText,
      canvas: { width: canvas.width, height: canvas.height, dataLength: canvas.toDataURL().length },
      activeHour: active ? Number(active.dataset.hour) : null,
      buttons: [...document.querySelectorAll('#timeline button')].map((button) => button.dataset.hour + ':' + button.textContent),
    };
  })()`);
}

test("4.4 浏览器切换 H+0/H+4/H+8 核对状态差异、离线点查与只读性", async (t) => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") {
    t.skip("Chromium 或 WebSocket 不可用，跳过真实浏览器验收");
    return;
  }
  const scenario = loadFixture();
  const saveDir = makeTempDir("browser-acceptance");
  initializeStore(saveDir, structuredClone(scenario.openingState));
  executeScenarioRound({ saveDir, round: scenario.rounds[0]! });
  executeScenarioRound({ saveDir, round: scenario.rounds[1]! });
  const beforeFiles = listFilesRecursive(saveDir);
  const beforeHash = hashFiles(saveDir);
  const metadata = JSON.parse(readFileSync(resolve(terrainDir, "metadata.json"), "utf8"));
  const verifyPoint = metadata.verifyPoints.find((point: { name: string }) => point.name === "富达市中心附近");

  const running = await listenViewerServer({
    saveDir,
    terrainDir,
    scenarioDir,
    port: 0,
  });
  t.after(() => running.close());
  const browser = await launchChromium(executable);
  const snapshots: Record<number, PageSnapshot> = {};
  try {
    await browser.evaluate(`location.href = ${JSON.stringify(running.url)}`);
    await browser.waitFor(
      "document.readyState === 'complete' && document.querySelectorAll('#timeline button').length === 3 && document.getElementById('current-time').textContent === 'H+8'",
    );
    for (const hour of [4, 0, 8]) {
      await browser.evaluate(`document.querySelector('#timeline button[data-hour="${hour}"]').click()`);
      await browser.waitFor(`document.getElementById('selected-time').textContent === 'H+${hour}'`);
      snapshots[hour] = await snapshot(browser);
      const battles = await browser.evaluate(`(() => {
        const q = s => document.querySelector(s), button = q('#battle-count');
        button.click();
        const count = document.querySelectorAll('#battle-map > div > div > button').length;
        const visible = Number(q('#map').dataset.battleMarkers);
        q('#battle-map > div > button:last-of-type').click();
        return [count, visible > 0];
      })()`);
      assert.deepEqual(battles, [hour === 4 ? 3 : hour === 8 ? 4 : 0, hour !== 0]);
    }
    const h0 = snapshots[0]!;
    const h4 = snapshots[4]!;
    const h8 = snapshots[8]!;

    for (const [hour, snap] of [
      [0, h0],
      [4, h4],
      [8, h8],
    ] as const) {
      assert.equal(snap.current, "H+8", "浏览时当前正式时间保持 H+8");
      assert.equal(snap.selected, `H+${hour}`);
      assert.equal(snap.activeHour, hour);
      assert.equal(snap.buttons.length, 3);
      assert.ok(snap.canvas.width > 0 && snap.canvas.height > 0);
      assert.equal(snap.canvas.dataLength > 10000, true);
      assert.equal(snap.notices.includes("合成裁判数据"), true);
      assert.equal(snap.notices.includes("真实地形样例"), true);
      assert.equal(snap.notices.includes("裁判全图视角"), true);
      assert.equal(snap.bodyText.includes("PRIVATE_ORDER"), false);
      assert.equal(snap.bodyText.includes("PRIVATE_GUIDANCE"), false);
    }
    assert.equal(h0.diff.includes("H+0 初始态"), true);
    assert.ok(h0.stateList.includes("人员 140"));

    assert.equal(h4.diff.includes("blue-11acr"), true);
    assert.equal(h4.diff.includes("9.71"), true);
    assert.equal(h4.diff.includes("50.61"), true);
    assert.equal(h4.diff.includes("人员 6"), true);
    assert.ok(h4.diff.includes("步战车 1"));
    assert.equal(h4.diff.includes("blue-fulda-ab"), true);
    assert.ok(h4.diff.includes("正常 → 受损"));
    assert.equal(h4.diff.includes("0 → 12"), true);
    assert.ok(h4.stateList.includes("人员 134"));

    assert.equal(h8.diff.includes("blue-11acr"), true);
    assert.equal(h8.diff.includes("人员 8"), true);
    assert.equal(h8.diff.includes("red-werra-ab"), true);
    assert.equal(h8.diff.includes("blue-northag-ab"), true);
    assert.equal(h8.diff.includes("12 → 8"), true);
    assert.ok(h8.stateList.includes("人员 126"));
    for (const layer of ["relief", "roads", "rivers", "airports", "towns", "units", "battles"]) {
      const changed = await browser.evaluate<boolean>(`(() => {
        const canvas = document.querySelector('#map');
        const button = document.getElementById('${layer}');
        const original = canvas.toDataURL();
        button.click();
        const different = original !== canvas.toDataURL();
        button.click();
        return different && original === canvas.toDataURL();
      })()`);
      assert.ok(changed, `图层 ${layer} 可关闭并还原`);
    }

    // 地图点击真实像元，页面本地读取二进制栅格并显示与源核验点一致的值。
    const anchorError = await browser.evaluate<number>(`(() => {
      const canvas=document.getElementById('map'), r=canvas.getBoundingClientRect();
      const x=Math.round(r.left+r.width/2+45),y=Math.round(r.top+r.height/2-40);
      function point(){const [l,t,s]=canvas.dataset.view.split(',').map(Number);return [(x-r.left-l)/s,(y-r.top-t)/s]}
      const a=point();
      canvas.dispatchEvent(new WheelEvent('wheel',{clientX:x,clientY:y,deltaY:-100}));
      const b=point();document.getElementById('reset').click();
      return Math.hypot(a[0]-b[0],a[1]-b[1]);
    })()`);
    assert.ok(anchorError < 1e-6);
    const replay = await browser.evaluate<string[]>(`(() => {
      const byId = id => document.getElementById(id);
      byId('journal-toggle').click();
      const log = byId('journal').innerText;
      byId('command-toggle').click();
      document.querySelector('#command [data-id="blue-central-hq"]').click();
      const detail = byId('detail').innerText;
      document.querySelector('#timeline [data-hour="0"]').click();
      const opening = byId('journal').innerText;
      byId('reset').click();
      const canvas=byId('map');
      document.querySelector('#state-list [data-id="blue-command"]').click();
      const r=canvas.getBoundingClientRect();
      canvas.dispatchEvent(new MouseEvent('click',{clientX:r.left+r.width/2,clientY:r.top+r.height/2}));
      const hq=byId('detail').innerText;
      document.querySelector('#state-list [data-id="blue-11acr"]').click();
      for(let i=0;i<4;i++)byId('in').click();
      return [log,detail,opening,String(!byId('country')),hq,canvas.getAttribute('aria-label')];
    })()`);
    assert.match(replay[0]!, /3A[\s\S]*3B[\s\S]*3C/);
    assert.match(replay[0]!, /10 × 0.5 → 5/);
    assert.match(replay[1]!, /单位档案[\s\S]*DM 已确认[\s\S]*标准[\s\S]*当前直接配属[\s\S]*第11装甲骑兵团/);
    assert.match(replay[2]!, /尚未进行试算/);
    assert.match(replay[1]!, /调整部署[\s\S]*组织迟滞防御/);
    assert.match(replay[0]!, /富尔达东郊[\s\S]*赫尔姆施泰特东北/);
    const radius = await browser.evaluate<string>(`document.getElementById('map').dataset.radiusKm`);
    assert.equal(radius, "18");
    assert.equal(replay[3], "true");
    assert.match(replay[4]!, /蓝方战役总指挥部[\s\S]*建制下级[\s\S]*蓝方北德指挥部/);
    assert.match(replay[5]!, /第11装甲骑兵团/);
    assert.match(replay[5]!, /第1装甲营/);
    assert.doesNotMatch(replay[5]!, /、/);
    assert.ok(verifyPoint);
    await browser.evaluate(`(() => {
      const canvas = document.getElementById('map');
      const rect = canvas.getBoundingClientRect();
      const col = ${verifyPoint.col};
      const row = ${verifyPoint.row};
      const [left,top,scale]=canvas.dataset.view.split(',').map(Number);
      const clientX=rect.left+left+(col+0.5+${metadata.grid.crop.col})*scale;
      const clientY=rect.top+top+(row+0.5+${metadata.grid.crop.row})*scale;
      canvas.dispatchEvent(new MouseEvent('click', { clientX, clientY, bubbles: true }));
    })()`);
    await browser.waitFor(
      `document.getElementById('terrain-query').textContent.includes('高程 ${verifyPoint.elevationMeters} 米')`,
    );
    const queryText = await browser.evaluate<string>("document.getElementById('terrain-query').textContent");
    assert.equal(queryText.includes(`栅格 (${verifyPoint.col}, ${verifyPoint.row})`), true);
    assert.equal(queryText.includes(`高程 ${verifyPoint.elevationMeters} 米`), true);
    const expectedSlope = (verifyPoint.slopeHundredthsDegree * 0.01).toFixed(2);
    assert.equal(queryText.includes(`坡度 ${expectedSlope}°`), true);
    const h0AfterQuery = await snapshot(browser);
    assert.equal(h0AfterQuery.current, "H+8");
    assert.equal(h0AfterQuery.bodyText.includes("PRIVATE_ORDER"), false);
    const workbench = await browser.evaluate<string[]>(`(() => {
      const get=id=>document.getElementById(id);
      const history=get('mode').innerText;
      get('latest').click();
      get('journal-toggle').click();
      get('phases').children[1].click();
      const log=get('journal');
      const jumped=!log.hidden&&log.querySelector('.contents').scrollTop>0;
      get('roster').click();const search=get('find-unit');search.value='3 AD';search.dispatchEvent(new Event('input'));
      const ids=Array.from(get('state-list').querySelectorAll('button:not([hidden])'),b=>b.dataset.id);
      window.dispatchEvent(new CustomEvent('campaign:locate',{detail:{hour:8,nodeId:'blue-command'}}));
      const detail=get('detail').innerText;
      get('command-toggle').click();get('command').querySelector('[data-id="blue-command"]').click();
      return [history,get('mode').innerText,String(jumped),ids.join(','),String(detail===get('detail').innerText),detail];
    })()`);
    assert.deepEqual(workbench.slice(0, 5), ["历史复盘 · H+0", "当前战局", "true", "blue-3ad", "true"]);
    assert.match(workbench[5]!, /蓝方战役总指挥部[\s\S]*DM 已确认/);
    const battleRadii = await browser.evaluate<string[]>(`(() => {
      const buttons=document.querySelectorAll('#journal .battle button');
      const map=document.getElementById('map');
      const radii=()=>map.dataset.radiusKm?.split(',').sort().join(',')??'none';
      buttons[0].click();const first=radii();
      buttons[1].click();const second=radii();
      const toggle=document.getElementById('units');toggle.click();const hidden=radii();toggle.click();
      return [first,second,hidden,radii()];
    })()`);
    assert.deepEqual(battleRadii, ["10,18", "16,20", "none", "16,20"]);
    const records = await browser.evaluate<string[]>(`(() => {
      const get=id=>document.getElementById(id);
      get('journal').querySelectorAll('.battle button')[1].click();
      const position=get('terrain-query').innerText;
      get('state-list').querySelector('[data-id="blue-central-hq"]').click();
      get('detail').querySelectorAll('.decision')[1].click();
      return [position,get('detail').innerText,String(get('journal').querySelectorAll('.battle .comparison').length),get('map').dataset.radiusKm??'none'];
    })()`);
    assert.match(records[0]!, /赫尔姆施泰特东北/);
    assert.match(records[1]!, /组织迟滞防御/);
    assert.doesNotMatch(records[1]!, /调整部署/);
    assert.deepEqual(records.slice(2), ["8", "none"]);
    await browser.evaluate(
      `document.querySelector('#state-list [data-id="blue-11acr"]').click();document.querySelector('#detail .open-formation').click()`,
    );
    await browser.waitFor(`document.querySelector('#formation .attributes')?.dataset.nodeId==='blue-11acr'`);
    assert.deepEqual(
      await browser.evaluate(
        `Array.from(document.querySelectorAll('#formation .orbat-node'),n=>n.dataset.nodeId)`,
      ),
      ["blue-11acr"],
    );
    const personnel = `document.querySelector('#formation [data-section="direct"] [data-personnel-total]')?.dataset.personnelTotal`;
    assert.equal(await browser.evaluate(personnel), "134");
    await browser.evaluate(`document.querySelector('#latest').click()`);
    await browser.waitFor(`${personnel}==='126'`);
    await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').click()`);
    assert.equal(
      await browser.evaluate(
        `document.querySelector('#formation').hidden && document.querySelector('#map').dataset.radiusKm==='18'`,
      ),
      true,
    );
    await browser.evaluate(`document.querySelector('#formation-toggle').click()`);
    assert.equal(await browser.evaluate(`document.querySelectorAll('#formation tbody tr').length`), Object.keys(scenario.openingState.units).length);
    assert.equal(await browser.evaluate(`document.querySelectorAll('#formation .orbat-node').length`), 0);
    await browser.evaluate(`document.querySelector('#formation [data-id="blue-central-hq"] button').click()`);
    await browser.waitFor(`document.querySelector('#formation .attributes').dataset.nodeId==='blue-central-hq'`);
    assert.deepEqual(
      await browser.evaluate(
        `Array.from(document.querySelectorAll('#formation .orbat-node'),n=>n.dataset.nodeId).sort()`,
      ),
      ["blue-11acr", "blue-3ad", "blue-central-hq"],
    );
    await browser.evaluate(`document.querySelector('#formation [data-mode="table"]').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('#formation [data-mode="sample"], a[href="/legacy"]') === null`), true);
    await browser.evaluate(`document.querySelector('#formation [data-id="blue-3ad"] button').click()`);
    await browser.waitFor(`document.querySelector('#formation .attributes')?.dataset.nodeId==='blue-3ad'`);
    await browser.evaluate(`document.querySelector('#formation button[data-action="locate"]').click()`);
    await browser.waitFor(`document.querySelector('#formation').hidden`);
    // 页面只发本地请求，浏览器阅读前后存档不变。
    assert.deepEqual(listFilesRecursive(saveDir), beforeFiles);
    assert.deepEqual(hashFiles(saveDir), beforeHash);
  } finally {
    await browser.close();
  }
});
