import type { CommandToolBudget } from "./agent-tool-executor.js";
import { resolveCommandToolBudget } from "./agent-tool-executor.js";
import { performance } from "node:perf_hooks";
import type { Logger } from "../logging/logger.js";
import { loadPublishedCampaign } from "../storage/campaign-store.js";
import { RuntimeError, toRuntimeError } from "./errors.js";
import {
  executeCampaignOp,
  executeRoundOp,
  ordinaryAuth,
  authenticateToken,
  requireOperationId,
  inputDigest,
  replayReceipt,
  makeReceipt,
} from "./core.js";
import type { RunContext, ServiceDeps } from "./core.js";
import { getHostCombatRules, previewHostCombatRules } from "./host-combat-rules.js";
import { WorkStore } from "./store.js";
import { seatR2Power } from "./r2-power-projection.js";
import { deployedTactics, orderTacticCatalog, previewOrderTactics, setOrderTactic, setOrderTacticBatch, type SetOrderTacticInput,
  type PreviewOrderTacticInput, type SetOrderTacticBatchInput } from "./order-tactics.js";
import type { SeatId } from "../model/types.js";
import type { CampaignWorkFile, OperationReceipt, Principal } from "./types.js";
import {
  participantAssign,
  participantRevoke,
  type AssignParticipantInput,
  type RevokeParticipantInput,
} from "./participants.js";
import {
  grantDelegation,
  revokeDelegation,
  type GrantDelegationInput,
} from "./delegations.js";
import { generateCredential, credentialHash } from "./credentials.js";
import type { RoundWorkFile } from "./work-types.js";
import type { ReconRules } from "../reconnaissance/types.js";
import type { Side } from "../model/types.js";

export interface DecisionRuntimeOptions {
  externalCommand?: boolean;
  saveDir: string;
  authorityRoot?: string;
  logger?: Logger;
  now?: () => string;
  translationModel?: import("./command-translation.js").CommandTranslationModel;
  assessmentModel?: import("./command-assessment.js").CommandAssessmentModel;
  commandToolBudget?: Partial<CommandToolBudget>;
  timelineFaultInjector?: import("../timeline/types.js").TimelineFaultInjector;
  commitFaultInjector?: ServiceDeps["commitFaultInjector"];
}

export interface BootstrapHostInput {
  id?: string;
  displayName?: string;
  credential?: string;
}

export interface OpenRoundInput {
  operationId: string;
  openingHour?: number;
  reconRules?: ReconRules;
  reconDeadlineHour?: number;
  availableSorties?: Partial<Record<Side, number>>;
}

export class DecisionRuntimeServiceBase {
  readonly deps: ServiceDeps;
  readonly store: WorkStore;
  private readonly externalCommand: boolean;

  constructor(options: DecisionRuntimeOptions) {
    const store = new WorkStore(options.saveDir,{authorityRoot:options.authorityRoot});
    this.store = store;
    const stored=store.readCampaign();
    this.externalCommand = options.externalCommand ?? stored?.externalCommand ?? false;
    if(stored?.externalCommand && !this.externalCommand)throw new RuntimeError('INVALID_ROUND_STATE','外部指挥档不能切回普通指挥入口');
    if(this.externalCommand && (options.translationModel || options.assessmentModel))throw new RuntimeError('PERMISSION_DENIED','外部指挥档禁止内置模型');
    if (this.externalCommand && stored && !stored.externalCommand) {
      throw new RuntimeError('INVALID_ROUND_STATE','旧局请使用原入口恢复，外部双席请另开新局');
    }
    this.deps = {
      saveDir: options.saveDir,
      store,
      ...(options.logger ? { logger: options.logger } : {}),
      now: options.now ?? (() => new Date().toISOString()),
      ...(options.translationModel ? { translationModel: options.translationModel } : {}),
      ...(options.assessmentModel ? { assessmentModel: options.assessmentModel } : {}),
      ...(options.commandToolBudget ? { commandToolBudget: options.commandToolBudget } : {}),
      ...(options.timelineFaultInjector ? { timelineFaultInjector: options.timelineFaultInjector } : {}),
      ...(options.commitFaultInjector ? { commitFaultInjector: options.commitFaultInjector } : {}),
    };
  }

  setCommandTranslationModel(
    model: import("./command-translation.js").CommandTranslationModel,
  ): void {
    if(this.externalCommand)throw new RuntimeError('PERMISSION_DENIED','外部指挥档禁止内置模型');
    this.deps.translationModel = model;
  }

  getCommandTranslationModel():
    | import("./command-translation.js").CommandTranslationModel
    | undefined {
    return this.deps.translationModel;
  }

  setCommandAssessmentModel(
    model: import("./command-assessment.js").CommandAssessmentModel,
  ): void {
    if(this.externalCommand)throw new RuntimeError('PERMISSION_DENIED','外部指挥档禁止内置模型');
    this.deps.assessmentModel = model;
  }

  getCommandAssessmentModel():
    | import("./command-assessment.js").CommandAssessmentModel
    | undefined {
    return this.deps.assessmentModel;
  }

  setCommandToolBudget(budget: Partial<CommandToolBudget>): void {
    this.deps.commandToolBudget = budget;
  }

  getCommandToolBudget(): CommandToolBudget | undefined {
    return this.deps.commandToolBudget
      ? resolveCommandToolBudget(this.deps.commandToolBudget)
      : undefined;
  }

  protected officialHour(): number {
    return loadPublishedCampaign(this.deps.saveDir, { log: false }).state.hour;
  }

  // Resolve the live round, never a client-supplied historical hour, for isolation.
  protected ordinaryAuth(campaign: CampaignWorkFile, principal: Principal) {
    return ordinaryAuth(this.deps, campaign, principal);
  }

  private requireOrdinaryAccess(principal: Principal, round: RoundWorkFile | null) {
    if (round?.review?.reviewerId === principal.participantId && round.phase !== 'published') {
      throw new RuntimeError('PERMISSION_DENIED', '本轮独审员请通过 review_get 读取获准的审核材料');
    }
  }

  protected roundFor(input: { openingHour?: number; operationId?: string }): number {
    if (input.openingHour !== undefined) return input.openingHour;
    if (input.operationId) {
      for (const hour of this.store.listRoundHours().reverse()) {
        const round = this.store.readRound(hour);
        if (round?.receipts[input.operationId]) return hour;
      }
    }
    const officialHour = this.officialHour();
    if (this.store.readRound(officialHour)) return officialHour;
    const latest = this.store
      .listRoundHours()
      .reverse()
      .map((hour) => this.store.readRound(hour))
      .find(
        (round) =>
          round !== null && round.phase === "published" && round.targetHour === officialHour,
      );
    return latest ? latest.openingHour : officialHour;
  }

  bootstrapHost(input: BootstrapHostInput = {}) {
    if (this.store.exists()) {
      throw new RuntimeError("WORK_ALREADY_INITIALIZED", "DM–GM 工作存档已初始化");
    }
    const loaded = loadPublishedCampaign(this.deps.saveDir, { log: false });
    const state = loaded.state;
    const now = this.deps.now();
    const participantId = input.id?.trim() || "host-1";
    const credential = input.credential?.trim() || generateCredential();
    if (credential.length < 8) {
      throw new RuntimeError("INVALID_RUNTIME_INPUT", "连接凭据长度不足");
    }
    const campaign: CampaignWorkFile = {
      ...(this.externalCommand ? {externalCommand:true} : {}),
      schemaVersion: 1,
      campaignId: state.campaignId,
      version: 1,
      createdAt: now,
      updatedAt: now,
      participants: {
        [participantId]: {
          id: participantId,
          displayName: input.displayName?.trim() || "主推",
          kind: "human",
          status: "active",
          credentialHash: credentialHash(credential),
          credentialIssuedAt: now,
          createdAt: now,
        },
      },
      appointments: [
        {
          appointmentId: "appointment-1",
          participantId,
          role: "host",
          status: "active",
          assignedAt: now,
          assignedBy: participantId,
        },
      ],
      delegations: [],
      memories: [],
      nextSequence: 1,
      receipts: {},
    };
    this.store.writeCampaign(campaign);
    this.deps.logger?.info("runtime.bootstrap", {
      operation: "runtime",
      result: "ok",
      campaignId: state.campaignId,
      gameHour: state.hour,
      counts: { participants: 1, appointments: 1 },
    });
    return {
      campaignId: state.campaignId,
      participant: {
        id: participantId,
        displayName: campaign.participants[participantId]!.displayName,
        kind: "human",
        status: "active",
      },
      appointment: campaign.appointments[0]!,
      credential,
    };
  }

  authenticate(token: string): Principal {
    return authenticateToken(this.deps, token).principal;
  }

  authenticateDetail(token: string) {
    return authenticateToken(this.deps, token);
  }

  protected campaignOp<T>(
    principal: Principal,
    method: string,
    input: object,
    handler: (ctx: RunContext) => T,
    options: { skipEntityVersion?: boolean } = {},
  ): T {
    const campaign = this.store.readCampaign();
    if (campaign) this.ordinaryAuth(campaign, principal);
    return executeCampaignOp(this.deps, principal, method, input, handler, options);
  }

  protected roundOp<T>(
    principal: Principal,
    openingHour: number,
    method: string,
    input: object,
    handler: (ctx: RunContext & { round: RoundWorkFile }) => T,
  ): T {
    // Check before the operation-receipt replay path, then again on the locked round.
    if (method !== 'review_act') {
      const campaign = this.store.readCampaign();
      if (campaign) this.ordinaryAuth(campaign, principal);
    }
    return executeRoundOp(this.deps, principal, openingHour, method, input, ctx => {
      if (method !== 'review_act') this.requireOrdinaryAccess(principal, ctx.round);
      return handler(ctx);
    });
  }

  private tacticContext(principal: Principal): RunContext {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    return { deps: this.deps, campaign, auth: this.ordinaryAuth(campaign, principal) };
  }

  getSeatCombatPower(principal: Principal, input: { seat: SeatId; deploymentId: string }) {
    return seatR2Power(this.tacticContext(principal), input);
  }

  getDeployedTactics(principal: Principal, input: { seat: SeatId }) {
    return deployedTactics(this.tacticContext(principal), input.seat);
  }

  getCommandTactics(principal: Principal, input: { seat: SeatId }) {
    return orderTacticCatalog(this.tacticContext(principal), input.seat);
  }

  getCombatRules(principal: Principal) {
    return getHostCombatRules(this.tacticContext(principal));
  }

  previewCombatRules(principal: Principal, input: { selection?: unknown }) {
    return previewHostCombatRules(this.tacticContext(principal), input);
  }

  previewCommandTactics(principal: Principal, input: PreviewOrderTacticInput) {
    return previewOrderTactics(this.tacticContext(principal), input);
  }

  setCommandTacticBatch(principal: Principal, input: SetOrderTacticBatchInput) {
    return this.campaignOp(principal, "command_tactic_set_batch", input, ctx => setOrderTacticBatch(ctx, input));
  }

  setCommandTactic(principal: Principal, input: SetOrderTacticInput) {
    return this.campaignOp(principal, "command_tactic_set", input, ctx => setOrderTactic(ctx, input));
  }

  assignParticipant(principal: Principal, input: AssignParticipantInput) {
    return this.campaignOp(principal, "participant_assign", input, (ctx) =>
      participantAssign(ctx, input),
    );
  }

  revokeParticipant(principal: Principal, input: RevokeParticipantInput) {
    return this.campaignOp(principal, "participant_revoke", input, (ctx) =>
      participantRevoke(ctx, input),
    );
  }

  grantDelegation(principal: Principal, input: GrantDelegationInput) {
    return this.campaignOp(principal, "delegation_grant", input, (ctx) =>
      grantDelegation(ctx, input),
    );
  }

  revokeDelegation(
    principal: Principal,
    input: { operationId: string; expectedVersion?: number; delegationId: string; reason?: string },
  ) {
    return this.campaignOp(principal, "delegation_revoke", input, (ctx) =>
      revokeDelegation(ctx, input),
    );
  }
}
