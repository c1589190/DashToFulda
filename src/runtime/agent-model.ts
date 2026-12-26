import type { SeatId } from "../model/types.js";
import type { SeatLetterRecord } from "./work-types.js";
import type { ChatContextView } from "./chat-types.js";

export type AgentStage = "recon" | "orders";

export interface AgentLetterAction {
  toSeat: SeatId;
  text: string;
  kind?: "letter" | "todo";
  replyTo?: string;
  requiresReply?: boolean;
  /** 稳定幂等键；相同目标、正文与键在重启后复用同一操作编号。 */
  key?: string;
}

export interface AgentChatAction {
  text: string;
  mentions?: SeatId[];
  replyTo?: string;
  /** 稳定幂等键；相同动作在重启后复用同一群聊操作编号。 */
  key?: string;
}

export interface AgentModelMemory {
  facts: string[];
  decisions: string[];
  commitments: string[];
  openItems: string[];
}

export interface SeatModelContext {
  seat: SeatId;
  participantId: string;
  appointmentId?: string;
  stage: AgentStage;
  campaignId: string;
  openingHour: number;
  mode?: "deliberate" | "decide";
  step: number;
  budgetRemaining: number;
  briefing: Record<string, unknown>;
  activity: Record<string, unknown>;
  inbox: SeatLetterRecord[];
  sent: SeatLetterRecord[];
  chat: ChatContextView;
  memory: AgentModelMemory;
  modelName?: string;
  signal?: AbortSignal;
  onUsage?: (tokens: number) => void;
}

export interface SeatModelReply {
  memo?: string;
  /** 玩家口吻原话或 Agent 代述原话，用于命令意图审计链。 */
  originalText?: string;
  complete?: boolean;
  send?: AgentLetterAction[];
  reply?: Array<{ letterId: string; text: string; requiresReply?: boolean; key?: string }>;
  handle?: string[];
  chat?: AgentChatAction[];
  wait?: { replyTo?: string; afterSequence?: number; timeoutMs?: number };
  confirmDigest?: string;
  candidate?: Record<string, unknown>;
  submit?: boolean;
  memory?: Partial<AgentModelMemory>;
}

export interface SeatModel {
  readonly name?: string;
  generate(context: SeatModelContext): Promise<SeatModelReply> | SeatModelReply;
}

export interface OfflineSeatModelOptions {
  friendlyPair?: { from: SeatId; to: SeatId };
}

/**
 * 确定性的离线决策模型：只读取传入的席位简报、收件箱与个人记忆。
 * 用于自动化验收与本地演示，不访问网络或本地凭据。
 */
export class OfflineSeatModel implements SeatModel {
  readonly name = "offline-deterministic";
  private readonly pair: { from: SeatId; to: SeatId };

  constructor(options: OfflineSeatModelOptions = {}) {
    this.pair = options.friendlyPair ?? { from: "blue:fulda", to: "blue:hq" };
  }

  generate(context: SeatModelContext): SeatModelReply {
    const { seat, stage, inbox, sent, memory } = context;
    const pending = inbox.filter((letter) => letter.status === "pending");
    const replyActions: Array<{ letterId: string; text: string; key?: string }> = [];
    const sendActions: AgentLetterAction[] = [];
    const chatActions: AgentChatAction[] = [];
    const recentChat = context.chat?.recent ?? [];
    const ownChatThisStage = recentChat.some(
      (item) => item.fromSeat === seat && item.stage === stage,
    );
    if (stage === "recon") {
      if (seat === this.pair.from && !ownChatThisStage) {
        chatActions.push({
          text: `离线群聊通报：${seat} 请求 ${this.pair.to} 确认本轮协同重点。`,
          mentions: [this.pair.to],
          key: `chat-contact-${stage}-${this.pair.to}`,
        });
      }
      if (seat === this.pair.to) {
        const incoming = recentChat.find(
          (item) =>
            item.fromSeat === this.pair.from &&
            item.stage === stage &&
            (item.mentions.includes(seat) || item.replyToFromSeat === seat) &&
            !recentChat.some(
              (candidate) => candidate.replyTo === item.messageId && candidate.fromSeat === seat,
            ),
        );
        if (incoming) {
          chatActions.push({
            text: `离线群聊回复：${seat} 已确认协同重点。`,
            replyTo: incoming.messageId,
            key: `chat-reply-${incoming.messageId}`,
          });
        }
      }
    } else if (seat === this.pair.from && !ownChatThisStage) {
      chatActions.push({
        text: `离线群聊通报：${seat} 已按当前情报更新正式命令研判。`,
        key: `chat-orders-${context.openingHour}`,
      });
    }
    const handled: string[] = [];
    const handledTopics = new Set<string>();

    for (const letter of pending) {
      const alreadyReplied = sent.some((item) => item.replyTo === letter.letterId);
      if ((letter.requiresReply || letter.kind === "todo") && !alreadyReplied) {
        replyActions.push({
          letterId: letter.letterId,
          text: `离线研判回执：${seat} 已收到 ${letter.fromSeat} 的${letter.kind === "todo" ? "待办" : "来信"}，将按协同要点处理。`,
          key: `reply-${letter.letterId}`,
        });
        handledTopics.add(letter.letterId);
      } else if (!letter.replyTo || !letter.requiresReply) {
        handled.push(letter.letterId);
        handledTopics.add(letter.letterId);
      }
    }

    if (
      stage === "recon" &&
      seat === this.pair.from &&
      !sent.some((item) => item.toSeat === this.pair.to && item.requiresReply)
    ) {
      sendActions.push({
        toSeat: this.pair.to,
        kind: "todo",
        requiresReply: true,
        key: `contact-${stage}-${this.pair.to}`,
        text: `离线研判联络：${seat} 请求 ${this.pair.to} 确认本轮协同重点，并请回复。`,
      });
    }

    const facts = [...memory.facts];
    const decisions = [...memory.decisions];
    const commitments = [...memory.commitments];
    let openItems = [...memory.openItems];
    const addUnique = (list: string[], text: string) => {
      if (!list.includes(text)) list.push(text);
    };
    addUnique(facts, `已阅读 ${stage} 阶段席位简报（${context.briefing.seat as string}）`);
    if (pending.length > 0) {
      addUnique(facts, `收到 ${pending.length} 封待处理信件`);
    }
    addUnique(decisions, `${stage} 阶段维持审慎判断并明确提交决定`);
    if (sendActions.length > 0) {
      addUnique(commitments, `已向 ${sendActions[0]!.toSeat} 发起协同联络`);
      addUnique(openItems, `等待 ${sendActions[0]!.toSeat} 回复协同联络`);
    }
    for (const letter of pending) {
      if (handledTopics.has(letter.letterId)) {
        openItems = openItems.filter(
          (item) => !item.includes(letter.fromSeat) || !item.includes("等待"),
        );
      }
    }
    if (handled.length > 0 || replyActions.length > 0) {
      openItems = openItems.filter((item) => !item.includes("待处理信件"));
    }
    if (openItems.length === 0) {
      addUnique(openItems, `下一轮继续核对 ${stage} 阶段作战准备`);
    }

    const memo = `${seat} ${stage} 离线研判完成：简报已核对，通信与待办已处理。`;
    const candidate =
      stage === "recon"
        ? {
            id: `agent-${context.openingHour}-${seat.replace(":", "-")}-recon`,
            kind: "none",
            purpose: "离线研判后明确不主动侦察",
          }
        : {
            id: `agent-${context.openingHour}-${seat.replace(":", "-")}-orders`,
            kind: "hold",
            units: [],
            text: "离线研判后维持现状",
          };

    return {
      memo,
      originalText:
        stage === "recon" ? "离线研判后明确不主动侦察" : "离线研判后维持现状",
      complete: true,
      send: sendActions,
      reply: replyActions,
      chat: chatActions,
      handle: handled,
      candidate,
      submit: true,
      memory: { facts, decisions, commitments, openItems },
    };
  }
}

export function createOfflineSeatModel(options: OfflineSeatModelOptions = {}): SeatModel {
  return new OfflineSeatModel(options);
}
