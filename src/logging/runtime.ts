import { resolve } from 'node:path';
import { Logger } from './logger.js';
import { RotatingFileSink } from './file-sink.js';
import type { LogRecord, LogSink, LogWriteResult } from './types.js';

const polls = new Set([
  'runtime.chat_history',
  'runtime.chat_channels',
  'runtime.chat_read',
  'runtime.activity_status',
  'runtime.round_status',
  'runtime.communication_inbox',
]);

/** 首次查询立即写入。只合并同一窗口内快速成功的重复查询。 */
export class QuerySummarySink implements LogSink {
  private pending = new Map<string, LogRecord>();
  private timer?: NodeJS.Timeout;
  constructor(
    private target: LogSink,
    private windowMs = 5000,
    private failure: () => void = () => {},
  ) {}

  write(record: LogRecord): LogWriteResult {
    if (
      !polls.has(record.event) ||
      record.level !== 'info' ||
      record.result !== 'ok' ||
      record.errorCode ||
      (record.durationMs ?? Infinity) >= 500
    )
      return this.target.write(record);
    const key = JSON.stringify([record.campaignId, record.gameHour, record.event, record.phase, record.branchId]);
    const prior = this.pending.get(key);
    if (prior) {
      prior.ts = record.ts;
      prior.repetitions = (prior.repetitions ?? 0) + 1;
      prior.durationMs = (prior.durationMs ?? 0) + (record.durationMs ?? 0);
      return { ok: true };
    }
    const result = this.target.write(record);
    if (!result.ok) return result;
    if (this.pending.size >= 256) this.flush();
    const { ts, level, event, operation, campaignId, gameHour, phase, branchId } = record;
    this.pending.set(key, { ts, level, event, operation, campaignId, gameHour, phase, branchId, result: 'ok' });
    this.timer ??= setTimeout(() => this.flush(), this.windowMs).unref();
    return result;
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const record of this.pending.values()) {
      if (!record.repetitions) continue;
      try {
        if (!this.target.write(record).ok) this.failure();
      } catch {
        this.failure();
      }
    }
    this.pending.clear();
  }
}

export function runtimeLogger(dir: string, baseName: string) {
  const directory = resolve(dir);
  let warned = false;
  const failure = () => {
    if (!warned) {
      warned = true;
      process.stderr.write('LOG_WRITE_FAILED：运行日志写入失败，请检查诊断目录。\n');
    }
  };
  const sink = new QuerySummarySink(new RotatingFileSink({ dir: directory, baseName }), 5000, failure);
  process.once('beforeExit', () => sink.flush());
  return new Logger({ sink, directory, debug: process.env.DASHTOFULDA_LOG_DEBUG === '1', onFailure: failure });
}
