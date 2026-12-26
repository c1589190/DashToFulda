import { readJsonFile, writeJsonAtomic } from '../storage/io.js';
import { serializeStateForStorage, hydrateState } from '../storage/resources.js';
import type { CampaignState } from '../model/campaign.js';
import type { CampaignWorkFile } from '../runtime/types.js';
import { credentialHash, generateCredential } from '../runtime/credentials.js';
import { digestOf } from '../storage/digest.js';
import { file, inventory, requireSafe, publish } from './files.js';
import { inspect, visit } from './inspect.js';
import { fieldsFor } from './records.js';
import { r2EngagementAuthorization } from '../simulation/r2-movement-orders.js';

const sensitive =
  /credential|password|secret|apikey|authorization|cookie|bearer|modelconfig|endpoint|accesstoken|refreshtoken|^token$|browserprofile|^proto$|^privateorder|^llm|^userdatadir/i;
export function safePayload(value: unknown) {
  visit(value, (key, v) => {
    const scopedGameChoice = key === 'engagementAuthorization' && r2EngagementAuthorization.safeParse(v).success;
    requireSafe(scopedGameChoice || !sensitive.test(key.replace(/[-_.]/g, '')), 'SENSITIVE_FIELD');
    if (typeof v === 'string') {
      requireSafe(!/\bBearer\s+\S+|\bsk-[a-zA-Z0-9_-]{12,}|(?:https?:\/\/)[^/\s]+:[^/\s]+@/i.test(v), 'SENSITIVE_VALUE');
      if (/(?:path|dir|file)$/i.test(key))
        requireSafe(!/(^[/\\]|^[a-z]:|(?:^|[/\\])\.\.(?:[/\\]|$))/i.test(v), 'UNSAFE_PATH');
    }
  });
}
function pack(source: string, dest: string, data: unknown) {
  visit(data, (k, v) => {
    if (!['state', 'stateAfter', 'candidateState'].includes(k) || !v || typeof v !== 'object' || !('formations' in v)) return;
    const state = hydrateState(source, v as CampaignState);
    const packed = serializeStateForStorage(dest, state);
    requireSafe(digestOf(state) === digestOf(hydrateState(dest, packed)), 'MIGRATION_MISMATCH');
    Object.assign(v, packed);
  });
}
type Host = { id: string; credential: string };
function reauthorize(campaign: CampaignWorkFile, host?: Host) {
  if (host)
    requireSafe(
      campaign.appointments.some((a) => a.role === 'host' && a.status === 'active' && a.participantId === host.id) &&
        campaign.participants[host.id]?.status === 'active',
      'HOST_REQUIRED',
    );
  for (const [id, p] of Object.entries(campaign.participants)) {
    requireSafe(p.id === id);
    Reflect.deleteProperty(p, 'credentialHash');
    Reflect.deleteProperty(p, 'credentialIssuedAt');
  }
  safePayload(campaign);
  if (host)
    for (const p of Object.values(campaign.participants)) {
      p.credentialHash = credentialHash(p.id === host.id ? host.credential : generateCredential());
      p.credentialIssuedAt = new Date().toISOString();
    }
}
export function copyRecords(source: string, dest: string, mode: 'migrate' | 'backup' | 'restore', newHost?: Host) {
  const snapshot = inventory(source);
  for (const { name } of snapshot.entries) {
    const fields = fieldsFor(name);
    if (!fields) {
      requireSafe(
        mode !== 'restore' && !/^(?:work|timeline|branches|history|states|resources|recon|drafts)\//.test(name),
        'UNSUPPORTED_RECORD',
      );
      continue;
    }
    const data = readJsonFile<Record<string, unknown>>(file(source, name));
    if (name.includes('/agent-runs/') && ['running', 'queued'].includes(String(data.status))) throw new Error('ACTIVE_JOB');
    if (mode === 'migrate') pack(source, dest, data);
    else {
      requireSafe(
        Object.keys(data).every((k) => fields.has(k)),
        'UNKNOWN_FIELD',
      );
      if (name === 'work/campaign.json') reauthorize(data as unknown as CampaignWorkFile, newHost);
      else safePayload(data);
    }
    writeJsonAtomic(file(dest, name), data);
  }
  requireSafe(snapshot.version === inventory(source).version, 'SOURCE_CHANGED');
}
export function migrate(root: string, target: string) {
  const report = inspect(root);
  requireSafe(!report.blocked, 'SOURCE_BLOCKED');
  publish(root, target, (stage) => {
    copyRecords(root, stage, 'migrate');
    const next = inspect(stage);
    requireSafe(
      !next.blocked && next.stateDigest === report.stateDigest && inventory(root).version === report.version,
      'MIGRATION_MISMATCH',
    );
  });
}
