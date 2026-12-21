import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { commandGroups } from '../../src/viewer/command-groups.js';

const attach = commandGroups('assets/scenario');
type Unit = { id: string; commandGroup?: { code: string; role: string; estimated: boolean } };

test('集团军图层仅补充可见兵牌，跨席编制不更改指挥权', () => {
  const units: Unit[] = ['WP-3A','WP-10MSD','WP-17MSD','WP-5ASUP','WP-8MSD','WP-79GTD','unknown'].map(id=>({id}));
  attach('other',units);
  assert.ok(units.every(u=>!u.commandGroup));
  attach('fulda-1980',units);
  assert.deepEqual(units.map(u=>u.commandGroup?.code),['3A','3A','3A','5A','5A','8GA',undefined]);
  assert.equal(units[0]?.commandGroup?.role,'proxy');
  assert.equal(units[5]?.commandGroup?.estimated,true);
  assert.doesNotMatch(JSON.stringify(units),/WP-11MSD|WP-4MSD|NATO-|commandAssignments/);
});

test('编制索引中的单位存在且同组同阵营，独立司令部和直属部队分开', () => {
  const manifest = JSON.parse(readFileSync('assets/legacy/manifest.json','utf8'));
  const units: (Unit & {side:string})[] = manifest.units.map((u:{motherId:string;side:string})=>({id:u.motherId,side:u.side}));
  const {files} = JSON.parse(readFileSync('assets/scenario/scenario.json','utf8'));
  for (const {side,file} of files.southAllies) {
    for (const {id} of JSON.parse(readFileSync(`assets/scenario/${file}`,'utf8'))) units.push({id,side});
  }
  for (const [side,file] of Object.entries({blue:'south-us',red:'south-sov'})) {
    for (const {id} of JSON.parse(readFileSync(`assets/scenario/${file}.json`,'utf8'))) units.push({id,side});
  }
  attach('fulda-1980',units);
  const {groups} = JSON.parse(readFileSync('assets/scenario/command-groups.json','utf8'));
  for(const g of groups){
    const members=units.filter(u=>u.commandGroup?.code===g.code);
    assert.equal(new Set(members.map(u=>u.side)).size,1);
    assert.equal(members.length,Number(!!g.anchor)+(g.members?.length??0)+(g.estimated?.length??0));
  }
  assert.equal(units.find(u=>u.id==='WP-2GTA')?.commandGroup?.role,'hq');
  assert.equal(units.find(u=>u.id==='WP-2GTASUP')?.commandGroup?.role,'member');
});
