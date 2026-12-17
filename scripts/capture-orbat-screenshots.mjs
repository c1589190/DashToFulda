import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { listenOrbatViewerServer } from "../dist/src/orbat/viewer-server.js";

const outDir = process.env.ORBAT_SCREENSHOT_DIR || "/tmp/DashToFulda-orbat-screenshots";
mkdirSync(outDir, { recursive: true });

function findChromium() {
  const candidates = [process.env.CHROMIUM_BIN, "/snap/bin/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}
function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const executable = findChromium();
if (!executable) throw new Error("未找到 Chromium");
const running = await listenOrbatViewerServer({ assetsDir: join(process.cwd(), "assets"), port: 0 });
const port = await getFreePort();
const profileDir = mkdtempSync(join(tmpdir(), "dash-orbat-shot-"));
const child = spawn(executable, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
  "--disable-sync", "--disable-extensions", "--mute-audio",
  "--window-size=1440,900",
  `--user-data-dir=${profileDir}`,
  `--remote-debugging-port=${port}`,
  "about:blank",
], { stdio: ["ignore", "ignore", "ignore"] });
let wsUrl;
for (let i = 0; i < 100; i += 1) {
  try {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
    wsUrl = list.find((target) => target.type === "page" && target.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
    if (wsUrl) break;
  } catch {}
  await sleep(100);
}
if (!wsUrl) throw new Error("Chromium DevTools 未就绪");
const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const text = typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8");
  const message = JSON.parse(text);
  if (message.id && pending.has(message.id)) {
    const item = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message));
    else item.resolve(message.result);
  }
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const response = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
  return response.result?.value;
};
const waitFor = async (expression, timeoutMs = 10000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(expression)) return;
    } catch {}
    await sleep(50);
  }
  throw new Error(`等待超时：${expression}`);
};
await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await evaluate(`location.href = ${JSON.stringify(running.url)}`);
await waitFor("window.__orbatApp && window.__orbatApp.view && window.__orbatApp.data && document.querySelectorAll('.orbat-node').length > 0");

const shots = [];
async function capture(name) {
  await sleep(120);
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const path = join(outDir, name);
  writeFileSync(path, Buffer.from(result.data, "base64"));
  shots.push(path);
}
// 1. 整师编制图（默认展开至旅级，根节点 + 各旅/师直属单位）。
await evaluate(`(() => { const app = window.__orbatApp; app.view.expandToLevel('brigade'); app.view.fit(); app.view.select(app.data.rootId); })()`);
await capture("01-division-overview.png");
// 2. 展开至旅、营。
await evaluate(`(() => { const app = window.__orbatApp; app.view.expandToLevel('battalion'); app.view.fit(); app.view.select(app.data.rootId); })()`);
await capture("02-expanded-brigade-battalion.png");
// 3. 展开至连、排：聚焦一个坦克连（连部 + 三个坦克排）。
await evaluate(`(() => { const app = window.__orbatApp; app.view.expandToLevel('platoon'); app.view.fit(); app.view.focus('us-3ad-1bde-1bn-a'); })()`);
await capture("03-expanded-company-platoon.png");
// 4. 选中排级节点并显示人员装备详情与标准对照。
await evaluate(`(() => { const app = window.__orbatApp; app.view.focus('us-3ad-1bde-1bn-a-2'); })()`);
await waitFor("document.getElementById('details').dataset.nodeId === 'us-3ad-1bde-1bn-a-2'");
await capture("04-selected-node-details.png");
console.log(JSON.stringify({ outDir, screenshots: shots }, null, 2));
ws.close();
child.kill("SIGTERM");
await running.close();
rmSync(profileDir, { recursive: true, force: true });
