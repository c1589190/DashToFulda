import type { SyntheticDivisionBuilder } from "./sample-builder.js";

function platoon(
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

function company(
  b: SyntheticDivisionBuilder,
  parentId: string,
  id: string,
  name: string,
  branch: string,
  personnel: number,
  equipment: Record<string, number>,
  echelon: "company" | "section" = "company",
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

export function buildMaintenanceBattalion(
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
    branch: "maintenance",
    type: "maintenance",
    personnel: 16,
    equipment: { "m577-command": 1, "m88-recovery": 2, "m35-truck": 2 },
  });
  const hq = company(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-recovery`, "抢修排", "maintenance", 24, {
    "m88-recovery": 4,
    "m35-truck": 2,
  });
  platoon(b, hq, `${options.id}-hq-supply`, "补给排", "logistics", 20, {
    "m35-truck": 4,
    "ammo-truck": 1,
  });
  for (const letter of ["A", "B", "C"]) {
    const repair = company(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}维修连`, "maintenance", 0, {});
    company(b, repair, `${repair}-hq`, "连部", "headquarters", 8, {
      "m577-command": 1,
      humvee: 1,
    }, "section");
    for (const index of [1, 2]) {
      platoon(b, repair, `${repair}-p${index}`, `第${index}维修排`, "maintenance", 20, {
        "m88-recovery": 2,
        "m35-truck": 2,
      });
    }
  }
  return bn;
}

export function buildSupplyTransportBattalion(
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
    branch: "logistics",
    type: "logistics",
    personnel: 16,
    equipment: { "m577-command": 1, "m35-truck": 2 },
  });
  const hq = company(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-ammo`, "弹药补给排", "logistics", 24, {
    "ammo-truck": 8,
    "m35-truck": 4,
  });
  platoon(b, hq, `${options.id}-hq-fuel`, "油料补给排", "logistics", 20, {
    "fuel-tanker": 6,
    "m35-truck": 2,
  });
  for (const letter of ["A", "B", "C"]) {
    const transport = company(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}运输连`, "logistics", 0, {});
    company(b, transport, `${transport}-hq`, "连部", "headquarters", 8, {
      "m577-command": 1,
      humvee: 1,
    }, "section");
    for (const index of [1, 2]) {
      platoon(b, transport, `${transport}-p${index}`, `第${index}运输排`, "logistics", 24, {
        "m35-truck": 8,
        "fuel-tanker": 2,
      });
    }
  }
  return bn;
}

export function buildMedicalBattalion(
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
    branch: "medical",
    type: "medical",
    personnel: 16,
    equipment: { "m577-command": 1, "m113-ambulance": 2 },
  });
  const hq = company(b, bn, `${options.id}-hq`, "营部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-treatment`, "治疗排", "medical", 18, {
    "m113-ambulance": 2,
    humvee: 2,
  });
  platoon(b, hq, `${options.id}-hq-supply`, "医疗补给排", "logistics", 16, {
    "m35-truck": 3,
  });
  for (const letter of ["A", "B", "C"]) {
    const medical = company(b, bn, `${options.id}-${letter.toLowerCase()}`, `${letter}医疗连`, "medical", 0, {});
    company(b, medical, `${medical}-hq`, "连部", "headquarters", 8, {
      "m113-ambulance": 1,
      humvee: 1,
    }, "section");
    for (const index of [1, 2]) {
      platoon(b, medical, `${medical}-p${index}`, `第${index}救护排`, "medical", 18, {
        "m113-ambulance": 2,
        humvee: 2,
      });
    }
  }
  return bn;
}

export function buildDiscom(
  b: SyntheticDivisionBuilder,
  parentId: string,
  options: { id: string; name: string; callsign: string },
): string {
  const discom = b.add(parentId, {
    id: options.id,
    name: options.name,
    shortName: options.name,
    callsign: options.callsign,
    echelon: "brigade",
    branch: "logistics",
    type: "logistics",
    personnel: 16,
    equipment: { "m577-command": 1, "m35-truck": 2, humvee: 2 },
  });
  const hq = company(b, discom, `${options.id}-hq`, "司令部连", "headquarters", 0, {});
  platoon(b, hq, `${options.id}-hq-security`, "警卫排", "infantry", 16, { humvee: 4 });
  platoon(b, hq, `${options.id}-hq-signal`, "通信排", "signal", 16, {
    "an-vrc-radio": 4,
    humvee: 2,
  });
  buildMaintenanceBattalion(b, discom, {
    id: `${options.id}-maint`,
    name: "第3维修营",
    callsign: `${options.callsign}-M`,
  });
  buildSupplyTransportBattalion(b, discom, {
    id: `${options.id}-supply`,
    name: "第3补给运输营",
    callsign: `${options.callsign}-S`,
  });
  buildMedicalBattalion(b, discom, {
    id: `${options.id}-med`,
    name: "第3医疗营",
    callsign: `${options.callsign}-MED`,
  });
  const mp = company(b, discom, `${options.id}-mp`, "第3宪兵连", "infantry", 0, {});
  company(b, mp, `${mp}-hq`, "连部", "headquarters", 8, { humvee: 1 }, "section");
  for (const index of [1, 2]) {
    platoon(b, mp, `${mp}-p${index}`, `第${index}宪兵排`, "infantry", 16, { humvee: 4 });
  }
  const chemical = company(b, discom, `${options.id}-chem`, "第3防化连", "chemical", 0, {});
  company(b, chemical, `${chemical}-hq`, "连部", "headquarters", 8, { humvee: 1 }, "section");
  for (const index of [1, 2]) {
    platoon(b, chemical, `${chemical}-p${index}`, `第${index}防化排`, "chemical", 12, {
      "m35-truck": 2,
      humvee: 1,
    });
  }
  return discom;
}
