import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export interface BrowserSession {
  executable: string;
  evaluate<T>(expression: string): Promise<T>;
  waitFor(expression: string, timeoutMs?: number): Promise<void>;
  drag(x: number, y: number, dx: number, dy: number): Promise<void>;
  viewport(width: number, height: number): Promise<void>;
  screenshot(): Promise<Buffer>;
  key(key: string): Promise<void>;
  getExceptions(): string[];
  close(): Promise<void>;
}

export function findChromium(): string | null {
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function launchChromium(
  executable = findChromium(),
): Promise<BrowserSession> {
  if (!executable) {
    throw new Error("Chromium executable not found");
  }
  const port = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), "dash-chromium-"));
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
  try {
    return await connectBrowser(child, port, executable, profileDir);
  } catch (error) {
    child.kill('SIGKILL');
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

async function connectBrowser(child: ChildProcess, port: number, executable: string, profileDir: string): Promise<BrowserSession> {
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-1000);
  });
  let exited = false;
  child.once('error', () => { exited = true; });
  child.once("exit", () => {
    exited = true;
  });

  const base = `http://127.0.0.1:${port}`;
  let targets: Array<{ type: string; webSocketDebuggerUrl?: string }> = [];
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (exited) {
      throw new Error(`Chromium exited early: ${stderr.slice(-400)}`);
    }
    try {
      const response = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(500) });
      if (response.ok) {
        targets = (await response.json()) as typeof targets;
        if (targets.some((target) => target.type === "page" && target.webSocketDebuggerUrl)) {
          ready = true;
          break;
        }
      }
    } catch {
      // 继续等待调试端口。
    }
    await sleep(100);
  }
  if (!ready) {
    throw new Error(`Chromium DevTools did not start: ${stderr.slice(-400)}`);
  }
  const target = targets.find(
    (item) => item.type === "page" && item.webSocketDebuggerUrl,
  );
  if (!target?.webSocketDebuggerUrl) {
    throw new Error("Chromium page target missing");
  }
  const exceptions: string[] = [];
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chromium WebSocket timeout')), 5000);
    socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener(
      "error",
      () => { clearTimeout(timer); reject(new Error('Chromium WebSocket failed')); },
      { once: true },
    );
  });
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  socket.addEventListener("message", (event: MessageEvent) => {
    const text =
      typeof event.data === "string"
        ? event.data
        : Buffer.from(event.data as ArrayBuffer).toString("utf8");
    const message = JSON.parse(text) as {
      id?: number;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: { message: string };
    };
    if (!message.id && message.method === "Runtime.exceptionThrown") {
      const details = (message.params as { exceptionDetails?: { text?: string } } | undefined)
        ?.exceptionDetails;
      exceptions.push(details?.text ?? "Runtime.exceptionThrown");
      return;
    }
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id)!;
      pending.delete(message.id);
      if (message.error) {
        item.reject(new Error(message.error.message));
      } else {
        item.resolve(message.result);
      }
    }
  });
  socket.addEventListener('close', () => {
    for (const request of pending.values()) request.reject(new Error('Chromium disconnected'));
    pending.clear();
  });
  const send = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chromium command timed out: ${method}`));
      }, 12000);
      pending.set(id, {
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Page.enable");
  await send("Runtime.enable");
  const evaluate = async <T>(expression: string): Promise<T> => {
    const response = (await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as {
      exceptionDetails?: { text: string };
      result?: { value: T };
    };
    if (response.exceptionDetails) {
      throw new Error(`Browser evaluate failed: ${response.exceptionDetails.text}`);
    }
    return response.result?.value as T;
  };
  const waitFor = async (expression: string, timeoutMs = 8000): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await evaluate<boolean>(expression)) return;
      } catch {
        // 页面尚未就绪。
      }
      await sleep(50);
    }
    throw new Error(`Timed out waiting for browser condition: ${expression}`);
  };
  return {
    executable,
    evaluate,
    waitFor,
    async drag(x, y, dx, dy) {
      const mouse = (type: string, fraction: number) => send('Input.dispatchMouseEvent', {
        type, x: x + dx * fraction, y: y + dy * fraction, button: 'left', clickCount: 1,
        buttons: type === 'mouseReleased' ? 0 : 1,
      });
      await mouse('mousePressed', 0);
      for (let step = 1; step <= 8; step++) await mouse('mouseMoved', step / 8);
      await mouse('mouseReleased', 1);
    },
    async viewport(width, height) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    },
    async screenshot() {
      const capture = await send('Page.captureScreenshot', { format: 'png' }) as { data: string };
      return Buffer.from(capture.data, 'base64');
    },
    async key(key) {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key });
    },
    getExceptions: () => [...exceptions],
    close: async () => {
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
    },
  };
}
