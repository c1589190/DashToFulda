import { resolve } from "node:path";
import {
  buildSampleDeployments,
  buildSampleState,
  buildSyntheticUsArmoredDivision,
} from "../src/orbat/sample-division.js";
import { loadSampleResources } from "../src/orbat/sample-builder.js";
import type { FormationDocument } from "../src/formations/index.js";

export function buildOpposingSampleState(assetsDir = resolve(process.cwd(), "assets")) {
  const resources = loadSampleResources(assetsDir);
  const document: FormationDocument = buildSyntheticUsArmoredDivision({ assetsDir }).document;
  document.nodes.push({
    id: "red-opfor",
    parent_id: document.root_id,
    name: "红方第1摩步分队（合成测试）",
    short_name: "红方第1摩步分队",
    callsign: "RED-1",
    echelon: "battalion",
    branch: "mechanizedInfantry",
    type: "mechanizedInfantry",
    direct: {
      personnel: { status: "known", value: 50 },
      equipment: { "m2-ifv": { status: "known", value: 4 } },
    },
    source: { kind: "synthetic", note: "仅用于对立阵营交战测试的合成单位" },
  });
  const deployments = buildSampleDeployments(document);
  deployments.entities.push({
    id: "red-opfor",
    name: "红方第1摩步分队（合成测试）",
    side: "red",
    kind: "detachment",
    formationNodeId: "red-opfor",
    location: { lon: 10.2, lat: 50.7 },
    source: "explicit",
  });
  const state = buildSampleState({ document, deployments });
  return { document, state, resources };
}
