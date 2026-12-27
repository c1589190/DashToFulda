import type { IncomingMessage,ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { DecisionRuntimeService } from '../runtime/service.js';
import { readCurrentPointer } from '../storage/campaign-store.js';
import { lineStamp } from '../runtime/service-mail.js';

// 外部席位不得以“同机”取得主持权限。仅在内存保存短期会话与任职绑定。
export function reviewerSessions(){
  const key='fulda_'+randomUUID();
  const sessions=new Map<string,{id:string;appointment:string;issued:string;expires:number;line:string;scope:string}>();
  function session(req:IncomingMessage){
    const id=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(key+'='))?.slice(key.length+1);
    return id ? sessions.get(id) : undefined;
  }
  function resolve(req:IncomingMessage,s:DecisionRuntimeService){
    const entry=session(req);
    if(!entry || entry.expires<Date.now() || entry.line!==lineStamp(s.store.saveDir))return;
    const c=s.store.readCampaign(), p=c?.participants[entry.id];
    if(!c || !p || p.status!=='active' || p.credentialIssuedAt!==entry.issued) return;
    const a=c.appointments.find(a=>a.status==='active' && a.participantId===entry.id && a.appointmentId===entry.appointment);
    if(!a || !['host','gm'].includes(a.role))return;
    const round=s.store.readRound(readCurrentPointer(s.store.saveDir).hour);
    if(round?.review?.reviewerId===entry.id && round.phase!=='published')return;
    return a;
  }
  function login(req:IncomingMessage,res:ServerResponse,s:DecisionRuntimeService){
    try{
      if(req.method!=='POST'||req.headers.origin!==`http://${req.headers.host}`||req.headers['sec-fetch-site']!=='same-origin') throw Error();
      const {auth}=s.authenticateDetail(req.headers.authorization?.replace(/^Bearer /,'')??'');
      const a=auth.appointmentFor('host')??auth.appointmentFor('gm');
      if(!a || !auth.gm)throw Error();
      const current=s.store.readRound(readCurrentPointer(s.store.saveDir).hour);
      if(current?.review?.reviewerId===a.participantId && current.phase!=='published')throw Error();
      for(const [id,x] of sessions) if(x.expires<Date.now())sessions.delete(id);
      if(sessions.size>=64)throw Error();
      const id=randomUUID();
      sessions.set(id,{id:a.participantId,scope:randomUUID(),appointment:a.appointmentId,issued:auth.participant.credentialIssuedAt,
        expires:Date.now()+8*3600_000,line:lineStamp(s.store.saveDir)});
      res.writeHead(204,{'Set-Cookie':`${key}=${id}; HttpOnly; SameSite=Strict; Path=/`,'Cache-Control':'no-store'});
    }catch{res.writeHead(403)}
    res.end();
  }
  function prompt(res:ServerResponse){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    res.end(`<!doctype html><html lang="zh"><title>主持工作台</title><meta name="viewport" content="width=device-width,initial-scale=1"><form><label>主持工作台 · 在任凭据 <input type="password" required autocomplete="off"></label><button>进入工作台</button><output></output></form><script>
    document.querySelector('form').onsubmit=async e=>{e.preventDefault();const input=document.querySelector('input');
      const request=fetch('/api/viewer-session',{method:'POST',headers:{Authorization:'Bearer '+input.value}});input.value='';
      try{if((await request).ok){location.reload();return}}catch{}document.querySelector('output').textContent='请核对主持权限和连接';};</script></html>`);
  }
  return {login,resolve,prompt,scope:(req:IncomingMessage)=>session(req)?.scope};
}
