import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DecisionRuntimeService } from '../runtime/service.js';
import { currentSeatMap } from '../runtime/seat-map.js';
import { RuntimeError } from '../runtime/errors.js';
import { workStamp } from './external.js';
import type { ToolRunner } from './runner.js';

const schema=z.strictObject({
  seat:z.enum(['blue:fulda','red:fulda']),
  baseline:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  theater:z.boolean().optional().describe('true 查看整幅图集，默认适配态势范围'),
  focus:z.string().regex(/^[FEC][1-9][0-9]{0,5}$/).optional().describe('总图标号，如 F1'),
  center:z.strictObject({lon:z.number().min(-180).max(180),lat:z.number().min(-85).max(85)}).optional(),
  widthKm:z.number().min(5).max(500).optional().describe('局部图东西宽度，默认 60 km'),
});
const stale=()=>new RuntimeError('VERSION_CONFLICT','态势已更新，请只传 seat 重新取总图');
let active=0;

export function registerIntelligenceMap(server:McpServer,run:ToolRunner,service:DecisionRuntimeService,token:string){
  server.registerTool('intelligence_map',{
    description:'DM 查看本席当前情报 PNG。先只传 seat 取总图；再传 seat、返回的 baseline、focus 标号或 center 经纬度、widthKm 裁取高清局部。图像不可用时改查 seat_briefing、recon_receipt。',
    inputSchema:schema,
  },async args=>{
    let png:Buffer|undefined;
    const result=await run(async()=>{
      const {seat,baseline,focus,center,theater,widthKm}=args;
      if((focus&&center)||(theater&&(focus||center))||(widthKm!==undefined&&!focus&&!center)||((focus||center)&&!baseline)){
        throw new RuntimeError('INVALID_MAP_AREA','局部图需 baseline 和 focus 或 center；图幅宽度仅用于局部图');
      }
      if(active>=2)throw new RuntimeError('MAP_BUSY','图像服务忙，请稍后再试');
      active++;
      try{
        const stamp=workStamp(service);
        const source=currentSeatMap(service,token,seat,stamp.instanceLine,stamp.head);
        if(baseline && baseline!==source.baseline)throw stale();
        const {renderSeatMap}=await import('../terrain/seat-map.js');
        const image=await renderSeatMap(source.layers,{focus,center,widthKm,theater});
        if(image.png.length>1024*1024)throw new RuntimeError('MAP_LIMIT','图像过大，请缩小范围');
        const now=workStamp(service);
        if(now.instanceLine!==stamp.instanceLine || now.head!==stamp.head || now.revision!==stamp.revision || now.recon!==stamp.recon ||
           now.roster!==stamp.roster || now.phase!==stamp.phase || now.hour!==stamp.hour)throw stale();
        png=image.png;
        return {seat,atHour:source.layers.atHour,baseline:source.baseline,...image.info,
          legend:'北向上。F=本席部署；E=敌情估位，虚圈为误差，*为过期；C=目标城控制圈，不表示当前占领。绿色虚线为本轮已发布实际侦察覆盖。重叠处按编号放大，遗漏项查简报。道路仅供定位，通行查部署页。',
          sources:'森林改绘：Winkler et al. HILDA+ doi:10.1594/PANGAEA.921846 https://creativecommons.org/licenses/by/4.0/ · 道路：Condeço-Melhorado et al. doi:10.7910/DVN/INFPSE (CC0)'};
      }catch(e){
        if(e instanceof RuntimeError)throw e;
        throw new RuntimeError('MAP_UNAVAILABLE','图集或绘图组件不可用，请改查 seat_briefing');
      }finally{active--}
    });
    if(!result.isError && png)result.content.push({type:'image',mimeType:'image/png',data:png.toString('base64')});
    return result;
  });
}
