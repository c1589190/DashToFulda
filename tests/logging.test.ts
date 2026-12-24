import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  Logger,
  RotatingFileSink,
  redactText,
  type LogRecord,
} from "../src/logging/index.js";
import {
  MemorySink,
  hashFiles,
  makeTempDir,
  readLogLines,
} from "./helpers.js";

test('任务用量只记录有效数值，区分未知和零，拒绝任意状态文本', () => {
  const sink = new MemorySink();
  const logger = new Logger({sink, debug:true});
  for (const level of ['debug','info','warn','error'] as const) {
    logger.emit(level, 'agent.request', {usageTokens:0, usageKnown:false, attempt:-1, formalState:'PRIVATE_ORDER' as never});
    const r = sink.records.at(-1)!;
    assert.equal(r.usageKnown,false);
    assert.equal(r.usageTokens,undefined);
    assert.equal(r.attempt,undefined);
    assert.ok(!JSON.stringify(r).includes('PRIVATE_ORDER'));
  }
  logger.info('agent.request',{usageTokens:0,usageKnown:true,attempt:1});
  assert.equal(sink.records.at(-1)?.usageTokens,0);
  logger.info('commit.committed'); logger.info('commit.duplicate'); logger.warn('commit.interrupted');
  assert.deepEqual(sink.records.slice(-3).map(r=>r.formalState),['changed','unchanged','unknown']);
});

test("1.2 统一日志白名单保护各级别敏感数据与异常输出", () => {
  const sink = new MemorySink();
  const logger = new Logger({
    sink,
    level: "debug",
    debug: true,
    now: () => "2026-01-01T00:00:00.000Z",
  });
  const secrets = [
    "PRIVATE_ORDER_SECRET_TEXT",
    "CREDENTIAL_TOKEN_XYZ",
    "MODEL_RAW_CONVERSATION_TEXT",
    "FULL_BOARD_CELL_TEXT",
    "privateGuidanceSecret",
  ];
  for (const level of ["debug", "info", "warn", "error"] as const) {
    logger.emit(level, "test.event", {
      operation: "test",
      result: "ok",
      campaignId: "campaign-1",
      gameHour: 4,
      trialId: "trial-1",
      phase: "3A",
      durationMs: 12.6,
      counts: { units: 3, status: "ok" },
      errorCode: "SOME_ERROR",
      message: `私令：${secrets[0]} token=abc123 credential: ${secrets[1]} 模型对话 ${secrets[2]} 完整盘面 ${secrets[3]}`,
      debug: { unitId: "unit-1", shareId: "share-1", orderText: secrets[0] },
      ...({
        orderText: secrets[0],
        credential: secrets[1],
        modelConversation: secrets[2],
        board: { allCells: secrets[3] },
        guidance: secrets[4],
      } as Record<string, unknown>),
    });
  }
  assert.equal(sink.records.length, 4);
  assert.deepEqual(
    sink.records.map((record) => record.level),
    ["debug", "info", "warn", "error"],
  );
  const serialized = JSON.stringify(sink.records);
  for (const secret of secrets) {
    assert.equal(serialized.includes(secret), false, `泄露了 ${secret}`);
  }
  const record = sink.records[0]!;
  assert.equal(record.ts, "2026-01-01T00:00:00.000Z");
  assert.equal(record.campaignId, "campaign-1");
  assert.equal(record.gameHour, 4);
  assert.equal(record.trialId, "trial-1");
  assert.equal(record.phase, "3A");
  assert.equal(record.durationMs, 13);
  assert.equal(record.debug?.unitId, "unit-1");
  assert.equal(
    Object.prototype.hasOwnProperty.call(record.debug ?? {}, "orderText"),
    false,
  );
  assert.match(record.message ?? "", /REDACTED|\[/);
  assert.equal(sink.records.every((item) => item.ts.length > 0), true);
  assert.equal(JSON.stringify(sink.records).includes("\"orderText\""), false);

  const noDebugSink = new MemorySink();
  const noDebugLogger = new Logger({ sink: noDebugSink, level: "info" });
  noDebugLogger.debugEvent("test.debug_hidden", { operation: "test" });
  noDebugLogger.info("test.info", {
    operation: "test",
    debug: { unitId: "u1" },
  });
  assert.equal(noDebugSink.records.length, 1);
  assert.equal(noDebugSink.records[0]!.debug, undefined);
});

test("1.2 日志写入异常只单独报告，不抛出中断正式流程", () => {
  const sink = new MemorySink();
  sink.failAll = true;
  const failures: string[] = [];
  const logger = new Logger({
    sink,
    level: "info",
    onFailure: (failure) => failures.push(failure.errorCode),
  });
  const result = logger.info("commit.committed", {
    operation: "commit",
    result: "ok",
  });
  assert.deepEqual(result, { ok: false, errorCode: "LOG_WRITE_FAILED" });
  assert.deepEqual(failures, ["LOG_WRITE_FAILED"]);

  const redacted = redactText("Bearer abc.def.ghi 密钥 credential=secret-value");
  assert.equal(redacted.includes("abc.def.ghi"), false);
  assert.equal(redacted.includes("secret-value"), false);
});

test("1.3 超长中文记录缩减、单文件限制、轮转与保留份数", () => {
  const dir = makeTempDir("logging-rotate");
  const logDir = join(dir, "logs");
  const savesDir = join(dir, "saves");
  const archiveFile = join(savesDir, "opening.json");
  const sink = new RotatingFileSink({
    dir: logDir,
    baseName: "diag",
    maxRecordBytes: 512,
    maxFileBytes: 1400,
    maxFiles: 3,
  });
  const logger = new Logger({
    sink,
    level: "info",
    now: () => new Date().toISOString(),
  });
  assert.equal(existsSync(savesDir), false);
  // 存档目录独立于日志目录，日志清理不影响存档。
  mkdirSync(savesDir, { recursive: true });
  writeFileSync(archiveFile, '{"version":1}\n');
  const beforeHash = hashFiles(savesDir);

  const longChinese = "中文超长记录".repeat(500);
  const recordsWritten = 25;
  for (let i = 0; i < recordsWritten; i += 1) {
    logger.info("diag.long_record", {
      operation: "test",
      result: "ok",
      campaignId: "campaign-rotate",
      gameHour: i,
      trialId: `trial-${i}`,
      phase: "3B",
      durationMs: i,
      counts: { seq: i, units: 3 },
      message: `${longChinese} #${i}`,
      errorCode: "SOME_CODE",
    });
  }
  const files = sink.listFiles();
  assert.equal(files.length <= 3, true);
  assert.equal(files.length >= 1, true);
  for (const file of files) {
    const size = statSync(file).size;
    assert.equal(size <= 1400, true, `${file} 大小 ${size} 超过限制`);
  }
  const allRecords: LogRecord[] = [];
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    for (const line of raw.split("\n")) {
      if (!line) continue;
      assert.equal(Buffer.byteLength(`${line}\n`, "utf8") <= 512, true);
      const parsed = JSON.parse(line) as LogRecord;
      assert.equal(typeof parsed.ts, "string");
      assert.equal(typeof parsed.event, "string");
      assert.equal(typeof parsed.level, "string");
      allRecords.push(parsed);
    }
  }
  assert.equal(allRecords.length > 0, true);
  assert.equal(allRecords.every((item) => item.truncated === true), true);
  // 保留容量有限的轮转丢弃最早记录，但仍保留最新记录并可解析。
  assert.equal(allRecords.some((item) => item.trialId === `trial-${recordsWritten - 1}`), true);
  assert.equal(allRecords.some((item) => item.trialId === "trial-0"), false);
  assert.deepEqual(hashFiles(savesDir), beforeHash);
  assert.equal(readFileSync(archiveFile, "utf8"), '{"version":1}\n');

  const singleSink = new RotatingFileSink({
    dir: join(dir, "single"),
    baseName: "one",
    maxRecordBytes: 300,
    maxFileBytes: 600,
    maxFiles: 1,
  });
  for (let i = 0; i < 5; i += 1) {
    singleSink.write({
      ts: "2026-01-01T00:00:00.000Z",
      level: "info",
      event: "x",
      operation: "test",
      result: "ok",
      message: longChinese,
    });
  }
  assert.equal(singleSink.listFiles().length, 1);
  assert.equal(statSync(singleSink.currentPath).size <= 600, true);
  assert.doesNotThrow(() =>
    readLogLines(singleSink.currentPath).forEach((record) => {
      assert.equal(record.truncated, true);
    }),
  );
});
