import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type {
  LogRecord,
  LogSink,
  LogWriteResult,
} from "../src/logging/types.js";

export class MemorySink implements LogSink {
  records: LogRecord[] = [];
  failEvents = new Set<string>();
  failAll = false;
  write(record: LogRecord): LogWriteResult {
    if (this.failAll || this.failEvents.has(record.event)) {
      return { ok: false, errorCode: "LOG_WRITE_FAILED" };
    }
    this.records.push(structuredClone(record));
    return { ok: true };
  }
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `dash-${prefix}-`));
}

export function readLogLines(path: string): LogRecord[] {
  const text = readFileSync(path, "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as LogRecord);
}

export function listFilesRecursive(dir: string, base = dir): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...listFilesRecursive(full, base));
    } else if (entry.isFile()) {
      result.push(full.slice(base.length + 1).split("\\").join("/"));
    }
  }
  return result.sort();
}

export function hashFiles(dir: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const relative of listFilesRecursive(dir)) {
    const full = join(dir, relative);
    result[relative] = createHash("sha256")
      .update(readFileSync(full))
      .digest("hex");
  }
  return result;
}

export function dirBytes(dir: string): number {
  return listFilesRecursive(dir).reduce(
    (sum, relative) => sum + statSync(join(dir, relative)).size,
    0,
  );
}
