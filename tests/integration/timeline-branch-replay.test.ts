import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleRuntimeApi } from "../../src/runtime/http-api.js";
import { loadPublishedCampaign, loadPublishedChain, parseRoundHistory, readCurrentPointer } from "../../src/storage/campaign-store.js";
import { digestOf } from "../../src/storage/digest.js";
import { readTimelineView, branchLineage } from "../../src/timeline/store.js";
import { branchWorkspaceAbs } from "../../src/timeline/paths.js";
import { WorkStore } from "../../src/runtime/store.js";
import { advanceFormalRound, setupTimelineRuntime } from "../timeline-helpers.js";

async function listenRuntime(service: ReturnType<typeof setupTimelineRuntime>["service"]) {
  const web = createServer((req, res) => {
    void handleRuntimeApi(req, res, service);
  });
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  const address = web.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((done) => {
        web.closeAllConnections?.();
        web.close(() => done());
      }),
  };
}

async function acceptance(
  label: string,
  options: { rulePath?: "traditional" | "R1"; recon?: boolean },
) {
  const env = setupTimelineRuntime(`timeline-acceptance-${label}`, options);
  const service = env.getService();
  const web = await listenRuntime(service);
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${web.url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.tokens.host}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const payload = (await response.json()) as {
      ok: boolean;
      result?: unknown;
      errorCode?: string;
      message?: string;
    };
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.ok, true);
    return payload.result;
  };
  try {
    const initial = (await api("GET", "/api/runtime/timeline/nodes?limit=200")) as {
      storageFormat: string;
      nodes: Array<{ nodeId: string; hour: number; kind: string }>;
    };
    assert.equal(initial.storageFormat, "legacy-v1");
    const upgraded = (await api("POST", "/api/runtime/timeline/upgrade", {
      operationId: `${label}-upgrade`,
    })) as { status: string; formalNodeId: string };
    assert.equal(upgraded.status, "upgraded");
    const nodes = (await api("GET", "/api/runtime/timeline/nodes?limit=200")) as {
      formal: { headNodeId: string; hour: number; revision: number };
      branches: Array<{ branchId: string; isFormal: boolean }>;
      nodes: Array<{ nodeId: string; hour: number; kind: string }>;
    };
    const opening = nodes.nodes.find((node) => node.hour === 16)!;
    const oldHead = nodes.formal.headNodeId;
    const target = nodes.nodes.find((node) => node.hour === 24 && node.kind === "round")!;
    const fork = (await api("POST", "/api/runtime/timeline/fork", {
      operationId: `${label}-fork`,
      sourceNodeId: opening.nodeId,
      name: `双线验收 ${label}`,
    })) as { branch: { branchId: string; revision: number } };
    const branchId = fork.branch.branchId;

    const changes = [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ];
    const correctionPreview = (await api(
      "POST",
      "/api/runtime/timeline/corrections/preview",
      { branchId, changes, reason: "双线验收士气更正", effectiveHour: 16 },
    )) as { valid: boolean; previewDigest: string };
    assert.equal(correctionPreview.valid, true);
    const applied = (await api("POST", "/api/runtime/timeline/corrections/apply", {
      operationId: `${label}-correction`,
      branchId,
      changes,
      reason: "双线验收士气更正",
      effectiveHour: 16,
      previewDigest: correctionPreview.previewDigest,
    })) as { branchVersion: number; node: { nodeId: string; hour: number } };
    assert.equal(applied.node.hour, 16);
    assert.equal(applied.branchVersion, 2);

    const sourceChainBefore = loadPublishedChain(env.saveDir);
    const sourceHistories = sourceChainBefore.rounds.map((item) => item.history);
    const sourceFormalState = loadPublishedCampaign(env.saveDir, { log: false }).state;
    let replay = (await api("POST", "/api/runtime/timeline/replays/start", {
      operationId: `${label}-replay`,
      branchId,
      targetNodeId: target.nodeId,
    })) as {
      replayId: string;
      version: number;
      status: string;
      pendingItems: Array<{ kind: string; trialId?: string; resultDigest?: string }>;
    };
    assert.equal(replay.status, "paused");
    let signIndex = 0;
    while (replay.status === "paused" && replay.pendingItems[0]?.kind === "signature_required") {
      const pending = replay.pendingItems[0]!;
      replay = (await api(
        "POST",
        `/api/runtime/timeline/replays/${replay.replayId}/resume`,
        {
          operationId: `${label}-sign-${signIndex++}`,
          expectedVersion: replay.version,
          resolution: {
            action: "sign",
            trialId: pending.trialId,
            resultDigest: pending.resultDigest,
          },
        },
      )) as typeof replay;
    }
    assert.equal(replay.status, "completed");
    const completed = (await api(
      "GET",
      `/api/runtime/timeline/replays/${replay.replayId}`,
    )) as { status: string; branch: { headNodeId: string; revision: number } };
    assert.equal(completed.status, "completed");
    const branchHead = completed.branch.headNodeId;

    // 原线、原签署和原命令不变；分支状态带入修正进入第二轮。
    const view = readTimelineView(env.saveDir);
    const branchRecord = view.branches.get(branchId)!;
    const branchRounds = branchLineage(view, branchRecord).filter(
      (node) => node.kind === "round" && node.historyRef,
    );
    assert.equal(branchRounds.length, 2);
    for (const [index, node] of branchRounds.entries()) {
      const history = parseRoundHistory(env.saveDir, node.historyRef!);
      const source = sourceHistories[index]!;
      assert.deepEqual(history.frozenOrders.decisions, source.frozenOrders.decisions);
      assert.notEqual(history.signature.signerId, source.signature.signerId);
      assert.notEqual(history.signature.digest, source.signature.digest);
      assert.equal(history.stateAfter.units["red-1st-armor"]?.morale, "low");
    }
    const branchH20 = parseRoundHistory(env.saveDir, branchRounds[0]!.historyRef!);
    const branchH24 = parseRoundHistory(env.saveDir, branchRounds[1]!.historyRef!);
    assert.equal(branchH24.openingDigest, digestOf(branchH20.stateAfter));
    assert.equal(branchH24.closingHour, 24);
    if (options.rulePath === "R1") {
      assert.equal(branchH20.rulesVersion, "R1");
      assert.equal(branchH24.rulesDigest, sourceHistories[1]!.rulesDigest);
      if (options.recon) {
        assert.notEqual(branchH20.reconDigest, sourceHistories[0]!.reconDigest);
        assert.equal(branchH20.frozenOrders.reconDigest, branchH20.reconDigest);
      }
    }
    const branchStore = new WorkStore(env.saveDir, {
      workspaceRoot: branchWorkspaceAbs(env.saveDir, branchRecord),
    });
    for (const hour of [16, 20]) {
      const round = branchStore.readRound(hour)!;
      assert.equal(round.phase, "published");
      assert.equal(round.reportDeliveries.length, 0, "不自动登记或真实外发战报");
      assert.equal(round.signed?.signerParticipantId, "host-1");
    }
    assert.equal(loadPublishedChain(env.saveDir).pointer.hour, 24);
    assert.equal(loadPublishedChain(env.saveDir).pointer.formalNodeId, oldHead);
    assert.deepEqual(
      loadPublishedChain(env.saveDir).rounds.map((item) => item.history.digest),
      sourceHistories.map((item) => item.digest),
    );
    assert.equal(digestOf(loadPublishedCampaign(env.saveDir, { log: false }).state), digestOf(sourceFormalState));

    const comparison = (await api(
      "GET",
      `/api/runtime/timeline/compare?fromNodeId=${oldHead}&toNodeId=${branchHead}&limit=50`,
    )) as {
      comparisonDigest: string;
      summary: { unitsChanged: number; missingBasis: number };
      items: Array<{ field?: string }>;
    };
    assert.equal(comparison.summary.unitsChanged >= 1, true);
    assert.equal(comparison.summary.missingBasis, 0);
    assert.equal(comparison.items.some((item) => item.field === "morale"), true);

    const activated = (await api("POST", "/api/runtime/timeline/activate", {
      operationId: `${label}-activate`,
      branchId,
      nodeId: branchHead,
      expectedFormalHeadNodeId: oldHead,
      expectedTargetRevision: completed.branch.revision,
      approval: {
        reason: "双线验收核对差异后采用修正线",
        comparisonDigest: comparison.comparisonDigest,
      },
    })) as {
      status: string;
      formalNodeId: string;
      staleProjections: { affectedReportIds: string[]; invalidated: boolean };
    };
    assert.equal(activated.status, "activated");
    assert.equal(activated.formalNodeId, branchHead);
    assert.equal(activated.staleProjections.invalidated, true);
    if (options.rulePath === "R1") {
      assert.equal(activated.staleProjections.affectedReportIds.length > 0, true);
    }
    assert.equal(readCurrentPointer(env.saveDir).formalNodeId, branchHead);
    assert.equal(readCurrentPointer(env.saveDir).hour, 24);
    assert.equal(
      loadPublishedCampaign(env.saveDir, { log: false }).state.units["red-1st-armor"]?.morale,
      "low",
    );
    const oldNode = (await api(
      "GET",
      `/api/runtime/timeline/nodes/${oldHead}?includeState=true`,
    )) as { node: { nodeId: string; isFormalHead: boolean }; state: { units: Record<string, { morale?: string }> } };
    assert.equal(oldNode.node.isFormalHead, false);
    assert.equal(oldNode.state.units["red-1st-armor"]?.morale, "high");

    // 重启后从新 H+24 续推 H+28，旧线仍可访问。
    const restarted = env.restart();
    const restartedHost = restarted.authenticate(env.tokens.host!);
    const continued = advanceFormalRound(env, {
      turn: 24,
      ...(options.rulePath === "R1" ? { rulePath: "R1" as const } : {}),
    });
    assert.equal(continued.outcome.commit.status, "committed");
    assert.equal(continued.outcome.commit.pointer.hour, 28);
    const finalChain = loadPublishedChain(env.saveDir);
    assert.equal(finalChain.pointer.hour, 28);
    assert.deepEqual(finalChain.rounds.map((item) => item.history.closingHour), [20, 24, 28]);
    const finalView = readTimelineView(env.saveDir);
    const finalHead = finalView.nodes.get(finalView.formalNodeId)!;
    assert.equal(finalHead.hour, 28);
    assert.equal(finalHead.parentId, branchHead);
    assert.equal(restarted.getWorkContext(restartedHost).officialHour, 28);
    const oldAgain = restarted.getTimelineNode(restartedHost, {
      nodeId: oldHead,
      includeState: true,
    });
    assert.equal(oldAgain.state?.units["red-1st-armor"]?.morale, "high");
    assert.deepEqual(loadPublishedCampaign(env.saveDir, { log: false }).recovery, {
      orphanFiles: [],
      tempFiles: [],
    });
  } finally {
    await web.close();
  }
}

test("双线验收：H+16 更正经 H+20 重推至 H+24，传统与 R1/侦察路径均可比较、切换并续推 H+28", async () => {
  await acceptance("traditional", { rulePath: "traditional", recon: false });
  await acceptance("r1-recon", { rulePath: "R1", recon: true });
});
