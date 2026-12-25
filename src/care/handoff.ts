import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { digestOf } from '../storage/digest.js';
import { readJsonFile, writeJsonAtomic } from '../storage/io.js';
import { parseRoundHistory, readCurrentPointer } from '../storage/campaign-store.js';
import { WorkStore } from '../runtime/store.js';
import { credentialHash, generateCredential } from '../runtime/credentials.js';
import { diagnosticReport } from '../logging/diagnostics.js';
import { projectR1ForSeat } from '../review/r1-projection.js';
import { projectR2Receipts } from '../review/r2-projection.js';
import type { SeatId } from '../model/types.js';
import { file, inventory, publish, requireSafe } from './files.js';
import { copyRecords, safePayload } from './copy.js';
import { inspect } from './inspect.js';
import { readPublicRound } from './public-round.js';

export type Scope = {
  kind: 'backup' | 'diagnostic' | 'seat' | 'public';
  recipient: string;
  seat?: SeatId;
  reportId?: string;
};
function authorize(root: string, token: string, s: Scope) {
  const c = new WorkStore(root).readCampaign();
  requireSafe(c && token, 'HOST_REQUIRED');
  const host = Object.values(c.participants).find((p) => p.credentialHash === credentialHash(token) && p.status === 'active');
  requireSafe(
    host && c.appointments.some((a) => a.participantId === host.id && a.role === 'host' && a.status === 'active'),
    'HOST_REQUIRED',
  );
  if (s.kind === 'public') {
    requireSafe(s.recipient === 'public' && s.reportId, 'APPROVAL_REQUIRED');
    return;
  }
  const role = s.kind === 'seat' ? 'dm' : 'host';
  requireSafe(
    c.participants[s.recipient]?.status === 'active' &&
      c.appointments.some(
        (a) =>
          a.participantId === s.recipient &&
          a.role === role &&
          a.status === 'active' &&
          (role === 'host' || (s.seat && s.seat === a.seat)),
      ),
    'RECIPIENT_DENIED',
  );
}
function publicApproval(round: ReturnType<typeof readPublicRound>, header: unknown, version: string) {
  return digestOf([header, version, round.source, round.payload]);
}

/** 主持工作台下载的单份简讯与 care 交接包使用相同的发布线检查和批准摘要。 */
export function reviewPublicR2Bulletin(root: string, openingHour: number, historyDigest: string) {
  const report = inspect(root);
  requireSafe(!report.blocked, 'SOURCE_BLOCKED');
  const reportId = `r2-round-h${openingHour}`;
  const round = readPublicRound(root, reportId);
  requireSafe(round.source[1] === historyDigest && 'notice' in round.payload, 'STALE_APPROVAL');
  const header = { schema: 1, kind: 'public', recipient: 'public', hour: round.hour, reportId };
  safePayload({ header, payload: round.payload });
  requireSafe(inventory(root).version === report.version, 'SOURCE_CHANGED');
  return { approval: publicApproval(round, header, report.version), payload: round.payload };
}

export async function handoff(
  root: string,
  token: string,
  scope: Scope,
  logDir?: string,
  release?: { target: string; approval: string },
) {
  const report = inspect(root);
  requireSafe(!report.blocked, 'SOURCE_BLOCKED');
  const { kind, recipient, seat, reportId } = scope;
  requireSafe(['seat', 'backup', 'diagnostic', 'public'].includes(kind), 'UNKNOWN_SCOPE');
  authorize(root, token, scope);
  const pointer = readCurrentPointer(root);
  let payload: unknown;
  if (kind === 'diagnostic') payload = await diagnosticReport(logDir, pointer.campaignId, new URLSearchParams(), 'export');
  const publicRound = kind === 'public' ? readPublicRound(root, reportId!) : undefined;
  if (publicRound) payload = publicRound.payload;
  if (kind === 'seat') {
    const ref = pointer.historyPaths.at(-1);
    requireSafe(ref, 'NO_PUBLICATION');
    const h = parseRoundHistory(root, ref);
    requireSafe(digestOf(h.stateAfter) === report.stateDigest, 'STALE_PUBLICATION');
    if (h.r2) {
      requireSafe(seat && Object.hasOwn(h.frozenOrders.decisions, seat), 'NO_PROJECTION');
      payload = { seat, hour: h.closingHour, actions: projectR2Receipts(h.r2, seat) };
    } else {
      requireSafe(seat && h.r1?.seatProjections?.[seat], 'NO_PROJECTION');
      const projection = projectR1ForSeat(h.stateAfter, seat, h.closingHour);
      payload = {
        seat,
        hour: h.closingHour,
        units: projection.ownUnits.map((u) => {
          requireSafe(typeof u.id === 'string' && typeof u.personnel === 'number' && u.side === projection.side);
          return { id: u.id, personnel: u.personnel };
        }),
      };
    }
  }
  const header = {
    schema: 1,
    kind,
    recipient,
    ...(publicRound ? {} : { campaignId: pointer.campaignId }),
    hour: publicRound?.hour ?? pointer.hour,
    ...(kind === 'seat' ? { seat } : {}),
    ...(kind === 'public' ? { reportId } : {}),
  };
  safePayload({ header, payload });
  const approval = publicRound ? publicApproval(publicRound, header, report.version) : digestOf([header, report.version, payload]);
  if (!release) return { approval, header, preview: kind === 'public' ? payload : undefined };
  requireSafe(approval === release.approval, 'STALE_APPROVAL');
  let receipt = '';
  publish(root, release.target, (stage) => {
    const data = join(stage, 'data');
    mkdirSync(data);
    if (kind === 'backup') {
      copyRecords(root, data, 'backup');
      const next = inspect(data);
      requireSafe(!next.blocked && next.stateDigest === report.stateDigest, 'BACKUP_INVALID');
    } else writeJsonAtomic(join(data, kind + '.json'), payload);
    const entries = inventory(data).entries;
    const manifest = { ...header, entries };
    receipt = digestOf(manifest);
    writeJsonAtomic(join(stage, 'manifest.json'), manifest);
    requireSafe(
      digestOf(readJsonFile(join(stage, 'manifest.json'))) === receipt && inventory(data).version === digestOf(entries),
      'MANIFEST_CHANGED',
    );
    authorize(root, token, scope);
    requireSafe(inventory(root).version === report.version, 'SOURCE_CHANGED');
  });
  return { receipt };
}
export function restore(source: string, target: string, receipt: string, storeCredential?: (key: string) => void) {
  const before = inventory(source);
  const m = readJsonFile<{ kind: string; recipient: string; entries: unknown; campaignId: string }>(
    file(source, 'manifest.json'),
  );
  const data = file(source, 'data');
  requireSafe(
    m.kind === 'backup' && digestOf(m) === receipt && inventory(data).version === digestOf(m.entries),
    'MANIFEST_CHANGED',
  );
  const newHost = { id: m.recipient, credential: generateCredential() };
  publish(source, target, (stage) => {
    copyRecords(data, stage, 'restore', newHost);
    const r = inspect(stage);
    requireSafe(
      !r.blocked && r.campaignId === m.campaignId && before.version === inventory(source).version,
      'RESTORE_FAILED',
    );
    storeCredential?.(newHost.credential);
  });
  return newHost;
}
