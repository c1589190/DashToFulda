import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createOpenAiCompatibleModel, loadSeatAgentConfigs, resolveLlmSettings } from '../dist/src/runtime/agent-config.js';
import { agentJobs } from '../dist/src/runtime/agent-jobs.js';
import { loadPublishedChain, parseRoundHistory } from '../dist/src/storage/campaign-store.js';
import { digestOf } from '../dist/src/storage/digest.js';
import { createR2CampaignSample, reopenR2LiveSample, appointR2Agents, openR2Round, submitR2Order, playerSeats } from '../dist/tests/r2-campaign-helpers.js';
import { allNoneReconReferee } from '../dist/tests/runtime-helpers.js';
import { bindLiveBudget, liveRequestLimit } from '../dist/tests/r2-live-budget.js';

const args = process.argv.slice(2);
if (args[0] !== '--live' || args[1] !== '--budget' || !args[2] || (args.length !== 3 && !(args.length === 5 && args[3] === '--resume' && args[4]))) {
  console.log(JSON.stringify({ status: 'not-run', failureCode: args[0] === '--live' ? 'LIVE_BUDGET_PATH_REQUIRED' : 'LIVE_OPT_IN_REQUIRED' }));
  process.exitCode = 2;
} else await accept(args[2], args[4]);

async function accept(budgetPath, resumePath) {
  const started = performance.now();
  const stats = { status: 'failed', models: [], seats: 0, stages: 0, calls: 0, callsWithUsage: 0,
    reportedTokens: null, confirmed: 0, executed: 0, receipts: 0, replayed: 0, additionalCalls: null };
  let jobs, reserveRequest;
  const network = globalThis.fetch;
  let offline = false;
  stats.requestsThisRun = 0;
  globalThis.fetch = (...args) => {
    if (offline) { stats.additionalCalls++; throw new Error('LIVE_EXTRA_MODEL_COST'); }
    reserveRequest();
    stats.requestsThisRun++;
    return network(...args);
  };
  const require = (condition, code) => { if (!condition) throw Object.assign(new Error(code), { code }); };
  try {
    const env = resumePath ? reopenR2LiveSample(resumePath) : createR2CampaignSample();
    reserveRequest = bindLiveBudget(budgetPath, env.saveDir, !!resumePath);
    const { host } = env;
    const hour = env.openingState.hour;
    let service = env.service;
    const profilesFile = join(env.saveDir, 'live-acceptance-profiles.json');
    if (!resumePath) {
      const temporary = appointR2Agents(env);
      writeFileSync(profilesFile, JSON.stringify(Object.fromEntries(temporary.map(({ seat, token, participantId }) => [seat, { token, participantId }]))), { mode: 0o600, flag: 'wx' });
    }
    const { llm, seats } = loadSeatAgentConfigs({ llmFile: '.runtime/dm/llm.json', profilesFile, seatFilter: [...playerSeats] });
    require(seats.length === 2 && seats.every(row => /^sim-[0-9a-f-]{36}$/.test(row.participantId ?? '')), 'LIVE_RESUME_SCOPE_INVALID');
    require(llm, 'AGENT_NOT_CONFIGURED');
    stats.models = [...new Set(seats.map(row => resolveLlmSettings(llm, row.seat).model))]
      .map(name => /^[\w./:-]{1,100}$/.test(name) && !/^sk[-_]/i.test(name) ? name : 'redacted');
    stats.seats = seats.length;
    const chosen = new Set(seats.map(row => row.seat));
    require(playerSeats.every(seat => chosen.has(seat)) && new Set(seats.map(row => row.participantId)).size === 2 &&
      new Set(seats.map(row => row.token)).size === 2, 'LIVE_DM_IDENTITY_MISMATCH');
    const adapter = createOpenAiCompatibleModel(llm);
    const requestMs = Math.max(...seats.map(({ seat }) => resolveLlmSettings(llm, seat).timeoutMs));
    jobs = agentJobs(service);
    const inputs = [];
    // 只恢复尚未确认、无需人工核对的双席命令任务，累计用量跨进程保留。
    if (resumePath) {
      const previous = jobs.list(host);
      const recon = previous.find(row => row.operationId === 'accept-live-recon');
      const orders = previous.find(row => row.operationId === 'accept-live-orders');
      require(previous.length === 2 && recon?.status === 'finished' && orders?.status === 'paused' && orders.progress.every(row =>
        row.status === 'paused' && ['AGENT_MODEL_TIMEOUT', 'AGENT_INCOMPLETE'].includes(row.errorCode) && !row.needsReview), 'LIVE_RESUME_SCOPE_INVALID');
      stats.stages = 1; stats.confirmed = 2;
      stats.calls = previous.reduce((count, row) => count + row.calls, 0);
      stats.callsWithUsage = previous.reduce((count, row) => count + row.callsWithUsage, 0);
      stats.reportedTokens = stats.callsWithUsage ? previous.reduce((count, row) => count + row.reportedTokens, 0) : null;
      require(stats.calls < liveRequestLimit, 'AGENT_BUDGET_EXHAUSTED');
      inputs.push({ operationId: 'accept-live-recon', stage: 'recon', openingHour: hour, seats: [...chosen], maxModelCalls: 6 });
    }
    const priorCalls = stats.calls;
    jobs.configure({ seats, retryDelaysMs: [], model: { name: adapter.name, async generate(context) {
      require(stats.calls < liveRequestLimit, 'AGENT_BUDGET_EXHAUSTED');
      stats.calls++;
      return adapter.generate({ ...context, briefing: { ...context.briefing,
        exerciseObjective: context.stage === 'orders' ? '本轮是合成机动演习，任务是调动一支有可用路线的本席部队。根据 movementOptions 自主选受令单位、路线及接战授权，用结构化 candidate.actions 提交。' : '核对本席情报和可用资源，自主决定是否派遣侦察；本演习未配备额外侦察手段。',
        exerciseFormat: '限本席独立决策。deliberate 用简短 memo 并 complete=true；decide 直接交结构化 candidate，submit=true，不需要 originalText。无需等待其他席位。' },
        onUsage(tokens) { stats.callsWithUsage++; stats.reportedTokens = (stats.reportedTokens ?? 0) + tokens; context.onUsage?.(tokens); } });
    } } });
    async function stage(name, retry = false) {
      const input = { operationId: `accept-live-${name}${retry ? '-resume' : ''}`, stage: name, openingHour: hour, seats: [...chosen], maxModelCalls: Math.min(6, liveRequestLimit - stats.calls) };
      require(input.maxModelCalls > 0, 'AGENT_BUDGET_EXHAUSTED');
      jobs.start(host, input);
      const until = performance.now() + input.maxModelCalls * requestMs + 10000;
      let result;
      do {
        await delay(100);
        result = jobs.status(host, input.operationId);
        if (!['queued', 'running'].includes(result.status)) break;
      } while (performance.now() < until);
      require(result.status === 'finished' && result.progress.length === 2 && result.progress.every(row => row.status === 'completed' && row.calls > 0),
        result.progress.find(row => row.errorCode)?.errorCode ?? result.errorCode ?? 'LIVE_STAGE_INCOMPLETE');
      const count = stats.calls;
      require(jobs.start(host, input).status === 'finished' && stats.calls === count, 'LIVE_JOB_RETRY_CHANGED');
      inputs.push(input);
      stats.stages++;
      stats.confirmed += result.progress.length;
    }
    if (!resumePath) {
      openR2Round(service, host, hour);
      for (const seat of env.seatIds) if (!chosen.has(seat)) submitR2Order(service, env.principals[seat], seat, hour, 'recon');
      await stage('recon');
      service.freezeRecon(host, { operationId: 'accept-live-freeze-recon' });
      const plans = Object.values(service.store.readRound(hour).frozenRecon.items).filter(item => item.kind === 'recon');
      service.publishRecon(host, { operationId: 'accept-live-publish-recon', referee: { ...allNoneReconReferee(hour),
        tasks: plans.map(item => ({ requestId: item.id, status: 'not-executed', reason: '合成演练未部署额外侦察手段' })) } });
      for (const seat of env.seatIds) if (!chosen.has(seat)) submitR2Order(service, env.principals[seat], seat, hour, 'orders');
    }
    const frozenRecon = service.store.readRound(hour).frozenRecon;
    for (const config of seats) require(frozenRecon.decisions[config.seat]?.confirmedBy.id === config.participantId, 'LIVE_RECON_DM_MISMATCH');
    await stage('orders', !!resumePath);
    jobs.stopPolling();
    const before = stats.calls;
    require(stats.requestsThisRun > 0 && stats.requestsThisRun === before - priorCalls, 'LIVE_TRANSPORT_MISMATCH');
    offline = true;
    service = env.restart();
    for (const input of inputs) require(agentJobs(service).start(host, input).status === 'finished', 'LIVE_JOB_RESTART_CHANGED');
    service.freezeOrders(host, { operationId: 'accept-live-freeze-orders' });
    const frozen = service.store.readRound(hour).frozenOrders;
    for (const { seat, participantId } of seats) {
      const decision = frozen.decisions[seat];
      require(decision.confirmedBy.id === participantId && decision.confirmedBy.role === 'dm' && decision.candidateId &&
        Number.isSafeInteger(decision.version) && decision.version > 0 && decision.actions?.length, 'LIVE_ORDERS_DM_MISMATCH');
    }
    const attempt = { operationId: 'accept-live-trial', refereeInput: env.referee(hour) };
    const trial = service.runTrial(host, attempt);
    require(trial.status === 'completed', trial.errorCode ?? 'LIVE_TRIAL_INCOMPLETE');
    const file = service.store.readTrial(hour, trial.trialId);
    for (const { seat } of seats) {
      const actions = new Map(frozen.decisions[seat].actions.map(action => [action.actionId, action.parameters?.tacticBinding]));
      const execution = file.result.r2.actions.filter(row => row.seat === seat && actions.get(row.actionId) &&
        row.tacticDigest === digestOf(actions.get(row.actionId)) &&
        row.candidateId === frozen.decisions[seat].candidateId && row.candidateVersion === frozen.decisions[seat].version && row.tacticDigest &&
        row.fromSecond >= (hour + 0.25) * 3600 && row.toSecond <= (hour + 4) * 3600 && row.toSecond > row.fromSecond &&
        file.result.r2.movement.some(move => move.deploymentId === row.deploymentId && move.actionId === row.actionId &&
          (move.from.lat !== move.to.lat || move.from.lon !== move.to.lon)));
      require(execution.length, 'LIVE_ACTION_NOT_EFFECTIVE');
      stats.executed += execution.length;
    }
    service = env.restart();
    require(service.runTrial(host, attempt).trialId === trial.trialId, 'LIVE_TRIAL_RETRY_CHANGED');
    service.signTrial(host, { operationId: 'accept-live-sign' });
    const publish = { operationId: 'accept-live-publish' };
    require(service.publishRound(host, publish).closingHour === hour + 4, 'LIVE_PUBLICATION_INCOMPLETE');
    service = env.restart();
    service.publishRound(host, publish);
    const history = loadPublishedChain(env.saveDir).rounds.at(-1)?.history;
    require(history?.ordersDigest === frozen.digest && history.rulesVersion === 'R2', 'LIVE_HISTORY_MISMATCH');
    for (const { seat, token } of seats) {
      const result = service.getSeatBriefing(service.authenticate(token));
      const actions = new Set(frozen.decisions[seat].actions.map(action => action.actionId));
      const own = result.previousRound?.r2Actions ?? [];
      require(own.length && own.every(row => actions.has(row.actionId) && row.candidateId === frozen.decisions[seat].candidateId &&
        row.candidateVersion === frozen.decisions[seat].version) && own.some(row => {
          const arrived = row.movement.at(-1)?.arrived;
          const position = history.stateAfter.deployments?.entities.find(unit => unit.id === row.deploymentId)?.location;
          return row.tacticDigest && arrived && position && arrived.lat === position.lat && arrived.lon === position.lon &&
            history.r2.actions.some(action => action.seat === seat && action.actionId === row.actionId &&
              action.deploymentId === row.deploymentId && action.tacticDigest === row.tacticDigest);
        }), 'LIVE_RECEIPT_MISSING');
      stats.receipts += own.length;
    }
    service.upgradeTimeline(host, { operationId: 'accept-live-upgrade' });
    const nodes = service.listTimelineNodes(host);
    const opening = nodes.nodes.find(node => node.kind === 'opening');
    const branch = service.forkTimelineBranch(host, { operationId: 'accept-live-fork', sourceNodeId: opening.nodeId }).branch;
    const replay = service.startTimelineReplay(host, { operationId: 'accept-live-replay', branchId: branch.branchId, targetNodeId: nodes.formal.headNodeId });
    const pending = replay.pendingItems[0];
    require(pending?.kind === 'signature_required', pending?.code ?? 'LIVE_REPLAY_INCOMPLETE');
    service = env.restart();
    const signedReplay = service.resumeTimelineReplay(host, { operationId: 'accept-live-replay-sign', replayId: replay.replayId, expectedVersion: replay.version,
      resolution: { action: 'sign', trialId: pending.trialId, resultDigest: pending.resultDigest } });
    require(signedReplay.status === 'completed' && signedReplay.progress.committed === 1, 'LIVE_REPLAY_INCOMPLETE');
    const repeated = parseRoundHistory(env.saveDir, signedReplay.steps[0].historyPath);
    require(digestOf(repeated.frozenOrders.decisions) === digestOf(history.frozenOrders.decisions) &&
      digestOf(repeated.r2.actions) === digestOf(history.r2.actions) &&
      digestOf(repeated.r2.movement) === digestOf(history.r2.movement) &&
      repeated.r2.engagements.length === history.r2.engagements.length && repeated.r2.engagements.every((event, i) =>
        event.dice.origin?.diceDigest === history.r2.engagements[i].dice.digest && event.effects.outcome === history.r2.engagements[i].effects.outcome),
      'LIVE_REPLAY_EXECUTION_CHANGED');
    stats.replayed = signedReplay.progress.committed;
    stats.additionalCalls = (stats.additionalCalls ?? 0) + stats.calls - before;
    require(stats.additionalCalls === 0, 'LIVE_EXTRA_MODEL_COST');
    stats.status = 'passed';
  } catch (error) {
    stats.failureCode = typeof error?.code === 'string' && /^[A-Z][A-Z_0-9]{1,63}$/.test(error.code) ? error.code : 'LIVE_ACCEPTANCE_ERROR';
    process.exitCode = 1;
  } finally {
    jobs?.stopPolling();
    globalThis.fetch = network;
    console.log(JSON.stringify({ ...stats, durationMs: Math.round(performance.now() - started) }));
  }
}
