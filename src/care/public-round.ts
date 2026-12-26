import { loadPublishedChain } from '../storage/campaign-store.js';
import { loadCombatManifest } from '../storage/combat-resources.js';
import { digestOf } from '../storage/digest.js';
import { requireSafe } from './files.js';

const summaryNote = 'R2 合成推演公开轮次简讯：仅公布游戏时钟，不含战况。';

/** Only the formal published chain is eligible. This projection never reads private report text for R2. */
export function readPublicRound(root: string, reportId: string) {
  const { pointer, rounds } = loadPublishedChain(root);
  const bulletin = /^r2-round-h(0|[1-9]\d*)$/.exec(reportId);
  if (bulletin) {
    const hour = Number(bulletin[1]);
    requireSafe(Number.isSafeInteger(hour), 'NO_REPORT');
    const matches = rounds.filter(({ history }) => history.openingHour === hour);
    requireSafe(matches.length === 1, 'NO_REPORT');
    const { history, historyPath } = matches[0]!;
    const ref = history.stateAfter.combatRules;
    requireSafe(history.campaignId === pointer.campaignId && Number.isSafeInteger(history.closingHour) &&
      history.closingHour > hour && history.closingHour <= pointer.hour && history.r2 && history.rulesVersion === 'R2' &&
      history.refereeInput.synthetic === true && ref?.version === 'R2' && history.combatAdjudication?.synthetic === true &&
      ref.digest === history.combatAdjudication.manifestDigest,
    'NO_REPORT');
    const manifest = loadCombatManifest(root, ref!);
    requireSafe(manifest.synthetic && manifest.version === 'R2' && digestOf(manifest.rules) === history.rulesDigest, 'NO_REPORT');
    return { payload: { openingHour: hour, closingHour: history.closingHour, notice: summaryNote },
      hour: history.closingHour, source: [historyPath, history.digest] };
  }
  const matches = rounds.flatMap(({ history, historyPath }) => history.campaignId === pointer.campaignId && history.closingHour <= pointer.hour
    ? (history.r1?.reports ?? []).filter(row => row.reportId === reportId).map(row => ({ row, history, historyPath })) : []);
  requireSafe(matches.length === 1, 'NO_REPORT');
  const { row, history, historyPath } = matches[0]!;
  requireSafe(Array.isArray(row.classifications) && row.classifications.includes('public') &&
    row.classifications.every(label => label === 'public' || label === 'synthetic-r1') &&
    typeof row.title === 'string' && typeof row.summary === 'string', 'NO_REPORT');
  return { payload: { hour: history.closingHour, title: row.title, summary: row.summary },
    hour: history.closingHour, source: [historyPath, history.digest] };
}
