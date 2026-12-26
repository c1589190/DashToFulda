import { assertReadinessSecond, ReadinessError } from "../readiness/model.js";
import { computeR2ContactEpisodes, type R2ContactEpisode, type R2ContactWindow, type R2Trajectory } from "./r2-contacts.js";
import { interruptR2Movement, type R2MovementAftermath } from "./r2-movement-interruption.js";

export interface R2MovementInterruption {
  durationSeconds: number;
  aftermath: Readonly<Record<string, R2MovementAftermath>>;
}

/** 合成时序接口：裁判回调只看共同快照；独立于真实战果、库存核销和正式时钟。 */
export function scheduleR2Movement(input: {
  distanceModel?: 'range-v1';
  trajectories: readonly R2Trajectory[];
  round: R2ContactWindow;
  reviewSeconds?: readonly number[];
  review: (contact: Pick<R2ContactEpisode, "key" | "red" | "blue"> & { screen: boolean; encounter: boolean }, second: number) => R2MovementInterruption | undefined;
}) {
  let trajectories = structuredClone([...input.trajectories]);
  const revisions: Array<{ key: string; fromSecond: number; toSecond: number; aftermath: R2MovementInterruption["aftermath"] }> = [];
  const reviews: Array<{ key: string; second: number; interrupted: boolean }> = [];
  const busyUntil = new Map<string, number>();
  const invalidated = new Set<string>();
  const acted = new Set<string>();
  let cursor = input.round.fromSecond;
  for (const second of input.reviewSeconds ?? []) assertReadinessSecond(second);
  while (cursor < input.round.toSecond) {
    // 全窗口重算来源，保留已执行前缀。同一连续接触不因缩小扫描窗口而被重新编号。
    const episodes = computeR2ContactEpisodes(trajectories, input.round, input.distanceModel);
    const events = episodes.flatMap(episode => {
      const a = episode.red.deploymentId, b = episode.blue.deploymentId;
      if (acted.has(episode.key) || invalidated.has(a) || invalidated.has(b)) return [];
      const available = Math.max(episode.fromSecond, busyUntil.get(a) ?? 0, busyUntil.get(b) ?? 0);
      const seconds = new Set([available, ...episode.screen.map(row => row.fromSecond),
        ...episode.encounter.map(row => row.fromSecond), ...(input.reviewSeconds ?? [])]);
      return [...seconds].filter(second => second >= Math.max(cursor, available) && second < episode.toSecond)
        .map(second => ({ episode, second }));
    });
    const second = events.reduce((earliest, event) => Math.min(earliest, event.second), input.round.toSecond);
    if (second >= input.round.toSecond) break;
    const simultaneous = events.filter(event => event.second === second);
    const changes = simultaneous.flatMap(({ episode }) => {
      const contains = (row: R2ContactWindow) => row.fromSecond <= second && second < row.toSecond;
      const decision = input.review({ key: episode.key, red: { ...episode.red }, blue: { ...episode.blue },
        screen: episode.screen.some(contains), encounter: episode.encounter.some(contains) }, second);
      reviews.push({ key: episode.key, second, interrupted: decision !== undefined });
      return decision ? [{ episode, decision }] : [];
    });
    const occupied = new Set<string>();
    const pendingRevisions = new Map<string, ReturnType<typeof interruptR2Movement>>();
    for (const { episode, decision } of changes) {
      const toSecond = second + decision.durationSeconds;
      assertReadinessSecond(toSecond);
      const ids = [episode.red.deploymentId, episode.blue.deploymentId];
      if (!Number.isSafeInteger(decision.durationSeconds) || decision.durationSeconds <= 0 || toSecond > input.round.toSecond ||
          Object.keys(decision.aftermath).length !== ids.length || ids.some(id => !Object.hasOwn(decision.aftermath, id) || occupied.has(id))) {
        throw new ReadinessError("NEEDS_RULING", "同刻中断发生占用冲突、缺少双方回传或超出本轮时窗");
      }
      for (const id of ids) {
        const aftermath = decision.aftermath[id]!;
        const source = trajectories.find(row => row.deploymentId === id)!;
        const revision = interruptR2Movement(source, input.round, { fromSecond: second, toSecond, aftermath });
        pendingRevisions.set(id, revision);
        occupied.add(id);
        busyUntil.set(id, toSecond);
        if (aftermath !== "resume") invalidated.add(id);
      }
      revisions.push({ key: episode.key, fromSecond: second, toSecond, aftermath: structuredClone(decision.aftermath) });
      acted.add(episode.key);
    }
    trajectories = trajectories.map(row => {
      const updated = pendingRevisions.get(row.deploymentId);
      return updated ? { ...updated.trajectory, segments: [...updated.trajectory.segments, ...updated.pending] } : row;
    });
    cursor = second + 1;
  }
  return { trajectories, reviews, revisions, invalidated: [...invalidated].sort() };
}
