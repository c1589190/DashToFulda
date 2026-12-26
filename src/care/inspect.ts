import { dirname, join } from 'node:path';
import { readJsonFile } from '../storage/io.js';
import { readStateSnapshotFile, parseRoundHistory } from '../storage/campaign-store.js';
import { digestOf } from '../storage/digest.js';
import { loadPublishedRecon } from '../storage/recon-store.js';
import { readTimelineView, nodeStateForView, branchLineage } from '../timeline/store.js';
import { verifyHistorySignature } from '../timeline/activate.js';
import { verifyFrozenOrders } from '../orders/index.js';
import { verifySignature, computeResultDigest } from '../simulation/signing.js';
import { validateDeployments, validateLossLedger } from '../deployment/validate.js';
import { WorkStore } from '../runtime/store.js';
import type { RoundWorkFile, TrialResultFile } from '../runtime/work-types.js';
import { file, inventory, requireSafe } from './files.js';
import { hydrateState } from '../storage/resources.js';
import { CombatResourceError, isCombatResourcePath, loadCombatManifest, readCombatResource } from '../storage/combat-resources.js';
import { parseR2DiceDraft, r2DiceDraftName } from '../simulation/r2-draft-store.js';
import { combatManifestRef, type CombatRuleRef } from '../model/combat-rules.js';

export function visit(value: unknown, fn: (k: string, v: unknown) => void) {
  if (!value || typeof value !== 'object') return;
  for (const [key, v] of Object.entries(value)) {
    fn(key, v);
    visit(v, fn);
  }
}
export function inspect(root: string, beforeRecheck?: () => void) {
  const issues: { severity: 'block' | 'warning' | 'unverified'; code: string; location: string; action: string }[] = [];
  let version = '',
    campaignId = '',
    stateDigest = '';
  const references = new Set<string>();
  function issue(code: string, location: string, severity: 'block' | 'warning' | 'unverified' = 'block') {
    issues.push({
      severity,
      code,
      location,
      action:
        code === 'UNSTABLE'
          ? '停止写入后重新检查'
          : code === 'PENDING'
            ? '核对事务与回执后使用恢复入口'
            : '对照可信备份及签署依据复核',
    });
  }
  function check(code: string, path: string, fn: () => void) {
    try {
      fn();
    } catch {
      issue(code, path);
    }
  }
  check('UNSAFE_OR_INCOMPLETE', 'current.json', () => {
    const snapshot = inventory(root);
    version = snapshot.version;
    const names = new Set(snapshot.entries.map((e) => e.name));
    for (const name of names) {
      if (/\.lock$|\.tmp|\.partial|\.timeline-upgrade/.test(name)) issue('PENDING', name);
      if (!name.endsWith('.json')) continue;
      check('REFERENCE_INVALID', name, () => {
        const raw = readJsonFile<Record<string, unknown>>(file(root, name));
        visit(raw, (k, v) => {
          if (['state', 'stateAfter', 'candidateState'].includes(k) && v && typeof v === 'object' &&
              'formations' in v && 'combatRules' in v) {
            try {
              loadCombatManifest(root, v.combatRules as CombatRuleRef);
            } catch (error) {
              if (!(error instanceof CombatResourceError)) throw error;
              issue(error.code, `${name}:${error.kind}`);
            }
          }
          if (typeof v !== 'string') return;
          if (
            ['stateRef', 'historyRef', 'statePath', 'historyPath', 'nodePath', 'workspaceDir', 'activeWorkspace'].includes(
              k,
            ) &&
            v &&
            v !== '.'
          ) {
            file(root, v);
            references.add(v);
          }
          if (k === 'path' && v.startsWith('resources/')) {
            references.add(v);
            requireSafe(names.has(v));
          }
          if (v.includes('scratch-') && !name.startsWith('temporary/')) references.add(v);
        });
        if (/(?:^|\/)drafts\/r2-[a-f0-9]{64}\.json$/.test(name)) {
          const draft = parseR2DiceDraft(raw);
          requireSafe(name.endsWith('/' + r2DiceDraftName(draft.contest, draft.ruling?.operationId ?? draft.parameterSource?.operationId ?? draft.origin?.preservedOutcome?.operationId)));
        }
        if (isCombatResourcePath(name)) {
          const resource = readCombatResource(root, name);
          if ('components' in resource) loadCombatManifest(root, combatManifestRef(resource));
        } else if (name.startsWith('resources/')) {
          const content = raw.document ?? raw.plans ?? raw.plan ?? raw.catalog ?? raw.templates;
          requireSafe(
            content &&
              raw.schemaVersion === 1 &&
              digestOf(content) === raw.digest &&
              name.endsWith('/' + raw.digest + '.json'),
          );
        }
        if (/(?:^|\/)recon\/H\d+.json$/.test(name))
          requireSafe(
            loadPublishedRecon(root, Number(raw.openingHour), { workspaceRoot: dirname(dirname(file(root, name))) }),
          );
        if (name.includes('/trials/')) {
          const f = raw as unknown as TrialResultFile;
          f.result.candidateState = hydrateState(root, f.result.candidateState);
          requireSafe(f.result.trialId === f.trialId && f.frozenOrdersDigest === f.result.ordersDigest);
        }
        if (name.startsWith('timeline/receipts/'))
          requireSafe(raw.requestDigest && raw.method && raw.operationId && raw.result);
        if (name.includes('/agent-runs/') && raw.status === 'running') issue('PENDING', name, 'warning');
      });
    }
    const view = readTimelineView(root, true);
    campaignId = view.campaignId;
    const work = new WorkStore(root).readCampaign();
    if (!view.upgraded || !work) issue('LEGACY_EVIDENCE', 'current.json', 'unverified');
    if (work) {
      requireSafe(work.campaignId === campaignId);
      for (const a of work.appointments) requireSafe(work.participants[a.participantId]);
    }
    const histories = new Map<string, string>();
    const reports = new Map<string, Set<string>>();
    for (const branch of view.branches.values())
      check('BROKEN_LINEAGE', branch.branchId, () => {
        const nodes = branchLineage(view, branch);
        requireSafe(nodes[0]?.kind === 'opening');
        for (const name of names)
          if (name.startsWith('timeline/replays/')) {
            const replay = readJsonFile<{ targetBranchId: string; status: string }>(file(root, name));
            if (replay.targetBranchId === branch.branchId && ['running', 'paused'].includes(replay.status))
              issue('REPLAY_PENDING', branch.branchId, 'warning');
          }
        if (branch.branchId === view.formalBranchId)
          requireSafe(
            digestOf(nodes.flatMap((n) => (n.historyRef ? [n.historyRef] : []))) === digestOf(view.pointer.historyPaths),
          );
      });
    for (const node of view.nodes.values())
      check('NODE_OR_SIGNATURE', node.nodeId, () => {
        const state = nodeStateForView(root, view, node);
        const d = digestOf(state);
        requireSafe(state.campaignId === campaignId && state.hour === node.hour && d === node.stateDigest);
        validateLossLedger(state.formations, state.lossLedger);
        if (state.deployments?.entities.some(entity => entity.readiness)) validateDeployments(state.formations, state.deployments);
        if (node.nodeId === view.formalNodeId) {
          stateDigest = d;
          requireSafe(
            view.pointer.hour === state.hour && digestOf(readStateSnapshotFile(root, view.pointer.statePath).state) === d,
          );
        }
        if (node.kind === 'correction')
          requireSafe(node.correction && node.parentId && view.nodes.get(node.parentId)?.hour === node.hour);
        if (node.sourceRoundId) requireSafe(view.nodes.has(node.sourceRoundId));
        if (node.kind !== 'round') return;
        const parent = view.nodes.get(node.parentId!);
        requireSafe(parent && node.historyRef);
        const h = parseRoundHistory(root, node.historyRef);
        verifyHistorySignature(h);
        verifyFrozenOrders(h.frozenOrders);
        requireSafe(
          h.openingDigest === parent.stateDigest &&
            h.ordersDigest === h.frozenOrders.digest &&
            digestOf(h.stateAfter) === d &&
            h.openingHour === parent.hour &&
            h.closingHour === node.hour,
        );
        histories.set(node.historyRef, h.digest);
        reports.set(h.digest, new Set(h.r1?.reports?.map((r) => r.reportId)));
        if (!work?.appointments.some((a) => a.participantId === h.signature.signerId && ['host', 'gm'].includes(a.role)))
          issue('SIGNER_EVIDENCE', node.nodeId, 'unverified');
      });
    if (view.pointer.lastCommit)
      requireSafe(histories.get(view.pointer.historyPaths.at(-1)!) === view.pointer.lastCommit.digest);
    else if (view.pointer.historyPaths.length) issue('COMMIT_EVIDENCE', 'current.json', 'unverified');
    for (const name of names)
      if (/(?:^|\/)work\/rounds\/H\d+\.json$/.test(name))
        check('ROUND_BINDING', name, () => {
          const r = readJsonFile<RoundWorkFile>(file(root, name));
          requireSafe(r.campaignId === campaignId);
          for (const [id, receipt] of Object.entries(r.receipts))
            requireSafe(
              receipt.operationId === id &&
                receipt.campaignId === campaignId &&
                receipt.requestDigest &&
                work?.participants[receipt.actorParticipantId],
            );
          if (r.frozenOrders) verifyFrozenOrders(r.frozenOrders);
          const store = new WorkStore(root, { workspaceRoot: dirname(dirname(dirname(file(root, name)))) });
          for (const trial of r.trials)
            if (trial.status === 'completed') {
              requireSafe(/^[\w-]+$/.test(trial.trialId));
              const f = store.readTrial(r.openingHour, trial.trialId);
              requireSafe(
                f && computeResultDigest(f.result) === trial.resultDigest && f.frozenOrdersDigest === f.result.ordersDigest,
              );
              if (r.signed?.trialId === trial.trialId) {
                verifySignature(f.result, r.signed.signature);
                requireSafe(
                  r.signed.digest === trial.resultDigest &&
                    r.frozenOrders?.digest === f.frozenOrdersDigest &&
                    work?.appointments.some(
                      (a) => a.participantId === r.signed!.signerParticipantId && ['host', 'gm'].includes(a.role),
                    ),
                );
              }
            }
          if (r.signed) requireSafe(r.trials.some((t) => t.status === 'completed' && t.trialId === r.signed!.trialId));
          if (r.published) {
            const receipt = r.published.receipt;
            requireSafe(
              r.signed?.digest === r.published.digest &&
                reports.has(r.published.digest) &&
                receipt.digest === r.published.digest &&
                receipt.trialId === r.signed.trialId &&
                receipt.openingHour === r.openingHour &&
                receipt.closingHour === r.published.closingHour,
            );
            if (r.published.historyPath) requireSafe(histories.get(r.published.historyPath) === receipt.digest);
          }
          for (const delivery of r.reportDeliveries ?? [])
            requireSafe(r.published && reports.get(r.published.digest)?.has(delivery.reportId));
        });
    beforeRecheck?.();
    if (inventory(root).version !== version) issue('UNSTABLE', 'current.json');
  });
  const blocked = issues.some((i) => i.severity === 'block');
  return {
    version,
    campaignId,
    stateDigest,
    issues,
    blocked,
    verdict: blocked ? '停止续推' : issues.length ? '需人工复核' : '可续推',
    references,
  };
}
