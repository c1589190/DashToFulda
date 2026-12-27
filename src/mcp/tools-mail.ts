import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { DecisionRuntimeService } from '../runtime/service.js';
import { isSeatId } from '../model/types.js';
import type { ToolRunner } from './runner.js';

export function registerMailTools(server:McpServer,run:ToolRunner,s:DecisionRuntimeService) {
  server.registerTool('campaign_control',{description:'主推授权、撤权、暂停或接管隔离测试局',inputSchema:{operationId:z.string(),
    action:z.enum(['authorize','pause','resume','takeover','revoke']),instanceLine:z.string().optional(),rulesDigest:z.string().optional(),appointmentId:z.string().optional()}},args=>run(p=>s.campaignControl(p,args)));
  server.registerTool('campaign_step',{description:'执行一个合法主持转换，遇缺项停止',inputSchema:{operationId:z.string(),instanceLine:z.string()}},args=>run(p=>s.campaignStep(p,args)));
  const seat=z.string().refine(isSeatId).transform(v=>v as import('../model/types.js').SeatId);
  const op={operationId:z.string(),openingHour:z.number()};
  server.registerTool('campaign_supplement',{description:'登记冻结后追加待裁，或由主推说明维持原令的依据',inputSchema:{...op,expectedVersion:z.number().int(),intentId:z.string(),action:z.enum(['request','keep_frozen']),basis:z.string().max(2000).optional()}},args=>run(p=>s.campaignSupplement(p,args)));
  const body={...op,text:z.string().min(1).max(20000),citedReportVersions:z.array(z.string()).optional()};
  const page={cursor:z.string().optional(),limit:z.number().int().min(1).max(100).optional(),seat:seat.optional(),status:z.enum(['pending','unread']).optional()};
  server.registerTool('gm_seat_send',{description:'主持人向唯一在任 DM 发信，名册版本取自收件箱',inputSchema:z.strictObject({
    ...body,toSeat:seat,expectedRosterVersion:z.number().int(),kind:z.enum(['notice','reply_required']),relatedId:z.string().optional()
  })},args=>run(p=>s.gmSeatSend(p,args)));
  server.registerTool('gm_seat_reply',{description:'在原线程回复主持人',inputSchema:z.strictObject({...body,replyTo:z.string()})},args=>run(p=>s.gmSeatReply(p,args)));
  server.registerTool('gm_seat_resolve',{description:'主持复核过期催复：说明依据后关闭，或用新正文重发给在任 DM',inputSchema:z.strictObject({
    ...op,messageId:z.string(),expectedRosterVersion:z.number().int(),action:z.enum(['close','reissue']),basis:z.string().trim().min(1).max(2000),text:z.string().optional()
  })},args=>run(p=>s.gmSeatResolve(p,args)));
  server.registerTool('gm_seat_ack',{description:'显式已读；使用消息所属轮次',inputSchema:z.strictObject({...op,messageId:z.string()})},args=>run(p=>s.gmSeatAck(p,args)));
  server.registerTool('gm_seat_inbox',{description:'按当前任职补读主持通信',inputSchema:page},args=>run(p=>s.gmSeatInbox(p,args)));
  server.registerTool('gm_seat_wait',{description:'等待增量，最长 30 秒',inputSchema:{...page,timeoutMs:z.number().int().min(0).max(30000).optional()}},args=>run(p=>s.gmSeatWait(p,args)));
}
