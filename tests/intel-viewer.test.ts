import test from "node:test";
import assert from "node:assert/strict";
import { publishScenarioRecon, executeScenarioRound } from "../src/campaign/service.js";
import { initializeStore } from "../src/storage/campaign-store.js";
import { listenViewerServer } from "../src/viewer/server.js";
import { hashFiles, makeTempDir } from "./helpers.js";
import { findChromium, launchChromium } from "./browser-helpers.js";
import { scenario, buildRound, reconReferee, activeSubmission, baseTaskFields } from "./recon-service-helpers.js";

function fixture() {
  const s = scenario();
  const saveDir = makeTempDir("intel-view");
  initializeStore(saveDir, s.openingState);
  const task = activeSubmission("red:fulda", "patrol", baseTaskFields());
  const round = buildRound(
    s.rounds[0]!,
    s.openingState,
    [task],
    reconReferee(0, [
      {
        requestId: "patrol",
        status: "completed",
        coverage: [{ kind: "point", point: { lon: 9.93, lat: 50.58 } }],
        observations: [
          {
            observationId: "obs",
            outcome: "identified",
            identification: "full",
            observedAtHour: 1,
            intelUnitId: "C-7",
            reportId: "r-7",
            description: "观察到车辆",
            designation: "某装骑团",
            movement: "向北",
            estimatedPosition: { lon: 9.93, lat: 50.58, errorRadiusKm: 1 },
            targetUnitIds: ["blue-11acr"],
            privateNote: "PRIVATE_OBS",
            recipients: [
              { seat: "red:fulda", availableAtHour: 1 },
              { seat: "red:hq", availableAtHour: 3 },
            ],
          },
        ],
      },
    ]),
  );
  publishScenarioRecon({ saveDir, round });
  return { saveDir, round };
}

test("情报接口仅投影指定已发布节点和视角，保留轮中侦察与轮末转报", async () => {
  const { saveDir, round } = fixture();
  const server = await listenViewerServer({ saveDir, port: 0 });
  const query = (node: string, view: string) => fetch(`${server.url}api/intelligence?node=${node}&view=${view}`);
  try {
    const before = hashFiles(saveDir);
    assert.equal((await query("0-recon", "invalid")).status, 404);
    assert.equal((await query("2", "gm")).status, 404);
    const gm = await (await query("0-recon", "gm")).json();
    assert.deepEqual(gm.links[0].targetUnitIds, ["blue-11acr"]);
    assert.equal(gm.tasks[0].coveredFraction, 1);
    assert.equal(JSON.stringify(gm).includes("PRIVATE_OBS"), false);
    const red = await (await query("0-recon", "red:fulda")).json();
    assert.equal(red.contacts[0].designation, "某装骑团");
    assert.equal(red.links, undefined);
    assert.doesNotMatch(JSON.stringify(red), /blue-11acr|PRIVATE_OBS/);
    for (const [node, view] of [
      ["0", "gm"],
      ["0-recon", "red:hq"],
      ["0-recon", "blue"],
    ] as const) {
      const body = await (await query(node, view)).json();
      assert.deepEqual(body.contacts, []);
    }
    assert.deepEqual(hashFiles(saveDir), before);
    delete round.recon;
    executeScenarioRound({ saveDir, round });
    const hq = await (await query("4", "red:hq")).json();
    assert.equal(hq.contacts[0].id, "C-7");
    assert.equal(hq.contacts[0].stale, true);
    assert.equal((await (await query("0-recon", "red:hq")).json()).contacts.length, 0);
  } finally {
    await server.close();
  }
});

test("GM 在浏览器切换节点、修订、预览和撤销，草稿与正式存档隔离", async (t) => {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") return t.skip("缺少浏览器");
  const { saveDir } = fixture();
  const before = hashFiles(saveDir);
  const running = await listenViewerServer({ saveDir, port: 0 });
  t.after(() => running.close());
  const browser = await launchChromium(executable);
  const click = (selector: string) => browser.evaluate(`document.querySelector('${selector}').click()`);
  const change = async (id: string, value: string) => {
    await browser.evaluate(
      `{const field=document.getElementById('${id}');field.value='${value}';field.dispatchEvent(new Event('change'));}`,
    );
    await browser.waitFor(`!document.querySelector('#intel').classList.contains('i-loading')`);
  };
  try {
    await browser.evaluate(`location.href=${JSON.stringify(running.url)}`);
    await browser.waitFor(`document.querySelector('#timeline button')`);
    await click("#intel-toggle");
    await browser.waitFor(`document.querySelectorAll('#i-node option').length===2`);
    await change("i-node", "0-recon");
    await click(".i-row");
    assert.match(await browser.evaluate<string>(`document.querySelector('#i-detail').innerText`), /L4/);
    await click("#i-detail button");
    await browser.evaluate(`document.querySelector('#i-edit textarea').value='GM ONLY'`);
    await click("#i-edit button.active");
    await browser.waitFor(`document.querySelector('#i-detail').innerText.includes('GM ONLY')`);
    await change("i-view", "red:hq");
    assert.equal(await browser.evaluate(`document.querySelectorAll('.i-row').length`), 0);
    assert.equal(await browser.evaluate(`document.querySelector('#i-map').dataset.contacts`), "0");
    await change("i-view", "red:fulda");
    await click(".i-row");
    const text = await browser.evaluate<string>(`document.querySelector('#intel').innerText`);
    assert.doesNotMatch(text, /GM ONLY|裁判关联|PRIVATE_OBS/);
    assert.match(text, /观察到车辆/);
    await change("i-view", "gm");
    await click("#i-undo");
    assert.equal(await browser.evaluate(`document.querySelector('#i-undo').disabled`), true);
    assert.deepEqual(browser.getExceptions(), []);
    assert.deepEqual(hashFiles(saveDir), before);
  } finally {
    await browser.close();
  }
});
