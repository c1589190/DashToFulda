import { z } from "zod";
import { assertReadinessSecond, ReadinessError, type RouteAccess } from "./model.js";

const id = z.string().regex(/^[A-Za-z0-9._:-]{1,96}$/);
const capacity = z.number().finite().nonnegative().max(1e9);
const graphSchema = z.strictObject({
  revision: id,
  coverage: z.strictObject({ supply: z.boolean(), withdrawal: z.boolean() }),
  nodes: z.array(z.strictObject({ id, depotCapacity: capacity.optional(), withdrawalExit: z.boolean().optional() })),
  lanes: z.array(z.strictObject({ id, from: id, to: id, supplyCapacity: capacity,
    withdrawalOpen: z.boolean() })),
});
export type ReadinessGraph = z.infer<typeof graphSchema>;

/** 抽象剧本通路的容量核账：共享路段只计一次，最多计算至正常补入门槛。 */
function availableSupply(graph: ReadinessGraph, destination: number, nodes: Map<string, number>, required: number): number {
  const source = nodes.size;
  type Link = { to: number; capacity: number; reverse: number };
  const edges: Link[][] = Array.from({ length: source + 1 }, () => []);
  function add(from: number, to: number, amount: number) {
    if (from === to || amount <= 0) return;
    edges[from]!.push({ to, capacity: amount, reverse: edges[to]!.length });
    edges[to]!.push({ to: from, capacity: 0, reverse: edges[from]!.length - 1 });
  }
  for (const node of graph.nodes) add(source, nodes.get(node.id)!, node.depotCapacity ?? 0);
  for (const lane of graph.lanes) add(nodes.get(lane.from)!, nodes.get(lane.to)!, lane.supplyCapacity);
  let total = 0;
  while (total < required) {
    const visited = new Map<number, { from: number; link: Link }>();
    const queue = [source];
    for (let index = 0; index < queue.length && !visited.has(destination); index++) {
      const from = queue[index]!;
      for (const link of edges[from]!) {
        if (!(link.capacity > 0) || link.to === source || visited.has(link.to)) continue;
        visited.set(link.to, { from, link });
        queue.push(link.to);
      }
    }
    if (!visited.has(destination)) break;
    let delta = required - total;
    for (let at = destination; at !== source; at = visited.get(at)!.from) delta = Math.min(delta, visited.get(at)!.link.capacity);
    for (let at = destination; at !== source; ) {
      const { from, link } = visited.get(at)!;
      link.capacity -= delta;
      edges[at]![link.reverse]!.capacity += delta;
      at = from;
    }
    if (total + delta === total) break; // 极小数不允许造成死循环。
    total += delta;
  }
  return total;
}

export function assessReadinessRoutes(input: unknown, at: { nodeId: string; second: number; normalCapacity: number }): RouteAccess {
  assertReadinessSecond(at.second);
  const parsed = graphSchema.safeParse(input);
  if (!parsed.success || !capacity.safeParse(at.normalCapacity).success || at.normalCapacity <= 0) {
    throw new ReadinessError("NEEDS_RULING", "缺少有效的节点、通路容量或正常补给判据");
  }
  const graph = parsed.data;
  const nodes = new Map(graph.nodes.map((node, index) => [node.id, index]));
  const destination = nodes.get(at.nodeId);
  if (destination === undefined || nodes.size !== graph.nodes.length ||
      new Set(graph.lanes.map(lane => lane.id)).size !== graph.lanes.length ||
      graph.lanes.some(lane => !nodes.has(lane.to) || !nodes.has(lane.from))) {
    throw new ReadinessError("NEEDS_RULING", "通路图缺节点、存在重复记录或引用不完整");
  }
  const lanes = new Map<string, string[]>();
  for (const lane of graph.lanes) {
    if (!lane.withdrawalOpen) continue;
    const targets = lanes.get(lane.from) ?? [];
    targets.push(lane.to);
    lanes.set(lane.from, targets);
  }
  const exits = new Set(graph.nodes.filter(node => node.withdrawalExit).map(node => node.id));
  const seen = new Set([at.nodeId]);
  for (const node of seen) {
    if (exits.has(node)) break;
    for (const next of lanes.get(node) ?? []) seen.add(next);
  }
  const withdrawal = [...seen].some(node => exits.has(node)) ? "open" : graph.coverage.withdrawal ? "blocked" : "unknown";
  const throughput = availableSupply(graph, destination, nodes, at.normalCapacity);
  if ((throughput < at.normalCapacity && !graph.coverage.supply) || (throughput === 0 && withdrawal === "unknown")) {
    throw new ReadinessError("NEEDS_RULING", "通路覆盖不全，不能判定补给或包围状态");
  }
  return {
    supply: throughput === 0 ? "cutoff" : throughput < at.normalCapacity ? "limited" : "normal",
    withdrawal, throughput, evaluatedSecond: at.second, source: { kind: "graph", revision: graph.revision },
  };
}
