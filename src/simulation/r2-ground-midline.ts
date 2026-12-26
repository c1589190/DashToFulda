import { ReadinessError } from '../readiness/model.js';
import type { GroundArc, GroundDisk, GroundPoint } from './r2-ground-fronts.js';

const eps = 1e-8;
const length = (a:GroundPoint,b:GroundPoint) => Math.hypot(b.x-a.x,b.y-a.y);
const between = (a:GroundPoint,b:GroundPoint,t:number) => ({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const mid = (a:GroundPoint,b:GroundPoint) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
interface Piece { start:GroundPoint; end:GroundPoint; length:number; owners:GroundDisk[] }

// 一侧可以由多个部署贡献；进度沿整条边界计算，不能按圆的个数或单圆角度平均。
function path(arcs:GroundArc[]) {
  let total=0;
  const spans=arcs.map(arc=>({arc,end:total+=arc.length}));
  const at=(t:number)=>{
    if(t<=0) return arcs[0]!.start;
    if(t>=1) return arcs.at(-1)!.end;
    const s=t*total;
    const {arc,end}=spans.find(p=>p.end>=s)!;
    const c=arc.circle, angle=arc.from+(arc.length-(end-s))/c.radius;
    return {x:c.x+c.radius*Math.cos(angle),y:c.y+c.radius*Math.sin(angle)};
  };
  return {at,cuts:spans.slice(0,-1).map(s=>s.end/total)};
}

// 先在换圆处切开，再按弦长误差细分。弧长、编组配额和地图共用这条公制折线。
function average(a:ReturnType<typeof path>,b:ReturnType<typeof path>,limit:number) {
  const at=(t:number)=>mid(a.at(t),b.at(1-t));
  const cuts=[0,...a.cuts,...b.cuts.map(t=>1-t)].filter(t=>t<limit).sort((x,y)=>x-y);
  cuts.push(limit);
  const points=[at(0)];
  function sample(lo:number,hi:number,p:GroundPoint,q:GroundPoint,depth:number) {
    const t=(lo+hi)/2, m=at(t), chord=length(p,q);
    if(depth<16 && length(p,m)+length(m,q)-chord>Math.max(1e-10,chord*0.000002)) {
      sample(lo,t,p,m,depth+1);
      sample(t,hi,m,q,depth+1);
    } else points.push(q);
  }
  for(let i=1;i<cuts.length;i++) sample(cuts[i-1]!,cuts[i]!,points.at(-1)!,at(cuts[i]!),0);
  return points;
}

// 凹形交叠中，两侧的中点不一定仍在双方覆盖内。按所有圆与线段的交点精确切开，
// 忽略缺口，逐小段记录实际能覆盖它的双方来源，不能把两端各自的对手做笛卡尔积。
function clip(a:GroundPoint,b:GroundPoint,disks:GroundDisk[],out:Piece[]) {
  const size=length(a,b);
  if(size<=eps) return;
  const dx=(b.x-a.x)/size,dy=(b.y-a.y)/size;
  const cuts=[0,size];
  for(const c of disks) {
    const x=c.x-a.x,y=c.y-a.y, along=x*dx+y*dy;
    const square=c.radius**2-(x*dy-y*dx)**2;
    if(square<=0) continue;
    const h=Math.sqrt(square);
    for(const s of [along-h,along+h]) if(s>0 && s<size) cuts.push(s);
  }
  cuts.sort((x,y)=>x-y);
  for(let i=1;i<cuts.length;i++) {
    const lo=cuts[i-1]!,hi=cuts[i]!;
    if(hi-lo<=eps) continue;
    const p=between(a,b,(hi+lo)/(2*size));
    const owners=disks.filter(c=>length(c,p)<=c.radius+eps);
    if(owners.some(d=>d.side==='red') && owners.some(d=>d.side==='blue')) {
      out.push({start:between(a,b,lo/size),end:between(a,b,hi/size),length:hi-lo,owners});
    }
  }
}

/** 只配对同一交叠环的边。无换边点的整环（包含、重合或孔洞）沿用圆弧。 */
export function groundMidline(ring:GroundArc[],disks:GroundDisk[]) {
  const switches=ring.flatMap((a,i)=>a.side!==ring[(i+ring.length-1)%ring.length]!.side?[i]:[]);
  if(!switches.length) return undefined;
  const paths=switches.map((i,k)=>path(ring.concat(ring).slice(i,switches[k+1]??switches[0]!+ring.length)));
  const pieces:Piece[]=[];
  if(paths.length===2) {
    const line=average(paths[0]!,paths[1]!,1);
    for(let i=1;i<line.length;i++) clip(line[i-1]!,line[i]!,disks,pieces);
  } else {
    // 四个以上换边点没有唯一的对角配对。每条边各用两半，相邻半边从共端取中线，
    // 末端向各边中点的均值收拢。每条支线单独裁切，不能把前后两条支线跨空连起来。
    const center=paths.reduce((p,path)=>{
      const q=path.at(0.5);
      return {x:p.x+q.x/paths.length,y:p.y+q.y/paths.length};
    },{x:0,y:0});
    for(const [i,path] of paths.entries()) {
      const line=average(path,paths.at(i-1)!,0.5);
      line.push(center);
      for(let j=1;j<line.length;j++) clip(line[j-1]!,line[j]!,disks,pieces);
    }
  }
  if(!pieces.length) throw new ReadinessError('NEEDS_RULING','GROUND_MIDLINE_AMBIGUOUS');
  return pieces;
}

/** 只累计有效线长。代表点也取自实际线段，不用可能落在孔洞内的均值点。 */
export function cutMidline(pieces:Piece[],from:number,to:number,add:(owners:GroundDisk[],km:number)=>void) {
  const lines:GroundPoint[][]=[];
  const middle=(from+to)/2;
  let point=pieces[0]!.start, cursor=0;
  for(const piece of pieces) {
    const end=cursor+piece.length;
    const lo=Math.max(cursor,from),hi=Math.min(end,to);
    if(hi>lo) {
      const at=(s:number)=>between(piece.start,piece.end,(s-cursor)/piece.length);
      const p=at(lo),q=at(hi),last=lines.at(-1);
      if(last && length(last.at(-1)!,p)<=eps) last.push(q);
      else lines.push([p,q]);
      if(lo<=middle && middle<hi) point=at(middle);
      add(piece.owners,hi-lo);
    }
    cursor=end;
    if(cursor>=to) break;
  }
  return {lines,point};
}
