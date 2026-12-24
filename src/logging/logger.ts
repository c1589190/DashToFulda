import { buildLogRecord } from "./record.js";
import type {
  LogFields,
  LogLevel,
  LogRecord,
  LogSink,
  LogWriteResult,
  LoggerOptions,
} from "./types.js";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export class Logger {
  private readonly sink: LogSink;
  private readonly threshold: number;
  private readonly debugEnabled: boolean;
  private readonly now: () => string;
  private readonly onFailure?: (failure: { errorCode: string; event: string }) => void;

  readonly directory?: string;

  constructor(options: LoggerOptions) {
    this.directory = options.directory;
    this.sink = options.sink;
    this.debugEnabled = options.debug ?? options.level === "debug";
    this.threshold = this.debugEnabled ? LEVEL_ORDER.debug : LEVEL_ORDER[options.level ?? "info"];
    this.now = options.now ?? (() => new Date().toISOString());
    this.onFailure = options.onFailure;
  }

  get debug(): boolean {
    return this.debugEnabled;
  }

  emit(level: LogLevel, event: string, fields: LogFields = {}): LogWriteResult {
    if (LEVEL_ORDER[level] < this.threshold) {
      return { ok: true };
    }
    try {
      const record = buildLogRecord(level, event, fields, {
        now: this.now(),
        debugEnabled: this.debugEnabled,
      });
      const result = this.sink.write(record);
      if (!result.ok) {
        this.reportFailure(event);
        return { ok: false, errorCode: "LOG_WRITE_FAILED" };
      }
      return { ok: true };
    } catch {
      this.reportFailure(event);
      return { ok: false, errorCode: "LOG_WRITE_FAILED" };
    }
  }

  debugEvent(event: string, fields: LogFields = {}): LogWriteResult {
    return this.emit("debug", event, fields);
  }

  info(event: string, fields: LogFields = {}): LogWriteResult {
    return this.emit("info", event, fields);
  }

  warn(event: string, fields: LogFields = {}): LogWriteResult {
    return this.emit("warn", event, fields);
  }

  error(event: string, fields: LogFields = {}): LogWriteResult {
    return this.emit("error", event, fields);
  }

  private reportFailure(event: string): void {
    try {
      this.onFailure?.({ errorCode: "LOG_WRITE_FAILED", event });
    } catch {
      // 诊断报告自身失败也不能中断正式流程。
    }
  }
}

export function serializeLogRecord(record: LogRecord): string {
  return JSON.stringify(record);
}
