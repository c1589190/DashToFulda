import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const id = z.string().min(1);
const schema = z.object({
  campaignId: id,
  groups: z.array(z.object({
    code: id, name: id, anchor: id.optional(), headquarters: z.boolean().optional(),
    members: z.array(id).default([]), estimated: z.array(id).default([]),
  })),
});

// This overlay describes the scenario's organic formations only. It never changes seat authority.
export function commandGroups(scenarioDir: string) {
  const file = resolve(scenarioDir, 'command-groups.json');
  if (!existsSync(file)) return () => {};
  const { campaignId, groups } = schema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const index = new Map<string, {code:string; name:string; role:string; estimated:boolean}>();
  const codes = new Set<string>();
  for (const g of groups) {
    if (codes.has(g.code)) throw Error('重复的编制代号');
    codes.add(g.code);
    const ids = [...(g.anchor ? [g.anchor] : []), ...g.members, ...g.estimated];
    for (const unit of ids) {
      if (index.has(unit)) throw Error('重复的编制归属');
      const role = unit === g.anchor ? (g.headquarters ? 'hq' : 'proxy') : 'member';
      index.set(unit, {code:g.code, name:g.name, role, estimated:g.estimated.includes(unit)});
    }
  }
  // Decorate only already-projected units. No lists or identifiers of unseen units are returned.
  return (campaign: string, units: readonly {id:string}[]) => {
    if (campaign !== campaignId) return;
    for (const unit of units) {
      const group = index.get(unit.id);
      if (group) Object.assign(unit, {commandGroup:group});
    }
  };
}
