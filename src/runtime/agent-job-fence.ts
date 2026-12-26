import { AsyncLocalStorage } from 'node:async_hooks';
import type { SeatId } from '../model/types.js';
import type { Checkpoint } from './agent-job-store.js';

// 连续跨过翻译等 await，在实际业务落盘点核对所有权，而不是只检查模型响应。
type Fence = (seat: SeatId, receipt: NonNullable<Checkpoint['pending']>, write: () => void) => void;
export const jobFence = new AsyncLocalStorage<Fence>();
export const jobSeat = new AsyncLocalStorage<SeatId>();
export function fencedWrite(id: string, digest: string, chat: boolean, write: () => void) {
  const fence = jobFence.getStore(),
    seat = jobSeat.getStore();
  if (!fence || !seat) return write();
  fence(seat, { id, digest, chat }, write);
}
