import { z } from "zod";
import { digestOf } from "../storage/digest.js";

export const combatRuleVersion = z.enum(["traditional", "R1", "R2"]);
export type CombatRuleVersion = z.infer<typeof combatRuleVersion>;
export const adjudicationSource = z.enum(["manual", "rules", "imported"]);
export type AdjudicationSource = z.infer<typeof adjudicationSource>;
export interface CombatAdjudication {
  version: CombatRuleVersion;
  manifestDigest: string;
  source: AdjudicationSource;
  synthetic: boolean;
}

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);
const componentKind = z.enum(["equipment", "personnel", "scene", "intensity", "budget", "dice", "tactic"]);
const componentHeader = z.strictObject({
  kind: componentKind,
  version: revision,
  visibility: z.enum(["scenario", "host"]),
});
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const jsonValue: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), jsonObject,
]));
const jsonObject = z.record(z.string().refine(key => !["__proto__", "prototype", "constructor"].includes(key)), jsonValue);
export const combatComponentSchema = componentHeader.extend({ value: jsonObject });
export type CombatComponent = z.infer<typeof combatComponentSchema>;
const componentRef = componentHeader.extend({ digest, path: z.string() });

const manifestHeader = z.strictObject({
  schemaVersion: z.literal(1),
  version: combatRuleVersion,
  synthetic: z.boolean(),
  rules: jsonObject,
});
export const combatSelectionSchema = manifestHeader.extend({ components: z.array(combatComponentSchema).default([]) });
export type CombatSelection = z.infer<typeof combatSelectionSchema>;
export const combatManifestSchema = manifestHeader.extend({ components: z.array(componentRef) });
export type CombatManifest = z.infer<typeof combatManifestSchema>;
export const combatRuleRefSchema = z.strictObject({
  $resource: z.literal("combat-rules"),
  version: combatRuleVersion,
  digest,
  path: z.string(),
});
export type CombatRuleRef = z.infer<typeof combatRuleRefSchema>;

export function combatResourcePath(kind: "combat-rules" | "combat-components", hash: string): string {
  return `resources/${kind}/${hash}.json`;
}

export function makeCombatManifest(input: CombatSelection): CombatManifest {
  const { components, ...header } = combatSelectionSchema.parse(input);
  const refs = components.map(component => {
    const hash = digestOf(component);
    return {
      kind: component.kind, version: component.version, visibility: component.visibility,
      digest: hash, path: combatResourcePath("combat-components", hash),
    };
  });
  const manifest = { ...header, components: [...new Map(refs.map(ref => [ref.digest, ref])).values()]
    .sort((a, b) => a.digest.localeCompare(b.digest)) };
  if (manifest.rules.version !== undefined && manifest.rules.version !== manifest.version) {
    throw new Error("RULES_DIGEST_MISMATCH");
  }
  return manifest;
}

export function combatManifestRef(manifest: CombatManifest): CombatRuleRef {
  const hash = digestOf(manifest);
  return { $resource: "combat-rules", version: manifest.version, digest: hash, path: combatResourcePath("combat-rules", hash) };
}
