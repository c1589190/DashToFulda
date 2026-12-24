import { constants } from 'node:fs';
import { link, open, readdir, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { digestOf } from '../storage/digest.js';
import { RuntimeError } from '../runtime/errors.js';
import type { LogRecord } from './types.js';

const files = /^(campaign|mcp|demo|demo-continue|sample)\.log(?:\.\d+)?$/;
const levels = new Set(['debug', 'info', 'warn', 'error']);
const operations = new Set(
  'store runtime recon trial sign orders round timeline commit deployment formation combat intel system mobilization reforger'.split(
    ' ',
  ),
);
const results = new Set('started ok completed failed rejected duplicate recovered ignored'.split(' '));
const forbidden = /secret|private|bearer|credential|conversation|password|token|api_key|ordertext|fullboard|prompt/i;
const maxRows = 5000;
const maxArchives = 64;
function invalid(): never {
  throw new RuntimeError('INVALID_RUNTIME_INPUT', '诊断查询参数无效');
}
function integer(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

// 旧日志和归档一律作为外部输入，逐字段重建；绝不复制消息、调试字段或自由文本。
function project(raw: unknown, campaignId: string): LogRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as LogRecord;
  if (
    r.campaignId !== campaignId ||
    !levels.has(r.level) ||
    !operations.has(r.operation) ||
    !results.has(r.result) ||
    typeof r.ts !== 'string' ||
    !Number.isFinite(Date.parse(r.ts)) ||
    typeof r.event !== 'string' ||
    forbidden.test(r.event) ||
    !/^(?:runtime|agent|campaign|recon|trial|round|formation|store|deployment|timeline|orders|commit|command_intent|intel|combat|mobilization|reforger|orbat)\.[a-z0-9_.]{1,64}$/.test(
      r.event,
    )
  )
    return null;
  const row: LogRecord = {
    ts: new Date(r.ts).toISOString(),
    level: r.level,
    event: r.event,
    operation: r.operation,
    result: r.result,
    campaignId,
  };
  if (typeof r.gameHour === 'number' && Number.isFinite(r.gameHour)) row.gameHour = r.gameHour;
  if (
    typeof r.phase === 'string' &&
    /^(?:3[ABC]|summary|complete|validation|lock|recon|orders|air|ground|strike|opening|commit|freeze|publish|review|sign|recovery|movement|replay|correction|activation)$/.test(
      r.phase,
    )
  )
    row.phase = r.phase;
  if (typeof r.trialId === 'string' && /^(?:trial|preview)-H?\d+(?:-[\da-f]{1,32})?$/.test(r.trialId))
    row.trialId = r.trialId;
  if (typeof r.errorCode === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(r.errorCode) && !forbidden.test(r.errorCode))
    row.errorCode = r.errorCode;
  if (['changed', 'unchanged', 'unknown'].includes(r.formalState ?? '')) row.formalState = r.formalState;
  for (const key of ['durationMs', 'repetitions', 'attempt'] as const) if (integer(r[key])) row[key] = r[key];
  if (typeof r.usageKnown === 'boolean') row.usageKnown = r.usageKnown;
  if (r.usageKnown && integer(r.usageTokens)) row.usageTokens = r.usageTokens;
  if (r.truncated === true) row.truncated = true;
  return row;
}

async function storeArchive(path: string, rows: LogRecord[]) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(rows.map((r) => JSON.stringify(r) + '\n').join(''));
      await file.sync();
    } finally {
      await file.close();
    }
    // 仅发布完整文件；并发生成同一份归档时不覆盖已存在的版本。
    try {
      await link(temp, path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  } finally {
    await unlink(temp);
  }
}

export async function diagnosticReport(
  dir: string | undefined,
  campaignId: string,
  q: URLSearchParams,
  mode: 'page' | 'export' | 'archive' = 'page',
) {
  const hour = q.get('hour'),
    from = q.get('from'),
    to = q.get('to');
  if (
    (hour !== null && !/^\d+(?:\.\d+)?$/.test(hour)) ||
    (from && !Number.isFinite(Date.parse(from))) ||
    (to && !Number.isFinite(Date.parse(to))) ||
    (from && to && Date.parse(from) > Date.parse(to))
  )
    invalid();
  const prefix = `archive-${digestOf(campaignId)}-`;
  const archive = q.get('archive');
  if (archive && !/^[a-f0-9]{64}$/.test(archive)) invalid();
  const names = dir ? await readdir(dir, { withFileTypes: true }).catch(() => []) : [];
  const available = names
    .filter((f) => f.isFile() && f.name.startsWith(prefix) && /^[a-f0-9]{64}\.jsonl$/.test(f.name.slice(prefix.length)))
    .map((f) => f.name.slice(prefix.length, -6));
  const selected = names.filter((f) => f.isFile() && (archive ? f.name === `${prefix}${archive}.jsonl` : files.test(f.name)));
  const warnings = new Set<string>();
  const rows: LogRecord[] = [];
  if (!selected.length) warnings.add('NO_SOURCE');
  if (selected.some((f) => /\.log\.\d+$/.test(f.name))) warnings.add('ROTATED');
  const sourceRows: LogRecord[] = [];
  const visited = new Set<string>();
  for (const file of selected) {
    try {
      const handle = await open(join(dir!, file.name), constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat();
        const sourceId = `${stat.dev}:${stat.ino}`;
        if (stat.ino && visited.has(sourceId)) {
          warnings.add('SOURCE_CHANGED');
          continue;
        }
        visited.add(sourceId);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) {
          warnings.add('FILE_LIMIT');
          continue;
        }
        const stream = handle.createReadStream({ autoClose: false });
        const lines = createInterface({ input: stream, crlfDelay: Infinity });
        for await (const line of lines) {
          if (line.length > 65536) {
            warnings.add('INVALID_LINE');
            continue;
          }
          let raw;
          try {
            raw = JSON.parse(line);
          } catch {
            warnings.add('INVALID_LINE');
            continue;
          }
          if (raw?.campaignId !== campaignId) continue;
          const r = project(raw, campaignId);
          if (!r) {
            warnings.add('INVALID_LINE');
            continue;
          }
          if (archive && sourceRows.length <= maxRows) sourceRows.push(r);
          if (
            (hour !== null && r.gameHour !== Number(hour)) ||
            (from && Date.parse(r.ts) < Date.parse(from)) ||
            (to && Date.parse(r.ts) > Date.parse(to))
          )
            continue;
          if (['level', 'operation', 'trialId', 'errorCode'].some((k) => q.get(k) && q.get(k) !== r[k as keyof LogRecord]))
            continue;
          if (r.truncated) warnings.add('TRUNCATED');
          rows.push(r);
          if (rows.length >= maxRows * 2) {
            rows.sort((a, b) => b.ts.localeCompare(a.ts));
            rows.length = maxRows;
            warnings.add('ROW_LIMIT');
          }
        }
        if ((await handle.stat()).size !== stat.size) warnings.add('SOURCE_CHANGED');
      } finally {
        await handle.close();
      }
    } catch {
      warnings.add('SOURCE_UNAVAILABLE');
    }
  }
  rows.sort((a, b) => b.ts.localeCompare(a.ts));
  if (rows.length > maxRows) {
    rows.length = maxRows;
    warnings.add('ROW_LIMIT');
  }
  if (!rows.length) warnings.add('NO_EVIDENCE');
  const id = digestOf(rows);
  if (archive && (digestOf(sourceRows) !== archive || warnings.has('INVALID_LINE') || warnings.has('SOURCE_CHANGED')))
    throw new RuntimeError('ARCHIVE_CHANGED', '归档缺失或内容有变化，请切换至当前日志核对');
  const cursor = q.get('cursor');
  let start = 0;
  if (cursor && mode === 'page') {
    const [snapshot, offset] = cursor.split(':');
    if (snapshot !== id) throw new RuntimeError('VERSION_CONFLICT', '记录已更新，请刷新后重新翻页');
    start = Number(offset);
    if (!integer(start) || start > rows.length) invalid();
  }
  if (mode === 'archive') {
    if (!dir || hour === null || archive || !rows.length || [...q.keys()].some((k) => k !== 'hour')) invalid();
    if (!available.includes(id)) {
      if (available.length >= maxArchives) throw new RuntimeError('ARCHIVE_FULL', '归档已达上限，请先离线转存');
      await storeArchive(join(dir, `${prefix}${id}.jsonl`), rows);
      available.push(id);
    }
  }
  const stats = {
    total: rows.length,
    calls: 0,
    knownTokens: 0,
    unknownUsage: 0,
    failures: 0,
    phases: {} as Record<string, number>,
  };
  for (const r of rows) {
    if (r.event === 'agent.request.started') stats.calls++;
    if (r.event === 'agent.request.completed' || r.event === 'agent.request.failed') {
      if (r.usageTokens === undefined) stats.unknownUsage++;
      else stats.knownTokens += r.usageTokens;
    }
    if (r.level === 'error' || ['failed', 'rejected'].includes(r.result)) stats.failures++;
    if (
      r.phase &&
      r.durationMs !== undefined &&
      /^(?:trial\.phase\.(complete|failed)|recon\.phase\.complete|commit\.validated|agent\.request\.(completed|failed))$/.test(
        r.event,
      )
    )
      stats.phases[r.phase] = (stats.phases[r.phase] ?? 0) + r.durationMs;
  }
  const outcomes = rows.filter((r) => r.event === 'agent.request.completed' || r.event === 'agent.request.failed').length;
  if (stats.calls !== outcomes) warnings.add('REQUEST_GAP');
  stats.unknownUsage += Math.max(0, stats.calls - outcomes);
  const end = mode === 'page' ? start + 50 : rows.length;
  return {
    campaignId,
    stats,
    warnings: [...warnings],
    first: rows.at(-1)?.ts,
    last: rows[0]?.ts,
    records: rows.slice(start, end),
    next: end < rows.length ? `${id}:${end}` : undefined,
    ...(mode === 'export' ? {} : { archives: available, archiveId: mode === 'archive' ? id : undefined }),
  };
}
