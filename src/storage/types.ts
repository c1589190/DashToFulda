import type { CampaignState } from "../model/campaign.js";
import type { FrozenOrders } from "../orders/index.js";
import type { GmSignature } from "../simulation/signing.js";
import type { ReconPublication } from "../reconnaissance/types.js";
import type {
  PhaseOutcomeByPhase,
  RefereeInput,
  TimeWindow,
  TrialEvent,
  TrialPhase,
} from "../simulation/types.js";

export type StoredPhaseResult = {
  [P in TrialPhase]: {
    phase: P;
    window: TimeWindow;
    outcome: PhaseOutcomeByPhase[P];
  };
}[TrialPhase];

export interface StateSnapshotFile {
  schemaVersion: 1;
  kind: "opening" | "state";
  campaignId: string;
  hour: number;
  state: CampaignState;
}

export interface LastCommitReceipt {
  digest: string;
  openingHour: number;
  closingHour: number;
  trialId: string;
  committedAt: string;
}

export interface CurrentPointer {
  schemaVersion: 1;
  campaignId: string;
  hour: number;
  statePath: string;
  historyPaths: string[];
  lastCommit: LastCommitReceipt | null;
}

export interface RoundHistoryFile {
  schemaVersion: 1;
  campaignId: string;
  openingHour: number;
  closingHour: number;
  trialId: string;
  digest: string;
  signature: GmSignature;
  openingDigest: string;
  ordersDigest: string;
  refereeDigest: string;
  reconDigest?: string;
  reconPublication?: ReconPublication;
  frozenOrders: FrozenOrders;
  refereeInput: RefereeInput;
  phases: StoredPhaseResult[];
  events: TrialEvent[];
  stateAfter: CampaignState;
  committedAt: string;
  rulesVersion?: string;
  rulesDigest?: string;
  r1?: import("../simulation/r1-types.js").R1TrialSummary;
}

export interface RecoveryReport {
  orphanFiles: string[];
  tempFiles: string[];
}

export interface LoadedCampaign {
  pointer: CurrentPointer;
  state: CampaignState;
  recovery: RecoveryReport;
}
