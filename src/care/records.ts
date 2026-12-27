// Only the current persistence formats are portable. New file types require a scope review.
const rules: Array<[RegExp, string]> = [
  [
    /^current$/,
    'hour formatVersion statePath historyPaths lastCommit formalBranchId formalNodeId formalRevision activeWorkspace lastActivation',
  ],
  [/^(?:opening|states\/H[\w-]+)$/, 'hour state kind'],
  [
    /^history\/round-[\w-]+$/,
    'openingHour closingHour trialId digest signature openingDigest ordersDigest refereeDigest reconDigest reconPublication frozenRecon reconRefereeInput frozenOrders refereeInput phases events stateAfter committedAt rulesVersion rulesDigest combatAdjudication r1 r2',
  ],
  [
    /^resources\/(formations|mobilization-plans|reforger-plans|catalog|templates)\/[a-f0-9]{64}$/,
    'digest kind document catalog templates plans plan planVersion',
  ],
  [/^resources\/(?:combat-rules|combat-components)\/[a-f0-9]{64}$/, 'digest kind content'],
  [/^resources\/tactics\/[a-f0-9]{64}$/, 'digest document'],
  [/^recon\/nodes\/H[\w-]+$/, 'kind publication'],
  [/^recon\/H\d+$/, 'openingHour digest nodePath publishedAt'],
  [/^drafts\/H[\w-]+$/, 'openingHour rulesBindings dice rulings decisions changes updatedAt'],
  [/^(?:branches\/[\w-]+\/replay-dice\/replay-[\w-]+\/)?drafts\/r2-[a-f0-9]{64}$/, 'contest table roll outcome digest origin ruling parameterSource submission'],
  [
    /^replay-inputs\/replay-[\w-]+$/,
    'replayId stepIndex sourceNodeId refereeInput sourceOrders frozenRecon reconRefereeInput updatedAt',
  ],
  [/^timeline\/meta$/, 'format createdAt createdBy sourceFormat legacyBackupPath upgradeOperationId'],
  [
    /^timeline\/nodes\/node-[\w-]+$/,
    'nodeId parentId hour kind label stateRef stateDigest historyRef sourceRoundId sourceHistoryDigest sourceTrialId sourceOrdersDigest reconRef correction replayId replayStepIndex createdAt createdBy',
  ],
  [
    /^timeline\/branches\/[\w-]+$/,
    'branchId name forkNodeId headNodeId revision workspaceDir isRoot sourceBranchId sourceHeadNodeId createdAt updatedAt createdBy supersededAt supersededByNodeId',
  ],
  [
    /^timeline\/replays\/replay-[\w-]+$/,
    'replayId targetBranchId sourceBranchId targetNodeId sourceHeadNodeId startNodeId status version createdAt updatedAt createdBy steps pendingItems sourceCorrections manualResolutions completedAt cancelledAt errorCode',
  ],
  [/^timeline\/receipts\/[\w.-]+$/, 'operationId method actorParticipantId requestDigest createdAt result'],
  [/^work\/campaign$/, 'version createdAt updatedAt externalCommand hosting participants appointments delegations memories commandTactics nextSequence receipts'],
  [/^work\/chat\/H\d+$/, 'openingHour channels cursors receipts updatedAt'],
  [
    /^work\/agent-runs\/[a-f0-9]{64}$/,
    'operationId openingHour stage seats maxModelCalls digest status calls reportedTokens callsWithUsage result errorCode version budget hostId hostAppointment baseline progress delays owner updatedAt',
  ],
  [
    /^work\/rounds\/H\d+$/,
    'review openingHour targetHour phase version createdAt updatedAt reconConfig intake commandInterpretations commandAssessments frozenRecon reconRefereeInput reconPublication frozenOrders supplements jointReviews gmMail inquiries responses escalations disclosures tasks drafts trials interactiveDice signed published reportDeliveries deliberations deliberationControl letters nextSequence receipts',
  ],
  [/^work\/rounds\/H\d+\/trials\/[\w-]+$/, 'openingHour trialId frozenOrdersDigest refereeInput result'],
];
export function fieldsFor(name: string) {
  if (!name.endsWith('.json')) return;
  const path = name
    .slice(0, -5)
    .replace(/^branches\/[\w-]+\/(?=(?:work\/(?!campaign)|recon\/|drafts\/|history\/|states\/|replay-inputs\/))/, '');
  const rule = rules.find(([pattern]) => pattern.test(path));
  if (rule) return new Set(['campaignId', 'schemaVersion', ...rule[1].split(' ')]);
}
