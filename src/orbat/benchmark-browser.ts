import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";

export interface BrowserBenchmarkResult {
  chromium: string;
  chromiumVersion: string | null;
  initialRenderMs: number;
  viewBuildToInteractiveMs: number;
  allExpandedNodes: number;
  expandAllMs: number;
  expandToPlatoonMs: number;
  collapseNodeMs: number;
  expandNodeMs: number;
  selectMs: number;
  focusMs: number;
  fitMs: number;
  svgExportMs: number;
  averageComponentRenderMs: number;
  renderCount: number;
  exceptions: string[];
}

function findChromium(): string | null {
  const candidates = [
    process.env.CHROMIUM_BIN,
    "/snap/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function getFreePort(): Promise<number> {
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function measureBrowserOrbat(url: string): Promise<BrowserBenchmarkResult> {
  const executable = findChromium();
  if (!executable || typeof WebSocket === "undefined") {
    throw new Error("Chromium 或 WebSocket 不可用");
  }
  let chromiumVersion: string | null = null;
  try {
    chromiumVersion = execFileSync(executable, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    chromiumVersion = null;
  }
  const port = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), "dash-orbat-bench-"));
  const child: ChildProcess = spawn(
    executable,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-extensions",
      "--mute-audio",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const base = `http://127.0.0.1:${port}`;
  let wsUrl: string | undefined;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (exited) throw new Error(`Chromium 提前退出：${stderr.slice(-300)}`);
    try {
      const response = await fetch(`${base}/json/list`);
      if (response.ok) {
        const targets = (await response.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
        wsUrl = targets.find((item) => item.type === "page" && item.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
        if (wsUrl) break;
      }
    } catch {
      // 继续等待调试端口。
    }
    await sleep(100);
  }
  if (!wsUrl) {
    child.kill("SIGKILL");
    rmSync(profileDir, { recursive: true, force: true });
    throw new Error("Chromium DevTools 未就绪");
  }
  const socket = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("Chromium WebSocket 失败")), { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const exceptions: string[] = [];
  socket.addEventListener("message", (event: MessageEvent) => {
    const text = typeof event.data === "string" ? event.data : Buffer.from(event.data as ArrayBuffer).toString("utf8");
    const message = JSON.parse(text) as {
      id?: number;
      method?: string;
      params?: { exceptionDetails?: { text?: string } };
      result?: unknown;
      error?: { message: string };
    };
    if (!message.id && message.method === "Runtime.exceptionThrown") {
      exceptions.push(message.params?.exceptionDetails?.text ?? "Runtime.exceptionThrown");
      return;
    }
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id)!;
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    }
  });
  const send = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Page.enable");
  await send("Runtime.enable");
  const evaluate = async <T>(expression: string): Promise<T> => {
    const response = (await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { exceptionDetails?: { text: string }; result?: { value: T } };
    if (response.exceptionDetails) throw new Error(`Browser evaluate 失败：${response.exceptionDetails.text}`);
    return response.result?.value as T;
  };
  const waitFor = async (expression: string, timeoutMs = 10000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await evaluate<boolean>(expression)) return;
      } catch {
        // 页面尚未就绪。
      }
      await sleep(50);
    }
    throw new Error(`等待浏览器条件超时：${expression}`);
  };
  const started = performance.now();
  try {
    await evaluate(`location.href = ${JSON.stringify(url)}`);
    await waitFor("window.__orbatApp && window.__orbatApp.view && window.__orbatApp.data && window.__orbatApp.lastRender");
    const toInteractive = performance.now() - started;
    const metrics = await evaluate<{
      initialRenderMs: number;
      allExpandedNodes: number;
      expandAllMs: number;
      expandToPlatoonMs: number;
      collapseNodeMs: number;
      expandNodeMs: number;
      selectMs: number;
      focusMs: number;
      fitMs: number;
      svgExportMs: number;
      averageComponentRenderMs: number;
      renderCount: number;
      errors: string[];
    }>(`(() => {
      const app = window.__orbatApp;
      const time = (fn) => { const t0 = performance.now(); const result = fn(); return [performance.now() - t0, result]; };
      const initialRenderMs = app.lastRender?.durationMs ?? 0;
      const [expandAllMs] = time(() => app.view.expandAll());
      const allExpandedNodes = app.view.getState().visibleNodeIds.length;
      const [expandToPlatoonMs] = time(() => app.view.expandToLevel('platoon'));
      const target = 'us-3ad-1bde-1bn-a';
      const [collapseNodeMs] = time(() => app.view.collapseNode(target));
      const [expandNodeMs] = time(() => app.view.expandNode(target));
      const [selectMs] = time(() => app.view.select('us-3ad-1bde-1bn-a-2'));
      const [focusMs] = time(() => app.view.focus('us-3ad-3bde-1bn-a'));
      const [fitMs] = time(() => app.view.fit());
      const [svgExportMs] = time(() => app.view.exportSvg());
      const state = app.view.getState();
      return {
        initialRenderMs,
        allExpandedNodes,
        expandAllMs,
        expandToPlatoonMs,
        collapseNodeMs,
        expandNodeMs,
        selectMs,
        focusMs,
        fitMs,
        svgExportMs,
        averageComponentRenderMs: state.averageRenderMs,
        renderCount: state.renderCount,
        errors: window.__orbatErrors,
      };
    })()`);
    return {
      chromium: executable,
      chromiumVersion,
      initialRenderMs: metrics.initialRenderMs,
      viewBuildToInteractiveMs: toInteractive,
      allExpandedNodes: metrics.allExpandedNodes,
      expandAllMs: metrics.expandAllMs,
      expandToPlatoonMs: metrics.expandToPlatoonMs,
      collapseNodeMs: metrics.collapseNodeMs,
      expandNodeMs: metrics.expandNodeMs,
      selectMs: metrics.selectMs,
      focusMs: metrics.focusMs,
      fitMs: metrics.fitMs,
      svgExportMs: metrics.svgExportMs,
      averageComponentRenderMs: metrics.averageComponentRenderMs,
      renderCount: metrics.renderCount,
      exceptions: [...exceptions, ...metrics.errors],
    };
  } finally {
    try {
      socket.close();
    } catch {
      // ignore
    }
    if (!exited) {
      child.kill("SIGTERM");
      for (let i = 0; i < 20; i += 1) {
        if (exited) break;
        await sleep(50);
      }
      if (!exited) child.kill("SIGKILL");
    }
    rmSync(profileDir, { recursive: true, force: true });
  }
}
