import {readFileSync} from 'node:fs';
import {digestOf} from '../storage/digest.js';
import {seatRegion,type SeatId} from '../model/types.js';
import {RuntimeError} from './errors.js';

const root = new URL('../../../assets/agents/',import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('manifest.json',root),'utf8')) as {
  version:number;public:string[];internal:string[];campaigns:Record<string,string>;
};
function read(id:string) {
  if (!/^[a-z-]+$/.test(id) || ![...catalog.public,...catalog.internal].includes(id)) throw new RuntimeError('INVALID_RUNTIME_INPUT','文档不可用');
  const content=readFileSync(new URL(`${id}.md`,root),'utf8').trim();
  return {id,content,digest:digestOf(content)};
}
export function publicDocuments(input:{id?:string;query?:string}) {
  if(input.id!==undefined && !catalog.public.includes(input.id)) throw new RuntimeError('INVALID_RUNTIME_INPUT','文档不可用');
  return catalog.public.filter(id=>!input.id||id===input.id).map(read)
    .filter(d=>!input.query||`${d.id} ${d.content}`.includes(input.query))
    .map(({id,content,digest})=>({id,digest,...(input.id||input.query?{content}:{})}));
}
export function agentPrompt(seat:SeatId,campaignId:string,stage:'recon'|'orders',task:'protocol'|'draft'|'ga'|'confirmation') {
  const names=[task==='ga'?'ga':'dm',stage];
  if(Object.hasOwn(catalog.campaigns,campaignId)) names.push(catalog.campaigns[campaignId]!);
  if(stage==='orders') names.push(seatRegion(seat)==='hq'?'hq':'ground');
  else if(task!=='protocol') names.push('observation');
  if(task!=='ga') names.push(task);
  const docs=names.map(read);
  return { text:docs.map(d=>d.content).join('\n'), version:catalog.version,
    documents:docs.map(({id,digest})=>({id,digest})), digest:digestOf([docs,publicDocuments({})]) };
}
