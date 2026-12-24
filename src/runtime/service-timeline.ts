import { DecisionRuntimeChatService } from "./service-chat.js";
import { RuntimeError } from "./errors.js";
import type { Principal } from "./types.js";
import type { TimelineActor, TimelineDeps } from "../timeline/op-runner.js";
import {
  applyTimelineCorrection,
  compareTimelineNodes,
  forkBranch,
  getNode,
  listNodes,
  previewTimelineCorrection,
  upgradeTimeline,
} from "../timeline/service.js";
import {
  cancelReplay,
  getReplay,
  resumeReplay,
  startReplay,
} from "../timeline/replay.js";
import { activateBranch } from "../timeline/activate.js";
import { clearPreviewCachesFor } from "./command-preview-cache.js";
import type {
  ActivateInput,
  ApplyCorrectionInput,
  CancelReplayInput,
  CompareInput,
  ForkInput,
  GetNodeInput,
  GetReplayInput,
  ListNodesInput,
  PreviewCorrectionInput,
  ResumeReplayInput,
  StartReplayInput,
  UpgradeTimelineInput,
} from "../timeline/types.js";

export class DecisionRuntimeTimelineService extends DecisionRuntimeChatService {
  private timelineActor(principal: Principal): TimelineActor {
    const campaign = this.store.readCampaign();
    if (!campaign) throw new RuntimeError("WORK_NOT_INITIALIZED", "DM–GM 工作存档尚未初始化");
    const auth = this.ordinaryAuth(campaign, principal);
    auth.require("timeline.manage");
    if (!auth.host) {
      throw new RuntimeError("PERMISSION_DENIED", "当前身份无权访问主持分支资料");
    }
    const appointment = auth.appointmentFor("host");
    return {
      participantId: auth.participant.id,
      ...(appointment ? { appointmentId: appointment.appointmentId } : {}),
    };
  }

  protected timelineDeps(): TimelineDeps {
    return {
      saveDir: this.deps.saveDir,
      ...(this.deps.logger ? { logger: this.deps.logger } : {}),
      now: this.deps.now,
      ...(this.deps.timelineFaultInjector
        ? { faultInjector: this.deps.timelineFaultInjector }
        : {}),
    };
  }

  upgradeTimeline(principal: Principal, input: UpgradeTimelineInput) {
    return upgradeTimeline(this.timelineDeps(), this.timelineActor(principal), input);
  }

  listTimelineNodes(principal: Principal, input: ListNodesInput = {}) {
    this.timelineActor(principal);
    return listNodes(this.timelineDeps(), input);
  }

  getTimelineNode(principal: Principal, input: GetNodeInput) {
    this.timelineActor(principal);
    return getNode(this.timelineDeps(), input);
  }

  forkTimelineBranch(principal: Principal, input: ForkInput) {
    return forkBranch(this.timelineDeps(), this.timelineActor(principal), input);
  }

  previewTimelineCorrection(principal: Principal, input: PreviewCorrectionInput) {
    this.timelineActor(principal);
    return previewTimelineCorrection(this.timelineDeps(), input);
  }

  applyTimelineCorrection(principal: Principal, input: ApplyCorrectionInput) {
    return applyTimelineCorrection(this.timelineDeps(), this.timelineActor(principal), input);
  }

  startTimelineReplay(principal: Principal, input: StartReplayInput) {
    return startReplay(this.timelineDeps(), this.timelineActor(principal), input);
  }

  getTimelineReplay(principal: Principal, input: GetReplayInput) {
    this.timelineActor(principal);
    return getReplay(this.timelineDeps(), input);
  }

  resumeTimelineReplay(principal: Principal, input: ResumeReplayInput) {
    return resumeReplay(this.timelineDeps(), this.timelineActor(principal), input);
  }

  cancelTimelineReplay(principal: Principal, input: CancelReplayInput) {
    return cancelReplay(this.timelineDeps(), this.timelineActor(principal), input);
  }

  compareTimelineNodes(principal: Principal, input: CompareInput) {
    this.timelineActor(principal);
    return compareTimelineNodes(this.timelineDeps(), input);
  }

  activateTimelineBranch(principal: Principal, input: ActivateInput) {
    const result = activateBranch(this.timelineDeps(), this.timelineActor(principal), input);
    clearPreviewCachesFor(this.deps);
    return result;
  }
}
