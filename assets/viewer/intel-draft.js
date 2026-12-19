// Import only a local working copy. The map, tasks and reports always come from the server.
const point = (p) =>
  p && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && Number.isFinite(p.lat) && Math.abs(p.lat) <= 85;
function validArea(a) {
  if (!a) return true;
  if (a.kind === "point") return point(a.point);
  if (a.kind === "circle") return point(a.center) && Number.isFinite(a.radiusKm) && a.radiusKm >= 0;
  return (
    ["polygon", "route"].includes(a.kind) && Array.isArray(a.points) && a.points.length >= 2 && a.points.every(point)
  );
}
function validUnit(u) {
  return (
    u &&
    ["red", "blue"].includes(u.side) &&
    typeof u.id === "string" &&
    !!u.id &&
    typeof u.description === "string" &&
    Number.isFinite(u.lastObservedHour) &&
    ["movement", "size", "designation", "suspectedArm", "identification", "status", "confidence"].every(
      (k) => u[k] === undefined || typeof u[k] === "string",
    ) &&
    Array.isArray(u.seats) &&
    u.seats.length &&
    u.seats.every((s) => ["hq", "fulda", "northag", "south"].some((r) => s === `${u.side}:${r}`)) &&
    (!u.estimatedPosition || point(u.estimatedPosition)) &&
    validArea(u.possibleActivityArea) &&
    Array.isArray(u.history) &&
    u.history.every((h) => h && Number.isFinite(h.atHour) && (!h.estimatedPosition || point(h.estimatedPosition)))
  );
}
export function readDraft(frame, raw) {
  const draft = JSON.parse(raw);
  if (
    !draft ||
    frame.view !== "gm" ||
    draft.kind !== "gm-intelligence-draft" ||
    draft.campaignId !== frame.campaignId ||
    frame.key !== draft.node ||
    frame.revision !== draft.revision ||
    frame.hour !== draft.hour
  )
    throw Error("战局、节点或版本不匹配");
  const { contacts, links } = draft;
  if (
    !Array.isArray(contacts) ||
    !contacts.every(validUnit) ||
    new Set(contacts.map((u) => `${u.side}:${u.id}`)).size !== contacts.length ||
    !Array.isArray(links) ||
    !links.every((l) => l && Array.isArray(l.targetUnitIds) && l.targetUnitIds.every((id) => typeof id === "string"))
  )
    throw Error("草稿包含无效情报记录");
  return { ...frame, contacts, links };
}
