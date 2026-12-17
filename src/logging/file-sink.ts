import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import type { LogRecord, LogSink, LogWriteResult } from "./types.js";

export interface RotatingFileSinkOptions {
  dir: string;
  baseName?: string;
  /** 单条记录的最大 UTF-8 字节数（含换行）。 */
  maxRecordBytes?: number;
  /** 单个日志文件的最大字节数。 */
  maxFileBytes?: number;
  /** 保留文件总数，含当前文件。 */
  maxFiles?: number;
}

const DEFAULT_MAX_RECORD_BYTES = 4096;
const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;
const DEFAULT_MAX_FILES = 3;
const MIN_RECORD_BYTES = 120;

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function clipUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) {
    return "";
  }
  if (byteLength(text) <= maxBytes) {
    return text;
  }
  const suffix = "…";
  const suffixBytes = byteLength(suffix);
  if (maxBytes < suffixBytes) {
    return "";
  }
  let used = 0;
  let out = "";
  for (const char of text) {
    const size = byteLength(char);
    if (used + size + suffixBytes > maxBytes) {
      break;
    }
    out += char;
    used += size;
  }
  return `${out}${suffix}`;
}

function optionalSuffix(record: LogRecord): Record<string, string | number> {
  const extra: Record<string, string | number> = {};
  if (record.campaignId) extra.campaignId = clipUtf8(record.campaignId, 32);
  if (record.gameHour !== undefined) extra.gameHour = record.gameHour;
  if (record.trialId) extra.trialId = clipUtf8(record.trialId, 32);
  if (record.phase) extra.phase = clipUtf8(record.phase, 16);
  if (record.durationMs !== undefined) extra.durationMs = record.durationMs;
  if (record.errorCode) extra.errorCode = record.errorCode;
  return extra;
}

export function fitRecordLine(record: LogRecord, maxRecordBytes: number): string {
  const original = `${JSON.stringify(record)}\n`;
  if (byteLength(original) <= maxRecordBytes) {
    return original;
  }

  const build = (event: string, operation: string, messageBytes: number): string => {
    const compact: LogRecord = {
      ts: record.ts,
      level: record.level,
      event,
      operation,
      result: record.result,
      ...optionalSuffix(record),
      truncated: true,
    };
    if (messageBytes > 0 && record.message) {
      const clipped = clipUtf8(record.message, messageBytes);
      if (clipped) {
        compact.message = clipped;
      }
    }
    return `${JSON.stringify(compact)}\n`;
  };

  for (const shrink of [1, 0.75, 0.5]) {
    const event = clipUtf8(record.event, Math.max(4, Math.floor(32 * shrink)));
    const operation = clipUtf8(record.operation, Math.max(4, Math.floor(16 * shrink)));
    let low = 0;
    let high = byteLength(record.message ?? "");
    let best = build(event, operation, 0);
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = build(event, operation, mid);
      if (byteLength(candidate) <= maxRecordBytes) {
        best = candidate;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (byteLength(best) <= maxRecordBytes) {
      return best;
    }
  }

  const fallback: LogRecord = {
    ts: record.ts,
    level: record.level,
    event: clipUtf8(record.event, 4),
    operation: clipUtf8(record.operation, 4),
    result: record.result,
    truncated: true,
  };
  const line = `${JSON.stringify(fallback)}\n`;
  if (byteLength(line) > maxRecordBytes) {
    throw new Error("maxRecordBytes is too small for a minimal JSON log record");
  }
  return line;
}

export class RotatingFileSink implements LogSink {
  readonly dir: string;
  readonly baseName: string;
  readonly maxRecordBytes: number;
  readonly maxFileBytes: number;
  readonly maxFiles: number;
  private lastError: string | undefined;

  constructor(options: RotatingFileSinkOptions) {
    this.dir = options.dir;
    this.baseName = options.baseName ?? "diagnostics";
    this.maxRecordBytes = options.maxRecordBytes ?? DEFAULT_MAX_RECORD_BYTES;
    this.maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    this.maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

    if (!Number.isInteger(this.maxFiles) || this.maxFiles < 1) {
      throw new Error("maxFiles must be a positive integer");
    }
    if (!Number.isInteger(this.maxRecordBytes) || this.maxRecordBytes < MIN_RECORD_BYTES) {
      throw new Error(`maxRecordBytes must be an integer >= ${MIN_RECORD_BYTES}`);
    }
    if (!Number.isInteger(this.maxFileBytes) || this.maxFileBytes < this.maxRecordBytes) {
      throw new Error("maxFileBytes must be an integer >= maxRecordBytes");
    }
    mkdirSync(this.dir, { recursive: true });
  }

  get currentPath(): string {
    return join(this.dir, `${this.baseName}.log`);
  }

  get lastFailure(): string | undefined {
    return this.lastError;
  }

  write(record: LogRecord): LogWriteResult {
    try {
      mkdirSync(this.dir, { recursive: true });
      const line = fitRecordLine(record, this.maxRecordBytes);
      const lineBytes = byteLength(line);
      if (lineBytes > this.maxFileBytes) {
        throw new Error("record exceeds maxFileBytes");
      }
      const currentSize = existsSync(this.currentPath)
        ? statSync(this.currentPath).size
        : 0;
      if (currentSize > 0 && currentSize + lineBytes > this.maxFileBytes) {
        this.rotate();
      }
      appendFileSync(this.currentPath, line, "utf8");
      this.lastError = undefined;
      return { ok: true };
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : "write failed";
      return { ok: false, errorCode: "LOG_WRITE_FAILED" };
    }
  }

  listFiles(): string[] {
    const names: string[] = [];
    if (existsSync(this.currentPath)) {
      names.push(this.currentPath);
    }
    for (let index = 1; index < this.maxFiles; index += 1) {
      const path = `${this.currentPath}.${index}`;
      if (existsSync(path)) {
        names.push(path);
      }
    }
    return names;
  }

  private rotate(): void {
    if (this.maxFiles === 1) {
      if (existsSync(this.currentPath)) {
        unlinkSync(this.currentPath);
      }
      return;
    }
    const oldest = `${this.currentPath}.${this.maxFiles - 1}`;
    if (existsSync(oldest)) {
      unlinkSync(oldest);
    }
    for (let index = this.maxFiles - 2; index >= 1; index -= 1) {
      const source = `${this.currentPath}.${index}`;
      const target = `${this.currentPath}.${index + 1}`;
      if (existsSync(source)) {
        renameSync(source, target);
      }
    }
    if (existsSync(this.currentPath)) {
      renameSync(this.currentPath, `${this.currentPath}.1`);
    }
  }
}
