import type { EquipmentCatalog } from "../formations/equipment.js";
import type { FormationDocument, FormationTree } from "../formations/model.js";
import type { TemplateLibrary } from "../formations/templates.js";
import type { Side } from "../model/types.js";
import type { Logger } from "../logging/logger.js";

export type OrbatFormat = "native" | "legacy-v1" | "raw-tree" | "mil-org" | "mil-bundle" | "nested-native";

export interface InteropReportItem {
  code: string;
  message: string;
  count?: number;
  detail?: string;
}

export interface OrbatImportOptions {
  side?: Side;
  system?: string;
  country?: string;
  name?: string;
  documentId?: string;
  idPrefix?: string;
  catalog?: EquipmentCatalog;
  templates?: TemplateLibrary;
  logger?: Logger;
}

export interface ImportedOrbatDocument {
  document: FormationDocument;
  name: string;
  sourceFormat: OrbatFormat;
  idMapping: Record<string, string>;
  equipmentMapping: Record<string, string>;
  lossReport: InteropReportItem[];
}

export interface OrbatImportResult {
  format: OrbatFormat;
  documents: ImportedOrbatDocument[];
  catalog?: EquipmentCatalog;
  templates?: TemplateLibrary;
  idMapping: Record<string, string>;
  equipmentMapping: Record<string, string>;
  lossReport: InteropReportItem[];
}

export interface OrbatExportOptions {
  name?: string;
  catalog?: EquipmentCatalog;
  templates?: TemplateLibrary;
  now?: number;
}

export interface OrbatExportResult {
  format: "native" | "mil-org" | "mil-bundle";
  payload: unknown;
  lossReport: InteropReportItem[];
}

export interface OrbatNativePayload {
  format: "orbat-native-v2";
  schemaVersion: 2;
  document: FormationDocument;
  equipmentCatalog?: EquipmentCatalog;
  templates?: TemplateLibrary;
}

export type ParsedTreeInput = FormationTree | {
  root?: unknown;
  data?: unknown;
  children?: unknown;
  [key: string]: unknown;
};
