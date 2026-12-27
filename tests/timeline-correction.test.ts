import test from "node:test";
import {buildTimeline} from '../src/review/timeline.js';
import assert from "node:assert/strict";
import {
  correctBranch,
  forkFromOpening,
  setupTimelineRuntime,
  upgradeEnv,
} from "./timeline-helpers.js";
import { hashFiles } from "./helpers.js";
import { loadPublishedChain } from "../src/storage/campaign-store.js";
import { digestOf } from "../src/storage/digest.js";

function branchEnv(prefix: string) {
  const env = setupTimelineRuntime(prefix);
  upgradeEnv(env);
  const branch = forkFromOpening(env);
  return { env, branch };
}

test("时间线 3.1：士气更正预览、同刻节点、审计与幂等提交，不改变正式时钟", () => {
  const { env, branch } = branchEnv("timeline-correction-morale");
  const service = env.getService();
  const chainBefore = loadPublishedChain(env.saveDir);
  const formalHeadBefore = service.listTimelineNodes(env.host, {}).formal;
  const preview = service.previewTimelineCorrection(env.host, {
    branchId: branch.branchId,
    expectedVersion: 1,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "依据补记战报校正士气",
    effectiveHour: 16,
  });
  assert.equal(preview.valid, true);
  assert.equal(preview.issues.length, 0);
  assert.equal(preview.sourceNodeId, branch.headNodeId);
  assert.equal(preview.changes[0]?.before, "high");
  assert.equal(preview.changes[0]?.after, "low");
  assert.equal(preview.diff.summary.unitsChanged, 2);
  assert.deepEqual(new Set(preview.diff.items.map(item => item.field)), new Set(["morale", "currentCombatPower"]));
  assert.equal(preview.diff.items.find(item => item.field === "morale")?.basis, "correction");
  assert.equal(preview.diff.items.find(item => item.field === "currentCombatPower")?.change, "removed");
  assert.equal(typeof preview.previewDigest, "string");

  const input: import("../src/timeline/types.js").ApplyCorrectionInput = {
    operationId: "correction-morale",
    branchId: branch.branchId,
    expectedVersion: 1,
    expectedHeadNodeId: branch.headNodeId,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "red-1st-armor" },
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "依据补记战报校正士气",
    effectiveHour: 16,
    previewDigest: preview.previewDigest,
  };
  const applied = service.applyTimelineCorrection(env.host, input);
  assert.equal(applied.branchVersion, 2);
  assert.equal(applied.node.kind, "correction");
  assert.equal(applied.node.hour, 16);
  assert.equal(applied.node.parentId, branch.headNodeId);
  assert.equal(applied.correction.reason, "依据补记战报校正士气");
  assert.equal(applied.correction.operator.participantId, "host-1");
  assert.equal(applied.correction.operator.role, "host");
  assert.equal(applied.correction.effectiveHour, 16);
  assert.equal(typeof applied.correction.registeredAt, "string");
  assert.deepEqual(applied.correction.changes[0]?.target, {
    kind: "unit.morale",
    unitId: "red-1st-armor",
  });
  assert.equal(applied.diff.summary.unitsChanged, 2);

  // 重复提交返回原收据，不生成第二份节点或版本。
  const replay = service.applyTimelineCorrection(env.host, input);
  assert.deepEqual(replay, applied);
  assert.equal(
    service.listTimelineNodes(env.host, { branchId: branch.branchId }).nodes.length,
    2,
  );
  const node = service.getTimelineNode(env.host, {
    nodeId: applied.node.nodeId,
    includeState: true,
  });
  assert.equal(node.node.correction?.correctionId, applied.correction.correctionId);
  assert.equal(node.state?.units["red-1st-armor"]?.morale, "low");
  assert.equal(node.node.isFormalHead, false);

  // 同刻节点不伪装成推进回合，正式时钟、正式状态与其他节点摘要保持不变。
  const after = service.listTimelineNodes(env.host, {});
  assert.deepEqual(after.formal, formalHeadBefore);
  assert.equal(after.formal.hour, 24);
  assert.deepEqual(
    loadPublishedChain(env.saveDir).rounds.map((round) => round.history.digest),
    chainBefore.rounds.map((round) => round.history.digest),
  );
  assert.equal(digestOf(loadPublishedChain(env.saveDir).openingState), digestOf(chainBefore.openingState));

  // 旧预览在分支头改变后不能用于提交。
  const preview2 = service.previewTimelineCorrection(env.host, {
    branchId: branch.branchId,
    changes: [
      {
        target: { kind: "unit.position", unitId: "red-1st-armor" },
        expectedValue: { lon: 9.93, lat: 50.58 },
        newValue: { lon: 10, lat: 50.6 },
      },
    ],
    reason: "校正位置",
  });
  assert.equal(preview2.valid, true);
  assert.throws(
    () =>
      service.applyTimelineCorrection(env.host, {
        operationId: "stale-preview",
        branchId: branch.branchId,
        changes: [
          {
            target: { kind: "unit.position", unitId: "red-1st-armor" },
            expectedValue: { lon: 9.93, lat: 50.58 },
            newValue: { lon: 10, lat: 50.6 },
          },
        ],
        reason: "校正位置",
        previewDigest: "stale-digest",
      }),
    { code: "STALE_PREVIEW" },
  );
  assert.throws(
    () =>
      service.applyTimelineCorrection(env.host, {
        operationId: "stale-version",
        branchId: branch.branchId,
        expectedVersion: 1,
        changes: [
          {
            target: { kind: "unit.position", unitId: "red-1st-armor" },
            expectedValue: { lon: 9.93, lat: 50.58 },
            newValue: { lon: 10, lat: 50.6 },
          },
        ],
        reason: "校正位置",
      }),
    { code: "VERSION_CONFLICT" },
  );
  assert.equal(
    service.listTimelineNodes(env.host, { branchId: branch.branchId }).nodes.length,
    2,
  );
  assert.equal(
    service.listTimelineNodes(env.host, { branchId: branch.branchId }).formal.headNodeId,
    after.formal.headNodeId,
  );
});

test("时间线 3.1：位置、损失、人员装备余额与设施状态更正覆盖并可比较", () => {
  const cases: Array<{
    name: string;
    changes: import("../src/timeline/types.js").CorrectionChange[];
    verify: (state: import("../src/model/campaign.js").CampaignState) => void;
    minItems: number;
  }> = [
    {
      name: "position",
      changes: [
        {
          target: { kind: "unit.position", unitId: "red-1st-armor" },
          expectedValue: { lon: 9.93, lat: 50.58 },
          newValue: { lon: 10.1, lat: 50.7 },
        },
      ],
      verify: (state) => assert.deepEqual(state.units["red-1st-armor"]?.location, { lon: 10.1, lat: 50.7 }),
      minItems: 1,
    },
    {
      name: "personnel",
      changes: [
        {
          target: { kind: "unit.personnel", unitId: "blue-11acr" },
          expectedValue: 30,
          newValue: 32,
        },
      ],
      verify: (state) => {
        assert.equal(state.units["blue-11acr"]?.personnel, 32);
        const node = state.formations.nodes.find((item) => item.id === "blue-11acr");
        assert.equal(node?.direct.personnel.value, 32);
      },
      minItems: 1,
    },
    {
      name: "equipment",
      changes: [
        {
          target: { kind: "unit.equipment", unitId: "blue-11acr", model: "tank" },
          expectedValue: 10,
          newValue: 11,
        },
      ],
      verify: (state) => {
        assert.equal(state.units["blue-11acr"]?.equipment.tank, 11);
        const node = state.formations.nodes.find((item) => item.id === "blue-11acr");
        assert.equal(node?.direct.equipment?.tank?.value, 11);
      },
      minItems: 1,
    },
    {
      name: "losses",
      changes: [
        {
          target: { kind: "unit.losses", unitId: "blue-11acr" },
          expectedValue: { personnel: 0, equipment: {} },
          newValue: { personnel: 4, equipment: { tank: 1 } },
        },
      ],
      verify: (state) => {
        assert.equal(state.units["blue-11acr"]?.personnel, 26);
        assert.equal(state.units["blue-11acr"]?.equipment.tank, 9);
        assert.equal(state.units["blue-11acr"]?.losses.personnel, 4);
        assert.equal(state.units["blue-11acr"]?.losses.equipment.tank, 1);
        assert.equal(
          state.lossLedger?.records.some(
            (record) => record.personnel === 4 && record.equipment.tank === 1,
          ),
          true,
        );
      },
      minItems: 1,
    },
    {
      name: "airbase",
      changes: [
        {
          target: { kind: "airbase.status", airbaseId: "blue-fulda-ab" },
          expectedValue: { status: "normal", repairHoursRemaining: 0 },
          newValue: { status: "damaged", repairHoursRemaining: 4 },
        },
      ],
      verify: (state) => {
        assert.equal(state.airbases["blue-fulda-ab"]?.status, "damaged");
        assert.equal(state.airbases["blue-fulda-ab"]?.repairHoursRemaining, 4);
      },
      minItems: 2,
    },
  ];

  for (const item of cases) {
    const { env, branch } = branchEnv(`timeline-correction-${item.name}`);
    const service = env.getService();
    const result = correctBranch(
      env,
      branch.branchId,
      item.changes,
      `测试更正：${item.name}`,
      `apply-${item.name}`,
    );
    assert.equal(result.preview.valid, true, `${item.name}: ${JSON.stringify(result.preview.issues)}`);
    assert.ok(result.applied);
    assert.equal(result.preview.diff.items.length >= item.minItems, true, item.name);
    assert.equal(result.applied!.diff.items.length >= item.minItems, true, item.name);
    const node = service.getTimelineNode(env.host, {
      nodeId: result.applied!.node.nodeId,
      includeState: true,
    });
    item.verify(node.state!);
    const delta=buildTimeline(env.saveDir,true,branch.branchId).nodes.at(-1)!.changesFromPrevious!;
    assert.equal(delta.lossEvidence,'correction');
    assert.deepEqual(delta.losses,[]);
    assert.equal(node.node.kind, "correction");
    assert.equal(node.node.hour, 16);
  }
});

test("时间线 3.1：拒绝非法组合且无部分写入，正式头与分支头保持原值", () => {
  const { env, branch } = branchEnv("timeline-correction-invalid");
  const service = env.getService();
  const headBefore = service.listTimelineNodes(env.host, { branchId: branch.branchId }).formal.headNodeId;
  const branchHeadBefore = service.listTimelineNodes(env.host, { branchId: branch.branchId }).branches.find(
    (item) => item.branchId === branch.branchId,
  )!.headNodeId;
  const beforeHash = hashFiles(env.saveDir);

  const invalidCases: Array<{
    changes: import("../src/timeline/types.js").CorrectionChange[];
    code: string;
  }> = [
    {
      changes: [
        {
          target: { kind: "unit.personnel", unitId: "blue-11acr" },
          expectedValue: 30,
          newValue: -1,
        },
      ],
      code: "NEGATIVE_BALANCE",
    },
    {
      changes: [
        {
          target: { kind: "unit.morale", unitId: "red-1st-armor" },
          expectedValue: "very-high",
          newValue: "low",
        },
      ],
      code: "CORRECTION_STALE_EXPECTED",
    },
    {
      changes: [
        {
          target: { kind: "unit.losses", unitId: "blue-11acr" },
          expectedValue: { personnel: 0, equipment: {} },
          newValue: { personnel: 400, equipment: {} },
        },
      ],
      code: "LOSS_EXCEEDS_AVAILABLE",
    },
    {
      changes: [
        {
          target: { kind: "unit.morale", unitId: "red-1st-armor" },
          expectedValue: "high",
          newValue: "low",
        },
        {
          target: { kind: "unit.equipment", unitId: "blue-11acr", model: "missing" },
          expectedValue: 0,
          newValue: 1,
        },
      ],
      code: "UNKNOWN_EQUIPMENT_MODEL",
    },
    {
      changes: [
        {
          target: { kind: "airbase.status", airbaseId: "blue-fulda-ab" },
          expectedValue: { status: "normal", repairHoursRemaining: 0 },
          newValue: { status: "damaged", repairHoursRemaining: -1 },
        },
      ],
      code: "INVALID_FACILITY_STATUS",
    },
  ];

  for (const [index, testCase] of invalidCases.entries()) {
    const preview = service.previewTimelineCorrection(env.host, {
      branchId: branch.branchId,
      changes: testCase.changes,
      reason: `非法用例 ${index}`,
    });
    assert.equal(preview.valid, false);
    assert.equal(
      preview.issues.some((issue) => issue.code === testCase.code),
      true,
      `${testCase.code}: ${JSON.stringify(preview.issues)}`,
    );
    assert.throws(
      () =>
        service.applyTimelineCorrection(env.host, {
          operationId: `invalid-${index}`,
          branchId: branch.branchId,
          changes: testCase.changes,
          reason: `非法用例 ${index}`,
        }),
      (error: unknown) => {
        const runtime = error as { code?: string; details?: { issues?: Array<{ code: string }> } };
        assert.equal(runtime.code, "CORRECTION_INVALID");
        assert.equal(
          runtime.details?.issues?.some((issue) => issue.code === testCase.code),
          true,
        );
        return true;
      },
    );
  }
  assert.deepEqual(hashFiles(env.saveDir), beforeHash, "非法组合不产生部分写入");
  // 跨局引用在预览中定位为未知单位，提交时整项拒绝。
  const crossPreview = service.previewTimelineCorrection(env.host, {
    branchId: branch.branchId,
    changes: [
      {
        target: { kind: "unit.morale", unitId: "../../other-campaign" } as never,
        expectedValue: "high",
        newValue: "low",
      },
    ],
    reason: "跨局",
  });
  assert.equal(crossPreview.valid, false);
  assert.equal(crossPreview.issues[0]?.code, "UNKNOWN_UNIT");
  assert.throws(
    () =>
      service.applyTimelineCorrection(env.host, {
        operationId: "cross-campaign",
        branchId: branch.branchId,
        changes: [
          {
            target: { kind: "unit.morale", unitId: "../../other-campaign" } as never,
            expectedValue: "high",
            newValue: "low",
          },
        ],
        reason: "跨局",
      }),
    { code: "CORRECTION_INVALID" },
  );
  // 减少已记损失须通过明确余额更正，首版拒绝整项并保留原损失账。
  const formalBranch = service.listTimelineNodes(env.host, {}).branches.find(
    (item) => item.isFormal,
  )!;
  const h24Branch = service.forkTimelineBranch(env.host, {
    operationId: "fork-h24-for-loss-reduction",
    sourceBranchId: formalBranch.branchId,
    sourceNodeId: service.listTimelineNodes(env.host, { branchId: formalBranch.branchId }).nodes.find(
      (item) => item.hour === 24,
    )!.nodeId,
  }).branch;
  const reduce = service.previewTimelineCorrection(env.host, {
    branchId: h24Branch.branchId,
    changes: [
      {
        target: { kind: "unit.losses", unitId: "blue-11acr" },
        expectedValue: { personnel: 3, equipment: { tank: 1 } },
        newValue: { personnel: 2, equipment: { tank: 1 } },
      },
    ],
    reason: "减少损失",
  });
  assert.equal(reduce.valid, false);
  assert.equal(reduce.issues[0]?.code, "LOSS_REDUCTION_UNSUPPORTED");
  const after = service.listTimelineNodes(env.host, { branchId: branch.branchId });
  assert.equal(after.formal.headNodeId, headBefore);
  assert.equal(
    after.branches.find((item) => item.branchId === branch.branchId)!.headNodeId,
    branchHeadBefore,
  );
});
