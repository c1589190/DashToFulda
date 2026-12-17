import type { EquipmentCatalog } from "../formations/equipment.js";
import { equipmentName } from "../formations/equipment.js";
import type { AggregateQuantity, NodeSummary } from "../formations/model.js";
import type { StrengthSummary } from "../deployment/types.js";

export interface ViewQuantity {
  total: number;
  known: number;
  estimated: number;
  complete: boolean;
  unknown: number;
  ambiguous: number;
  missing: number;
}

export interface ViewEquipmentQuantity extends ViewQuantity {
  name: string;
}

export interface ViewStrength {
  personnel: ViewQuantity;
  equipment: Record<string, ViewEquipmentQuantity>;
  equipmentTotal: number;
  complete: boolean;
  unallocatedLoss: { personnel: number; equipment: Record<string, number> } | null;
}

export function emptyAggregate(): AggregateQuantity {
  return {
    total: 0,
    complete: true,
    knownValue: 0,
    estimatedValue: 0,
    hasUnknown: false,
    hasAmbiguous: false,
    missing: [],
  };
}

export function toQuantity(aggregate: AggregateQuantity | undefined): ViewQuantity {
  const item = aggregate ?? emptyAggregate();
  return {
    total: item.total,
    known: item.knownValue,
    estimated: item.estimatedValue,
    complete: item.complete,
    unknown: item.hasUnknown ? 1 : 0,
    ambiguous: item.hasAmbiguous ? 1 : 0,
    missing: item.missing.length,
  };
}

export function toStrength(
  summary: StrengthSummary | NodeSummary,
  catalog: EquipmentCatalog | undefined,
  includeZero: boolean,
): ViewStrength {
  const equipment: Record<string, ViewEquipmentQuantity> = {};
  let equipmentTotal = 0;
  for (const key of Object.keys(summary.equipment).sort()) {
    const item = summary.equipment[key]!;
    if (!includeZero && item.total === 0 && item.complete) continue;
    equipment[key] = {
      ...toQuantity(item),
      name: equipmentName(catalog, key),
    };
    equipmentTotal += item.total;
  }
  const unallocated =
    "unallocatedLoss" in summary ? summary.unallocatedLoss : undefined;
  const unallocatedLoss =
    unallocated && (unallocated.personnel > 0 || Object.values(unallocated.equipment).some((value) => value > 0))
      ? {
          personnel: unallocated.personnel,
          equipment: Object.fromEntries(
            Object.entries(unallocated.equipment).filter(([, value]) => value > 0),
          ),
        }
      : null;
  return {
    personnel: toQuantity(summary.personnel),
    equipment,
    equipmentTotal,
    complete:
      summary.personnel.complete &&
      Object.values(summary.equipment).every((item) => item.complete),
    unallocatedLoss,
  };
}

