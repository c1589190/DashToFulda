export const isAnchor = u => ['hq','proxy'].includes(u?.commandGroup?.role);
export const sameGroup = (a,b) => a?.commandGroup && a.side===b.side && a.commandGroup.code===b.commandGroup?.code;
export const roleName = u => ({hq:'司令部',proxy:'直属群代示',member:'所属部队'})[u.commandGroup?.role];

export function commandOverlay(c, canvas, hits, units, selected, poster) {
  const root = units.find(u=>u.id===selected && isAnchor(u));
  const members = hits.filter(g=>sameGroup(root,g.items[0]));
  const origin = members.find(g=>g.items[0]===root);
  canvas.dataset.command = root?.commandGroup.code ?? '';
  canvas.dataset.commandCount = String(members.length);
  c.save();
  c.textBaseline='middle';c.textAlign='center';
  if (origin) {
    for (const g of members) {
      if (g===origin) continue;
      c.beginPath();c.moveTo(origin.x,origin.y);c.lineTo(g.x,g.y);
      c.setLineDash([7,5]);
      c.lineWidth=4;c.strokeStyle='#202d3cbf';c.stroke();
      c.lineWidth=2;c.strokeStyle='#ffdc45';c.stroke();
    }
    c.setLineDash([]);
  }
  for(const g of hits){
    const u=g.items[0], group=u.commandGroup;
    if(!group || g.items.length!==1)continue;
    const {x,y,width:w,height:h}=g;
    if(sameGroup(root,u)){
      c.lineJoin='round';
      c.strokeStyle='#182637';c.lineWidth=6;c.strokeRect(x-w/2-2,y-h/2-2,w+4,h+4);
      c.strokeStyle=u===root?'#ff9d30':'#ffed43';c.lineWidth=3;c.strokeRect(x-w/2-2,y-h/2-2,w+4,h+4);
    }
    if(!isAnchor(u) && !poster) continue;
    const title=(isAnchor(u)?'★ ':'')+group.code+(group.estimated?'*':'');
    c.font=`bold ${poster?13:11}px sans-serif`;
    const width=c.measureText(title).width+8;
    const left=x-width/2,top=y-h/2-16;
    if(isAnchor(u))g.commandBadge={left,top,width};
    c.fillStyle=isAnchor(u)?'#ffdd75':'#24384b';c.fillRect(left,top,width,16);
    c.fillStyle=isAnchor(u)?'#132337':'#fff';c.fillText(title,x,top+8);
  }
  if(root){
    const count=units.filter(u=>sameGroup(root,u)).length;
    const title=`${root.commandGroup.name}  ·  ${roleName(root)}  ·  视野内 ${members.length} / 在场 ${count} 牌`;
    c.font='bold 14px sans-serif';
    const width=Math.min(canvas.parentElement.clientWidth-12,c.measureText(title).width+24);
    const y=canvas.parentElement.clientHeight-26;
    c.fillStyle='#132638ed';c.fillRect(6,y-14,width,28);c.fillStyle='#ffe479';c.fillText(title,6+width/2,y,width-12);
  }
  c.restore();
}
