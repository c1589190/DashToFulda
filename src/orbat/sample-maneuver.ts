import type { SyntheticDivisionBuilder } from "./sample-builder.js";

function addPlatoon(
  b: SyntheticDivisionBuilder,
  parentId: string,
  id: string,
  name: string,
  branch: string,
  personnel: number,
  equipment: Record<string, number>,
  echelon: "platoon" | "section" = "platoon",
): string {
  return b.add(parentId, {
    id,
    name,
    shortName: name,
    echelon,
    branch,
    type: branch,
    personnel,
    equipment,
  });
}

function addBattalionHqCompany(
  b: SyntheticDivisionBuilder,
  bnId: string,
  kind: "tank" | "mech",
): string {
  const hqCo = b.add(bnId, {
    id: `${bnId}-hqco`,
    name: "营部连",
    shortName: "营部连",
    echelon: "company",
    branch: "headquarters",
    type: "headquarters",
    personnel: 0,
    equipment: {},
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-scout`, "侦察排", "recon", 24, {
    "m113-apc": 4,
    humvee: 2,
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-mortar`, "迫击炮排", "artillery", 24, {
    "m106-mortar": 4,
    "m125-mortar": 2,
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-antitank`, "反坦克排", "antiTank", 24, {
    "tow-missile": 4,
    "m113-apc": 4,
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-maintenance`, "维修排", "maintenance", 32, {
    "m88-recovery": 4,
    "m35-truck": 4,
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-medical`, "医疗排", "medical", 20, {
    "m113-ambulance": 2,
    humvee: 2,
  });
  addPlatoon(b, hqCo, `${bnId}-hqco-supply`, "补给运输排", "logistics", 36, {
    "m35-truck": 12,
    "fuel-tanker": 2,
    "ammo-truck": 2,
  });
  void kind;
  return hqCo;
}

export function buildTankBattalion(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const bn = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "armor",
    type: "armor",
    personnel: 24,
    equipment: { "m1-tank": 1, "m577-command": 2 },
  });
  addBattalionHqCompany(b, bn, "tank");
  b.addTemplate("us-tank-company", bn, {
    idPrefix: `${bn}-a`,
    name: "A坦克连",
    callsign: `${options.callsign}-A`,
  });
  b.addTemplate("us-tank-company", bn, {
    idPrefix: `${bn}-b`,
    name: "B坦克连",
    callsign: `${options.callsign}-B`,
  });
  b.addTemplate("us-tank-company", bn, {
    idPrefix: `${bn}-c`,
    name: "C坦克连",
    callsign: `${options.callsign}-C`,
  });
  return bn;
}

export function buildMechBattalion(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const bn = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "battalion",
    branch: "mechanizedInfantry",
    type: "mechanizedInfantry",
    personnel: 24,
    equipment: { "m577-command": 2, "m113-apc": 2 },
  });
  addBattalionHqCompany(b, bn, "mech");
  b.addTemplate("us-mech-company", bn, {
    idPrefix: `${bn}-a`,
    name: "A机步连",
    callsign: `${options.callsign}-A`,
  });
  b.addTemplate("us-mech-company", bn, {
    idPrefix: `${bn}-b`,
    name: "B机步连",
    callsign: `${options.callsign}-B`,
  });
  b.addTemplate("us-mech-company", bn, {
    idPrefix: `${bn}-c`,
    name: "C机步连",
    callsign: `${options.callsign}-C`,
  });
  return bn;
}

export function buildBrigade(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string; index: number },
): string {
  const bde = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "brigade",
    branch: "armor",
    type: "armor",
    personnel: 20,
    equipment: { "m577-command": 2, "m113-apc": 2, humvee: 2 },
  });
  const hqCo = b.add(bde, {
    id: `${options.id}-hqco`,
    name: "旅部连",
    shortName: "旅部连",
    echelon: "company",
    branch: "headquarters",
    type: "headquarters",
    personnel: 0,
    equipment: {},
  });
  addPlatoon(b, hqCo, `${options.id}-hqco-command`, "旅部指挥排", "headquarters", 20, {
    "m577-command": 2,
    humvee: 4,
    "an-vrc-radio": 2,
  });
  addPlatoon(b, hqCo, `${options.id}-hqco-signal`, "通信排", "signal", 18, {
    "an-vrc-radio": 8,
    humvee: 2,
  });
  addPlatoon(b, hqCo, `${options.id}-hqco-security`, "警卫排", "infantry", 18, {
    humvee: 4,
  });
  addPlatoon(b, hqCo, `${options.id}-hqco-supply`, "补给排", "logistics", 28, {
    "m35-truck": 8,
    "fuel-tanker": 1,
    "ammo-truck": 1,
  });
  const tankA = buildTankBattalion(b, bde, {
    id: `${options.id}-1bn`,
    name: `第${options.index * 2 - 1}坦克营`,
    callsign: `${options.callsign}-1`,
  });
  const tankB = buildTankBattalion(b, bde, {
    id: `${options.id}-2bn`,
    name: `第${options.index * 2}坦克营`,
    callsign: `${options.callsign}-2`,
  });
  buildMechBattalion(b, bde, {
    id: `${options.id}-3bn`,
    name: `第${options.index}机械化步兵营`,
    callsign: `${options.callsign}-3`,
  });
  void tankA;
  void tankB;
  return bde;
}
