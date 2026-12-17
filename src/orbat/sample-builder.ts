import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  normalizeEquipmentCatalog,
  type EquipmentCatalog,
} from "../formations/equipment.js";
import {
  findTemplate,
  instantiateTemplate,
  normalizeTemplateLibrary,
  type TemplateLibrary,
} from "../formations/templates.js";
import type {
  EchelonId,
  FormationDocument,
  FormationNode,
  FormationSource,
  Quantity,
} from "../formations/model.js";
import { digestOf } from "../storage/digest.js";

export const SAMPLE_SOURCE_NOTE =
  "合成验收样例：按 1980 年代美军装甲师组织风格估算，不代表真实第 3 装甲师战斗序列或历史实数。";
export const SAMPLE_STANDARD_NOTE = "合成标准编制估值（非历史实数）";

export function syntheticSource(): FormationSource {
  return { kind: "synthetic", note: SAMPLE_SOURCE_NOTE };
}

export function standardSource(): FormationSource {
  return { kind: "standard", note: SAMPLE_STANDARD_NOTE };
}

export function estimatedQuantity(value: number): Quantity {
  return {
    status: "estimated",
    value,
    basis: "合成验收样例估算（非历史实数）",
    source: { title: "DashToFulda 合成师级验收样例", method: "按组织风格与通用编制估算" },
  };
}

export function standardQuantity(value: number): Quantity {
  return {
    status: "known",
    value,
    basis: SAMPLE_STANDARD_NOTE,
    source: { title: "DashToFulda 合成标准编制", method: "标准模板数量" },
  };
}

export interface SampleResources {
  catalog: EquipmentCatalog;
  templates: TemplateLibrary;
}

export function loadSampleResources(assetsDir = resolve(process.cwd(), "assets")): SampleResources {
  const catalog = normalizeEquipmentCatalog(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/equipment-catalog.json"), "utf8")),
  );
  const templates = normalizeTemplateLibrary(
    JSON.parse(readFileSync(resolve(assetsDir, "orbat/templates/us-army-1980.json"), "utf8")),
  );
  return { catalog, templates };
}

export interface SampleNodeSpec {
  id: string;
  name: string;
  shortName?: string;
  callsign?: string;
  echelon: EchelonId;
  branch: string;
  type?: string;
  personnel: number;
  equipment?: Record<string, number>;
  metadata?: Record<string, unknown>;
}

function directOf(personnel: number, equipment: Record<string, number>, quantity: (value: number) => Quantity) {
  const equipmentQuantities: Record<string, Quantity> = {};
  for (const key of Object.keys(equipment).sort()) {
    equipmentQuantities[key] = quantity(equipment[key]!);
  }
  return { personnel: quantity(personnel), equipment: equipmentQuantities };
}

function convertIdealNode(node: FormationNode): FormationNode {
  const copy = structuredClone(node);
  copy.source = standardSource();
  copy.direct = {
    personnel: standardQuantity(node.direct.personnel.value ?? 0),
    equipment: Object.fromEntries(
      Object.entries(node.direct.equipment ?? {}).map(([key, quantity]) => [
        key,
        standardQuantity(quantity.value ?? 0),
      ]),
    ),
  };
  return copy;
}

export class SyntheticDivisionBuilder {
  readonly catalog: EquipmentCatalog;
  readonly templates: TemplateLibrary;
  readonly actualNodes: FormationNode[] = [];
  readonly idealNodes: FormationNode[] = [];
  private ids = new Set<string>();
  private counter = 0;

  constructor(resources: SampleResources) {
    this.catalog = resources.catalog;
    this.templates = resources.templates;
  }

  nextId(prefix: string): string {
    let id = "";
    do {
      this.counter += 1;
      id = `${prefix}-${String(this.counter).padStart(3, "0")}`;
    } while (this.ids.has(id));
    return id;
  }

  add(parentId: string | null, spec: SampleNodeSpec): string {
    if (this.ids.has(spec.id)) throw new Error(`样例节点 ID 重复：${spec.id}`);
    this.ids.add(spec.id);
    const equipment = spec.equipment ?? {};
    const node: FormationNode = {
      id: spec.id,
      parent_id: parentId,
      name: spec.name,
      ...(spec.shortName ? { short_name: spec.shortName } : {}),
      ...(spec.callsign ? { callsign: spec.callsign } : {}),
      side: "blue",
      country: "USA",
      system: "us-army",
      echelon: spec.echelon,
      branch: spec.branch,
      type: spec.type ?? spec.branch,
      direct: directOf(spec.personnel, equipment, estimatedQuantity),
      source: syntheticSource(),
      ...(spec.metadata ? { metadata: structuredClone(spec.metadata) } : {}),
    };
    this.actualNodes.push(node);
    this.idealNodes.push(convertIdealNode(node));
    return spec.id;
  }

  addTemplate(
    templateId: string,
    parentId: string,
    options: { idPrefix: string; name: string; callsign?: string; metadata?: Record<string, unknown> },
  ): string {
    const template = findTemplate(this.templates, templateId);
    const instantiated = instantiateTemplate(template, {
      side: "blue",
      system: "us-army",
      country: "USA",
      rootParentId: parentId,
      rootName: options.name,
      idPrefix: options.idPrefix,
      existingIds: this.ids,
      source: syntheticSource(),
      templateId,
    });
    for (const node of instantiated.tree.nodes) {
      if (this.ids.has(node.id)) throw new Error(`模板实例化 ID 冲突：${node.id}`);
      this.ids.add(node.id);
      if (node.id === instantiated.rootId) {
        if (options.callsign) node.callsign = options.callsign;
        if (options.metadata) node.metadata = { ...(node.metadata ?? {}), ...structuredClone(options.metadata) };
      }
      this.actualNodes.push(node);
      this.idealNodes.push(convertIdealNode(node));
    }
    return instantiated.rootId;
  }

  finish(options: {
    rootId: string;
    documentId: string;
    title: string;
    notice: string;
  }): FormationDocument {
    const catalogDigest = digestOf(this.catalog);
    const templatesDigest = digestOf(this.templates);
    return {
      schemaVersion: 2,
      documentId: options.documentId,
      root_id: options.rootId,
      nodes: this.actualNodes,
      ideal: {
        root_id: options.rootId,
        nodes: this.idealNodes,
      },
      metadata: {
        title: options.title,
        synthetic: true,
        notice: options.notice,
        sourceNote: SAMPLE_SOURCE_NOTE,
      },
      equipmentCatalogRef: {
        kind: "equipment-catalog",
        id: "dashfulda-equipment-catalog",
        version: this.catalog.version,
        digest: catalogDigest,
        source: "assets/orbat/equipment-catalog.json",
      },
      templatesRef: [
        {
          kind: "template-library",
          id: "us-army-1980",
          version: this.templates.version,
          digest: templatesDigest,
          source: "assets/orbat/templates/us-army-1980.json",
        },
      ],
    };
  }
}
