import { add } from './review-history.js';

const terrains = { plain:'平原',city:'城市',forest:'森林',mountain:'山地',river:'渡河' };
const outcomes = { 'a-decisive':'攻方大胜','a-limited':'攻方小胜',draw:'僵持','b-limited':'守方小胜','b-decisive':'守方大胜' };
const moves = { hold:'停在实到位置',withdraw:'撤退',advance:'推进',pursue:'追击',counter:'反击' };
function input(parent, label, type = 'text') {
  const field = add(add(parent,'label',label),'input'); field.type = type; return field;
}
function select(parent, label, options, auto = '沿用来源') {
  const field = add(add(parent,'label',label),'select');
  if (auto !== null) field.add(new Option(auto,''));
  for (const [value,title] of Object.entries(options)) field.add(new Option(title,value));
  return field;
}
function scalar(field) {
  if (!field.value.trim()) return undefined;
  const value = Number(field.value);
  if (!Number.isFinite(value)) throw Error('数值格式有误');
  return value;
}
function items(field) {
  if (!field.value.trim()) return undefined;
  const value = JSON.parse(field.value);
  if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('装备损失须为 {装备编号: 整数}');
  return value;
}

export function showR2Adopted(parent, summary) {
  if (!summary?.engagements?.length) return;
  const details = add(parent,'details');
  add(details,'summary',`R2 已采用效果 · ${summary.engagements.length} 场`);
  for (const event of summary.engagements) {
    add(details,'h4',`${event.contest} · ${outcomes[event.effects.outcome] ?? event.effects.outcome}`);
    add(details,'p',`采用判定表 ${event.dice.table.cells.join(' / ')} · ${event.dice.roll ?? '无骰'}`);
    if (event.dice.parameterSource) add(details,'p',`参数复算来源骰稿 ${event.dice.parameterSource.diceDigest}`);
    if (event.terrainRuling) add(details,'p',`地形 ${terrains[event.terrainRuling.rules]} → ${terrains[event.terrainRuling.adopted]} · ${event.terrainRuling.authority.basis}`);
    if (event.lossRuling) add(details,'p',`损失采用 ${JSON.stringify(event.lossRuling.chosen)} · ${event.lossRuling.authority.basis}`);
    for (const row of [...Object.values(event.effects.motion), ...(event.effects.reinforcementMotion ?? [])]) {
      if (row.organization.ruling) add(details,'p',`${row.deploymentId} · 组织度损失 ${row.organization.rulePoints} → ${row.organization.points}`);
      if (row.ruling) add(details,'p',`${row.deploymentId} · ${row.mode ? moves[row.mode] : moves.hold} · ${row.ruling.basis}`);
    }
    for (const row of event.effects.control) if (row.ruling) add(details,'p',`${row.objectiveId} · ${row.owner || '控制未确认'} · ${row.ruling.basis}`);
  }
}

export function showR2EffectEditor(parent, view, submit, notify) {
  if (!view.r2Revision?.length) return;
  const root = add(parent,'details');
  add(root,'summary','R2 单场裁定与试算');
  const events = select(root,'交战',Object.fromEntries(view.r2Revision.map(row => [row.contest,row.contest])),null);
  events.id = 'rd-r2-event';
  const fields = add(root,'div');
  const footer = add(root,'button','生成待独审候选'); footer.type = 'button'; footer.id = 'rd-r2-submit';
  const render = () => {
    fields.replaceChildren();
    const source = view.r2Revision.find(row => row.contest === events.value);
    const actorIds = [...new Set([source.effects.motion.a.deploymentId, source.effects.motion.b.deploymentId,
      ...(source.effects.reinforcementMotion ?? []).map(row => row.deploymentId)])];
    add(fields,'p',`来源判定表 ${source.dice.table.cells.join(' / ')} · ${source.dice.roll ?? '无骰'} · ${outcomes[source.effects.outcome]}`);
    add(fields,'p','仅填写变更项。提交即按新依据重新确认本场其余裁定，不指定新骰或战果时沿用来源骰点或无骰裁定。');
    const scene = select(fields,'采用地形',terrains); scene.id = 'rd-r2-scene';
    const intensity = select(fields,'烈度',{low:'低', normal:'一般', high:'高', extreme:'极高'});
    const decision = select(fields,'共同战果方式',{ specified:'GM 指定骰',external:'实录外骰',outcome:'直接战果' });
    const roll = input(fields,'骰点（1–100）','number');
    const outcome = select(fields,'直接战果',outcomes);
    decision.onchange = () => { roll.parentElement.hidden = !['specified','external'].includes(decision.value); outcome.parentElement.hidden = decision.value !== 'outcome'; };
    decision.onchange();
    const loss = ['a','b'].map((side,i) => {
      const title = i ? '守方' : '攻方';
      const count = input(fields,`${title}人员损失`,'number'); count.id = `rd-r2-loss-${side}`; count.min = '0'; count.step = '1';
      return [side, count, input(fields,`${title}装备损失（JSON 编号与整数）`)];
    });
    const overrides = ['a','b'].map((side,i) => {
      const title = i ? '守方' : '攻方';
      const weight = input(fields,`${title}最终权重`,'number'); weight.min = '0'; weight.step = 'any';
      const organization = input(fields,`${title}组织度损失`,'number'); organization.min = '0'; organization.max = '100'; organization.step = 'any';
      return { side, weight, organization };
    });
    const motion = actorIds.map(deploymentId => {
      const scope = add(fields,'fieldset'); add(scope,'legend',`${deploymentId} · 位置与撤退`);
      const mode = select(scope,'裁定后续',moves);
      const lanes = input(scope,'锁定规则的路段编号（逗号分隔）');
      const lon = input(scope,'验收经度（可选）','number'), lat = input(scope,'验收纬度（可选）','number');
      lon.step = lat.step = 'any';
      return { deploymentId, mode, lanes, lon, lat };
    });
    const control = (source.effects.control ?? []).map(row => ({ objectiveId:row.objectiveId,
      selection:select(fields,`控制权 · ${row.objectiveId}`,{ unconfirmed:'未确认', ...Object.fromEntries(actorIds.map(id=>[id, id])) }) }));
    const basis = input(fields,'裁定依据'); basis.maxLength = 1000; basis.id = 'rd-r2-basis';
    footer.onclick = () => {
      try {
        if (!basis.value.trim()) throw Error('请填写裁定依据');
        const entry = { eventId:events.value, operationId:crypto.randomUUID(), basis:basis.value.trim() };
        if (scene.value) entry.scene = scene.value;
        if (intensity.value) entry.intensity = intensity.value;
        if (decision.value === 'outcome') {
          if (!outcome.value) throw Error('请选择战果');
          entry.decision = { mode:'outcome', outcome:outcome.value };
        } else if (decision.value) {
          const value = scalar(roll);
          if (!Number.isInteger(value) || value < 1 || value > 100) throw Error('骰点须为 1–100 的整数');
          entry.decision = { mode:'specified', roll:value, source:decision.value === 'external' ? 'external' : 'gm' };
        }
        const losses = Object.fromEntries(loss.flatMap(([side, count, equipment]) => {
          const personnel = scalar(count), values = items(equipment);
          return personnel === undefined && values === undefined ? [] : [[side,{ personnel, equipment:values }]];
        }));
        if (Object.keys(losses).length) entry.losses = losses;
        const weights = Object.fromEntries(overrides.map(row => [row.side, scalar(row.weight)]).filter(([,value])=>value !== undefined));
        if (Object.keys(weights).length && (weights.a === undefined || weights.b === undefined)) throw Error('最终权重须填写双方数值');
        if (Object.keys(weights).length) entry.weights = weights;
        const organization = Object.fromEntries(overrides.map(row => [row.side, scalar(row.organization)]).filter(([,value])=>value !== undefined));
        if (Object.keys(organization).length) entry.organization = organization;
        const directives = motion.flatMap(({ deploymentId, mode, lanes, lon, lat }) => {
          if (!mode.value) return [];
          const x = scalar(lon), y = scalar(lat);
          if ((x === undefined) !== (y === undefined)) throw Error('验收位置须同时填写经纬度');
          const laneIds = lanes.value.split(',').map(value => value.trim()).filter(Boolean);
          if (mode.value !== 'hold' && !laneIds.length) throw Error('路线裁定须选已锁定的路段');
          return [{ deploymentId, mode:mode.value, ...(mode.value !== 'hold' ? { laneIds } : {}), ...(x !== undefined ? { position:{ lon:x,lat:y } } : {}) }];
        });
        if (directives.length) entry.motion = directives;
        const claimed = control.flatMap(({ objectiveId, selection }) => !selection.value ? [] : [selection.value === 'unconfirmed'
          ? { objectiveId, status:'unconfirmed' } : { objectiveId, status:'held', deploymentId:selection.value }]);
        if (claimed.length) entry.control = claimed;
        if (Object.keys(entry).length === 3) throw Error('请选择至少一项裁定');
        submit({ sourceTrialId:view.revision.sourceTrialId, rulings:[entry] });
      } catch (error) { notify(error.message, true); }
    };
  };
  events.onchange = render;
  render();
}
