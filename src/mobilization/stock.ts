import type { MobilizationStock } from "./types.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function numericValue(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (!isRecord(raw)) return undefined;
  if (typeof raw.total === "number" && Number.isFinite(raw.total)) return raw.total;
  if (typeof raw.value === "number" && Number.isFinite(raw.value)) return raw.value;
  if (typeof raw.count === "number" && Number.isFinite(raw.count)) return raw.count;
  if (typeof raw.quantity === "number") return raw.quantity;
  if (isRecord(raw.quantity)) return numericValue(raw.quantity);
  return undefined;
}

export function emptyStock(): MobilizationStock {
  return { personnel: 0, equipment: {} };
}

export function cloneStock(stock: MobilizationStock): MobilizationStock {
  return { personnel: stock.personnel, equipment: { ...stock.equipment } };
}

export function stockTotal(stock: MobilizationStock): number {
  return (
    stock.personnel +
    Object.values(stock.equipment).reduce((sum, value) => sum + value, 0)
  );
}

export function addStock(left: MobilizationStock, right: MobilizationStock): MobilizationStock {
  const equipment: Record<string, number> = { ...left.equipment };
  for (const [model, amount] of Object.entries(right.equipment)) {
    equipment[model] = (equipment[model] ?? 0) + amount;
  }
  return { personnel: left.personnel + right.personnel, equipment };
}

export function stockDelta(target: MobilizationStock, initial: MobilizationStock): MobilizationStock {
  const equipment: Record<string, number> = {};
  const models = new Set([...Object.keys(target.equipment), ...Object.keys(initial.equipment)]);
  for (const model of [...models].sort()) {
    equipment[model] = Math.max(0, (target.equipment[model] ?? 0) - (initial.equipment[model] ?? 0));
  }
  return {
    personnel: Math.max(0, target.personnel - initial.personnel),
    equipment,
  };
}

export function parseStock(raw: unknown): MobilizationStock | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { personnel: Math.max(0, raw), equipment: {} } : undefined;
  }
  if (!isRecord(raw)) return undefined;
  const personnelRaw = raw.personnel;
  const personnel = personnelRaw === undefined ? 0 : numericValue(personnelRaw) ?? 0;
  const equipment: Record<string, number> = {};
  const equipmentRaw = raw.equipment;
  if (Array.isArray(equipmentRaw)) {
    for (const item of equipmentRaw) {
      if (!isRecord(item)) continue;
      const model =
        (typeof item.equipmentId === "string" && item.equipmentId) ||
        (typeof item.model === "string" && item.model) ||
        (typeof item.id === "string" && item.id) ||
        (typeof item.name === "string" && item.name);
      const value = numericValue(item.quantity ?? item.count ?? item.value);
      if (!model || value === undefined) continue;
      const canonical = model.trim();
      if (!canonical) continue;
      equipment[canonical] = (equipment[canonical] ?? 0) + Math.max(0, value);
    }
  } else if (isRecord(equipmentRaw)) {
    for (const [model, rawQuantity] of Object.entries(equipmentRaw)) {
      const value = numericValue(rawQuantity);
      if (!model.trim() || value === undefined) continue;
      equipment[model] = (equipment[model] ?? 0) + Math.max(0, value);
    }
  }
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(equipment).sort()) sorted[key] = equipment[key]!;
  return { personnel: Math.max(0, personnel), equipment: sorted };
}

export function parseRatio(raw: unknown): number | undefined {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const numeric = Number(trimmed.replace(/%$/, ""));
    if (!Number.isFinite(numeric)) return undefined;
    return trimmed.endsWith("%") ? numeric / 100 : numeric > 1 ? numeric / 100 : numeric;
  }
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  return raw > 1 ? raw / 100 : raw;
}
