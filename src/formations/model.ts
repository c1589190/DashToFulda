import type { Side } from "../model/types.js";
import type { FormationTraining } from "./combat-definition.js";
import type { MixedTraining } from "./combat-training.js";

export type QuantityStatus = "known" | "estimated" | "unknown" | "ambiguous";

export interface QuantitySource {
  title?: string;
  url?: string;
  page?: string;
  date?: string;
  method?: string;
  note?: string;
  [key: string]: unknown;
}

export interface Quantity {
  status: QuantityStatus;
  /** status 为 known/estimated 时为非负有限数；unknown/ambiguous 不自动补零。 */
  value?: number;
  /** 估算或旧资料依据说明。 */
  basis?: string;
  /** 估算置信度 0..1。 */
  confidence?: number;
  /** 缺报或歧义备注。 */
  note?: string;
  /** 数量来源（可选，允许结构化对象）。 */
  source?: QuantitySource | string;
}

export interface DirectQuantities {
  personnel: Quantity;
  equipment?: Record<string, Quantity>;
}

export type EchelonId =
  | "theater"
  | "armyGroup"
  | "army"
  | "corps"
  | "division"
  | "brigade"
  | "regiment"
  | "battalion"
  | "company"
  | "platoon"
  | "section"
  | "squad"
  | "team"
  | "individual";

export interface FormationSymbol {
  sidc?: string;
  type?: string;
  modifiers?: Record<string, string>;
  [key: string]: unknown;
}

export interface FormationSource {
  kind: "synthetic" | "estimate" | "unknown" | "actual" | "standard" | "historic" | "legacy" | string;
  note?: string;
  title?: string;
  url?: string;
  date?: string;
  method?: string;
  [key: string]: unknown;
}

export interface ResourceRef {
  kind?: string;
  id: string;
  version: string | number;
  digest: string;
  source?: string;
}

export interface FormationNode {
  id: string;
  parent_id: string | null;
  name?: string;
  short_name?: string;
  callsign?: string;
  side?: Side;
  country?: string;
  system?: string;
  echelon?: EchelonId;
  branch?: string;
  type?: string;
  symbol?: FormationSymbol;
  direct: DirectQuantities;
  training?: FormationTraining;
  mixedTraining?: MixedTraining;
  template_id?: string;
  source?: FormationSource;
  metadata?: Record<string, unknown>;
  layout?: "h" | "v";
}

export interface FormationTree {
  root_id: string;
  nodes: FormationNode[];
  schemaVersion?: number;
  documentId?: string;
  metadata?: Record<string, unknown>;
}

export interface FormationDocument extends FormationTree {
  ideal?: FormationTree;
  equipmentCatalogRef?: ResourceRef;
  templatesRef?: ResourceRef[];
}

export type FormationErrorCode =
  | "DUPLICATE_FORMATION_NODE"
  | "FORMATION_CYCLE"
  | "UNKNOWN_FORMATION_PARENT"
  | "UNKNOWN_FORMATION_ROOT"
  | "INVALID_QUANTITY"
  | "MULTIPLE_ROOTS"
  | "INVALID_ECHELON"
  | "INVALID_SIDE"
  | "CROSS_SIDE_PARENT"
  | "UNKNOWN_FORMATION_NODE"
  | "ROOT_NODE_PROTECTED"
  | "HAS_CHILDREN"
  | "INVALID_OPERATION"
  | "CYCLE_MOVE"
  | "INVALID_TEMPLATE"
  | "INVALID_CATALOG"
  | "DUPLICATE_EQUIPMENT";

export class FormationError extends Error {
  readonly code: FormationErrorCode;
  readonly nodeId?: string;

  constructor(code: FormationErrorCode, message: string, nodeId?: string) {
    super(message);
    this.name = "FormationError";
    this.code = code;
    this.nodeId = nodeId;
  }
}

export interface MissingQuantity {
  nodeId: string;
  item: string;
  status: "unknown" | "ambiguous";
  note?: string;
}

export interface AggregateQuantity {
  /** 已知与估算数量之和；未知/歧义不补零。 */
  total: number;
  /** 所有来源均为已知或估算时为 true。 */
  complete: boolean;
  knownValue: number;
  estimatedValue: number;
  hasUnknown: boolean;
  hasAmbiguous: boolean;
  missing: MissingQuantity[];
}

export interface NodeSummary {
  nodeId: string;
  personnel: AggregateQuantity;
  equipment: Record<string, AggregateQuantity>;
  includedNodeIds: string[];
  /** 本级直属数量的原始记录（不参与递归）。 */
  direct?: {
    personnel: Quantity;
    equipment: Record<string, Quantity>;
  };
}

export interface DocumentSummary {
  actual: NodeSummary;
  ideal?: NodeSummary;
}
